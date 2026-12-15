from __future__ import annotations

from pathlib import Path

import pytest
from django.core.management import call_command
from django.core.management.base import CommandError

from lx_annotate.management.commands import prepare_web_assets as command
from lx_annotate_assets import check_root


@pytest.fixture
def assets(tmp_path, settings, monkeypatch):
    source = tmp_path / "package"
    (source / ".vite").mkdir(parents=True)
    (source / ".vite/manifest.json").write_text(
        '{"src/main.ts":{"isEntry":true,"file":"main.js"}}'
    )
    (source / "main.js").write_text("export const release = 'test';")
    (source / ".private").write_text("not a public asset")
    settings.STATIC_ROOT = str(tmp_path / "served")
    settings.STATICFILES_DIRS = []
    settings.STATICFILES_FINDERS = [
        "django.contrib.staticfiles.finders.FileSystemFinder"
    ]
    settings.STORAGES = {
        "staticfiles": {
            "BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"
        }
    }
    monkeypatch.setattr(command, "check_installed", lambda: check_root(source))
    return source, Path(settings.STATIC_ROOT)


def test_prepares_verified_assets_and_preserves_manifest(assets):
    source, destination = assets
    call_command("prepare_web_assets")
    assert check_root(destination) == destination
    assert (destination / "main.js").read_bytes() == (source / "main.js").read_bytes()
    assert not (destination / ".private").exists()
    assert (destination / ".vite/manifest.json").stat().st_mode & 0o777 == 0o644
    # Restarting the same pod is safe; a new pod receives its own volume.
    call_command("prepare_web_assets")
    assert check_root(destination) == destination


def test_invalid_release_is_rejected_before_writing(assets):
    source, destination = assets
    (source / "main.js").unlink()
    with pytest.raises(CommandError, match="startup must stop"):
        call_command("prepare_web_assets")
    assert not destination.exists()


@pytest.mark.parametrize("relative", [".", "nested", ".."])
def test_overlapping_source_and_destination_are_rejected(assets, settings, relative):
    source, _ = assets
    settings.STATIC_ROOT = str(source / relative)
    with pytest.raises(CommandError, match="startup must stop"):
        call_command("prepare_web_assets")


def test_failed_manifest_publication_stops_startup(assets, monkeypatch):
    def fail(**kwargs):
        raise OSError("test write failure")

    monkeypatch.setattr(command, "atomic_copy_file", fail)
    with pytest.raises(CommandError, match="startup must stop"):
        call_command("prepare_web_assets")


def test_post_collection_corruption_is_rejected(assets, monkeypatch):
    _, destination = assets
    original = command.atomic_copy_file

    def corrupt(**kwargs):
        result = original(**kwargs)
        (destination / "main.js").write_bytes(b"")
        return result

    monkeypatch.setattr(command, "atomic_copy_file", corrupt)
    with pytest.raises(CommandError, match="startup must stop"):
        call_command("prepare_web_assets")
