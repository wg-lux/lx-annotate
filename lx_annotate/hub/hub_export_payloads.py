from __future__ import annotations

from collections.abc import Mapping
from pathlib import Path
from typing import Any, Literal, Required, TypedDict, cast
from uuid import UUID

import pymupdf
from cryptography.exceptions import InvalidTag
from endoreg_db.models import (
    Center,
    ImageClassificationAnnotation,
    LabelVideoSegment,
    NetworkNode,
    PatientExamination,
    PatientExaminationReport,
    RawPdfFile,
    SensitiveMeta,
    TransferJob,
    VideoFile,
)
from endoreg_db.models.state.anonymization import AnonymizationState
from endoreg_db.services.hub.hub_pseudonyms import hub_identity_payload
from endoreg_db.services.hub.payloads import reject_transferred_identity_hashes
from endoreg_db.utils.hashs import get_bytes_hash
from endoreg_db.utils.storage_streaming import field_file_size, iter_field_file_bytes
from lx_dtypes.models.contracts import (
    JsonValue,
    validate_hub_transfer_report_payload,
    validate_hub_transfer_video_payload,
)
from lx_dtypes.models.contracts.hub_transfer import HubTransferSensitiveMetaPayload
from lx_dtypes.models.contracts.hub_transfer import (
    HubTransferSensitiveMetaPayloadData as SensitiveMetaPayload,
)
from lx_dtypes.models.contracts.video_provenance import (
    VideoProvenanceBundle,
    VideoProvenanceRecovery,
)
from lx_dtypes.models.contracts.video_segment_timeline import (
    VideoSegmentTimelineCoordinatesData,
)

from ..models import OutboundHubTransferJob
from .hub_export_contracts import (
    MISSING_PSEUDONYMOUS_IDENTITY_DETAIL,
    HubPayloadRejected,
    HubRecoveryAction,
    HubRecoveryBlocker,
)
from .hub_export_state import (
    has_usable_processed_artifact,
    is_report_hub_export_eligible,
    resolve_video_hub_export_state,
)


class VideoFilePayload(TypedDict, total=False):
    raw_video_hash: str
    processed_video_hash: Required[str]
    suffix: str | None
    fps: float | None
    duration: float | None
    frame_count: int | None
    width: int | None
    height: int | None


class VideoStatePayload(TypedDict, total=False):
    sensitive_meta_processed: bool
    frames_extracted: bool
    processing_started: bool
    frame_annotations_generated: bool
    anonymized: bool
    anonymization_validated: bool
    outside_segments_removed: bool
    segment_annotations_created: bool
    segment_annotations_validated: bool
    processed_file_sha256: str


class RawPdfFilePayload(TypedDict, total=False):
    pdf_hash: str
    anonymized_text: str


class RawPdfStatePayload(TypedDict, total=False):
    sensitive_meta_processed: bool
    processing_started: bool
    text_meta_extracted: bool
    anonymized: bool
    anonymization_validated: bool
    processed_file_sha256: str


class FrameAnnotationPayload(TypedDict, total=False):
    annotation_id: int
    raw_video_hash: str
    frame_number: int
    frame_relative_path: str
    frame_timestamp: float | None
    label_name: str
    value: bool
    float_value: float | None
    information_source_name: str


class VideoSegmentPayload(TypedDict, total=False):
    source_node_key: str
    source_segment_id: Required[int]
    raw_video_hash: str
    start_frame_number: Required[int]
    end_frame_number_exclusive: Required[int]
    label_name: str
    source_kind: Literal["manual_annotation", "prediction"]
    validation_state: Literal["unvalidated", "validated"]
    export_segment: bool
    anonymous_provenance: dict[str, str]
    timeline_coordinates: VideoSegmentTimelineCoordinatesData
    model_name: str
    model_version: str


class StructuredReportPayload(TypedDict, total=False):
    template_name: str
    template_version: str
    template_hash: str
    status: Literal["final"]
    version: int
    is_active: bool


class ProcessingHistoryPayload(TypedDict):
    file_hash: str
    success: bool


class TransferPayload(TypedDict, total=False):
    transfer_key: str
    source_node_key: str
    target_node_key: str
    source_center_key: str
    resource_kind: Literal["video", "report"]
    resource_hash: str
    transfer_mode: str
    processing_policy: str
    processing_intent: str
    cleanup_policy: str
    payload_schema_version: str
    resource_rows: dict[str, Any]
    processing_snapshot: dict[str, Any]
    provenance: dict[str, Any]


def _require_processed_file(resource, *, field_name: str) -> None:
    if field_name != "processed_file" or not has_usable_processed_artifact(resource):
        raise ValueError(
            f"{type(resource).__name__}.{field_name} must exist and be non-empty "
            "for outbound hub transfer.",
        )


def _require_eligible_anonymization_status(
    status: AnonymizationState,
    *,
    kind: str,
) -> None:
    if status != AnonymizationState.VALIDATED:
        raise ValueError(
            f"{kind} transfer requires anonymized state. "
            f"Current anonymization_status={status.value!r} is not eligible.",
        )


def require_local_identity_records(
    sensitive_meta: SensitiveMeta | None,
) -> tuple[UUID, UUID]:
    """Return the site-local patient/examination UUIDs; these never leave the site."""
    patient_uuid = getattr(
        getattr(sensitive_meta, "pseudo_patient", None), "uuid", None
    )
    examination_uuid = getattr(
        getattr(sensitive_meta, "pseudo_examination", None), "uuid", None
    )
    if not isinstance(patient_uuid, UUID) or not isinstance(examination_uuid, UUID):
        raise HubPayloadRejected(
            HubRecoveryBlocker(
                code="identity_evidence",
                detail=MISSING_PSEUDONYMOUS_IDENTITY_DETAIL,
                action=HubRecoveryAction.ADMINISTRATOR_RECOVERY,
            )
        )
    return patient_uuid, examination_uuid


