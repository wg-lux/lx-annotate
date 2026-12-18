from __future__ import annotations

import json
import logging
from typing import TYPE_CHECKING

from celery import shared_task
from celery.signals import task_postrun
from django.conf import settings

if TYPE_CHECKING:
    from endoreg_db.services.video_files.timeline_backfill import (
        VideoTimelineBackfillResult,
    )

    from .hub.hub_export_reconciliation import HubExportReconciliationSummary


def _log_timeline_backfill(result: VideoTimelineBackfillResult) -> None:
    # Backend reports contain video IDs and sanitized reasons, never media paths.
    logging.getLogger(__name__).log(
        logging.ERROR if result.failed else logging.INFO,
        json.dumps({"event": "video_timeline_backfill_report", **result.to_dict()}),
    )


@shared_task(
    name="lx_annotate.dispatch_video_timeline_backfills",
    acks_late=True,
    reject_on_worker_lost=True,
    track_started=True,
)
def dispatch_video_timeline_backfills_task() -> int:
    """Report blockers and queue each recoverable video without decoding media."""
    from endoreg_db.services.video_files.timeline_backfill import (
        VideoTimelineBackfillStatus,
        backfill_video_timelines,
    )

    report = backfill_video_timelines(apply=False)
    _log_timeline_backfill(report)
    dispatched = 0
    for entry in report.entries:
        if entry.status == VideoTimelineBackfillStatus.CANDIDATE:
            backfill_video_timeline_task.delay(entry.video_id)
            dispatched += 1
    return dispatched


@shared_task(
    name="lx_annotate.backfill_video_timeline",
    priority=3,  # Shared media queue: interactive playback repair runs at 0.
    acks_late=True,
    reject_on_worker_lost=True,
    track_started=True,
)
def backfill_video_timeline_task(video_id: int) -> dict[str, object]:
    """Reclassify at execution; backend owns all verification, locking and writes."""
    from endoreg_db.services.video_files.timeline_backfill import (
        backfill_video_timelines,
    )

    report = backfill_video_timelines(apply=True, video_ids=[video_id])
    _log_timeline_backfill(report)
    if report.failed:
        raise RuntimeError(f"Timeline backfill failed for video {video_id}; see report")
    return report.to_dict()


@shared_task(
    name="lx_annotate.full_export_import",
    priority=3,  # Shared media queue: interactive playback repair runs at 0.
    acks_late=True,
    reject_on_worker_lost=True,
    track_started=True,
)
def full_export_import_task(session_id: str, apply: bool) -> str:
    """Verify or apply one browser-staged Full Export; replays are idempotent."""
    from uuid import UUID

    from .services.full_export_import import run

    return run(UUID(session_id), apply=bool(apply)).value


def _storage_deployed() -> bool:
    """Observers may run during an operator pause, never on a disabled deployment."""
    return getattr(settings, "ENDOREG_ENABLE_STORAGE_BALANCING", False) is True


def _storage_balancing_enabled() -> bool:
    """Re-check the runtime kill switch when a queued task actually starts."""

    from django.db.utils import OperationalError, ProgrammingError

    if not _storage_deployed():
        return False
    try:
        from endoreg_db.services.hub.storage_operator_control import (
            STORAGE_OPERATOR_CONTROL_CONTRACT_VERSION,
            get_storage_balancing_control_state,
        )

        if (
            STORAGE_OPERATOR_CONTROL_CONTRACT_VERSION
            != "hub-storage-operator-control-v1"
        ):
            return False
        return not bool(get_storage_balancing_control_state().is_paused)
    except (
        ImportError,
        AttributeError,
        OperationalError,
        ProgrammingError,
    ):
        return False


