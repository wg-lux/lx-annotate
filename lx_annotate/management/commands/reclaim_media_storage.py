"""Full upload sweep for sites whose periodic worker can hit its batch limit."""

from __future__ import annotations

import json
from collections import Counter
from shutil import disk_usage

from django.core.management.base import BaseCommand, CommandError, CommandParser
from endoreg_db.config.env import (
    staging_cleanup_grace_seconds,
    upload_job_source_reaper_apply_enabled,
)
from endoreg_db.services.hub.cleanup import (
    UploadSourceCleanupBlocker,
    run_upload_job_source_reaper,
)
from endoreg_db.services.hub.upload_staging_orphans import (
    run_upload_staging_orphan_cleanup,
)
from endoreg_db.services.runtime.transient_artifact_cleanup import (
    run_transient_artifact_cleanup,
)
from endoreg_db.utils.file_operations import advisory_file_lock
from endoreg_db.utils.paths import get_runtime_paths


class Command(BaseCommand):
    help = "Inspect all upload candidates and staging areas. Deletion requires --apply and site policy."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--apply", action="store_true")
        parser.add_argument("--below-free-percent", type=int, choices=range(1, 101))

    def handle(self, *args: object, **options: object) -> None:
        apply = bool(options["apply"])
        if apply and not upload_job_source_reaper_apply_enabled():
            raise CommandError("Automatic media cleanup is disabled")
        paths = get_runtime_paths()
        usage = disk_usage(paths.storage)
        threshold = options["below_free_percent"]
        if isinstance(threshold, int) and usage.free * 100 >= threshold * usage.total:
            self.stdout.write(
                json.dumps({"skipped": "capacity_ok", "free_bytes": usage.free})
            )
            return

        # Share the periodic worker's lock. Never overlap a live sweep.
        with advisory_file_lock(
            lock_path=paths.manifest_dir / ".periodic_media_cleanup.lock",
            timeout_seconds=30,
        ):
            grace = staging_cleanup_grace_seconds()
            sources = run_upload_job_source_reaper(apply=apply)
            blockers = Counter(
                item.blocker
                for item in sources.items
                if item.blocker != UploadSourceCleanupBlocker.NONE
            )
            summary: dict[str, object] = {
                "apply": apply,
                "free_before": usage.free,
                "sources_checked": len(sources.items),
                "sources_cleaned": sources.cleaned,
                "source_blockers": blockers,
                "source_reclaimable_bytes": sources.reclaimable_bytes,
                "source_freed_bytes": sources.freed_bytes,
            }
            for name, sweep in (
                ("upload_staging", run_upload_staging_orphan_cleanup),
                ("transient", run_transient_artifact_cleanup),
            ):
                result = sweep(apply=apply, grace_seconds=grace, limit=250)
                by_decision: Counter[str] = Counter()
                for item in result.items:
                    by_decision[item.decision.value] += item.size_bytes
                summary[name] = {
                    "bytes_by_decision": by_decision,
                    "freed_bytes": result.freed_bytes,
                }

            summary["free_after"] = disk_usage(paths.storage).free
            self.stdout.write(json.dumps(summary, sort_keys=True))
            if blockers[UploadSourceCleanupBlocker.DELETE_FAILED]:
                raise CommandError("Upload source deletion failed")
