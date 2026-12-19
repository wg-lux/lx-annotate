# pyright: reportAttributeAccessIssue=false, reportArgumentType=false, reportOptionalMemberAccess=false
from __future__ import annotations

import tempfile
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

import pytest
from django.test import override_settings
from endoreg_db.models import (
    Center,
    UploadJob,
)
from endoreg_db.services.hub.ingest import process_watcher_file
from endoreg_db.utils.file_operations import atomic_write_file
from watchdog.events import (  # type: ignore[import-not-found]
    FileCreatedEvent,
    FileMovedEvent,
)

from lx_annotate import file_watcher


class RecordingExecutor:
    def __init__(self):
        self.submissions = []

    def submit(self, fn, *args, **kwargs):
        self.submissions.append((fn, args, kwargs))
        return None


def make_handler(monkeypatch):
    handler = file_watcher.AutoProcessingHandler()
    executor = RecordingExecutor()
    monkeypatch.setattr(handler, "executor", executor)
    return handler, executor


@pytest.mark.django_db
def test_watcher_provisions_configured_center_without_study(monkeypatch):
    with override_settings(
        LX_ANNOTATE_DEFAULT_CENTER="standalone", CENTER_NAME="Local Site"
    ):
        handler, _ = make_handler(monkeypatch)
        assert not Center.objects.filter(center_key="standalone").exists()
        center = handler._resolve_default_center()
        assert center.center_key == "standalone"
        assert center.name == "Local Site"
        assert handler._resolve_default_center() == center


def test_duplicate_create_and_move_events_submit_only_once(monkeypatch, tmp_path):
    handler, executor = make_handler(monkeypatch)
    video_path = tmp_path / "video.mp4"

    handler.on_created(FileCreatedEvent(str(video_path)))
    handler.on_moved(FileMovedEvent(str(tmp_path / "incoming.mp4"), str(video_path)))

    assert len(executor.submissions) == 1
    assert handler.in_flight_files == {str(video_path)}


def test_temp_handoff_create_event_is_not_submitted(monkeypatch, tmp_path):
    handler, executor = make_handler(monkeypatch)
    temp_path = tmp_path / "video.mp4.part.123"

    handler.dispatch(FileCreatedEvent(str(temp_path)))

    assert executor.submissions == []
    assert handler.in_flight_files == set()


def test_temp_to_final_move_event_submits_final_path(monkeypatch, tmp_path):
    handler, executor = make_handler(monkeypatch)
    temp_path = tmp_path / "video.mp4.part.123"
    final_path = tmp_path / "video.mp4"

    handler.dispatch(FileMovedEvent(str(temp_path), str(final_path)))

    assert len(executor.submissions) == 1
    assert executor.submissions[0][1] == (str(final_path),)
    assert handler.in_flight_files == {str(final_path)}


def test_inflight_slot_is_released_after_processing_finishes(monkeypatch, tmp_path):
    handler, executor = make_handler(monkeypatch)
    video_path = tmp_path / "video.mp4"
    video_path.write_bytes(b"test")

    handler.on_created(FileCreatedEvent(str(video_path)))
    assert len(executor.submissions) == 1
    assert str(video_path) in handler.in_flight_files

    fn, args, kwargs = executor.submissions.pop()
    fn(*args, **kwargs)

    assert str(video_path) not in handler.in_flight_files

    handler.on_moved(FileMovedEvent(str(tmp_path / "renamed.mp4"), str(video_path)))

    assert len(executor.submissions) == 1
    assert str(video_path) in handler.in_flight_files


def test_process_existing_files_skips_temp_handoff_files(monkeypatch, tmp_path):
    service = file_watcher.FileWatcherService()
    service.handler.shutdown()
    handler, executor = make_handler(monkeypatch)
    service.handler = handler
    service.video_dir = tmp_path / "video_import"
    service.report_dir = tmp_path / "report_import"
    service.pseudonymized_dir = tmp_path / "preanonymized_import"
    service.video_dir.mkdir()
    service.report_dir.mkdir()
    service.pseudonymized_dir.mkdir()
    final_video = service.video_dir / "ready.mp4"
    temp_video = service.video_dir / "ignore.tmp.mp4"
    final_report = service.report_dir / "ready.pdf"
    temp_report = service.report_dir / "ignore.part.pdf"
    final_video.write_bytes(b"video")
    temp_video.write_bytes(b"partial-video")
    final_report.write_bytes(b"%PDF")
    temp_report.write_bytes(b"partial-report")

    submitted_count = service._process_existing_files()

    assert submitted_count == 2
    assert executor.submissions[0][1] == (str(final_report),)
    submitted_paths = {args[0] for _fn, args, _kwargs in executor.submissions}
    assert submitted_paths == {str(final_video), str(final_report)}