def build_hub_identity_payload(
    sensitive_meta: SensitiveMeta | None,
    *,
    hub_node_key: str,
) -> SensitiveMetaPayload:
    """Contract 7.0 identity: site-salted pseudonyms scoped to the target hub."""
    patient_uuid, examination_uuid = require_local_identity_records(sensitive_meta)
    identity = hub_identity_payload(
        patient_uuid=patient_uuid,
        examination_uuid=examination_uuid,
        hub_node_key=hub_node_key,
    )
    return {
        "patient_uuid": str(identity.patient_uuid),
        "examination_uuid": str(identity.examination_uuid),
    }


def _require_value(value: Any, *, field_name: str) -> Any:
    if value is None or value == "":
        raise ValueError(f"{field_name} must exist for outbound hub transfer.")
    return value


def _validated_video_hashes(video: VideoFile) -> tuple[Any, str, str]:
    readiness = resolve_video_hub_export_state(video, verify_processed_media=True)
    if not readiness.transfer_eligible:
        raise HubPayloadRejected(
            HubRecoveryBlocker(
                code="integrity"
                if readiness.anonymization_ready and readiness.segment_annotations_final
                else "export_proof",
                detail=readiness.transfer_validation_error,
                action=HubRecoveryAction.ADMINISTRATOR_RECOVERY,
            )
        )
    state = video.state
    if state is None:
        raise ValueError("VideoFile.state must exist for outbound hub transfer.")
    return (
        state,
        readiness.processed_video_hash,
        readiness.state_processed_file_sha256,
    )


def _video_file_payload(
    video: VideoFile,
    *,
    processed_video_hash: str,
) -> VideoFilePayload:
    return {
        "raw_video_hash": video.raw_video_hash,
        "processed_video_hash": processed_video_hash,
        "suffix": Path(str(video.suffix or ".mp4")).suffix or ".mp4",
        "fps": _require_value(video.fps, field_name="VideoFile.fps"),
        "duration": _require_value(video.duration, field_name="VideoFile.duration"),
        # Bound to the authenticated processed timeline before payload validation.
        "frame_count": video.frame_count,
        "width": _require_value(video.width, field_name="VideoFile.width"),
        "height": _require_value(video.height, field_name="VideoFile.height"),
    }


def _video_state_payload(state: Any, *, state_processed_hash: str) -> VideoStatePayload:
    return {
        "sensitive_meta_processed": bool(state.sensitive_meta_processed),
        "frames_extracted": bool(state.frames_extracted),
        "processing_started": bool(state.processing_started),
        "frame_annotations_generated": bool(
            getattr(state, "segment_annotations_created", False),
        ),
        "anonymized": bool(state.anonymized),
        "anonymization_validated": bool(state.anonymization_validated),
        "outside_segments_removed": bool(state.outside_segments_removed),
        "segment_annotations_created": bool(state.segment_annotations_created),
        "segment_annotations_validated": bool(state.segment_annotations_validated),
        "processed_file_sha256": state_processed_hash,
    }


def _build_video_rows(
    video: VideoFile, *, source_node_key: str, hub_node_key: str
) -> dict[str, Any]:
    state, processed_video_hash, state_processed_hash = _validated_video_hashes(video)
    return {
        "video_file": _video_file_payload(
            video,
            processed_video_hash=processed_video_hash,
        ),
        "video_state": _video_state_payload(
            state,
            state_processed_hash=state_processed_hash,
        ),
        "sensitive_meta": build_hub_identity_payload(
            video.sensitive_meta, hub_node_key=hub_node_key
        ),
        "processing_history": {
            "file_hash": processed_video_hash,
            "success": not bool(getattr(state, "processing_error", False)),
        },
        "video_segments": _build_video_segment_rows(
            video,
            source_node_key=source_node_key,
        ),
        "frame_annotations": _build_frame_annotation_rows(video),
        "reports": _build_structured_report_rows(_resolve_examination(video)),
    }


# Bound the authenticated input buffer per worker. Never spool export plaintext.
_MAX_REPORT_INSPECTION_BYTES = 64 * 1024**2


def require_report_inspection_size(size: int) -> None:
    if not 0 < size <= _MAX_REPORT_INSPECTION_BYTES:
        raise ValueError("Processed PDF outside export inspection size limits.")


def inspect_report_for_export(data: bytes, expected: str) -> None:
    if get_bytes_hash(data) != expected:
        raise ValueError(
            "Processed report hash metadata is inconsistent; refusing outbound transfer.",
        )
    _check_report_channels(data)


