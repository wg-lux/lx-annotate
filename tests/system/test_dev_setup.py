from __future__ import annotations

import os
import stat
from pathlib import Path

import pytest

from scripts import dev_setup

LOCAL = {
    "DJANGO_ENV": "development",
    "DJANGO_DB_HOST": "127.0.0.1",
    "DJANGO_DB_PORT": "5434",
    "DJANGO_DB_USER": "synthetic",
    "DJANGO_DB_NAME": "synthetic",
}


@pytest.fixture(autouse=True)
def _development(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("DJANGO_ENV", "development")


def _ensure(path: Path, state: Path, *, create: bool = True) -> Path:
    return dev_setup.ensure_credential("NAME", str(path), state, create=create)


def test_local_development_is_accepted() -> None:
    dev_setup.require_local_development(LOCAL)


@pytest.mark.parametrize(
    "override",
    [{"DJANGO_ENV": "production"}, {"DJANGO_DB_HOST": "db.example.test"}],
)
def test_setup_refuses_production_and_remote_databases(override) -> None:
    with pytest.raises(dev_setup.SetupError):
        dev_setup.require_local_development({**LOCAL, **override})


def test_env_file_cannot_hide_a_production_shell(monkeypatch) -> None:
    monkeypatch.setenv("DJANGO_ENV", "production")
    with pytest.raises(dev_setup.SetupError, match="DJANGO_ENV"):
        dev_setup.require_local_development(LOCAL)


def test_credential_is_private_and_never_replaced(tmp_path) -> None:
    path = _ensure(tmp_path / "secrets" / "key", tmp_path)
    created = path.read_bytes()

    assert len(created) == 64
    assert stat.S_IMODE(path.stat().st_mode) == 0o600
    assert stat.S_IMODE(path.parent.stat().st_mode) == 0o700
    _ensure(path, tmp_path)
    assert path.read_bytes() == created


def test_credential_is_not_created_outside_managed_state(tmp_path) -> None:
    path = tmp_path / "elsewhere" / "key"
    with pytest.raises(dev_setup.SetupError, match="does not exist"):
        _ensure(path, tmp_path)
    assert not path.parent.exists()


def test_lost_password_is_not_regenerated_for_existing_database(tmp_path) -> None:
    path = tmp_path / "secrets" / "key"
    with pytest.raises(dev_setup.SetupError, match="Restore the password"):
        _ensure(path, tmp_path, create=False)
    assert not path.exists()


def test_readable_or_linked_credentials_are_rejected(tmp_path) -> None:
    path = _ensure(tmp_path / "secrets" / "key", tmp_path)
    link = path.with_name("link")
    link.symlink_to(path)
    with pytest.raises(dev_setup.SetupError, match="0600"):
        _ensure(link, tmp_path)
    os.chmod(path, 0o644)
    with pytest.raises(dev_setup.SetupError, match="0600"):
        _ensure(path, tmp_path)


def test_open_server_is_bound_to_loopback(monkeypatch) -> None:
    calls = {}

    class Server:
        def wait(self) -> int:
            return 0

    def popen(command, **kwargs):
        calls.update(command=command, env=kwargs["env"])
        return Server()

    monkeypatch.setattr(dev_setup, "port_open", lambda *_: False)
    monkeypatch.setattr(dev_setup.subprocess, "Popen", popen)
    monkeypatch.setattr(dev_setup, "stop", lambda _: None)

    dev_setup.serve({"DJANGO_HOST": "0.0.0.0", "DJANGO_PORT": "8001"})

    assert "127.0.0.1:8001" in calls["command"]
    assert calls["env"]["ENFORCE_AUTH"] == "0"
