from __future__ import annotations

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from django.utils import timezone
from endoreg_db.models import Center, PortalUserInfo, QuarantineItem, UploadJob
from endoreg_db.utils.paths import EndoregPathsModel
from rest_framework import status
from rest_framework.test import APIClient


@override_settings(
    ROOT_URLCONF="lx_annotate.urls",
    DEBUG=True,
    ALLOWED_HOSTS=["testserver", "localhost", "127.0.0.1"],
)
@pytest.mark.django_db
def test_quarantine_overview_returns_empty_state_for_missing_directory(
    client,
    monkeypatch,
    tmp_path,
):
    monkeypatch.setattr(
        "lx_annotate.views.quarantine.get_runtime_paths",
        lambda: EndoregPathsModel.from_root(tmp_path),
    )
    response = client.get("/api/runtime/quarantine/", secure=True)

    assert response.status_code == status.HTTP_200_OK
    payload = response.json()
    assert payload["count"] == 0
    assert payload["files"] == []
    assert payload["directories"][0]["key"] == "lx_annotate_quarantine"
    assert payload["directories"][0]["exists"] is False


@override_settings(
    ROOT_URLCONF="lx_annotate.urls",
    DEBUG=True,
    ALLOWED_HOSTS=["testserver", "localhost", "127.0.0.1"],
)
@pytest.mark.django_db
def test_quarantine_overview_lists_file_metadata_without_absolute_paths(
    django_user_model,
    monkeypatch,
    tmp_path,
):
    client = APIClient()
    client.force_authenticate(
        django_user_model.objects.create_user(username="reviewer", is_staff=True)
    )
    quarantine_dir = tmp_path / "quarantine"
    quarantine_dir.mkdir()
    quarantined_file = quarantine_dir / "NINJAU_S001_S001_T016.MOV"
    quarantined_file.write_bytes(b"partial video")

    monkeypatch.setattr(
        "lx_annotate.views.quarantine.get_runtime_paths",
        lambda: EndoregPathsModel.from_root(tmp_path),
    )
    response = client.get("/api/runtime/quarantine/", secure=True)

    assert response.status_code == status.HTTP_200_OK
    payload = response.json()
    assert payload["count"] == 1
    assert payload["total_size"] == len(b"partial video")

    file_payload = payload["files"][0]
    assert file_payload["id"] == "lx_annotate_quarantine:NINJAU_S001_S001_T016.MOV"
    assert file_payload["filename"] == "NINJAU_S001_S001_T016.MOV"
    assert file_payload["media_type"] == "video"
    assert file_payload["size"] == len(b"partial video")
    assert file_payload["review_status"] == "unindexed"
    assert file_payload["next_action"] == "ledger_reconciliation_required"
    assert file_payload["source_upload_job_id"] is None
    assert file_payload["orphaned"] is True
    assert "path" not in file_payload
    assert str(tmp_path) not in str(file_payload)


@override_settings(
    ROOT_URLCONF="lx_annotate.urls",
    DEBUG=True,
    ALLOWED_HOSTS=["testserver", "localhost", "127.0.0.1"],
)
@pytest.mark.django_db
@pytest.mark.parametrize(
    "scope", ["single", "multiple", "empty", "anonymous", "global"]
)
def test_quarantine_overview_enforces_center_scope(
    django_user_model,
    monkeypatch,
    tmp_path,
    scope,
):
    client = APIClient()
    quarantine_dir = tmp_path / "quarantine"
    quarantine_dir.mkdir()
    own_file = quarantine_dir / "own.mp4"
    foreign_file = quarantine_dir / "foreign.mp4"
    own_file.write_bytes(b"own")
    foreign_file.write_bytes(b"foreign")
    own_center = Center.objects.create(name="Own center")
    foreign_center = Center.objects.create(name="Foreign center")
    second_file = quarantine_dir / "second.mp4"
    second_file.write_bytes(b"second")
    (quarantine_dir / "unindexed.mp4").write_bytes(b"unindexed")
    second_center = Center.objects.create(name="Second center")

    def create_item(path, center):
        upload_job = UploadJob.objects.create(
            file=SimpleUploadedFile(path.name, path.read_bytes()),
            content_type="video/mp4",
            source_center=center,
        )
        stat_result = path.stat()
        return QuarantineItem.objects.create(
            path=str(path),
            relative_path=path.name,
            original_filename=path.name,
            size_bytes=stat_result.st_size,
            file_mtime_ns=stat_result.st_mtime_ns,
            quarantined_at=timezone.now(),
            last_seen_at=timezone.now(),
            source_upload_job=upload_job,
        )

    own_item = create_item(own_file, own_center)
    create_item(foreign_file, foreign_center)
    create_item(second_file, second_center)
    if scope != "anonymous":
        user = django_user_model.objects.create_user(
            username="reviewer", is_staff=scope == "global"
        )
        portal_info, _ = PortalUserInfo.objects.get_or_create(user=user)
        if scope in {"single", "multiple"}:
            portal_info.centers.add(own_center)
        if scope == "multiple":
            portal_info.centers.add(second_center)
        client.force_authenticate(user)

    monkeypatch.setattr(
        "lx_annotate.views.quarantine.get_runtime_paths",
        lambda: EndoregPathsModel.from_root(tmp_path),
    )
    response = client.get("/api/runtime/quarantine/", secure=True)

    assert response.status_code == status.HTTP_200_OK
    payload = response.json()
    expected_names = {
        "single": {"own.mp4"},
        "multiple": {"own.mp4", "second.mp4"},
        "empty": set(),
        "anonymous": set(),
        "global": {"own.mp4", "second.mp4", "foreign.mp4", "unindexed.mp4"},
    }[scope]
    assert {item["filename"] for item in payload["files"]} == expected_names
    assert payload["count"] == len(expected_names)
    assert payload["directories"][0]["file_count"] == len(expected_names)
    if "own.mp4" in expected_names:
        own_payload = next(
            item for item in payload["files"] if item["filename"] == "own.mp4"
        )
        assert own_payload["source_upload_job_id"] == str(own_item.source_upload_job_id)


