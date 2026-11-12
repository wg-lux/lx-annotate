from __future__ import annotations

import json
from dataclasses import replace
from typing import Any, cast

import pytest
from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group
from endoreg_db.utils.file_operations import atomic_write_file
from endoreg_db.utils.paths import clear_runtime_paths_cache, get_runtime_paths
from rest_framework.test import APIClient

from lx_annotate.services import storage_monitor as service

pytestmark = pytest.mark.django_db
URL = "/endoreg-api/media/storage-monitor/"


@pytest.fixture
def runtime(tmp_path, monkeypatch, settings):
    monkeypatch.setenv("LX_RUNTIME_ROOT", str(tmp_path))
    clear_runtime_paths_cache()
    paths = get_runtime_paths()
    settings.MEDIA_ROOT = str(paths.storage)
    settings.PROTECTED_MEDIA_ROOT = str(paths.storage)
    paths.import_report.mkdir(parents=True)
    paths.storage.mkdir(parents=True)
    yield paths
    clear_runtime_paths_cache()


def client_for(role):
    client = APIClient()
    if role != "anonymous":
        user = get_user_model().objects.create_user(
            username=role, is_superuser=role == "admin"
        )
        if role == "monitor":
            user.groups.add(Group.objects.create(name="storage:monitor"))
        client.force_authenticate(user)
    return client


@pytest.mark.parametrize(
    "role,status", [("anonymous", 403), ("user", 403), ("monitor", 200), ("admin", 200)]
)
def test_permissions_and_unindexed_import(runtime, role, status):
    path = runtime.import_report / "report.txt"
    atomic_write_file(destination=path, content=[b"report"])
    client = client_for(role)
    response = client.get(URL)
    assert response.status_code == status
    if status == 200:
        row = next(row for row in response.json()["items"] if row["name"] == path.name)
        assert row["size"] == 6
        assert row["status"] == "ohne Datenbankzuordnung"
        assert bool(row["token"]) == (role == "admin")
        assert response["Cache-Control"] == "private, no-store"
    if role != "admin":
        assert (
            client.delete(URL, {"token": "invalid"}, format="json").status_code == 403
        )
    assert path.exists()


@pytest.mark.parametrize(
    "change", ["unchanged", "replaced", "symlink", "referenced", "invalid"]
)
def test_observation_rechecked_before_deleting(runtime, monkeypatch, change):
    path = runtime.import_report / "report.txt"
    atomic_write_file(destination=path, content=[b"report"])
    client = client_for("admin")
    row = next(
        row for row in client.get(URL).json()["items"] if row["name"] == path.name
    )
    if change == "replaced":
        atomic_write_file(destination=path, content=[b"replacement"])
    elif change == "symlink":
        destination = runtime.import_report / "other.txt"
        atomic_write_file(destination=destination, content=[b"other"])
        path.unlink()
        path.symlink_to(destination)
    elif change == "referenced":
        monkeypatch.setattr(
            service, "references", lambda: ({path: ["uploadjob:1"]}, {})
        )
    elif change == "invalid":
        row["token"] += "tampered"
    response = client.delete(URL, {"token": row["token"]}, format="json")
    assert response.status_code == (200 if change == "unchanged" else 409)
    assert path.exists() == (change != "unchanged")


def test_symlinks_and_missing_references_are_visible(runtime, monkeypatch):
    outside = runtime.runtime_root / "outside.txt"
    atomic_write_file(destination=outside, content=[b"outside"])
    link = runtime.import_report / "link.txt"
    link.symlink_to(outside)
    missing = runtime.storage / "missing.mp4"
    monkeypatch.setattr(service, "references", lambda: ({missing: ["videofile:4"]}, {}))
    items = client_for("admin").get(URL).json()["items"]
    assert (
        next(row for row in items if row["name"] == "missing.mp4")["status"]
        == "Datei fehlt"
    )
    assert not next(row for row in items if row["name"] == "link.txt")["token"]
    assert outside.exists()


def test_filter_and_pagination(runtime):
    for name in ("one.pdf", "two.mp4"):
        atomic_write_file(
            destination=runtime.import_report / name, content=[b"content"]
        )
    client = client_for("admin")
    response = client.get(URL, {"search": "one", "kind": "artifact", "limit": 1}).json()
    assert response["total"] == 1
    assert response["items"][0]["name"] == "one.pdf"
    assert response["bytes"] == 14
    assert client.get(URL, {"offset": -1}).status_code == 409