@shared_task(
    name="lx_annotate.dispatch_storage_operator_control_receipt",
    bind=True,
    acks_late=True,
    reject_on_worker_lost=True,
    track_started=True,
)
def dispatch_storage_operator_control_receipt_task(
    _task,
    operator_receipt_id: str,
) -> bool:
    """Dispatch one persisted operator intent through an at-least-once outbox."""

    from uuid import UUID

    from celery import chain
    from django.db import connection, transaction
    from django.utils import timezone
    from endoreg_db.models import StorageOperatorControlReceipt

    from .models import StorageOperatorDispatchReceipt

    receipt = StorageOperatorControlReceipt.objects.get(
        pk=UUID(str(operator_receipt_id))
    )
    if receipt.action not in {"pause", "resume"} and not _storage_deployed():
        return False
    failure: Exception | None = None
    with transaction.atomic():
        # Serialize publication even before the outbox row exists. A worker
        # crash releases the lock and permits replay of the same receipt.
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT pg_try_advisory_xact_lock(%s)",
                [int.from_bytes(receipt.pk.bytes[:8], signed=True)],
            )
            if not cursor.fetchone()[0]:
                return False
        dispatch, _ = StorageOperatorDispatchReceipt.objects.get_or_create(
            operator_receipt_id=receipt.pk,
            defaults={
                "action": str(receipt.action),
                "control_version": int(receipt.control_version),
            },
        )
        action = str(receipt.action)
        if dispatch.action != action or dispatch.control_version != int(
            receipt.control_version,
        ):
            raise RuntimeError("operator dispatch identity does not match its receipt")
        if dispatch.status == StorageOperatorDispatchReceipt.Status.DISPATCHED:
            return False

        dispatch.attempt_count += 1
        try:
            if action == "reconcile":
                reconcile_storage_inventories_task.delay(str(receipt.pk))
            elif action in {"rebalance", "retry"}:
                chain(
                    sync_storage_node_telemetry_task.si(),
                    reconcile_storage_balancing_task.si(),
                ).delay()
            elif action not in {"pause", "resume"}:
                raise RuntimeError("unknown storage operator action")
        except Exception as exc:
            # Commit the pending attempt and diagnostic before propagating.
            dispatch.last_error = f"{type(exc).__name__}: {exc}"[:255]
            failure = exc
        else:
            dispatch.status = StorageOperatorDispatchReceipt.Status.DISPATCHED
            dispatch.dispatched_at = timezone.now()
            dispatch.last_error = ""
        dispatch.save(
            update_fields=["attempt_count", "last_error", "status", "dispatched_at"],
        )
    if failure is not None:
        raise failure
    return True


@shared_task(
    name="lx_annotate.dispatch_pending_storage_operator_controls",
    bind=True,
    acks_late=True,
    reject_on_worker_lost=True,
    track_started=True,
)
def dispatch_pending_storage_operator_controls_task(_task) -> int:
    """Requeue a bounded set of persisted operator intents after broker failure."""
    if not _storage_deployed():
        return 0

    from endoreg_db.models import StorageOperatorControlReceipt

    from .models import StorageOperatorDispatchReceipt

    dispatched_ids = StorageOperatorDispatchReceipt.objects.filter(
        status=StorageOperatorDispatchReceipt.Status.DISPATCHED,
    ).values_list("operator_receipt_id", flat=True)
    pending_ids = list(
        StorageOperatorControlReceipt.objects.exclude(pk__in=dispatched_ids)
        .order_by("control_version", "pk")
        .values_list("pk", flat=True)[:100],
    )
    for receipt_id in pending_ids:
        dispatch_storage_operator_control_receipt_task.delay(str(receipt_id))
    return len(pending_ids)


@shared_task(
    name="lx_annotate.run_outbound_hub_transfer_job",
    bind=True,
    acks_late=True,
    reject_on_worker_lost=True,
    track_started=True,
)
def run_outbound_hub_transfer_job_task(
    _task,
    outbound_job_id: str,
    source_node_key: str,
) -> bool:
    from .hub.hub_export_reconciliation import (
        hub_export_max_retries,
        is_retryable_outbound_failure,
    )
    from .hub.hub_export_worker import run_outbound_transfer_job

    result = run_outbound_transfer_job(
        outbound_job_id=str(outbound_job_id),
        source_node_key=str(source_node_key),
    )
    if is_retryable_outbound_failure(result):
        retry_count = max(int(result.retry_count or 0), 1)
        countdown = min(30 * (2 ** (retry_count - 1)), 15 * 60)
        raise _task.retry(
            exc=RuntimeError(result.last_error),
            countdown=countdown,
            max_retries=hub_export_max_retries(),
        )
    return True


