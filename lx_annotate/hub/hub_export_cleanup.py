from __future__ import annotations

from dataclasses import dataclass

import requests
from django.conf import settings
from django.contrib.auth.base_user import AbstractBaseUser
from django.db import transaction
from django.db.models.fields.files import FieldFile
from django.utils import timezone
from endoreg_db.models import NetworkNode, VideoFile
from endoreg_db.models.media.operation_lease import MediaOperationLease
from endoreg_db.models.media.video.video_processing import VideoProcessingHistory
from endoreg_db.services.hub.deployment import hub_mode_enabled
from endoreg_db.services.runtime.status_writers import (
    set_outbound_local_cleanup_status,
)
from endoreg_db.services.streaming.hls_media import delete_video_hls_artifacts
from endoreg_db.utils.file_operations import safe_delete_field_file
from endoreg_db.utils.hashs import get_file_hash
from endoreg_db.utils.storage_streaming import field_file_size
from lx_dtypes.models.contracts.hub_media_envelope import HubMediaEnvelopeReceipt

from ..models import OutboundHubTransferJob
from .hub_export_audit import emit_hub_export_audit_event


def request_local_video_cleanup(
    *,
    outbound_job_id: str,
    requested_by: AbstractBaseUser,
    allowed_center_ids: frozenset[int] | None,
) -> None:
    """Explicitly reclaim all site files after fresh authenticated hub verification."""
    from endoreg_db.services.hub.transfer_cleanup import cleanup_transferred_video_files
    from rest_framework.exceptions import PermissionDenied

    from .hub_export_jobs import (
        require_normal_sender_target_hub,
        resolve_job_source_node,
    )

    _require_sender_deployment()
    if not requested_by.is_authenticated:
        raise PermissionDenied("An authenticated operator is required.")
    job = OutboundHubTransferJob.objects.select_related(
        "video_file", "source_center", "target_node"
    ).get(pk=outbound_job_id)
    if job.video_file is None:
        raise ValueError("Only video transfers support local file cleanup.")
    if allowed_center_ids is not None and (
        job.source_center_id not in allowed_center_ids
        or job.video_file.center_id not in allowed_center_ids
    ):
        raise PermissionDenied("Video is outside the assigned center scope.")
    if job.local_files_cleanup_completed_at is not None:
        return
    if (
        job.local_status != job.LocalStatus.COMPLETED
        or job.remote_transfer_status != "applied"
    ):
        raise ValueError("The hub transfer must complete before local cleanup.")
    source = resolve_job_source_node(job)
    if source is None or source.owning_center != job.source_center:
        raise ValueError("The active sender does not own this transfer.")
    if job.target_node_id != require_normal_sender_target_hub().pk:
        raise ValueError("The transfer target differs from the configured hub.")
    job.full_clean()
    receipt = HubMediaEnvelopeReceipt.model_validate(job.envelope_receipt)
    if receipt.source_node_key != source.node_key:
        raise ValueError("The receipt identifies another source node.")
    _verify_remote_cleanup_media(job, receipt=receipt)
    cleanup_transferred_video_files(outbound_job_id=outbound_job_id, receipt=receipt)
    emit_hub_export_audit_event(
        "hub_export.local_files_removed",
        outbound_job=job,
        source_node_key=source.node_key,
        request_user=requested_by,
    )


def _verify_remote_cleanup_media(
    job: OutboundHubTransferJob,
    *,
    receipt: HubMediaEnvelopeReceipt,
) -> None:
    """Require fresh authenticated evidence for this exact historical receipt."""
    from .hub_export_worker import (
        fetch_remote_transfer_status,
        resolve_hub_request_timeout_seconds,
        resolve_outbound_node_secret,
    )

    _validate_cleanup_receipt_identity(job, receipt=receipt)
    source = NetworkNode.objects.get(
        node_key=receipt.source_node_key,
        owning_center_id=job.source_center_id,
        role=NetworkNode.Role.SITE_NODE,
        is_active=True,
    )
    remote = fetch_remote_transfer_status(
        outbound_job=job,
        source_node=source,
        secret=resolve_outbound_node_secret(source_node_key=source.node_key),
        request_timeout_s=resolve_hub_request_timeout_seconds(),
        verify_media=True,
    )
    if (
        remote.get("media_verified") is not True
        or remote.get("transfer_status") != "applied"
        or remote.get("id") != job.remote_transfer_id
        or HubMediaEnvelopeReceipt.model_validate(remote.get("envelope_receipt"))
        != receipt
    ):
        raise ValueError(
            "The hub did not verify the transferred video; local files were retained."
        )


