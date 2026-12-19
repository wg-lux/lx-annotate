from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from queue import Queue
from threading import Event
from time import monotonic, sleep
from typing import cast
from unittest.mock import Mock

import pytest
from django.db import close_old_connections, connections, transaction
from endoreg_db.models import Center, NetworkNode, VideoFile
from endoreg_db.services.hub.outbound_transfer_state import (
    TRANSITION_FIELDS,
    apply_outbound_transfer_event,
)
from endoreg_db.utils.rust_backend import HubTransferEvent
from lx_dtypes.models.contracts.hub_media_envelope import HubMediaEnvelopeReceipt

from lx_annotate.hub import hub_export_state
from lx_annotate.hub.hub_export_contracts import HubExportFailureClass
from lx_annotate.hub.hub_export_state import (
    queue_outbound_job,
    sync_outbound_jobs_for_video,
)
from lx_annotate.hub.hub_export_status import (
    RemoteTransferStatusPayload,
    apply_remote_status,
    mark_outbound_job_failure,
)
from lx_annotate.models import OutboundHubTransferJob
from tests.hub_payload_helpers import hub_transfer_status_payload


def test_api_and_persistence_share_the_failure_enum() -> None:
    assert HubExportFailureClass is OutboundHubTransferJob.FailureClass


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize("completion_first", [True, False])
def test_concurrent_completion_and_failure_preserve_success(
    completion_first: bool,
) -> None:
    center = Center.objects.create(name="Concurrent site", center_key="thread-site")
    hub = NetworkNode.objects.create(
        display_name="Hub",
        node_key="thread-hub",
        role="central_hub",
        base_url="https://hub.example/",
        owning_center=center,
    )
    video = VideoFile.objects.create(
        center=center,
        raw_video_hash="a" * 64,
        processed_video_hash="b" * 64,
    )
    job = OutboundHubTransferJob.objects.create(
        resource_kind="video",
        video_file=video,
        source_center=center,
        target_node=hub,
        transfer_key="thread-transfer",
        local_status="uploading",
    )
    receipt = HubMediaEnvelopeReceipt(
        transfer_key=job.transfer_key,
        source_node_key="thread-source",
        source_center_key=center.center_key,
        target_node_key=hub.node_key,
        resource_kind="video",
        resource_hash=video.raw_video_hash,
        processed_media_hash="b" * 64,
        plaintext_sha256="b" * 64,
        plaintext_size=1,
        recipient_key_id="c" * 64,
        ciphertext_sha256="d" * 64,
        ciphertext_size=1,
        envelope_fingerprint_sha256="e" * 64,
        receiver_transfer_id="thread-receiver",
        processing_decision="skip_processing_preserved_state",
    )
    payload = cast(
        RemoteTransferStatusPayload,
        {
            **hub_transfer_status_payload(
                job=job,
                source_node_key="thread-source",
                remote_transfer_id="thread-receiver",
                transfer_status="applied",
                processing_decision=receipt.processing_decision,
            ),
            "envelope_receipt": receipt.model_dump(mode="json"),
        },
    )
    first_written = Event()
    stale_writer_pid: Queue[int] = Queue()

    def write_status(current: OutboundHubTransferJob, complete: bool) -> None:
        if complete:
            apply_remote_status(
                current,
                payload,
                expected_source_node_key="thread-source",
                validated_receipt=receipt,
            )
        else:
            mark_outbound_job_failure(
                current,
                error_message="delayed network timeout",
                source_node_key="thread-source",
                failure_class=HubExportFailureClass.TRANSIENT_RETRY,
            )

    def first_writer() -> None:
        close_old_connections()
        try:
            with transaction.atomic():
                current = OutboundHubTransferJob.objects.select_for_update().get(
                    pk=job.pk
                )
                write_status(current, completion_first)
                first_written.set()
                pid = stale_writer_pid.get(timeout=10)
                deadline = monotonic() + 10
                with connections["default"].cursor() as cursor:
                    while monotonic() < deadline:
                        cursor.execute(
                            "SELECT pg_backend_pid() = ANY(pg_blocking_pids(%s))",
                            [pid],
                        )
                        if cursor.fetchone()[0]:
                            break
                        sleep(0.01)
                    else:
                        pytest.fail("Second writer never blocked on the first writer")
        finally:
            connections.close_all()

    def second_writer() -> None:
        close_old_connections()
        try:
            assert first_written.wait(10), "First thread did not reach its write"
            stale = OutboundHubTransferJob.objects.get(pk=job.pk)
            assert stale.local_status == "uploading"
            with connections["default"].cursor() as cursor:
                cursor.execute("SELECT pg_backend_pid()")
                stale_writer_pid.put(cursor.fetchone()[0])
            write_status(stale, not completion_first)
        finally:
            connections.close_all()

    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(first_writer)
        second = pool.submit(second_writer)
        first.result(timeout=30)
        second.result(timeout=30)
    job.refresh_from_db()
    assert job.local_status == "completed"
    assert job.failure_class == ""
    assert job.last_error == ""
    assert job.envelope_receipt == receipt.model_dump(mode="json")
    assert job.retry_count == (0 if completion_first else 1)


