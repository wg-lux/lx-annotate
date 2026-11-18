from __future__ import annotations

import base64
import json
import logging
import os
import shutil
import subprocess
from datetime import timedelta
from io import StringIO
from pathlib import Path
from unittest.mock import Mock, patch

import pytest
from django.core.files.base import ContentFile
from django.core.management import call_command, get_commands
from django.core.management.base import CommandError
from django.core.management.commands.migrate import Command as DjangoMigrateCommand
from endoreg_db.models import Center, Frame, LabelVideoSegment, VideoFile
from endoreg_db.services.video_files.timeline_backfill import (
    VideoTimelineBackfillEntry,
    VideoTimelineBackfillResult,
)
from endoreg_db.services.video_files.timeline_backfill import (
    VideoTimelineBackfillStatus as Status,
)
from endoreg_db.utils import ffmpeg_wrapper, transcode_execution
from endoreg_db.utils.hashs import get_file_hash

from lx_annotate import tasks
from lx_annotate.management.commands.migrate import Command as MigrateCommand


@pytest.mark.parametrize(
    "options",
    [
        {"plan": True},
        {"check_unapplied": True},
        {"fake": True},
        {"prune": True},
        {"app_label": "endoreg_db"},
        {"database": "other"},
    ],
)
def test_administrative_migrations_do_not_backfill(options) -> None:
    with (
        patch.object(DjangoMigrateCommand, "handle"),
        patch("lx_annotate.management.commands.migrate.call_command") as backfill,
    ):
        MigrateCommand().handle(**options)
    backfill.assert_not_called()


def test_migration_failure_prevents_backfill() -> None:
    with (
        patch.object(
            DjangoMigrateCommand, "handle", side_effect=CommandError("schema")
        ),
        patch("lx_annotate.management.commands.migrate.call_command") as backfill,
        pytest.raises(CommandError, match="schema"),
    ):
        MigrateCommand().handle()
    backfill.assert_not_called()


def test_backfill_failure_fails_migration_command() -> None:
    with (
        patch.object(DjangoMigrateCommand, "handle"),
        patch(
            "lx_annotate.management.commands.migrate.call_command",
            side_effect=CommandError("backfill"),
        ),
        pytest.raises(CommandError, match="backfill") as error,
    ):
        MigrateCommand().handle()
    assert error.value.returncode == 3


@pytest.mark.django_db
@pytest.mark.parametrize("encrypted_video", ["processed"], indirect=True)
def test_full_migration_automatically_recovers_processed_pts(encrypted_video) -> None:
    assert get_commands()["migrate"] == "lx_annotate"
    video = encrypted_video
    assert not video.raw_file
    for _ in range(2):
        output = StringIO()
        call_command("migrate", interactive=False, stdout=output)
        report = json.loads(output.getvalue().splitlines()[-1])
        assert report["counts"]["backfilled" if _ == 0 else "ready"] == 1
    video.refresh_from_db()
    assert video.meta["source_timeline"]["artifact_kind"] == "processed"
    assert list(video.frames.values_list("timestamp", flat=True)) == pytest.approx(
        [0.0, 0.25, 0.6, 1.05, 1.6]
    )


def test_dispatch_is_read_only_and_queues_only_candidates(caplog) -> None:
    report = VideoTimelineBackfillResult(
        apply=False,
        entries=[
            VideoTimelineBackfillEntry(1, Status.READY),
            VideoTimelineBackfillEntry(2, Status.CANDIDATE),
            VideoTimelineBackfillEntry(3, Status.BLOCKED, "integrity_lost"),
        ],
    )
    with (
        caplog.at_level(logging.INFO, logger="lx_annotate.tasks"),
        patch(
            "endoreg_db.services.video_files.timeline_backfill.backfill_video_timelines",
            return_value=report,
        ) as backfill,
        patch.object(tasks.backfill_video_timeline_task, "delay") as enqueue,
    ):
        assert tasks.dispatch_video_timeline_backfills_task.run() == 1
    backfill.assert_called_once_with(apply=False)
    enqueue.assert_called_once_with(2)
    logged = json.loads(caplog.records[-1].getMessage())
    assert logged["counts"]["blocked"] == 1
    assert logged["videos"][-1]["reason"] == "integrity_lost"


