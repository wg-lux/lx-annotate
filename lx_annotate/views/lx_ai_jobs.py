"""Submit or inspect an operator-approved Job on the local LuxNix host."""

from __future__ import annotations

import json
import logging
import socket
from typing import Literal, cast
from uuid import UUID

from django.contrib.auth.models import User
from endoreg_db.services.centers.access import resolve_allowed_center_ids
from pydantic import BaseModel, ConfigDict, PositiveInt
from rest_framework.decorators import api_view, permission_classes
from rest_framework.exceptions import NotFound, ParseError, PermissionDenied
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response

_SOCKET = "/run/lx-ai-api.sock"
logger = logging.getLogger(__name__)


class JobStatus(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    job_id: UUID
    center_id: PositiveInt
    state: Literal["ready", "pending", "running", "succeeded", "failed"]


def _exchange(command: bytes) -> JobStatus:
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as client:
        client.settimeout(24)
        client.connect(_SOCKET)
        client.sendall(command + b"\n")
        with client.makefile("rb") as stream:
            line = stream.readline(1025)
    if len(line) > 1024 or not line.endswith(b"\n"):
        raise ValueError("Invalid Job response framing")
    if json.loads(line) == {"error": "not_found"}:
        raise NotFound("No matching LX-AI approval.")
    return JobStatus.model_validate_json(line)


@api_view(["GET", "POST"])
@permission_classes([IsAuthenticated])
def lx_ai_job(request: Request, center_id: int, job_id: UUID) -> Response:
    submit = request.method == "POST"
    user = cast(User, request.user)
    permission = "add" if submit else "view"
    if not user.is_active or not user.has_perm(
        f"endoreg_db.{permission}_aimodeltrainingrun"
    ):
        raise PermissionDenied()
    allowed = resolve_allowed_center_ids(user)
    if not center_id or (allowed is not None and center_id not in allowed):
        raise PermissionDenied()
    if request.query_params or request.data != {}:
        raise ParseError("LX-AI Jobs accept no overrides.")

    command = json.dumps(
        {
            "action": "submit" if submit else "status",
            "actor_id": user.pk,
            "center_id": center_id,
            "job_id": str(job_id),
        }
    )
    try:
        result = _exchange(command.encode())
        if (
            result.job_id != job_id
            or result.center_id != center_id
            or (submit and result.state == "ready")
        ):
            raise ValueError("Inconsistent Job response")
    except (OSError, ValueError):
        logger.warning("lx_ai.unavailable %s", command)
        return Response(
            {"detail": "LX-AI status unavailable. Check this Job before retrying."},
            status=503,
            headers={"Cache-Control": "no-store"},
        )
    if submit:
        logger.info("lx_ai.submission %s state=%s", command, result.state)
    return Response(
        result.model_dump(mode="json"),
        status=202 if submit and result.state in ("pending", "running") else 200,
        headers={"Cache-Control": "no-store"},
    )
