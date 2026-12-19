# pyright: reportAttributeAccessIssue=false, reportOperatorIssue=false
from __future__ import annotations

import hashlib
import json
import logging
import os
import shutil
import subprocess
import time
import uuid
from pathlib import Path

import pytest

pytestmark = [
    pytest.mark.django_db(transaction=True),
    pytest.mark.integration,
    pytest.mark.video,
]


@pytest.fixture(autouse=True)
def reset_runtime_paths():
    from endoreg_db.utils.paths import clear_runtime_paths_cache

    clear_runtime_paths_cache()
    yield
    clear_runtime_paths_cache()


def _fsync_file(path: Path) -> None:
    with path.open("ab") as handle:
        handle.flush()
        os.fsync(handle.fileno())


def _generate_ultrashort_mp4(path: Path) -> None:
    ffmpeg = shutil.which("ffmpeg")
    if ffmpeg is None:
        pytest.skip("ffmpeg is required for the full video import test")

    subprocess.run(
        [
            ffmpeg,
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-f",
            "lavfi",
            "-i",
            "testsrc=size=32x32:rate=5:duration=1",
            "-an",
            "-c:v",
            "mpeg4",
            "-q:v",
            "5",
            "-pix_fmt",
            "yuv420p",
            "-metadata",
            f"comment=lx-full-import-{uuid.uuid4().hex}",
            "-movflags",
            "+faststart",
            "-f",
            "mp4",
            str(path),
        ],
        check=True,
    )
    _fsync_file(path)


def _configure_isolated_runtime(monkeypatch, settings, tmp_path: Path):
    from endoreg_db.utils.paths import clear_runtime_paths_cache, get_runtime_paths

    # Production mode rejects a missing runtime root.
    runtime_root = tmp_path / "runtime"
    runtime_root.mkdir()
    monkeypatch.setenv("LX_RUNTIME_ROOT", str(runtime_root))
    clear_runtime_paths_cache()
    paths = get_runtime_paths()
    paths.ensure_directories()
    monkeypatch.setattr("endoreg_db.utils.paths.get_runtime_paths", lambda: paths)
    monkeypatch.setenv("WATCHER_STABLE_AFTER_SECONDS", "0")
    monkeypatch.setenv("WATCHER_POLL_INTERVAL_SECONDS", "0.01")

    settings.MEDIA_ROOT = paths.storage
    settings.PROTECTED_MEDIA_ROOT = paths.storage

    return paths


def _reset_video_file_storages() -> None:
    from endoreg_db.models import VideoFile

    for field_name in ("raw_file", "processed_file"):
        storage = VideoFile._meta.get_field(field_name).storage
        if hasattr(storage, "_wrapped"):
            storage._wrapped = None


class CopyThroughFrameCleaner:
    source_identity: tuple[int, str] | None = None

    def __init__(self, *, quality_profile: str) -> None:
        assert quality_profile == "exhaustive"

    def clean_video(
        self,
        *,
        video_path: Path,
        output_path: Path,
        **_kwargs: object,
    ) -> tuple[Path, dict[str, object]]:
        from endoreg_db.utils.file_operations import atomic_copy_file
        from lx_anonymizer.processing_contracts import (
            MetadataAnalysisCoverage,
            ModelExecutionSummary,
        )
        from lx_anonymizer.video_processing.analysis_budget import (
            DEFAULT_MAX_ANALYSIS_SECONDS,
        )

        # The validated cleaner input may have been transcoded after intake.
        with video_path.open("rb") as source:
            type(self).source_identity = (
                os.fstat(source.fileno()).st_size,
                hashlib.file_digest(source, "sha256").hexdigest(),
            )
        started = time.monotonic()
        frames = subprocess.check_output(
            [
                "ffprobe",
                "-v",
                "error",
                "-select_streams",
                "v:0",
                "-show_entries",
                "frame=pts",
                "-of",
                "csv=p=0",
                str(video_path),
            ],
            timeout=DEFAULT_MAX_ANALYSIS_SECONDS,
        ).splitlines()
        assert len(frames) == 5
        coverage = MetadataAnalysisCoverage(
            total_frames=len(frames),
            inspected_frame_numbers=list(range(len(frames))),
            complete=True,
            mode="exhaustive",
            cap_reason=None,
            elapsed_seconds=time.monotonic() - started,
            maximum_seconds=DEFAULT_MAX_ANALYSIS_SECONDS,
        )
        return atomic_copy_file(source=video_path, destination=output_path), {
            "metadata_analysis": coverage.model_dump(),
            "model_execution": ModelExecutionSummary().model_dump(),
        }


