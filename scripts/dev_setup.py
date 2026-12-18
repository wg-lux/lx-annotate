"""Prepare and run the local development stack on loopback with synthetic data.

``setup`` provisions private credentials, PostgreSQL, migrations and catalogue
data. ``start`` does the same, then runs Redis and Django until interrupted.
Existing credentials and databases are reused and never replaced.
"""

from __future__ import annotations

import argparse
import importlib.util
import os
import secrets
import signal
import socket
import subprocess
import sys
from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from importlib.metadata import version
from pathlib import Path
from types import ModuleType
from urllib.parse import urlsplit

import psycopg
from psycopg import sql

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT))

DEV_SETTINGS = "lx_annotate.settings.settings_dev"
LOOPBACK = frozenset({"127.0.0.1", "localhost", "::1"})


class SetupError(RuntimeError):
    """A condition the developer must resolve before setup can continue."""


def _settings_config() -> ModuleType:
    """Load the env-file parser alone.

    Importing the lx_annotate package starts Celery, which loads Django settings
    and fails while the credentials do not exist yet.
    """
    name = "_lx_dev_setup_config"
    spec = importlib.util.spec_from_file_location(
        name, REPO_ROOT / "lx_annotate/settings/config.py"
    )
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


def effective_environment() -> dict[str, str]:
    """Resolve values as development settings do: the env file wins."""
    os.environ["DJANGO_SETTINGS_MODULE"] = DEV_SETTINGS
    config = _settings_config()
    env_file = config.load_runtime_environment(REPO_ROOT)
    file_values = config._parse_env_file(env_file) if env_file.is_file() else {}
    return {**os.environ, **file_values}


def require_local_development(values: Mapping[str, str]) -> None:
    for source in (os.environ, values):
        if source.get("DJANGO_ENV", "development").strip().lower() != "development":
            raise SetupError("DJANGO_ENV must be development.")
    if values.get("DJANGO_DB_HOST") not in LOOPBACK:
        raise SetupError("DJANGO_DB_HOST must be a loopback address.")
    for name in ("DJANGO_DB_PORT", "DJANGO_DB_USER", "DJANGO_DB_NAME"):
        if not values.get(name):
            raise SetupError(f"{name} is not set. Run this through devenv.")


def ensure_credential(name: str, raw_path: str, state: Path, *, create: bool) -> Path:
    """Validate a private credential file, or create a missing managed one."""
    from endoreg_db.config.secret_keyring import read_private_file
    from endoreg_db.utils.file_operations import atomic_write_file

    if not raw_path:
        raise SetupError(f"{name} is not set. Run this through devenv.")
    path = Path(raw_path)
    if os.path.lexists(path):
        try:
            read_private_file(path)
        except (OSError, ValueError):
            raise SetupError(
                f"{name}: {path} must be a regular file you own with mode 0600."
            ) from None
        return path
    if path.parent != state / "secrets":
        raise SetupError(
            f"{name}: {path} does not exist. Create it, or remove the override "
            f"to use {state / 'secrets'}."
        )
    if not create:
        raise SetupError(
            f"{name}: {path} is missing, but a local database exists. "
            "Restore the password file; a new one would not match."
        )
    return atomic_write_file(
        destination=path,
        content=(secrets.token_hex(32).encode("ascii"),),
        file_mode=0o600,
        dir_mode=0o700,
    )


def port_open(host: str, port: int) -> bool:
    try:
        with socket.create_connection((host, port), timeout=1):
            return True
    except OSError:
        return False


@contextmanager
def postgres(values: Mapping[str, str], password: Path, state: Path) -> Iterator[None]:
    """Use the configured server, or run the managed cluster for this context."""
    host, port = values["DJANGO_DB_HOST"], int(values["DJANGO_DB_PORT"])
    if port_open(host, port):
        print(f"Using the PostgreSQL server already running on port {port}.")
        yield
        return

    cluster = state / "postgres"
    if not cluster.exists():
        older = state / "local-postgres"
        if older.exists():
            raise SetupError(
                f"Found an existing cluster at {older}. Start it with pg_ctl, "
                "then run this task again."
            )
        subprocess.run(
            [
                "initdb", "--pgdata", str(cluster),
                "--username", values["DJANGO_DB_USER"],
                "--auth", "scram-sha-256", "--pwfile", str(password),
                "--no-locale", "--encoding", "UTF8",
                "--set", "listen_addresses=127.0.0.1",
                "--set", f"port={port}",
                "--set", "unix_socket_directories=",
            ],
            check=True,
            stdout=subprocess.DEVNULL,
        )  # fmt: skip
    control = ["pg_ctl", "--pgdata", str(cluster), "--wait"]
    log = state / "postgres.log"
    started = subprocess.run(
        [*control, "--log", str(log), "start"], stdout=subprocess.DEVNULL
    )
    if started.returncode:
        raise SetupError(f"PostgreSQL did not start. See {log}.")
    try:
        yield
    finally:
        subprocess.run(
            [*control, "--mode", "fast", "stop"],
            check=True,
            stdout=subprocess.DEVNULL,
        )