@shared_task(
    name="lx_annotate.stage_ready_video_for_hub_transfer",
    bind=True,
    acks_late=True,
    reject_on_worker_lost=True,
    track_started=True,
)
def stage_ready_video_for_hub_transfer_task(
    _task,
    video_id: int,
    processed_file_sha256: str,
    approved_by_user_id: int,
) -> str:
    from .hub.hub_export_staging import stage_ready_video_for_hub_transfer

    return stage_ready_video_for_hub_transfer(
        video_id=int(video_id),
        processed_file_sha256=str(processed_file_sha256),
        approved_by_user_id=int(approved_by_user_id),
    ).value


@shared_task(
    name="lx_annotate.reap_verified_local_processed_videos",
    bind=True,
    acks_late=True,
    reject_on_worker_lost=True,
    track_started=True,
)
def reap_verified_local_processed_videos_task(_task) -> dict[str, int]:
    from .hub.hub_export_cleanup import reap_verified_local_processed_videos
    from .hub.hub_export_jobs import get_default_source_node

    source_node = get_default_source_node()
    if source_node is None:
        raise RuntimeError("No active site node is configured for outbound hub export.")
    summary = reap_verified_local_processed_videos(
        source_node_key=str(source_node.node_key),
        limit=25,
        apply=True,
    )
    return {
        "cleaned_count": sum(
            1 for result in summary.results if result.storage_object_deleted
        ),
        "reclaimed_bytes": sum(
            result.candidate_bytes
            for result in summary.results
            if result.storage_object_deleted
        ),
        "blocked_count": len(summary.blocked_job_ids),
    }


@shared_task(
    name="lx_annotate.reconcile_outbound_hub_transfer_job",
    bind=True,
    acks_late=True,
    reject_on_worker_lost=True,
    track_started=True,
)
def reconcile_outbound_hub_transfer_job_task(
    _task,
    outbound_job_id: str,
    source_node_key: str,
) -> bool:
    from .hub.hub_export_reconciliation import reconcile_outbound_transfer_job

    reconcile_outbound_transfer_job(
        outbound_job_id=str(outbound_job_id),
        source_node_key=str(source_node_key),
    )
    return True


@shared_task(
    name="lx_annotate.recover_stale_outbound_hub_transfer_jobs",
    bind=True,
    acks_late=True,
    reject_on_worker_lost=True,
    track_started=True,
)
def recover_stale_outbound_hub_transfer_jobs_task(
    _task,
    source_node_key: str,
) -> HubExportReconciliationSummary:
    from .hub.hub_export_reconciliation import recover_stale_outbound_transfer_jobs

    return recover_stale_outbound_transfer_jobs(
        source_node_key=str(source_node_key),
    )


@shared_task(
    name="lx_annotate.execute_storage_balance_work_item",
    bind=True,
    acks_late=True,
    reject_on_worker_lost=True,
    track_started=True,
    autoretry_for=(ConnectionError, TimeoutError),
    retry_backoff=True,
    retry_jitter=True,
    max_retries=8,
)
def execute_storage_balance_work_item_task(_task, work_item_id: str) -> bool:
    if not _storage_balancing_enabled():
        return False
    from uuid import UUID

    from .hub.storage_balance_worker import (
        StorageBalanceWorkCancelled,
        execute_storage_balance_work_item,
    )

    try:
        result = execute_storage_balance_work_item(work_item_id=UUID(str(work_item_id)))
    except StorageBalanceWorkCancelled:
        return False
    execute_storage_rotation_cleanup_task.delay(str(result.rotation_id))
    return True


@shared_task(
    name="lx_annotate.reconcile_storage_balancing",
    bind=True,
    acks_late=True,
    reject_on_worker_lost=True,
    track_started=True,
)
def reconcile_storage_balancing_task(_task) -> int:
    if not _storage_balancing_enabled():
        return 0
    from endoreg_db.services.hub.storage_balancing import reconcile_storage_balancing

    from .hub.storage_balance_worker import StorageBalancingRuntimeConfig

    runtime = StorageBalancingRuntimeConfig.from_environment()
    work_items = reconcile_storage_balancing(policy=runtime.balancing_policy())
    for work_item in work_items:
        execute_storage_balance_work_item_task.delay(str(work_item.pk))
    return len(work_items)