def test_video_report_rows_include_missing_media(runtime):
    from endoreg_db.models import Center, RawPdfFile, VideoFile

    center = Center.objects.create(name="storage-monitor-test")
    video = VideoFile.objects.create(center=center, raw_video_hash="a" * 64)
    report = RawPdfFile.objects.create(center=center, pdf_hash="b" * 64)
    items = client_for("admin").get(URL).json()["items"]
    assert {row["kind"] for row in items} >= {"video", "report"}
    assert any(row["id"] == f"videofile:{video.pk}" for row in items)
    assert any(row["id"] == f"rawpdffile:{report.pk}" for row in items)


@pytest.mark.parametrize("alias", [False, True])
def test_failed_upload_provenance_is_not_an_orphan(runtime, alias):
    from endoreg_db.models import Center, UploadJob

    center = Center.objects.create(name="upload-monitor")
    path = runtime.import_report / "failed.pdf"
    atomic_write_file(destination=path, content=[b"source"])
    watched = path
    if alias:
        watched = path.with_name("alias.pdf")
        watched.symlink_to(path)
    job = UploadJob.objects.create(
        source_center=center,
        content_type="application/pdf",
        original_filename="failed.pdf",
        content_hash="c" * 64,
        status="error",
        error_code="processing_failed",
        processing_provenance={"watched_path": str(watched)},
    )
    payload = client_for("admin").get(URL).json()
    row = next(row for row in payload["items"] if row["id"] == f"uploadjob:{job.pk}")
    assert row["status"] == "error"
    assert row["size"] == 6 + (watched.lstat().st_size if alias else 0)
    artifact = next(
        row
        for row in payload["items"]
        if row["kind"] == "artifact" and row["name"] == "failed.pdf"
    )
    assert artifact["owners"] == [row["id"]]
    assert not artifact["token"]
    assert payload["bytes"] == row["size"]


@pytest.mark.parametrize("case", ["changed_report", "active_video"])
def test_media_deletion_rechecks_current_state(runtime, case):
    from datetime import timedelta

    from django.utils import timezone
    from endoreg_db.models import Center, MediaOperationLease, RawPdfFile, VideoFile

    center = Center.objects.create(name="guard-monitor")
    media = (
        RawPdfFile.objects.create(center=center, pdf_hash="d" * 64)
        if case == "changed_report"
        else VideoFile.objects.create(center=center, raw_video_hash="e" * 64)
    )
    client = client_for("admin")
    row = next(
        row
        for row in client.get(URL).json()["items"]
        if row["kind"] in {"report", "video"}
    )
    if case == "changed_report":
        media.save()
    else:
        MediaOperationLease.objects.create(
            video=media,
            lease_type="stream",
            expires_at=timezone.now() + timedelta(minutes=5),
        )
    response = client.delete(URL, {"token": row["token"]}, format="json")
    assert response.status_code == 409
    assert type(media).objects.filter(pk=media.pk).exists()


@pytest.mark.parametrize("shared", [False, True])
def test_report_deletion_uses_owner_service_and_preserves_shared_files(
    runtime, master_key, shared
):
    from django.core.files.base import ContentFile
    from endoreg_db.models import Center, RawPdfFile

    center = Center.objects.create(name="report-delete-monitor")
    report = RawPdfFile.objects.create(center=center, pdf_hash="f" * 64)
    report.file.save("original.pdf", ContentFile(b"original-report"), save=True)
    report.processed_file.save(
        "processed.pdf", ContentFile(b"processed-report"), save=True
    )
    original = report.file.name
    processed = report.processed_file.name
    storage = report.file.storage
    from pathlib import Path

    assert Path(storage.path(original)).is_relative_to(runtime.storage)
    if shared:
        RawPdfFile.objects.create(center=center, pdf_hash="a" * 64, file=original)
    client = client_for("admin")
    row = next(
        row
        for row in client.get(URL).json()["items"]
        if row["id"] == f"rawpdffile:{report.pk}"
    )
    response = client.delete(URL, {"token": row["token"]}, format="json")
    assert response.status_code == (409 if shared else 200)
    assert RawPdfFile.objects.filter(pk=report.pk).exists() == shared
    assert storage.exists(original) == shared
    assert storage.exists(processed) == shared


