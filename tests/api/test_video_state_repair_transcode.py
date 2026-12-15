"""Bounded repair batches preserve import failures and explicit transcode intent."""

from __future__ import annotations

from uuid import uuid4

import pytest
from django.contrib.auth.models import Group, User
from django.core.files.base import ContentFile
from endoreg_db.models import Center, PortalUserInfo, VideoFile
from endoreg_db.utils.encryption.encrypted import EncryptedStorage
from rest_framework.test import APIClient

from lx_annotate.models import VideoTranscodeJob
from lx_annotate.services import video_transcode_jobs as jobs
from tests.media_state_helpers import create_upload_job_state

pytestmark = pytest.mark.django_db
URL = "/api/runtime/videos/repair/"


@pytest.fixture
def repair_operator(tmp_path, master_key, monkeypatch):
    user = User.objects.create_user(username="bulk-repair-operator")
    user.groups.add(Group.objects.get_or_create(name="data:write")[0])
    center = Center.objects.create(name="bulk repair center")
    PortalUserInfo.objects.get_or_create(user=user)[0].centers.add(center)
    storage = EncryptedStorage(location=str(tmp_path))
    monkeypatch.setattr(VideoFile._meta.get_field("processed_file"), "storage", storage)
    client = APIClient()
    client.force_authenticate(user=user)

    def create_video(target_center=center):
        video = VideoFile.objects.create(
            center=target_center,
            meta={},
            raw_video_hash=str(uuid4()),
            processed_video_hash=uuid4().hex + uuid4().hex,
            original_file_name="repair.mp4",
        )
        video.processed_file.save("repair.mp4", ContentFile(b"encrypted source"))
        return video

    return client, user, center, create_video


def body(option="replace_processed", **kwargs):
    return {
        "transcode": {"option": option, "idempotency_key": str(uuid4())},
        **kwargs,
    }


@pytest.mark.parametrize("option", ["replace_processed"])
def test_bulk_batches_are_scoped_bounded_and_idempotent(repair_operator, option):
    client, _, _, create = repair_operator
    first, second = create(), create()
    other = Center.objects.create(name="other bulk repair center")
    create(other)
    payload = body(option, batch_size=1)
    response = client.post(URL, payload, format="json")
    assert response.status_code == 200
    batch = response.json()["transcodes"]
    assert batch["queued"] == 1 and batch["count"] == 1
    assert batch["next_after_video_id"] == first.pk
    assert batch["items"][0]["video_id"] == first.pk
    replay = client.post(URL, payload, format="json").json()["transcodes"]
    assert replay["existing"] == 1 and replay["queued"] == 0
    next_batch = client.post(
        URL, payload | {"after_video_id": first.pk}, format="json"
    ).json()["transcodes"]
    assert next_batch["next_after_video_id"] is None
    assert next_batch["items"][0]["video_id"] == second.pk
    assert VideoTranscodeJob.objects.count() == 2
    assert set(VideoTranscodeJob.objects.values_list("option", flat=True)) == {option}


@pytest.mark.parametrize(
    "payload",
    [
        body(dry_run=True),
        body(batch_size=101),
        body(after_video_id=-1),
        body(batch_size=True),
        body("raw"),
        body("playback_copy"),
        {"after_video_id": 1},
        {"dry_run": "false"},
        {"force": True},
    ],
)
def test_invalid_intent_does_not_repair_or_submit(repair_operator, payload):
    client, _, _, create = repair_operator
    video = create()
    assert client.post(URL, payload, format="json").status_code == 400
    video.refresh_from_db()
    assert not video.state.anonymized
    assert not VideoTranscodeJob.objects.exists()


def test_unavailable_transcode_fails_before_repair(repair_operator, monkeypatch):
    client, _, _, create = repair_operator
    video = create()

    def unavailable():
        raise jobs.TranscodeSubmissionError("transcode_dependency_unavailable", 503)

    monkeypatch.setattr(jobs, "assert_transcode_supported", unavailable)
    response = client.post(URL, body(), format="json")
    assert response.status_code == 503
    video.refresh_from_db()
    assert not video.state.anonymized