@shared_task(
    name="lx_annotate.recover_storage_balance_work_items",
    bind=True,
    acks_late=True,
    reject_on_worker_lost=True,
    track_started=True,
)
def recover_storage_balance_work_items_task(_task) -> int:
    """Re-dispatch persisted, non-terminal rotations after worker loss/restart."""
    if not _storage_balancing_enabled():
        return 0
    from .hub.storage_balance_worker import StorageBalancingRuntimeConfig
    from .hub.storage_recovery import plan_storage_balance_recovery

    maximum = StorageBalancingRuntimeConfig.from_environment().max_work_items
    plan = plan_storage_balance_recovery(maximum=maximum)
    for work_item_id in plan.redispatch_ids:
        execute_storage_balance_work_item_task.delay(str(work_item_id))
    return len(plan.redispatch_ids)


@shared_task(
    name="lx_annotate.execute_storage_rotation_cleanup",
    bind=True,
    acks_late=True,
    reject_on_worker_lost=True,
    track_started=True,
    autoretry_for=(ConnectionError, TimeoutError),
    retry_backoff=True,
    retry_jitter=True,
    max_retries=8,
)
def execute_storage_rotation_cleanup_task(_task, rotation_id: str) -> str:
    if not _storage_balancing_enabled():
        return "paused"
    from uuid import UUID

    from .hub.storage_balance_worker import execute_storage_rotation_cleanup

    result = execute_storage_rotation_cleanup(rotation_id=UUID(str(rotation_id)))
    return result.state


@shared_task(
    name="lx_annotate.reconcile_storage_rotation_cleanup",
    bind=True,
    acks_late=True,
    reject_on_worker_lost=True,
    track_started=True,
)
def reconcile_storage_rotation_cleanup_task(_task) -> int:
    if not _storage_balancing_enabled():
        return 0
    from endoreg_db.models import StorageRotation

    from .hub.storage_balance_worker import StorageBalancingRuntimeConfig

    maximum = StorageBalancingRuntimeConfig.from_environment().max_work_items
    rotation_ids = list(
        StorageRotation.objects.filter(
            state__in=[
                StorageRotation.State.COMMITTED,
                StorageRotation.State.CLEANUP_DEFERRED,
            ],
        )
        .order_by("updated_at", "pk")
        .values_list("pk", flat=True)[:maximum],
    )
    for rotation_id in rotation_ids:
        execute_storage_rotation_cleanup_task.delay(str(rotation_id))
    return len(rotation_ids)


@shared_task(
    name="lx_annotate.sync_storage_node_telemetry",
    bind=True,
    acks_late=True,
    reject_on_worker_lost=True,
    track_started=True,
)
def sync_storage_node_telemetry_task(_task) -> dict[str, int]:
    if not _storage_deployed():
        return {"configured": 0, "healthy": 0, "failed": 0}
    from .hub.storage_telemetry import sync_storage_node_telemetry

    summary = sync_storage_node_telemetry()
    return {
        "configured": summary.configured,
        "healthy": summary.healthy,
        "failed": summary.failed,
    }


@shared_task(
    name="lx_annotate.reconcile_storage_inventories",
    bind=True,
    acks_late=True,
    reject_on_worker_lost=True,
    track_started=True,
)
def reconcile_storage_inventories_task(
    _task,
    run_key: str | None = None,
) -> dict[str, int]:
    from uuid import uuid4

    if not _storage_deployed():
        return {
            "configured_nodes": 0,
            "reconciled_nodes": 0,
            "failed_nodes": 0,
            "pages": 0,
            "observations": 0,
        }
    from .hub.storage_reconciliation import reconcile_storage_inventories

    stable_run_key = run_key or getattr(_task.request, "id", None) or str(uuid4())
    summary = reconcile_storage_inventories(run_key=str(stable_run_key))
    return {
        "configured_nodes": summary.configured_nodes,
        "reconciled_nodes": summary.reconciled_nodes,
        "failed_nodes": summary.failed_nodes,
        "pages": summary.pages,
        "observations": summary.observations,
    }


@shared_task(
    name="lx_annotate.expire_storage_reservations",
    bind=True,
    acks_late=True,
    reject_on_worker_lost=True,
    track_started=True,
)
def expire_storage_reservations_task(_task) -> int:
    if not _storage_deployed():
        return 0
    from .hub.storage_balance_worker import (
        StorageBalancingRuntimeConfig,
        expire_due_storage_reservations,
    )

    maximum = StorageBalancingRuntimeConfig.from_environment().max_work_items
    return expire_due_storage_reservations(maximum=maximum)