def _check_report_channels(data: bytes) -> None:
    """Reject unsupported PDF channels before registering even the text payload."""
    try:
        with pymupdf.open(stream=data, filetype="pdf") as doc:
            if (
                not doc.is_pdf
                or doc.needs_pass
                or doc.is_repaired
                or not doc.page_count
                or doc.version_count != 1
                or doc.embfile_count()
                or doc.get_toc()
                or doc.get_ocgs()
                or doc.metadata is None
                or any(
                    doc.metadata.get(k)
                    for k in (
                        "author",
                        "title",
                        "subject",
                        "keywords",
                        "creator",
                        "producer",
                        "creationDate",
                        "modDate",
                    )
                )
                or any(
                    doc.xref_get_key(doc.pdf_catalog(), k)[0] != "null"
                    for k in ("OpenAction", "AA", "AcroForm", "Names", "AF", "Metadata")
                )
            ):
                raise ValueError
            for page in doc:
                if (
                    page.annot_xrefs()
                    or any(
                        doc.xref_get_key(page.xref, k)[0] != "null"
                        for k in ("Thumb", "AA", "AF", "Metadata")
                    )
                    or any(
                        span["type"] == 3 or span["opacity"] == 0
                        for span in page.get_texttrace()
                    )
                ):
                    raise ValueError
    except (RuntimeError, ValueError, KeyError, TypeError, pymupdf.FileDataError):
        raise ValueError("Processed PDF failed export privacy inspection.") from None


def _validated_report_processed_hash(report: RawPdfFile, *, state: Any) -> str:
    expected = str(getattr(state, "processed_file_sha256", "") or "").strip()
    if not expected:
        raise ValueError(
            "RawPdfState.processed_file_sha256 must exist for outbound hub transfer.",
        )
    field = report.processed_file
    try:
        size = field_file_size(field)
        require_report_inspection_size(size)
        data = b"".join(iter_field_file_bytes(field, start=0, end=size - 1))
    except (InvalidTag, OSError, RuntimeError, TypeError, ValueError):
        raise ValueError(
            "Processed PDF cannot be read for export inspection."
        ) from None
    if len(data) != size:
        raise ValueError("Incomplete processed PDF read.")
    inspect_report_for_export(data, expected)
    return expected


def _validated_report_fields(report: RawPdfFile) -> tuple[Any, str, str]:
    _require_processed_file(report, field_name="processed_file")
    state = report.state
    if state is None:
        raise ValueError("RawPdfFile.state must exist for outbound hub transfer.")
    if not is_report_hub_export_eligible(report):
        raise ValueError(
            f"report transfer requires anonymized processed state. Current anonymization_status={state.anonymization_status.value!r} is not eligible.",
        )
    _require_eligible_anonymization_status(state.anonymization_status, kind="report")

    anonymized_text = str(report.anonymized_text or "").strip()
    if not anonymized_text:
        raise ValueError(
            "RawPdfFile.anonymized_text must exist for outbound hub transfer.",
        )
    processed_file_sha256 = _validated_report_processed_hash(report, state=state)
    return state, anonymized_text, processed_file_sha256


def _report_file_payload(
    report: RawPdfFile,
    *,
    anonymized_text: str,
) -> RawPdfFilePayload:
    return {
        "pdf_hash": report.pdf_hash,
        "anonymized_text": anonymized_text,
    }


def _report_state_payload(
    state: Any,
    *,
    processed_file_sha256: str,
) -> RawPdfStatePayload:
    return {
        "sensitive_meta_processed": bool(state.sensitive_meta_processed),
        "processing_started": bool(state.processing_started),
        "text_meta_extracted": bool(getattr(state, "text_meta_extracted", False)),
        "anonymized": bool(state.anonymized),
        "anonymization_validated": bool(state.anonymization_validated),
        "processed_file_sha256": processed_file_sha256,
    }


def _build_report_rows(report: RawPdfFile, *, hub_node_key: str) -> dict[str, Any]:
    state, anonymized_text, processed_file_sha256 = _validated_report_fields(report)
    return {
        "raw_pdf_file": _report_file_payload(
            report,
            anonymized_text=anonymized_text,
        ),
        "raw_pdf_state": _report_state_payload(
            state,
            processed_file_sha256=processed_file_sha256,
        ),
        "sensitive_meta": build_hub_identity_payload(
            report.sensitive_meta, hub_node_key=hub_node_key
        ),
        "processing_history": {
            "file_hash": report.pdf_hash,
            "success": not bool(getattr(state, "processing_error", False)),
        },
        "reports": _build_structured_report_rows(_resolve_examination(report)),
    }


def _resolve_examination(
    resource: RawPdfFile | VideoFile,
) -> PatientExamination | None:
    examination = getattr(resource, "examination", None)
    if examination is not None:
        return cast(PatientExamination, examination)
    sensitive_meta = resource.sensitive_meta
    if sensitive_meta is None:
        return None
    return cast(
        PatientExamination | None,
        getattr(sensitive_meta, "pseudo_examination", None),
    )


def _build_frame_annotation_rows(video: VideoFile) -> list[FrameAnnotationPayload]:
    annotations = (
        ImageClassificationAnnotation.objects.filter(
            frame__video=video,
            value=True,
            information_source__isnull=False,
        )
        .select_related("frame", "label", "information_source")
        .order_by("pk")
    )
    rows: list[FrameAnnotationPayload] = []
    for annotation in annotations:
        information_source = annotation.information_source
        if information_source is None:
            continue
        frame = annotation.frame
        rows.append(
            {
                "annotation_id": int(annotation.pk),
                "raw_video_hash": video.raw_video_hash,
                "frame_number": int(frame.frame_number),
                "frame_relative_path": (
                    f"frames/{video.raw_video_hash}/{int(frame.frame_number):08d}.jpg"
                ),
                "frame_timestamp": frame.timestamp,
                "label_name": annotation.label.name,
                "value": True,
                "float_value": annotation.float_value,
                "information_source_name": information_source.name,
            },
        )
    return rows


