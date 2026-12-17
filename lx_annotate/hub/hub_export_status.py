"""Validated hub acknowledgements and durable outbound status transitions.

Worker and reconciliation entrypoints share this owner. Media timing stays in
endoreg_db's presentation-timestamp services and the lx_dtypes contracts.
"""

from __future__ import annotations

from typing import TypedDict

from django.db import transaction
from django.utils import timezone
from endoreg_db.models.hub.transfer_job import TransferJob
from endoreg_db.services.hub.outbound_transfer_state import (
    apply_outbound_transfer_event,
    lock_outbound_job,
)
from endoreg_db.utils.rust_backend import HubTransferEvent
from lx_dtypes.models.contracts.hub_media_envelope import (
    HubMediaEnvelopeReceipt,
    validate_hub_media_receipt_matches_envelope,
)

from ..models import OutboundHubTransferJob
from .hub_export_audit import emit_hub_export_audit_event
from .hub_export_cleanup import apply_completed_export_cleanup_policy
from .hub_export_contracts import HubExportFailureClass
from .hub_export_envelope import PreparedHubExportEnvelope


class RemoteTransferStatusPayload(TypedDict, total=False):
    id: str
    transfer_key: str
    source_node_key: str
    target_node_key: str
    source_center_key: str
    resource_kind: str
    resource_hash: str
    processed_media_hash: str
    transfer_mode: str
    transfer_status: str
    processing_decision: str
    payload_schema_version: str
    status_detail: str
    envelope_receipt: dict[str, object]
    media_verified: bool


class RemoteTransferIntegrityError(ValueError):
    """The hub acknowledgement does not match the outbound transfer identity."""


def outbound_resource_hash(outbound_job: OutboundHubTransferJob) -> str:
    resource = (
        outbound_job.video_file
        if outbound_job.resource_kind == OutboundHubTransferJob.ResourceKind.VIDEO
        else outbound_job.raw_pdf_file
    )
    field_name = (
        "raw_video_hash"
        if outbound_job.resource_kind == OutboundHubTransferJob.ResourceKind.VIDEO
        else "pdf_hash"
    )
    value = str(getattr(resource, field_name, "") or "").strip()
    if not value:
        raise ValueError("Outbound transfer resource hash is missing.")
    return value


def validate_envelope_receipt(
    *,
    response_data: RemoteTransferStatusPayload,
    prepared: PreparedHubExportEnvelope,
) -> HubMediaEnvelopeReceipt:
    raw_receipt = response_data.get("envelope_receipt")
    if not isinstance(raw_receipt, dict):
        raise RemoteTransferIntegrityError(
            "Hub applied media without a typed envelope receipt.",
        )
    try:
        receipt = HubMediaEnvelopeReceipt.model_validate(raw_receipt)
        validate_hub_media_receipt_matches_envelope(
            envelope=prepared.envelope,
            receipt=receipt,
        )
    except ValueError:
        # Validation errors can contain receiver input. This message is persisted
        # and audited by both the worker and reconciliation.
        raise RemoteTransferIntegrityError(
            "Hub envelope receipt is invalid or does not match the envelope.",
        ) from None
    if (
        receipt.ciphertext_sha256 != prepared.ciphertext_sha256
        or receipt.ciphertext_size != prepared.ciphertext_size
    ):
        raise RemoteTransferIntegrityError(
            "Hub envelope receipt does not match the uploaded ciphertext.",
        )
    if receipt.receiver_transfer_id != response_data.get(
        "id"
    ) or receipt.processing_decision != response_data.get("processing_decision"):
        raise RemoteTransferIntegrityError(
            "Hub envelope receipt does not match the acknowledgement.",
        )
    return receipt


