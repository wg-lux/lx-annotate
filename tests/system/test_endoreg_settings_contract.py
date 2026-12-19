"""Production settings must export every Django setting endoreg_db consumes."""

from __future__ import annotations

import ast
import json
import subprocess
import sys
from importlib.util import find_spec
from pathlib import Path

import pytest

from tests.system.test_production_celery_routing import (
    _production_settings_environment,
)

REPO_ROOT = Path(__file__).resolve().parents[2]

# Reads that are intentionally absent in some or all production deployments.
OPTIONAL_SETTINGS = {
    "ALLOW_INSECURE_PROTECTED_MEDIA": "read only when DEBUG is enabled",
    "CELERY_TASK_ALWAYS_EAGER": "test-only switch; production never runs eagerly",
    "ENDOREG_CENTER_ID": "legacy module constant without a consumer",
    "ENDOREG_REMOTE_PROCESSED_REPORT_PROVIDER": "exported with storage balancing",
    "ENDOREG_REMOTE_PROCESSED_VIDEO_PROVIDER": "exported with storage balancing",
    "LX_ANONYMIZER_REQUIRED_NATIVE_CAPABILITIES": "empty means no extra requirement",
    "OIDC_OP_ISSUER_ENDPOINT": "resolved from the OIDC discovery document",
    "VIDEO_IMPORT_LEASE_SECONDS": "package default with an enforced minimum",
}
# endoreg_db modules that define settings instead of consuming them.
SETTINGS_PACKAGE = Path("config") / "settings"


def _django_settings_names(tree: ast.Module) -> set[str]:
    """Return local names bound to django.conf.settings."""
    return {
        alias.asname or alias.name
        for node in ast.walk(tree)
        if isinstance(node, ast.ImportFrom) and node.module == "django.conf"
        for alias in node.names
        if alias.name == "settings"
    }


def _consumed_settings(source: str) -> set[str]:
    tree = ast.parse(source)
    names = _django_settings_names(tree)
    consumed: set[str] = set()
    for node in ast.walk(tree):
        if (
            isinstance(node, ast.Attribute)
            and isinstance(node.value, ast.Name)
            and node.value.id in names
        ):
            consumed.add(node.attr)
        elif (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Name)
            and node.func.id == "getattr"
            and len(node.args) >= 2
            and isinstance(node.args[0], ast.Name)
            and node.args[0].id in names
            and isinstance(node.args[1], ast.Constant)
            and isinstance(node.args[1].value, str)
        ):
            consumed.add(node.args[1].value)
    return {name for name in consumed if name.isupper()}


def _endoreg_consumed_settings() -> set[str]:
    spec = find_spec("endoreg_db")
    assert spec is not None and spec.origin is not None
    package_root = Path(spec.origin).parent
    consumed: set[str] = set()
    for path in package_root.rglob("*.py"):
        relative = path.relative_to(package_root)
        if relative.is_relative_to(SETTINGS_PACKAGE) or "tests" in relative.parts:
            continue
        source = path.read_text(encoding="utf-8")
        if "django.conf" in source:
            consumed |= _consumed_settings(source)
    return consumed


def _probe(
    tmp_path: Path, code: str, **environment: str
) -> subprocess.CompletedProcess[str]:
    env = _production_settings_environment(tmp_path)
    for name in (
        "OIDC_VERIFY_SSL",
        "ENDOREG_HUB_GATEWAY_REQUIRED",
        "FFMPEG_TRANSCODE_QUALITY_MODE",
        "MODEL_TRAINING_JOB_MODE",
        "REPORT_IMPORT_REQUIRE_NATIVE_SNAPSHOT",
        "WATCHER_CELERY_INLINE_FALLBACK_ENABLED",
    ):
        env.pop(name, None)
    env.update(environment)
    return subprocess.run(
        [sys.executable, "-c", code],
        cwd=REPO_ROOT,
        env=env,
        text=True,
        capture_output=True,
        timeout=60,
        check=False,
    )


GATES_PROBE = """
import json
from django.conf import settings
print(json.dumps({name: getattr(settings, name) for name in (
    "OIDC_VERIFY_SSL",
    "CELERY_REQUIRE_SECURE_TRANSPORT",
    "CELERY_RUNTIME_CONFIG_STRICT",
    "ENDOREG_HUB_GATEWAY_REQUIRED",
    "FFMPEG_TRANSCODE_QUALITY_MODE",
    "MODEL_TRAINING_JOB_MODE",
    "REPORT_IMPORT_REQUIRE_NATIVE_SNAPSHOT",
)}))
"""


def _gates(completed: subprocess.CompletedProcess[str]) -> dict[str, object]:
    assert completed.returncode == 0, completed.stderr
    return json.loads(completed.stdout.strip().splitlines()[-1])