def _segment_identity(segment: LabelVideoSegment) -> tuple[int, str]:
    segment_id = segment.pk
    if segment_id is None:
        raise ValueError("LabelVideoSegment must be persisted before hub transfer.")
    if segment.label is None:
        raise ValueError(
            f"LabelVideoSegment {segment_id} requires a label for hub transfer.",
        )
    return int(segment_id), segment.label.name


def _segment_source_kind(
    segment: LabelVideoSegment,
) -> Literal["manual_annotation", "prediction"]:
    is_prediction = segment.prediction_meta is not None or (
        segment.source is not None and segment.source.name == "prediction"
    )
    return "prediction" if is_prediction else "manual_annotation"


def _add_segment_model_metadata(
    row: VideoSegmentPayload,
    *,
    segment: LabelVideoSegment,
    source_kind: Literal["manual_annotation", "prediction"],
) -> None:
    if (
        source_kind == "prediction"
        and segment.export_segment
        and segment.prediction_meta is not None
    ):
        model_meta = segment.prediction_meta.model_meta
        row["model_name"] = model_meta.name
        row["model_version"] = model_meta.version


def _build_video_segment_row(
    segment: LabelVideoSegment,
    *,
    raw_video_hash: str,
    source_node_key: str,
) -> VideoSegmentPayload:
    segment_id, label_name = _segment_identity(segment)
    source_kind = _segment_source_kind(segment)
    information_source_name = (
        segment.source.name if segment.source is not None else source_kind
    )
    row: VideoSegmentPayload = {
        "source_node_key": source_node_key,
        "source_segment_id": segment_id,
        "raw_video_hash": raw_video_hash,
        "start_frame_number": int(segment.start_frame_number),
        "end_frame_number_exclusive": int(segment.end_frame_number),
        "label_name": label_name,
        "source_kind": source_kind,
        "validation_state": "validated" if segment.is_validated else "unvalidated",
        "export_segment": bool(segment.export_segment),
        "anonymous_provenance": {
            "information_source_name": information_source_name,
        },
    }
    _add_segment_model_metadata(
        row,
        segment=segment,
        source_kind=source_kind,
    )
    return row


def _build_video_segment_rows(
    video: VideoFile,
    *,
    source_node_key: str,
) -> list[VideoSegmentPayload]:
    segments = (
        LabelVideoSegment.objects.filter(video_file=video)
        .select_related("label", "source", "state", "prediction_meta__model_meta")
        .order_by("pk")
    )
    rows: list[VideoSegmentPayload] = []
    for segment in segments:
        rows.append(
            _build_video_segment_row(
                segment,
                raw_video_hash=video.raw_video_hash,
                source_node_key=source_node_key,
            ),
        )
    return rows


def _build_structured_report_rows(
    examination: PatientExamination | None,
) -> list[StructuredReportPayload]:
    if examination is None:
        return []
    reports = PatientExaminationReport.objects.filter(
        patient_examination=examination,
        status=PatientExaminationReport.Status.FINAL,
        is_active=True,
    ).order_by("template_name", "template_version", "template_hash", "version")
    return [
        {
            "template_name": report.template_name,
            "template_version": report.template_version,
            "template_hash": report.template_hash,
            "status": "final",
            "version": int(report.version),
            "is_active": True,
        }
        for report in reports
    ]


def _build_processing_snapshot() -> dict[str, Any]:
    return {"sender_processing_success": True}


