from __future__ import annotations

import os
from collections.abc import Iterator
from contextlib import ExitStack, contextmanager
from pathlib import Path
from subprocess import TimeoutExpired
from typing import Any, Literal, cast
from urllib.parse import urljoin, urlparse
from uuid import UUID

import requests
from cryptography.exceptions import InvalidTag
from django.conf import settings
from django.db import transaction
from django.utils import timezone
from endoreg_db.exceptions import InsufficientStorageError, MediaOperationDeferred
from endoreg_db.models import NetworkNode
from endoreg_db.services.hub.outbound_transfer_state import (
    TRANSITION_FIELDS,
    apply_outbound_transfer_event,
    lock_outbound_job,
)
from endoreg_db.services.privacy.quality_evaluation import (
    clear_sensitive_meta_direct_identifiers,
)
from endoreg_db.services.video_storage.contracts import VideoStorageNormalizationError
from endoreg_db.utils.file_operations import advisory_file_lock
from endoreg_db.utils.paths import get_runtime_paths
from endoreg_db.utils.rust_backend import HubTransferEvent

from ..models import OutboundHubTransferJob
from .hub_export_audit import emit_hub_export_audit_event
from .hub_export_contracts import HubExportFailureClass
from .hub_export_envelope import (
    HubExportEnvelopeConfig,
    PreparedHubExportEnvelope,
    cleanup_persisted_hub_export_envelope,
    prepare_hub_export_envelope,
    resolve_hub_export_envelope_config,
)
from .hub_export_payloads import build_transfer_payload, validate_transfer_payload
from .hub_export_status import (
    RemoteTransferIntegrityError as RemoteTransferIntegrityError,
)
from .hub_export_status import (
    RemoteTransferStatusPayload as RemoteTransferStatusPayload,
)
from .hub_export_status import (
    apply_remote_status as apply_remote_status,
)
from .hub_export_status import (
    expected_processed_media_hash,
    outbound_resource_hash,
    validate_envelope_receipt,
)
from .hub_export_status import (
    mark_outbound_job_failure as mark_outbound_job_failure,
)
from .transfer_transport import TransferTransportConfig

_RAW_UPLOAD_CHUNK_SIZE = 1024 * 1024
_HUB_MEDIA_CONTENT_TYPE = "application/octet-stream"
_HUB_MEDIA_ROLE_HEADER = "X-Hub-Media-Role"
_HUB_MEDIA_ENVELOPE_HEADER = "X-Hub-Media-Envelope"
_MAX_ENVELOPE_HEADER_BYTES = 4 * 1024


HubTransportConfig = TransferTransportConfig

# Local conditions that clear without operator repair. They say nothing about the
# media, identity or configuration, so they must never become a terminal rejection.
TRANSIENT_LOCAL_ERRORS = (
    MediaOperationDeferred,
    InsufficientStorageError,
    TimeoutError,
)


class RemoteTransferAuthorizationError(requests.RequestException):
    """The authenticated hub rejected the source node identity or scope."""