@transaction.atomic
def apply_remote_status(
    outbound_job: OutboundHubTransferJob,
    response_data: RemoteTransferStatusPayload,
    *,
    expected_source_node_key: str,
    validated_receipt: HubMediaEnvelopeReceipt | None = None,
) -> OutboundHubTransferJob:
    # Refresh this instance under the row lock: callers continue using it after
    # registration, and stale worker objects must not overwrite durable success.
    lock_outbound_job(outbound_job)
    validate_remote_transfer_status(
        outbound_job,
        response_data,
        expected_source_node_key=expected_source_node_key,
    )
    previous_status = outbound_job.local_status
    previous_failure = outbound_job.failure_class
    remote_transfer_id = str(response_data.get("id", "") or "")
    remote_transfer_status = str(response_data.get("transfer_status", "") or "")
    remote_processing_decision = str(response_data.get("processing_decision", "") or "")
    failure_detail = str(response_data.get("status_detail", "") or "").strip()

    if remote_transfer_status == "applied":
        if validated_receipt is None:
            raise RemoteTransferIntegrityError(
                "Hub applied media without a locally validated envelope receipt.",
            )
        if (
            validated_receipt.receiver_transfer_id != remote_transfer_id
            or validated_receipt.processing_decision != remote_processing_decision
        ):
            raise RemoteTransferIntegrityError(
                "Validated hub receipt does not match the acknowledgement.",
            )
    if not apply_outbound_transfer_event(
        outbound_job,
        HubTransferEvent.ACKNOWLEDGE,
        remote_status=remote_transfer_status,
    ):
        if (
            outbound_job.local_status == OutboundHubTransferJob.LocalStatus.COMPLETED
            and validated_receipt is not None
            and validated_receipt.model_dump(mode="json")
            != outbound_job.envelope_receipt
        ):
            raise RemoteTransferIntegrityError("Completed hub receipt cannot change.")
        return outbound_job
    if outbound_job.failure_class and not failure_detail:
        failure_detail = f"Hub reported transfer status {remote_transfer_status!r}."
    if (
        outbound_job.remote_transfer_id == remote_transfer_id
        and outbound_job.remote_transfer_status == remote_transfer_status
        and outbound_job.remote_processing_decision == remote_processing_decision
        and previous_status == outbound_job.local_status
        and previous_failure == outbound_job.failure_class
        and (
            remote_transfer_status == "awaiting_media"
            or outbound_job.last_error == failure_detail
        )
    ):
        return outbound_job

    outbound_job.remote_transfer_id = remote_transfer_id
    outbound_job.remote_transfer_status = remote_transfer_status
    outbound_job.remote_processing_decision = remote_processing_decision

    if outbound_job.local_status == OutboundHubTransferJob.LocalStatus.COMPLETED:
        assert validated_receipt is not None
        outbound_job.completed_at = timezone.now()
        outbound_job.last_error = ""
        outbound_job.envelope_receipt = validated_receipt.model_dump(mode="json")
    elif outbound_job.failure_class:
        outbound_job.last_error = failure_detail

    outbound_job.save(
        update_fields=[
            "remote_transfer_id",
            "remote_transfer_status",
            "remote_processing_decision",
            "local_status",
            "failure_class",
            "completed_at",
            "last_error",
            "envelope_receipt",
            "updated_at",
        ],
    )
    if outbound_job.local_status == OutboundHubTransferJob.LocalStatus.COMPLETED:
        apply_completed_export_cleanup_policy(
            outbound_job,
            source_node_key=expected_source_node_key,
        )
    emit_hub_export_audit_event(
        "hub_export.completed"
        if outbound_job.local_status == OutboundHubTransferJob.LocalStatus.COMPLETED
        else "hub_export.registered"
        if previous_status == OutboundHubTransferJob.LocalStatus.REGISTERING
        else "hub_export.remote_status_updated",
        outbound_job=outbound_job,
        source_node_key=expected_source_node_key,
        remote_transfer_status=remote_transfer_status,
        remote_processing_decision=remote_processing_decision,
    )
    return outbound_job


