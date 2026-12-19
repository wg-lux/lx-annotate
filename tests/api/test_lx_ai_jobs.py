"""Use the real DRF routes, Django permissions and an isolated Unix socket."""

import json
import socket
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest
from django.contrib.auth.models import Permission, User
from endoreg_db.models import Center, PortalUserInfo
from rest_framework.test import APIClient

from lx_annotate.views import lx_ai_jobs

pytestmark = pytest.mark.django_db


@pytest.fixture
def operator(monkeypatch):
    user = User.objects.create_user(username="training-operator")
    center = Center.objects.create(name="Training center", center_key="training-test")
    PortalUserInfo.objects.create(user=user).centers.add(center)
    user.user_permissions.add(
        *Permission.objects.filter(
            content_type__app_label="endoreg_db",
            codename__in=["add_aimodeltrainingrun", "view_aimodeltrainingrun"],
        )
    )
    client = APIClient()
    client.force_authenticate(user)
    identity = {"center_id": center.pk, "job_id": str(uuid4())}
    path = f"/endoreg-api/settings/application/model_training/lx-ai/{center.pk}/{identity['job_id']}/"
    monkeypatch.setattr(lx_ai_jobs, "_SOCKET", "\0lx-ai-" + uuid4().hex)
    return client, user, path, identity


def test_authorization_and_no_overrides(operator):
    client, user, path, identity = operator
    assert APIClient().get(path).status_code in (401, 403)
    other = path.replace(f"/{identity['center_id']}/", "/999999/")
    assert client.get(other).status_code == client.post(other).status_code == 403
    assert client.post(path, {"image": "unapproved"}, format="json").status_code == 400
    assert client.get(path + "?command=run").status_code == 400
    assert client.delete(path).status_code == 405
    user.user_permissions.clear()
    client.force_authenticate(User.objects.get(pk=user.pk))
    assert client.get(path).status_code == client.post(path).status_code == 403


def test_unavailable_broker_and_csrf(operator):
    client, user, path, _ = operator
    assert client.post(path).status_code == client.get(path).status_code == 503
    browser = APIClient(enforce_csrf_checks=True)
    browser.force_login(user)
    assert browser.post(path).status_code == 403


def test_socket_protocol(operator):
    client, user, path, identity = operator

    def exchange(reply):
        connection, _ = listener.accept()
        with connection, connection.makefile("rb") as stream:
            connection.settimeout(3)
            command = json.loads(stream.readline(1024))
            connection.sendall(reply)
            return command

    with socket.socket(socket.AF_UNIX) as listener, ThreadPoolExecutor(1) as pool:
        listener.settimeout(3)
        listener.bind(lx_ai_jobs._SOCKET)
        listener.listen()
        for action, state, code in [
            ("status", "ready", 200),
            ("submit", "pending", 202),
            ("status", "running", 200),
            ("status", "failed", 200),
            ("submit", "succeeded", 200),
        ]:
            body = {**identity, "state": state}
            receipt = pool.submit(exchange, json.dumps(body).encode() + b"\n")
            response = (client.post if action == "submit" else client.get)(path)
            assert response.status_code == code
            assert response.json() == body
            assert "no-store" in response["Cache-Control"]
            assert receipt.result() == {
                **identity,
                "action": action,
                "actor_id": user.pk,
            }

        for reply, code in [
            (b'{"error":"not_found"}\n', 404),
            (b'{"error":"unavailable"}\n', 503),
            (b"secret diagnostic\n", 503),
            (b"x" * 1025, 503),
            (json.dumps({**identity, "state": "ready"}).encode() + b"\n", 503),
            (
                json.dumps(
                    {**identity, "state": "running", "center_id": 999999}
                ).encode()
                + b"\n",
                503,
            ),
            (
                json.dumps(
                    {**identity, "state": "running", "job_id": str(uuid4())}
                ).encode()
                + b"\n",
                503,
            ),
        ]:
            receipt = pool.submit(exchange, reply)
            response = client.post(path)
            assert response.status_code == code
            assert b"secret" not in response.content
            receipt.result()
