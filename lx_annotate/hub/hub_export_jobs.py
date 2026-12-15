from __future__ import annotations

import json
from collections.abc import Iterable
from datetime import date, datetime
from typing import Any, Literal, TypedDict
from uuid import UUID

from cryptography.exceptions import InvalidTag
from django.core.exceptions import ValidationError
from django.db import transaction
from django.db.models import QuerySet
from django.utils import timezone
from endoreg_db.models import Center, NetworkNode, RawPdfFile, VideoFile
from endoreg_db.models.state.video_segment_validation import SegmentAnnotationStatus
from endoreg_db.services.hub.outbound_transfer_state import (
    TRANSITION_FIELDS,
    apply_outbound_transfer_event,
)
from endoreg_db.utils.hashs import get_bytes_hash, get_file_hash
from endoreg_db.utils.rust_backend import HubTransferEvent
from lx_dtypes.models.contracts.hub_media_envelope import HubMediaEnvelopeReceipt
from rest_framework.exceptions import PermissionDenied

from ..models import OutboundHubTransferJob
from .hub_export_audit import emit_hub_export_audit_event
from .hub_export_cleanup import configured_local_cleanup_policy
from .hub_export_contracts import (
    MISSING_PSEUDONYMOUS_IDENTITY_DETAIL,
    HubCenterSyncState,
    HubEligibleVideoOffloadResult,
    HubExportDuplicateReason,
    HubExportIntegrityStatus,
    HubExportOverview,
    HubExportRejectionReason,
    HubExportResourceKind,
    HubExportRetryResult,
    HubFileSyncSummary,
    HubProcessedFile,
    HubRecoveryAssessment,
    HubSyncDuplicate,
    HubSyncRejection,
)
from .hub_export_recovery import scoped_video, video_recovery_assessment
from .hub_export_state import (
    has_usable_processed_artifact,
    hub_export_auto_queue_enabled,
    is_report_hub_export_eligible,
    other_generation_blocks_dispatch,
    queue_outbound_job,
    report_hub_export_blocked_reason,
    resolve_video_hub_export_state,
)

HUB_EXPORT_PRIVACY_MIN_K = 5

HubExportPrivacyStatus = Literal["pass", "warning", "unavailable"]


class HubExportPrivacySummary(TypedDict):
    min_k: int
    eligible_resource_count: int
    eligible_case_count: int
    marked_resource_count: int
    smallest_equivalence_class_size: int | None
    violating_equivalence_class_count: int
    passes_k_anonymity: bool
    status: HubExportPrivacyStatus


class HubExportPrivacyRecord(TypedDict):
    resource_kind: str
    resource_id: int
    source_center_key: str | None
    eligible: bool
    marked_for_upload: bool
    sensitive_meta: Any | None


def build_transfer_key(
    *,
    source_node_key: str,
    resource_kind: str,
    resource_hash: str,
    processed_media_hash: str = "",
    target_node_key: str = "",
) -> str:
    if processed_media_hash:
        identity = json.dumps(
            [
                source_node_key,
                target_node_key,
                resource_kind,
                resource_hash,
                processed_media_hash,
            ],
            separators=(",", ":"),
        )
        return "processed_v2__" + get_bytes_hash(identity.encode("utf-8"))
    return f"{source_node_key}__{resource_kind}__{resource_hash}__processed_v1"


def _resource_ref_kind(resource_ref: dict[str, Any]) -> str:
    return str(resource_ref.get("resource_kind") or "").strip().lower()


def _resource_ref_id(resource_ref: dict[str, Any]) -> int:
    raw_id = resource_ref.get("id")
    if raw_id is None:
        raise ValueError("resource ref is missing required 'id'")
    return int(raw_id)


def get_active_hub_nodes() -> QuerySet[NetworkNode]:
    return NetworkNode.objects.filter(
        role=NetworkNode.Role.CENTRAL_HUB,
        is_active=True,
    ).order_by("display_name", "pk")


def get_active_site_nodes() -> QuerySet[NetworkNode]:
    return NetworkNode.objects.filter(
        role=NetworkNode.Role.SITE_NODE,
        is_active=True,
    ).order_by("display_name", "pk")


def get_default_source_node() -> NetworkNode | None:
    return get_active_site_nodes().first()


def resolve_job_source_node(job: OutboundHubTransferJob) -> NetworkNode | None:
    if job.source_node_key:
        return get_active_site_nodes().filter(node_key=job.source_node_key).first()
    if job.envelope_receipt is not None:
        receipt = HubMediaEnvelopeReceipt.model_validate(job.envelope_receipt)
        return get_active_site_nodes().filter(node_key=receipt.source_node_key).first()
    return get_default_source_node()


def resolve_target_hub_node(
    *,
    target_node_key: str | None = None,
) -> NetworkNode | None:
    normalized = str(target_node_key or "").strip()
    if normalized:
        return get_active_hub_nodes().filter(node_key=normalized).first()
    return get_active_hub_nodes().first()


def require_normal_sender_target_hub() -> NetworkNode:
    hub_nodes = list(get_active_hub_nodes())
    if not hub_nodes:
        raise ValueError("No active central hub node is configured.")
    if len(hub_nodes) != 1:
        raise ValueError(
            "Normal sender mode requires exactly one active central hub node.",
        )
    return hub_nodes[0]


def _normalized_text(value: Any) -> str | None:
    if value is None:
        return None
    normalized = str(value).strip()
    return normalized or None


def _year_from_date(value: Any) -> int | None:
    if isinstance(value, datetime):
        return value.year
    if isinstance(value, date):
        return value.year
    year = getattr(value, "year", None)
    return int(year) if isinstance(year, int) else None


def _privacy_exam_year(sensitive_meta: Any | None) -> str:
    year = _year_from_date(getattr(sensitive_meta, "examination_date", None))
    return str(year) if year is not None else "unknown"


