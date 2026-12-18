"""Standalone acceptance of an immutable loaded Nix image with disposable data."""
from __future__ import annotations

import json
import os
import re
import secrets
import socket
import subprocess
import time
import tomllib
from contextlib import closing
from http.client import HTTPConnection
from pathlib import Path

import pytest

IMAGE = os.environ.get("LX_NIX_IMAGE")
if not IMAGE or not re.fullmatch(r"(?:sha256:)?[0-9a-f]{64}", IMAGE):
    raise pytest.UsageError("LX_NIX_IMAGE must be a full immutable loaded image ID")
ROOT = Path(os.environ["LX_IMAGE_SOURCE"])
PROFILE = os.environ.get("LX_IMAGE_PROFILE", "cpu")
if PROFILE not in {"cpu", "cuda"}:
    raise pytest.UsageError("LX_IMAGE_PROFILE must be cpu or cuda")
DEVICES = ["--device=nvidia.com/gpu=all"] if PROFILE == "cuda" else []


def podman(*arguments, check=True, timeout=120):
    # Use system Podman's libraries rather than those injected by Devenv Python.
    environment = {
        key: value for key, value in os.environ.items() if key != "LD_LIBRARY_PATH"
    }
    result = subprocess.run(
        ["podman", *arguments],
        env=environment,
        check=False,
        capture_output=True,
        text=True,
        timeout=timeout,
    )
    if check:
        assert result.returncode == 0, result.stdout + result.stderr
    return result


def run(*command, check=True):
    return podman(
        "run",
        "--rm",
        "--pull=never",
        "--network=none",
        "--read-only",
        "--cap-drop=ALL",
        "--security-opt=no-new-privileges",
        "--tmpfs=/tmp:rw,noexec,nosuid,size=128m",
        "--tmpfs=/var/lib/lx-annotate:rw,nosuid,mode=1777,size=128m",
        *DEVICES,
        IMAGE,
        *command,
        check=check,
    )


def test_image_uses_nonroot_production_runtime_without_embedded_credentials():
    config = json.loads(podman("image", "inspect", IMAGE).stdout)[0]["Config"]
    assert config["User"] == "10001:10001"
    assert config["Cmd"][0].endswith("/bin/lx-annotate-web")
    assert config["Cmd"][0].startswith("/nix/store/")
    assert config["Labels"]["org.lx-annotate.runtime.profile"] == PROFILE
    environment = dict(item.split("=", 1) for item in config["Env"])
    assert environment["DJANGO_SETTINGS_MODULE"] == "lx_annotate.settings.settings_prod"
    assert not any(
        word in key
        for key in environment
        for word in ("PASSWORD", "SECRET", "MASTER_KEY", "SALT")
    )
    assert run("id", "-u").stdout.strip() == "10001"


def test_installed_artifact_and_kubernetes_commands_are_complete():
    expected = tomllib.loads((ROOT / "pyproject.toml").read_text())["project"][
        "version"
    ]
    result = run(
        "python",
        "-c",
        """
import importlib.metadata as metadata
import json
import shutil
from pathlib import Path
package = metadata.distribution('lx-annotate')
root = Path(package.locate_file('lx_annotate'))
assert str(root).startswith('/nix/store/')
assert (root / 'management/commands/prepare_web_assets.py').is_file()
assert not list(root.rglob('*.sqlite3'))
assert not list(root.rglob('.env*'))
for command in ('python', 'daphne', 'celery', 'ffmpeg', 'ffprobe', 'tesseract'):
    assert shutil.which(command), command
print(json.dumps({'version': package.version}))
""",
    )
    assert json.loads(result.stdout)["version"] == expected
    run("lx-annotate-check-static", "--installed")
    run("sh", "-c", 'lx-annotate-check-static --root "$DJANGO_STATIC_ROOT"')