def test_expired_observation_preserves_file(runtime, monkeypatch):
    import time

    path = runtime.import_report / "expired.txt"
    atomic_write_file(destination=path, content=[b"report"])
    client = client_for("admin")
    row = next(
        row for row in client.get(URL).json()["items"] if row["name"] == path.name
    )
    future = time.time() + 360
    monkeypatch.setattr("django.core.signing.time.time", lambda: future)
    response = client.delete(URL, {"token": row["token"]}, format="json")
    assert response.status_code == 409
    assert path.exists()


def _items(client, params=None) -> list[dict[str, Any]]:
    payload = json.loads(client.get(URL, params or {}).content)
    return cast(list[dict[str, Any]], payload["items"])


def _source_item(job_id, decision):
    from endoreg_db.services.hub.cleanup import (
        UploadSourceCleanupBlocker,
        UploadSourceCleanupDecision,
        UploadSourceCleanupItem,
        UploadSourceMediaType,
    )

    delete = decision == "delete"
    return UploadSourceCleanupItem(
        upload_job_id=job_id,
        decision=UploadSourceCleanupDecision(decision),
        blocker=UploadSourceCleanupBlocker.NONE
        if delete
        else UploadSourceCleanupBlocker.RETENTION_POLICY_BLOCKS,
        media_type=UploadSourceMediaType.REPORT,
        ingest_mode="api",
        age_seconds=7200,
        reclaimable_bytes=13 if delete else 0,
    )


@pytest.mark.parametrize("decision", ["delete", "blocked"])
def test_upload_rows_show_and_delegate_to_source_reaper(runtime, monkeypatch, decision):
    from endoreg_db.models import UploadJob
    from endoreg_db.services.hub.cleanup import UploadSourceReaperResult

    job = UploadJob.objects.create(content_type="application/pdf")
    monkeypatch.setattr(
        service,
        "run_upload_job_source_reaper",
        lambda *, apply: UploadSourceReaperResult(
            items=(_source_item(job.pk, decision),)
        ),
    )
    applied: list[object] = []

    def apply(job_id):
        applied.append(job_id)
        return replace(_source_item(job_id, decision), applied=True)

    monkeypatch.setattr(service, "apply_upload_job_source_cleanup", apply)
    client = client_for("admin")
    row = next(row for row in _items(client) if row["id"] == f"uploadjob:{job.pk}")
    assert row["reaper"] == "upload_source"
    assert row["decision"] == decision
    if decision == "blocked":
        assert row["token"] == ""
        assert row["reason"] == "retention_policy_blocks"
        return
    assert row["reclaimable"] == 13
    response = client.delete(URL, {"token": row["token"]}, format="json")
    assert response.status_code == 200
    assert applied == [job.pk]


def test_upload_outside_reaper_scope_is_not_deletable(runtime):
    from endoreg_db.models import UploadJob

    job = UploadJob.objects.create(content_type="application/pdf", status="pending")
    row = next(
        row for row in _items(client_for("admin")) if row["id"] == f"uploadjob:{job.pk}"
    )
    assert row["token"] == ""
    assert row["reaper"] == ""
    assert "Quell-Reaper" in row["blocker"]


def _backdate(path, seconds=2 * 24 * 60 * 60):
    import os
    import time

    stamp = time.time() - seconds
    for root, dirs, files in os.walk(path):
        for name in (*dirs, *files):
            os.utime(os.path.join(root, name), (stamp, stamp))
    os.utime(path, (stamp, stamp))


def _orphan_upload_dir(runtime):
    from uuid import uuid4

    job_id = str(uuid4())
    directory = runtime.upload_api / job_id[:2] / job_id
    atomic_write_file(destination=directory / "source.pdf", content=[b"orphan"])
    _backdate(directory)
    return directory


def _cleanup_row(client, path):
    return next(
        row
        for row in _items(client, {"kind": "cleanup"})
        if row["path"] == str(path.relative_to(get_runtime_paths().runtime_root))
    )


