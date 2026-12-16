from __future__ import annotations

import io
from types import SimpleNamespace
from typing import Any, cast

import pytest
from django.core.management import CommandError

from lx_annotate.management.commands import (
    repair_managed_payloads,
    verify_encrypted_storage,
)
from lx_annotate.storage.encryption import MAGIC


class _ProbeStorage:
    def __init__(self, *, decrypted: bytes, raw: bytes) -> None:
        self.decrypted = decrypted
        self.raw = raw
        self.saved_name = ""
        self.deleted: list[str] = []

    def save(self, name, _content):
        self.saved_name = name
        return name

    def open(self, _name, _mode):
        return io.BytesIO(self.decrypted)

    def open_encrypted(self, _name):
        return io.BytesIO(self.raw)

    def exists(self, name):
        return name == self.saved_name and name not in self.deleted

    def delete(self, name):
        self.deleted.append(name)


def _run_probe(monkeypatch, *, storage: _ProbeStorage, prefix: str = "health"):
    monkeypatch.setattr(verify_encrypted_storage, "EncryptedStorage", _ProbeStorage)
    monkeypatch.setattr(verify_encrypted_storage, "default_storage", storage)
    monkeypatch.setattr(
        verify_encrypted_storage,
        "uuid4",
        lambda: SimpleNamespace(hex="fixed"),
    )
    verify_encrypted_storage.Command().handle(path_prefix=prefix, keep=False)
    return storage


@pytest.mark.parametrize(
    ("decrypted", "raw", "error"),
    [
        (b"wrong", MAGIC + b"ciphertext", "round-trip failed"),
        (b"", MAGIC + b"ciphertext", "round-trip failed"),
        (b"lx-annotate-encryption-probe:", MAGIC + b"ciphertext", "round-trip failed"),
        (
            b"lx-annotate-encryption-probe:fixed",
            b"lx-annotate-encryption-probe:fixed",
            "plaintext probe payload",
        ),
        (
            b"lx-annotate-encryption-probe:fixed",
            b"not-an-encrypted-header",
            "expected encrypted-file header",
        ),
    ],
)
def test_encryption_probe_fails_closed_and_cleans_up(
    monkeypatch,
    decrypted: bytes,
    raw: bytes,
    error: str,
) -> None:
    storage = _ProbeStorage(decrypted=decrypted, raw=raw)
    with pytest.raises(CommandError, match=error):
        _run_probe(monkeypatch, storage=storage)

    # The command's finally block must run even when verification fails.
    assert storage.deleted == [storage.saved_name]


def test_encryption_probe_accepts_empty_prefix(monkeypatch) -> None:
    plaintext = b"lx-annotate-encryption-probe:fixed"
    storage = _ProbeStorage(
        decrypted=plaintext,
        raw=MAGIC + b"ciphertext",
    )
    _run_probe(monkeypatch, storage=storage, prefix="")

    assert storage.saved_name == "probe-fixed.txt"
    assert storage.deleted == ["probe-fixed.txt"]


class _RepairStorage:
    location = "/managed-storage"


@pytest.mark.parametrize(
    ("prefix", "error"),
    [
        ("../escape", "escapes the managed storage root"),
        ("missing", "Managed storage path does not exist"),
    ],
)
def test_repair_command_rejects_unsafe_or_missing_scan_roots(
    monkeypatch,
    prefix: str,
    error: str,
) -> None:
    storage = _RepairStorage()
    monkeypatch.setattr(repair_managed_payloads, "EncryptedStorage", _RepairStorage)
    monkeypatch.setattr(repair_managed_payloads, "default_storage", storage)

    with pytest.raises(CommandError, match=error):
        repair_managed_payloads.Command().handle(path_prefix=prefix, dry_run=True)


class _ScanEntry:
    def __init__(self, *, symlink: bool) -> None:
        self.symlink = symlink

    def is_symlink(self) -> bool:
        return self.symlink

    def is_file(self) -> bool:
        return True

    def relative_to(self, _root):
        return self

    def as_posix(self) -> str:
        return "payload.bin"

    def __str__(self) -> str:
        return "/managed-storage/payload.bin"


class _ScanRoot:
    def __init__(self, entry: _ScanEntry) -> None:
        self.entry = entry

    def resolve(self):
        return self

    def exists(self) -> bool:
        return True

    def rglob(self, _pattern):
        return [self.entry]

    def __str__(self) -> str:
        return "/managed-storage"