def test_native_annotation_dependencies_load():
    locked = tomllib.loads((ROOT / "uv.lock").read_text())["package"]
    names = {"numpy", "torch", "torchvision", "torchaudio", "numba", "onnxruntime-gpu"}
    expected = {
        (
            package["name"].removesuffix("-gpu")
            if PROFILE == "cpu"
            else package["name"]
        ): package["version"]
        for package in locked
        if package["name"] in names
    }
    run(
        "python",
        "-c",
        """
import importlib.metadata as metadata
import json
import sys
import subprocess
import tempfile
import numpy as np
import torch
import torchvision
import torchaudio
from torio.utils import ffmpeg_utils
import numba
import cv2
import onnxruntime
for name, version in json.loads(sys.argv[1]).items():
    assert metadata.version(name).split('+')[0] == version, name
gpu = sys.argv[2] == 'cuda'
assert torch.version.cuda == ('12.4' if gpu else None)
assert ffmpeg_utils.get_versions()['libavcodec'][0] == 60
array = np.zeros((2, 2), dtype=np.float32)
assert torch.from_numpy(array).shape == (2, 2)
assert cv2.resize(array, (4, 4)).shape == (4, 4)
assert 'CPUExecutionProvider' in onnxruntime.get_available_providers()
assert torchvision.ops.nms(torch.tensor([[0., 0., 1., 1.]]), torch.tensor([1.]), 0.5).tolist() == [0]
assert numba.njit(lambda value: value + 1)(1) == 2
def check_video(directory, codec, width, height):
    video = f'{directory}/{codec}.mp4'
    subprocess.run(['ffmpeg', '-loglevel', 'error', '-f', 'lavfi', '-i',
                    f'testsrc2=size={width}x{height}:rate=5', '-frames:v', '5', '-c:v', codec,
                    '-pix_fmt', 'yuv420p', video], check=True)
    reader = cv2.VideoCapture(video)
    try:
        for index in range(5):
            ok, frame = reader.read()
            assert ok and frame.shape == (height, width, 3), (codec, index)
            if index == 0:
                first = frame.copy()
        assert not reader.read()[0], codec
        assert not np.array_equal(first, frame), codec
    finally:
        reader.release()

with tempfile.TemporaryDirectory() as directory:
    check_video(directory, 'libx264', 128, 96)
    if gpu:
        assert torch.cuda.is_available(), 'CUDA device/driver is required for GPU acceptance'
        device = torch.device('cuda:0')
        matrix = torch.eye(2, device=device)
        assert torch.equal(matrix @ matrix, matrix)
        assert torchvision.ops.nms(torch.tensor([[0., 0., 1., 1.]], device=device),
                                   torch.tensor([1.], device=device), 0.5).tolist() == [0]
        torch.cuda.synchronize()

        import onnx
        from onnx import helper, TensorProto
        assert 'CUDAExecutionProvider' in onnxruntime.get_available_providers()
        model = helper.make_model(helper.make_graph(
            [helper.make_node('MatMul', ['x', 'y'], ['z'])], 'gpu-acceptance',
            [helper.make_tensor_value_info(name, TensorProto.FLOAT, [2, 2]) for name in ('x', 'y')],
            [helper.make_tensor_value_info('z', TensorProto.FLOAT, [2, 2])]),
            opset_imports=[helper.make_opsetid('', 17)], ir_version=10)
        options = onnxruntime.SessionOptions()
        options.add_session_config_entry('session.disable_cpu_ep_fallback', '1')
        options.enable_profiling = True
        options.profile_file_prefix = directory + '/onnx-profile'
        session = onnxruntime.InferenceSession(model.SerializeToString(), sess_options=options,
                                               providers=['CUDAExecutionProvider'])
        assert session.get_providers()[0] == 'CUDAExecutionProvider'
        eye = np.eye(2, dtype=np.float32)
        assert np.array_equal(session.run(None, {'x': eye, 'y': eye})[0], eye)
        with open(session.end_profiling()) as stream:
            providers = [event['args']['provider'] for event in json.load(stream)
                         if event.get('cat') == 'Node' and 'provider' in event.get('args', {})]
        assert providers and set(providers) == {'CUDAExecutionProvider'}, providers

        check_video(directory, 'h264_nvenc', 256, 256)
""",
        json.dumps(expected),
        PROFILE,
    )


def test_default_startup_fails_without_production_configuration():
    result = run(check=False)
    assert result.returncode != 0
    # A missing library is not an acceptable substitute for configuration checks.
    output = result.stdout + result.stderr
    assert any(
        message in output
        for message in (
            "LX_RUNTIME_ROOT must be an absolute filesystem path in production",
            "DJANGO_SECRET_KEY",
            "DJANGO_SALT",
        )
    )
    assert "ModuleNotFoundError" not in output