def test_consumer_scan_tracks_only_django_settings() -> None:
    source = (
        "from django.conf import settings as conf\n"
        "from other import settings\n"
        "conf.DIRECT\n"
        "getattr(conf, 'INDIRECT', None)\n"
        "settings.UNRELATED\n"
    )
    assert _consumed_settings(source) == {"DIRECT", "INDIRECT"}


def test_production_exports_every_setting_endoreg_db_consumes(tmp_path: Path) -> None:
    consumed = _endoreg_consumed_settings()
    assert consumed
    completed = _probe(
        tmp_path,
        "import json; from django.conf import settings; "
        "print(json.dumps([n for n in dir(settings) if n.isupper()]))",
    )
    assert completed.returncode == 0, completed.stderr
    exported = set(json.loads(completed.stdout.strip().splitlines()[-1]))

    assert sorted(consumed - exported - OPTIONAL_SETTINGS.keys()) == []


def test_site_node_keeps_role_defaults(tmp_path: Path) -> None:
    assert _gates(_probe(tmp_path, GATES_PROBE)) == {
        "OIDC_VERIFY_SSL": True,
        "CELERY_REQUIRE_SECURE_TRANSPORT": False,
        "CELERY_RUNTIME_CONFIG_STRICT": False,
        "ENDOREG_HUB_GATEWAY_REQUIRED": False,
        "FFMPEG_TRANSCODE_QUALITY_MODE": "balanced",
        "MODEL_TRAINING_JOB_MODE": "celery",
        "REPORT_IMPORT_REQUIRE_NATIVE_SNAPSHOT": True,
    }


def test_central_hub_enables_strict_celery_gates(tmp_path: Path) -> None:
    gates = _gates(
        _probe(
            tmp_path,
            GATES_PROBE,
            ENDOREG_DEPLOYMENT_ROLE="central_hub",
            ENDOREG_HUB_TRANSFER_REQUIRE_MTLS="1",
            ENDOREG_HUB_TRANSFER_MTLS_META_KEY="HTTP_X_CLIENT_VERIFY",
            ENDOREG_HUB_TRANSFER_MTLS_META_VALUE="SUCCESS",
        )
    )
    assert gates["CELERY_RUNTIME_CONFIG_STRICT"] is True
    assert gates["CELERY_REQUIRE_SECURE_TRANSPORT"] is True


def test_configured_gates_reach_django_settings(tmp_path: Path) -> None:
    gates = _gates(
        _probe(
            tmp_path,
            GATES_PROBE,
            CELERY_RUNTIME_CONFIG_STRICT="true",
            CELERY_REQUIRE_SECURE_TRANSPORT="true",
            ENDOREG_HUB_GATEWAY_REQUIRED="true",
            FFMPEG_TRANSCODE_QUALITY_MODE="quality",
            MODEL_TRAINING_JOB_MODE="thread",
            REPORT_IMPORT_REQUIRE_NATIVE_SNAPSHOT="false",
        )
    )
    assert gates["CELERY_RUNTIME_CONFIG_STRICT"] is True
    assert gates["CELERY_REQUIRE_SECURE_TRANSPORT"] is True
    assert gates["ENDOREG_HUB_GATEWAY_REQUIRED"] is True
    assert gates["FFMPEG_TRANSCODE_QUALITY_MODE"] == "quality"
    assert gates["MODEL_TRAINING_JOB_MODE"] == "thread"
    assert gates["REPORT_IMPORT_REQUIRE_NATIVE_SNAPSHOT"] is False


@pytest.mark.parametrize(
    ("name", "value"),
    [
        ("ENFORCE_AUTH", "0"),
        ("ENFORCE_AUTH", "unexpected"),
        ("OIDC_VERIFY_SSL", "false"),
        ("OIDC_VERIFY_SSL", "malformed"),
        ("KEYCLOAK_BASE_URL", "http://localhost"),
        ("OIDC_OP_TOKEN_ENDPOINT", "http://localhost/token"),
        ("OIDC_OP_JWKS_ENDPOINT", "https://user@localhost/keys"),
        ("ENDOREG_HUB_GATEWAY_REQUIRED", "perhaps"),
        ("LX_ANNOTATE_HUB_EXPORT_REQUIRE_MTLS", "treu"),
        ("LX_ANNOTATE_HUB_EXPORT_REQUIRE_MTLS", ""),
        ("ENDOREG_HUB_TRANSFER_REQUIRE_MTLS", "invalid"),
        ("ENDOREG_HUB_TRANSFER_REQUIRE_SECURE_TRANSPORT", " "),
        ("MODEL_TRAINING_JOB_MODE", "unknown"),
        ("WATCHER_CELERY_INLINE_FALLBACK_ENABLED", "true"),
    ],
)
def test_production_rejects_unsafe_gate_values(
    tmp_path: Path, name: str, value: str
) -> None:
    completed = _probe(
        tmp_path, "import lx_annotate.settings.settings_prod", **{name: value}
    )
    assert completed.returncode != 0
    assert name in completed.stderr
