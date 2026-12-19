"""Mounted lifecycle regressions: scoped recovery and truthful import state."""

from __future__ import annotations

from types import SimpleNamespace
from uuid import uuid4

import pytest
from django.contrib.auth.models import Group
from django.core.files.base import ContentFile
from django.utils import timezone
from endoreg_db.models import Center, PortalUserInfo, UploadJob, VideoFile
from rest_framework.authentication import SessionAuthentication
from rest_framework.views import APIView

from tests.hub_payload_helpers import create_hub_sensitive_meta
from tests.media_state_helpers import create_upload_job_state, create_video_state

pytestmark = pytest.mark.django_db


def test_cancellation_explicitly_rejects_unsupported_backend(
    client, operator, monkeypatch
):
    from lx_annotate.views import anonymization_overview

    monkeypatch.setattr(anonymization_overview, "backend_overview", SimpleNamespace())
    response = client.post(f"/api/anonymization/upload-jobs/{uuid4()}/cancel/")
    assert response.status_code == 503
    assert response.json()["code"] == "import_cancellation_unavailable"


def test_cancellation_requires_write_permission_even_with_legacy_backend(
    client, operator
):
    user, _ = operator
    user.groups.clear()
    user.groups.add(Group.objects.get_or_create(name="data:read")[0])
    response = client.post(f"/api/anonymization/upload-jobs/{uuid4()}/cancel/")
    assert response.status_code == 403


@pytest.mark.skipif(
    not hasattr(UploadJob.Status, "CANCELLED"),
    reason="Requires the backend source with durable import cancellation.",
)
@pytest.mark.parametrize(
    "initial_status,expected_status,expected_http",
    [
        ("pending", "cancelled", 200),
        ("processing", "cancel_requested", 202),
    ],
)
def test_mounted_cancellation_preserves_source_and_overview_visibility(
    client, operator, master_key, initial_status, expected_status, expected_http
):
    _, center = operator
    job = create_upload_job_state(
        source_center=center,
        status=initial_status,
        content_type="video/mp4",
        original_filename="interrupted.mp4",
        file=ContentFile(b"encrypted retained source", name="interrupted.mp4"),
    )
    if initial_status == "processing":
        from endoreg_db.services.hub.upload_job_import_lease import (
            acquire_upload_job_import_lease,
        )

        acquire_upload_job_import_lease(
            upload_job_id=str(job.pk), owner="mounted-active-worker"
        )
    response = client.post(f"/api/anonymization/upload-jobs/{job.pk}/cancel/")
    assert response.status_code == expected_http
    assert response.json()["upload_job"]["status"] == expected_status
    job.refresh_from_db()
    assert job.status == expected_status
    assert job.file.name is not None
    assert job.file.storage.exists(job.file.name)
    overview = client.get("/api/anonymization/items/overview/")
    assert overview.status_code == 200
    row = next(
        item
        for item in overview.json()
        if item.get("upload_job", {}).get("id") == str(job.pk)
    )
    assert row["upload_job"]["status"] == expected_status
    assert row["import_only"] is True
    assert "cancel" not in row["upload_job"]["allowed_actions"]


@pytest.fixture
def operator(client, django_user_model, monkeypatch):
    monkeypatch.setattr(APIView, "authentication_classes", [SessionAuthentication])
    user = django_user_model.objects.create_user(username="lifecycle-operator")
    user.groups.add(Group.objects.get_or_create(name="data:write")[0])
    center = Center.objects.create(
        name="lifecycle-center", center_key="lifecycle-center"
    )
    PortalUserInfo.objects.get_or_create(user=user)[0].centers.add(center)
    client.force_login(user)
    return user, center


def test_mounted_import_dismissal_hides_only_the_row_and_preserves_source(
    client, operator, master_key
):
    user, center = operator
    job = create_upload_job_state(
        source_center=center,
        status="error",
        error_code="processing_failed",
        original_filename="before-video-id.mp4",
        content_type="video/mp4",
        file=ContentFile(b"retained encrypted source", name="before-video-id.mp4"),
    )
    response = client.get("/api/anonymization/items/overview/")
    rows = response.json()
    row = next(
        item for item in rows if item.get("upload_job", {}).get("id") == str(job.pk)
    )
    assert row["can_dismiss_import"] is True
    assert row["import_only"] is True
    endpoint = f"/api/anonymization/upload-jobs/{job.pk}/dismiss/"
    assert client.post(endpoint).status_code == 204
    assert client.post(endpoint).status_code == 204
    job.refresh_from_db()
    assert job.overview_dismissed_by == user
    assert job.file.name is not None
    assert job.file.storage.exists(job.file.name)
    assert client.get("/api/anonymization/items/overview/").json() == []