def test_intake_zone_helpers_classify_paths():
    assert file_watcher.is_intake_path(file_watcher.INTAKE_VIDEO_DIR / "clip.mp4")
    assert file_watcher.is_intake_path(file_watcher.INTAKE_REPORT_DIR / "report.pdf")
    assert file_watcher.is_intake_path(
        file_watcher.INTAKE_PREANONYMIZED_DIR / "pseudo.mp4"
    )
    assert not file_watcher.is_intake_path(
        file_watcher.MANAGED_VAULT_ROOT / "videos" / "vault.mp4"
    )


@pytest.mark.parametrize(
    ("root_name", "suffix", "processor"),
    [
        ("INTAKE_REPORT_DIR", suffix, "_process_report")
        for suffix in ("pdf", "txt", "TXT")
    ]
    + [
        ("INTAKE_VIDEO_DIR", suffix, "_process_video")
        for suffix in ("mp4", "avi", "mov", "mkv", "webm", "m4v")
    ]
    + [
        ("INTAKE_PREANONYMIZED_DIR", suffix, "_process_pseudonymized")
        for suffix in ("pdf", "txt", "mp4")
    ],
)
def test_nested_format_scan_and_dispatch(
    monkeypatch, tmp_path, root_name, suffix, processor
):
    root = tmp_path / root_name
    monkeypatch.setattr(file_watcher, root_name, root)
    handler, executor = make_handler(monkeypatch)
    path = root / suffix.lower() / "batch" / f"document.{suffix}"
    path.parent.mkdir(parents=True)
    path.write_bytes(b"input")
    calls = []
    monkeypatch.setattr(handler, processor, calls.append)
    service = file_watcher.FileWatcherService.__new__(file_watcher.FileWatcherService)
    service.handler = handler
    assert list(service._iter_unprocessed_files(root, {f".{suffix.lower()}"})) == [path]
    handler._submit_file(str(path))
    handler._submit_file(str(path))
    assert len(executor.submissions) == 1
    fn, args, kwargs = executor.submissions.pop()
    fn(*args, **kwargs)
    assert calls == [path]
    assert handler.in_flight_files == set()


@pytest.mark.parametrize(
    "directory", [".staging", "batch.part", "_processing", "~backup"]
)
def test_nested_unpublished_reports_are_ignored(monkeypatch, tmp_path, directory):
    handler, _ = make_handler(monkeypatch)
    path = tmp_path / directory / "report.txt"
    path.parent.mkdir()
    path.write_text("input")
    service = file_watcher.FileWatcherService.__new__(file_watcher.FileWatcherService)
    service.handler = handler
    assert (
        list(service._iter_unprocessed_files(tmp_path, handler.report_extensions)) == []
    )


def test_nested_symlink_directory_is_not_processed(monkeypatch, tmp_path):
    root = tmp_path / "reports"
    root.mkdir()
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "report.txt").write_text("input")
    (root / "txt").symlink_to(outside, target_is_directory=True)
    monkeypatch.setattr(file_watcher, "INTAKE_REPORT_DIR", root)
    handler, _ = make_handler(monkeypatch)
    calls = []
    monkeypatch.setattr(handler, "_process_report", calls.append)
    handler._process_file(str(root / "txt" / "report.txt"))
    assert calls == []


def test_managed_vault_helper_classifies_paths():
    assert file_watcher.is_managed_vault_path(
        file_watcher.MANAGED_VAULT_ROOT / "videos" / "vault.mp4"
    )
    assert not file_watcher.is_managed_vault_path(
        file_watcher.INTAKE_VIDEO_DIR / "clip.mp4"
    )


class StubFieldFile:
    def __init__(self, payload: bytes, suffix: str = ".bin"):
        self.payload = payload
        self.name = f"managed{suffix}"
        self._opened = False

    def open(self, mode="rb"):
        assert mode == "rb"
        self._opened = True
        return self

    def chunks(self, chunk_size=1024 * 1024):
        for idx in range(0, len(self.payload), chunk_size):
            yield self.payload[idx : idx + chunk_size]

    def close(self):
        self._opened = False


