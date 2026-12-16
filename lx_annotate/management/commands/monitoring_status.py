from __future__ import annotations

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError, CommandParser
from django.db import DatabaseError
from django.utils import timezone
from kombu.exceptions import OperationalError

from lx_annotate.monitoring.configuration import load_configuration
from lx_annotate.monitoring.contracts import StorageLocation
from lx_annotate.monitoring.database import check_connectivity, diagnostic_connection
from lx_annotate.monitoring.runtime import storage_check
from lx_annotate.monitoring.service import build_monitoring_snapshot


def check_dependencies() -> None:
    from lx_annotate.celery import app

    stage = "database"
    try:
        with diagnostic_connection() as connection:
            check_connectivity(connection)
        stage = "storage"
        config, _ = load_configuration()
        media = StorageLocation(key="media", path=settings.PROTECTED_MEDIA_ROOT)
        if storage_check(media, config, timezone.now()).status not in {"ok", "warning"}:
            raise CommandError("Storage unavailable", returncode=2)
        stage = "broker"
        if not settings.CELERY_BROKER_URL:
            raise CommandError("Broker not configured", returncode=2)
        with app.connection_for_write(
            connect_timeout=2,
            transport_options={"socket_connect_timeout": 2, "socket_timeout": 2},
        ) as broker:
            broker.ensure_connection(max_retries=0)
    except (DatabaseError, OSError, OperationalError, ValueError):
        raise CommandError(f"Dependency unavailable ({stage})", returncode=2) from None


class Command(BaseCommand):
    help = "Read-only runtime monitoring (exit 0 healthy, 1 warning, 2 error)."
    requires_system_checks = []  # type: ignore[assignment]

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument(
            "--ready",
            action="store_true",
            help="Check database, storage and broker only.",
        )
        parser.add_argument("--format", choices=["json", "text"], default="json")

    def handle(self, *args: object, **options: object) -> None:
        del args
        if options.get("ready"):
            check_dependencies()
            self.stdout.write("ready")
            return
        snapshot = build_monitoring_snapshot()
        if options["format"] == "json":
            self.stdout.write(snapshot.model_dump_json())
        else:
            self.stdout.write(
                f"{snapshot.status.upper()} version={snapshot.version or 'unknown'} observed_at={snapshot.observed_at.isoformat()}"
            )
            for check in snapshot.checks:
                self.stdout.write(
                    f"{check.status.upper()} {check.key}: {check.summary}"
                )
        if snapshot.status != "ok":
            raise CommandError(
                "Runtime monitoring reported an unhealthy state.",
                returncode=2 if snapshot.status == "error" else 1,
            )