class RemoteTransferConfigurationError(requests.RequestException):
    """The hub deterministically rejected the transfer request."""

    def __init__(
        self,
        message: str,
        *,
        status_code: int,
        rejection_code: str | None = None,
        rejection_phase: str | None = None,
        error_fields: tuple[str, ...] = (),
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.rejection_code = rejection_code
        self.rejection_phase = rejection_phase
        self.error_fields = error_fields


def _normalize_env_suffix(node_key: str) -> str:
    return str(node_key or "").strip().upper().replace("-", "_")


def resolve_outbound_node_secret(
    *,
    source_node_key: str,
    explicit_secret: str | None = None,
) -> str:
    if explicit_secret:
        return explicit_secret

    node_specific = (
        f"LX_ANNOTATE_HUB_SOURCE_NODE_SECRET_{_normalize_env_suffix(source_node_key)}"
    )
    for name in (node_specific, "LX_ANNOTATE_HUB_SOURCE_NODE_SECRET"):
        value = str(os.getenv(name, "") or "").strip()
        if value:
            return value

    for name in (f"{node_specific}_FILE", "LX_ANNOTATE_HUB_SOURCE_NODE_SECRET_FILE"):
        path_value = str(os.getenv(name, "") or "").strip()
        if not path_value:
            continue
        secret_path = _require_readable_file(path_value, label=name)
        value = secret_path.read_text(encoding="utf-8").strip()
        if value:
            return value
        raise ValueError(f"Outbound hub node secret file is empty: {secret_path}")

    raise ValueError(
        f"Missing outbound hub node secret for source_node_key={source_node_key!r}.",
    )


def _require_readable_file(value: str, *, label: str) -> Path:
    path = Path(value).expanduser()
    if not path.is_file() or not os.access(path, os.R_OK):
        raise ValueError(f"{label} must point to a readable regular file: {path}")
    return path


def resolve_hub_transport_config() -> HubTransportConfig:
    require_mtls = bool(getattr(settings, "LX_ANNOTATE_HUB_EXPORT_REQUIRE_MTLS", True))
    cert_value = str(
        getattr(settings, "LX_ANNOTATE_HUB_EXPORT_CLIENT_CERT_FILE", "") or "",
    ).strip()
    key_value = str(
        getattr(settings, "LX_ANNOTATE_HUB_EXPORT_CLIENT_KEY_FILE", "") or "",
    ).strip()
    ca_value = str(
        getattr(settings, "LX_ANNOTATE_HUB_EXPORT_CA_FILE", "") or "",
    ).strip()

    cert: tuple[str, str] | None = None
    if require_mtls:
        if not cert_value or not key_value:
            raise ValueError(
                "Outbound hub transfer requires mTLS client certificate and key files.",
            )
        cert_path = _require_readable_file(
            cert_value,
            label="LX_ANNOTATE_HUB_EXPORT_CLIENT_CERT_FILE",
        )
        key_path = _require_readable_file(
            key_value,
            label="LX_ANNOTATE_HUB_EXPORT_CLIENT_KEY_FILE",
        )
        cert = (str(cert_path), str(key_path))
    elif cert_value or key_value:
        raise ValueError(
            "Outbound hub client certificate and key must not be partially configured.",
        )

    verify: str | bool = True
    if ca_value:
        verify = str(
            _require_readable_file(ca_value, label="LX_ANNOTATE_HUB_EXPORT_CA_FILE"),
        )
    return HubTransportConfig(cert=cert, verify=verify)


def resolve_hub_request_timeout_seconds(explicit_timeout: int | None = None) -> int:
    timeout_seconds = (
        explicit_timeout
        if explicit_timeout is not None
        else getattr(settings, "LX_ANNOTATE_HUB_EXPORT_REQUEST_TIMEOUT_SECONDS", 21600)
    )
    if not isinstance(timeout_seconds, int) or isinstance(timeout_seconds, bool):
        raise ValueError(
            "LX_ANNOTATE_HUB_EXPORT_REQUEST_TIMEOUT_SECONDS must be an integer.",
        )
    if timeout_seconds <= 0:
        raise ValueError("request_timeout_s must be positive.")
    return timeout_seconds


def _safe_rejection_token(value: object) -> str | None:
    if not isinstance(value, str) or not 1 <= len(value) <= 64:
        return None
    if not value.isascii() or not value[0].isalpha():
        return None
    if any(
        character not in "abcdefghijklmnopqrstuvwxyz0123456789_" for character in value
    ):
        return None
    return value


def _remote_rejection_context(
    response: requests.Response,
) -> tuple[str | None, str | None, tuple[str, ...]]:
    content = response.content
    if isinstance(content, bytes) and len(content) > 16 * 1024:
        return None, None, ()
    try:
        payload = response.json()
    except (requests.JSONDecodeError, TypeError, ValueError):
        return None, None, ()
    if not isinstance(payload, dict):
        return None, None, ()
    rejection_code = _safe_rejection_token(payload.get("rejection_code"))
    rejection_phase = _safe_rejection_token(payload.get("rejection_phase"))
    raw_error_fields = payload.get("error_fields")
    error_fields = (
        tuple(
            field
            for item in raw_error_fields[:8]
            if (field := _safe_rejection_token(item)) is not None
        )
        if isinstance(raw_error_fields, list)
        else ()
    )
    return rejection_code, rejection_phase, error_fields


def _read_remote_transfer_status(
    response: requests.Response,
) -> RemoteTransferStatusPayload:
    try:
        payload = response.json()
    except ValueError as exc:
        raise ValueError("Hub transfer acknowledgement contains invalid JSON.") from exc
    if not isinstance(payload, dict):
        raise ValueError("Hub transfer acknowledgement must be a JSON object.")
    return cast(RemoteTransferStatusPayload, payload)


def _raise_for_hub_response(response: requests.Response) -> None:
    status_code = response.status_code
    if status_code in {401, 403}:
        raise RemoteTransferAuthorizationError(
            f"Hub transfer authorization denied with HTTP {status_code}.",
        )
    if isinstance(status_code, int) and status_code >= 400:
        rejection_code, rejection_phase, error_fields = _remote_rejection_context(
            response
        )
        context_parts = [f"code={rejection_code}"] if rejection_code else []
        if rejection_phase:
            context_parts.append(f"phase={rejection_phase}")
        if error_fields:
            context_parts.append(f"fields={','.join(error_fields)}")
        context = f" ({'; '.join(context_parts)})" if context_parts else ""
        message = f"Hub transfer request rejected with HTTP {status_code}{context}."
        if status_code == 400:
            raise RemoteTransferConfigurationError(
                message,
                status_code=status_code,
                rejection_code=rejection_code,
                rejection_phase=rejection_phase,
                error_fields=error_fields,
            )
        raise requests.HTTPError(message, response=response)
    if isinstance(status_code, int) and 300 <= status_code < 400:
        raise requests.RequestException(
            "Hub transfer redirects are prohibited to prevent credential disclosure.",
        )
    response.raise_for_status()


def hub_headers(*, source_node: NetworkNode, source_secret: str) -> dict[str, str]:
    return {
        "X-Network-Node-Key": source_node.node_key,
        "X-Network-Node-Secret": source_secret,
    }


def hub_transfer_url(target_node: NetworkNode) -> str:
    if not target_node.base_url:
        raise ValueError("target_node.base_url must be configured for hub export.")
    parsed = urlparse(target_node.base_url)
    if parsed.scheme.lower() != "https":
        raise ValueError("target_node.base_url must use https for outbound hub export.")
    return urljoin(target_node.base_url.rstrip("/") + "/", "api/media/hub/transfers/")


def hub_transfer_media_url(target_node: NetworkNode, transfer_key: str) -> str:
    base = hub_transfer_url(target_node)
    return urljoin(base, f"{transfer_key}/media/")


def hub_transfer_status_url(target_node: NetworkNode, transfer_key: str) -> str:
    base = hub_transfer_url(target_node)
    return urljoin(base, f"{transfer_key}/status/")


def _registration_payload_metrics(payload: dict[str, Any]) -> dict[str, Any]:
    """Return privacy-safe payload dimensions for operational diagnostics."""
    resource_rows = payload.get("resource_rows")
    if not isinstance(resource_rows, dict):
        return {
            "registration_anonymized_text_characters": 0,
            "registration_collection_counts": {},
        }

    raw_pdf_file = resource_rows.get("raw_pdf_file")
    anonymized_text = (
        raw_pdf_file.get("anonymized_text") if isinstance(raw_pdf_file, dict) else None
    )
    collection_counts = {
        key: len(value)
        for key, value in resource_rows.items()
        if isinstance(value, list)
    }
    return {
        "registration_anonymized_text_characters": (
            len(anonymized_text) if isinstance(anonymized_text, str) else 0
        ),
        "registration_collection_counts": collection_counts,
    }


class CiphertextUploadStream:
    def __init__(
        self,
        *,
        media_path: Path,
        media_role: str,
        envelope_json: str,
        chunk_size: int = _RAW_UPLOAD_CHUNK_SIZE,
    ) -> None:
        self.media_path = media_path
        self.media_role = media_role
        self.envelope_json = envelope_json
        self.chunk_size = chunk_size
        self.content_type = _HUB_MEDIA_CONTENT_TYPE
        self.content_length = media_path.stat().st_size
        try:
            envelope_header_bytes = envelope_json.encode("ascii")
        except UnicodeEncodeError as exc:
            raise ValueError(
                "Hub media envelope header must contain ASCII JSON."
            ) from exc
        if len(envelope_header_bytes) > _MAX_ENVELOPE_HEADER_BYTES:
            raise ValueError("Hub media envelope metadata exceeds the header limit.")

    def __iter__(self) -> Iterator[bytes]:
        with self.media_path.open("rb") as media_handle:
            while True:
                chunk = media_handle.read(self.chunk_size)
                if not chunk:
                    break
                yield chunk

    def __len__(self) -> int:
        return self.content_length


def _processed_media_field(
    outbound_job: OutboundHubTransferJob,
) -> tuple[Any, str]:
    if outbound_job.resource_kind == OutboundHubTransferJob.ResourceKind.VIDEO:
        video = outbound_job.video_file
        if video is None or not video.processed_file or not video.processed_file.name:
            raise ValueError("Processed video file is missing for outbound transfer.")
        return video.processed_file, "processed"

    report = outbound_job.raw_pdf_file
    if report is None or not report.processed_file or not report.processed_file.name:
        raise ValueError("Processed report file is missing for outbound transfer.")
    return report.processed_file, "processed"


def _prepare_media_envelope(
    *,
    outbound_job: OutboundHubTransferJob,
    source_node: NetworkNode,
    config: HubExportEnvelopeConfig,
) -> PreparedHubExportEnvelope:
    source_center = outbound_job.source_center
    source_center_key = str(getattr(source_center, "center_key", "") or "").strip()
    if not source_center_key:
        raise ValueError("Outbound transfer source center is missing.")
    field_file, _media_role = _processed_media_field(outbound_job)
    resource_kind: Literal["video", "report"] = (
        "video"
        if outbound_job.resource_kind == OutboundHubTransferJob.ResourceKind.VIDEO
        else "report"
    )
    return prepare_hub_export_envelope(
        field_file=field_file,
        config=config,
        transfer_key=str(outbound_job.transfer_key),
        source_node_key=str(source_node.node_key),
        source_center_key=source_center_key,
        target_node_key=str(outbound_job.target_node.node_key),
        resource_kind=resource_kind,
        resource_hash=outbound_resource_hash(outbound_job),
        processed_media_hash=expected_processed_media_hash(outbound_job),
    )


def fetch_remote_transfer_status(
    *,
    outbound_job: OutboundHubTransferJob,
    source_node: NetworkNode,
    secret: str,
    request_timeout_s: int,
    transport: HubTransportConfig | None = None,
    verify_media: bool = False,
) -> RemoteTransferStatusPayload:
    resolved_transport = transport or resolve_hub_transport_config()
    response = requests.get(
        hub_transfer_status_url(outbound_job.target_node, outbound_job.transfer_key)
        + ("?verify_media=true" if verify_media else ""),
        headers=hub_headers(source_node=source_node, source_secret=secret),
        timeout=request_timeout_s,
        **resolved_transport.request_kwargs(),
    )
    _raise_for_hub_response(response)
    return _read_remote_transfer_status(response)


@contextmanager
def outbound_job_execution(job_id: str) -> Iterator[bool]:
    """One sender/recovery process owns a job; process exit releases ownership."""
    with ExitStack() as stack:
        try:
            stack.enter_context(
                advisory_file_lock(
                    lock_path=get_runtime_paths().locks
                    / f"hub-export-{UUID(job_id).hex}.lock",
                    timeout_seconds=0,
                )
            )
        except TimeoutError:
            yield False
            return
        yield True


def run_outbound_transfer_job(
    *,
    outbound_job_id: str,
    source_node_key: str,
    source_secret: str | None = None,
    request_timeout_s: int | None = None,
) -> OutboundHubTransferJob:
    with outbound_job_execution(outbound_job_id) as acquired:
        if not acquired:
            return OutboundHubTransferJob.objects.get(pk=outbound_job_id)
        return _run_outbound_transfer_job(
            outbound_job_id=outbound_job_id,
            source_node_key=source_node_key,
            source_secret=source_secret,
            request_timeout_s=request_timeout_s,
        )


def _claim_outbound_job_attempt(outbound_job_id: str, *, source_node_key: str) -> bool:
    """Queue a marked or retryable failed job; False when this attempt must not run."""
    with transaction.atomic():
        job = OutboundHubTransferJob.objects.get(pk=outbound_job_id)
        from .hub_export_state import other_generation_blocks_dispatch

        if other_generation_blocks_dispatch(job):
            return False
        lock_outbound_job(job)
        match job.local_status:
            case OutboundHubTransferJob.LocalStatus.MARKED:
                event = HubTransferEvent.QUEUE
            case OutboundHubTransferJob.LocalStatus.FAILED:
                event = HubTransferEvent.RETRY
            case _:
                return job.local_status != OutboundHubTransferJob.LocalStatus.COMPLETED
        if not apply_outbound_transfer_event(job, event):
            return False
        job.queued_at = timezone.now()
        job.save(update_fields=[*TRANSITION_FIELDS, "queued_at", "updated_at"])
        emit_hub_export_audit_event(
            "hub_export.retry_queued" if job.retry_count else "hub_export.queued",
            outbound_job=job,
            source_node_key=source_node_key,
        )
        return True


def _run_outbound_transfer_job(
    *,
    outbound_job_id: str,
    source_node_key: str,
    source_secret: str | None = None,
    request_timeout_s: int | None = None,
) -> OutboundHubTransferJob:
    if not _claim_outbound_job_attempt(
        outbound_job_id, source_node_key=source_node_key
    ):
        return OutboundHubTransferJob.objects.get(pk=outbound_job_id)
    outbound_job = OutboundHubTransferJob.objects.select_related(
        "video_file__state",
        "video_file__sensitive_meta",
        "raw_pdf_file__state",
        "raw_pdf_file__sensitive_meta",
        "source_center",
        "target_node",
    ).get(pk=outbound_job_id)

    try:
        resolved_request_timeout_s = resolve_hub_request_timeout_seconds(
            request_timeout_s
        )
        transport = resolve_hub_transport_config()
        envelope_config = resolve_hub_export_envelope_config()
        source_node = NetworkNode.objects.get(
            node_key=source_node_key,
            is_active=True,
        )
        secret = resolve_outbound_node_secret(
            source_node_key=source_node_key,
            explicit_secret=source_secret,
        )
        payload = build_transfer_payload(
            outbound_job=outbound_job,
            source_node=source_node,
        )
        validate_transfer_payload(payload)
        resource = outbound_job.video_file or outbound_job.raw_pdf_file
        if resource is None or resource.sensitive_meta is None:
            raise ValueError("Hub transfer requires committed sensitive metadata")
        clear_sensitive_meta_direct_identifiers(resource.sensitive_meta)
        registration_url = hub_transfer_url(outbound_job.target_node)
    except (*TRANSIENT_LOCAL_ERRORS, VideoStorageNormalizationError) as exc:
        retryable = isinstance(exc, TRANSIENT_LOCAL_ERRORS) or isinstance(
            exc.__cause__, TimeoutExpired
        )
        return mark_outbound_job_failure(
            outbound_job,
            error_message=f"Hub transfer media preparation failed: {exc}",
            source_node_key=source_node_key,
            failure_class=(
                HubExportFailureClass.TRANSIENT_RETRY
                if retryable
                else HubExportFailureClass.CONFIGURATION_REJECTION
            ),
            retryable=retryable,
        )
    except (NetworkNode.DoesNotExist, InvalidTag, OSError, ValueError) as exc:
        return mark_outbound_job_failure(
            outbound_job,
            error_message=f"Hub transfer configuration or payload rejected: {exc}",
            source_node_key=source_node_key,
            failure_class=HubExportFailureClass.CONFIGURATION_REJECTION,
            retryable=False,
        )

    with transaction.atomic():
        # Another writer (ineligibility, completion) may own the row since the claim.
        if not apply_outbound_transfer_event(
            outbound_job, HubTransferEvent.START_REGISTRATION
        ):
            return outbound_job
        outbound_job.last_error = ""
        outbound_job.registration_started_at = timezone.now()
        outbound_job.last_attempt_at = outbound_job.registration_started_at
        outbound_job.save(
            update_fields=[
                *TRANSITION_FIELDS,
                "last_error",
                "registration_started_at",
                "last_attempt_at",
                "updated_at",
            ],
        )
    emit_hub_export_audit_event(
        "hub_export.register_started",
        outbound_job=outbound_job,
        source_node_key=source_node_key,
        request_timeout_seconds=resolved_request_timeout_s,
        **_registration_payload_metrics(cast(dict[str, Any], payload)),
    )

    try:
        register_response = requests.post(
            registration_url,
            # The payload has already passed both typed sender validation and
            # the canonical lx_dtypes contract. Requests' recursive JSON type
            # cannot express this TypedDict boundary without a narrow cast.
            json=cast(Any, payload),
            headers=hub_headers(source_node=source_node, source_secret=secret),
            timeout=resolved_request_timeout_s,
            **transport.request_kwargs(),
        )
        if register_response.status_code == 409:
            mark_outbound_job_failure(
                outbound_job,
                error_message=(
                    "Hub transfer registration rejected as a canonical replay conflict"
                ),
                source_node_key=source_node.node_key,
                failure_class=HubExportFailureClass.INTEGRITY_INCONSISTENCY,
                retryable=False,
            )
            cleanup_persisted_hub_export_envelope(
                config=envelope_config,
                transfer_key=str(outbound_job.transfer_key),
            )
            return outbound_job
        _raise_for_hub_response(register_response)
        register_payload = _read_remote_transfer_status(register_response)
        applied_envelope: PreparedHubExportEnvelope | None = None
        if register_payload.get("transfer_status") == "applied":
            applied_envelope = _prepare_media_envelope(
                outbound_job=outbound_job,
                source_node=source_node,
                config=envelope_config,
            )
            validated_receipt = validate_envelope_receipt(
                response_data=register_payload,
                prepared=applied_envelope,
            )
        else:
            validated_receipt = None
        apply_remote_status(
            outbound_job,
            register_payload,
            expected_source_node_key=source_node.node_key,
            validated_receipt=validated_receipt,
        )
        if applied_envelope is not None:
            applied_envelope.cleanup()
    except RemoteTransferIntegrityError as exc:
        mark_outbound_job_failure(
            outbound_job,
            error_message=f"Hub transfer acknowledgement inconsistent: {exc}",
            source_node_key=source_node.node_key,
            failure_class=HubExportFailureClass.INTEGRITY_INCONSISTENCY,
            retryable=False,
        )
        cleanup_persisted_hub_export_envelope(
            config=envelope_config,
            transfer_key=str(outbound_job.transfer_key),
        )
        return outbound_job
    except RemoteTransferAuthorizationError as exc:
        mark_outbound_job_failure(
            outbound_job,
            error_message=str(exc),
            source_node_key=source_node.node_key,
            failure_class=HubExportFailureClass.AUTHORIZATION_DENIAL,
            retryable=False,
        )
        cleanup_persisted_hub_export_envelope(
            config=envelope_config,
            transfer_key=str(outbound_job.transfer_key),
        )
        return outbound_job
    except RemoteTransferConfigurationError as exc:
        mark_outbound_job_failure(
            outbound_job,
            error_message=f"Hub transfer registration rejected: {exc}",
            source_node_key=source_node.node_key,
            failure_class=HubExportFailureClass.CONFIGURATION_REJECTION,
            retryable=False,
            remote_http_status=exc.status_code,
            rejection_code=exc.rejection_code,
            rejection_phase=exc.rejection_phase,
            rejection_error_fields=exc.error_fields,
        )
        cleanup_persisted_hub_export_envelope(
            config=envelope_config,
            transfer_key=str(outbound_job.transfer_key),
        )
        return outbound_job
    except requests.RequestException as exc:
        return mark_outbound_job_failure(
            outbound_job,
            error_message=f"Hub transfer registration failed: {exc}",
            source_node_key=source_node.node_key,
            failure_class=HubExportFailureClass.TRANSIENT_RETRY,
        )
    except TRANSIENT_LOCAL_ERRORS as exc:
        if outbound_job.local_status in {
            outbound_job.LocalStatus.FAILED,
            outbound_job.LocalStatus.COMPLETED,
        }:
            raise  # Cleanup failure must not erase the recorded transfer outcome.
        return mark_outbound_job_failure(
            outbound_job,
            error_message=f"Hub transfer media preparation failed: {exc}",
            source_node_key=source_node.node_key,
            failure_class=HubExportFailureClass.TRANSIENT_RETRY,
        )
    except (InvalidTag, OSError, ValueError) as exc:
        if outbound_job.local_status in {
            outbound_job.LocalStatus.FAILED,
            outbound_job.LocalStatus.COMPLETED,
        }:
            raise  # Cleanup failure must not erase the recorded transfer outcome.
        return mark_outbound_job_failure(
            outbound_job,
            error_message=f"Hub transfer registration acknowledgement rejected: {exc}",
            source_node_key=source_node.node_key,
            failure_class=HubExportFailureClass.CONFIGURATION_REJECTION,
            retryable=False,
        )

    with transaction.atomic():
        if not apply_outbound_transfer_event(
            outbound_job, HubTransferEvent.START_UPLOAD
        ):
            return outbound_job
        outbound_job.media_upload_started_at = timezone.now()
        outbound_job.last_attempt_at = outbound_job.media_upload_started_at
        outbound_job.save(
            update_fields=[
                *TRANSITION_FIELDS,
                "media_upload_started_at",
                "last_attempt_at",
                "updated_at",
            ],
        )

    prepared: PreparedHubExportEnvelope | None = None
    try:
        prepared = _prepare_media_envelope(
            outbound_job=outbound_job,
            source_node=source_node,
            config=envelope_config,
        )
        _field_file, media_role = _processed_media_field(outbound_job)
        emit_hub_export_audit_event(
            "hub_export.upload_started",
            outbound_job=outbound_job,
            source_node_key=source_node.node_key,
            request_timeout_seconds=resolved_request_timeout_s,
            plaintext_bytes=prepared.envelope.plaintext_size,
            ciphertext_bytes=prepared.ciphertext_size,
            upload_chunk_bytes=_RAW_UPLOAD_CHUNK_SIZE,
        )

        upload_stream = CiphertextUploadStream(
            media_path=prepared.ciphertext_path,
            media_role=media_role,
            envelope_json=prepared.envelope.model_dump_json(),
        )
        headers = hub_headers(source_node=source_node, source_secret=secret)
        headers["Content-Type"] = upload_stream.content_type
        headers["Content-Length"] = str(upload_stream.content_length)
        headers[_HUB_MEDIA_ROLE_HEADER] = upload_stream.media_role
        headers[_HUB_MEDIA_ENVELOPE_HEADER] = upload_stream.envelope_json
        media_response = requests.post(
            hub_transfer_media_url(
                outbound_job.target_node,
                outbound_job.transfer_key,
            ),
            data=upload_stream,
            headers=headers,
            timeout=resolved_request_timeout_s,
            **transport.request_kwargs(),
        )
        _raise_for_hub_response(media_response)
        media_payload = _read_remote_transfer_status(media_response)
        validated_receipt = validate_envelope_receipt(
            response_data=media_payload,
            prepared=prepared,
        )
        apply_remote_status(
            outbound_job,
            media_payload,
            expected_source_node_key=source_node.node_key,
            validated_receipt=validated_receipt,
        )
        if outbound_job.local_status == OutboundHubTransferJob.LocalStatus.COMPLETED:
            prepared.cleanup()
    except RemoteTransferIntegrityError as exc:
        mark_outbound_job_failure(
            outbound_job,
            error_message=f"Hub transfer acknowledgement inconsistent: {exc}",
            source_node_key=source_node.node_key,
            failure_class=HubExportFailureClass.INTEGRITY_INCONSISTENCY,
            retryable=False,
        )
        if prepared is not None:
            prepared.cleanup()
        return outbound_job
    except RemoteTransferAuthorizationError as exc:
        mark_outbound_job_failure(
            outbound_job,
            error_message=str(exc),
            source_node_key=source_node.node_key,
            failure_class=HubExportFailureClass.AUTHORIZATION_DENIAL,
            retryable=False,
        )
        if prepared is not None:
            prepared.cleanup()
        return outbound_job
    except RemoteTransferConfigurationError as exc:
        mark_outbound_job_failure(
            outbound_job,
            error_message=f"Hub transfer media upload rejected: {exc}",
            source_node_key=source_node.node_key,
            failure_class=HubExportFailureClass.CONFIGURATION_REJECTION,
            retryable=False,
            remote_http_status=exc.status_code,
            rejection_code=exc.rejection_code,
            rejection_phase=exc.rejection_phase,
            rejection_error_fields=exc.error_fields,
        )
        if prepared is not None:
            prepared.cleanup()
        return outbound_job
    except requests.RequestException as exc:
        return mark_outbound_job_failure(
            outbound_job,
            error_message=f"Hub transfer media upload failed: {exc}",
            source_node_key=source_node.node_key,
            failure_class=HubExportFailureClass.TRANSIENT_RETRY,
        )
    except TRANSIENT_LOCAL_ERRORS as exc:
        if outbound_job.local_status == outbound_job.LocalStatus.COMPLETED:
            raise
        # Keep any persisted ciphertext: the retry replays the same envelope.
        return mark_outbound_job_failure(
            outbound_job,
            error_message=f"Hub transfer media preparation failed: {exc}",
            source_node_key=source_node.node_key,
            failure_class=HubExportFailureClass.TRANSIENT_RETRY,
        )
    except (InvalidTag, OSError, ValueError) as exc:
        if outbound_job.local_status == outbound_job.LocalStatus.COMPLETED:
            raise
        mark_outbound_job_failure(
            outbound_job,
            error_message=f"Hub transfer processed media rejected: {exc}",
            source_node_key=source_node.node_key,
            failure_class=HubExportFailureClass.CONFIGURATION_REJECTION,
            retryable=False,
        )
        if prepared is not None:
            prepared.cleanup()
        return outbound_job
    return outbound_job