def test_iter_storage_chunks_reads_via_fieldfile_api():
    field_file = StubFieldFile(b"abcdef" * 1000)
    chunks = list(file_watcher.iter_storage_chunks(field_file, chunk_size=1024))
    assert b"".join(chunks) == b"abcdef" * 1000


def test_managed_media_temp_path_uses_storage_localizer(monkeypatch, tmp_path):
    managed_path = tmp_path / "managed.mp4"
    managed_path.write_bytes(b"ciphertext-placeholder")
    field_file = StubFieldFile(b"payload", suffix=".mp4")

    class _Localizer:
        def __init__(self, path: Path):
            self.path = path

        def __enter__(self):
            return self.path

        def __exit__(self, exc_type, exc, tb):
            return False

    monkeypatch.setattr(
        file_watcher,
        "ensure_local_file",
        lambda _field_file, suffix=None: _Localizer(managed_path),
    )

    with file_watcher.managed_media_temp_path(field_file, suffix=".mp4") as local_path:
        assert local_path == managed_path


def test_intake_import_services_reject_non_intake_paths(tmp_path):
    outside_path = tmp_path / "outside.mp4"
    with tempfile.TemporaryDirectory() as _:
        try:
            file_watcher.intake_video_import_service.import_from_intake(
                file_path=outside_path,
                center_key="center",
                processor_name="processor",
            )
        except ValueError as exc:
            assert "non-intake video path" in str(exc)
        else:
            raise AssertionError("expected intake video import to reject outside path")

        try:
            file_watcher.intake_report_import_service.import_from_intake(
                file_path=outside_path.with_suffix(".pdf"),
                center_key="center",
            )
        except ValueError as exc:
            assert "non-intake report path" in str(exc)
        else:
            raise AssertionError("expected intake report import to reject outside path")


def test_handler_process_report_delegates_to_shared_hub_ingest(monkeypatch, tmp_path):
    handler = file_watcher.AutoProcessingHandler()
    report_path = file_watcher.INTAKE_REPORT_DIR / "delegated-report.pdf"
    report_path.write_bytes(b"%PDF-1.4 delegated report")

    center = SimpleNamespace(center_key=handler.default_center_key)
    upload_job = SimpleNamespace(
        is_complete=True,
        is_successful=True,
        id="job-1",
        refresh_from_db=lambda **kwargs: None,
    )

    monkeypatch.setattr(handler, "_resolve_default_center", lambda: center)
    ingest = Mock(return_value=upload_job)
    monkeypatch.setattr(file_watcher, "process_watcher_file", ingest)

    try:
        handler._process_report(report_path)
        ingest.assert_called_once_with(
            file_path=report_path,
            file_type="report",
            center=center,
            source_system="watcher",
        )
        # Hub ingest owns source cleanup. A file now at this path could be a
        # new arrival and must not be deleted again by the watcher.
        assert report_path.exists()
    finally:
        report_path.unlink(missing_ok=True)


def test_handler_process_report_defers_not_ready_source(monkeypatch):
    handler = file_watcher.AutoProcessingHandler()
    report_path = file_watcher.INTAKE_REPORT_DIR / "not-ready-report.pdf"
    report_path.write_bytes(b"%PDF-1.4 partial report")
    center = SimpleNamespace(center_key=handler.default_center_key)

    monkeypatch.setattr(handler, "_resolve_default_center", lambda: center)
    monkeypatch.setattr(
        file_watcher,
        "process_watcher_file",
        lambda **kwargs: (_ for _ in ()).throw(
            file_watcher.WatcherFileNotReadyError("not stable")
        ),
    )

    try:
        handler._process_report(report_path)
        assert report_path.exists()
        assert str(report_path) not in handler.in_flight_files
    finally:
        report_path.unlink(missing_ok=True)


