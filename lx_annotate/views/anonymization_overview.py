"""Keep unattached imports observable throughout retries and terminal failures."""

from __future__ import annotations

from hashlib import blake2b
from typing import Any, cast
from uuid import UUID

from django.db import transaction
from django.db.models.deletion import ProtectedError
from django.http import HttpRequest, HttpResponse
from django.shortcuts import get_object_or_404
from endoreg_db.exceptions import MediaOperationDeferred
from endoreg_db.models import RawPdfFile, UploadJob, VideoFile
from endoreg_db.models.state.audit_ledger import AuditLedger
from endoreg_db.services.centers.access import resolve_allowed_center_ids
from endoreg_db.services.imports.processing import import_source_hash
from endoreg_db.views.anonymization import overview as backend_overview
from endoreg_db.views.anonymization.media_management import DELETION_BLOCKED_DETAIL
from endoreg_db.views.anonymization.overview import (
    AnonymizationOverviewView,
    UploadJobDismissView,
    UploadJobRetryView,
)
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from lx_annotate.permissions import LifecyclePolicyPermission, lifecycle_center_ids


class LifecycleUploadJobRetryView(UploadJobRetryView):
    permission_classes = [IsAuthenticated, LifecyclePolicyPermission]


class LifecycleUploadJobDismissView(UploadJobDismissView):
    permission_classes = [IsAuthenticated, LifecyclePolicyPermission]


class _CancellationUnavailableView(APIView):
    def post(self, request: Request, job_id: UUID) -> Response:
        del request, job_id
        return Response(
            {
                "code": "import_cancellation_unavailable",
                "detail": "The installed backend does not support import cancellation.",
            },
            status=503,
        )


def lifecycle_upload_job_cancel(request: HttpRequest, job_id: UUID) -> HttpResponse:
    # Older installed backends never advertise the cancel action. Reject direct
    # requests explicitly while keeping the existing overview usable during an
    # independently versioned dependency upgrade.
    backend_view = getattr(
        backend_overview, "UploadJobCancelView", _CancellationUnavailableView
    )
    return backend_view.as_view(
        permission_classes=[IsAuthenticated, LifecyclePolicyPermission]
    )(request, job_id=job_id)


_REVIEW = "AnonymizationReview"


def _review_key(center_id: int | None, kind: str, digest: str) -> str | None:
    """Keep the original content digest out of the audit ledger and the API."""
    if not center_id or not digest or not digest.strip():
        return None
    identity = f"{center_id}:{kind}:{digest}".encode()
    return blake2b(identity, digest_size=20, person=b"lx-review-v1").hexdigest()


class AnonymizationRejectionView(APIView):
    permission_classes = [IsAuthenticated, LifecyclePolicyPermission]

    def post(self, request: Request, media_type: str, file_id: int) -> Response:
        return self._reject(request, media_type, file_id, delete=False)

    def delete(self, request: Request, media_type: str, file_id: int) -> Response:
        return self._reject(request, media_type, file_id, delete=True)

    def _reject(
        self, request: Request, media_type: str, file_id: int, *, delete: bool
    ) -> Response:
        centers = lifecycle_center_ids(request.user)
        if media_type not in {"pdf", "video"}:
            return Response({"detail": "Unknown media type."}, status=400)
        model = VideoFile if media_type == "video" else RawPdfFile
        queryset = model.objects.select_for_update()
        if centers is not None:
            queryset = queryset.filter(center_id__in=centers)
        with transaction.atomic():
            item = get_object_or_404(queryset, pk=file_id)
            key = _review_key(
                item.center_id,
                media_type,
                backend_overview._overview_content_hash(item),
            )
            if key is None:
                return Response({"detail": "Missing source identity."}, status=409)
            # Refuse to start irreversible storage cleanup if the audit append fails.
            AuditLedger.objects.create(
                user=request.user,
                object_type=_REVIEW,
                object_pk=key,
                action="rejected",
                data={
                    "file_id": file_id,
                    "media_type": media_type,
                    "decision": "delete" if delete else "correction",
                },
            )
            try:
                if delete:
                    item.delete()
            except (ValueError, MediaOperationDeferred, ProtectedError):
                transaction.set_rollback(True)
                return Response({"detail": DELETION_BLOCKED_DETAIL}, status=409)
        return Response({"file_id": file_id, "file_type": media_type})


class LifecycleAnonymizationOverviewView(AnonymizationOverviewView):
    """Join review history only to rows the backend has authorized."""

    def get_queryset(
        self, *, request_user: object | None = None
    ) -> list[VideoFile | RawPdfFile]:
        items = super().get_queryset(request_user=request_user)
        centers = resolve_allowed_center_ids(request_user)
        self.review_keys = {
            (backend_overview._overview_media_type(item), item.pk): _review_key(
                item.center_id,
                backend_overview._overview_media_type(item),
                backend_overview._overview_content_hash(item),
            )
            for item in items
            if centers is None or item.center_id in centers
        }
        return items

    def get(self, request: Request) -> Response:
        response = super().get(request)
        if not isinstance(response.data, list):
            raise TypeError("The anonymization overview must return a list of rows.")
        rows = cast(list[dict[str, Any]], response.data)
        # A reimport can appear before it has a new video or PDF record.
        job_rows = {
            UUID(str(row["upload_job"]["id"])): row
            for row in rows
            if row.get("import_only")
        }
        for job in UploadJob.objects.filter(pk__in=job_rows).only(
            "source_center_id", "processing_stack", "content_hash"
        ):
            row = job_rows[job.pk]
            kind = row["media_type"]
            self.review_keys[kind, row["id"]] = _review_key(
                cast(int | None, job.serializable_value("source_center")),
                kind,
                import_source_hash(job),
            )
        rejected = set(
            AuditLedger.objects.filter(
                object_type=_REVIEW,
                action="rejected",
                object_pk__in=set(self.review_keys.values()),
            ).values_list("object_pk", flat=True)
        )
        for row in rows:
            row["previously_rejected"] = (
                self.review_keys.get((row["media_type"], row["id"])) in rejected
            )
        response["Cache-Control"] = "private, no-store"
        return response
