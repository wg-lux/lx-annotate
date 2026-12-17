from __future__ import annotations

from datetime import timedelta
from typing import TypedDict

import requests
from cryptography.exceptions import InvalidTag
from django.conf import settings
from django.db import transaction
from django.utils import timezone
from endoreg_db.models import NetworkNode
from endoreg_db.services.hub.outbound_transfer_state import (
    TRANSITION_FIELDS,
    apply_outbound_transfer_event,
)
from endoreg_db.utils.rust_backend import HubTransferEvent, hub_failure_is_retryable

from ..models import OutboundHubTransferJob
from .hub_export_audit import emit_hub_export_audit_event
from .hub_export_contracts import HubExportFailureClass
from .hub_export_envelope import (
    PreparedHubExportEnvelope,
    resolve_hub_export_envelope_config,
)
from .hub_export_status import (
    RemoteTransferIntegrityError,
    apply_remote_status,
    mark_outbound_job_failure,
    validate_envelope_receipt,
)
from .hub_export_worker import (
    TRANSIENT_LOCAL_ERRORS,
    RemoteTransferAuthorizationError,
    RemoteTransferConfigurationError,
    _prepare_media_envelope,
    fetch_remote_transfer_status,
    outbound_job_execution,
    resolve_outbound_node_secret,
)


class HubExportReconciliationSummary(TypedDict):
    scanned: int
    recovered: int
    redispatched: int
    failed: int
    skipped: int


_IN_FLIGHT_STATUSES = {
    OutboundHubTransferJob.LocalStatus.REGISTERING,
    OutboundHubTransferJob.LocalStatus.AWAITING_MEDIA,
    OutboundHubTransferJob.LocalStatus.UPLOADING,
}

_REDISPATCH_STATUSES = {
    OutboundHubTransferJob.LocalStatus.QUEUED,
    OutboundHubTransferJob.LocalStatus.FAILED,
}

_RETRYABLE_FAILURE_PREFIXES = (
    "Hub transfer registration failed:",
    "Hub transfer media upload failed:",
    "Hub transfer reconciliation failed for stale in-flight job:",
)


def hub_export_stale_after() -> timedelta:
    seconds = int(
        getattr(settings, "LX_ANNOTATE_HUB_EXPORT_STALE_AFTER_SECONDS", 25200)
    )
    return timedelta(seconds=max(seconds, 60))


def hub_export_max_retries() -> int:
    retries = int(getattr(settings, "LX_ANNOTATE_HUB_EXPORT_MAX_RETRIES", 5))
    return max(retries, 0)


def _is_stale(job: OutboundHubTransferJob, *, now=None) -> bool:
    current_time = now or timezone.now()
    last_seen = max(
        (
            value
            for value in (
                job.last_attempt_at,
                job.media_upload_started_at,
                job.registration_started_at,
                job.queued_at,
            )
            if value is not None
        ),
        default=job.updated_at,
    )
    if last_seen is None:
        return False
    return current_time - last_seen >= hub_export_stale_after()


def is_retryable_outbound_failure(job: OutboundHubTransferJob) -> bool:
    if int(job.retry_count or 0) >= hub_export_max_retries():
        return False
    if job.failure_class:
        return hub_failure_is_retryable(job.failure_class)
    # Historical jobs predate failure_class; retain their recorded retry contract.
    return str(
        job.last_error or "",
    ).startswith(_RETRYABLE_FAILURE_PREFIXES)


def _redispatch_outbound_job(
    job: OutboundHubTransferJob,
    *,
    source_node_key: str,
    require_stale: bool = True,
) -> bool:
    from lx_annotate.tasks import run_outbound_hub_transfer_job_task

    from .hub_export_state import other_generation_blocks_dispatch

    with transaction.atomic():
        if other_generation_blocks_dispatch(job):
            return False
        locked = OutboundHubTransferJob.objects.select_for_update().get(pk=job.pk)
        # A concurrent retry may have queued the job since reconciliation.
        # Never turn that stale failure into a second dispatch.
        if locked.local_status != job.local_status:
            return False
        source_node_key = locked.source_node_key or source_node_key
        if require_stale and not _is_stale(locked):
            return False
        failed = locked.local_status == OutboundHubTransferJob.LocalStatus.FAILED
        if failed and not is_retryable_outbound_failure(locked):
            return False
        if not apply_outbound_transfer_event(
            locked,
            HubTransferEvent.RETRY if failed else HubTransferEvent.REDISPATCH,
        ):
            return False
        locked.queued_at = timezone.now()
        locked.save(update_fields=[*TRANSITION_FIELDS, "queued_at", "updated_at"])
        emit_hub_export_audit_event(
            "hub_export.recovery_redispatched",
            outbound_job=locked,
            source_node_key=source_node_key,
        )
        job_id = str(locked.pk)
        transaction.on_commit(
            lambda: run_outbound_hub_transfer_job_task.delay(
                job_id,
                source_node_key,
            ),
        )
    return True