@pytest.mark.django_db
@pytest.mark.parametrize("kind", ["report", "video", "pseudonymized"])
@pytest.mark.parametrize(
    ("status", "message"),
    [
        (UploadJob.Status.PROCESSING, "Watcher import handed off:"),
        (UploadJob.Status.ANONYMIZED, "Watcher import completed:"),
        (UploadJob.Status.ERROR, "Watcher import did not complete successfully:"),
    ],
)
def test_handoff_observes_persisted_job_after_worker_transition(
    monkeypatch, caplog, kind, status, message
):
    from endoreg_db.services.hub.upload_job_state_machine import (
        mark_upload_job_completed,
        mark_upload_job_error,
        mark_upload_job_processing,
    )

    job = UploadJob.objects.create(content_type="text/plain")
    stale = UploadJob.objects.get(pk=job.pk)
    mark_upload_job_processing(job)
    if status == UploadJob.Status.ANONYMIZED:
        mark_upload_job_completed(job)
    elif status == UploadJob.Status.ERROR:
        mark_upload_job_error(job, "internal diagnostic")

    handler = file_watcher.AutoProcessingHandler()
    monkeypatch.setattr(handler, "_resolve_default_center", lambda: None)
    monkeypatch.setattr(handler, "_check_video_storage_capacity", lambda path: True)
    monkeypatch.setattr(file_watcher, "process_watcher_file", lambda **kwargs: stale)
    monkeypatch.setattr(
        file_watcher, "process_preanonymized_watcher_file", lambda **kwargs: stale
    )
    path = {
        "video": file_watcher.INTAKE_VIDEO_DIR / "handoff.mp4",
        "report": file_watcher.INTAKE_REPORT_DIR / "handoff.pdf",
        "pseudonymized": file_watcher.INTAKE_PREANONYMIZED_DIR / "handoff.txt",
    }[kind]
    try:
        with caplog.at_level("INFO", logger=file_watcher.__name__):
            handler._process_file(str(path))
        assert stale.status == status
        assert job.status == UploadJob.objects.get(pk=job.pk).status == status
        assert f"{message} job={job.id}" in caplog.text
        assert "internal diagnostic" not in caplog.text
        assert not handler.in_flight_files
    finally:
        handler.shutdown()


@pytest.mark.parametrize("status", ["error", "lost", "cancelled"])
def test_report_terminal_failure_is_not_logged_as_success(monkeypatch, caplog, status):
    handler = file_watcher.AutoProcessingHandler()
    path = file_watcher.INTAKE_REPORT_DIR / "patient-name.pdf"
    job = SimpleNamespace(
        id="failed-job",
        status=status,
        is_complete=True,
        is_successful=False,
        refresh_from_db=lambda **kwargs: None,
    )
    monkeypatch.setattr(handler, "_resolve_default_center", lambda: None)
    monkeypatch.setattr(file_watcher, "process_watcher_file", lambda **kwargs: job)
    with caplog.at_level("INFO", logger=file_watcher.__name__):
        handler._process_report(path)
    assert "did not complete successfully" in caplog.text
    assert "Watcher import completed" not in caplog.text
    assert path.name not in caplog.text
    handler.shutdown()


@pytest.mark.parametrize("kind", ["report", "video", "pseudonymized"])
def test_watcher_import_errors_do_not_log_patient_paths(monkeypatch, caplog, kind):
    handler = file_watcher.AutoProcessingHandler()
    root = {
        "report": file_watcher.INTAKE_REPORT_DIR,
        "video": file_watcher.INTAKE_VIDEO_DIR,
        "pseudonymized": file_watcher.INTAKE_PREANONYMIZED_DIR,
    }[kind]
    path = root / "patient-name.pdf"

    def fail(**kwargs):
        raise OSError(f"Cannot open clinical file {path}")

    monkeypatch.setattr(handler, "_resolve_default_center", lambda: None)
    monkeypatch.setattr(handler, "_check_video_storage_capacity", lambda _path: True)
    monkeypatch.setattr(file_watcher, "process_watcher_file", fail)
    monkeypatch.setattr(file_watcher, "process_preanonymized_watcher_file", fail)
    with caplog.at_level("DEBUG", logger=file_watcher.__name__):
        getattr(handler, f"_process_{kind}")(path)
    assert "OSError" in caplog.text
    assert path.name not in caplog.text
    assert str(path) not in caplog.text
    assert all(record.exc_info is None for record in caplog.records)
    handler.shutdown()


def test_video_storage_probe_error_defers_import(monkeypatch, caplog):
    handler = file_watcher.AutoProcessingHandler()
    path = file_watcher.INTAKE_VIDEO_DIR / "patient-name.mp4"

    def fail(*args):
        raise OSError(f"Cannot inspect {path}")

    monkeypatch.setattr(file_watcher, "check_storage_capacity", fail)
    with caplog.at_level("ERROR", logger=file_watcher.__name__):
        assert handler._check_video_storage_capacity(path) is False
    assert "deferring import" in caplog.text
    assert path.name not in caplog.text
    handler.shutdown()