def test_mounted_import_dismissal_rejects_read_only_user_even_in_debug(
    client, operator
):
    user, center = operator
    job = create_upload_job_state(
        source_center=center, status="lost", error_code="source_missing"
    )
    user.groups.clear()
    user.groups.add(Group.objects.get_or_create(name="data:read")[0])
    assert (
        client.post(f"/api/anonymization/upload-jobs/{job.pk}/dismiss/").status_code
        == 403
    )
    job.refresh_from_db()
    assert job.overview_dismissed_at is None


@pytest.mark.parametrize(
    "boundary",
    [
        "runtime/videos/repair/",
        "hub-export/mark/",
        "hub-export/unmark/",
        "hub-export/offload-eligible-videos/",
        "hub-export/jobs/00000000-0000-4000-8000-000000000001/retry/",
        "anonymization/upload-jobs/00000000-0000-4000-8000-000000000002/retry/",
    ],
)
@pytest.mark.parametrize("missing", ["role", "center"])
def test_mutations_deny_missing_capability_or_center(
    client, operator, boundary, missing
):
    user, _ = operator
    if missing == "role":
        user.groups.clear()
    else:
        PortalUserInfo.objects.get(user=user).centers.clear()
    response = client.post(f"/api/{boundary}", data={}, content_type="application/json")
    # Retry checks its object before scope; use a real job for center denial below.
    if missing == "center" and boundary.startswith("anonymization/upload-jobs/"):
        assert response.status_code == 404
    else:
        assert response.status_code == 403


def test_repair_filters_bulk_and_hides_wrong_center_target(client, operator):
    _, center = operator
    other = Center.objects.create(name="other", center_key="other")
    own_video = VideoFile.objects.create(
        center=center, raw_video_hash="own", state=create_video_state()
    )
    other_video = VideoFile.objects.create(center=other, raw_video_hash="other")
    denied = client.post(
        f"/api/runtime/videos/{other_video.pk}/repair/",
        {},
        content_type="application/json",
    )
    assert denied.status_code == 404
    response = client.post(
        "/api/runtime/videos/repair/", {}, content_type="application/json"
    )
    assert response.status_code == 200
    assert [item["video_id"] for item in response.json()["items"]] == [own_video.pk]
    other_video.refresh_from_db()
    assert other_video.state_id is None


def test_metadata_only_repair_never_completes_failed_upload(client, operator):
    _, center = operator
    metadata = create_hub_sensitive_meta(center=center)
    video = VideoFile.objects.create(
        center=center,
        raw_video_hash="partial",
        sensitive_meta=metadata,
        state=create_video_state(),
    )
    job = create_upload_job_state(
        source_center=center,
        content_hash="partial",
        status=UploadJob.Status.ERROR,
        error_code="processing_failed",
    )
    response = client.post(
        f"/api/runtime/videos/{video.pk}/repair/", {}, content_type="application/json"
    )
    assert response.status_code == 200
    assert response.json()["items"][0]["status"] == "reimport_required"
    video.state.refresh_from_db()
    job.refresh_from_db()
    assert not video.state.anonymized
    assert job.status == UploadJob.Status.ERROR


def test_raw_media_does_not_hide_missing_metadata(client, operator, master_key):
    _, center = operator
    video = VideoFile.objects.create(
        center=center,
        raw_video_hash="raw-only",
        raw_file=ContentFile(b"raw", name="raw.mp4"),
    )
    response = client.post(
        f"/api/runtime/videos/{video.pk}/repair/", {}, content_type="application/json"
    )
    item = response.json()["items"][0]
    assert item["status"] == "reimport_required"
    assert item["missing"] == ["technical_metadata", "sensitive_metadata"]


