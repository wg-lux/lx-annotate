"""Saved cohorts and bidirectional dataset links with explicit, scoped previews."""

from __future__ import annotations

import json
import logging

from django.contrib.auth.models import User
from django.db import transaction
from django.db.models import Exists, F, OuterRef, Q, QuerySet
from django.db.models.deletion import ProtectedError
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from endoreg_db.models import (
    AIDataSet,
    Center,
    PatientExamination,
    RawPdfFile,
    VideoFile,
)
from endoreg_db.models.other.study import Study
from endoreg_db.models.other.study_cohort import StudyCohort
from endoreg_db.models.other.study_collection_entry import StudyCollectionEntry
from endoreg_db.services.centers.access import resolve_allowed_center_ids
from endoreg_db.services.studies.cohort import (
    build_study_cohort_payload,
    parse_study_cohort_filters,
    query_study_cohort_examinations,
)
from endoreg_db.services.studies.vocabulary import (
    cohort_metadata,
    effective_cohort_filters,
    metadata_with_source,
)
from endoreg_db.views.media.table_mappings import TableImportPermission
from lx_dtypes.models.contracts.cohort_definition import CohortPreviewDefinition
from lx_dtypes.models.contracts.study_metadata import StudyMetadata
from lx_dtypes.models.contracts.study_text_extraction import (
    StudyFindingApprovalRequest,
)
from lx_dtypes.terminology.terminology_service import TerminologyError
from pydantic import ValidationError
from rest_framework.decorators import api_view, permission_classes
from rest_framework.exceptions import NotAuthenticated
from rest_framework.exceptions import ValidationError as DrfValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response

from lx_annotate.schemas.study_cohorts import (
    CohortDatasetLink,
    CohortDefinition,
    StudyCohortDelete,
)
from lx_annotate.services.dataset_lifecycle import (
    dataset_video_ids,
    require_dataset_access,
)
from lx_annotate.services.study_definitions import (
    download_study_definition,
    persist_study_definition,
)
from lx_annotate.services.study_eligibility import (
    apply_study_eligibility,
    evaluate_study_records,
    validate_study_terminology,
)
from lx_annotate.services.study_text_extraction import (
    approve_cohort_text_suggestion,
    cohort_text_suggestions,
    run_cohort_text_extraction,
)
from lx_annotate.views.study_export import StudyExportPatientReadPermission

logger = logging.getLogger(__name__)


def cohort_response(cohort: StudyCohort) -> dict[str, object]:
    metadata, managed = metadata_with_source(cohort)
    return {
        "id": cohort.pk,
        "study_id": cohort.study_id,
        "name": cohort.name,
        "hypothesis": cohort.hypothesis,
        "filters": effective_cohort_filters(cohort).model_dump(mode="json"),
        "study_metadata": metadata.model_dump(mode="json"),
        "vocabulary_managed": managed,
        "imported_examination_count": cohort.imported_examinations.count(),
        "dataset_ids": list(
            cohort.datasets.order_by("pk").values_list("pk", flat=True)
        ),
        "updated_at": cohort.updated_at.isoformat(),
    }


class _CohortUserError(ValueError):
    """Only fixed guidance that can safely be displayed to the caller."""


def validated_datasets(ids: list[int], user: object) -> list[AIDataSet]:
    datasets = list(AIDataSet.objects.filter(pk__in=ids).order_by("pk"))
    if len(datasets) != len(ids):
        raise _CohortUserError(
            "One or more datasets no longer exist. Reload the dataset list."
        )
    for dataset in datasets:
        require_dataset_access(user, dataset)
    return datasets