@shared_task(
    name="lx_annotate.cleanup_retired_storage_envelope",
    bind=True,
    acks_late=True,
    reject_on_worker_lost=True,
    track_started=True,
    autoretry_for=(ConnectionError, TimeoutError),
    retry_backoff=True,
    retry_jitter=True,
    max_retries=8,
)
def cleanup_retired_storage_envelope_task(_task, evidence_id: str) -> bool:
    if not _storage_balancing_enabled():
        return False
    from uuid import UUID

    from .hub.storage_balance_worker import default_storage_client_factory
    from .hub.storage_rekey import cleanup_retired_rekey_evidence

    cleanup_retired_rekey_evidence(
        evidence_id=UUID(str(evidence_id)),
        client_factory=default_storage_client_factory,
    )
    return True


@shared_task(
    name="lx_annotate.reconcile_retired_storage_envelopes",
    bind=True,
    acks_late=True,
    reject_on_worker_lost=True,
    track_started=True,
)
def reconcile_retired_storage_envelopes_task(_task) -> int:
    if not _storage_balancing_enabled():
        return 0
    from endoreg_db.models import StorageTransferEvidence

    from .hub.storage_balance_worker import StorageBalancingRuntimeConfig

    maximum = StorageBalancingRuntimeConfig.from_environment().max_work_items
    evidence_ids = list(
        StorageTransferEvidence.objects.filter(
            state=StorageTransferEvidence.State.RETIRED,
        )
        .order_by("retired_at", "pk")
        .values_list("pk", flat=True)[:maximum],
    )
    for evidence_id in evidence_ids:
        cleanup_retired_storage_envelope_task.delay(str(evidence_id))
    return len(evidence_ids)


@shared_task(
    name="lx_annotate.ingest_processed_storage_artifact",
    bind=True,
    acks_late=True,
    reject_on_worker_lost=True,
    track_started=True,
    autoretry_for=(ConnectionError, TimeoutError),
    retry_backoff=True,
    retry_jitter=True,
    max_retries=8,
)
def ingest_processed_storage_artifact_task(
    _task,
    *,
    artifact_key: str,
    artifact_kind: str,
    source_path: str,
    residency_key: str,
    idempotency_key: str,
    media_lease_video_id: int | None = None,
) -> str:
    if not _storage_balancing_enabled():
        raise RuntimeError("storage balancing is paused by deployment policy")
    from pathlib import Path

    from .hub.storage_ingest import (
        ProcessedStorageIngestRequest,
        ingest_processed_storage_artifact,
    )
    from .hub.storage_transfer_client import (
        StorageTransferArtifactKind,
        StorageTransferClient,
    )

    result = ingest_processed_storage_artifact(
        request=ProcessedStorageIngestRequest(
            artifact_key=artifact_key,
            artifact_kind=StorageTransferArtifactKind(artifact_kind),
            source_path=Path(source_path),
            residency_key=residency_key,
            idempotency_key=idempotency_key,
            media_lease_video_id=media_lease_video_id,
        ),
        client_factory=StorageTransferClient.from_environment,
    )
    return str(result.placement_id)


@shared_task(
    name="lx_annotate.publish_storage_artifact",
    bind=True,
    acks_late=True,
    reject_on_worker_lost=True,
    track_started=True,
    autoretry_for=(ConnectionError, TimeoutError),
    retry_backoff=True,
    retry_jitter=True,
    max_retries=8,
)
def publish_storage_artifact_task(_task, publication_id: str) -> str:
    """Publish one durable, hash-bound processed-media generation."""
    if not _storage_balancing_enabled():
        raise RuntimeError("storage balancing is paused by deployment policy")
    from uuid import UUID

    from .hub.storage_publication import publish_storage_artifact

    result = publish_storage_artifact(UUID(str(publication_id)))
    return str(result.placement_id)