@pytest.mark.parametrize("complete", [False, True])
def test_handler_process_video_delegates_to_shared_hub_ingest(
    monkeypatch, tmp_path, complete
):
    handler, _ = make_handler(monkeypatch)
    monkeypatch.setattr(file_watcher, "INTAKE_VIDEO_DIR", tmp_path)
    video_path = tmp_path / "delegated-video.mp4"
    video_path.write_bytes(b"original input")
    center = SimpleNamespace(center_key=handler.default_center_key)
    calls = []

    def ingest_video(**kwargs):
        calls.append(kwargs)
        # A new arrival after backend handoff belongs to the next import.
        video_path.write_bytes(b"next input")
        return SimpleNamespace(
            is_complete=complete,
            is_successful=complete,
            id="job-1",
            status="anonymized" if complete else "processing",
            refresh_from_db=lambda **kwargs: None,
        )

    monkeypatch.setattr(handler, "_resolve_default_center", lambda: center)
    monkeypatch.setattr(handler, "_check_video_storage_capacity", lambda path: True)
    monkeypatch.setattr(file_watcher, "process_watcher_file", ingest_video)
    with patch(
        "endoreg_db.services.video_files.temporal_inference.dispatch_video_temporal_inference"
    ) as dispatch:
        handler._process_file(str(video_path))
    dispatch.assert_not_called()
    assert calls == [
        {
            "file_path": video_path,
            "file_type": "video",
            "center": center,
            "processor_name": handler.default_processor,
            "prediction_model_name": handler.default_model,
            "source_system": "watcher",
        }
    ]
    assert video_path.read_bytes() == b"next input"
    assert handler.in_flight_files == set()


@pytest.mark.parametrize("kind", ["report", "video", "preanonymized"])
def test_not_ready_source_can_be_scanned_again(monkeypatch, tmp_path, kind):
    root_name = {
        "report": "INTAKE_REPORT_DIR",
        "video": "INTAKE_VIDEO_DIR",
        "preanonymized": "INTAKE_PREANONYMIZED_DIR",
    }[kind]
    monkeypatch.setattr(file_watcher, root_name, tmp_path)
    handler, _ = make_handler(monkeypatch)
    source = tmp_path / ("input.mp4" if kind == "video" else "input.txt")
    source.write_bytes(b"partial input")
    monkeypatch.setattr(handler, "_resolve_default_center", lambda: object())
    monkeypatch.setattr(handler, "_check_video_storage_capacity", lambda path: True)

    def not_ready(**kwargs):
        raise file_watcher.WatcherFileNotReadyError("still writing")

    monkeypatch.setattr(file_watcher, "process_watcher_file", not_ready)
    monkeypatch.setattr(file_watcher, "process_preanonymized_watcher_file", not_ready)
    handler._process_file(str(source))
    assert source.read_bytes() == b"partial input"
    assert handler.in_flight_files == set()


def test_scripts_file_watcher_compatibility_exports_handoff_helpers():
    assert file_watcher.is_in_progress_handoff_path("video.mp4.part.123")
    assert file_watcher.WatcherFileNotReadyError is not None


@pytest.mark.django_db
@pytest.mark.parametrize(
    ("suffix", "content_type"), [("pdf", "application/pdf"), ("txt", "text/plain")]
)
def test_process_watcher_file_creates_upload_job_for_report(
    monkeypatch, tmp_path, suffix, content_type
):
    center = Center.objects.create(name="Watcher Test Center")
    report_path = tmp_path / f"watcher-report.{suffix}"
    report_path.write_bytes(b"%PDF-1.4 watcher report")

    monkeypatch.setattr(
        "endoreg_db.tasks.process_upload_job.apply_async",
        lambda *args, **kwargs: SimpleNamespace(id="watcher-report-task"),
    )

    upload_job = process_watcher_file(
        file_path=report_path,
        file_type="report",
        center=center,
    )

    db_job = UploadJob.objects.get(id=upload_job.pk)
    assert db_job.content_type == content_type
    assert db_job.source_center_id == center.pk
    assert db_job.ingest_mode == UploadJob.IngestMode.WATCHER
    assert db_job.source_system == "watcher"
    assert db_job.storage_tier == UploadJob.StorageTier.UPLOAD_WATCHER
    assert db_job.status == UploadJob.Status.PROCESSING
    assert db_job.processing_provenance["entrypoint"] == "watcher"
    assert db_job.processing_provenance["file_type"] == "report"
    assert db_job.processing_provenance["watcher_processing_path"] == str(report_path)
    assert db_job.processing_provenance["processing_handoff"] == "celery"
    assert report_path.exists() is False