def test_watcher_video_import_with_ultrashort_mp4_passes_integrity_checks(
    monkeypatch,
    settings,
    tmp_path,
    master_key,
):
    """Verify source integrity and Celery handoff with a copy-through cleaner.

    The prefork worker uses disposable Redis. This does not establish
    identifier removal, clinical review or deployed broker durability.
    """
    paths = _configure_isolated_runtime(monkeypatch, settings, tmp_path)
    _reset_video_file_storages()

    import lx_anonymizer
    import redis
    from celery.contrib.testing.app import TestApp, setup_default_app
    from celery.contrib.testing.worker import start_worker
    from celery.signals import task_postrun, task_prerun
    from django.db import connections
    from endoreg_db.import_files.processing.video_processing import video_anonymization
    from endoreg_db.models import Center, EndoscopyProcessor, UploadJob, VideoFile
    from endoreg_db.services.jobs.heavy_jobs import HeavyJobKind, queue_for_job_kind
    from endoreg_db.utils.file_operations import atomic_move_file

    import lx_annotate.file_watcher as file_watcher
    from tests.system.test_production_celery_redis_recovery import (
        isolated_celery_broker,
    )

    monkeypatch.setattr(lx_anonymizer, "FrameCleaner", CopyThroughFrameCleaner)
    monkeypatch.setattr(
        video_anonymization,
        "FrameCleaner",
        CopyThroughFrameCleaner,
    )
    monkeypatch.setattr(file_watcher, "INTAKE_VIDEO_DIR", paths.watcher_video_drop)
    monkeypatch.setattr(file_watcher, "INTAKE_REPORT_DIR", paths.watcher_report_drop)
    monkeypatch.setattr(
        file_watcher,
        "INTAKE_PREANONYMIZED_DIR",
        paths.watcher_preanonymized_drop,
    )
    monkeypatch.setattr(file_watcher, "MANAGED_VAULT_ROOT", paths.storage.resolve())

    center = Center.objects.create(name="LX Full Import Test Center")
    processor = EndoscopyProcessor.objects.create(
        name="lx-full-import-test-processor",
        image_width=32,
        image_height=32,
        endoscope_image_x=0,
        endoscope_image_y=0,
        endoscope_image_width=32,
        endoscope_image_height=32,
        examination_date_x=0,
        examination_date_y=0,
        examination_date_width=1,
        examination_date_height=1,
        patient_first_name_x=0,
        patient_first_name_y=0,
        patient_first_name_width=1,
        patient_first_name_height=1,
        patient_last_name_x=0,
        patient_last_name_y=0,
        patient_last_name_width=1,
        patient_last_name_height=1,
        patient_dob_x=0,
        patient_dob_y=0,
        patient_dob_width=1,
        patient_dob_height=1,
    )
    processor.centers.add(center)

    part_path = paths.watcher_video_drop / "ultrashort-full-import.mp4.part"
    final_path = paths.watcher_video_drop / "ultrashort-full-import.mp4"
    _generate_ultrashort_mp4(part_path)
    with part_path.open("rb") as source:
        expected_digest = hashlib.file_digest(source, "sha256").hexdigest()
    atomic_move_file(source=part_path, destination=final_path)

    queues = [
        queue_for_job_kind(HeavyJobKind.PIPELINE_INGEST),
        queue_for_job_kind(HeavyJobKind.VIDEO_UPLOAD_IMPORT),
    ]

    # Each child configures logging after fork and exits after one job.
    events = []

    def observe_event(record):
        message = record.getMessage()
        if "video.anonymizer_source_verified" in message:
            events.append(json.loads(message))
        return True

    def capture_source(**kwargs):
        logger = logging.getLogger(video_anonymization.__name__)
        logger.setLevel(logging.INFO)
        logger.addFilter(observe_event)

    def record_result(sender, args, retval, **kwargs):
        with redis.Redis(unix_socket_path=str(socket)) as client:
            result = [
                sender.name,
                args,
                retval is True,
                events,
                CopyThroughFrameCleaner.source_identity,
            ]
            client.rpush("completed", json.dumps(result))

    with (
        isolated_celery_broker(tmp_path, monkeypatch) as socket,
        setup_default_app(app := TestApp()),
    ):
        app.set_current()
        upload_job = file_watcher.IntakeVideoImportService().import_from_intake(
            file_path=final_path,
            center_key=center.center_key,
            processor_name=processor.name,
        )
        assert not final_path.exists()
        assert upload_job.status == UploadJob.Status.PROCESSING
        assert upload_job.content_hash == expected_digest
        connections.close_all()
        task_prerun.connect(capture_source)
        task_postrun.connect(record_result)
        try:
            with (
                start_worker(
                    app,
                    queues=queues,
                    perform_ping_check=False,
                    pool="prefork",
                    max_tasks_per_child=1,
                    shutdown_timeout=30,
                ),
                redis.Redis(unix_socket_path=str(socket)) as client,
            ):
                for task in (
                    "endoreg_db.process_upload_job",
                    "endoreg_db.video_upload_import",
                ):
                    delivery = client.blpop(["completed"], timeout=90)
                    assert isinstance(delivery, (tuple, list)), task
                    name, args, success, verified_events, identity = json.loads(
                        delivery[1]
                    )
                    assert (name, args, success) == (task, [str(upload_job.pk)], True)
        finally:
            task_prerun.disconnect(capture_source)
            task_postrun.disconnect(record_result)

    upload_job.refresh_from_db()
    video = VideoFile.objects.get(raw_video_hash=upload_job.content_hash)

    assert upload_job.status == UploadJob.Status.ANONYMIZED
    assert upload_job.sensitive_meta_id == video.sensitive_meta_id
    assert video.video_meta is not None
    assert video.video_meta.width == 32
    assert video.video_meta.height == 32
    assert video.processed_file.name

    assert len(verified_events) == 1
    verified_event = verified_events[0]
    assert verified_event["raw_video_hash"] == video.raw_video_hash
    assert verified_event["raw_video_hash"] == upload_job.content_hash
    assert [verified_event["size_bytes"], verified_event["sha256"]] == identity
    assert verified_event["width"] == video.video_meta.width
    assert verified_event["height"] == video.video_meta.height
