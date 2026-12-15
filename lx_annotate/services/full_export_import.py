"""Browser staging and background restore of Full Export ZIP archives.

The browser uploads a Full Export ZIP in bounded chunks into the encrypted
runtime root (``migration_staging``). A worker then assembles the archive and
hands it to the canonical endoreg-db importer, first to verify and, after an
explicit operator confirmation, to apply. No management command is required.
"""

from __future__ import annotations

import csv
import hashlib
import logging
from collections.abc import Iterator
from datetime import UTC, datetime
from enum import StrEnum
from pathlib import Path
from uuid import UUID, uuid4
from zipfile import BadZipFile

from django.db import IntegrityError
from endoreg_db.models.administration.center.center import Center
from endoreg_db.services.datasets.annotation_import import (
    AnnotationImportResult,
    import_annotation_export,
)
from endoreg_db.services.video_storage.contracts import VideoStorageNormalizationError
from endoreg_db.utils.file_operations import (
    advisory_file_lock,
    atomic_create_file,
    atomic_write_file,
    ensure_directory,
    ensure_disk_capacity,
    safe_rmtree,
    safe_unlink_file,
)
from endoreg_db.utils.paths import ensure_within_runtime_root, get_runtime_paths
from endoreg_db.utils.structured_logging import emit_structured_event
from pydantic import BaseModel, ConfigDict, Field

logger = logging.getLogger(__name__)

CHUNK_BYTES = 32 * 1024**2
SESSION_ROOT_NAME = "browser_full_export_imports"
ZIP_MAGIC = b"PK\x03\x04"
_READ_BLOCK = 1024**2
_PRIVATE_FILE = 0o600
_PRIVATE_DIR = 0o700

# Failures the importer reports for a bad archive or an inconsistent target;
# mirrors the operator command so both entrypoints surface the same reasons.
_EXPECTED_IMPORT_ERRORS = (
    BadZipFile,
    csv.Error,
    OSError,
    ValueError,
    VideoStorageNormalizationError,
)


class FullExportImportState(StrEnum):
    UPLOADING = "uploading"
    VERIFYING = "verifying"
    VERIFIED = "verified"
    APPLYING = "applying"
    APPLIED = "applied"
    FAILED = "failed"


