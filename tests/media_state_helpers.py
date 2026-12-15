"""Explicit fixture setup through the production state-write services."""

from __future__ import annotations

from endoreg_db.models import RawPdfState, UploadJob, VideoState
from endoreg_db.services.hub.upload_job_state_machine import (
    validate_upload_job_status_transition,
)
from endoreg_db.services.media.state import update_media_state


def create_video_state(**changes: object) -> VideoState:
    state = VideoState.objects.create()
    update_media_state(state, changes=changes)
    return state


def create_report_state(**changes: object) -> RawPdfState:
    state = RawPdfState.objects.create()
    update_media_state(state, changes=changes)
    return state


def create_upload_job_state(*, status: str = "pending", **fields: object) -> UploadJob:
    # Validate the native path before one constraint-consistent fixture insert.
    current_status = "pending"
    if status in {"anonymized", "cancel_requested"}:
        validate_upload_job_status_transition(
            current_status=current_status, target_status="processing"
        )
        current_status = "processing"
    if status != current_status:
        validate_upload_job_status_transition(
            current_status=current_status, target_status=status
        )
    return UploadJob.objects.create(status=status, **fields)