@override_settings(
    ROOT_URLCONF="lx_annotate.urls",
    DEBUG=True,
    ALLOWED_HOSTS=["testserver"],
)
@pytest.mark.django_db
@pytest.mark.parametrize("file_count", [1, 201])
def test_quarantine_inventory_batches_ledger_reads(
    client, monkeypatch, tmp_path, file_count
):
    """A limited response still counts all files without a query per file."""
    from django.db import connection
    from django.test.utils import CaptureQueriesContext

    quarantine_dir = tmp_path / "quarantine"
    quarantine_dir.mkdir()
    for index in range(file_count):
        (quarantine_dir / f"file-{index}.mp4").touch()
    monkeypatch.setattr(
        "lx_annotate.views.quarantine.get_runtime_paths",
        lambda: EndoregPathsModel.from_root(tmp_path),
    )
    monkeypatch.setattr(
        "lx_annotate.views.quarantine.resolve_allowed_center_ids", lambda _user: None
    )

    with CaptureQueriesContext(connection) as queries:
        response = client.get("/api/runtime/quarantine/?limit=1", secure=True)

    assert response.status_code == 200
    assert response.json()["count"] == 1
    assert response.json()["directories"][0]["file_count"] == file_count
    ledger_queries = [
        query["sql"]
        for query in queries
        if 'FROM "endoreg_db_quarantineitem"' in query["sql"]
    ]
    assert len(ledger_queries) == (file_count + 199) // 200
    assert all('"metadata"' not in query for query in ledger_queries)


@pytest.mark.django_db
def test_quarantine_batch_keeps_latest_entry_and_eager_scope(django_assert_num_queries):
    from datetime import timedelta
    from pathlib import Path

    from lx_annotate.views.quarantine import (
        _quarantine_items_for_entries,
        _visible_in_center_scope,
    )

    center = Center.objects.create(name="Batch scope center")
    job = UploadJob.objects.create(source_center=center, content_type="video/mp4")
    now = timezone.now()
    old = QuarantineItem.objects.create(
        path="/old/duplicate.mp4",
        relative_path="duplicate.mp4",
        quarantined_at=now,
        last_seen_at=now,
    )
    latest = QuarantineItem.objects.create(
        path="/current/duplicate.mp4",
        relative_path="duplicate.mp4",
        source_upload_job=job,
        quarantined_at=now,
        last_seen_at=now,
    )
    QuarantineItem.objects.filter(pk=old.pk).update(updated_at=now - timedelta(days=1))

    with django_assert_num_queries(1):
        items = _quarantine_items_for_entries((Path("duplicate.mp4"),))
        assert items["duplicate.mp4"].pk == latest.pk
        assert _visible_in_center_scope(
            items["duplicate.mp4"], allowed_center_ids=frozenset({center.pk})
        )
        assert not _visible_in_center_scope(
            items["duplicate.mp4"], allowed_center_ids=frozenset()
        )
        assert str(items["duplicate.mp4"].source_upload_job.pk) == str(job.pk)