@pytest.mark.parametrize(
    "job_status",
    [
        "pending",
        "processing",
        "retrying",
        "cancel_requested",
        "cancelled",
        "error",
        "lost",
    ],
)
def test_unattached_import_remains_visible_through_lifecycle(
    client, operator, job_status
):
    _, center = operator
    job = create_upload_job(center, job_status)
    other = Center.objects.create(name="other-import", center_key="other-import")
    hidden = create_upload_job(other, job_status)
    response = client.get("/api/anonymization/items/overview/")
    assert response.status_code == 200
    rows = response.json()
    assert len(rows) == 1
    assert rows[0]["upload_job"]["id"] == str(job.pk)
    assert str(hidden.pk) not in str(rows)
    assert rows[0]["import_only"] is True
    assert rows[0]["ai_prediction_status"] is None
    assert rows[0]["anonymization_phase"] == (
        "failed"
        if job_status in {"error", "lost"}
        else "not_started"
        if job_status == "cancelled"
        else "in_progress"
    )
    if job_status in {"error", "lost"}:
        assert "safe_reimport" not in rows[0]["upload_job"]["allowed_actions"]
    assert rows[0]["anonymization_status"] == (
        "failed"
        if job_status in {"error", "lost"}
        else "not_started"
        if job_status == "cancelled"
        else "processing_anonymization"
    )


def test_retry_denies_wrong_center_and_centerless_users(client, operator):
    user, center = operator
    job = create_upload_job(center, "retrying")
    info = PortalUserInfo.objects.get(user=user)
    info.centers.clear()
    url = f"/api/anonymization/upload-jobs/{job.pk}/retry/"
    assert client.post(url, {}, content_type="application/json").status_code == 403
    other = Center.objects.create(name="retry-other", center_key="retry-other")
    info.centers.add(other)
    assert client.post(url, {}, content_type="application/json").status_code == 403


def create_upload_job(center, status):
    return create_upload_job_state(
        source_center=center,
        status=status,
        content_type="video/mp4",
        error_code="processing_failed"
        if status in {"retrying", "error", "lost"}
        else "",
        retryable=status == "retrying",
        retry_count=1 if status == "retrying" else 0,
        next_retry_at=timezone.now() if status == "retrying" else None,
    )


@pytest.mark.parametrize("dry_run", [False, True])
def test_processed_repair_preserves_approval_and_other_center_jobs(
    client, operator, master_key, dry_run
):
    _, center = operator
    other = Center.objects.create(name="same-hash-other", center_key="same-hash-other")
    video = VideoFile.objects.create(
        center=center,
        raw_video_hash="processed",
        state=create_video_state(),
        processed_file=ContentFile(b"processed", name="processed.mp4"),
    )
    jobs = [
        create_upload_job_state(
            source_center=source_center,
            content_hash=video.raw_video_hash,
            status="error",
            error_code="processing_failed",
        )
        for source_center in (center, other)
    ]
    response = client.post(
        f"/api/runtime/videos/{video.pk}/repair/",
        {"dry_run": dry_run},
        content_type="application/json",
    )
    assert response.status_code == 200
    video.state.refresh_from_db()
    assert not video.state.anonymization_validated
    assert bool(video.state.anonymized) is (not dry_run)
    for job in jobs:
        job.refresh_from_db()
        assert job.status == "error"
        assert job.error_code == "processing_failed"


@pytest.fixture
def backfill_video(operator, master_key):
    _, center = operator
    return VideoFile.objects.create(
        center=center,
        meta={},
        raw_video_hash="a" * 64,
        processed_video_hash="b" * 64,
        raw_file=ContentFile(b"retained raw source", name="backfill-raw.mp4"),
        processed_file=ContentFile(
            b"retained reviewed media", name="backfill-processed.mp4"
        ),
        sensitive_meta=create_hub_sensitive_meta(center=center),
        state=create_video_state(
            processing_started=True,
            sensitive_meta_processed=True,
            frames_extracted=True,
            anonymized=True,
            anonymization_validated=True,
            segment_annotations_created=True,
            segment_annotations_validated=True,
            outside_segments_removed=True,
            ready_for_export=True,
            ready_for_export_by="clinical-reviewer",
            ready_for_export_at=timezone.now(),
            processed_file_sha256="b" * 64,
        ),
    )