@shared_task(
    name="lx_annotate.dispatch_pending_storage_publications",
    bind=True,
    acks_late=True,
    reject_on_worker_lost=True,
    track_started=True,
)
def dispatch_pending_storage_publications_task(_task) -> int:
    """Recover broker loss and abandoned publication attempts."""
    if not _storage_balancing_enabled():
        return 0
    from .hub.storage_balance_worker import StorageBalancingRuntimeConfig
    from .hub.storage_publication import (
        discover_storage_publications,
        pending_storage_publication_ids,
    )

    limit = StorageBalancingRuntimeConfig.from_environment().max_work_items
    discover_storage_publications(limit=limit)
    publication_ids = pending_storage_publication_ids(limit=limit)
    for publication_id in publication_ids:
        publish_storage_artifact_task.delay(str(publication_id))
    return len(publication_ids)


@shared_task(
    name="lx_annotate.run_video_transcode_job",
    priority=3,  # Shared media queue: interactive playback repair runs at 0.
    bind=True,
    acks_late=True,
    reject_on_worker_lost=True,
    track_started=True,
)
def run_video_transcode_job_task(_task, job_id: str) -> str:
    from .services.video_transcode_jobs import execute_video_transcode

    return execute_video_transcode(job_id)


def _timeline_sample(video_id: int) -> list[int | None]:
    from endoreg_db.models import Frame

    # Even 3,000 twenty-digit u64 values fit the 64 KiB wire limit.
    return list(
        Frame.objects.filter(video_id=video_id)
        .order_by("frame_number")
        .values_list("presentation_timestamp", flat=True)[:3000]
    )


@task_postrun.connect
def schedule_timeline_sample(
    sender, state, retval, args, kwargs, task_id=None, **_extra
):
    """Only site workers see task arguments. Never forward a Celery signature."""
    if state != "SUCCESS" or sender.name not in {
        "lx_annotate.backfill_video_timeline",
        "endoreg_db.tasks.video_hls_materialization",
        "endoreg_db.video_post_validation_rebuild",
        "endoreg_db.video_temporal_inference",
    }:
        return
    if not getattr(settings, "LX_ATOMIC_TIMELINE_AUDIT", False) or not retval:
        return
    if sender.name == "lx_annotate.backfill_video_timeline" and not retval[
        "counts"
    ].get("backfilled"):
        return
    video_id = args[0] if args else kwargs.get("video_id")
    if type(video_id) is int and video_id > 0:
        from uuid import NAMESPACE_URL, uuid5

        audit_id = (
            uuid5(NAMESPACE_URL, f"lx_annotate.audit_timeline_sample/{task_id}")
            if task_id
            else None
        )
        audit_timeline_sample.apply_async(
            args=(video_id,), task_id=str(audit_id) if audit_id else None, retry=False
        )


@shared_task(
    name="lx_annotate.audit_timeline_sample",
    bind=True,
    acks_late=True,
    reject_on_worker_lost=True,
    max_retries=36,
)
def audit_timeline_sample(
    task, video_id: int, receipt: str | None = None, expected: int | None = None
) -> dict[str, str | int]:
    """Sample exact PTS on site. Poll asynchronously without repeating clinical work."""
    from uuid import UUID

    from kombu.exceptions import OperationalError
    from redis.exceptions import ConnectionError, TimeoutError

    from .atomic_compute import AtomicCompute

    if not getattr(settings, "LX_ATOMIC_TIMELINE_AUDIT", False):
        return {"status": "disabled"}
    client = AtomicCompute.from_settings()
    try:
        if receipt is None:
            sample = _timeline_sample(video_id)
            ticks = [tick for tick in sample if tick is not None]
            if len(ticks) < 2 or len(ticks) != len(sample):
                logging.getLogger(__name__).warning("Timeline sample incomplete")
                return {"status": "unresolvable"}
            origin = min(ticks)
            expected = ticks[-1] - ticks[0]
            receipt = str(
                client.submit(
                    "timeline_span",
                    [t - origin for t in ticks],
                    request_id=task.request.id,
                )
            )
        outcome = client.result(UUID(receipt))
    except (OperationalError, ConnectionError, TimeoutError) as error:
        if task.request.retries >= 3 and receipt is None:
            raise
        raise task.retry(exc=error, args=(video_id, receipt, expected), countdown=10)
    if outcome is None:
        raise task.retry(args=(video_id, receipt, expected), countdown=10)
    if outcome["status"] == "done" and outcome["result"] != expected:
        raise ValueError("Timeline span receipt does not match the submitted sample")
    if outcome["status"] != "done":
        logging.getLogger(__name__).warning("Timeline sample %s", outcome["status"])
    return outcome
