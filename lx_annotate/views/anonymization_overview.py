"""Keep unattached imports observable throughout retries and terminal failures."""

from __future__ import annotations

from uuid import UUID

from django.http import HttpRequest, HttpResponse
from endoreg_db.views.anonymization import overview as backend_overview
from endoreg_db.views.anonymization.overview import (
    AnonymizationOverviewView,
    UploadJobDismissView,
    UploadJobRetryView,
)
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from lx_annotate.permissions import LifecyclePolicyPermission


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


class LifecycleAnonymizationOverviewView(AnonymizationOverviewView):
    """Serve the packaged overview, including its unattached import rows, unchanged."""