def test_orphaned_upload_directory_is_reaped_through_its_reaper(runtime):
    directory = _orphan_upload_dir(runtime)
    client = client_for("admin")
    row = _cleanup_row(client, directory)
    assert row["reaper"] == "upload_staging_orphan"
    assert row["decision"] == "delete"
    assert row["reclaimable"] == 6
    response = client.delete(URL, {"token": row["token"]}, format="json")
    assert response.status_code == 200
    assert not directory.exists()


def test_reaper_deletion_respects_host_gate(runtime, monkeypatch):
    directory = _orphan_upload_dir(runtime)
    client = client_for("admin")
    row = _cleanup_row(client, directory)
    monkeypatch.setenv("UPLOAD_JOB_SOURCE_REAPER_APPLY_ENABLED", "false")
    response = client.delete(URL, {"token": row["token"]}, format="json")
    assert response.status_code == 409
    assert directory.exists()


def test_reaper_rechecks_before_deleting(runtime):
    from endoreg_db.models import UploadJob
    from endoreg_db.models.hub.upload_job_file import UploadJobFile

    directory = _orphan_upload_dir(runtime)
    client = client_for("admin")
    row = _cleanup_row(client, directory)
    owner = UploadJob.objects.create(content_type="application/pdf")
    UploadJobFile.objects.create(
        upload_job=owner,
        path=str(directory / "source.pdf"),
        role=UploadJobFile.Role.SOURCE,
    )
    response = client.delete(URL, {"token": row["token"]}, format="json")
    assert response.status_code == 409
    assert directory.exists()


@pytest.mark.parametrize(
    ("name", "decision"),
    [
        (f"{'a' * 64}.attempt.mp4", "delete"),
        ("upload-source-scratch.mp4", "unproven_owner"),
    ],
)
def test_transient_artifacts_follow_owner_proof(runtime, name, decision):
    path = runtime.transcoding / name
    atomic_write_file(destination=path, content=[b"attempt"])
    _backdate(path)
    client = client_for("admin")
    row = _cleanup_row(client, path)
    assert row["reaper"] == "transient_artifact"
    assert row["decision"] == decision
    assert bool(row["token"]) == (decision == "delete")
    if decision == "delete":
        assert (
            client.delete(URL, {"token": row["token"]}, format="json").status_code
            == 200
        )
        assert not path.exists()


@pytest.mark.parametrize("role", ["site_node", "central_hub"])
def test_hub_export_records_never_offer_hub_master_deletion(runtime, settings, role):
    from django.utils import timezone
    from endoreg_db.models import Center, NetworkNode, VideoFile

    from lx_annotate.models import OutboundHubTransferJob

    settings.ENDOREG_DEPLOYMENT_ROLE = role
    center = Center.objects.create(name="monitor-hub", center_key="monitor-hub")
    hub = NetworkNode.objects.create(
        display_name="Hub",
        node_key="hub-node",
        role=NetworkNode.Role.CENTRAL_HUB,
        base_url="https://hub.example/",
        owning_center=center,
    )
    video = VideoFile.objects.create(center=center, raw_video_hash="b" * 64)
    job = OutboundHubTransferJob.objects.create(
        resource_kind=OutboundHubTransferJob.ResourceKind.VIDEO,
        video_file=video,
        source_center=center,
        target_node=hub,
        transfer_key="site__video__b__processed_v1",
        local_status=OutboundHubTransferJob.LocalStatus.COMPLETED,
        remote_transfer_status="applied",
        local_cleanup_policy=(
            OutboundHubTransferJob.LocalCleanupPolicy.ELIGIBLE_AFTER_VERIFIED_APPLY
        ),
        local_cleanup_status=OutboundHubTransferJob.LocalCleanupStatus.ELIGIBLE,
        local_cleanup_eligible_at=timezone.now(),
    )
    row = next(
        row
        for row in _items(client_for("admin"), {"kind": "cleanup"})
        if row["id"] == f"cleanup:hub_export_local:{job.pk}"
    )
    assert row["owners"] == [f"videofile:{video.pk}"]
    assert bool(row["token"]) == (role == "site_node")
    if role == "central_hub":
        assert row["reason"] == "central_hub_master"
