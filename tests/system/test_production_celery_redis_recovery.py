"""Real broker/worker recovery; media/DB convergence is a separate acceptance gate.

Run with the installed release dependencies and redis-server on PATH. CI
provisions and checks that executable before invoking this integration lane.
No broker,
database, media, or credentials from a deployed host are used. The production
visibility window stays intact; only an isolated Redis reservation is aged.
"""

from __future__ import annotations

import os
import shutil
import signal
import subprocess
import sys
import textwrap
import time
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

import pytest
import redis

from tests.system.test_production_celery_routing import (
    REPO_ROOT,
    _production_settings_environment,
)


@contextmanager
def _redis_socket(tmp_path: Path) -> Iterator[Path]:
    executable = shutil.which("redis-server")
    if executable is None:
        message = "This integration lane requires redis-server on PATH"
        pytest.skip(message)
    socket = tmp_path / "redis.sock"
    client = redis.Redis(unix_socket_path=str(socket))
    if not isinstance(executable, str):
        raise TypeError()
    server = subprocess.Popen(
        [
            executable,
            "--port",
            "0",
            "--unixsocket",
            str(socket),
            "--unixsocketperm",
            "700",
            "--save",
            "",
            "--appendonly",
            "no",
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        text=True,
    )
    try:
        deadline = time.monotonic() + 10
        while True:
            try:
                if client.ping():
                    break
            except redis.ConnectionError:
                pass
            if server.poll() is not None or time.monotonic() >= deadline:
                pytest.fail("Disposable Redis did not become ready")
            time.sleep(0.05)

        yield socket
    finally:
        client.close()
        server.terminate()
        try:
            server.communicate(timeout=10)
        except subprocess.TimeoutExpired:
            server.kill()
            server.communicate(timeout=10)


@contextmanager
def isolated_celery_broker(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> Iterator[Path]:
    """Keep in-process Celery producers and workers on disposable Redis."""
    with _redis_socket(tmp_path) as socket, monkeypatch.context() as env:
        broker = f"redis+socket://{socket}?virtual_host=0"
        for key in (
            "CELERY_BROKER_URL",
            "CELERY_BROKER_READ_URL",
            "CELERY_BROKER_WRITE_URL",
        ):
            env.setenv(key, broker)
        env.setenv("CELERY_RESULT_BACKEND", "cache+memory://")
        env.delenv("TEST_BROKER", raising=False)
        yield socket


@pytest.mark.integration
def test_legacy_backlog_survives_current_queue_drain(tmp_path: Path) -> None:
    """Only acknowledge synthetic messages on the isolated broker."""
    with _redis_socket(tmp_path) as socket:
        env = _production_settings_environment(tmp_path)
        env["CELERY_BROKER_URL"] = f"redis+socket://{socket}?virtual_host=0"
        probe = textwrap.dedent(
            """
            import os
            from celery import Celery
            from celery.contrib.testing.worker import start_worker
            from kombu import Queue
            from scripts.check_queue_retirement import check
            from lx_annotate.celery import app

            broker = os.environ["CELERY_BROKER_URL"]
            assert app.conf.broker_url == broker
            retired = "frame_extraction"
            previous = "endoreg_db.frame_extraction_request"
            current = "endoreg_db.video_post_validation_rebuild"
            assert retired not in app.amqp.queues
            legacy = Celery("legacy", broker=broker, set_as_current=False)
            legacy.conf.task_queues = (Queue(retired, routing_key=retired),)
            legacy.send_task(previous, queue=retired, priority=3)
            app.send_task(current)
            with app.connection_for_read() as connection:
                with connection.SimpleQueue(app.amqp.queues["ffmpeg_media"]) as active:
                    message = active.get(block=False)
                    assert message.headers["task"] == current
                    message.ack()
                expected = {"audit@localhost"}
                assert check(expected) == 1  # Priority 3 remains ready.
                with connection.SimpleQueue(legacy.amqp.queues[retired]) as old:
                    message = old.get(block=False)
                    assert message.headers["task"] == previous
                    assert check(expected) == 1  # Only the reservation remains.
                    message.ack()
            assert check(expected) == 2  # No responding worker.
            app.amqp.queues.add(legacy.amqp.queues[retired])
            for queue, status in (("ffmpeg_media", 0), (retired, 1)):
                with start_worker(app, hostname="audit@localhost", queues=[queue],
                                  pool="prefork", max_tasks_per_child=1,
                                  shutdown_timeout=20, perform_ping_check=False):
                    assert check(expected) == status
            """
        )
        subprocess.run(
            [sys.executable, "-c", probe],
            env=env,
            cwd=REPO_ROOT,
            check=True,
            timeout=90,
        )
        with redis.Redis(unix_socket_path=str(socket)) as client:
            # Redis removes empty lists, including each priority bucket.
            for queue in ("ffmpeg_media", "frame_extraction"):
                assert not list(client.scan_iter(match=f"{queue}*"))
            assert client.hlen("unacked") == client.zcard("unacked_index") == 0
    failed = subprocess.run(
        [sys.executable, "-m", "scripts.check_queue_retirement", "audit@localhost"],
        env=env,
        cwd=REPO_ROOT,
        capture_output=True,
        timeout=30,
    )
    assert failed.returncode == 2
    assert b"Incomplete worker or broker visibility" in failed.stderr


@pytest.mark.integration
def test_production_hls_real_redis_worker_loss_and_visibility(tmp_path: Path) -> None:
    with _redis_socket(tmp_path) as socket:
        broker = f"redis+socket://{socket}?virtual_host=0"
        env = _production_settings_environment(tmp_path)
        env["CELERY_BROKER_URL"] = broker
        env["RECOVERY_TEST_REDIS_SOCKET"] = str(socket)
        probe = textwrap.dedent(
            r"""
            import base64
            import hashlib
            import importlib
            import importlib.metadata
            import json
            import os
            from pathlib import Path
            import signal
            import time

            import django
            import redis
            django.setup()
            from celery.contrib.testing.worker import start_worker
            from celery.signals import task_failure, task_prerun
            from lx_annotate.celery import app

            app.loader.import_default_modules()
            name = "endoreg_db.tasks.video_hls_materialization"
            task = app.tasks[name]
            assert task.acks_late and task.reject_on_worker_lost
            assert task.time_limit < app.conf.visibility_timeout
            assert app.conf.visibility_timeout == 93600
            assert app.conf.broker_transport_options["visibility_timeout"] == 93600

            # Verify the actual imported module against installed wheel RECORD,
            # so an unrecorded site-packages hotfix cannot pass as a release.
            for package, modules in (
                ("endoreg-db", (
                    "endoreg_db.tasks", "endoreg_db.services.streaming.hls_media",
                    "endoreg_db.import_files.file_storage.state_management",
                    "endoreg_db.services.hub.ingest")),
                ("lx-dtypes", ("lx_dtypes.models.contracts.video_segments",)),
            ):
                distribution = importlib.metadata.distribution(package)
                for module_name in modules:
                    module = importlib.import_module(module_name)
                    module_path = Path(module.__file__).resolve()
                    records = [p for p in (distribution.files or ())
                               if Path(distribution.locate_file(p)).resolve() == module_path]
                    assert len(records) == 1, (
                        f"Release attestation requires one wheel RECORD entry for {module_name} "
                        f"at {module_path}; found {len(records)}. Install the release wheels "
                        "instead of editable source checkouts before running this lane."
                    )
                    record = records[0]
                    assert Path(distribution.locate_file(record)).resolve() == module_path
                    digest = hashlib.sha256(module_path.read_bytes()).digest()
                    assert record.hash and record.hash.mode == "sha256"
                    assert base64.urlsafe_b64encode(digest).rstrip(b"=").decode() == record.hash.value, module_name
                    print(json.dumps({"event": "installed_module_attestation",
                        "package": package, "version": distribution.version, "module": str(module_path),
                        "module_sha256": digest.hex(),
                        "record_sha256": hashlib.sha256(distribution.read_text("RECORD").encode()).hexdigest(),
                        "celery": importlib.metadata.version("celery"),
                        "kombu": importlib.metadata.version("kombu")}), flush=True)

            client = redis.Redis(unix_socket_path=os.environ["RECOVERY_TEST_REDIS_SOCKET"])
            # Observe genuine Celery failure signals in Redis; production has
            # no result backend, and this test preserves that configuration.
            queue = "ffmpeg_media"
            routed = app.amqp.router.route({}, name, args=(1,), kwargs={})
            assert routed["queue"].name == queue

            # Publish the real task implicitly and reserve through real Kombu.
            # No worker runs yet, so this cannot touch application data.
            task.apply_async(args=(1,))
            with app.connection_for_read() as connection:
                channel = connection.channel()
                message = channel.basic_get(queue)
                assert message is not None
                tag = message.delivery_tag
                qos = channel.qos
                assert client.zscore(qos.unacked_index_key, tag) is not None
                qos.restore_visible(interval=1)
                assert channel.basic_get(queue) is None, "Unexpired work was redelivered"
                client.zadd(qos.unacked_index_key, {tag: time.time() - 93601})
                qos.restore_visible(interval=1)
                restored = channel.basic_get(queue)
                assert restored is not None
                assert restored.headers["redelivered"] is True
                restored.ack()
                assert client.zcard(qos.unacked_index_key) == 0

            # Kill the real prefork child at task entry once. The replacement
            # executes the unchanged HLS task, which rejects missing reservation
            # identity before accessing media or the database.
            def inject_loss(sender=None, task_id=None, **kwargs):
                if sender.name != name:
                    return
                observer = redis.Redis(unix_socket_path=os.environ["RECOVERY_TEST_REDIS_SOCKET"])
                observer.rpush("attempts:" + task_id,
                    json.dumps(sender.request.delivery_info))
                if observer.set("injected-loss", task_id, nx=True):
                    os.kill(os.getpid(), signal.SIGKILL)

            def record_failure(sender=None, task_id=None, exception=None, **kwargs):
                if sender.name == name:
                    observer = redis.Redis(unix_socket_path=os.environ["RECOVERY_TEST_REDIS_SOCKET"])
                    observer.set("failure:" + task_id, json.dumps({
                        "type": type(exception).__name__, "message": str(exception)}))

            task_prerun.connect(inject_loss, weak=False)
            task_failure.connect(record_failure, weak=False)
            try:
                with start_worker(app, pool="prefork", concurrency=1,
                                  max_tasks_per_child=1, queues=[queue], perform_ping_check=False,
                                  shutdown_timeout=20, loglevel="ERROR"):
                    implicit = task.apply_async(args=(1,))
                    explicit = task.apply_async(args=(1,), queue=queue, routing_key=queue)
                    for result in (implicit, explicit):
                        deadline = time.monotonic() + 60
                        while not client.exists("failure:" + result.id):
                            assert time.monotonic() < deadline, "No terminal HLS failure reported"
                            time.sleep(0.1)
                        failure = json.loads(client.get("failure:" + result.id))
                        assert failure["type"] == "ValueError", failure
                        assert "durable reservation identity" in failure["message"]
                    attempts = [json.loads(value) for value in client.lrange("attempts:" + implicit.id, 0, -1)]
                    assert len(attempts) == 2, attempts
                    assert attempts[0]["routing_key"] == queue
                    assert attempts[1]["redelivered"] is True
                    assert client.llen("attempts:" + explicit.id) == 1
                # A fresh worker must not repeat terminally failed/ACKed work.
                with start_worker(app, pool="prefork", concurrency=1,
                                  max_tasks_per_child=1, queues=[queue], perform_ping_check=False,
                                  shutdown_timeout=20, loglevel="ERROR"):
                    time.sleep(2)
                assert client.llen("attempts:" + implicit.id) == 2
                assert client.llen("attempts:" + explicit.id) == 1
                assert client.zcard("unacked_index") == 0
                assert client.llen(queue) == 0
            finally:
                task_prerun.disconnect(inject_loss)
                task_failure.disconnect(record_failure)
            print("Real Redis visibility, worker-loss redelivery, terminal failure and restart checks passed", flush=True)
            """,
        )
        process = subprocess.Popen(
            [sys.executable, "-c", probe],
            cwd=REPO_ROOT,
            env=env,
            text=True,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            start_new_session=True,
        )
        try:
            stdout, stderr = process.communicate(timeout=150)
        finally:
            # Bound the entire worker process group even when the probe hangs
            # or fails inside startup; do not leave disposable workers behind.
            try:
                os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            process.communicate(timeout=10)
        assert process.returncode == 0, (
            f"Redis recovery probe failed.\n{stdout}\n{stderr}"
        )
        print(stdout)


@pytest.mark.integration
@pytest.mark.django_db(transaction=True)
def test_operator_receipt_survives_broker_loss_and_publisher_crash(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from multiprocessing import get_context

    from celery import Celery, current_app
    from celery.signals import after_task_publish
    from django.db import connections
    from django.test import override_settings
    from endoreg_db.models import (
        StorageOperatorDispatchReceipt,
        StorageReconciliationRun,
    )
    from endoreg_db.models.hub.storage_balancing import StorageOperatorAction
    from endoreg_db.services.hub.storage_operator_control import (
        StorageManualActionRequest,
        request_manual_storage_action,
    )
    from kombu.exceptions import OperationalError

    from lx_annotate import tasks
    from lx_annotate.hub.storage_balance_worker import StorageBalancingRuntimeConfig
    from lx_annotate.hub.storage_reconciliation import (
        _persist_unreachable_page,
        _reconciliation_policy,
    )

    receipt = request_manual_storage_action(
        request=StorageManualActionRequest(
            action=StorageOperatorAction.RECONCILE,
            actor="django-user:17:storage-operator",
            reason="Check inventory",
            idempotency_key="redis-dispatch-recovery",
        ),
    )
    key = str(receipt.pk)
    rows = StorageOperatorDispatchReceipt.objects.filter(operator_receipt_id=receipt.pk)
    broker = f"redis+socket://{tmp_path / 'redis.sock'}?virtual_host=0"
    for setting in (
        "CELERY_BROKER_URL",
        "CELERY_BROKER_READ_URL",
        "CELERY_BROKER_WRITE_URL",
    ):
        monkeypatch.setenv(setting, broker)
    previous = current_app._get_current_object()
    app = Celery("operator-recovery", broker=broker)
    app.conf.update(task_publish_retry=False, broker_pool_limit=0)
    dispatch = tasks.dispatch_storage_operator_control_receipt_task
    reconcile = tasks.reconcile_storage_inventories_task
    recover = tasks.dispatch_pending_storage_operator_controls_task

    def crash_after_send(sender=None, **kwargs):
        if sender == reconcile.name:
            os.kill(os.getpid(), signal.SIGKILL)

    def publish_then_die() -> None:
        after_task_publish.connect(crash_after_send, weak=False)
        dispatch.run(key)

    try:
        assert dispatch.app is app and reconcile.app is app
        with override_settings(ENDOREG_ENABLE_STORAGE_BALANCING=False):
            assert not dispatch.run(key)
            assert not rows.exists()
        with override_settings(ENDOREG_ENABLE_STORAGE_BALANCING=True):
            # The socket does not exist until the private Redis instance starts.
            with pytest.raises(OperationalError):
                dispatch.run(key)
            pending = rows.get()
            assert pending.status == pending.Status.PENDING
            assert pending.last_error and pending.attempt_count == 1
            connections.close_all()
            with _redis_socket(tmp_path):
                publisher = get_context("fork").Process(target=publish_then_die)
                publisher.start()
                publisher.join(timeout=15)
                if publisher.is_alive():
                    publisher.kill()
                    publisher.join()
                    pytest.fail("The publisher never reached the post-send signal")
                assert publisher.exitcode == -signal.SIGKILL
                assert rows.get().status == pending.Status.PENDING

                # Consume the real messages in order without contacting storage nodes.
                with app.connection_for_read() as connection:
                    channel = connection.channel()

                    def consume(task):
                        message = channel.basic_get(app.conf.task_default_queue)
                        assert message.headers["task"] == task.name
                        args, kwargs, _ = message.decode()
                        assert args == [key] and kwargs == {}
                        message.ack()
                        return args

                    (first,) = consume(reconcile)
                    assert recover.run() == 1
                    assert dispatch.run(*consume(dispatch))
                    (replay,) = consume(reconcile)
                    assert recover.run() == 0
                    assert not dispatch.run(key)
                    assert channel.basic_get(app.conf.task_default_queue) is None
                # Persist the same unavailable-node observation from both deliveries.
                policy = _reconciliation_policy(
                    StorageBalancingRuntimeConfig(
                        policy_version="redis-replay-v1",
                        telemetry_max_age_seconds=120,
                        safety_margin_bytes=1,
                        reservation_ttl_seconds=60,
                        capacity_pressure_basis_points=9000,
                        capacity_target_basis_points=8000,
                        minimum_filesystem_headroom_bytes=1,
                        max_work_items=1,
                    )
                )
                for run_key in (first, replay):
                    _persist_unreachable_page(
                        storage_node_id=1,
                        run_key=run_key,
                        node_key="synthetic-unreachable",
                        resume_cursor="",
                        error_type="TimeoutError",
                        policy=policy,
                    )
                assert (
                    StorageReconciliationRun.objects.filter(
                        policy_version=policy.version,
                    ).count()
                    == 1
                )
                final = rows.get()
                assert final.status == final.Status.DISPATCHED
                assert final.dispatched_at and not final.last_error
                assert final.attempt_count == 2
    finally:
        app.close()
        previous.set_current()
