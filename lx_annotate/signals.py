from __future__ import annotations

from django.db.models.signals import post_save
from django.dispatch import receiver
from endoreg_db.models import RawPdfState, VideoFile, VideoState
from endoreg_db.services.media.export_ready import (
    VideoReadyForExportCommitted,
    video_ready_for_export_committed,
)

from .hub.hub_export_staging import dispatch_ready_video_staging
from .hub.hub_export_state import (
    sync_outbound_jobs_for_report,
    sync_outbound_jobs_for_video,
)
from .hub.storage_publication import (
    queue_report_storage_publication,
    queue_video_storage_publication,
)


@receiver(post_save, sender=VideoState)
def sync_video_hub_export_state(sender, instance: VideoState, **kwargs) -> None:  # noqa: ARG001
    video = getattr(instance, "video_file", None)
    if video is not None:
        sync_outbound_jobs_for_video(video)
    queue_video_storage_publication(instance)


@receiver(post_save, sender=RawPdfState)
def sync_report_hub_export_state(sender, instance: RawPdfState, **kwargs) -> None:  # noqa: ARG001
    report = getattr(instance, "raw_pdf_file", None)
    if report is not None:
        sync_outbound_jobs_for_report(report)
    queue_report_storage_publication(instance)


@receiver(video_ready_for_export_committed, sender=VideoFile)
def stage_ready_video_for_hub_export(
    sender,  # noqa: ARG001
    *,
    event: VideoReadyForExportCommitted,
    **kwargs,  # noqa: ARG001
) -> None:
    dispatch_ready_video_staging(event)