def test_failed_import_is_preserved_and_active_import_rejected(repair_operator):
    client, _, center, create = repair_operator
    failed_video, active_video = create(), create()
    failed = create_upload_job_state(
        source_center=center,
        content_hash=failed_video.raw_video_hash,
        status="error",
        error_code="processing_failed",
        error_detail="OCR deadline",
    )
    create_upload_job_state(
        source_center=center,
        content_hash=active_video.raw_video_hash,
        status="processing",
    )
    response = client.post(URL, body(), format="json")
    assert response.status_code == 200
    batch = response.json()["transcodes"]
    assert batch["queued"] == 1 and batch["rejected"] == 1
    rejected = next(item for item in batch["items"] if item["status"] == "rejected")
    assert rejected["video_id"] == active_video.pk
    assert rejected["error_code"] == "video_import_active"
    failed.refresh_from_db()
    assert (failed.status, failed.error_code, failed.error_detail) == (
        "error",
        "processing_failed",
        "OCR deadline",
    )


def test_dispatch_failure_is_not_counted_as_queued(repair_operator, monkeypatch):
    client, _, _, create = repair_operator
    create()
    real_submit = jobs.submit_video_transcode

    def failed_submit(**kwargs):
        job, created = real_submit(**kwargs)
        job.status = "failed"
        job.error_code = "broker_dispatch_failed"
        job.save(update_fields=["status", "error_code"])
        return job, created

    monkeypatch.setattr(jobs, "submit_video_transcode", failed_submit)
    batch = client.post(URL, body(), format="json").json()["transcodes"]
    assert batch["queued"] == 0 and batch["rejected"] == 1
    assert batch["items"][0]["error_code"] == "broker_dispatch_failed"


def test_read_only_user_cannot_bulk_repair(repair_operator):
    client, user, _, create = repair_operator
    create()
    user.groups.clear()
    user.groups.add(Group.objects.get_or_create(name="data:read")[0])
    assert client.post(URL, body(), format="json").status_code == 403
    assert not VideoTranscodeJob.objects.exists()


def test_active_transcode_blocks_repair_without_mutating_state(repair_operator):
    from endoreg_db.services.media.operation_gate import (
        acquire_video_transcode_lease,
        release_video_transcode_lease,
    )

    client, _, _, create = repair_operator
    video = create()
    claim = acquire_video_transcode_lease(video_id=video.pk)
    try:
        response = client.post(URL, body(), format="json")
        assert response.status_code == 200
        result = response.json()
        assert result["summary"]["blocked"] == 1
        assert result["items"][0]["changes"] == []
        assert result["transcodes"]["rejected"] == 1
        assert result["transcodes"]["items"][0]["error_code"] == "active_transcode"
        video.refresh_from_db()
        assert not video.state.anonymized
        assert not VideoTranscodeJob.objects.exists()
    finally:
        release_video_transcode_lease(claim)


@pytest.mark.parametrize("dry_run", [False, True])
def test_missing_state_repair_uses_guarded_service_and_replays(
    repair_operator, dry_run
):
    from endoreg_db.models import VideoState

    from lx_annotate.views.video_state_repair import repair_video_state

    _, _, _, create = repair_operator
    video = create()
    VideoFile.objects.filter(pk=video.pk).update(state=None)
    video.refresh_from_db()
    before = VideoState.objects.count()
    result = repair_video_state(video, dry_run=dry_run)
    assert "state_created" in result["changes"]
    assert "anonymized" in result["changes"]
    video.refresh_from_db()
    if dry_run:
        assert video.state is None
        assert VideoState.objects.count() == before
    else:
        assert video.state is not None
        assert video.state.anonymized
        assert not video.state.was_created
        assert VideoState.objects.count() == before + 1
        assert repair_video_state(video)["changes"] == []