class _ScanningStorage(_RepairStorage):
    def is_encrypted(self, _name: str) -> bool:
        return False

    def repair_plaintext_file(self, _name: str) -> None:
        raise AssertionError("dry-run and symlink paths must not be repaired")


class _RelativePath:
    parts = ("payload.bin",)
    name = "payload.bin"


@pytest.mark.parametrize(
    ("symlink", "expected"),
    [(True, "Skipping symlink"), (False, "Would repair plaintext payload")],
)
def test_repair_scan_skips_symlinks_and_honors_dry_run(
    monkeypatch,
    symlink: bool,
    expected: str,
) -> None:
    storage = _ScanningStorage()
    root = _ScanRoot(_ScanEntry(symlink=symlink))
    command = repair_managed_payloads.Command()
    output = io.StringIO()
    command.stdout = cast(Any, output)
    monkeypatch.setattr(repair_managed_payloads, "EncryptedStorage", _ScanningStorage)
    monkeypatch.setattr(repair_managed_payloads, "default_storage", storage)
    monkeypatch.setattr(
        repair_managed_payloads,
        "Path",
        lambda value: root if value == storage.location else _RelativePath(),
    )

    command.handle(path_prefix="", dry_run=True)

    assert expected in output.getvalue()


def test_media_cleanup_enforces_policy_and_threshold(monkeypatch):
    from django.core.management import call_command

    from lx_annotate.management.commands import reclaim_media_storage as cleanup

    monkeypatch.setattr(
        cleanup, "upload_job_source_reaper_apply_enabled", lambda: False
    )
    with pytest.raises(CommandError, match="disabled"):
        call_command("reclaim_media_storage", "--apply")
    monkeypatch.setattr(
        cleanup, "disk_usage", lambda _: SimpleNamespace(total=100, free=20)
    )
    output = io.StringIO()
    call_command("reclaim_media_storage", "--below-free-percent", "20", stdout=output)
    assert "capacity_ok" in output.getvalue()


@pytest.mark.django_db
@pytest.mark.parametrize("apply", [False, True])
def test_pressure_sweep_checks_full_queue_and_retains_unknown_files(
    tmp_path, monkeypatch, apply
):
    import json
    import os
    from uuid import uuid4

    from endoreg_db.models import UploadJob
    from endoreg_db.services.hub import upload_staging_orphans
    from endoreg_db.services.runtime import transient_artifact_cleanup
    from endoreg_db.utils.file_operations import atomic_write_file

    from lx_annotate.management.commands import reclaim_media_storage as cleanup

    paths = SimpleNamespace(
        storage=tmp_path,
        manifest_dir=tmp_path,
        transcoding=tmp_path / "temp",
        upload_api=tmp_path / "api",
        upload_watcher=tmp_path / "watcher",
        upload_preanonymized=tmp_path / "preanonymized",
    )
    loose = paths.transcoding / "private.mp4"
    atomic_write_file(destination=loose, content=[b"test"])
    for module in (cleanup, upload_staging_orphans, transient_artifact_cleanup):
        monkeypatch.setattr(module, "get_runtime_paths", lambda: paths)
    monkeypatch.setattr(
        cleanup, "disk_usage", lambda _: SimpleNamespace(total=100, free=19)
    )
    monkeypatch.setattr(cleanup, "upload_job_source_reaper_apply_enabled", lambda: True)

    job_id = str(uuid4())
    orphan = paths.upload_api / job_id[:2] / job_id
    artifact = orphan / "source"
    atomic_write_file(destination=artifact, content=[b"test"])
    for entry in (artifact, orphan):
        os.utime(entry, (1, 1))

    UploadJob.objects.bulk_create(
        [
            UploadJob(
                status=UploadJob.Status.ERROR,
                error_code="processing_failed",
                retention_policy=UploadJob.RetentionPolicy.DELETE_AFTER_SUCCESS,
            )
            for _ in range(26)
        ]
    )
    output = io.StringIO()
    cleanup.Command(stdout=output).handle(apply=apply, below_free_percent=20)
    report = json.loads(output.getvalue())
    assert report["source_blockers"] == {"successful_replacement_missing": 26}
    assert report["apply"] == apply
    assert sum(report["transient"]["bytes_by_decision"].values()) == 4
    assert loose.exists() and loose.name not in output.getvalue()
    assert orphan.exists() is not apply
    assert report["upload_staging"]["freed_bytes"] == (4 if apply else 0)