def build_transfer_payload(
    *,
    outbound_job: OutboundHubTransferJob,
    source_node: NetworkNode,
    recover_timestamps: bool = True,
) -> TransferPayload:
    if source_node.role != NetworkNode.Role.SITE_NODE:
        raise ValueError("source_node must have role='site_node' for sender export.")
    if not source_node.is_active:
        raise ValueError("source_node must be active for sender export.")
    if (
        outbound_job.source_node_key
        and outbound_job.source_node_key != source_node.node_key
    ):
        raise ValueError("The transfer belongs to another immutable source node.")
    if not outbound_job.target_node.is_active:
        raise ValueError("target_node must be active for sender export.")

    if outbound_job.resource_kind == OutboundHubTransferJob.ResourceKind.VIDEO:
        video = outbound_job.video_file
        if video is None:
            raise ValueError("OutboundHubTransferJob.video_file must be set.")
        from .hub_export_jobs import _prepare_export_timestamps

        if recover_timestamps:
            _prepare_export_timestamps(video, outbound_job.marked_by)
        resource_rows = _build_video_rows(
            video,
            source_node_key=source_node.node_key,
            hub_node_key=outbound_job.target_node.node_key,
        )
        resource_hash = video.raw_video_hash
        current_processed_hash = video.processed_video_hash
    else:
        report = outbound_job.raw_pdf_file
        if report is None:
            raise ValueError("OutboundHubTransferJob.raw_pdf_file must be set.")
        resource_rows = _build_report_rows(
            report, hub_node_key=outbound_job.target_node.node_key
        )
        resource_hash = report.pdf_hash
        if report.state is None:
            raise ValueError("The report processing state is missing.")
        current_processed_hash = report.state.processed_file_sha256
    if (
        outbound_job.processed_media_hash
        and outbound_job.processed_media_hash != current_processed_hash
    ):
        raise ValueError(
            "The transfer generation differs from the current processed artifact; mark the current generation for export."
        )

    source_center = outbound_job.source_center or source_node.owning_center
    if source_center is None:
        raise ValueError("A source center is required for outbound hub transfer.")

    payload: TransferPayload = {
        "transfer_key": outbound_job.transfer_key,
        "source_node_key": source_node.node_key,
        "target_node_key": outbound_job.target_node.node_key,
        "source_center_key": source_center.center_key,
        "resource_kind": cast(Literal["video", "report"], outbound_job.resource_kind),
        "resource_hash": resource_hash,
        "transfer_mode": outbound_job.transfer_mode,
        "processing_policy": "preserve_processing_state",
        "processing_intent": "sender_requests_state_preservation",
        "cleanup_policy": "retain_all",
        "payload_schema_version": "7.0",
        "resource_rows": resource_rows,
        "processing_snapshot": _build_processing_snapshot(),
        "provenance": {
            "entrypoint": "lx_annotate_sender",
            "source_node_key": source_node.node_key,
            "source_center_key": source_center.center_key,
            "target_node_key": outbound_job.target_node.node_key,
            "transfer_mode": outbound_job.transfer_mode,
            "processing_policy": "preserve_processing_state",
            "cleanup_policy": "retain_all",
        },
    }
    if outbound_job.resource_kind == OutboundHubTransferJob.ResourceKind.VIDEO:
        from endoreg_db.services.hub.video_provenance import export_video_provenance
        from endoreg_db.services.media.export_ready import ReadyForExportError
        from endoreg_db.services.video_storage.frame_provenance import (
            FrameProvenanceConflict,
        )

        if outbound_job.video_file is None:
            raise ValueError("Video provenance requires the transfer video")
        try:
            provenance = export_video_provenance(
                outbound_job.video_file, require_hub_approval=True
            )
        except ReadyForExportError as exc:
            raise HubPayloadRejected(
                HubRecoveryBlocker(
                    code="export_proof",
                    detail=str(exc),
                    action=HubRecoveryAction.CHECK_EXPORT_READINESS,
                )
            ) from exc
        except FrameProvenanceConflict as exc:
            raise HubPayloadRejected(
                HubRecoveryBlocker(
                    code="provenance",
                    detail="Frame provenance is inconsistent for this recording.",
                    action=HubRecoveryAction.CHECK_FRAME_MAPPING,
                )
            ) from exc
        _attach_segment_timeline_coordinates(
            cast(dict[str, Any], resource_rows), provenance
        )
        processed_timeline = (
            provenance.processed_timeline
            if isinstance(provenance, VideoProvenanceRecovery)
            else provenance.transformations[-1].output
        )
        cast(VideoFilePayload, resource_rows["video_file"])["frame_count"] = len(
            processed_timeline.presentation_timestamps
        )
        provenance_key = (
            "video_provenance_recovery"
            if isinstance(provenance, VideoProvenanceRecovery)
            else "video_frame_provenance"
        )
        payload["provenance"][provenance_key] = provenance.model_dump(mode="json")

    return payload


def _attach_segment_timeline_coordinates(
    resource_rows: dict[str, Any],
    provenance: VideoProvenanceBundle | VideoProvenanceRecovery,
) -> None:
    """Bind each segment to the exact ticks of the provenance sent with it."""
    from endoreg_db.services.video_files.segment_coordinates import (
        SegmentFrameRange,
        segment_timeline_coordinates,
        wire_timeline_coordinates,
    )

    segments = cast(list[VideoSegmentPayload], resource_rows.get("video_segments", []))
    if not segments:
        return
    coordinates = segment_timeline_coordinates(
        provenance,
        processed_content_hash=cast(VideoFilePayload, resource_rows["video_file"])[
            "processed_video_hash"
        ],
        segments=[
            SegmentFrameRange(
                segment_id=segment["source_segment_id"],
                start_frame_number=segment["start_frame_number"],
                end_frame_number_exclusive=segment["end_frame_number_exclusive"],
            )
            for segment in segments
        ],
    )
    for segment, segment_coordinates in zip(segments, coordinates, strict=True):
        segment["timeline_coordinates"] = cast(
            VideoSegmentTimelineCoordinatesData,
            wire_timeline_coordinates(segment_coordinates).model_dump(mode="json"),
        )


def _validate_transfer_contract(
    payload: TransferPayload,
) -> tuple[str, dict[str, Any]]:
    if payload.get("payload_schema_version") != "7.0":
        raise ValueError("Outbound hub transfer requires payload_schema_version='7.0'.")
    if payload.get("transfer_mode") != (
        TransferJob.TransferMode.METADATA_AND_PROCESSED_MEDIA.value
    ):
        raise ValueError("Outbound hub transfer requires processed-media mode.")

    resource_kind = str(payload.get("resource_kind") or "")
    if resource_kind == TransferJob.ResourceKind.VIDEO.value:
        video_payload = validate_hub_transfer_video_payload(
            cast(Mapping[str, JsonValue], payload),
        )
        return resource_kind, cast(dict[str, Any], video_payload)
    if resource_kind == TransferJob.ResourceKind.REPORT.value:
        report_payload = validate_hub_transfer_report_payload(
            cast(Mapping[str, JsonValue], payload),
        )
        return resource_kind, cast(dict[str, Any], report_payload)
    raise ValueError(f"Unsupported outbound resource_kind: {resource_kind!r}.")


def _validated_resource_rows(
    payload: TransferPayload,
    *,
    resource_kind: str,
) -> dict[str, Any]:
    resource_rows = payload.get("resource_rows", {})
    if not isinstance(resource_rows, dict):
        raise ValueError("resource_rows must be a JSON object.")
    _validate_privacy_preserving_resource_rows(
        resource_rows,
        resource_kind=resource_kind,
    )
    return resource_rows


