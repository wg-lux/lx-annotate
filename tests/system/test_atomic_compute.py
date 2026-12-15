"""Client contract without a running broker or application database."""

import json
from unittest.mock import patch
from uuid import NAMESPACE_URL, uuid4, uuid5

import pytest

from lx_annotate.atomic_compute import AtomicCompute


@pytest.fixture
def client() -> AtomicCompute:
    return AtomicCompute(
        "compute.test", 6380, ca="/run/ca", cert="/run/cert", key="/run/key"
    )


@pytest.mark.parametrize(
    ("name", "values"),
    [
        ("../bin", []),
        ("a/b", []),
        ("a" * 64, []),
        ("span", [True]),
        ("span", [-1]),
        ("span", [2**64]),
        ("span", [0] * 4097),
        ("span", [2**64 - 1] * 4096),
    ],
)
def test_invalid_work_is_rejected_before_publication(client, name, values):
    with pytest.raises(ValueError):
        client.submit(name, values)


@pytest.mark.parametrize(
    "reply",
    [
        {"status": "done"},
        {"status": "done", "result": True},
        {"status": "done", "result": -1},
        {"status": "retry", "result": 1},
        {"status": "other"},
    ],
)
def test_malformed_receipts_are_not_completion(client, reply):
    with patch.object(client._results, "get", return_value=json.dumps(reply)):
        with pytest.raises(ValueError):
            client.result(uuid4())


def test_absent_receipt_is_not_success(client):
    with patch.object(client._results, "get", return_value=None):
        assert client.result(uuid4()) is None


def test_endpoint_is_not_a_broker_url():
    with pytest.raises(ValueError):
        AtomicCompute(
            "redis://localhost", 6379, ca="/run/ca", cert="/run/cert", key="/run/key"
        )


def test_real_endoreg_inference_dispatches_only_site_followup(settings):
    from endoreg_db.tasks import run_video_temporal_inference_task
    from lx_annotate.tasks import audit_timeline_sample

    settings.LX_ATOMIC_TIMELINE_AUDIT = True
    assert settings.CELERY_TASK_ROUTES[audit_timeline_sample.name]["queue"] == (
        settings.CELERY_MAINTENANCE_QUEUE
    )
    with (
        patch(
            "endoreg_db.services.video_files.temporal_inference.run_video_temporal_inference",
            return_value=True,
        ) as service,
        patch.object(audit_timeline_sample, "apply_async") as publish,
    ):
        result = run_video_temporal_inference_task.apply(
            kwargs={"video_id": 321, "model_meta_id": 987, "history_id": 456},
            throw=True,
        )
        assert result.result is True
        service.assert_called_once()
        audit_id = uuid5(
            NAMESPACE_URL, f"lx_annotate.audit_timeline_sample/{result.id}"
        )
        publish.assert_called_once_with(args=(321,), task_id=str(audit_id), retry=False)


@pytest.mark.parametrize(
    ("name", "state", "result", "enabled", "called"),
    [
        ("endoreg_db.video_temporal_inference", "FAILURE", True, True, False),
        ("endoreg_db.video_temporal_inference", "SUCCESS", False, True, False),
        ("endoreg_db.video_post_validation_rebuild", "SUCCESS", True, True, True),
        (
            "endoreg_db.tasks.video_hls_materialization",
            "SUCCESS",
            {"ok": 1},
            True,
            True,
        ),
        ("endoreg_db.model_training", "SUCCESS", True, True, False),
        ("endoreg_db.video_temporal_inference", "SUCCESS", True, False, False),
        (
            "lx_annotate.backfill_video_timeline",
            "SUCCESS",
            {"counts": {"backfilled": 0}},
            True,
            False,
        ),
        (
            "lx_annotate.backfill_video_timeline",
            "SUCCESS",
            {"counts": {"backfilled": 1}},
            True,
            True,
        ),
    ],
)
def test_site_allowlist(settings, name, state, result, enabled, called):
    from types import SimpleNamespace
    from lx_annotate.tasks import audit_timeline_sample, schedule_timeline_sample

    settings.LX_ATOMIC_TIMELINE_AUDIT = enabled
    with patch.object(audit_timeline_sample, "apply_async") as publish:
        schedule_timeline_sample(
            SimpleNamespace(name=name), state, result, [321, 987], {}
        )
        assert publish.called == called


