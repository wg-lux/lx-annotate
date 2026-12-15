"""Owned cohort selection around the reusable EndoReg table importer."""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Literal, cast
from uuid import UUID, uuid5

from django.contrib.auth.models import User
from django.core.exceptions import ValidationError as ModelError
from django.core.files.uploadedfile import UploadedFile
from django.db import transaction
from django.shortcuts import get_object_or_404
from endoreg_db.models.administration.center.center import Center
from endoreg_db.models.aidataset.aidataset import AIDataSet
from endoreg_db.models.other.study_cohort import StudyCohort
from endoreg_db.services.centers.access import resolve_allowed_center_ids
from endoreg_db.services.reference_data.clinical_projection import (
    ClinicalPackageRequiredError,
)
from endoreg_db.services.studies.cohort import (
    parse_study_cohort_filters,
    query_study_cohort_examinations,
)
from endoreg_db.services.studies.exchange import capture_study_examinations
from endoreg_db.services.studies.table_import import import_table
from endoreg_db.services.studies.table_mappings import (
    mapping_path,
    select_cohort_table_package,
    table_packages_from_metadata,
)
from endoreg_db.services.studies.table_parser import MAX_TABLE_BYTES, load_table_mapping
from endoreg_db.utils.file_operations import (
    atomic_create_file,
    protected_temporary_directory,
)
from endoreg_db.utils.hashs import get_file_hash
from endoreg_db.utils.structured_logging import emit_structured_event
from endoreg_db.views.media.table_mappings import TableImportPermission
from endoreg_db.services.studies.vocabulary import (
    cohort_metadata,
    effective_cohort_filters,
)
from lx_dtypes.models.contracts.table_import import TableExtractionError
from lx_dtypes.terminology.terminology_service import TerminologyError
from pydantic import BaseModel, ConfigDict, Field
from rest_framework.decorators import api_view, permission_classes
from rest_framework.exceptions import ValidationError as ApiError
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response

from lx_annotate.services.dataset_lifecycle import attach_import_dataset
from lx_annotate.services.study_definitions import persist_study_definition
from lx_annotate.services.study_eligibility import apply_study_eligibility
from lx_annotate.views.study_cohorts import study_examination_scope

logger = logging.getLogger(__name__)


class _UploadOptions(BaseModel):
    model_config = ConfigDict(extra="forbid")
    module: str | None = None
    version: str | None = None
    mapping_id: UUID
    center_id: int = Field(gt=0)
    dataset_name: str | None = Field(default=None, min_length=1, max_length=255)
    mode: Literal["validate", "import"] = "validate"