def test_backfill_reset_previews_revokes_approval_and_preserves_artifacts(
    client, operator, backfill_video
):
    from endoreg_db.models.state.audit_ledger import AuditLedger

    video = backfill_video
    original = (
        video.raw_file.name,
        video.processed_file.name,
        video.sensitive_meta_id,
        video.raw_video_hash,
        video.processed_video_hash,
    )
    url = f"/api/runtime/videos/{video.pk}/repair/"
    preview = client.post(
        url, {"reset_to": "import", "dry_run": True}, content_type="application/json"
    )
    assert preview.status_code == 200
    assert preview.json()["items"][0]["status"] == "repaired"
    video.state.refresh_from_db()
    assert video.state.ready_for_export
    assert not AuditLedger.objects.filter(action="reset_for_backfill").exists()

    response = client.post(url, {"reset_to": "import"}, content_type="application/json")
    assert response.status_code == 200
    video.refresh_from_db()
    video.state.refresh_from_db()
    assert str(video.state.anonymization_status) == "not_started"
    assert not video.state.ready_for_export
    assert not video.state.segment_annotations_validated
    assert video.state.segment_annotations_created
    assert not video.state.processed_file_sha256
    assert original == (
        video.raw_file.name,
        video.processed_file.name,
        video.sensitive_meta_id,
        video.raw_video_hash,
        video.processed_video_hash,
    )
    assert video.raw_file.storage.exists(video.raw_file.name)
    assert video.processed_file.storage.exists(video.processed_file.name)
    audit = AuditLedger.objects.get(action="reset_for_backfill")
    assert audit.user == operator[0]
    assert audit.data["before"]["anonymization_validated"] is True
    assert audit.data["after"]["anonymization_validated"] is False
    repeated = client.post(url, {"reset_to": "import"}, content_type="application/json")
    assert repeated.json()["items"][0]["status"] == "consistent"
    assert AuditLedger.objects.filter(action="reset_for_backfill").count() == 1


@pytest.mark.parametrize(
    "blocker",
    [
        "source_media",
        "integrity_failure",
        "missing_integrity",
        "active_processing",
        "registered_or_active_transfer",
        "active_media_operation",
    ],
)
def test_backfill_reset_rejects_unsafe_boundaries(
    client, backfill_video, blocker, monkeypatch
):
    from endoreg_db.models import NetworkNode

    from lx_annotate.models import OutboundHubTransferJob
    from lx_annotate.services import video_state_reconciliation as reconcile

    video = backfill_video
    if blocker == "source_media":
        video.raw_file = ""
        video.save(update_fields=["raw_file"])
    elif blocker == "integrity_failure":
        video.meta = {**(video.meta or {}), "integrity_status": "lost"}
        video.save(update_fields=["meta"])
    elif blocker == "missing_integrity":
        video.meta = None
        video.save(update_fields=["meta"])
        blocker = "integrity_failure"
    elif blocker == "active_processing":
        video.processing_history.create(operation="anonymize", status="running")
    elif blocker == "registered_or_active_transfer":
        target = NetworkNode.objects.create(node_key="backfill-hub", role="central_hub")
        OutboundHubTransferJob.objects.create(
            video_file=video,
            source_center=video.center,
            target_node=target,
            resource_kind="video",
            transfer_key="backfill-transfer",
            local_status="failed",
            remote_transfer_id="registered-transfer",
        )
    else:

        def busy(**kwargs):
            raise reconcile.MediaOperationDeferred("active")

        monkeypatch.setattr(reconcile, "defer_if_video_media_busy", busy)
    response = client.post(
        f"/api/runtime/videos/{video.pk}/repair/",
        {"reset_to": "import"},
        content_type="application/json",
    )
    assert response.status_code == 200
    assert response.json()["items"][0]["missing"] == [blocker]
    video.state.refresh_from_db()
    assert video.state.ready_for_export


def test_backfill_reset_is_explicit_scoped_and_audited(
    client, operator, backfill_video, monkeypatch
):
    from endoreg_db.models.state.audit_ledger import AuditLedger

    assert (
        client.post(
            "/api/runtime/videos/repair/",
            {"reset_to": "import"},
            content_type="application/json",
        ).status_code
        == 400
    )
    url = f"/api/runtime/videos/{backfill_video.pk}/repair/"
    assert (
        client.post(
            url, {"reset_to": "validated"}, content_type="application/json"
        ).status_code
        == 400
    )
    user, _ = operator
    user.groups.clear()
    user.groups.add(Group.objects.get_or_create(name="data:read")[0])
    assert (
        client.post(
            url, {"reset_to": "import"}, content_type="application/json"
        ).status_code
        == 403
    )
    user.groups.add(Group.objects.get_or_create(name="data:write")[0])

    def audit_unavailable(**kwargs):
        raise RuntimeError("audit unavailable")

    monkeypatch.setattr(AuditLedger.objects, "create", audit_unavailable)
    with pytest.raises(RuntimeError, match="audit unavailable"):
        client.post(url, {"reset_to": "import"}, content_type="application/json")
    backfill_video.state.refresh_from_db()
    assert backfill_video.state.ready_for_export