def _validate_cleanup_receipt_identity(
    job: OutboundHubTransferJob,
    *,
    receipt: HubMediaEnvelopeReceipt,
) -> None:
    if (
        job.source_center is None
        or receipt.transfer_key != job.transfer_key
        or receipt.target_node_key != job.target_node.node_key
        or receipt.source_center_key != job.source_center.center_key
        or receipt.receiver_transfer_id != str(job.remote_transfer_id)
        or (job.source_node_key and receipt.source_node_key != job.source_node_key)
        or (
            job.processed_media_hash
            and receipt.processed_media_hash != job.processed_media_hash
        )
    ):
        raise ValueError("The cleanup receipt does not identify this transfer.")


class HubExportCleanupBlocked(RuntimeError):
    """Raised when local reclamation cannot prove every safety precondition."""


class HubExportCleanupForbiddenOnHub(RuntimeError):
    """The hub holds the only processed master; sender reclamation never runs there.

    Deliberately not a ``HubExportCleanupBlocked``: batch reaping must abort,
    not skip the job and continue.
    """


def _require_sender_deployment() -> None:
    if hub_mode_enabled():
        raise HubExportCleanupForbiddenOnHub(
            "Local processed-video reclamation is forbidden on a central hub.",
        )


@dataclass(frozen=True, slots=True)
class HubExportCleanupResult:
    outbound_job_id: str
    candidate_bytes: int
    applied: bool
    storage_object_deleted: bool


def configured_local_cleanup_policy() -> str:
    """
    This function returns the configured cleanup policy after a hub export.
    """
    configured = str(
        getattr(
            settings,
            "LX_ANNOTATE_HUB_EXPORT_LOCAL_CLEANUP_POLICY",
            OutboundHubTransferJob.LocalCleanupPolicy.ELIGIBLE_AFTER_VERIFIED_APPLY,
        )
        or "",
    ).strip()
    valid_values = {
        OutboundHubTransferJob.LocalCleanupPolicy.RETAIN_PROCESSED_MEDIA,
        OutboundHubTransferJob.LocalCleanupPolicy.ELIGIBLE_AFTER_VERIFIED_APPLY,
    }
    if configured in valid_values:
        return configured
    return str(OutboundHubTransferJob.LocalCleanupPolicy.RETAIN_PROCESSED_MEDIA)


def apply_completed_export_cleanup_policy(
    outbound_job: OutboundHubTransferJob,
    *,
    source_node_key: str,
) -> OutboundHubTransferJob:
    if outbound_job.local_cleanup_status in {
        outbound_job.LocalCleanupStatus.CLEANING,
        outbound_job.LocalCleanupStatus.CLEANED,
    }:
        return outbound_job
    eligible = (
        outbound_job.local_cleanup_policy
        == OutboundHubTransferJob.LocalCleanupPolicy.ELIGIBLE_AFTER_VERIFIED_APPLY
    )
    with transaction.atomic():
        # The endoreg-db writer locks the row and applies the native cleanup table.
        set_outbound_local_cleanup_status(
            outbound_job,
            OutboundHubTransferJob.LocalCleanupStatus.ELIGIBLE.value
            if eligible
            else OutboundHubTransferJob.LocalCleanupStatus.RETAINED.value,
        )
        outbound_job.local_cleanup_eligible_at = timezone.now() if eligible else None
        outbound_job.save(
            update_fields=[
                "local_cleanup_status",
                "local_cleanup_eligible_at",
                "updated_at",
            ],
        )
    emit_hub_export_audit_event(
        "hub_export.local_cleanup_policy_applied",
        outbound_job=outbound_job,
        source_node_key=source_node_key,
        local_cleanup_policy=outbound_job.local_cleanup_policy,
        local_cleanup_status=outbound_job.local_cleanup_status,
    )
    return outbound_job