def reconcile_outbound_transfer_job(
    *,
    outbound_job_id: str,
    source_node_key: str,
    source_secret: str | None = None,
    request_timeout_s: int = 60,
) -> OutboundHubTransferJob:
    with outbound_job_execution(outbound_job_id) as acquired:
        if not acquired:
            return OutboundHubTransferJob.objects.get(pk=outbound_job_id)
        return _reconcile_outbound_transfer_job(
            outbound_job_id=outbound_job_id,
            source_node_key=source_node_key,
            source_secret=source_secret,
            request_timeout_s=request_timeout_s,
        )


def _reconcile_outbound_transfer_job(
    *,
    outbound_job_id: str,
    source_node_key: str,
    source_secret: str | None,
    request_timeout_s: int,
) -> OutboundHubTransferJob:
    outbound_job = OutboundHubTransferJob.objects.select_related(
        "source_center",
        "target_node",
    ).get(pk=outbound_job_id)
    if outbound_job.source_node_key and outbound_job.source_node_key != source_node_key:
        source_node_key = outbound_job.source_node_key
        source_secret = None
    if outbound_job.local_status in {
        OutboundHubTransferJob.LocalStatus.MARKED,
        OutboundHubTransferJob.LocalStatus.QUEUED,
        OutboundHubTransferJob.LocalStatus.COMPLETED,
    }:
        return outbound_job

    try:
        source_node = NetworkNode.objects.get(node_key=source_node_key, is_active=True)
        secret = resolve_outbound_node_secret(
            source_node_key=source_node_key,
            explicit_secret=source_secret,
        )
        remote_status = fetch_remote_transfer_status(
            outbound_job=outbound_job,
            source_node=source_node,
            secret=secret,
            request_timeout_s=request_timeout_s,
        )
    except RemoteTransferAuthorizationError as exc:
        return mark_outbound_job_failure(
            outbound_job,
            error_message=str(exc),
            source_node_key=source_node_key,
            failure_class=HubExportFailureClass.AUTHORIZATION_DENIAL,
            retryable=False,
        )
    except RemoteTransferConfigurationError as exc:
        return mark_outbound_job_failure(
            outbound_job,
            error_message=f"Hub transfer reconciliation request rejected: {exc}",
            source_node_key=source_node_key,
            failure_class=HubExportFailureClass.CONFIGURATION_REJECTION,
            retryable=False,
            remote_http_status=exc.status_code,
            rejection_code=exc.rejection_code,
            rejection_phase=exc.rejection_phase,
            rejection_error_fields=exc.error_fields,
        )
    except requests.RequestException as exc:
        if _is_stale(outbound_job):
            emit_hub_export_audit_event(
                "hub_export.recovery_stale_failure",
                outbound_job=outbound_job,
                error=str(exc),
            )
            return mark_outbound_job_failure(
                outbound_job,
                error_message=(
                    f"Hub transfer reconciliation failed for stale in-flight job: {exc}"
                ),
                source_node_key=source_node_key,
                failure_class=HubExportFailureClass.TRANSIENT_RETRY,
            )
        emit_hub_export_audit_event(
            "hub_export.reconciliation_deferred",
            outbound_job=outbound_job,
            source_node_key=source_node_key,
            error=str(exc),
        )
        return outbound_job
    except (
        NetworkNode.DoesNotExist,
        OSError,
        ValueError,
    ) as exc:
        return mark_outbound_job_failure(
            outbound_job,
            error_message=f"Hub transfer reconciliation configuration rejected: {exc}",
            source_node_key=source_node_key,
            failure_class=HubExportFailureClass.CONFIGURATION_REJECTION,
            retryable=False,
        )

    prepared: PreparedHubExportEnvelope | None = None
    try:
        validated_receipt = None
        if remote_status.get("transfer_status") == "applied":
            prepared = _prepare_media_envelope(
                outbound_job=outbound_job,
                source_node=source_node,
                config=resolve_hub_export_envelope_config(),
            )
            validated_receipt = validate_envelope_receipt(
                response_data=remote_status,
                prepared=prepared,
            )
        apply_remote_status(
            outbound_job,
            remote_status,
            expected_source_node_key=source_node_key,
            validated_receipt=validated_receipt,
        )
        if prepared is not None:
            prepared.cleanup()
    except RemoteTransferIntegrityError as exc:
        mark_outbound_job_failure(
            outbound_job,
            error_message=f"Hub transfer acknowledgement inconsistent: {exc}",
            source_node_key=source_node_key,
            failure_class=HubExportFailureClass.INTEGRITY_INCONSISTENCY,
            retryable=False,
        )
        if prepared is not None:
            prepared.cleanup()
        return outbound_job
    except TRANSIENT_LOCAL_ERRORS as exc:
        if outbound_job.local_status == outbound_job.LocalStatus.COMPLETED:
            raise
        # The hub outcome is known but cannot be verified locally yet. Keep the
        # in-flight state so the next sweep checks the same transfer again.
        emit_hub_export_audit_event(
            "hub_export.reconciliation_deferred",
            outbound_job=outbound_job,
            source_node_key=source_node_key,
            error=str(exc),
        )
        return outbound_job
    except (InvalidTag, OSError, ValueError) as exc:
        if outbound_job.local_status == outbound_job.LocalStatus.COMPLETED:
            raise
        mark_outbound_job_failure(
            outbound_job,
            error_message=f"Hub transfer reconciliation receipt rejected: {exc}",
            source_node_key=source_node_key,
            failure_class=HubExportFailureClass.CONFIGURATION_REJECTION,
            retryable=False,
        )
        if prepared is not None:
            prepared.cleanup()
        return outbound_job
    emit_hub_export_audit_event(
        "hub_export.reconciled",
        outbound_job=outbound_job,
        source_node_key=source_node_key,
        remote_transfer_status=outbound_job.remote_transfer_status,
    )
    return outbound_job