def _validated_processing_snapshot(payload: TransferPayload) -> dict[str, Any]:
    processing_snapshot = payload.get("processing_snapshot", {})
    if processing_snapshot != {"sender_processing_success": True}:
        raise ValueError(
            "processing_snapshot must declare sender_processing_success=true.",
        )
    return cast(dict[str, Any], processing_snapshot)


def _validated_resource_hash(
    payload: TransferPayload,
    *,
    resource_kind: str,
    resource_rows: dict[str, Any],
) -> str:
    nested_row_name, nested_hash_name = {
        TransferJob.ResourceKind.VIDEO.value: ("video_file", "raw_video_hash"),
        TransferJob.ResourceKind.REPORT.value: ("raw_pdf_file", "pdf_hash"),
    }[resource_kind]
    resource_hash = str(payload.get("resource_hash") or "").strip()
    nested_resource_hash = str(
        cast(dict[str, Any], resource_rows.get(nested_row_name, {})).get(
            nested_hash_name,
            "",
        ),
    ).strip()
    if not resource_hash or nested_resource_hash != resource_hash:
        raise ValueError("resource_hash must match the transferred resource row.")
    return resource_hash


def _resolve_transfer_parties(
    payload: TransferPayload,
) -> tuple[NetworkNode, NetworkNode, Center]:
    source_node = NetworkNode.objects.get(
        node_key=str(payload.get("source_node_key") or "").strip(),
        role=NetworkNode.Role.SITE_NODE,
        is_active=True,
    )
    target_node = NetworkNode.objects.get(
        node_key=str(payload.get("target_node_key") or "").strip(),
        role=NetworkNode.Role.CENTRAL_HUB,
        is_active=True,
    )
    source_center = Center.objects.get(
        center_key=str(payload.get("source_center_key") or "").strip(),
    )
    return source_node, target_node, source_center


def _validate_transfer_identity(
    payload: TransferPayload,
    *,
    source_node: NetworkNode,
    source_center: Center,
    resource_kind: str,
    resource_hash: str,
) -> None:
    owning_center_id = cast(int | None, getattr(source_node, "owning_center_id", None))
    if owning_center_id is None:
        raise ValueError("source_node must have an owning center for sender export.")
    if owning_center_id != source_center.pk:
        raise ValueError(
            "source_center_key must match the source node owning center before transfer.",
        )
    from .hub_export_jobs import build_transfer_key

    resource_rows = payload.get("resource_rows") or {}
    media_row = resource_rows[
        "video_file" if resource_kind == "video" else "raw_pdf_state"
    ]
    processed_hash = str(
        media_row.get(
            "processed_video_hash"
            if resource_kind == "video"
            else "processed_file_sha256"
        )
        or ""
    )
    expected_transfer_key = build_transfer_key(
        source_node_key=source_node.node_key,
        resource_kind=resource_kind,
        resource_hash=resource_hash,
        processed_media_hash=processed_hash
        if str(payload.get("transfer_key") or "").startswith("processed_v2__")
        else "",
        target_node_key=str(payload.get("target_node_key") or ""),
    )
    if str(payload.get("transfer_key") or "") != expected_transfer_key:
        raise ValueError(
            "transfer_key must match the immutable source node, resource kind, "
            "resource hash, and processed-media transfer identity.",
        )


def _validate_segment_source_node(
    resource_rows: dict[str, Any],
    *,
    source_node: NetworkNode,
) -> None:
    for segment in resource_rows.get("video_segments", []):
        if cast(dict[str, Any], segment).get("source_node_key") != source_node.node_key:
            raise ValueError(
                "video segment source_node_key must match transfer source_node_key.",
            )


def validate_transfer_payload(
    payload: TransferPayload,
    *,
    request_user=None,
) -> dict[str, Any]:
    """Validate the schema 7.0 sender boundary before network registration."""
    del request_user
    reject_transferred_identity_hashes(payload)
    resource_kind, canonical_payload = _validate_transfer_contract(payload)
    resource_rows = _validated_resource_rows(
        payload,
        resource_kind=resource_kind,
    )
    processing_snapshot = _validated_processing_snapshot(payload)
    resource_hash = _validated_resource_hash(
        payload,
        resource_kind=resource_kind,
        resource_rows=resource_rows,
    )
    source_node, target_node, source_center = _resolve_transfer_parties(payload)
    _validate_transfer_identity(
        payload,
        source_node=source_node,
        source_center=source_center,
        resource_kind=resource_kind,
        resource_hash=resource_hash,
    )
    _validate_segment_source_node(resource_rows, source_node=source_node)
    return {
        **canonical_payload,
        "source_node": source_node,
        "target_node": target_node,
        "source_center": source_center,
        "resource_rows": resource_rows,
        "processing_snapshot": processing_snapshot,
    }


def _require_exact_keys(
    payload: dict[str, Any],
    *,
    allowed: set[str],
    required: set[str],
    field_name: str,
) -> None:
    keys = set(payload)
    forbidden = sorted(keys - allowed)
    missing = sorted(required - keys)
    if forbidden:
        raise ValueError(
            f"{field_name} contains prohibited fields: {', '.join(forbidden)}",
        )
    if missing:
        raise ValueError(
            f"{field_name} is missing required fields: {', '.join(missing)}",
        )


def _require_sha256(value: Any, *, field_name: str) -> str:
    normalized = str(value or "").strip().lower()
    if len(normalized) != 64 or any(
        character not in "0123456789abcdef" for character in normalized
    ):
        raise ValueError(f"{field_name} must be a SHA-256 hex digest.")
    return normalized