@pytest.mark.parametrize("reset", [False, True])
def test_repair_rejects_journal_drift_without_side_effects(
    repair_operator, reset, caplog
):
    from endoreg_db.models.state.audit_ledger import AuditLedger
    from endoreg_db.models.state.clinical_workflow import (
        ClinicalWorkflowRecord,
        ClinicalWorkflowTransition,
    )
    from endoreg_db.services.clinical_lifecycle.facts import video_record_facts
    from endoreg_db.services.clinical_lifecycle.state_machine import (
        derive_clinical_record_state,
    )
    from endoreg_db.services.media.state import update_media_state

    client, _, _, create = repair_operator
    video = create()
    if reset:
        video.raw_file.save("source.mp4", ContentFile(b"retained raw media"))
        update_media_state(video.get_or_create_state(), changes={"anonymized": True})
    video.refresh_from_db()
    caplog.set_level(
        "WARNING", logger="endoreg_db.services.clinical_lifecycle.persistence"
    )
    original = derive_clinical_record_state(video_record_facts(video))
    row = ClinicalWorkflowRecord.objects.create(
        kind="video",
        record_id=video.pk,
        privacy=original.privacy.value,
        annotation=original.annotation.value,
        release=original.release.value,
    )
    url = f"/api/runtime/videos/{video.pk}/repair/"
    for dry_run in (True, False):
        options: dict[str, bool | str] = {"dry_run": dry_run}
        if reset:
            options["reset_to"] = "import"
        response = client.post(url, options, format="json")
        assert response.status_code == 200
        result = response.json()["items"][0]
        assert (result["status"], result["changes"], result["missing"]) == (
            "blocked",
            [],
            ["stored_state_drift"],
        )
    assert "clinical_workflow.proposed_state_conflict" in caplog.text
    assert "clinical_workflow.state_drift" not in caplog.text
    if not reset:
        response = client.post(url, body(), format="json")
        assert (
            response.json()["transcodes"]["items"][0]["error_code"]
            == "stored_state_drift"
        )
        assert not VideoTranscodeJob.objects.exists()
    video.refresh_from_db()
    row.refresh_from_db()
    assert derive_clinical_record_state(video_record_facts(video)) == original
    assert row.version == 0
    assert not ClinicalWorkflowTransition.objects.filter(record=row).exists()
    assert not AuditLedger.objects.filter(
        action="reset_for_backfill", object_pk=str(video.pk)
    ).exists()


@pytest.mark.django_db(transaction=True)
def test_concurrent_repairs_of_missing_state_create_one_linked_row(repair_operator):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    from django.db import connections
    from endoreg_db.models import VideoState

    from lx_annotate.views.video_state_repair import repair_video_state

    _, _, _, create = repair_operator
    video = create()
    VideoFile.objects.filter(pk=video.pk).update(state=None)
    before = VideoState.objects.count()
    barrier = Barrier(2)

    def repair():
        try:
            stale = VideoFile.objects.select_related("state").get(pk=video.pk)
            assert stale.state is None
            barrier.wait(timeout=15)
            return repair_video_state(stale)["changes"]
        finally:
            connections.close_all()

    with ThreadPoolExecutor(max_workers=2) as pool:
        attempts = [pool.submit(repair) for _ in range(2)]
        changes = [attempt.result(timeout=30) for attempt in attempts]
    assert changes.count([]) == 1
    assert sum("state_created" in changed for changed in changes) == 1
    video.refresh_from_db()
    assert video.state.anonymized
    assert VideoState.objects.count() == before + 1


def test_unjournaled_repair_rejects_unverified_validation(repair_operator):
    from endoreg_db.services.media.state import update_media_state

    client, _, _, create = repair_operator
    video = create()
    update_media_state(
        video.get_or_create_state(), changes={"anonymization_validated": True}
    )
    url = f"/api/runtime/videos/{video.pk}/repair/"
    for dry_run in (True, False):
        response = client.post(url, {"dry_run": dry_run}, format="json")
        result = response.json()["items"][0]
        assert (result["status"], result["changes"], result["missing"]) == (
            "blocked",
            [],
            ["validated_without_verified_identity"],
        )
    video.refresh_from_db()
    assert not video.state.anonymized


def test_backfill_audit_failure_rolls_back_state(repair_operator, monkeypatch):
    from django.db import IntegrityError
    from endoreg_db.models.state.audit_ledger import AuditLedger
    from endoreg_db.services.media.state import update_media_state

    client, _, _, create = repair_operator
    video = create()
    video.raw_file.save("source.mp4", ContentFile(b"retained raw media"))
    update_media_state(
        video.get_or_create_state(), changes={"processing_started": True}
    )

    def reject_audit(**kwargs):
        raise IntegrityError("Audit unavailable")

    monkeypatch.setattr(AuditLedger.objects, "create", reject_audit)
    with pytest.raises(IntegrityError, match="Audit unavailable"):
        client.post(
            f"/api/runtime/videos/{video.pk}/repair/",
            {"reset_to": "import"},
            format="json",
        )
    video.refresh_from_db()
    assert video.state.processing_started
    assert not AuditLedger.objects.filter(
        action="reset_for_backfill", object_pk=str(video.pk)
    ).exists()