def _validated_cleanup_receipt(
    outbound_job: OutboundHubTransferJob,
    *,
    source_node_key: str,
) -> HubMediaEnvelopeReceipt:
    if outbound_job.local_status != OutboundHubTransferJob.LocalStatus.COMPLETED:
        raise HubExportCleanupBlocked("Outbound Hub transfer is not completed.")
    if outbound_job.remote_transfer_status != "applied":
        raise HubExportCleanupBlocked("Hub has not reported an applied transfer.")
    if (
        outbound_job.local_cleanup_policy
        != OutboundHubTransferJob.LocalCleanupPolicy.ELIGIBLE_AFTER_VERIFIED_APPLY
    ):
        raise HubExportCleanupBlocked("Local cleanup policy retains processed media.")
    if outbound_job.local_cleanup_status not in {
        OutboundHubTransferJob.LocalCleanupStatus.ELIGIBLE,
        OutboundHubTransferJob.LocalCleanupStatus.CLEANING,
    }:
        raise HubExportCleanupBlocked("Outbound job is not cleanup-eligible.")
    if outbound_job.local_cleanup_eligible_at is None:
        raise HubExportCleanupBlocked("Cleanup eligibility has no durable timestamp.")
    if outbound_job.envelope_receipt is None:
        raise HubExportCleanupBlocked("Validated Hub envelope receipt is missing.")

    try:
        receipt = HubMediaEnvelopeReceipt.model_validate(outbound_job.envelope_receipt)
    except ValueError as exc:
        raise HubExportCleanupBlocked(
            "Persisted Hub envelope receipt is invalid.",
        ) from exc
    if receipt.source_node_key != source_node_key:
        raise HubExportCleanupBlocked("Hub receipt identifies another source node.")
    try:
        _validate_cleanup_receipt_identity(outbound_job, receipt=receipt)
    except ValueError as exc:
        raise HubExportCleanupBlocked(str(exc)) from exc
    if receipt.plaintext_sha256 != receipt.processed_media_hash:
        raise HubExportCleanupBlocked(
            "Hub receipt plaintext digest does not match processed media.",
        )
    return receipt


def _locked_cleanup_video(outbound_job: OutboundHubTransferJob) -> VideoFile:
    if outbound_job.resource_kind != OutboundHubTransferJob.ResourceKind.VIDEO:
        raise HubExportCleanupBlocked(
            "Only lease-protected processed videos are supported by local reaping.",
        )
    if outbound_job.video_file_id is None:
        raise HubExportCleanupBlocked("Outbound video reference is missing.")
    return VideoFile.objects.select_for_update().get(pk=outbound_job.video_file_id)


def _assert_video_is_idle(video: VideoFile) -> None:
    now = timezone.now()
    if MediaOperationLease.objects.filter(
        video_id=int(video.pk),
        expires_at__gt=now,
    ).exists():
        raise HubExportCleanupBlocked("Active media-operation lease blocks cleanup.")
    if VideoProcessingHistory.objects.filter(
        video_id=int(video.pk),
        status__in=[
            VideoProcessingHistory.STATUS_PENDING,
            VideoProcessingHistory.STATUS_RUNNING,
        ],
    ).exists():
        raise HubExportCleanupBlocked("Active video processing blocks cleanup.")


def _validate_local_processed_video(
    video: VideoFile,
    *,
    receipt: HubMediaEnvelopeReceipt,
) -> tuple[FieldFile, int]:
    field_file = video.processed_file
    storage_name = str(getattr(field_file, "name", "") or "").strip()
    if not storage_name:
        raise HubExportCleanupBlocked("Local processed-video storage name is missing.")
    if not field_file.storage.exists(storage_name):
        raise HubExportCleanupBlocked(
            "Local processed video is unexpectedly missing; preserve evidence as LOST.",
        )
    size = field_file_size(field_file)
    if size != receipt.plaintext_size:
        raise HubExportCleanupBlocked(
            "Local processed-video size changed after transfer.",
        )
    if get_file_hash(field_file) != receipt.plaintext_sha256:
        raise HubExportCleanupBlocked(
            "Local processed-video digest changed after transfer.",
        )
    return field_file, size