def _create_outbound_job(prefix: str, local_status: str) -> OutboundHubTransferJob:
    center = Center.objects.create(name=f"{prefix} site", center_key=f"{prefix}-site")
    hub = NetworkNode.objects.create(
        display_name="Hub",
        node_key=f"{prefix}-hub",
        role="central_hub",
        base_url="https://hub.example/",
        owning_center=center,
    )
    video = VideoFile.objects.create(
        center=center,
        raw_video_hash=prefix[0] * 64,
        processed_video_hash="b" * 64,
    )
    return OutboundHubTransferJob.objects.create(
        resource_kind="video",
        video_file=video,
        source_center=center,
        target_node=hub,
        transfer_key=f"{prefix}-transfer",
        local_status=local_status,
    )


@pytest.mark.django_db
@pytest.mark.parametrize(
    "event",
    [
        HubTransferEvent.START_REGISTRATION,
        HubTransferEvent.START_UPLOAD,
        HubTransferEvent.RETRY,
        HubTransferEvent.QUEUE,
    ],
)
def test_stale_worker_cannot_resume_a_transfer_failed_as_ineligible(
    event: HubTransferEvent,
) -> None:
    job = _create_outbound_job("stale", "queued")
    stale = OutboundHubTransferJob.objects.get(pk=job.pk)
    with transaction.atomic():
        assert apply_outbound_transfer_event(job, HubTransferEvent.INELIGIBLE)
        job.save(update_fields=[*TRANSITION_FIELDS])

    with transaction.atomic():
        assert not apply_outbound_transfer_event(stale, event)

    job.refresh_from_db()
    assert (job.local_status, job.failure_class) == (
        "failed",
        HubExportFailureClass.CONFIGURATION_REJECTION,
    )


@pytest.mark.django_db(transaction=True)
def test_ineligibility_sync_cannot_overwrite_concurrent_completion(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    job = _create_outbound_job("race", "uploading")
    completion_written = Event()
    stale_loaded = Event()

    def observe_ineligible(
        stale: OutboundHubTransferJob, event: HubTransferEvent
    ) -> bool:
        assert stale.local_status == "uploading"
        stale_loaded.set()
        return apply_outbound_transfer_event(stale, event)

    monkeypatch.setattr(
        hub_export_state, "apply_outbound_transfer_event", observe_ineligible
    )

    def complete() -> None:
        close_old_connections()
        try:
            with transaction.atomic():
                current = OutboundHubTransferJob.objects.get(pk=job.pk)
                assert apply_outbound_transfer_event(
                    current, HubTransferEvent.ACKNOWLEDGE, remote_status="applied"
                )
                current.save(update_fields=[*TRANSITION_FIELDS])
                completion_written.set()
                assert stale_loaded.wait(10), (
                    "Sync did not load its pre-commit snapshot"
                )
        finally:
            connections.close_all()

    def sync() -> None:
        close_old_connections()
        try:
            video = VideoFile.objects.get(pk=job.video_file_id)
            assert completion_written.wait(10), "Completion did not reach its write"
            assert sync_outbound_jobs_for_video(video) == 0
        finally:
            connections.close_all()

    with ThreadPoolExecutor(max_workers=2) as pool:
        completed = pool.submit(complete)
        synced = pool.submit(sync)
        completed.result(timeout=30)
        synced.result(timeout=30)
    job.refresh_from_db()
    assert (job.local_status, job.failure_class) == ("completed", "")
    assert job.last_error == ""


@pytest.mark.django_db
def test_ignored_ineligibility_preserves_failed_transfer_diagnostics() -> None:
    job = _create_outbound_job("failed", "queued")
    mark_outbound_job_failure(
        job,
        error_message="Hub rejected the transfer identity",
        source_node_key="failed-source",
        failure_class=HubExportFailureClass.INTEGRITY_INCONSISTENCY,
    )
    job.refresh_from_db()
    recorded = (job.last_error, job.failure_class, job.retry_count, job.updated_at)
    assert job.video_file is not None
    assert sync_outbound_jobs_for_video(job.video_file) == 0
    job.refresh_from_db()
    assert (
        job.last_error,
        job.failure_class,
        job.retry_count,
        job.updated_at,
    ) == recorded


@pytest.mark.django_db(transaction=True)
def test_queue_rollback_preserves_mark_and_dispatches_only_committed_retry(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    job = _create_outbound_job("rollback", "marked")
    # Earlier versions stored readiness diagnostics while a job remained marked.
    job.last_error = "not ready for export"
    job.save(update_fields=["last_error"])
    source = NetworkNode.objects.create(
        display_name="Site",
        node_key="rollback-source",
        role="site_node",
        owning_center=job.source_center,
    )
    dispatch = Mock()
    monkeypatch.setattr(
        "lx_annotate.tasks.run_outbound_hub_transfer_job_task.delay", dispatch
    )
    with transaction.atomic():
        assert queue_outbound_job(job)
        assert OutboundHubTransferJob.objects.get(pk=job.pk).local_status == "queued"
        dispatch.assert_not_called()
        transaction.set_rollback(True)
    job.refresh_from_db()
    assert (job.local_status, job.failure_class, job.queued_at) == ("marked", "", None)
    assert job.last_error == "not ready for export"
    dispatch.assert_not_called()
    assert queue_outbound_job(job)
    assert not queue_outbound_job(job)
    dispatch.assert_called_once_with(str(job.pk), source.node_key)
    job.refresh_from_db()
    assert job.last_error == ""