class FullExportImportCounts(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    videos: int = Field(ge=0)
    annotations: int = Field(ge=0)
    segments: int = Field(ge=0)
    reused_videos: int = Field(ge=0)

    @classmethod
    def from_result(cls, result: AnnotationImportResult) -> FullExportImportCounts:
        return cls(
            videos=result.videos,
            annotations=result.annotations,
            segments=result.segments,
            reused_videos=result.reused_videos,
        )


class FullExportImportSession(BaseModel):
    """Persisted, schema-validated state of one browser Full Export import."""

    model_config = ConfigDict(extra="forbid")

    id: UUID
    owner_id: int
    center_key: str = Field(min_length=1, max_length=255)
    file_name: str = Field(min_length=1, max_length=255)
    size_bytes: int = Field(gt=0)
    state: FullExportImportState
    received_chunks: list[int] = Field(default_factory=list)
    verification: FullExportImportCounts | None = None
    result: FullExportImportCounts | None = None
    error: str = ""
    created_at: datetime
    updated_at: datetime

    @property
    def chunk_count(self) -> int:
        return -(-self.size_bytes // CHUNK_BYTES)

    @property
    def running(self) -> bool:
        return self.state in {
            FullExportImportState.VERIFYING,
            FullExportImportState.APPLYING,
        }

    def expected_chunk_bytes(self, index: int) -> int:
        if not 0 <= index < self.chunk_count:
            raise FullExportImportRejected("Chunk index is outside the declared size")
        return min(CHUNK_BYTES, self.size_bytes - index * CHUNK_BYTES)


class FullExportImportNotFound(LookupError):
    """The session does not exist or belongs to another user."""


class FullExportImportRejected(ValueError):
    """The request conflicts with the session's state or declared contract."""


def _session_root() -> Path:
    root = ensure_within_runtime_root(
        get_runtime_paths().migration_staging / SESSION_ROOT_NAME
    )
    return ensure_directory(root, dir_mode=_PRIVATE_DIR)


def _session_dir(session_id: UUID) -> Path:
    return _session_root() / str(session_id)


def _session_file(session_id: UUID) -> Path:
    return _session_dir(session_id) / "session.json"


def _part_path(session_id: UUID, index: int) -> Path:
    return _session_dir(session_id) / "parts" / f"{index:06d}.part"


def archive_path(session_id: UUID) -> Path:
    return _session_dir(session_id) / "export.zip"


def _session_lock(session_id: UUID):
    return advisory_file_lock(
        lock_path=get_runtime_paths().locks / f"full-export-import-{session_id}.lock"
    )


def _save(session: FullExportImportSession) -> FullExportImportSession:
    session.updated_at = datetime.now(UTC)
    atomic_write_file(
        destination=_session_file(session.id),
        content=[session.model_dump_json().encode("utf-8")],
        file_mode=_PRIVATE_FILE,
        dir_mode=_PRIVATE_DIR,
    )
    return session


def _load(session_id: UUID) -> FullExportImportSession:
    path = _session_file(session_id)
    if not path.is_file():
        raise FullExportImportNotFound(str(session_id))
    return FullExportImportSession.model_validate_json(path.read_bytes())


def load_session(session_id: UUID, *, owner_id: int) -> FullExportImportSession:
    session = _load(session_id)
    if session.owner_id != owner_id:
        raise FullExportImportNotFound(str(session_id))
    return session


def create_session(
    *, owner_id: int, center_key: str, file_name: str, size_bytes: int
) -> FullExportImportSession:
    root = _session_root()
    # Parts and the assembled archive coexist briefly during assembly.
    ensure_disk_capacity(destination_dir=root, required_bytes=2 * size_bytes)
    now = datetime.now(UTC)
    session = FullExportImportSession(
        id=uuid4(),
        owner_id=owner_id,
        center_key=center_key,
        file_name=Path(file_name).name,
        size_bytes=size_bytes,
        state=FullExportImportState.UPLOADING,
        created_at=now,
        updated_at=now,
    )
    ensure_directory(_session_dir(session.id), dir_mode=_PRIVATE_DIR)
    emit_structured_event(
        logger,
        "full_export_import.created",
        session_id=str(session.id),
        size_bytes=size_bytes,
        chunk_count=session.chunk_count,
    )
    return _save(session)


def _digest(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(_READ_BLOCK), b""):
            digest.update(block)
    return digest.hexdigest()


def store_chunk(
    session_id: UUID, *, owner_id: int, index: int, content: bytes
) -> FullExportImportSession:
    """Store one chunk; an identical retry is accepted, a different one is not."""
    with _session_lock(session_id):
        session = load_session(session_id, owner_id=owner_id)
        if session.state != FullExportImportState.UPLOADING:
            raise FullExportImportRejected("The upload is already complete")
        if len(content) != session.expected_chunk_bytes(index):
            raise FullExportImportRejected(
                "Chunk length differs from the declared size"
            )
        if index == 0 and not content.startswith(ZIP_MAGIC):
            raise FullExportImportRejected("The upload is not a ZIP archive")
        part = _part_path(session_id, index)
        if part.exists():
            if _digest(part) != hashlib.sha256(content).hexdigest():
                raise FullExportImportRejected(
                    "A different chunk was already stored at this index"
                )
            return session
        ensure_directory(part.parent, dir_mode=_PRIVATE_DIR)
        atomic_create_file(
            destination=part,
            content=[content],
            required_bytes=len(content),
            file_mode=_PRIVATE_FILE,
        )
        session.received_chunks = sorted({*session.received_chunks, index})
        return _save(session)


def start(session_id: UUID, *, owner_id: int, apply: bool) -> FullExportImportSession:
    """Move a session into verification or application; the caller enqueues."""
    with _session_lock(session_id):
        session = load_session(session_id, owner_id=owner_id)
        if apply:
            allowed = session.state == FullExportImportState.VERIFIED or (
                session.state == FullExportImportState.FAILED
                and session.verification is not None
            )
            if not allowed:
                raise FullExportImportRejected("Only a verified export can be imported")
            session.state = FullExportImportState.APPLYING
        else:
            uploaded = (
                session.state == FullExportImportState.UPLOADING
                and len(session.received_chunks) == session.chunk_count
            )
            retry = (
                session.state == FullExportImportState.FAILED
                and session.verification is None
            )
            if not (uploaded or retry):
                raise FullExportImportRejected(
                    "The upload is incomplete or already verified"
                )
            session.state = FullExportImportState.VERIFYING
        session.error = ""
        return _save(session)


def mark_failed(session_id: UUID, message: str) -> None:
    with _session_lock(session_id):
        session = _load(session_id)
        session.state = FullExportImportState.FAILED
        session.error = message
        _save(session)


def discard(session_id: UUID, *, owner_id: int) -> None:
    with _session_lock(session_id):
        session = load_session(session_id, owner_id=owner_id)
        if session.running:
            raise FullExportImportRejected("The export is being processed")
        safe_rmtree(_session_dir(session_id))
    emit_structured_event(
        logger, "full_export_import.discarded", session_id=str(session_id)
    )


def _parts_content(session: FullExportImportSession) -> Iterator[bytes]:
    for index in range(session.chunk_count):
        with _part_path(session.id, index).open("rb") as handle:
            yield from iter(lambda: handle.read(_READ_BLOCK), b"")


def _assemble(session: FullExportImportSession) -> Path:
    archive = archive_path(session.id)
    if archive.exists():
        if archive.stat().st_size != session.size_bytes:
            raise ValueError("The staged archive differs from the declared size")
        return archive
    missing = set(range(session.chunk_count)) - set(session.received_chunks)
    if missing:
        raise ValueError("The staged upload is missing chunks")
    atomic_create_file(
        destination=archive,
        content=_parts_content(session),
        required_bytes=session.size_bytes,
        file_mode=_PRIVATE_FILE,
    )
    if archive.stat().st_size != session.size_bytes:
        safe_unlink_file(archive)
        raise ValueError("The assembled archive differs from the declared size")
    safe_rmtree(_session_dir(session.id) / "parts")
    return archive


def run(session_id: UUID, *, apply: bool) -> FullExportImportState:
    """Worker entrypoint: verify or apply a staged export exactly as requested."""
    expected = (
        FullExportImportState.APPLYING if apply else FullExportImportState.VERIFYING
    )
    session = _load(session_id)
    if session.state != expected:
        # A redelivered or superseded task must not act on a newer state.
        return session.state
    try:
        archive = _assemble(session)
        center = Center.get_by_center_key(session.center_key)
        result = FullExportImportCounts.from_result(
            import_annotation_export(archive, center=center, apply=apply)
        )
    except Center.DoesNotExist:
        mark_failed(session_id, "Destination center key was not found")
        return FullExportImportState.FAILED
    except IntegrityError:
        mark_failed(session_id, "A conflicting database record prevented publication")
        return FullExportImportState.FAILED
    except _EXPECTED_IMPORT_ERRORS as error:
        mark_failed(session_id, str(error))
        return FullExportImportState.FAILED
    except Exception:
        mark_failed(session_id, "Unexpected import failure; see the worker log")
        raise
    with _session_lock(session_id):
        session = _load(session_id)
        if apply:
            session.result = result
            session.state = FullExportImportState.APPLIED
        else:
            session.verification = result
            session.state = FullExportImportState.VERIFIED
        _save(session)
    if apply:
        # The restored videos now live in encrypted media storage.
        safe_unlink_file(archive)
    emit_structured_event(
        logger,
        "full_export_import.applied" if apply else "full_export_import.verified",
        session_id=str(session_id),
        **result.model_dump(),
    )
    return session.state
