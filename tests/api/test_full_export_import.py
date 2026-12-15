from __future__ import annotations

from pathlib import Path
from uuid import UUID

import pytest
from django.contrib.auth.models import Group, User
from endoreg_db.models import Center, PortalUserInfo
from endoreg_db.services.datasets.annotation_import import AnnotationImportResult
from rest_framework.test import APIClient

from lx_annotate.services import full_export_import as service
from lx_annotate.views import full_export_import as views

pytestmark = pytest.mark.django_db
URL = "/endoreg-api/media/full-export-imports/"
CHUNK = 8
ARCHIVE = b"PK\x03\x04" + b"full-export-archive-bytes"


@pytest.fixture
def importer(settings, monkeypatch):
    settings.DEBUG = True
    settings.CELERY_TASK_ALWAYS_EAGER = True
    settings.CELERY_TASK_EAGER_PROPAGATES = True
    monkeypatch.setattr(service, "CHUNK_BYTES", CHUNK)
    monkeypatch.setattr(views, "CHUNK_BYTES", CHUNK)
    calls: list[tuple[bytes, str, bool]] = []
    failure: list[Exception] = []

    def fake_import(path, *, center, apply):
        if failure:
            raise failure.pop()
        calls.append((Path(path).read_bytes(), center.center_key, apply))
        return AnnotationImportResult(
            videos=2, annotations=7, segments=3, reused_videos=0
        )

    monkeypatch.setattr(service, "import_annotation_export", fake_import)
    user = User.objects.create_user(username="full-export-owner")
    user.groups.add(Group.objects.get_or_create(name="patient:write")[0])
    center = Center.objects.create(name="Restore center", center_key="restore")
    Center.objects.create(name="Other center", center_key="other")
    PortalUserInfo.objects.create(user=user).centers.add(center)
    client = APIClient()
    client.force_authenticate(user)
    return client, calls, failure


def _create(client: APIClient, size: int = len(ARCHIVE), center: str = "restore"):
    return client.post(
        URL,
        {"center_key": center, "file_name": "study.zip", "size_bytes": size},
        format="json",
    )


def _chunk(client: APIClient, session_id: str, index: int, content: bytes):
    return client.put(
        f"{URL}{session_id}/chunks/{index}/",
        data=content,
        content_type="application/octet-stream",
    )


def _upload(client: APIClient, session_id: str, order=None) -> None:
    count = -(-len(ARCHIVE) // CHUNK)
    for index in order or range(count):
        response = _chunk(
            client, session_id, index, ARCHIVE[index * CHUNK : (index + 1) * CHUNK]
        )
        assert response.status_code == 200, response.data


def test_upload_verify_and_apply_restore_the_staged_archive(importer):
    client, calls, _ = importer
    created = _create(client)
    assert created.status_code == 201, created.data
    session_id = created.data["id"]
    assert created.data["chunk_count"] == 4

    _upload(client, session_id, order=[3, 1, 0, 2])
    # An identical retry after a dropped response is accepted.
    assert _chunk(client, session_id, 1, ARCHIVE[CHUNK : 2 * CHUNK]).status_code == 200

    verified = client.post(f"{URL}{session_id}/verify/")
    assert verified.status_code == 202, verified.data
    status = client.get(f"{URL}{session_id}/status/").data
    assert status["state"] == "verified"
    assert status["verification"] == {
        "videos": 2,
        "annotations": 7,
        "segments": 3,
        "reused_videos": 0,
    }
    assert calls == [(ARCHIVE, "restore", False)]
    assert not (service.archive_path(UUID(session_id)).parent / "parts").exists()

    unconfirmed = client.post(
        f"{URL}{session_id}/apply/",
        {"confirm_authorized_anonymized": False},
        format="json",
    )
    assert unconfirmed.status_code == 400
    applied = client.post(
        f"{URL}{session_id}/apply/",
        {"confirm_authorized_anonymized": True},
        format="json",
    )
    assert applied.status_code == 202, applied.data
    status = client.get(f"{URL}{session_id}/status/").data
    assert status["state"] == "applied"
    assert status["result"]["annotations"] == 7
    assert calls[-1] == (ARCHIVE, "restore", True)
    assert not service.archive_path(UUID(session_id)).exists()


def test_chunks_must_match_the_declared_zip_contract(importer):
    client, calls, _ = importer
    session_id = _create(client).data["id"]
    assert _chunk(client, session_id, 0, b"NOTAZIP!").status_code == 409
    assert _chunk(client, session_id, 1, b"short").status_code == 409
    assert _chunk(client, session_id, 9, ARCHIVE[:CHUNK]).status_code == 409
    assert _chunk(client, session_id, 1, ARCHIVE[CHUNK : 2 * CHUNK]).status_code == 200
    assert _chunk(client, session_id, 1, b"X" * CHUNK).status_code == 409
    assert client.post(f"{URL}{session_id}/verify/").status_code == 409
    assert calls == []


def test_sessions_are_private_and_centers_are_scoped(importer):
    client, _, _ = importer
    assert _create(client, center="other").status_code == 403
    assert _create(client, center="missing").status_code == 403
    session_id = _create(client).data["id"]

    stranger = User.objects.create_user(username="full-export-stranger")
    stranger.groups.add(Group.objects.get(name="patient:write"))
    other = APIClient()
    other.force_authenticate(stranger)
    assert other.get(f"{URL}{session_id}/status/").status_code == 404
    assert other.delete(f"{URL}{session_id}/").status_code == 404
    assert _chunk(other, session_id, 0, ARCHIVE[:CHUNK]).status_code == 404

    reader = User.objects.create_user(username="full-export-reader")
    reader.groups.add(Group.objects.get_or_create(name="patient:read")[0])
    denied = APIClient()
    denied.force_authenticate(reader)
    assert _create(denied).status_code == 403


def test_failed_verification_reports_the_reason_and_can_be_retried(importer):
    client, calls, failure = importer
    session_id = _create(client).data["id"]
    _upload(client, session_id)
    failure.append(ValueError("Processed video hash differs from manifest"))

    client.post(f"{URL}{session_id}/verify/")
    status = client.get(f"{URL}{session_id}/status/").data
    assert status["state"] == "failed"
    assert status["error"] == "Processed video hash differs from manifest"
    rejected = client.post(
        f"{URL}{session_id}/apply/",
        {"confirm_authorized_anonymized": True},
        format="json",
    )
    assert rejected.status_code == 409

    assert client.post(f"{URL}{session_id}/verify/").status_code == 202
    assert client.get(f"{URL}{session_id}/status/").data["state"] == "verified"
    assert calls == [(ARCHIVE, "restore", False)]

    assert client.delete(f"{URL}{session_id}/").status_code == 204
    assert client.get(f"{URL}{session_id}/status/").status_code == 404