def expected_processed_media_hash(
    outbound_job: OutboundHubTransferJob,
) -> str:
    if outbound_job.processed_media_hash:
        return outbound_job.processed_media_hash
    if outbound_job.resource_kind == OutboundHubTransferJob.ResourceKind.VIDEO:
        video = outbound_job.video_file
        return str(getattr(video, "processed_video_hash", "") or "").strip()

    report = outbound_job.raw_pdf_file
    state = getattr(report, "state", None)
    return str(getattr(state, "processed_file_sha256", "") or "").strip()


def validate_remote_transfer_status(
    outbound_job: OutboundHubTransferJob,
    response_data: RemoteTransferStatusPayload,
    *,
    expected_source_node_key: str,
) -> None:
    source_center = outbound_job.source_center
    expected_values = {
        "transfer_key": str(outbound_job.transfer_key),
        "source_node_key": expected_source_node_key,
        "target_node_key": str(outbound_job.target_node.node_key),
        "source_center_key": str(getattr(source_center, "center_key", "") or ""),
        "resource_kind": str(outbound_job.resource_kind),
        "resource_hash": outbound_resource_hash(outbound_job),
        "processed_media_hash": expected_processed_media_hash(outbound_job),
        "transfer_mode": str(outbound_job.transfer_mode),
        "payload_schema_version": "7.0",
    }
    mismatches = [
        field_name
        for field_name, expected_value in expected_values.items()
        if not expected_value
        or str(response_data.get(field_name, "") or "").strip() != expected_value
    ]
    if not str(response_data.get("id", "") or "").strip():
        mismatches.append("id")
    elif outbound_job.remote_transfer_id and (
        response_data.get("id") != outbound_job.remote_transfer_id
    ):
        mismatches.append("id")
    if response_data.get("transfer_status") not in TransferJob.TransferStatus.values:
        mismatches.append("transfer_status")
    if mismatches:
        raise RemoteTransferIntegrityError(
            "Hub acknowledgement identity mismatch for: "
            + ", ".join(sorted(set(mismatches))),
        )


@transaction.atomic
def mark_outbound_job_failure(
    outbound_job: OutboundHubTransferJob,
    *,
    error_message: str,
    source_node_key: str,
    failure_class: HubExportFailureClass,
    retryable: bool = True,
    remote_http_status: int | None = None,
    rejection_code: str | None = None,
    rejection_phase: str | None = None,
    rejection_error_fields: tuple[str, ...] = (),
) -> OutboundHubTransferJob:
    if not apply_outbound_transfer_event(
        outbound_job, HubTransferEvent.FAIL, failure_class=failure_class
    ):
        return outbound_job
    attempt_number = int(outbound_job.retry_count or 0) + 1
    remote_rejection_context: dict[str, object] = {}
    if remote_http_status is not None:
        remote_rejection_context["remote_http_status"] = remote_http_status
    if rejection_code is not None:
        remote_rejection_context["rejection_code"] = rejection_code
    if rejection_phase is not None:
        remote_rejection_context["rejection_phase"] = rejection_phase
    if rejection_error_fields:
        remote_rejection_context["rejection_error_fields"] = list(
            rejection_error_fields
        )
    error_message = error_message.strip() or (
        f"Hub transfer failed ({failure_class}); no failure detail was supplied."
    )
    outbound_job.last_error = error_message
    if retryable:
        outbound_job.retry_count = int(outbound_job.retry_count or 0) + 1
    outbound_job.last_attempt_at = timezone.now()
    outbound_job.save(
        update_fields=[
            "local_status",
            "failure_class",
            "last_error",
            "retry_count",
            "last_attempt_at",
            "updated_at",
        ],
    )
    emit_hub_export_audit_event(
        "hub_export.failed",
        outbound_job=outbound_job,
        source_node_key=source_node_key,
        error=error_message,
        failure_class=failure_class,
        retry_count=int(outbound_job.retry_count or 0),
        attempt_number=attempt_number,
        **remote_rejection_context,
    )
    return outbound_job