def _validate_sensitive_meta_row(resource_rows: dict[str, Any]) -> None:
    sensitive_meta = resource_rows.get("sensitive_meta")
    if not isinstance(sensitive_meta, dict):
        raise ValueError("resource_rows.sensitive_meta must be a JSON object.")
    HubTransferSensitiveMetaPayload.model_validate(sensitive_meta)


def _validate_video_resource_rows(resource_rows: dict[str, Any]) -> None:
    _require_exact_keys(
        resource_rows,
        allowed={
            "video_file",
            "video_state",
            "sensitive_meta",
            "processing_history",
            "video_segments",
            "frame_annotations",
            "reports",
        },
        required={
            "video_file",
            "video_state",
            "sensitive_meta",
            "processing_history",
        },
        field_name="resource_rows",
    )
    video_file = cast(dict[str, Any], resource_rows.get("video_file"))
    video_state = cast(dict[str, Any], resource_rows.get("video_state"))
    if not isinstance(video_file, dict) or not isinstance(video_state, dict):
        raise ValueError("video_file and video_state rows are required.")
    _require_exact_keys(
        video_file,
        allowed={
            "raw_video_hash",
            "processed_video_hash",
            "suffix",
            "fps",
            "duration",
            "frame_count",
            "width",
            "height",
        },
        required={"raw_video_hash", "processed_video_hash"},
        field_name="resource_rows.video_file",
    )
    _require_sha256(
        video_state.get("processed_file_sha256"),
        field_name="resource_rows.video_state.processed_file_sha256",
    )
    _require_exact_keys(
        video_state,
        allowed={
            "sensitive_meta_processed",
            "frames_extracted",
            "processing_started",
            "frame_annotations_generated",
            "anonymized",
            "anonymization_validated",
            "outside_segments_removed",
            "segment_annotations_created",
            "segment_annotations_validated",
            "processed_file_sha256",
        },
        required={"anonymization_validated", "processed_file_sha256"},
        field_name="resource_rows.video_state",
    )
    if video_state.get("anonymization_validated") is not True:
        raise ValueError("video_state must be explicitly anonymization validated.")


def _validate_report_resource_rows(resource_rows: dict[str, Any]) -> None:
    _require_exact_keys(
        resource_rows,
        allowed={
            "raw_pdf_file",
            "raw_pdf_state",
            "sensitive_meta",
            "processing_history",
            "reports",
        },
        required={
            "raw_pdf_file",
            "raw_pdf_state",
            "sensitive_meta",
            "processing_history",
        },
        field_name="resource_rows",
    )
    raw_pdf_file = cast(dict[str, Any], resource_rows.get("raw_pdf_file"))
    raw_pdf_state = cast(dict[str, Any], resource_rows.get("raw_pdf_state"))
    if not isinstance(raw_pdf_file, dict) or not isinstance(raw_pdf_state, dict):
        raise ValueError("raw_pdf_file and raw_pdf_state rows are required.")
    _require_exact_keys(
        raw_pdf_file,
        allowed={"pdf_hash", "anonymized_text"},
        required={"pdf_hash", "anonymized_text"},
        field_name="resource_rows.raw_pdf_file",
    )
    if not str(raw_pdf_file.get("anonymized_text") or "").strip():
        raise ValueError("raw_pdf_file.anonymized_text must not be blank.")
    _require_sha256(
        raw_pdf_state.get("processed_file_sha256"),
        field_name="resource_rows.raw_pdf_state.processed_file_sha256",
    )
    _require_exact_keys(
        raw_pdf_state,
        allowed={
            "sensitive_meta_processed",
            "processing_started",
            "text_meta_extracted",
            "anonymized",
            "anonymization_validated",
            "processed_file_sha256",
        },
        required={"anonymization_validated", "processed_file_sha256"},
        field_name="resource_rows.raw_pdf_state",
    )
    if raw_pdf_state.get("anonymization_validated") is not True:
        raise ValueError("raw_pdf_state must be explicitly anonymization validated.")


def _validate_processing_history(resource_rows: dict[str, Any]) -> None:
    processing_history = resource_rows.get("processing_history")
    if not isinstance(processing_history, dict):
        raise ValueError("resource_rows.processing_history must be a JSON object.")
    _require_exact_keys(
        cast(dict[str, Any], processing_history),
        allowed={"file_hash", "success"},
        required={"file_hash", "success"},
        field_name="resource_rows.processing_history",
    )


def _validate_frame_annotations(resource_rows: dict[str, Any]) -> None:
    for annotation in resource_rows.get("frame_annotations", []):
        if not isinstance(annotation, dict):
            raise ValueError("frame_annotations entries must be JSON objects.")
        annotation_payload = cast(dict[str, Any], annotation)
        _require_exact_keys(
            annotation_payload,
            allowed={
                "annotation_id",
                "raw_video_hash",
                "frame_number",
                "frame_relative_path",
                "frame_timestamp",
                "label_name",
                "value",
                "float_value",
                "information_source_name",
            },
            required={
                "annotation_id",
                "raw_video_hash",
                "frame_number",
                "frame_relative_path",
                "label_name",
                "value",
                "information_source_name",
            },
            field_name="resource_rows.frame_annotations",
        )
        if annotation_payload.get("value") is not True:
            raise ValueError("Only positive frame annotations may be transferred.")