def study_examination_scope(
    allowed: frozenset[int] | None,
) -> QuerySet[PatientExamination]:
    """Whole examinations whose patient, videos and reports are in the current scope."""
    cases = PatientExamination.objects.all()
    if allowed is not None:
        # Downstream preview, extraction and capture read whole examinations.
        # Both supported report links must respect the actor's current scope.
        foreign_reports = RawPdfFile.objects.exclude(center_id__in=allowed).filter(
            Q(examination_id=OuterRef("pk"))
            | Q(anonym_examination_report__patient_examination_id=OuterRef("pk"))
        )
        foreign_videos = VideoFile.objects.exclude(center_id__in=allowed).filter(
            examination_id=OuterRef("pk")
        )
        cases = cases.filter(
            ~Exists(foreign_reports),
            ~Exists(foreign_videos),
            patient__center_id__in=allowed,
        )
    return cases


def dataset_examination_scope(
    datasets: list[AIDataSet], imported_ids: list[int], user: object
) -> tuple[QuerySet[PatientExamination], dict[str, int]]:
    """Resolve dataset membership once for previews and complete analysis."""
    cases = study_examination_scope(resolve_allowed_center_ids(user))
    counts = {
        "dataset_video_count": 0,
        "missing_examination_video_count": 0,
        "conflicting_patient_video_count": 0,
    }
    if datasets:
        video_ids: set[int] = set()
        for dataset in datasets:
            imported_ids.extend(dataset.examinations.values_list("pk", flat=True))
            video_ids.update(dataset_video_ids(dataset))
        videos = VideoFile.objects.filter(pk__in=video_ids)
        counts["dataset_video_count"] = videos.count()
        counts["missing_examination_video_count"] = videos.filter(
            examination__isnull=True
        ).count()
        conflicting = videos.filter(
            patient__isnull=False, examination__isnull=False
        ).exclude(patient_id=F("examination__patient_id"))
        counts["conflicting_patient_video_count"] = conflicting.count()
        videos = videos.exclude(pk__in=conflicting.values("pk"))
        cases = cases.filter(
            Q(pk__in=videos.values("examination_id")) | Q(pk__in=imported_ids)
        )
    elif imported_ids:
        cases = cases.filter(pk__in=imported_ids)
    return cases, counts


def _cohort_input_error(error: ValueError) -> Response:
    # Schema and terminology exceptions can contain submitted values and paths.
    detail = (
        str(error)
        if isinstance(error, _CohortUserError)
        else "Invalid study cohort input."
    )
    return Response({"detail": detail}, status=400)


def save_definition(request: Request, cohort: StudyCohort | None = None) -> Response:
    actor_id = request.user.pk
    if actor_id is None:
        raise NotAuthenticated()
    try:
        definition = CohortDefinition.model_validate(request.data)
        validate_study_terminology(definition.study_metadata)
        with transaction.atomic():
            list(
                AIDataSet.objects.select_for_update()
                .filter(pk__in=definition.dataset_ids)
                .order_by("pk")
            )
            datasets = validated_datasets(definition.dataset_ids, request.user)
            study_id = definition.study_id
            if cohort is not None and "study_id" not in definition.model_fields_set:
                study_id = cohort.study_id
            study = (
                get_object_or_404(
                    Study.objects.select_for_update(),
                    pk=study_id,
                    created_by_id=actor_id,
                )
                if study_id is not None
                else None
            )
            metadata = definition.study_metadata
            filters = definition.filters
            managed = False
            if cohort is not None:
                cohort = StudyCohort.objects.select_for_update().get(pk=cohort.pk)
                effective, managed = metadata_with_source(cohort)
                if managed:
                    if (
                        study_id != cohort.study_id
                        or metadata.vocabulary != effective.vocabulary
                    ):
                        raise _CohortUserError(
                            "Edit the published vocabulary on its source machine."
                        )
                    # Preserve the local definition for ledger replay and YAML export.
                    original = StudyMetadata.model_validate(cohort.study_metadata)
                    metadata = metadata.model_copy(
                        update={
                            key: getattr(original, key)
                            for key in StudyMetadata.model_fields
                            if getattr(metadata, key) == getattr(effective, key)
                        }
                    )
                    visible = effective_cohort_filters(cohort)
                    original_filters = type(filters).model_validate(cohort.filters)
                    filters = filters.model_copy(
                        update={
                            key: getattr(original_filters, key)
                            for key in type(filters).model_fields
                            if getattr(filters, key) == getattr(visible, key)
                        }
                    )
            if study is None and not managed:
                study = Study.objects.create(
                    created_by_id=actor_id,
                    name=definition.name,
                    hypothesis=definition.hypothesis,
                )
            if cohort is None:
                cohort = StudyCohort(created_by_id=actor_id)
            cohort.name = definition.name
            cohort.study = study
            cohort.hypothesis = definition.hypothesis
            cohort.filters = filters.model_dump(mode="json")
            cohort.study_metadata = metadata.model_dump(mode="json")
            cohort.save()
            cohort.datasets.set(datasets)
            persist_study_definition(cohort)
    except ValueError as error:
        return _cohort_input_error(error)
    return Response(
        cohort_response(cohort), status=200 if request.method == "PUT" else 201
    )


