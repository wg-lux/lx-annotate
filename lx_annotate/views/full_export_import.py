"""Authorized browser boundary for restoring a Full Export ZIP.

Chunks stay below the browser request-size limit, so large exports with
videos need no special proxy route. Verification and application run in a
worker because probing and streaming preparation can outlast a request.
"""

from __future__ import annotations

import logging
from typing import BinaryIO, cast
from uuid import UUID

from endoreg_db.exceptions import InsufficientStorageError
from endoreg_db.models.administration.center.center import Center
from endoreg_db.services.centers.access import resolve_allowed_center_ids
from endoreg_db.views.media.table_mappings import TableImportPermission
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response

from lx_annotate.services import full_export_import as service
from lx_annotate.services.full_export_import import (
    CHUNK_BYTES,
    FullExportImportNotFound,
    FullExportImportRejected,
    FullExportImportSession,
)

logger = logging.getLogger(__name__)
_NO_STORE = {"Cache-Control": "private, no-store"}


class _CreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    center_key: str = Field(min_length=1, max_length=255)
    file_name: str = Field(min_length=1, max_length=255, pattern=r"(?i)\.zip$")
    size_bytes: int = Field(gt=0)


class _ApplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    confirm_authorized_anonymized: bool


def _payload(session: FullExportImportSession) -> dict[str, object]:
    return {
        "id": str(session.id),
        "state": session.state.value,
        "center_key": session.center_key,
        "file_name": session.file_name,
        "size_bytes": session.size_bytes,
        "chunk_bytes": CHUNK_BYTES,
        "chunk_count": session.chunk_count,
        "received_chunks": session.received_chunks,
        "verification": (
            session.verification.model_dump() if session.verification else None
        ),
        "result": session.result.model_dump() if session.result else None,
        "error": session.error,
    }


def _owner_id(request: Request) -> int:
    return cast(int, request.user.pk)


def _center_allowed(request: Request, center_key: str) -> bool:
    center = Center.objects.filter(center_key=center_key).first()
    if center is None:
        return False
    allowed = resolve_allowed_center_ids(request.user)
    return allowed is None or center.pk in allowed


def _not_found() -> Response:
    return Response({"detail": "Import not found."}, status=404, headers=_NO_STORE)


def _conflict(error: FullExportImportRejected) -> Response:
    return Response({"detail": str(error)}, status=409, headers=_NO_STORE)


def _enqueue(session: FullExportImportSession, *, apply: bool) -> Response:
    from lx_annotate.tasks import full_export_import_task

    try:
        full_export_import_task.delay(str(session.id), apply)
    except Exception:
        logger.exception("Full Export import task could not be queued")
        service.mark_failed(session.id, "The import worker queue is unavailable")
        return Response(
            {"detail": "The import worker queue is unavailable."},
            status=503,
            headers=_NO_STORE,
        )
    return Response(_payload(session), status=202, headers=_NO_STORE)


@api_view(["POST"])
@permission_classes([IsAuthenticated, TableImportPermission])
def full_export_import_create(request: Request) -> Response:
    try:
        body = _CreateRequest.model_validate(request.data)
    except ValidationError:
        return Response(
            {"detail": "A center key, a .zip file name and its size are required."},
            status=400,
            headers=_NO_STORE,
        )
    center_key = body.center_key.strip()
    if not _center_allowed(request, center_key):
        return Response(
            {"detail": "Center not found or not accessible."},
            status=403,
            headers=_NO_STORE,
        )
    try:
        session = service.create_session(
            owner_id=_owner_id(request),
            center_key=center_key,
            file_name=body.file_name,
            size_bytes=body.size_bytes,
        )
    except InsufficientStorageError:
        return Response(
            {"detail": "Not enough encrypted staging space for this export."},
            status=507,
            headers=_NO_STORE,
        )
    return Response(_payload(session), status=201, headers=_NO_STORE)


@api_view(["PUT"])
@permission_classes([IsAuthenticated, TableImportPermission])
def full_export_import_chunk(
    request: Request, session_id: UUID, index: int
) -> Response:
    stream = cast(BinaryIO | None, request.stream)
    # Read raw bytes; DRF parsers and form decoding never see the archive.
    content = stream.read(CHUNK_BYTES + 1) if stream is not None else b""
    if not content or len(content) > CHUNK_BYTES:
        return Response(
            {"detail": f"Each chunk must contain 1 to {CHUNK_BYTES} bytes."},
            status=400,
            headers=_NO_STORE,
        )
    try:
        session = service.store_chunk(
            session_id, owner_id=_owner_id(request), index=index, content=content
        )
    except FullExportImportNotFound:
        return _not_found()
    except FullExportImportRejected as error:
        return _conflict(error)
    except InsufficientStorageError:
        return Response(
            {"detail": "Not enough encrypted staging space for this export."},
            status=507,
            headers=_NO_STORE,
        )
    return Response(_payload(session), headers=_NO_STORE)


@api_view(["POST"])
@permission_classes([IsAuthenticated, TableImportPermission])
def full_export_import_verify(request: Request, session_id: UUID) -> Response:
    try:
        session = service.load_session(session_id, owner_id=_owner_id(request))
        if not _center_allowed(request, session.center_key):
            return Response(
                {"detail": "Center not found or not accessible."},
                status=403,
                headers=_NO_STORE,
            )
        session = service.start(session_id, owner_id=_owner_id(request), apply=False)
    except FullExportImportNotFound:
        return _not_found()
    except FullExportImportRejected as error:
        return _conflict(error)
    return _enqueue(session, apply=False)


@api_view(["POST"])
@permission_classes([IsAuthenticated, TableImportPermission])
def full_export_import_apply(request: Request, session_id: UUID) -> Response:
    try:
        body = _ApplyRequest.model_validate(request.data)
    except ValidationError:
        body = None
    if body is None or not body.confirm_authorized_anonymized:
        return Response(
            {"detail": "Confirm that this is an authorized anonymized export."},
            status=400,
            headers=_NO_STORE,
        )
    try:
        session = service.load_session(session_id, owner_id=_owner_id(request))
        if not _center_allowed(request, session.center_key):
            return Response(
                {"detail": "Center not found or not accessible."},
                status=403,
                headers=_NO_STORE,
            )
        session = service.start(session_id, owner_id=_owner_id(request), apply=True)
    except FullExportImportNotFound:
        return _not_found()
    except FullExportImportRejected as error:
        return _conflict(error)
    return _enqueue(session, apply=True)


@api_view(["GET"])
@permission_classes([IsAuthenticated, TableImportPermission])
def full_export_import_status(request: Request, session_id: UUID) -> Response:
    try:
        session = service.load_session(session_id, owner_id=_owner_id(request))
    except FullExportImportNotFound:
        return _not_found()
    return Response(_payload(session), headers=_NO_STORE)


@api_view(["DELETE"])
@permission_classes([IsAuthenticated, TableImportPermission])
def full_export_import_discard(request: Request, session_id: UUID) -> Response:
    try:
        service.discard(session_id, owner_id=_owner_id(request))
    except FullExportImportNotFound:
        return _not_found()
    except FullExportImportRejected as error:
        return _conflict(error)
    return Response(status=204, headers=_NO_STORE)
