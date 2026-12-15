"""Submit bounded, non-clinical computations without giving the web pod Podman access."""

from __future__ import annotations

import json
import re
import ssl
from pathlib import Path
from typing import TypedDict
from uuid import NAMESPACE_URL, UUID, uuid4, uuid5

from celery import Celery
from kombu import Connection, Producer
from redis import Redis

_QUEUE = "lx.atomic.v1"


class _BrokerTLS(TypedDict):
    ssl_ca_certs: str
    ssl_certfile: str
    ssl_keyfile: str
    ssl_cert_reqs: ssl.VerifyMode
    ssl_check_hostname: bool


class AtomicCompute:
    """One dedicated mTLS broker, independent of the site's normal Celery settings."""

    def __init__(self, host: str, port: int, *, ca: str, cert: str, key: str) -> None:
        if (
            not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9.-]*", host)
            or not 1 <= port <= 65535
        ):
            raise ValueError("Expected a broker hostname and TLS port")
        tls = _BrokerTLS(
            ssl_ca_certs=ca,
            ssl_certfile=cert,
            ssl_keyfile=key,
            ssl_cert_reqs=ssl.CERT_REQUIRED,
            ssl_check_hostname=True,
        )
        self._connection = Connection(f"rediss://{host}:{port}/0", ssl=dict(tls))
        self._results = Redis(host=host, port=port, ssl=True, socket_timeout=5, **tls)
        self._app = Celery("atomic-client", fixups=[], set_as_current=False)

    @classmethod
    def from_settings(cls) -> AtomicCompute:
        from django.conf import settings
        from django.core.exceptions import ImproperlyConfigured

        cfg = settings.LX_ATOMIC_BROKER
        if (
            not cfg.get("host")
            or not cfg.get("port")
            or not all(
                cfg.get(k) and Path(cfg[k]).is_absolute() for k in ("ca", "cert", "key")
            )
        ):
            raise ImproperlyConfigured(
                "Incomplete LX_ATOMIC broker or TLS file settings"
            )
        return cls(
            cfg["host"],
            int(cfg["port"]),
            ca=cfg["ca"],
            cert=cfg["cert"],
            key=cfg["key"],
        )

    def submit(
        self, name: str, values: list[int], *, request_id: str | None = None
    ) -> UUID:
        """Route by registered name. No executable, image, URL or media path is accepted."""
        if not re.fullmatch("[a-z][a-z0-9_]{0,62}", name):
            raise ValueError("Invalid compute task name")
        if (
            not isinstance(values, list)
            or len(values) > 4096
            or not all(type(v) is int and 0 <= v < 2**64 for v in values)
            or len(" ".join(map(str, values))) > 65536
        ):
            raise ValueError("Expected a bounded list of unsigned 64-bit integers")
        # A redelivery can race the first publish. Both use the same SET NX receipt.
        job = (
            uuid5(NAMESPACE_URL, json.dumps([_QUEUE, request_id, name, values]))
            if request_id
            else uuid4()
        )
        message = self._app.amqp.create_task_message(
            str(job),
            _QUEUE,
            args=[name, values],
            argsrepr="(redacted)",
            origin="atomic-client",
            ignore_result=True,
        )
        with self._connection.clone() as connection:
            self._app.amqp.send_task_message(
                Producer(connection),
                _QUEUE,
                message,
                queue=_QUEUE,
                serializer="json",
                delivery_mode=2,
                retry=True,
            )
        return job

    def result(self, job: UUID) -> dict[str, str | int] | None:
        """None indicates an absent or expired receipt. Never interpret absence as success."""
        raw = self._results.get(f"{_QUEUE}:result:{UUID(str(job))}")
        if raw is None:
            return None
        if not isinstance(raw, (str, bytes)):
            raise ValueError("Invalid atomic compute receipt encoding")
        outcome = json.loads(raw)
        if outcome in ({"status": "retry"}, {"status": "unresolvable"}):
            return outcome
        if (
            isinstance(outcome, dict)
            and set(outcome) == {"status", "result"}
            and outcome["status"] == "done"
            and type(outcome["result"]) is int
            and 0 <= outcome["result"] < 2**64
        ):
            return outcome
        raise ValueError("Invalid atomic compute outcome")