def test_rejection_survives_deletion_and_renamed_reimport(client, operator):
    from endoreg_db.models.state.audit_ledger import AuditLedger

    user, center = operator
    digest = "f" * 64
    overview = "/api/anonymization/items/overview/"
    video = VideoFile.objects.create(
        center=center,
        raw_video_hash=digest,
        original_file_name="original.mp4",
        state=create_video_state(),
    )
    assert client.get(overview).json()[0]["previously_rejected"] is False
    response = client.delete(f"/api/anonymization/rejections/video/{video.pk}/")
    assert response.status_code == 200
    assert not VideoFile.objects.filter(pk=video.pk).exists()
    entry = AuditLedger.objects.get(object_type="AnonymizationReview", user=user)
    assert entry.data["decision"] == "delete"
    assert digest not in str(entry.data)
    create_upload_job_state(
        source_center=center,
        content_hash=digest,
        original_filename="renamed.mp4",
        status="error",
        error_code="processing_failed",
        content_type="video/mp4",
    )
    row = client.get(overview).json()[0]
    assert row["import_only"] and row["previously_rejected"]
    replacement = VideoFile.objects.create(
        center=center,
        raw_video_hash=digest,
        original_file_name="renamed.mp4",
        state=create_video_state(),
    )
    distinct = VideoFile.objects.create(
        center=center,
        raw_video_hash="c" * 64,
        original_file_name="original.mp4",
        state=create_video_state(),
    )
    rows = client.get(overview).json()
    assert {row["id"]: row["previously_rejected"] for row in rows} == {
        replacement.pk: True,
        distinct.pk: False,
    }
    assert entry.object_pk not in str(rows)
    other = Center.objects.create(name="other", center_key="other")
    PortalUserInfo.objects.get(user=user).centers.add(other)
    other_job = create_upload_job_state(
        source_center=other,
        content_hash=digest,
        content_type="video/mp4",
        status="error",
        error_code="processing_failed",
    )
    row = next(row for row in client.get(overview).json() if row.get("import_only"))
    assert row["upload_job"]["id"] == str(other_job.pk)
    assert row["previously_rejected"] is False


def test_rejected_correction_preserves_pdf_and_limits_warning_scope(client, operator):
    from endoreg_db.models import RawPdfFile

    from tests.media_state_helpers import create_report_state

    user, center = operator
    other = Center.objects.create(name="other", center_key="other")
    digest = "e" * 64
    pdf = RawPdfFile.objects.create(
        center=center, pdf_hash=digest, state=create_report_state()
    )
    video = VideoFile.objects.create(
        center=center, raw_video_hash=digest, state=create_video_state()
    )
    hidden = VideoFile.objects.create(center=other, raw_video_hash="hidden")
    assert (
        client.delete(f"/api/anonymization/rejections/video/{hidden.pk}/").status_code
        == 404
    )
    endpoint = f"/api/anonymization/rejections/pdf/{pdf.pk}/"
    assert client.post(endpoint).status_code == 200
    rows = client.get("/api/anonymization/items/overview/").json()
    assert {
        (row["media_type"], row["id"]): row["previously_rejected"] for row in rows
    } == {("pdf", pdf.pk): True, ("video", video.pk): False}
    user.groups.clear()
    user.groups.add(Group.objects.get_or_create(name="data:read")[0])
    assert client.delete(endpoint).status_code == 403
    pdf.refresh_from_db()


def test_blocked_rejection_deletion_leaves_no_warning(client, operator):
    from endoreg_db.models.state.audit_ledger import AuditLedger

    _, center = operator
    video = VideoFile.objects.create(
        center=center, raw_video_hash="d" * 64, state=create_video_state()
    )
    create_upload_job_state(
        source_center=center,
        content_hash=video.raw_video_hash,
        content_type="video/mp4",
    )
    response = client.delete(f"/api/anonymization/rejections/video/{video.pk}/")
    assert response.status_code == 409
    video.refresh_from_db()
    assert not AuditLedger.objects.filter(object_type="AnonymizationReview").exists()