@api_view(["GET"])
@permission_classes([IsAuthenticated, TableImportPermission])
def study_cohort_centers(request: Request) -> Response:
    centers = Center.objects.all()
    allowed = resolve_allowed_center_ids(request.user)
    if allowed is not None:
        centers = centers.filter(pk__in=allowed)
    return Response(
        [
            {"key": key, "label": label or name}
            for key, label, name in centers.order_by(
                "display_name", "name", "pk"
            ).values_list("center_key", "display_name", "name")
        ],
        headers={"Cache-Control": "private, no-store"},
    )


@api_view(["GET", "POST"])
@permission_classes([IsAuthenticated, TableImportPermission])
def study_cohorts(request: Request) -> Response:
    if request.method == "POST":
        return save_definition(request)
    cohorts = StudyCohort.objects.filter(
        created_by_id=request.user.pk
    ).prefetch_related("datasets")
    return Response([cohort_response(cohort) for cohort in cohorts])


def delete_cohort(request: Request, cohort: StudyCohort) -> Response:
    """Delete a cohort; captured ledger entries require an explicit confirmation."""
    command: StudyCohortDelete | None = None
    if request.data:
        try:
            command = StudyCohortDelete.model_validate(request.data)
        except ValidationError as error:
            return _cohort_input_error(error)
    with transaction.atomic():
        cohort = StudyCohort.objects.select_for_update().get(
            pk=cohort.pk, created_by_id=request.user.pk
        )
        entries = StudyCollectionEntry.objects.select_for_update().filter(cohort=cohort)
        entry_count = entries.count()
        if entry_count and (
            command is None or command.collection_entry_count != entry_count
        ):
            return Response(
                {
                    "detail": (
                        "This study has captured collection ledger entries. "
                        "Confirm deleting them to delete the study."
                    ),
                    "code": "study_collection_ledger",
                    "collection_entry_count": entry_count,
                },
                status=409,
            )
        entries.delete()
        cohort_id = cohort.pk
        cohort.delete()
        event = {
            "event": "study_cohort_deleted",
            "actor_id": request.user.pk,
            "cohort_id": cohort_id,
            "deleted_collection_entries": entry_count,
        }
        transaction.on_commit(lambda: logger.info(json.dumps(event)))
    return Response(status=204)


@api_view(["GET", "PUT", "DELETE"])
@permission_classes([IsAuthenticated, TableImportPermission])
def study_cohort_detail(request: Request, cohort_id: int) -> Response:
    cohort = get_object_or_404(StudyCohort, pk=cohort_id, created_by_id=request.user.pk)
    if request.method == "GET":
        validated_datasets(
            list(cohort.datasets.values_list("pk", flat=True)), request.user
        )
        return Response(cohort_response(cohort))
    if request.method == "DELETE":
        try:
            return delete_cohort(request, cohort)
        except ProtectedError:
            return Response(
                {"detail": "Protected records still reference this cohort."}, status=409
            )
    return save_definition(request, cohort)