@pytest.mark.django_db
def test_watcher_and_api_upload_jobs_share_core_ingest_expectations(
    monkeypatch, tmp_path
):
    center = Center.objects.create(name="Shared Center")
    report_path = tmp_path / "shared-report.pdf"
    report_path.write_bytes(b"%PDF-1.4 watcher shared report")

    monkeypatch.setattr(
        "endoreg_db.tasks.process_upload_job.apply_async",
        lambda *args, **kwargs: SimpleNamespace(id="watcher-shared-task"),
    )

    watcher_job = process_watcher_file(
        file_path=report_path,
        file_type="report",
        center=center,
    )

    api_job = UploadJob.objects.create(
        file="upload_api/test.pdf",
        content_type="application/pdf",
        source_center=center,
        source_system="api-test",
        ingest_mode=UploadJob.IngestMode.API,
        storage_class=UploadJob.StorageClass.INGEST,
        storage_tier=UploadJob.StorageTier.UPLOAD_API,
        retention_policy=UploadJob.RetentionPolicy.PRESERVE_SOURCE,
        processing_provenance={"entrypoint": "api"},
    )

    assert watcher_job.source_center_id == api_job.source_center_id
    assert (
        watcher_job.storage_class
        == api_job.storage_class
        == UploadJob.StorageClass.INGEST
    )
    assert watcher_job.source_center.center_key == api_job.source_center.center_key
    assert watcher_job.processing_provenance["entrypoint"] == "watcher"
    assert api_job.processing_provenance["entrypoint"] == "api"


@pytest.mark.django_db
def test_process_watcher_file_reuses_completed_job_for_same_video_content(
    monkeypatch, tmp_path, master_key
):
    center = Center.objects.create(name="Dedup Center")
    first_path = tmp_path / "first.mp4"
    second_path = tmp_path / "renamed.mp4"
    payload = b"same-video-content"
    atomic_write_file(
        destination=first_path,
        content=(payload,),
        required_bytes=len(payload),
    )
    atomic_write_file(
        destination=second_path,
        content=(payload,),
        required_bytes=len(payload),
    )
    monkeypatch.setattr(
        "endoreg_db.tasks.process_upload_job.apply_async",
        lambda *args, **kwargs: SimpleNamespace(id="watcher-video-task"),
    )

    first_job = process_watcher_file(
        file_path=first_path,
        file_type="video",
        center=center,
        processor_name="processor",
    )
    second_job = process_watcher_file(
        file_path=second_path,
        file_type="video",
        center=center,
        processor_name="processor",
    )

    assert first_job.pk == second_job.pk
    assert UploadJob.objects.count() == 1
    assert second_path.exists() is False


@pytest.fixture
def one_shot_service(monkeypatch, tmp_path):
    for name in ("INTAKE_VIDEO_DIR", "INTAKE_REPORT_DIR", "INTAKE_PREANONYMIZED_DIR"):
        directory = tmp_path / name
        directory.mkdir()
        monkeypatch.setattr(file_watcher, name, directory)
    service = file_watcher.FileWatcherService()
    monkeypatch.setattr(service, "_validate_django_setup", lambda: None)
    return service


@pytest.mark.parametrize("unsupported", [False, True])
def test_empty_one_shot_skips_ocr_and_shuts_down(
    one_shot_service, monkeypatch, unsupported
):
    service = one_shot_service
    if unsupported:
        (service.report_dir / "ignored.csv").write_text("input")
        (service.report_dir / "pending.pdf.part").write_text("input")
    monkeypatch.setattr(
        file_watcher,
        "_preload_processing_stack",
        lambda: pytest.fail("empty scan loaded OCR"),
    )
    assert service.process_existing_once() == 0
    assert service.handler.executor._shutdown