def test_dispatch_broker_failure_is_not_suppressed() -> None:
    report = VideoTimelineBackfillResult(
        apply=False, entries=[VideoTimelineBackfillEntry(2, Status.CANDIDATE)]
    )
    with (
        patch(
            "endoreg_db.services.video_files.timeline_backfill.backfill_video_timelines",
            return_value=report,
        ),
        patch.object(
            tasks.backfill_video_timeline_task, "delay", side_effect=ConnectionError
        ),
        pytest.raises(ConnectionError),
    ):
        tasks.dispatch_video_timeline_backfills_task.run()


@pytest.fixture
def encrypted_video(master_key, monkeypatch, request) -> VideoFile:
    executable = shutil.which("ffmpeg")
    assert executable is not None, "ffmpeg is required for timeline recovery tests"
    monkeypatch.setattr(
        ffmpeg_wrapper, "get_stream_info", transcode_execution.get_stream_info
    )
    encoded = subprocess.run(
        [
            executable,
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            "testsrc2=size=32x32:rate=5:duration=1",
            "-vf",
            "settb=1/1000,setpts=200*N+50*N*N",
            "-fps_mode",
            "passthrough",
            "-enc_time_base",
            "1/1000",
            "-c:v",
            "mpeg4",
            "-movflags",
            "frag_keyframe+empty_moov",
            "-f",
            "mp4",
            "pipe:1",
        ],
        check=True,
        capture_output=True,
    ).stdout
    video = VideoFile.objects.create(
        center=Center.objects.create(name="worker-timeline"), raw_video_hash="a" * 64
    )
    if getattr(request, "param", "raw") == "processed":
        video.processed_file.save("timeline.mp4", ContentFile(encoded), save=False)
        video.processed_video_hash = get_file_hash(video.processed_file)
    else:
        video.raw_file.save("timeline.mp4", ContentFile(encoded), save=False)
        video.raw_video_hash = get_file_hash(video.raw_file)
    video.save()
    return video


@pytest.mark.django_db
@pytest.mark.parametrize("encrypted_video", ["raw", "processed"], indirect=True)
@pytest.mark.parametrize("existing_frames", [False, True])
def test_worker_recovers_encrypted_media_and_duplicate_delivery_is_noop(
    encrypted_video: VideoFile,
    existing_frames: bool,
) -> None:
    from endoreg_db.utils.encryption.encrypted import MAGIC
    from endoreg_db.utils.paths import get_runtime_paths

    video = encrypted_video
    if existing_frames:
        Frame.objects.bulk_create(
            [Frame(video=video, frame_number=index) for index in range(5)]
        )
        LabelVideoSegment.objects.create(
            video_file=video, start_frame_number=1, end_frame_number=3
        )
    identities = list(video.frames.values_list("pk", flat=True))
    # Inspect ciphertext only; media decoding is owned by the backend service.
    media = video.processed_file if video.processed_file else video.raw_file
    with open(media.path, "rb") as handle:
        assert handle.read(len(MAGIC)) == MAGIC
    temporary_before = set(get_runtime_paths().transcoding.iterdir())
    with patch.object(tasks.backfill_video_timeline_task, "delay") as enqueue:
        assert tasks.dispatch_video_timeline_backfills_task.run() == 1
    enqueue.assert_called_once_with(video.pk)
    video.refresh_from_db()
    assert list(video.frames.values_list("pk", flat=True)) == identities
    assert not (video.meta or {}).get("source_timeline")

    result = tasks.backfill_video_timeline_task.run(video.pk)
    assert result["counts"]["backfilled"] == 1
    video.refresh_from_db()
    coordinates = list(video.frames.values_list("pk", "timestamp"))
    assert len(coordinates) == 5
    if existing_frames:
        assert [pk for pk, _ in coordinates] == identities
        segment = video.label_video_segments.get()
        assert (segment.start_frame_number, segment.end_frame_number) == (1, 3)
    assert [timestamp for _, timestamp in coordinates] == pytest.approx(
        [0.0, 0.25, 0.6, 1.05, 1.6]
    )
    assert all(
        value is not None
        for value in video.frames.values_list("presentation_timestamp", flat=True)
    )
    assert video.meta["source_timeline"]["timestamp_mapping"] == "ffprobe_pts"
    assert video.meta["source_timeline"]["artifact_kind"] == (
        "processed" if video.processed_file else "raw"
    )
    assert tasks.backfill_video_timeline_task.run(video.pk)["counts"]["ready"] == 1
    assert list(video.frames.values_list("pk", "timestamp")) == coordinates
    assert set(get_runtime_paths().transcoding.iterdir()) == temporary_before
    with patch.object(tasks.backfill_video_timeline_task, "delay") as enqueue:
        assert tasks.dispatch_video_timeline_backfills_task.run() == 0
    enqueue.assert_not_called()