@api_view(["GET"])
@permission_classes([IsAuthenticated, TableImportPermission])
def study_cohort_definition(request: Request, cohort_id: int) -> HttpResponse:
    with transaction.atomic():
        cohort = get_object_or_404(
            StudyCohort.objects.select_for_update(),
            pk=cohort_id,
            created_by_id=request.user.pk,
        )
        validated_datasets(
            list(cohort.datasets.values_list("pk", flat=True)), request.user
        )
        content = download_study_definition(cohort)
    response = HttpResponse(content, content_type="application/yaml")
    response["Content-Disposition"] = f'attachment; filename="study-{cohort.pk}.yml"'
    response["Cache-Control"] = "private, no-store"
    return response


@api_view(["GET", "POST"])
@permission_classes([IsAuthenticated, TableImportPermission])
def dataset_study_cohorts(request: Request, dataset_id: int) -> Response:
    dataset = get_object_or_404(AIDataSet, pk=dataset_id)
    require_dataset_access(request.user, dataset)
    if request.method == "POST":
        try:
            link = CohortDatasetLink.model_validate(request.data)
        except ValidationError as error:
            return _cohort_input_error(error)
        with transaction.atomic():
            dataset = AIDataSet.objects.select_for_update().get(pk=dataset_id)
            require_dataset_access(request.user, dataset)
            cohort = get_object_or_404(
                StudyCohort.objects.select_for_update(),
                pk=link.cohort_id,
                created_by_id=request.user.pk,
            )
            if link.linked:
                cohort.datasets.add(dataset)
            else:
                cohort.datasets.remove(dataset)
            cohort.save()
            persist_study_definition(cohort)
        return Response(cohort_response(cohort))
    cohorts = StudyCohort.objects.filter(
        created_by_id=request.user.pk, datasets=dataset
    )
    return Response([cohort_response(cohort) for cohort in cohorts])


def study_cohort_record_scope(
    cohort: StudyCohort, user: object
) -> tuple[QuerySet[PatientExamination], dict[str, int]]:
    """Resolve complete authorized saved membership for statistics and capture."""
    metadata = cohort_metadata(cohort)
    datasets = validated_datasets(
        list(cohort.datasets.values_list("pk", flat=True)), user
    )
    imported_ids = list(cohort.imported_examinations.values_list("pk", flat=True))
    if not datasets and not imported_ids:
        raise ValueError(
            "Study statistics require an explicitly linked dataset or imported examinations."
        )
    cases, membership_counts = dataset_examination_scope(datasets, imported_ids, user)
    if membership_counts["conflicting_patient_video_count"]:
        raise ValueError("Dataset contains conflicting patient/examination links.")
    cases = query_study_cohort_examinations(
        parse_study_cohort_filters(
            effective_cohort_filters(cohort).model_dump(),
            preferred_report_profession=metadata.preferred_report_profession,
        ),
        case_scope=apply_study_eligibility(cases, metadata),
        cohort_id=cohort.pk,
        include_without_media=bool(imported_ids),
    )
    return cases, membership_counts


def require_study_capture_coverage(study: Study, user: object) -> None:
    """Refuse silently incomplete study exports when saved members lack evidence."""

    for cohort in StudyCohort.objects.filter(study=study, created_by=user):
        if not cohort.datasets.exists() and not cohort.imported_examinations.exists():
            continue
        cases, _ = study_cohort_record_scope(cohort, user)
        captured_ids = StudyCollectionEntry.objects.filter(cohort=cohort).values(
            "patient_examination_id"
        )
        if cases.exclude(pk__in=captured_ids).exists():
            raise ValueError(
                "Capture current cohort ledger before export; some examinations lack stored collections."
            )