def test_resident_initial_scan_failure_stops_observer(
    one_shot_service, monkeypatch, caplog
):
    service = one_shot_service
    observer = Mock()
    monkeypatch.setattr(service, "observer", observer)
    monkeypatch.setattr(
        service,
        "_process_existing_files",
        Mock(side_effect=PermissionError("patient-name.pdf")),
    )
    monkeypatch.setattr(
        file_watcher.time, "sleep", lambda _: pytest.fail("entered loop")
    )

    caplog.set_level("ERROR", logger=file_watcher.__name__)
    with pytest.raises(PermissionError):
        service.start()
    observer.stop.assert_called_once()
    observer.join.assert_called_once()
    assert service.handler.executor._shutdown
    assert "PermissionError" in caplog.text
    assert "patient-name.pdf" not in caplog.text


def test_scan_counts_only_new_submissions(one_shot_service, monkeypatch):
    service = one_shot_service
    report = service.report_dir / "overlap.txt"
    monkeypatch.setattr(service, "_iter_unprocessed_files", lambda *_: iter([report]))
    submit = Mock()
    monkeypatch.setattr(service.handler.executor, "submit", submit)
    try:
        assert service._process_existing_files() == 1
        submit.assert_called_once_with(service.handler._process_file, str(report))
    finally:
        service.handler.shutdown()


def test_one_shot_preserves_readiness_failure(one_shot_service, monkeypatch, caplog):
    def fail_readiness():
        raise RuntimeError("readiness unavailable")

    monkeypatch.setattr(one_shot_service, "_validate_django_setup", fail_readiness)
    caplog.set_level("ERROR", logger=file_watcher.__name__)
    with pytest.raises(RuntimeError, match="readiness unavailable"):
        one_shot_service.process_existing_once()
    assert one_shot_service.handler.executor._shutdown
    assert "RuntimeError" in caplog.text
    assert "readiness unavailable" not in caplog.text


def test_one_shot_rescans_after_preload_on_main_thread(one_shot_service, monkeypatch):
    import threading

    service = one_shot_service
    report = service.report_dir / "nested.lock" / "document.TXT"
    report.parent.mkdir()
    report.write_text("input")
    arrival = service.video_dir / "arrival.mp4"
    events = []

    def preload():
        assert threading.current_thread() is threading.main_thread()
        events.append("preload")
        arrival.write_bytes(b"input")

    monkeypatch.setattr(file_watcher, "_preload_processing_stack", preload)
    monkeypatch.setattr(
        service.handler.executor, "submit", lambda fn, path: events.append(Path(path))
    )
    assert service.process_existing_once() == 2
    assert events == ["preload", report, arrival]


def test_arrival_after_empty_decision_is_found_next_pass(one_shot_service, monkeypatch):
    service = one_shot_service
    real_scan = service._iter_unprocessed_files
    arrival = service.video_dir / "late.mp4"

    def scan(directory, extensions):
        yield from real_scan(directory, extensions)
        if directory == service.video_dir:
            arrival.write_bytes(b"input")

    monkeypatch.setattr(service, "_iter_unprocessed_files", scan)
    assert service.process_existing_once() == 0
    assert arrival.exists()
    # A periodic/new arrival trigger constructs a fresh one-shot service.
    retry = file_watcher.FileWatcherService()
    monkeypatch.setattr(retry, "_validate_django_setup", lambda: None)
    monkeypatch.setattr(file_watcher, "_preload_processing_stack", lambda: None)
    calls = []
    monkeypatch.setattr(
        retry.handler.executor, "submit", lambda fn, path: calls.append(path)
    )
    assert retry.process_existing_once() == 1
    assert calls == [str(arrival)]


def test_nested_discovery_failure_is_not_empty(one_shot_service, monkeypatch):
    def unreadable_walk(directory, *, onerror):
        onerror(PermissionError("unreadable subtree"))
        yield

    monkeypatch.setattr(file_watcher.os, "walk", unreadable_walk)
    with pytest.raises(OSError, match="Watcher intake discovery failed"):
        one_shot_service.process_existing_once()
    assert one_shot_service.handler.executor._shutdown