def test_production_web_starts_against_disposable_postgresql(tmp_path, postgresql_proc):
    """Migrate and start the real image; never contact clinical services or data."""
    import base64

    import psycopg
    from endoreg_db.utils.file_operations import atomic_write_file, ensure_directory
    from psycopg import sql

    assert postgresql_proc.host in {"127.0.0.1", "localhost", "::1"}
    database = "lx_image_smoke_" + secrets.token_hex(6)
    containers = [database + suffix for suffix in ("_bootstrap", "_migrate", "_web")]
    runtime = ensure_directory(tmp_path / "runtime")
    secret_root = ensure_directory(tmp_path / "secrets")
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        web_port = listener.getsockname()[1]
    environment = {
        "LX_RUNTIME_ROOT": "/runtime",
        "DJANGO_HOST": "127.0.0.1",
        "DJANGO_PORT": str(web_port),
        "DJANGO_ALLOWED_HOSTS": "127.0.0.1",
        "DJANGO_CSRF_TRUSTED_ORIGINS": "https://127.0.0.1",
        "DJANGO_CORS_ALLOWED_ORIGINS": "https://127.0.0.1",
        "DJANGO_DB_HOST": postgresql_proc.host,
        "DJANGO_DB_PORT": str(postgresql_proc.port),
        "DJANGO_DB_USER": postgresql_proc.user,
        "DJANGO_DB_NAME": database,
        "DJANGO_DB_SSLMODE": "disable",  # Disposable loopback PostgreSQL only.
        "ENDOREG_DEPLOYMENT_ROLE": "standalone",
        "ENFORCE_AUTH": "1",
        "NGINX_PROTECTED_MEDIA_URL": "/protected_media/",
        "KEYCLOAK_BASE_URL": "https://127.0.0.1:1",
        "DJANGO_KEYCLOAK_SERVER_URL": "https://127.0.0.1:1",
        "OIDC_VERIFY_SSL": "true",
    }
    for variable in (
        "DJANGO_SECRET_KEY",
        "DJANGO_DB_PASSWORD",
        "DJANGO_KEYCLOAK_CLIENT_SECRET",
        "DJANGO_SALT",
        "LX_ANNOTATE_MASTER_KEY",
    ):
        value = secrets.token_hex(32)
        if variable == "DJANGO_DB_PASSWORD":
            value = postgresql_proc.password or value
        if variable == "LX_ANNOTATE_MASTER_KEY":
            value = base64.urlsafe_b64encode(secrets.token_bytes(32)).decode()
        atomic_write_file(
            destination=secret_root / variable,
            content=(value.encode(),),
            file_mode=0o600,
        )
        environment[variable + "_FILE"] = "/run/image-secrets/" + variable
    arguments = [
        *DEVICES,
        "--pull=never",
        "--network=host",
        "--read-only",
        "--cap-drop=ALL",
        "--security-opt=no-new-privileges",
        "--userns=keep-id:uid=10001,gid=10001",
        "--tmpfs=/tmp:rw,noexec,nosuid,size=128m",
        "--tmpfs=/var/lib/lx-annotate:rw,nosuid,mode=1777,size=128m",
        "-v",
        f"{runtime}:/runtime:rw",
        "-v",
        f"{secret_root}:/run/image-secrets:ro",
    ]
    for name, value in environment.items():
        arguments.extend(["-e", f"{name}={value}"])

    with psycopg.connect(
        host=postgresql_proc.host,
        port=postgresql_proc.port,
        user=postgresql_proc.user,
        password=postgresql_proc.password,
        dbname="postgres",
        autocommit=True,
    ) as connection:
        connection.execute(
            sql.SQL("CREATE DATABASE {}").format(sql.Identifier(database))
        )
        try:
            podman(
                "run",
                "--rm",
                "--name",
                containers[0],
                *arguments,
                IMAGE,
                "python",
                "-c",
                "from endoreg_db.utils.paths import get_runtime_paths; "
                "get_runtime_paths().ensure_directories()",
            )
            podman(
                "run",
                "--rm",
                "--name",
                containers[1],
                *arguments,
                IMAGE,
                "lx-annotate-migrate",
                timeout=300,
            )
            podman(
                "run",
                "--rm",
                "--name",
                containers[1],
                *arguments,
                "-e",
                "DJANGO_STATIC_ROOT=/runtime/prepared-static",
                IMAGE,
                "sh",
                "-c",
                "python -m django prepare_web_assets && "
                'lx-annotate-check-static --root "$DJANGO_STATIC_ROOT"',
            )
            container = podman(
                "run",
                "-d",
                "--name",
                containers[2],
                *arguments,
                IMAGE,
            ).stdout.strip()
            deadline = time.monotonic() + 60
            while True:
                try:
                    with closing(
                        HTTPConnection("127.0.0.1", web_port, timeout=2)
                    ) as http:
                        http.request("GET", "/")
                        response = http.getresponse()
                        assert response.status == 301
                        assert response.getheader("Location").startswith(
                            "https://127.0.0.1"
                        )
                    break
                except (ConnectionError, TimeoutError):
                    state = podman(
                        "inspect", "--format", "{{.State.Running}}", container
                    )
                    if state.stdout.strip() != "true" or time.monotonic() >= deadline:
                        logs = podman("logs", container)
                        pytest.fail(logs.stdout + logs.stderr)
                    time.sleep(0.5)
            with closing(HTTPConnection("127.0.0.1", web_port, timeout=30)) as http:
                http.request("GET", "/", headers={"X-Forwarded-Proto": "https"})
                response = http.getresponse()
                assert response.status == 302
                assert response.getheader("Location").startswith("/oidc/authenticate/")
            with closing(HTTPConnection("127.0.0.1", web_port, timeout=30)) as http:
                http.request(
                    "GET",
                    "/static/silent-check-sso.html",
                    headers={"X-Forwarded-Proto": "https"},
                )
                response = http.getresponse()
                assert response.status == 200
                assert b"postMessage" in response.read()
        finally:
            try:
                # Named containers also allow cleanup if a command times out.
                podman("rm", "--force", "--ignore", *containers)
            finally:
                connection.execute(
                    sql.SQL("DROP DATABASE {} WITH (FORCE)").format(
                        sql.Identifier(database)
                    )
                )