def test_receipt_poll_reuses_snapshot(settings, client):
    from celery.exceptions import Retry
    from lx_annotate import tasks

    settings.LX_ATOMIC_TIMELINE_AUDIT = True
    job = uuid4()
    audit = tasks.audit_timeline_sample
    with (
        patch.object(AtomicCompute, "from_settings", return_value=client),
        patch.object(tasks, "_timeline_sample", return_value=[-10, 0, 7]) as sample,
        patch.object(client, "submit", return_value=job) as submit,
        patch.object(
            client, "result", side_effect=[None, {"status": "done", "result": 17}]
        ),
        patch.object(audit, "retry", side_effect=Retry) as retry,
    ):
        with pytest.raises(Retry):
            audit.run(321)
        args = retry.call_args.kwargs["args"]
        assert args == (321, str(job), 17)
        assert audit.run(*args) == {"status": "done", "result": 17}
        sample.assert_called_once_with(321)
        submit.assert_called_once_with("timeline_span", [0, 10, 17], request_id=None)


@pytest.mark.parametrize("ticks", [[], [10], [10, None, 12]])
def test_incomplete_sample_stays_local(settings, client, ticks):
    from lx_annotate import tasks

    settings.LX_ATOMIC_TIMELINE_AUDIT = True
    with (
        patch.object(AtomicCompute, "from_settings", return_value=client),
        patch.object(tasks, "_timeline_sample", return_value=ticks),
        patch.object(client, "submit") as submit,
    ):
        assert tasks.audit_timeline_sample.run(321) == {"status": "unresolvable"}
        submit.assert_not_called()


def test_missing_tls_settings_fail_closed(settings):
    from django.core.exceptions import ImproperlyConfigured

    settings.LX_ATOMIC_BROKER = {}
    with pytest.raises(ImproperlyConfigured):
        AtomicCompute.from_settings()


@pytest.mark.django_db
def test_sample_uses_only_selected_video_in_frame_order():
    from endoreg_db.models import Center, Frame, VideoFile
    from lx_annotate.tasks import _timeline_sample

    center = Center.objects.create(name="timing-check")
    video = VideoFile.objects.create(center=center, raw_video_hash="a" * 64)
    other = VideoFile.objects.create(center=center, raw_video_hash="b" * 64)
    Frame.objects.bulk_create(
        [
            Frame(video=video, frame_number=2, presentation_timestamp=300),
            Frame(video=other, frame_number=0, presentation_timestamp=100),
            Frame(video=video, frame_number=1, presentation_timestamp=200),
        ]
    )
    assert _timeline_sample(video.pk) == [200, 300]


@pytest.mark.parametrize("status", ["retry", "unresolvable"])
def test_terminal_receipt_does_not_repeat_work(settings, client, status):
    from lx_annotate.tasks import audit_timeline_sample

    settings.LX_ATOMIC_TIMELINE_AUDIT = True
    with (
        patch.object(AtomicCompute, "from_settings", return_value=client),
        patch.object(client, "result", return_value={"status": status}),
        patch.object(client, "submit") as submit,
    ):
        assert audit_timeline_sample.run(321, str(uuid4()), 17) == {"status": status}
        submit.assert_not_called()


def test_mismatched_span_is_rejected(settings, client):
    from lx_annotate.tasks import audit_timeline_sample

    settings.LX_ATOMIC_TIMELINE_AUDIT = True
    with (
        patch.object(AtomicCompute, "from_settings", return_value=client),
        patch.object(client, "result", return_value={"status": "done", "result": 22}),
        pytest.raises(ValueError, match="does not match"),
    ):
        audit_timeline_sample.run(321, str(uuid4()), 17)


def test_redelivery_reuses_only_identical_compute_receipts(client):
    with patch.object(client._app.amqp, "send_task_message") as send:
        first = client.submit("timeline_span", [0, 10], request_id="same")
        assert first == client.submit("timeline_span", [0, 10], request_id="same")
        message = send.call_args.args[2]
        assert message.headers["id"] == str(first)
        assert message.body[0] == ["timeline_span", [0, 10]]
        assert first != client.submit("timeline_span", [0, 11], request_id="same")
        assert first != client.submit("timeline_span", [0, 10], request_id="other")


def test_training_recovery_uses_site_maintenance_queue(settings):
    job = settings.CELERY_BEAT_SCHEDULE["retry-due-model-training-runs"]
    assert job["task"] == "endoreg_db.retry_due_model_training_runs"
    assert job["options"]["queue"] == settings.CELERY_MAINTENANCE_QUEUE
    assert job["options"]["expires"] < job["schedule"]