@api_view(["POST"])
@permission_classes([IsAuthenticated, StudyExportPatientReadPermission])
def study_cohort_statistics(request: Request, cohort_id: int) -> Response:
    """Evaluate saved rules on the full authorized dataset, never browser records."""
    cohort = get_object_or_404(StudyCohort, pk=cohort_id, created_by_id=request.user.pk)
    if request.data:
        return Response(
            {"detail": "Save the study definition before evaluation."}, status=400
        )
    try:
        metadata = cohort_metadata(cohort)
        cases, membership_counts = study_cohort_record_scope(cohort, request.user)
        datasets = list(cohort.datasets.all())
        plot_video_ids = (
            {
                video_id
                for dataset in datasets
                for video_id in dataset_video_ids(dataset)
            }
            if datasets
            else None
        )
        result = evaluate_study_records(cases, metadata, video_ids=plot_video_ids)
    except (ValidationError, ValueError, TerminologyError) as error:
        # Validation details can contain clinical input or deployment paths.
        return Response(
            {
                "detail": "Study statistics validation failed.",
                "reason": type(error).__name__,
            },
            status=400,
        )
    return Response(
        {**result, **membership_counts}, headers={"Cache-Control": "private, no-store"}
    )


@api_view(["POST"])
@permission_classes([IsAuthenticated, StudyExportPatientReadPermission])
def study_cohort_preview(request: Request) -> Response:
    try:
        definition = CohortPreviewDefinition.model_validate(request.data)
        imported_ids: list[int] = []
        if definition.cohort_id is not None:
            cohort = get_object_or_404(
                StudyCohort, pk=definition.cohort_id, created_by_id=request.user.pk
            )
            definition = CohortPreviewDefinition.model_validate(
                {
                    "cohort_id": cohort.pk,
                    "name": cohort.name,
                    "hypothesis": cohort.hypothesis,
                    "filters": effective_cohort_filters(cohort).model_dump(mode="json"),
                    "study_metadata": cohort_metadata(cohort).model_dump(mode="json"),
                    "dataset_ids": list(cohort.datasets.values_list("pk", flat=True)),
                }
            )
            imported_ids = list(
                cohort.imported_examinations.values_list("pk", flat=True)
            )
        validate_study_terminology(definition.study_metadata)
        datasets = validated_datasets(definition.dataset_ids, request.user)
    except ValueError as error:
        return _cohort_input_error(error)
    cases, membership_counts = dataset_examination_scope(
        datasets, imported_ids, request.user
    )
    candidate_count = cases.count()
    pseudonymous = cases.filter(patient__is_real_person=False).exclude(
        Q(patient__patient_hash__isnull=True) | Q(patient__patient_hash="")
    )
    payload = build_study_cohort_payload(
        parse_study_cohort_filters(
            definition.filters.model_dump(),
            preferred_report_profession=definition.study_metadata.preferred_report_profession,
        ),
        request=request,
        case_scope=apply_study_eligibility(pseudonymous, definition.study_metadata),
        cohort_id=definition.cohort_id,
        include_without_media=bool(imported_ids),
    )
    return Response(
        {
            **payload,
            "eligibility": {
                "dataset_count": len(datasets),
                **membership_counts,
                "candidate_examination_count": candidate_count,
                "pseudonymous_examination_count": pseudonymous.count(),
                "displayed_patient_count": len(payload["cases"]),
            },
        }
    )


def study_cohort_candidate_scope(
    cohort: StudyCohort, user: object
) -> QuerySet[PatientExamination]:
    """Pseudonymous saved membership before finding criteria, as in the preview."""
    datasets = validated_datasets(
        list(cohort.datasets.values_list("pk", flat=True)), user
    )
    imported_ids = list(cohort.imported_examinations.values_list("pk", flat=True))
    if not datasets and not imported_ids:
        raise ValueError(
            "Text extraction requires an explicitly linked dataset or imported examinations."
        )
    cases, membership_counts = dataset_examination_scope(datasets, imported_ids, user)
    if membership_counts["conflicting_patient_video_count"]:
        raise ValueError("Dataset contains conflicting patient/examination links.")
    return cases.filter(patient__is_real_person=False).exclude(
        Q(patient__patient_hash__isnull=True) | Q(patient__patient_hash="")
    )