@api_view(["POST"])
@permission_classes([IsAuthenticated, TableImportPermission])
def study_table_import(request: Request, cohort_id: int) -> Response:
    cohort = get_object_or_404(StudyCohort, pk=cohort_id, created_by_id=request.user.pk)
    warnings: list[str] = []
    try:
        options = _UploadOptions.model_validate(
            {key: request.data[key] for key in request.data if key != "file"}
        )
        upload = request.FILES.get("file")
        if not isinstance(upload, UploadedFile) or not upload.name:
            raise ValueError("A table upload is required")
        suffix = Path(upload.name).suffix.lower()
        if (
            suffix not in {".csv", ".xls", ".xlsx"}
            or upload.size is None
            or upload.size > MAX_TABLE_BYTES
        ):
            raise ValueError("Unsupported or oversized table")
        source_content = upload.read(MAX_TABLE_BYTES + 1)
        if len(source_content) > MAX_TABLE_BYTES:
            raise ValueError("Table exceeds size limit")
        mapping_file = mapping_path(cast(int, request.user.pk), options.mapping_id)
        if not mapping_file.is_file():
            return Response({"detail": "Mapping not found."}, status=404)
        mapping = load_table_mapping(mapping_file)
        center = get_object_or_404(Center, pk=options.center_id)
        with protected_temporary_directory(prefix="study_table_") as staging:
            source_file = staging / f"source{suffix}"
            atomic_create_file(
                destination=source_file,
                content=[source_content],
                file_mode=0o600,
                dir_mode=0o700,
            )
            dataset_id: int | None = None
            captured = []
            with transaction.atomic():
                Center.objects.select_for_update().get(pk=center.pk)
                source_hash = get_file_hash(source_file)
                identity = uuid5(
                    options.mapping_id, f"{request.user.pk}:{center.pk}:{source_hash}"
                )
                list(
                    AIDataSet.objects.select_for_update().filter(
                        import_identity=identity
                    )
                )
                cohort = get_object_or_404(
                    StudyCohort.objects.select_for_update(),
                    pk=cohort_id,
                    created_by=request.user,
                )
                metadata = cohort_metadata(cohort)
                packages = table_packages_from_metadata(metadata)
                try:
                    selected = select_cohort_table_package(
                        packages, options.module, options.version
                    )
                except ValueError:
                    selected = None
                if selected != mapping.knowledge_base:
                    return Response(
                        {
                            "detail": "Select the exact cohort package used by the mapping.",
                            "code": "cohort_package_mismatch",
                        },
                        status=409,
                    )
                result = import_table(
                    mapping_file,
                    source_file,
                    owner=cast(User, request.user),
                    center=center,
                    dry_run=False,
                )
                imported_cases = study_examination_scope(
                    resolve_allowed_center_ids(request.user)
                ).filter(pk__in=result.patient_examination_ids)
                if imported_cases.count() != len(result.patient_examination_ids):
                    raise PermissionError(
                        "Examination contains media outside the authorized centers"
                    )
                eligible_count = query_study_cohort_examinations(
                    parse_study_cohort_filters(
                        effective_cohort_filters(cohort).model_dump(),
                        preferred_report_profession=metadata.preferred_report_profession,
                    ),
                    case_scope=apply_study_eligibility(imported_cases, metadata),
                    cohort_id=cohort.pk,
                    include_without_media=True,
                ).count()
                if eligible_count < len(result.patient_examination_ids):
                    requirements = ", ".join(
                        f"{item.module}@{item.version}"
                        for item in metadata.terminology_requirements
                    )
                    findings = ", ".join(
                        concept.name
                        for criterion in metadata.inclusion_criteria
                        for concept in criterion.concepts
                        if concept.kind == "finding"
                    )
                    warnings.append(
                        f"Only {eligible_count} of {len(result.patient_examination_ids)} imported examinations "
                        "match the saved cohort filters and eligibility criteria. "
                        f"Required packages: {requirements or 'none'}. "
                        f"Cohort finding criteria: {findings or 'none'}."
                    )
                if any(
                    item.status == "draft" for item in metadata.analysis_definitions
                ):
                    warnings.append(
                        "Draft study analyses are skipped by statistics. Complete their "
                        "unresolved protocol requirements before evaluation."
                    )
                dataset = attach_import_dataset(
                    cast(User, request.user),
                    cohort,
                    mapping_id=options.mapping_id,
                    source_hash=source_hash,
                    center_id=cast(int, center.pk),
                    name=options.dataset_name or mapping.name,
                    examination_ids=result.patient_examination_ids,
                    receipt_ids=result.receipt_ids,
                    publish_definition=False,
                )
                dataset_id = dataset.pk
                captured = capture_study_examinations(
                    owner=cast(User, request.user),
                    study=cohort.study,
                    cohort=cohort,
                    examination_scope=imported_cases,
                    cohort_examination_scope=dataset.examinations.all(),
                )
                if options.mode == "validate":
                    transaction.set_rollback(True)
                    dataset_id = None
                else:
                    cohort.refresh_from_db()
                    persist_study_definition(cohort)
    except PermissionError:
        return Response({"detail": "Center access denied."}, status=403)
    except TableExtractionError as error:
        return Response(
            {
                "detail": str(error),
                "row_number": error.row_number,
                "field": error.field,
                "code": error.code,
            },
            status=400,
        )
    except ClinicalPackageRequiredError as error:
        emit_structured_event(
            logger,
            "study_table_import_rejected",
            cohort_id=cohort.pk,
            code="clinical_reference_package_required",
            module=error.module,
            version=error.version,
        )
        return Response({**error.response_data(), "warnings": warnings}, status=409)

    except (ValueError, ModelError, ApiError) as error:
        emit_structured_event(
            logger,
            "study_table_import_rejected",
            cohort_id=cohort.pk,
            code="table_validation_failed",
            error_type=type(error).__name__,
        )
        return Response(
            {
                "detail": "Table validation or ledger capture failed. Check mapping and identities; install the exact validated full package snapshot before importing."
            },
            status=400,
        )
    except TerminologyError:
        return Response(
            {"detail": "Selected knowledge-base version is unavailable."}, status=409
        )
    return Response(
        {
            "warnings": warnings,
            "eligible_examinations": eligible_count,
            "dataset_id": dataset_id,
            "captured_collections": len(captured),
            "dry_run": options.mode == "validate",
            "patient_examination_ids": []
            if options.mode == "validate"
            else result.patient_examination_ids,
            "rows": result.row_count,
            "created": result.created_count,
            "replayed": result.replayed_count,
            "videos": result.matched_video_count,
            "reports": result.matched_report_count,
        },
        headers={"Cache-Control": "private, no-store"},
    )