def cleanup_verified_local_processed_video(
    *,
    outbound_job_id: str,
    source_node_key: str,
    apply: bool = False,
) -> HubExportCleanupResult:
    """Reap one verified site copy without touching raw media or Hub state.

    Dry-run is the default. Apply uses a durable ``cleaning`` marker before the
    storage mutation so a worker restart can finish clearing model state after
    an already completed audited deletion. It refuses to run on a central hub.
    """

    _require_sender_deployment()
    # Network verification must not hold a database row lock. Recheck the exact
    # receipt under the cleanup locks before authorizing any local mutation.
    snapshot = OutboundHubTransferJob.objects.select_related(
        "source_center", "target_node"
    ).get(pk=outbound_job_id)
    source_node_key = snapshot.source_node_key or source_node_key
    verified_receipt = None
    if snapshot.local_cleanup_status != snapshot.LocalCleanupStatus.CLEANED:
        verified_receipt = _validated_cleanup_receipt(
            snapshot, source_node_key=source_node_key
        )
        try:
            _verify_remote_cleanup_media(snapshot, receipt=verified_receipt)
        except (
            requests.RequestException,
            OSError,
            ValueError,
            NetworkNode.DoesNotExist,
        ) as exc:
            raise HubExportCleanupBlocked(
                "Fresh Hub media verification failed; local files were retained."
            ) from exc
    with transaction.atomic():
        video = _locked_cleanup_video(snapshot)
        outbound_job = (
            OutboundHubTransferJob.objects.select_for_update(of=("self",))
            .select_related("video_file", "source_center", "target_node")
            .get(pk=outbound_job_id)
        )
        if outbound_job.video_file_id != video.pk:
            raise HubExportCleanupBlocked("Cleanup resource binding changed.")
        if (
            outbound_job.local_cleanup_status
            == OutboundHubTransferJob.LocalCleanupStatus.CLEANED
        ):
            return HubExportCleanupResult(
                outbound_job_id=str(outbound_job.pk),
                candidate_bytes=0,
                applied=apply,
                storage_object_deleted=False,
            )
        receipt = _validated_cleanup_receipt(
            outbound_job,
            source_node_key=source_node_key,
        )
        if receipt != verified_receipt:
            raise HubExportCleanupBlocked(
                "Cleanup receipt changed during Hub verification."
            )
        _assert_video_is_idle(video)
        if (
            apply
            and outbound_job.local_cleanup_status
            == OutboundHubTransferJob.LocalCleanupStatus.CLEANING
        ):
            candidate_bytes = receipt.plaintext_size
        else:
            _field_file, candidate_bytes = _validate_local_processed_video(
                video,
                receipt=receipt,
            )
        if not apply:
            return HubExportCleanupResult(
                outbound_job_id=str(outbound_job.pk),
                candidate_bytes=candidate_bytes,
                applied=False,
                storage_object_deleted=False,
            )
        set_outbound_local_cleanup_status(
            outbound_job, OutboundHubTransferJob.LocalCleanupStatus.CLEANING.value
        )
        outbound_job.save(update_fields=["local_cleanup_status", "updated_at"])

    with transaction.atomic():
        video = _locked_cleanup_video(snapshot)
        outbound_job = (
            OutboundHubTransferJob.objects.select_for_update(of=("self",))
            .select_related("video_file", "source_center", "target_node")
            .get(pk=outbound_job_id)
        )
        if outbound_job.video_file_id != video.pk:
            raise HubExportCleanupBlocked("Cleanup resource binding changed.")
        receipt = _validated_cleanup_receipt(
            outbound_job,
            source_node_key=source_node_key,
        )
        if receipt != verified_receipt:
            raise HubExportCleanupBlocked(
                "Cleanup receipt changed before local deletion."
            )
        _assert_video_is_idle(video)
        field_file = video.processed_file
        storage_name = str(getattr(field_file, "name", "") or "").strip()
        storage_object_deleted = False
        if storage_name and field_file.storage.exists(storage_name):
            current_size = field_file_size(field_file)
            if current_size != receipt.plaintext_size:
                raise HubExportCleanupBlocked(
                    "Local processed-video size changed while cleanup was pending.",
                )
            if get_file_hash(field_file) != receipt.plaintext_sha256:
                raise HubExportCleanupBlocked(
                    "Local processed-video digest changed while cleanup was pending.",
                )
            # Playback and its source share one local lifetime. Retire HLS first
            # so an interrupted deletion never leaves a cache without its master.
            delete_video_hls_artifacts(video, artifact_kind="processed")
            storage_object_deleted = safe_delete_field_file(
                field_file,
                missing_ok=False,
            )
            if field_file.storage.exists(storage_name):
                raise HubExportCleanupBlocked(
                    "Processed storage deletion did not complete."
                )
        else:
            # Resume a durable cleaning receipt after a prior storage deletion.
            delete_video_hls_artifacts(video, artifact_kind="processed")
        video.processed_file.name = ""
        video.save(update_fields=["processed_file", "date_modified"])

        set_outbound_local_cleanup_status(
            outbound_job, OutboundHubTransferJob.LocalCleanupStatus.CLEANED.value
        )
        outbound_job.local_cleanup_completed_at = timezone.now()
        outbound_job.save(
            update_fields=[
                "local_cleanup_status",
                "local_cleanup_completed_at",
                "updated_at",
            ],
        )
        emit_hub_export_audit_event(
            "hub_export.local_cleanup_completed",
            outbound_job=outbound_job,
            source_node_key=source_node_key,
            reclaimed_bytes=candidate_bytes,
            storage_object_deleted=storage_object_deleted,
        )
        return HubExportCleanupResult(
            outbound_job_id=str(outbound_job.pk),
            candidate_bytes=candidate_bytes,
            applied=True,
            storage_object_deleted=storage_object_deleted,
        )