def test_transient_processing_failure_is_retried_next_scan(
    one_shot_service, monkeypatch
):
    service = one_shot_service
    report = service.report_dir / "retry.txt"
    report.write_text("input")
    calls = []

    def process(path):
        calls.append(path)
        if len(calls) == 1:
            raise RuntimeError("temporary backend outage")

    monkeypatch.setattr(service.handler, "_process_report", process)
    monkeypatch.setattr(file_watcher, "_preload_processing_stack", lambda: None)
    assert service.process_existing_once() == 1
    assert report.exists()
    assert service.handler.in_flight_files == set()
    retry = file_watcher.FileWatcherService()
    monkeypatch.setattr(retry, "_validate_django_setup", lambda: None)
    monkeypatch.setattr(retry.handler, "_process_report", process)
    assert retry.process_existing_once() == 1
    assert calls == [report, report]


def test_overlapping_triggers_share_in_flight_slot(one_shot_service, monkeypatch):
    import threading
    from concurrent.futures import ThreadPoolExecutor

    handler = one_shot_service.handler
    report = one_shot_service.report_dir / "overlap.txt"
    report.write_text("input")
    entered, release = threading.Event(), threading.Event()
    calls = []

    def process(path):
        calls.append(path)
        entered.set()
        assert release.wait(timeout=5)

    monkeypatch.setattr(handler, "_process_report", process)
    try:
        handler._submit_file(str(report))
        assert entered.wait(timeout=5)
        with ThreadPoolExecutor(max_workers=4) as triggers:
            list(triggers.map(lambda _: handler._submit_file(str(report)), range(12)))
        assert calls == [report]
    finally:
        release.set()
        handler.shutdown()
    assert handler.in_flight_files == set()


@pytest.fixture
def command_intake(tmp_path, monkeypatch, master_key):
    for setting in (
        "INTAKE_VIDEO_DIR",
        "INTAKE_REPORT_DIR",
        "INTAKE_PREANONYMIZED_DIR",
    ):
        root = tmp_path / setting
        root.mkdir()
        monkeypatch.setattr(file_watcher, setting, root)
    # The test exercises storage, the executor and database, without loading OCR models.
    monkeypatch.setattr(file_watcher, "_preload_processing_stack", lambda: None)
    return Center.objects.create(name="command-replay-center")


@pytest.mark.django_db(transaction=True)
def test_command_replays_preanonymized_txt_with_guarded_report_state(command_intake):
    from django.core.management import call_command
    from endoreg_db.models import RawPdfFile
    from endoreg_db.utils.hashs import get_file_hash

    center = command_intake
    content = b"Anonymisierter Befund."
    first_id = None
    for name in ("initial.txt", "renamed.txt"):
        drop = file_watcher.INTAKE_PREANONYMIZED_DIR / name
        drop.write_bytes(content)
        source_hash = get_file_hash(drop)
        with override_settings(LX_ANNOTATE_DEFAULT_CENTER=center.center_key):
            call_command("run_filewatcher", "--process-existing-once")
        job = UploadJob.objects.get(content_hash=source_hash)
        assert job.is_successful
        assert not drop.exists()
        if first_id is None:
            first_id = job.pk
        assert job.pk == first_id
        report = RawPdfFile.objects.get(pdf_hash=source_hash)
        assert report.center_id == center.pk
        state = report.state
        assert state and state.anonymized and not state.anonymization_validated
        assert state.processed_file_sha256 == get_file_hash(report.processed_file)


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize("kind,suffix", [("report", ".pdf"), ("video", ".mp4")])
def test_command_hands_off_renamed_raw_content_once(
    command_intake, monkeypatch, kind, suffix
):
    from django.core.management import call_command

    dispatches = []
    monkeypatch.setattr(
        "endoreg_db.tasks.process_upload_job",
        SimpleNamespace(apply_async=lambda **kwargs: dispatches.append(kwargs["args"])),
    )
    root = (
        file_watcher.INTAKE_REPORT_DIR
        if kind == "report"
        else file_watcher.INTAKE_VIDEO_DIR
    )
    for name in ("first", "renamed"):
        drop = root / (name + suffix)
        drop.write_bytes(
            b"%PDF-1.4\n%%EOF" if kind == "report" else b"watcher video handoff"
        )
        with override_settings(LX_ANNOTATE_DEFAULT_CENTER=command_intake.center_key):
            call_command("run_filewatcher", "--process-existing-once")
        assert not drop.exists()
    job = UploadJob.objects.get(source_center=command_intake)
    assert job.status == UploadJob.Status.PROCESSING, job.error_detail
    assert dispatches == [(str(job.pk),)]