def _text_extraction_actor(request: Request) -> User:
    actor = request.user
    if not isinstance(actor, User) or actor.pk is None:
        raise NotAuthenticated()
    return actor


def _text_extraction_error(error: Exception) -> Response:
    if isinstance(error, (ValueError, DrfValidationError)) and not isinstance(
        error, ValidationError
    ):
        detail = error.detail if isinstance(error, DrfValidationError) else str(error)
        return Response({"detail": detail}, status=400)
    # Schema and terminology details can contain clinical input or deployment paths.
    return Response(
        {
            "detail": "Study text extraction validation failed.",
            "reason": type(error).__name__,
        },
        status=400,
    )


@api_view(["POST"])
@permission_classes([IsAuthenticated, TableImportPermission])
def study_cohort_text_extraction(request: Request, cohort_id: int) -> Response:
    """Match the saved cohort's text rules against its candidate reports."""
    actor = _text_extraction_actor(request)
    cohort = get_object_or_404(StudyCohort, pk=cohort_id, created_by_id=request.user.pk)
    if request.data:
        return Response(
            {"detail": "Save the study definition before text extraction."}, status=400
        )
    try:
        summary = run_cohort_text_extraction(
            cohort, study_cohort_candidate_scope(cohort, actor), actor
        )
    except (ValidationError, ValueError, TerminologyError) as error:
        return _text_extraction_error(error)
    event = {
        "event": "study_text_extraction_completed",
        "actor_id": request.user.pk,
        "cohort_id": cohort.pk,
        "extracted_report_count": summary.extracted_report_count,
        "unchanged_report_count": summary.unchanged_report_count,
        "over_limit_report_count": summary.over_limit_report_count,
    }
    logger.info(json.dumps(event))
    return Response(
        {
            "definition_sha256": summary.definition_sha256,
            "candidate_report_count": summary.candidate_report_count,
            "extracted_report_count": summary.extracted_report_count,
            "unchanged_report_count": summary.unchanged_report_count,
            "over_limit_report_count": summary.over_limit_report_count,
        },
        headers={"Cache-Control": "private, no-store"},
    )


@api_view(["GET"])
@permission_classes([IsAuthenticated, TableImportPermission])
def study_cohort_text_suggestions(request: Request, cohort_id: int) -> Response:
    cohort = get_object_or_404(StudyCohort, pk=cohort_id, created_by_id=request.user.pk)
    try:
        suggestions = cohort_text_suggestions(
            cohort, study_cohort_candidate_scope(cohort, request.user)
        )
    except (ValidationError, ValueError, TerminologyError) as error:
        return _text_extraction_error(error)
    return Response(
        [suggestion.model_dump(mode="json") for suggestion in suggestions],
        headers={"Cache-Control": "private, no-store"},
    )


@api_view(["POST"])
@permission_classes([IsAuthenticated, TableImportPermission])
def study_cohort_text_approval(request: Request, cohort_id: int) -> Response:
    """Create one finding from a recomputed suggestion with server provenance."""
    actor = _text_extraction_actor(request)
    cohort = get_object_or_404(StudyCohort, pk=cohort_id, created_by_id=request.user.pk)
    try:
        command = StudyFindingApprovalRequest.model_validate(request.data)
        finding = approve_cohort_text_suggestion(
            cohort,
            study_cohort_candidate_scope(cohort, request.user),
            command,
            actor,
        )
    except (ValidationError, ValueError, TerminologyError, DrfValidationError) as error:
        return _text_extraction_error(error)
    event = {
        "event": "study_text_finding_approved",
        "actor_id": request.user.pk,
        "cohort_id": cohort.pk,
        "report_id": command.report,
        "patient_finding_id": finding.pk,
    }
    logger.info(json.dumps(event))
    return Response(
        {
            "patient_finding_id": finding.pk,
            "instance": str(finding.instance_id),
            "source": finding.source,
        },
        status=201,
    )
