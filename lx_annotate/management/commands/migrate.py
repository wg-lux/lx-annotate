"""Apply schema migrations, then recover missing video presentation timestamps."""

from __future__ import annotations

from django.core.management import call_command
from django.core.management.base import CommandError
from django.core.management.commands.migrate import Command as DjangoMigrateCommand
from django.db import DEFAULT_DB_ALIAS


class Command(DjangoMigrateCommand):
    def handle(self, *args: object, **options: object) -> str | None:
        result = super().handle(*args, **options)
        # Targeted/administrative migrations may leave an incomplete schema.
        # The backend backfill currently operates on the default database only.
        if (
            options.get("database", DEFAULT_DB_ALIAS) == DEFAULT_DB_ALIAS
            and not options.get("app_label")
            and not any(
                options.get(flag)
                for flag in ("plan", "check_unapplied", "fake", "prune")
            )
        ):
            try:
                call_command(
                    "backfill_video_timelines",
                    apply=True,
                    stdout=self.stdout,
                    stderr=self.stderr,
                )
            except CommandError as exc:
                # LuxNix must not attempt schema-history repair for a media error.
                raise CommandError(str(exc), returncode=3) from exc
        return result
