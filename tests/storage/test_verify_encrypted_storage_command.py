from __future__ import annotations

from io import StringIO

import pytest
from django.core.management import CommandError, call_command

from lx_annotate.management.commands import verify_encrypted_storage as command_mod
from lx_annotate.storage.encrypted import EncryptedStorage


@pytest.fixture
def encryption_probe_storage(tmp_path, monkeypatch):
    storage = EncryptedStorage(
        location=str(tmp_path),
        base_url="/media/",
        master_key=b"test-master-key-32-bytes-long-!!",
    )
    monkeypatch.setattr(command_mod, "default_storage", storage)
    return storage


def test_verify_encrypted_storage_command_round_trips_and_cleans_up(
    encryption_probe_storage, tmp_path
):
    out = StringIO()

    call_command("verify_encrypted_storage", stdout=out)

    text = out.getvalue()
    assert text.strip() == "Encrypted storage verified"
    assert not list(tmp_path.rglob("probe-*.txt"))


def test_verify_encrypted_storage_command_fails_when_backend_is_not_encrypted(
    monkeypatch,
):
    from django.core.files.storage import FileSystemStorage

    monkeypatch.setattr(
        command_mod,
        "default_storage",
        FileSystemStorage(location="/tmp", base_url="/media/"),
    )

    with pytest.raises(CommandError, match="Encrypted storage is not active"):
        call_command("verify_encrypted_storage")


def test_cleanup_failure_cannot_report_success(monkeypatch, encryption_probe_storage):
    monkeypatch.setattr(encryption_probe_storage, "delete", lambda name: None)
    out = StringIO()
    with pytest.raises(CommandError, match="cleanup failed"):
        call_command("verify_encrypted_storage", stdout=out)
    assert not out.getvalue()


def test_keep_reports_only_relative_probe_name(encryption_probe_storage, tmp_path):
    out = StringIO()
    call_command("verify_encrypted_storage", "--keep", stdout=out)
    (probe,) = tmp_path.rglob("probe-*.txt")
    assert str(probe.relative_to(tmp_path)) in out.getvalue()
    assert str(tmp_path) not in out.getvalue()
