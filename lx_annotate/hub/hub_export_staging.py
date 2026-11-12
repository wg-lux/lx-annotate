"""Stage approved videos for hub transfer once export validation has committed.

``endoreg_db`` publishes ``video_ready_for_export_committed`` after an
authenticated operator approves one processed generation. This module turns
that approval into an ``OutboundHubTransferJob`` attributed to the approving
operator. Queueing still follows ``LX_ANNOTATE_HUB_EXPORT_AUTO_QUEUE``.
"""

from __future__ import annotations

from enum import StrEnum

from django.contrib.auth import get_user_model
from django.db import transaction
from endoreg_db.models import VideoFile
from endoreg_db.services.centers.access import resolve_allowed_center_ids
from endoreg_db.services.media.export_ready import VideoReadyForExportCommitted
from rest_framework.exceptions import PermissionDenied

from .hub_export_audit import emit_hub_export_audit_event
from .hub_export_contracts import HubExportResourceKind
from .hub_export_jobs import (
    mark_resources_for_hub_upload,
    require_normal_sender_target_hub,
)


class HubExportStagingOutcome(StrEnum):
    STAGED = "staged"
    APPROVER_UNAVAILABLE = "approver_unavailable"
    SENDER_NOT_CONFIGURED = "sender_not_configured"
    APPROVAL_SUPERSEDED = "approval_superseded"
    NOT_ELIGIBLE = "not_eligible"


def _skip(
    outcome: HubExportStagingOutcome,
    *,
    video_id: int,
    detail: str,
) -> HubExportStagingOutcome:
    emit_hub_export_audit_event(
        "hub_export.auto_stage_skipped",
        video_id=video_id,
        outcome=outcome.value,
        detail=detail,
    )
    return outcome


def stage_ready_video_for_hub_transfer(
    *,
    video_id: int,
    processed_file_sha256: str,
    approved_by_user_id: int,
) -> HubExportStagingOutcome:
    """Mark the approved generation for transfer, attributed to its approver.

    Only the event-specific check lives here: a later processed generation
    supersedes this approval. Eligibility, the site node, center scope and
    idempotency belong to ``mark_resources_for_hub_upload``.
    """

    approver = (
        get_user_model().objects.filter(pk=approved_by_user_id, is_active=True).first()
    )
    if approver is None:
        return _skip(
            HubExportStagingOutcome.APPROVER_UNAVAILABLE,
            video_id=video_id,
            detail="Approving operator no longer exists or is inactive.",
        )
    try:
        target_node = require_normal_sender_target_hub()
    except ValueError as exc:
        return _skip(
            HubExportStagingOutcome.SENDER_NOT_CONFIGURED,
            video_id=video_id,
            detail=str(exc),
        )

    with transaction.atomic():
        video = (
            VideoFile.objects.select_for_update(of=("self",))
            .select_related("state")
            .get(pk=video_id)
        )
        state = video.state
        approved_digest = str(processed_file_sha256).strip().lower()
        if (
            state is None
            or str(state.processed_file_sha256 or "").strip().lower() != approved_digest
        ):
            return _skip(
                HubExportStagingOutcome.APPROVAL_SUPERSEDED,
                video_id=video_id,
                detail="Export approval no longer matches the current generation.",
            )
        try:
            mark_resources_for_hub_upload(
                resource_refs=[
                    {"resource_kind": HubExportResourceKind.VIDEO.value, "id": video_id}
                ],
                target_node=target_node,
                marked_by=approver,
                allowed_center_ids=resolve_allowed_center_ids(approver),
            )
        except (PermissionDenied, ValueError) as exc:
            return _skip(
                HubExportStagingOutcome.NOT_ELIGIBLE,
                video_id=video_id,
                detail=str(exc),
            )
    return HubExportStagingOutcome.STAGED


def dispatch_ready_video_staging(event: VideoReadyForExportCommitted) -> None:
    """Hand a committed approval to the hub-transfer worker queue."""

    if event.approved_by_user_id is None:
        _skip(
            HubExportStagingOutcome.APPROVER_UNAVAILABLE,
            video_id=event.video_id,
            detail="Approval has no persisted operator for transfer attribution.",
        )
        return
    from lx_annotate.tasks import stage_ready_video_for_hub_transfer_task

    stage_ready_video_for_hub_transfer_task.delay(
        event.video_id,
        event.processed_file_sha256,
        event.approved_by_user_id,
    )