def ensure_database(values: Mapping[str, str], password: Path) -> str:
    """Create the configured database if absent and return its stable identity."""
    name = values["DJANGO_DB_NAME"]
    try:
        connection = psycopg.connect(
            host=values["DJANGO_DB_HOST"],
            port=values["DJANGO_DB_PORT"],
            user=values["DJANGO_DB_USER"],
            password=password.read_text(encoding="utf-8").strip(),
            dbname="postgres",
            connect_timeout=5,
            autocommit=True,
        )
    except psycopg.OperationalError:
        raise SetupError(
            f"Cannot log in to PostgreSQL on port {values['DJANGO_DB_PORT']} as "
            f"{values['DJANGO_DB_USER']}. Another server may be using the port, or "
            "DJANGO_DB_PASSWORD_FILE does not match it."
        ) from None
    with connection:
        query = (
            "SELECT s.system_identifier, d.oid FROM pg_control_system() s, "
            "pg_database d WHERE d.datname = %s"
        )
        row = connection.execute(query, (name,)).fetchone()
        if row is None:
            connection.execute(
                sql.SQL("CREATE DATABASE {}").format(sql.Identifier(name))
            )
            row = connection.execute(query, (name,)).fetchone()
    assert row is not None
    return f"{row[0]}:{row[1]}"


def manage(*args: str) -> None:
    subprocess.run([sys.executable, "manage.py", *args], cwd=REPO_ROOT, check=True)


def load_catalogue(identity: str, state: Path) -> None:
    """Load base data once per database and endoreg-db version."""
    from endoreg_db.utils.file_operations import atomic_write_file

    marker = state / "dev-base-data"
    expected = f"{identity}:{version('endoreg-db')}"
    if marker.is_file() and marker.read_text(encoding="utf-8") == expected:
        return
    subprocess.run(
        [
            sys.executable,
            "-c",
            "from lx_annotate.cli import load_base_data; "
            "raise SystemExit(load_base_data())",
        ],
        cwd=REPO_ROOT,
        check=True,
    )
    atomic_write_file(destination=marker, content=(expected.encode("ascii"),))


@contextmanager
def prepared_stack(state: Path) -> Iterator[dict[str, str]]:
    from endoreg_db.utils.file_operations import ensure_directory

    values = effective_environment()
    require_local_development(values)
    static_root = REPO_ROOT / (values.get("DJANGO_STATIC_ROOT") or "staticfiles")
    if not (static_root / ".vite" / "manifest.json").is_file():
        raise SetupError(
            f"No frontend build in {static_root}. Run: devenv tasks run vue:build"
        )
    ensure_directory(state / "redis", dir_mode=0o700)
    if values.get("DJANGO_SECRET_KEY_FILE"):
        ensure_credential(
            "DJANGO_SECRET_KEY_FILE",
            values["DJANGO_SECRET_KEY_FILE"],
            state,
            create=True,
        )
    password = ensure_credential(
        "DJANGO_DB_PASSWORD_FILE",
        values.get("DJANGO_DB_PASSWORD_FILE", ""),
        state,
        create=not (state / "postgres").exists(),
    )
    with postgres(values, password, state):
        identity = ensure_database(values, password)
        manage("migrate", "--noinput")
        load_catalogue(identity, state)
        yield values


def stop(process: subprocess.Popen[bytes]) -> None:
    """Stop a child and its process group, including the Django reloader."""
    try:
        os.killpg(process.pid, signal.SIGTERM)
    except ProcessLookupError:
        return
    try:
        process.wait(timeout=15)
    except subprocess.TimeoutExpired:
        os.killpg(process.pid, signal.SIGKILL)
        process.wait()


@contextmanager
def redis(values: Mapping[str, str], state: Path) -> Iterator[None]:
    broker = urlsplit(values.get("CELERY_BROKER_URL", ""))
    if broker.hostname not in LOOPBACK:
        raise SetupError("CELERY_BROKER_URL must use a loopback address.")
    port = broker.port or 6379
    if port_open(broker.hostname, port):
        print(f"Using the Redis server already running on port {port}.")
        yield
        return
    process = subprocess.Popen(
        [
            "redis-server", "--bind", "127.0.0.1", "--port", str(port),
            "--appendonly", "yes", "--dir", str(state / "redis"),
        ],
        stdout=subprocess.DEVNULL,
        start_new_session=True,
    )  # fmt: skip
    try:
        yield
    finally:
        stop(process)


def serve(values: Mapping[str, str]) -> int:
    """Run Django without login. The address is fixed to loopback on purpose."""
    port = int(values.get("DJANGO_PORT") or 8000)
    if port_open("127.0.0.1", port):
        raise SetupError(f"Port {port} is already in use.")
    print(f"Open http://127.0.0.1:{port}/ (no login, synthetic data only)")
    server = subprocess.Popen(
        [sys.executable, "manage.py", "runserver", f"127.0.0.1:{port}", "--nostatic"],
        cwd=REPO_ROOT,
        env={**os.environ, "ENFORCE_AUTH": "0"},
        start_new_session=True,
    )
    try:
        return server.wait()
    finally:
        stop(server)


def _interrupt(*_: object) -> None:
    raise KeyboardInterrupt


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("setup", "start"))
    command = parser.parse_args().command
    state = Path(os.environ.get("DEVENV_STATE") or REPO_ROOT / ".devenv/state")
    signal.signal(signal.SIGTERM, _interrupt)
    try:
        with prepared_stack(state) as values:
            print("Development setup is ready.")
            if command == "start":
                with redis(values, state):
                    return serve(values)
    except KeyboardInterrupt:
        return 0 if command == "start" else 130
    except SetupError as error:
        print(f"Setup stopped: {error}", file=sys.stderr)
        return 1
    except subprocess.CalledProcessError as error:
        print(f"Setup stopped: a command failed ({error.returncode}).", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
