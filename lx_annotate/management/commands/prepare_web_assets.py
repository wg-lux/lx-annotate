"""Prepare a disposable web pod's static volume from its installed release."""

from __future__ import annotations

from pathlib import Path

from django.conf import settings
from django.core.management import call_command
from django.core.management.base import BaseCommand, CommandError
from django.test.utils import override_settings
from endoreg_db.utils.file_operations import atomic_copy_file, ensure_directory

from lx_annotate_assets import check_installed, check_root


class Command(BaseCommand):
    help = "Collect and verify installed frontend assets before starting a web pod."
    requires_system_checks = []

    def handle(self, *args: object, **options: object) -> None:
        try:
            source = check_installed()
            configured = Path(settings.STATIC_ROOT)
            if not configured.is_absolute():
                raise ValueError("Static destination must be absolute")
            destination = configured.resolve()
            if destination.is_relative_to(source) or source.is_relative_to(destination):
                raise ValueError("Static source and destination must be independent")
            ensure_directory(destination, dir_mode=0o755)
            # Prefer the verified release tree, not a checkout's static sources.
            # Django still supplies installed application/admin assets.
            with override_settings(STATICFILES_DIRS=[source]):
                call_command("collectstatic", interactive=False, verbosity=0)
            # collectstatic deliberately ignores dot-directories. Copy only the
            # verified Vite manifest, without exposing other hidden files.
            atomic_copy_file(
                source=source / ".vite/manifest.json",
                destination=destination / ".vite/manifest.json",
                file_mode=0o644,
                dir_mode=0o755,
            )
            check_root(destination)
        except (OSError, ValueError) as error:
            raise CommandError(
                "Packaged web asset preparation failed; web startup must stop."
            ) from error