def _validate_segment_frame_bounds(
    segment_payload: dict[str, Any],
    *,
    frame_count: Any,
) -> None:
    start_frame = segment_payload.get("start_frame_number")
    end_frame = segment_payload.get("end_frame_number_exclusive")
    invalid_boundary = (
        isinstance(start_frame, bool)
        or not isinstance(start_frame, int)
        or isinstance(end_frame, bool)
        or not isinstance(end_frame, int)
    )
    if invalid_boundary:
        raise ValueError("video segment frame boundaries are invalid.")
    valid_start_frame = cast(int, start_frame)
    valid_end_frame = cast(int, end_frame)
    if (
        valid_start_frame < 0
        or valid_end_frame <= valid_start_frame
        or not isinstance(frame_count, int)
        or valid_end_frame > frame_count
    ):
        raise ValueError("video segment frame boundaries are invalid.")


def _validate_segment_provenance(segment_payload: dict[str, Any]) -> None:
    provenance = segment_payload.get("anonymous_provenance")
    if not isinstance(provenance, dict):
        raise ValueError("video segment anonymous_provenance must be an object.")
    _require_exact_keys(
        provenance,
        allowed={"information_source_name"},
        required={"information_source_name"},
        field_name="resource_rows.video_segments.anonymous_provenance",
    )


def _validate_segment_model_metadata(segment_payload: dict[str, Any]) -> None:
    has_model_name = "model_name" in segment_payload
    has_model_version = "model_version" in segment_payload
    if has_model_name != has_model_version:
        raise ValueError("video segment model metadata must be supplied together.")
    if has_model_name and (
        segment_payload.get("source_kind") != "prediction"
        or segment_payload.get("export_segment") is not True
    ):
        raise ValueError(
            "video segment model metadata is permitted only for exported predictions.",
        )


def _validate_segment_enums(segment_payload: dict[str, Any]) -> None:
    if segment_payload.get("source_kind") not in {
        "manual_annotation",
        "prediction",
    }:
        raise ValueError("video segment source_kind is invalid.")
    if segment_payload.get("validation_state") not in {
        "unvalidated",
        "validated",
    }:
        raise ValueError("video segment validation_state is invalid.")
    if not isinstance(segment_payload.get("export_segment"), bool):
        raise ValueError("video segment export_segment must be boolean.")


def _validate_video_segment(
    segment: Any,
    *,
    raw_video_hash: str,
    frame_count: Any,
) -> None:
    if not isinstance(segment, dict):
        raise ValueError("video_segments entries must be JSON objects.")
    segment_payload = cast(dict[str, Any], segment)
    _require_exact_keys(
        segment_payload,
        allowed={
            "source_node_key",
            "source_segment_id",
            "raw_video_hash",
            "start_frame_number",
            "end_frame_number_exclusive",
            "label_name",
            "source_kind",
            "validation_state",
            "export_segment",
            "anonymous_provenance",
            "timeline_coordinates",
            "model_name",
            "model_version",
        },
        required={
            "source_node_key",
            "source_segment_id",
            "raw_video_hash",
            "start_frame_number",
            "end_frame_number_exclusive",
            "label_name",
            "source_kind",
            "validation_state",
            "export_segment",
            "anonymous_provenance",
            "timeline_coordinates",
        },
        field_name="resource_rows.video_segments",
    )
    if segment_payload.get("raw_video_hash") != raw_video_hash:
        raise ValueError("video segment raw_video_hash must match video_file.")
    _validate_segment_frame_bounds(segment_payload, frame_count=frame_count)
    _validate_segment_provenance(segment_payload)
    _validate_segment_model_metadata(segment_payload)
    _validate_segment_enums(segment_payload)


def _validate_video_segments(resource_rows: dict[str, Any]) -> None:
    raw_video_hash = str(
        cast(dict[str, Any], resource_rows.get("video_file", {})).get(
            "raw_video_hash", ""
        ),
    ).strip()
    frame_count = cast(dict[str, Any], resource_rows.get("video_file", {})).get(
        "frame_count",
    )
    for segment in resource_rows.get("video_segments", []):
        _validate_video_segment(
            segment,
            raw_video_hash=raw_video_hash,
            frame_count=frame_count,
        )


def _validate_structured_reports(resource_rows: dict[str, Any]) -> None:
    for report in resource_rows.get("reports", []):
        if not isinstance(report, dict):
            raise ValueError("reports entries must be JSON objects.")
        report_payload = cast(dict[str, Any], report)
        _require_exact_keys(
            report_payload,
            allowed={
                "template_name",
                "template_version",
                "template_hash",
                "status",
                "version",
                "is_active",
            },
            required={"template_name", "status", "version", "is_active"},
            field_name="resource_rows.reports",
        )
        if (
            report_payload.get("status") != "final"
            or report_payload.get("is_active") is not True
        ):
            raise ValueError("Only active final structured report rows may transfer.")


def _validate_privacy_preserving_resource_rows(
    resource_rows: dict[str, Any],
    *,
    resource_kind: str,
) -> None:
    _validate_sensitive_meta_row(resource_rows)
    if resource_kind == TransferJob.ResourceKind.VIDEO.value:
        _validate_video_resource_rows(resource_rows)
    elif resource_kind == TransferJob.ResourceKind.REPORT.value:
        _validate_report_resource_rows(resource_rows)
    else:
        raise ValueError(f"Unsupported outbound resource_kind: {resource_kind!r}.")
    _validate_processing_history(resource_rows)
    _validate_frame_annotations(resource_rows)
    _validate_video_segments(resource_rows)
    _validate_structured_reports(resource_rows)