def _recover_stale_outbound_job(
    job: OutboundHubTransferJob,
    *,
    summary: HubExportReconciliationSummary,
    source_node_key: str,
    source_secret: str | None,
    request_timeout_s: int,
) -> None:
    if not _is_stale(job):
        summary["skipped"] += 1
        return
    summary["scanned"] += 1
    previous_status = job.local_status
    if previous_status == OutboundHubTransferJob.LocalStatus.QUEUED:
        if int(job.retry_count or 0) >= hub_export_max_retries():
            summary["failed"] += 1
            return
        if _redispatch_outbound_job(job, source_node_key=source_node_key):
            summary["recovered"] += 1
            summary["redispatched"] += 1
        else:
            summary["skipped"] += 1
        return
    if previous_status == OutboundHubTransferJob.LocalStatus.FAILED:
        if not is_retryable_outbound_failure(job):
            summary["skipped"] += 1
            return
        if _redispatch_outbound_job(job, source_node_key=source_node_key):
            summary["recovered"] += 1
            summary["redispatched"] += 1
        else:
            summary["skipped"] += 1
        return
    reconciled = reconcile_outbound_transfer_job(
        outbound_job_id=str(job.pk),
        source_node_key=source_node_key,
        source_secret=source_secret,
        request_timeout_s=request_timeout_s,
    )
    if reconciled.local_status == OutboundHubTransferJob.LocalStatus.FAILED:
        if is_retryable_outbound_failure(reconciled):
            if _redispatch_outbound_job(
                reconciled,
                source_node_key=source_node_key,
                require_stale=False,
            ):
                summary["recovered"] += 1
                summary["redispatched"] += 1
            else:
                summary["skipped"] += 1
        else:
            summary["failed"] += 1
    elif reconciled.local_status != previous_status:
        summary["recovered"] += 1
    else:
        summary["skipped"] += 1


def recover_stale_outbound_transfer_jobs(
    *,
    source_node_key: str,
    source_secret: str | None = None,
    request_timeout_s: int = 60,
) -> HubExportReconciliationSummary:
    summary: HubExportReconciliationSummary = {
        "scanned": 0,
        "recovered": 0,
        "redispatched": 0,
        "failed": 0,
        "skipped": 0,
    }
    queryset = OutboundHubTransferJob.objects.filter(
        local_status__in=_IN_FLIGHT_STATUSES | _REDISPATCH_STATUSES,
    )
    first_error: Exception | None = None
    error_count = 0
    for job in queryset:
        try:
            _recover_stale_outbound_job(
                job,
                summary=summary,
                source_node_key=source_node_key,
                source_secret=source_secret,
                request_timeout_s=request_timeout_s,
            )
        except Exception as exc:
            # One unrecoverable job must not stop the remaining transfers.
            first_error = first_error or exc
            error_count += 1
            summary["failed"] += 1
            emit_hub_export_audit_event(
                "hub_export.recovery_job_error",
                outbound_job=job,
                source_node_key=source_node_key,
                error_type=type(exc).__name__,
            )
    if first_error is not None:
        raise RuntimeError(
            f"Hub export recovery could not process {error_count} job(s)."
        ) from first_error
    return summary