@dataclass(frozen=True, slots=True)
class HubExportReapSummary:
    results: tuple[HubExportCleanupResult, ...]
    blocked_job_ids: tuple[str, ...]


def reap_verified_local_processed_videos(
    *,
    source_node_key: str,
    limit: int = 100,
    apply: bool = False,
) -> HubExportReapSummary:
    """Reap a bounded batch; a blocked job is reported and stays eligible.

    Every job is revalidated by ``cleanup_verified_local_processed_video``, so
    one job's lease, receipt or digest problem never stops the others.
    """
    if limit <= 0 or limit > 1000:
        raise ValueError("limit must be between 1 and 1000")
    job_ids = list(
        OutboundHubTransferJob.objects.filter(
            resource_kind=OutboundHubTransferJob.ResourceKind.VIDEO,
            local_cleanup_status__in=[
                OutboundHubTransferJob.LocalCleanupStatus.ELIGIBLE,
                OutboundHubTransferJob.LocalCleanupStatus.CLEANING,
            ],
        )
        .order_by("local_cleanup_eligible_at", "pk")
        .values_list("pk", flat=True)[:limit],
    )
    results: list[HubExportCleanupResult] = []
    blocked_job_ids: list[str] = []
    for job_id in job_ids:
        try:
            results.append(
                cleanup_verified_local_processed_video(
                    outbound_job_id=str(job_id),
                    source_node_key=source_node_key,
                    apply=apply,
                )
            )
        except HubExportCleanupBlocked as exc:
            blocked_job_ids.append(str(job_id))
            emit_hub_export_audit_event(
                "hub_export.local_cleanup_blocked",
                outbound_job_id=str(job_id),
                source_node_key=source_node_key,
                detail=str(exc),
            )
    return HubExportReapSummary(
        results=tuple(results),
        blocked_job_ids=tuple(blocked_job_ids),
    )
