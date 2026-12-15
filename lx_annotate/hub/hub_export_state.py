from __future__ import annotations

from django.conf import settings
from django.db import transaction
from django.utils import timezone
from endoreg_db.models import RawPdfFile, VideoFile
from endoreg_db.services.hub.outbound_export_readiness import (
    VideoHubExportReadiness as VideoHubExportReadiness,
)
from endoreg_db.services.hub.outbound_export_readiness import (
    has_usable_processed_artifact as has_usable_processed_artifact,
)
from endoreg_db.services.hub.outbound_export_readiness import (
    is_report_hub_export_eligible as is_report_hub_export_eligible,
)
from endoreg_db.services.hub.outbound_export_readiness import (
    is_video_hub_export_eligible as is_video_hub_export_eligible,
)
from endoreg_db.services.hub.outbound_export_readiness import (
    report_hub_export_blocked_reason as report_hub_export_blocked_reason,
)
from endoreg_db.services.hub.outbound_export_readiness import (
    resolve_video_hub_export_state as resolve_video_hub_export_state,
)
from endoreg_db.services.hub.outbound_export_readiness import (
    video_hub_export_blocked_reason as video_hub_export_blocked_reason,
)
from endoreg_db.services.hub.outbound_transfer_state import (
    TRANSITION_FIELDS,
    apply_outbound_transfer_event,
)
from endoreg_db.services.hub.outbound_transfer_state import (
    other_generation_blocks_dispatch as other_generation_blocks_dispatch,
)
from endoreg_db.utils.rust_backend import HubTransferEvent

from ..models import OutboundHubTransferJob
from .hub_export_audit import emit_hub_export_audit_event

_INELIGIBLE_MESSAGE = "Resource is not currently eligible for hub export."


def hub_export_auto_queue_enabled() -> bool:
    return bool(getattr(settings, "LX_ANNOTATE_HUB_EXPORT_AUTO_QUEUE", False))


def _schedule_outbound_job(job: OutboundHubTransferJob) -> None:
    from .hub_export_jobs import resolve_job_source_node

    source_node = resolve_job_source_node(job)
    if source_node is None:
        raise ValueError("No active site node is configured for outbound hub export.")

    job_id = str(job.pk)
    source_node_key = source_node.node_key

    def _dispatch() -> None:
        from lx_annotate.tasks import run_outbound_hub_transfer_job_task

        run_outbound_hub_transfer_job_task.delay(job_id, source_node_key)

    transaction.on_commit(_dispatch)


def queue_outbound_job(job: OutboundHubTransferJob) -> bool:
    with transaction.atomic():
        if other_generation_blocks_dispatch(job):
            return False
        if not apply_outbound_transfer_event(job, HubTransferEvent.QUEUE):
            return False
        job.queued_at = timezone.now()
        job.last_error = ""
        job.save(
            update_fields=[*TRANSITION_FIELDS, "last_error", "queued_at", "updated_at"]
        )
        emit_hub_export_audit_event("hub_export.queued", outbound_job=job)
        _schedule_outbound_job(job)
    return True


def _sync_outbound_jobs(
    *,
    queryset,
    eligible: bool,
    ineligible_message: str = _INELIGIBLE_MESSAGE,
) -> int:
    """Mirror eligibility onto each job under its own row lock."""
    updated = 0
    for job in queryset.exclude(
        local_status=OutboundHubTransferJob.LocalStatus.COMPLETED,
    ):
        if eligible:
            if hub_export_auto_queue_enabled() and queue_outbound_job(job):
                updated += 1
            continue
        with transaction.atomic():
            if not apply_outbound_transfer_event(job, HubTransferEvent.INELIGIBLE):
                continue
            job.last_error = ineligible_message
            job.save(update_fields=[*TRANSITION_FIELDS, "last_error", "updated_at"])
            emit_hub_export_audit_event(
                "hub_export.ineligible_state_detected", outbound_job=job
            )
            updated += 1
    return updated


def sync_outbound_jobs_for_video(video: VideoFile) -> int:
    readiness = resolve_video_hub_export_state(video)
    return _sync_outbound_jobs(
        queryset=OutboundHubTransferJob.objects.filter(video_file=video).select_related(
            "target_node",
        ),
        eligible=readiness.transfer_eligible,
        ineligible_message=readiness.blocked_reason or _INELIGIBLE_MESSAGE,
    )


def sync_outbound_jobs_for_report(report: RawPdfFile) -> int:
    return _sync_outbound_jobs(
        queryset=OutboundHubTransferJob.objects.filter(
            raw_pdf_file=report,
        ).select_related("target_node"),
        eligible=is_report_hub_export_eligible(report),
    )