@pytest.mark.django_db
@pytest.mark.parametrize("encrypted_video", ["raw", "processed"], indirect=True)
@pytest.mark.parametrize("failure", ["wrong_key", "tamper", "loader"])
def test_worker_failure_rolls_back_cleans_plaintext_and_logs_reason(
    encrypted_video, caplog, monkeypatch, failure
) -> None:
    from endoreg_db.utils.file_operations import atomic_write_file
    from endoreg_db.utils.paths import get_runtime_paths

    video = encrypted_video
    media = video.processed_file if video.processed_file else video.raw_file
    if failure == "wrong_key":
        atomic_write_file(
            destination=Path(os.environ["LX_ANNOTATE_MASTER_KEY_FILE"]),
            content=(base64.urlsafe_b64encode(os.urandom(32)),),
            file_mode=0o600,
        )
    elif failure == "tamper":
        path = Path(media.path)
        ciphertext = path.read_bytes()
        atomic_write_file(
            destination=path,
            content=(ciphertext[:-1] + bytes([ciphertext[-1] ^ 1]),),
            file_mode=0o600,
        )
    else:
        monkeypatch.setattr(
            "endoreg_db.services.video_files.timestamp_backfill.probe_video_artifact",
            Mock(side_effect=ValueError("probe failed")),
        )
    meta_before = video.meta
    temporary_before = set(get_runtime_paths().transcoding.iterdir())
    with (
        caplog.at_level(logging.ERROR, logger="lx_annotate.tasks"),
        pytest.raises(RuntimeError, match=f"failed for video {video.pk}"),
    ):
        tasks.backfill_video_timeline_task.run(video.pk)
    video.refresh_from_db()
    assert video.meta == meta_before
    assert not video.frames.exists()
    assert set(get_runtime_paths().transcoding.iterdir()) == temporary_before
    logged = json.loads(caplog.records[-1].getMessage())
    assert logged["counts"]["failed"] == 1
    assert logged["videos"][0]["reason"]


@pytest.mark.django_db
@pytest.mark.parametrize("encrypted_video", ["raw", "processed"], indirect=True)
def test_timestamp_recovery_reuses_imported_identity(encrypted_video) -> None:
    video = encrypted_video
    hash_field = "processed_video_hash" if video.processed_file else "raw_video_hash"
    setattr(video, hash_field, "f" * 64)
    video.save(update_fields=[hash_field])
    assert tasks.backfill_video_timeline_task.run(video.pk)["counts"]["backfilled"] == 1
    video.refresh_from_db()
    assert video.meta["source_timeline"]["content_hash"] == "f" * 64
    assert list(video.frames.values_list("timestamp", flat=True)) == pytest.approx(
        [0.0, 0.25, 0.6, 1.05, 1.6]
    )


@pytest.mark.django_db
def test_active_writer_defers_recovery_until_next_scan(encrypted_video) -> None:
    from django.utils import timezone
    from endoreg_db.services.media.operation_gate import (
        MediaOperationLeaseAcquisition,
        MediaOperationLeaseType,
        acquire_media_operation_lease,
        release_media_operation_lease,
    )

    video = encrypted_video
    lease = acquire_media_operation_lease(
        request=MediaOperationLeaseAcquisition(
            video_id=video.pk,
            lease_type=MediaOperationLeaseType.ARTIFACT_WRITE,
            expires_at=timezone.now() + timedelta(minutes=5),
            metadata={},
        )
    )
    with pytest.raises(RuntimeError, match="Timeline backfill failed"):
        tasks.backfill_video_timeline_task.run(video.pk)
    assert not video.frames.exists()
    release_media_operation_lease(lease)
    with patch.object(tasks.backfill_video_timeline_task, "delay") as enqueue:
        assert tasks.dispatch_video_timeline_backfills_task.run() == 1
    enqueue.assert_called_once_with(video.pk)
    assert tasks.backfill_video_timeline_task.run(video.pk)["counts"]["backfilled"] == 1


@pytest.mark.django_db
def test_worker_rechecks_blocker_added_after_dispatch(encrypted_video) -> None:
    video = encrypted_video
    Frame.objects.create(video=video, frame_number=0, timestamp=9.0)
    with pytest.raises(RuntimeError, match="Timeline backfill failed"):
        tasks.backfill_video_timeline_task.run(video.pk)
    assert video.frames.get().timestamp == 9.0
    video.refresh_from_db()
    assert not (video.meta or {}).get("source_timeline")