def _privacy_age_band(sensitive_meta: Any | None) -> str:
    pseudo_patient = getattr(sensitive_meta, "pseudo_patient", None)
    dob = getattr(pseudo_patient, "dob", None) or getattr(
        sensitive_meta,
        "patient_dob",
        None,
    )
    birth_year = _year_from_date(dob)
    if birth_year is None:
        return "unknown"

    exam_year = (
        _year_from_date(getattr(sensitive_meta, "examination_date", None))
        or timezone.localdate().year
    )
    age = max(0, exam_year - birth_year)
    bucket_start = (age // 10) * 10
    if bucket_start >= 90:
        return "90+"
    return f"{bucket_start}-{bucket_start + 9}"


def _privacy_gender(sensitive_meta: Any | None) -> str:
    pseudo_patient = getattr(sensitive_meta, "pseudo_patient", None)
    gender = getattr(pseudo_patient, "gender", None)
    if isinstance(gender, str):
        gender_name = _normalized_text(gender)
    else:
        gender_name = _normalized_text(getattr(gender, "name", None))
    return gender_name.lower() if gender_name is not None else "unknown"


def _privacy_case_identity(record: HubExportPrivacyRecord) -> str:
    sensitive_meta = record.get("sensitive_meta")
    examination_hash = _normalized_text(
        getattr(sensitive_meta, "examination_hash", None),
    )
    if examination_hash:
        return f"examination_hash:{examination_hash}"
    return f"resource:{record['resource_kind']}:{record['resource_id']}"


def _privacy_equivalence_key(
    record: HubExportPrivacyRecord,
) -> tuple[str, str, str, str, str]:
    sensitive_meta = record.get("sensitive_meta")
    return (
        _normalized_text(record.get("source_center_key")) or "unknown",
        _normalized_text(record.get("resource_kind")) or "unknown",
        _privacy_exam_year(sensitive_meta),
        _privacy_age_band(sensitive_meta),
        _privacy_gender(sensitive_meta),
    )


def _accumulate_privacy_record(
    record: HubExportPrivacyRecord,
    *,
    case_ids: set[str],
    equivalence_classes: dict[tuple[str, str, str, str, str], set[str]],
) -> tuple[int, int]:
    eligible = bool(record.get("eligible"))
    marked_for_upload = bool(record.get("marked_for_upload"))
    if eligible or marked_for_upload:
        case_identity = _privacy_case_identity(record)
        case_ids.add(case_identity)
        equivalence_key = _privacy_equivalence_key(record)
        equivalence_classes.setdefault(equivalence_key, set()).add(case_identity)
    return int(eligible), int(marked_for_upload)


def _unavailable_privacy_summary(
    *,
    min_k: int,
    eligible_resource_count: int,
    marked_resource_count: int,
) -> HubExportPrivacySummary:
    return {
        "min_k": min_k,
        "eligible_resource_count": eligible_resource_count,
        "eligible_case_count": 0,
        "marked_resource_count": marked_resource_count,
        "smallest_equivalence_class_size": None,
        "violating_equivalence_class_count": 0,
        "passes_k_anonymity": False,
        "status": "unavailable",
    }


def _available_privacy_summary(
    *,
    min_k: int,
    eligible_resource_count: int,
    marked_resource_count: int,
    case_ids: set[str],
    equivalence_classes: dict[tuple[str, str, str, str, str], set[str]],
) -> HubExportPrivacySummary:
    class_sizes = [len(case_id_set) for case_id_set in equivalence_classes.values()]
    violating_class_count = sum(1 for class_size in class_sizes if class_size < min_k)
    passes_k_anonymity = violating_class_count == 0
    return {
        "min_k": min_k,
        "eligible_resource_count": eligible_resource_count,
        "eligible_case_count": len(case_ids),
        "marked_resource_count": marked_resource_count,
        "smallest_equivalence_class_size": min(class_sizes),
        "violating_equivalence_class_count": violating_class_count,
        "passes_k_anonymity": passes_k_anonymity,
        "status": "pass" if passes_k_anonymity else "warning",
    }


def build_hub_export_privacy_summary(
    privacy_records: Iterable[HubExportPrivacyRecord],
    *,
    min_k: int = HUB_EXPORT_PRIVACY_MIN_K,
) -> HubExportPrivacySummary:
    eligible_resource_count = 0
    marked_resource_count = 0
    case_ids: set[str] = set()
    equivalence_classes: dict[tuple[str, str, str, str, str], set[str]] = {}

    for record in privacy_records:
        eligible_increment, marked_increment = _accumulate_privacy_record(
            record,
            case_ids=case_ids,
            equivalence_classes=equivalence_classes,
        )
        eligible_resource_count += eligible_increment
        marked_resource_count += marked_increment

    if not equivalence_classes:
        return _unavailable_privacy_summary(
            min_k=min_k,
            eligible_resource_count=eligible_resource_count,
            marked_resource_count=marked_resource_count,
        )
    return _available_privacy_summary(
        min_k=min_k,
        eligible_resource_count=eligible_resource_count,
        marked_resource_count=marked_resource_count,
        case_ids=case_ids,
        equivalence_classes=equivalence_classes,
    )


def _sync_rejection_reason(blocked_reason: str) -> HubExportRejectionReason:
    reasons = {
        "identity evidence missing": HubExportRejectionReason.IDENTITY_EVIDENCE,
        "processed media integrity lost": HubExportRejectionReason.INTEGRITY_LOST,
        "source center missing": HubExportRejectionReason.MISSING_CENTER,
        "processed media missing": HubExportRejectionReason.MISSING_PROCESSED_FILE,
        "processed media hash missing": HubExportRejectionReason.MISSING_PROCESSED_HASH,
        "processed media hash metadata mismatch": HubExportRejectionReason.PROCESSED_HASH_METADATA_MISMATCH,
        "processed media hash mismatch": HubExportRejectionReason.PROCESSED_FILE_HASH_MISMATCH,
        "processed media unreadable": HubExportRejectionReason.PROCESSED_FILE_UNREADABLE,
        "segment cleanup pending": HubExportRejectionReason.SEGMENT_CLEANUP_PENDING,
        "segment cleanup failed": HubExportRejectionReason.SEGMENT_CLEANUP_FAILED,
        "not ready for export": HubExportRejectionReason.NOT_READY_FOR_EXPORT,
    }
    try:
        return reasons[blocked_reason]
    except KeyError as exc:
        raise ValueError(
            f"Unsupported hub export blocked reason: {blocked_reason}",
        ) from exc


def _processed_filename(resource: RawPdfFile | VideoFile) -> str:
    stored_name = str(resource.processed_file.name or "").strip()
    return stored_name.rsplit("/", 1)[-1]


def _resolve_overview_target(
    target_node: NetworkNode | None,
    hub_nodes: list[NetworkNode],
) -> tuple[NetworkNode | None, str]:
    if target_node is not None:
        return target_node, ""
    if len(hub_nodes) == 1:
        return hub_nodes[0], ""
    if not hub_nodes:
        return None, "No active central hub node is configured."
    return None, "Normal sender mode requires exactly one active central hub node."


def _jobs_by_resource(
    selected_target: NetworkNode | None,
) -> dict[tuple[str, int], OutboundHubTransferJob]:
    if selected_target is None:
        return {}

    jobs_by_key: dict[tuple[str, int], OutboundHubTransferJob] = {}
    jobs = (
        OutboundHubTransferJob.objects.select_related(
            "target_node",
            "source_center",
            "marked_by",
            "video_file",
            "raw_pdf_file__state",
        )
        .filter(target_node=selected_target)
        .order_by("-created_at", "-pk")
    )
    for job in jobs:
        if job.video_file_id is not None:
            key = ("video", int(job.video_file_id))
            current_hash = job.video_file.processed_video_hash if job.video_file else ""
        elif job.raw_pdf_file_id is not None:
            key = ("report", int(job.raw_pdf_file_id))
            current_hash = (
                job.raw_pdf_file.state.processed_file_sha256
                if job.raw_pdf_file and job.raw_pdf_file.state
                else ""
            )
        else:
            continue
        previous = jobs_by_key.get(key)
        if previous is None or (
            current_hash
            and job.processed_media_hash == current_hash
            and previous.processed_media_hash != current_hash
        ):
            jobs_by_key[key] = job
    return jobs_by_key


def _job_overview_fields(
    job: OutboundHubTransferJob | None,
    *,
    selected_target: NetworkNode | None,
) -> dict[str, Any]:
    return {
        "marked_for_upload": job is not None,
        "marked_by_username": (
            job.marked_by.get_username() if job is not None and job.marked_by else None
        ),
        "marked_at": job.marked_at.isoformat() if job is not None else None,
        "outbound_job_id": str(job.pk) if job is not None else None,
        "outbound_status": job.local_status if job is not None else "",
        "local_files_removed": bool(job and job.local_files_cleanup_completed_at),
        "failure_class": job.failure_class
        if job is not None and job.failure_class
        else None,
        "last_error": _operator_failure_detail(job),
        "last_transfer_timestamp": (
            job.completed_at.isoformat() if job and job.completed_at else None
        ),
        "target_node_key": (
            job.target_node.node_key
            if job is not None
            else selected_target.node_key
            if selected_target is not None
            else None
        ),
    }


def _payload_repair_hint(error: str) -> str:
    error = error.removeprefix("Hub transfer configuration or payload rejected: ")
    if error in {
        "Frame provenance is inconsistent for this recording.",
        "Verified frame provenance is unavailable or inconsistent for this recording.",
        "Frame provenance must start at the transferred recording.",
    }:
        return (
            "Transfer prüfen erneut ausführen. Falls die Frame-Zuordnung weiterhin "
            "unklar ist, Frame-Zuordnung prüfen öffnen."
        )
    reasons = {
        "SensitiveMeta with patient_hash and examination_hash is required for hub transfer.": (
            "Patient and examination identity metadata is missing. Complete metadata "
            "review before retrying this transfer."
        ),
        "SensitiveMeta must include patient_hash and examination_hash for hub transfer.": (
            "Patient and examination identity hashes are missing. Complete metadata "
            "review before retrying this transfer."
        ),
        MISSING_PSEUDONYMOUS_IDENTITY_DETAIL: (
            "Pseudonymous patient and examination identities are missing. Complete "
            "metadata review before retrying this transfer."
        ),
        "Actual frame provenance is unavailable for this recording": (
            "Transfer prüfen erneut ausführen. Bei erfolgreicher Prüfung den "
            "bestehenden Transfer erneut starten. Die verarbeitete Datei liefert "
            "die Frame-Zeitachse auch ohne Aufnahmezeit."
        ),
    }
    return reasons.get(error, "")


def _operator_failure_detail(job: OutboundHubTransferJob | None) -> str:
    if job is None or job.local_status != OutboundHubTransferJob.LocalStatus.FAILED:
        return ""
    # Never expose arbitrary exception text, paths, or payload values to the UI.
    if job.failure_class == OutboundHubTransferJob.FailureClass.CONFIGURATION_REJECTION:
        detail = _payload_repair_hint(str(job.last_error))
        if detail:
            return detail
    messages: dict[str, str] = {
        OutboundHubTransferJob.FailureClass.CONFIGURATION_REJECTION: (
            "Hub transfer configuration or payload was rejected."
        ),
        OutboundHubTransferJob.FailureClass.AUTHORIZATION_DENIAL: (
            "Hub transfer authorization was denied."
        ),
        OutboundHubTransferJob.FailureClass.INTEGRITY_INCONSISTENCY: (
            "Hub transfer integrity verification failed."
        ),
        OutboundHubTransferJob.FailureClass.TRANSIENT_RETRY: (
            "Hub transfer is waiting for a bounded retry."
        ),
    }
    return messages.get(
        job.failure_class,
        "Hub transfer failed; inspect protected structured logs.",
    )


def _append_sync_outcomes(
    *,
    resource_kind: HubExportResourceKind,
    resource_id: int,
    filename: str,
    source_center_key: str | None,
    eligible: bool,
    blocked_reason: str,
    job: OutboundHubTransferJob | None,
    rejections: list[HubSyncRejection],
    duplicates: list[HubSyncDuplicate],
) -> None:
    if not eligible and not (job and job.local_files_cleanup_completed_at):
        rejections.append(
            HubSyncRejection(
                resource_kind=resource_kind,
                resource_id=resource_id,
                filename=filename,
                center_key=source_center_key,
                reason=_sync_rejection_reason(blocked_reason),
                detail=blocked_reason,
            ),
        )
    if job is not None:
        duplicates.append(
            HubSyncDuplicate(
                resource_kind=resource_kind,
                resource_id=resource_id,
                filename=filename,
                center_key=source_center_key,
                reason=HubExportDuplicateReason.TRANSFER_ALREADY_REGISTERED,
                transfer_key=job.transfer_key,
                transfer_status=job.local_status,
                target_node_key=job.target_node.node_key,
            ),
        )


def _anonymization_status(resource: RawPdfFile | VideoFile) -> str:
    state = resource.state
    return state.anonymization_status.value if state is not None else "not_started"


def _created_at(resource: RawPdfFile | VideoFile) -> str | None:
    return resource.date_created.isoformat() if resource.date_created else None


def _append_privacy_record(
    privacy_records: list[HubExportPrivacyRecord],
    *,
    resource_kind: str,
    resource_id: int,
    source_center_key: str | None,
    eligible: bool,
    marked_for_upload: bool,
    sensitive_meta: Any,
) -> None:
    privacy_records.append(
        {
            "resource_kind": resource_kind,
            "resource_id": resource_id,
            "source_center_key": source_center_key,
            "eligible": eligible,
            "marked_for_upload": marked_for_upload,
            "sensitive_meta": sensitive_meta,
        },
    )


def _resource_overview_item(
    *,
    resource: RawPdfFile | VideoFile,
    resource_kind: str,
    resource_id: int,
    filename: str,
    processed_media_present: bool,
    source_center_key: str | None,
    source_center_name: str | None,
    job: OutboundHubTransferJob | None,
    selected_target: NetworkNode | None,
    eligible: bool,
    blocked_reason: str,
    segment_annotation_status: SegmentAnnotationStatus,
    export_integrity_status: HubExportIntegrityStatus,
) -> dict[str, Any]:
    current_hash = (
        resource.processed_video_hash
        if isinstance(resource, VideoFile)
        else resource.state.processed_file_sha256
        if resource.state
        else ""
    )
    return {
        "id": resource_id,
        "resource_kind": resource_kind,
        "filename": filename,
        "anonymization_status": _anonymization_status(resource),
        "segment_annotation_status": segment_annotation_status,
        "export_integrity_status": export_integrity_status,
        "processed_media_present": processed_media_present,
        "source_center_key": source_center_key,
        "source_center_name": source_center_name,
        **_job_overview_fields(job, selected_target=selected_target),
        "marked_for_upload": bool(
            job
            and (
                job.processed_media_hash == current_hash
                or (
                    not job.processed_media_hash
                    and job.local_status != job.LocalStatus.COMPLETED
                )
            )
        ),
        "eligible": eligible,
        "blocked_reason": blocked_reason,
        "created_at": _created_at(resource),
        "completed_current_artifact": (
            _report_completion_is_current(resource, job)
            if isinstance(resource, RawPdfFile)
            else False
        ),
    }


def _report_completion_is_current(
    report: RawPdfFile,
    job: OutboundHubTransferJob | None,
) -> bool:
    if (
        not job
        or job.local_status != job.LocalStatus.COMPLETED
        or job.remote_transfer_status != "applied"
    ):
        return False
    if report.state is None or job.envelope_receipt is None:
        return False
    try:
        job.clean()
        receipt = HubMediaEnvelopeReceipt.model_validate(job.envelope_receipt)
        return (
            receipt.processed_media_hash == report.state.processed_file_sha256
            and receipt.processed_media_hash == get_file_hash(report.processed_file)
        )
    except (InvalidTag, OSError, RuntimeError, ValueError, ValidationError):
        return False


def _video_processed_file(
    video: VideoFile,
    *,
    processed_media_present: bool,
    eligible: bool,
    job: OutboundHubTransferJob | None,
) -> HubProcessedFile | None:
    if not processed_media_present or video.center is None:
        return None
    processed_file_hash = (
        str(video.processed_video_hash).strip() if video.processed_video_hash else None
    )
    return HubProcessedFile(
        resource_kind=HubExportResourceKind.VIDEO,
        resource_id=int(video.pk),
        filename=_processed_filename(video),
        resource_hash=video.raw_video_hash,
        processed_file_hash=processed_file_hash,
        center_key=video.center.center_key,
        center_name=video.center.name,
        eligible=eligible,
        transfer_registered=job is not None,
        transfer_key=job.transfer_key if job else None,
        transfer_status=job.local_status if job else "",
        target_node_key=job.target_node.node_key if job else None,
    )


def _report_filename(report: RawPdfFile) -> str:
    if report.file and report.file.name:
        return (report.file.name or "").rsplit("/", 1)[-1]
    return report.pdf_hash


def _report_processed_file(
    report: RawPdfFile,
    *,
    processed_media_present: bool,
    eligible: bool,
    job: OutboundHubTransferJob | None,
) -> HubProcessedFile | None:
    if not processed_media_present or report.center is None:
        return None
    state_hash = str(getattr(report.state, "processed_file_sha256", "") or "").strip()
    return HubProcessedFile(
        resource_kind=HubExportResourceKind.REPORT,
        resource_id=int(report.pk),
        filename=_processed_filename(report),
        resource_hash=report.pdf_hash,
        processed_file_hash=state_hash or None,
        center_key=report.center.center_key,
        center_name=report.center.name,
        eligible=eligible,
        transfer_registered=job is not None,
        transfer_key=job.transfer_key if job else None,
        transfer_status=job.local_status if job else "",
        target_node_key=job.target_node.node_key if job else None,
    )


def _collect_video_overview(
    *,
    selected_target: NetworkNode | None,
    jobs_by_key: dict[tuple[str, int], OutboundHubTransferJob],
    processed_files_by_center: dict[str, list[HubProcessedFile]],
    items: list[dict[str, Any]],
    privacy_records: list[HubExportPrivacyRecord],
    rejections: list[HubSyncRejection],
    duplicates: list[HubSyncDuplicate],
    allowed_center_ids: frozenset[int] | None = None,
) -> None:
    videos = VideoFile.objects.select_related(
        "state",
        "center",
        "sensitive_meta",
        "sensitive_meta__pseudo_patient",
        "sensitive_meta__pseudo_patient__gender",
    ).order_by("-date_created")
    if allowed_center_ids is not None:
        videos = videos.filter(center_id__in=allowed_center_ids)
    for video in videos:
        video_id = int(video.pk)
        readiness = resolve_video_hub_export_state(video)
        recovery = video_recovery_assessment(video, readiness)
        eligible = readiness.transfer_eligible and not recovery.blockers
        blocked_reason = readiness.blocked_reason
        if not blocked_reason and recovery.blockers:
            blocked_reason = (
                "identity evidence missing"
                if recovery.blockers[0].code == "identity_evidence"
                else "processed media integrity lost"
            )
        video_job = jobs_by_key.get(("video", video_id))
        if video_job and video_job.local_files_cleanup_completed_at:
            recovery = HubRecoveryAssessment(
                blockers=[],
                allowed_actions=[],
                completed_current_artifact=True,
            )
            blocked_reason = ""
        marked_for_upload = video_job is not None
        source_center_key = video.center.center_key if video.center else None
        filename = video.original_file_name or video.raw_video_hash
        processed_media_present = readiness.processed_media_present
        _append_privacy_record(
            privacy_records,
            resource_kind="video",
            resource_id=video_id,
            source_center_key=source_center_key,
            eligible=eligible,
            marked_for_upload=marked_for_upload,
            sensitive_meta=video.sensitive_meta,
        )
        items.append(
            _resource_overview_item(
                resource=video,
                resource_kind="video",
                resource_id=video_id,
                filename=filename,
                processed_media_present=processed_media_present,
                source_center_key=source_center_key,
                source_center_name=video.center.name if video.center else None,
                job=video_job,
                selected_target=selected_target,
                eligible=eligible,
                blocked_reason=blocked_reason,
                segment_annotation_status=readiness.segment_annotation_status,
                export_integrity_status=readiness.export_integrity_status,
            ),
        )
        items[-1]["recovery"] = recovery.model_dump(mode="json")
        processed_file = _video_processed_file(
            video,
            processed_media_present=processed_media_present,
            eligible=eligible,
            job=video_job,
        )
        if processed_file is not None:
            processed_files_by_center[processed_file.center_key].append(processed_file)
        _append_sync_outcomes(
            resource_kind=HubExportResourceKind.VIDEO,
            resource_id=video_id,
            filename=filename,
            source_center_key=source_center_key,
            eligible=eligible,
            blocked_reason=blocked_reason,
            job=video_job,
            rejections=rejections,
            duplicates=duplicates,
        )


def _collect_report_overview(
    *,
    selected_target: NetworkNode | None,
    jobs_by_key: dict[tuple[str, int], OutboundHubTransferJob],
    processed_files_by_center: dict[str, list[HubProcessedFile]],
    items: list[dict[str, Any]],
    privacy_records: list[HubExportPrivacyRecord],
    rejections: list[HubSyncRejection],
    duplicates: list[HubSyncDuplicate],
    allowed_center_ids: frozenset[int] | None = None,
) -> None:
    reports = RawPdfFile.objects.select_related(
        "state",
        "center",
        "sensitive_meta",
        "sensitive_meta__pseudo_patient",
        "sensitive_meta__pseudo_patient__gender",
    ).order_by("-date_created")
    if allowed_center_ids is not None:
        reports = reports.filter(center_id__in=allowed_center_ids)
    for report in reports:
        report_id = int(report.pk)
        report_job = jobs_by_key.get(("report", report_id))
        blocked_reason = report_hub_export_blocked_reason(report)
        eligible = blocked_reason == ""
        marked_for_upload = report_job is not None
        report_center = report.center
        source_center_key = report_center.center_key if report_center else None
        filename = _report_filename(report)
        processed_media_present = has_usable_processed_artifact(report)
        report_integrity_status = (
            HubExportIntegrityStatus.PERSISTED_VERIFIED
            if eligible
            else (
                HubExportIntegrityStatus.MISSING_PROCESSED_MEDIA
                if not processed_media_present
                else HubExportIntegrityStatus.NOT_READY
            )
        )
        _append_privacy_record(
            privacy_records,
            resource_kind="report",
            resource_id=report_id,
            source_center_key=source_center_key,
            eligible=eligible,
            marked_for_upload=marked_for_upload,
            sensitive_meta=report.sensitive_meta,
        )
        items.append(
            _resource_overview_item(
                resource=report,
                resource_kind="report",
                resource_id=report_id,
                filename=filename,
                processed_media_present=processed_media_present,
                source_center_key=source_center_key,
                source_center_name=report.center.name if report.center else None,
                job=report_job,
                selected_target=selected_target,
                eligible=eligible,
                blocked_reason=blocked_reason,
                segment_annotation_status=SegmentAnnotationStatus.NOT_STARTED,
                export_integrity_status=report_integrity_status,
            ),
        )
        processed_file = _report_processed_file(
            report,
            processed_media_present=processed_media_present,
            eligible=eligible,
            job=report_job,
        )
        if processed_file is not None:
            processed_files_by_center[processed_file.center_key].append(processed_file)
        _append_sync_outcomes(
            resource_kind=HubExportResourceKind.REPORT,
            resource_id=report_id,
            filename=filename,
            source_center_key=source_center_key,
            eligible=eligible,
            blocked_reason=blocked_reason,
            job=report_job,
            rejections=rejections,
            duplicates=duplicates,
        )


def _active_node_keys_by_center() -> dict[str, list[str]]:
    active_nodes_by_center: dict[str, list[str]] = {}
    nodes = (
        NetworkNode.objects.filter(
            is_active=True,
            owning_center__isnull=False,
        )
        .select_related("owning_center")
        .order_by("node_key", "pk")
    )
    for node in nodes:
        if node.owning_center is not None:
            active_nodes_by_center.setdefault(node.owning_center.center_key, []).append(
                node.node_key,
            )
    return active_nodes_by_center


def _center_sync_state(
    center: Center,
    *,
    active_nodes_by_center: dict[str, list[str]],
    processed_files_by_center: dict[str, list[HubProcessedFile]],
    rejections: list[HubSyncRejection],
    duplicates: list[HubSyncDuplicate],
) -> HubCenterSyncState:
    processed_files = processed_files_by_center[center.center_key]
    return HubCenterSyncState(
        center_key=center.center_key,
        display_name=center.display_name or center.name,
        active_node_keys=active_nodes_by_center.get(center.center_key, []),
        processed_files=processed_files,
        candidate_count=sum(
            file.eligible and not file.transfer_registered for file in processed_files
        ),
        rejection_count=sum(
            rejection.center_key == center.center_key for rejection in rejections
        ),
        duplicate_count=sum(
            duplicate.center_key == center.center_key for duplicate in duplicates
        ),
    )


def _build_center_sync_summary(
    *,
    processed_files_by_center: dict[str, list[HubProcessedFile]],
    rejections: list[HubSyncRejection],
    duplicates: list[HubSyncDuplicate],
    allowed_center_ids: frozenset[int] | None = None,
) -> HubFileSyncSummary:
    active_nodes_by_center = _active_node_keys_by_center()
    center_states = [
        _center_sync_state(
            center,
            active_nodes_by_center=active_nodes_by_center,
            processed_files_by_center=processed_files_by_center,
            rejections=rejections,
            duplicates=duplicates,
        )
        for center in Center.objects.order_by("center_key", "pk")
        if allowed_center_ids is None or center.pk in allowed_center_ids
    ]
    return HubFileSyncSummary(
        centers=center_states,
        rejections=rejections,
        duplicates=duplicates,
        processed_file_count=sum(
            len(center.processed_files) for center in center_states
        ),
        candidate_count=sum(center.candidate_count for center in center_states),
    )


def build_hub_export_overview(
    *, target_node: NetworkNode | None, allowed_center_ids: frozenset[int] | None = None
) -> dict[str, Any]:
    source_node = get_default_source_node()
    hub_nodes = list(get_active_hub_nodes().select_related("owning_center"))
    selected_target, config_error = _resolve_overview_target(target_node, hub_nodes)
    jobs_by_key = _jobs_by_resource(selected_target)

    items: list[dict[str, Any]] = []
    privacy_records: list[HubExportPrivacyRecord] = []
    processed_files_by_center: dict[str, list[HubProcessedFile]] = {
        center.center_key: []
        for center in Center.objects.order_by("center_key", "pk")
        if allowed_center_ids is None or center.pk in allowed_center_ids
    }
    rejections: list[HubSyncRejection] = []
    duplicates: list[HubSyncDuplicate] = []

    _collect_video_overview(
        selected_target=selected_target,
        jobs_by_key=jobs_by_key,
        processed_files_by_center=processed_files_by_center,
        allowed_center_ids=allowed_center_ids,
        items=items,
        privacy_records=privacy_records,
        rejections=rejections,
        duplicates=duplicates,
    )
    _collect_report_overview(
        selected_target=selected_target,
        jobs_by_key=jobs_by_key,
        processed_files_by_center=processed_files_by_center,
        allowed_center_ids=allowed_center_ids,
        items=items,
        privacy_records=privacy_records,
        rejections=rejections,
        duplicates=duplicates,
    )

    items.sort(key=lambda item: (not bool(item["eligible"]), item["filename"]))
    sync_summary = _build_center_sync_summary(
        processed_files_by_center=processed_files_by_center,
        allowed_center_ids=allowed_center_ids,
        rejections=rejections,
        duplicates=duplicates,
    )
    payload = {
        "selected_target_node_key": (
            selected_target.node_key if selected_target is not None else None
        ),
        "source_node_key": source_node.node_key if source_node is not None else None,
        "hub_nodes": [
            {
                "node_key": node.node_key,
                "display_name": node.display_name,
                "base_url": node.base_url,
                "owning_center_key": (
                    node.owning_center.center_key if node.owning_center else None
                ),
            }
            for node in hub_nodes
        ],
        "config_ready": (
            source_node is not None
            and selected_target is not None
            and len(hub_nodes) == 1
        ),
        "config_error": config_error
        or (
            "No active site node is configured for outbound hub export."
            if source_node is None
            else ""
        ),
        "privacy_summary": build_hub_export_privacy_summary(privacy_records),
        "sync_summary": sync_summary,
        "items": items,
    }
    return HubExportOverview.model_validate(payload).model_dump(mode="json")


def _prepare_export_timestamps(video: VideoFile, actor: Any) -> None:
    from endoreg_db.services.video_files.timestamp_backfill import (
        prepare_video_timestamps_for_export,
    )

    operator = str(actor.pk) if actor and actor.is_authenticated and actor.pk else None
    prepare_video_timestamps_for_export(video, operator=operator)


type VideoGeneration = tuple[int, int | None, str, str | None, str | None]


def _video_generation(video: VideoFile) -> VideoGeneration:
    return (
        video.pk,
        video.center_id,
        video.raw_video_hash,
        video.processed_video_hash,
        video.processed_file.name,
    )


def _verify_mark_generation(video: VideoFile, actor: Any) -> VideoGeneration:
    _prepare_export_timestamps(video, actor)
    readiness = resolve_video_hub_export_state(video, verify_processed_media=True)
    if not readiness.transfer_eligible:
        raise ValueError(
            f"Video {video.pk} is not eligible for hub export: {readiness.blocked_reason}."
        )
    return _video_generation(video)


def mark_resources_for_hub_upload(
    *,
    resource_refs: list[dict[str, Any]],
    target_node: NetworkNode,
    marked_by=None,
    allowed_center_ids: frozenset[int] | None = None,
    retain_local_processed_media: bool | None = None,
    queue_marked_job_id: UUID | None = None,
) -> list[OutboundHubTransferJob]:
    actor = _authenticated_marker(marked_by)
    if queue_marked_job_id is not None and (
        len(resource_refs) != 1
        or _resource_ref_kind(resource_refs[0]) != HubExportResourceKind.VIDEO
    ):
        raise ValueError("Select exactly one marked video for dispatch.")
    verified_videos = {}
    for ref in resource_refs:
        kind, resource_id = _resource_ref_kind(ref), _resource_ref_id(ref)
        if kind == OutboundHubTransferJob.ResourceKind.VIDEO:
            verified_videos[resource_id] = _verify_mark_generation(
                scoped_video(resource_id, allowed_center_ids), actor
            )
    return _mark_resources_for_hub_upload(
        verified_videos=verified_videos,
        queue_marked_job_id=queue_marked_job_id,
        resource_refs=resource_refs,
        target_node=target_node,
        marked_by=actor,
        allowed_center_ids=allowed_center_ids,
        retain_local_processed_media=retain_local_processed_media,
    )


@transaction.atomic
def _mark_resources_for_hub_upload(
    *,
    verified_videos: dict[int, VideoGeneration],
    resource_refs: list[dict[str, Any]],
    target_node: NetworkNode,
    marked_by=None,
    allowed_center_ids: frozenset[int] | None = None,
    retain_local_processed_media: bool | None = None,
    queue_marked_job_id: UUID | None = None,
) -> list[OutboundHubTransferJob]:
    authenticated_marker = _authenticated_marker(marked_by)
    source_node = get_default_source_node()
    if source_node is None:
        raise ValueError("No active site node is configured for outbound hub export.")

    created_or_existing: list[OutboundHubTransferJob] = []
    for ref in resource_refs:
        resource_kind = _resource_ref_kind(ref)
        resource_id = _resource_ref_id(ref)
        _require_resource_center(resource_kind, resource_id, allowed_center_ids)

        if resource_kind == OutboundHubTransferJob.ResourceKind.VIDEO:
            job, created = _mark_video_for_hub_upload(
                generation=verified_videos[resource_id],
                resource_id=resource_id,
                target_node=target_node,
                source_node=source_node,
                marked_by=authenticated_marker,
                retain_local_processed_media=retain_local_processed_media,
            )
        elif resource_kind == OutboundHubTransferJob.ResourceKind.REPORT:
            job, created = _mark_report_for_hub_upload(
                resource_id=resource_id,
                target_node=target_node,
                source_node=source_node,
                marked_by=authenticated_marker,
            )
        else:
            raise ValueError(f"Unsupported resource_kind={resource_kind!r}")
        if queue_marked_job_id is not None and (
            created
            or job.pk != queue_marked_job_id
            or (
                allowed_center_ids is not None
                and job.source_center_id not in allowed_center_ids
            )
        ):
            raise ValueError("The marked video changed. Refresh the export overview.")
        queued = _finalize_marked_job(
            job,
            source_node=source_node,
            marked_by=authenticated_marker,
            created=created,
            force_queue=queue_marked_job_id is not None,
        )
        if queue_marked_job_id is not None and not queued:
            raise ValueError(
                "Dispatch blocked. Refresh the job status and reconcile outstanding generations."
            )
        created_or_existing.append(job)

    return created_or_existing


def queue_all_eligible_videos_for_hub_upload(
    *,
    target_node: NetworkNode,
    marked_by: Any,
    allowed_center_ids: frozenset[int] | None = None,
    retain_local_processed_media: bool | None = None,
) -> HubEligibleVideoOffloadResult:
    authenticated_marker = _authenticated_marker(marked_by)
    source_node = get_default_source_node()
    if source_node is None:
        raise ValueError("No active site node is configured for outbound hub export.")

    videos = VideoFile.objects.order_by("pk")
    if allowed_center_ids is not None:
        videos = videos.filter(center_id__in=allowed_center_ids)
    video_ids = list(videos.values_list("pk", flat=True))
    eligible_count = 0
    queued_count = 0
    already_registered_count = 0

    generations: dict[int, VideoGeneration] = {}
    checked_retries: dict[str, tuple[VideoGeneration, int]] = {}
    for video_id in video_ids:
        video = scoped_video(video_id, allowed_center_ids)
        try:
            generations[video_id] = _verify_mark_generation(video, authenticated_marker)
        except ValueError:
            continue
        failed_jobs = OutboundHubTransferJob.objects.filter(
            video_file=video,
            target_node=target_node,
            local_status=OutboundHubTransferJob.LocalStatus.FAILED,
            processed_media_hash__in=["", video.processed_video_hash],
        )
        if allowed_center_ids is not None:
            failed_jobs = failed_jobs.filter(source_center_id__in=allowed_center_ids)
        for job in failed_jobs:
            try:
                checked_retries[str(job.pk)] = _verify_retry_video(job)
            except ValueError:
                continue

    # Keep batch registration and on-commit dispatch atomic. The locked phase
    # consumes only evidence for the exact generation and job checked above.
    with transaction.atomic():
        for video_id, generation in generations.items():
            _require_resource_center(
                HubExportResourceKind.VIDEO, video_id, allowed_center_ids
            )
            try:
                job, created = _mark_video_for_hub_upload(
                    generation=generation,
                    resource_id=video_id,
                    target_node=target_node,
                    source_node=source_node,
                    marked_by=authenticated_marker,
                    retain_local_processed_media=retain_local_processed_media,
                )
            except ValueError:
                continue
            locked_job = OutboundHubTransferJob.objects.select_for_update().get(
                pk=job.pk
            )
            if locked_job.local_status == locked_job.LocalStatus.FAILED:
                try:
                    _queue_failed_job_for_operator_retry(
                        job=locked_job,
                        source_node=source_node,
                        requested_by=authenticated_marker,
                        checked_video=checked_retries.get(str(job.pk)),
                    )
                except ValueError:
                    continue
                queued_count += 1
            elif _finalize_marked_job(
                locked_job,
                source_node=source_node,
                marked_by=authenticated_marker,
                created=created,
                force_queue=True,
            ):
                queued_count += 1
            else:
                already_registered_count += 1
            eligible_count += 1

    return HubEligibleVideoOffloadResult(
        target_node_key=target_node.node_key,
        discovered_count=len(video_ids),
        eligible_count=eligible_count,
        queued_count=queued_count,
        already_registered_count=already_registered_count,
        skipped_count=len(video_ids) - eligible_count,
    )


def _authenticated_marker(marked_by: Any) -> Any:
    if not getattr(marked_by, "is_authenticated", False):
        raise ValueError(
            "An authenticated operator is required for hub export marking.",
        )
    return marked_by


def _validate_failed_job_for_operator_retry(
    job: OutboundHubTransferJob,
    *,
    source_node: NetworkNode,
) -> None:
    if job.local_status != OutboundHubTransferJob.LocalStatus.FAILED:
        raise ValueError("Only failed hub transfer jobs can be retried.")
    if (
        not job.target_node.is_active
        or job.target_node.role != NetworkNode.Role.CENTRAL_HUB
    ):
        raise ValueError(
            "The failed hub transfer target is not an active central hub node.",
        )
    if job.resource_kind == OutboundHubTransferJob.ResourceKind.VIDEO:
        video = job.video_file
        if video is None:
            raise ValueError("The failed video transfer no longer references a video.")
        readiness = resolve_video_hub_export_state(
            video,
            verify_processed_media=False,
        )
        if not readiness.transfer_eligible:
            raise ValueError(
                "The failed video transfer is no longer eligible for hub export: "
                f"{readiness.blocked_reason}.",
            )
        resource_hash = str(video.raw_video_hash)
    elif job.resource_kind == OutboundHubTransferJob.ResourceKind.REPORT:
        report = job.raw_pdf_file
        if report is None or not is_report_hub_export_eligible(
            report,
            verify_processed_media=True,
        ):
            raise ValueError(
                "The failed report transfer is no longer eligible for hub export.",
            )
        resource_hash = str(report.pdf_hash)
    else:
        raise ValueError(f"Unsupported resource_kind={job.resource_kind!r}")
    expected_transfer_key = build_transfer_key(
        source_node_key=str(source_node.node_key),
        resource_kind=str(job.resource_kind),
        resource_hash=resource_hash,
        processed_media_hash=(
            job.processed_media_hash
            if job.transfer_key.startswith("processed_v2__")
            else ""
        ),
        target_node_key=job.target_node.node_key,
    )
    if str(job.transfer_key) != expected_transfer_key:
        raise ValueError(
            "The failed hub transfer identity does not match the active site node.",
        )


def _verify_retry_video(
    job: OutboundHubTransferJob,
) -> tuple[VideoGeneration, int]:
    video = job.video_file
    if video is None:
        raise ValueError("The failed video transfer no longer references a video.")
    source = resolve_job_source_node(job)
    if source is None:
        raise ValueError("The transfer source node is no longer active.")
    _verify_retry_payload(job, source)
    return _video_generation(video), source.pk


def _verify_retry_payload(
    job: OutboundHubTransferJob, source_node: NetworkNode
) -> None:
    from .hub_export_payloads import build_transfer_payload, validate_transfer_payload

    # Check the same payload contract as the worker before discarding failure evidence.
    try:
        validate_transfer_payload(
            build_transfer_payload(
                outbound_job=job, source_node=source_node, recover_timestamps=False
            )
        )
    except ValueError as exc:
        raise ValueError(
            _payload_repair_hint(str(exc))
            or "Transfer payload is still invalid. Review the protected logs before retrying."
        ) from exc


@transaction.atomic
def _queue_failed_job_for_operator_retry(
    *,
    job: OutboundHubTransferJob,
    source_node: NetworkNode,
    requested_by: Any,
    checked_video: tuple[VideoGeneration, int] | None = None,
) -> HubExportRetryResult:
    if other_generation_blocks_dispatch(job):
        raise ValueError("Another transfer generation must be reconciled before retry.")
    selected_source = resolve_job_source_node(job)
    if selected_source is None:
        raise ValueError("The transfer source node is no longer active.")
    source_node = selected_source
    _validate_failed_job_for_operator_retry(job, source_node=source_node)

    if job.video_file is not None:
        video = job.video_file
        if checked_video != (_video_generation(video), source_node.pk):
            raise ValueError("Video generation changed during retry verification.")
        from endoreg_db.services.media.operation_gate import (
            assert_video_not_transcoding,
        )

        assert_video_not_transcoding(video.pk)
    else:
        _verify_retry_payload(job, source_node)

    if not apply_outbound_transfer_event(job, HubTransferEvent.OPERATOR_RETRY):
        raise ValueError("Only failed hub transfer jobs can be retried.")
    job.last_error = ""
    job.queued_at = timezone.now()
    job.save(
        update_fields=[*TRANSITION_FIELDS, "last_error", "queued_at", "updated_at"],
    )
    emit_hub_export_audit_event(
        "hub_export.operator_retry_queued",
        outbound_job=job,
        request_user=requested_by,
        source_node_key=source_node.node_key,
    )
    job_id = str(job.pk)
    source_node_key = str(source_node.node_key)

    def _dispatch() -> None:
        from lx_annotate.tasks import run_outbound_hub_transfer_job_task

        run_outbound_hub_transfer_job_task.delay(job_id, source_node_key)

    transaction.on_commit(_dispatch)
    return HubExportRetryResult(
        outbound_job_id=job_id,
        transfer_key=str(job.transfer_key),
        local_status=str(job.local_status),
    )


def retry_failed_outbound_job(
    *,
    outbound_job_id: str,
    requested_by: Any,
    allowed_center_ids: frozenset[int] | None = None,
) -> HubExportRetryResult:
    actor = _authenticated_marker(requested_by)
    job = OutboundHubTransferJob.objects.select_related("video_file").get(
        pk=outbound_job_id
    )
    checked_video = None
    if job.local_status == job.LocalStatus.FAILED and job.video_file is not None:
        if (
            allowed_center_ids is not None
            and job.video_file.center_id not in allowed_center_ids
        ):
            raise PermissionDenied("Resource is outside the assigned center scope.")
        if (
            allowed_center_ids is not None
            and job.source_center_id not in allowed_center_ids
        ):
            raise PermissionDenied("Hub transfer is outside the assigned center scope.")
        if job.target_node_id != require_normal_sender_target_hub().pk:
            raise ValueError(
                "The failed hub transfer target does not match the configured central hub."
            )
        video = job.video_file
        _prepare_export_timestamps(video, actor)
        checked_video = _verify_retry_video(job)
    return _retry_failed_outbound_job(
        checked_video=checked_video,
        outbound_job_id=outbound_job_id,
        requested_by=actor,
        allowed_center_ids=allowed_center_ids,
    )


@transaction.atomic
def _retry_failed_outbound_job(
    *,
    checked_video: tuple[VideoGeneration, int] | None,
    outbound_job_id: str,
    requested_by: Any,
    allowed_center_ids: frozenset[int] | None = None,
) -> HubExportRetryResult:
    authenticated_operator = _authenticated_marker(requested_by)
    initial_job = OutboundHubTransferJob.objects.get(pk=outbound_job_id)
    other_generation_blocks_dispatch(initial_job)  # Lock the resource before its job.
    locked_job = OutboundHubTransferJob.objects.select_for_update().get(
        pk=outbound_job_id
    )
    job = OutboundHubTransferJob.objects.select_related(
        "target_node",
        "video_file__state",
        "raw_pdf_file__state",
    ).get(pk=locked_job.pk)
    source_node = resolve_job_source_node(job)
    if source_node is None:
        raise ValueError(
            "No active source node is configured for this outbound transfer."
        )
    match HubExportResourceKind(job.resource_kind):
        case HubExportResourceKind.VIDEO:
            resource = job.video_file
        case HubExportResourceKind.REPORT:
            resource = job.raw_pdf_file
    if allowed_center_ids is not None and (
        resource is None
        or resource.center_id not in allowed_center_ids
        or job.source_center_id not in allowed_center_ids
    ):
        raise PermissionDenied("Hub transfer is outside the assigned center scope.")
    active_target = require_normal_sender_target_hub()
    if job.target_node_id != active_target.pk:
        raise ValueError(
            "The failed hub transfer target does not match the configured central hub.",
        )
    if job.local_status in {
        job.LocalStatus.QUEUED,
        job.LocalStatus.REGISTERING,
        job.LocalStatus.AWAITING_MEDIA,
        job.LocalStatus.UPLOADING,
        job.LocalStatus.COMPLETED,
    }:
        return HubExportRetryResult(
            outbound_job_id=str(job.pk),
            transfer_key=job.transfer_key,
            local_status=job.local_status,
        )
    return _queue_failed_job_for_operator_retry(
        job=job,
        source_node=source_node,
        requested_by=authenticated_operator,
        checked_video=checked_video,
    )


@transaction.atomic
def _mark_video_for_hub_upload(
    *,
    generation: VideoGeneration,
    resource_id: int,
    target_node: NetworkNode,
    source_node: NetworkNode,
    marked_by: Any,
    retain_local_processed_media: bool | None = None,
) -> tuple[OutboundHubTransferJob, bool]:
    video = (
        VideoFile.objects.select_for_update(of=("self",))
        .select_related("center")
        .get(pk=resource_id)
    )
    if _video_generation(video) != generation:
        raise ValueError("Video generation changed during hub export marking.")
    readiness = resolve_video_hub_export_state(video)
    if not readiness.transfer_eligible:
        raise ValueError(
            f"Video {resource_id} is not eligible for hub export: "
            f"{readiness.blocked_reason}.",
        )
    legacy = (
        OutboundHubTransferJob.objects.filter(
            video_file=video,
            target_node=target_node,
            processed_media_hash="",
        )
        .exclude(local_status=OutboundHubTransferJob.LocalStatus.COMPLETED)
        .first()
    )
    if legacy is not None:
        return legacy, False
    return OutboundHubTransferJob.objects.get_or_create(
        video_file=video,
        target_node=target_node,
        processed_media_hash=readiness.processed_video_hash,
        transfer_mode=OutboundHubTransferJob.TransferMode.METADATA_AND_PROCESSED_MEDIA,
        defaults={
            "resource_kind": OutboundHubTransferJob.ResourceKind.VIDEO,
            "source_center": video.center,
            "source_node_key": source_node.node_key,
            "local_cleanup_policy": (
                configured_local_cleanup_policy()
                if retain_local_processed_media is None
                else OutboundHubTransferJob.LocalCleanupPolicy.RETAIN_PROCESSED_MEDIA
                if retain_local_processed_media
                else OutboundHubTransferJob.LocalCleanupPolicy.ELIGIBLE_AFTER_VERIFIED_APPLY
            ),
            "marked_by": marked_by,
            "transfer_key": build_transfer_key(
                source_node_key=source_node.node_key,
                resource_kind="video",
                resource_hash=video.raw_video_hash,
                processed_media_hash=readiness.processed_video_hash,
                target_node_key=target_node.node_key,
            ),
        },
    )


@transaction.atomic
def _mark_report_for_hub_upload(
    *,
    resource_id: int,
    target_node: NetworkNode,
    source_node: NetworkNode,
    marked_by: Any,
) -> tuple[OutboundHubTransferJob, bool]:
    report = (
        RawPdfFile.objects.select_for_update(of=("self",))
        .select_related("center")
        .get(pk=resource_id)
    )
    if report.state is None or not is_report_hub_export_eligible(
        report, verify_processed_media=True
    ):
        raise ValueError(f"Report {resource_id} is not eligible for hub export.")
    legacy = (
        OutboundHubTransferJob.objects.filter(
            raw_pdf_file=report,
            target_node=target_node,
            processed_media_hash="",
        )
        .exclude(local_status=OutboundHubTransferJob.LocalStatus.COMPLETED)
        .first()
    )
    if legacy is not None:
        return legacy, False
    return OutboundHubTransferJob.objects.get_or_create(
        raw_pdf_file=report,
        target_node=target_node,
        processed_media_hash=report.state.processed_file_sha256,
        transfer_mode=OutboundHubTransferJob.TransferMode.METADATA_AND_PROCESSED_MEDIA,
        defaults={
            "resource_kind": OutboundHubTransferJob.ResourceKind.REPORT,
            "source_center": report.center,
            "source_node_key": source_node.node_key,
            "local_cleanup_policy": configured_local_cleanup_policy(),
            "marked_by": marked_by,
            "transfer_key": build_transfer_key(
                source_node_key=source_node.node_key,
                resource_kind="report",
                resource_hash=report.pdf_hash,
                processed_media_hash=report.state.processed_file_sha256,
                target_node_key=target_node.node_key,
            ),
        },
    )


def _finalize_marked_job(
    job: OutboundHubTransferJob,
    *,
    source_node: NetworkNode,
    marked_by: Any,
    created: bool,
    force_queue: bool = False,
) -> bool:
    selected_source = resolve_job_source_node(job)
    if selected_source is None:
        raise ValueError("The transfer source node is no longer active.")
    source_node = selected_source
    emit_hub_export_audit_event(
        "hub_export.marked",
        outbound_job=job,
        request_user=marked_by,
        source_node_key=source_node.node_key,
        created=created,
    )
    if force_queue or hub_export_auto_queue_enabled():
        return queue_outbound_job(job)
    return False


@transaction.atomic
def unmark_resources_for_hub_upload(
    *,
    resource_refs: list[dict[str, Any]],
    target_node: NetworkNode,
    allowed_center_ids: frozenset[int] | None = None,
) -> int:
    deleted = 0
    for ref in resource_refs:
        resource_kind = _resource_ref_kind(ref)
        resource_id = _resource_ref_id(ref)
        _require_resource_center(resource_kind, resource_id, allowed_center_ids)
        filters: dict[str, Any] = {"target_node": target_node}
        if resource_kind == OutboundHubTransferJob.ResourceKind.VIDEO:
            filters["video_file_id"] = resource_id
        elif resource_kind == OutboundHubTransferJob.ResourceKind.REPORT:
            filters["raw_pdf_file_id"] = resource_id
        else:
            raise ValueError(f"Unsupported resource_kind={resource_kind!r}")

        deleted += OutboundHubTransferJob.objects.filter(
            **filters,
            local_status=OutboundHubTransferJob.LocalStatus.MARKED,
        ).delete()[0]
    return deleted


def _require_resource_center(
    resource_kind: str, resource_id: int, allowed_center_ids: frozenset[int] | None
) -> None:
    if allowed_center_ids is None:
        return
    kind = HubExportResourceKind(resource_kind)
    match kind:
        case HubExportResourceKind.VIDEO:
            resources = VideoFile.objects
        case HubExportResourceKind.REPORT:
            resources = RawPdfFile.objects
    if (
        not resources.select_for_update()
        .filter(pk=resource_id, center_id__in=allowed_center_ids)
        .exists()
    ):
        raise PermissionDenied("Resource is outside the assigned center scope.")
