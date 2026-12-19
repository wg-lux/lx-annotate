from __future__ import annotations

import json
import os
import subprocess
import sys
import tomllib
from collections.abc import Sequence
from importlib.metadata import distribution
from pathlib import Path

import pytest
from packaging.requirements import Requirement

REPO_ROOT = Path(__file__).resolve().parents[2]


def test_release_version_has_one_repository_policy() -> None:
    pyproject = tomllib.loads((REPO_ROOT / "pyproject.toml").read_text())
    frontend_package = json.loads(
        (REPO_ROOT / "frontend" / "package.json").read_text(encoding="utf-8"),
    )
    frontend_lock = json.loads(
        (REPO_ROOT / "frontend" / "package-lock.json").read_text(encoding="utf-8"),
    )

    release_version = pyproject["project"]["version"]
    assert frontend_package["version"] == release_version
    assert frontend_lock["version"] == release_version
    assert frontend_lock["packages"][""]["version"] == release_version


EXPECTED_SCRIPTS = {
    "lx-annotate-check-static": "lx_annotate_assets:main",
    "lx-annotate-web": "lx_annotate.cli:web",
    "lx-annotate-server": "lx_annotate.cli:web",
    "lx-annotate-manage": "lx_annotate.cli:manage",
    "lx-annotate-migrate": "lx_annotate.cli:migrate",
    "lx-annotate-load-base-data": "lx_annotate.cli:load_base_data",
    "lx-annotate-worker": "lx_annotate.cli:worker",
    "lx-annotate-celery": "lx_annotate.cli:celery",
    "lx-annotate-watch": "lx_annotate.cli:watch",
    "lx-annotate-export-frames": "lx_annotate.cli:export_frames",
    "lx-annotate-import-sap": "lx_annotate.cli:import_sap",
    "lx-annotate-recover-data": "lx_annotate.cli:recover_data",
    "lx-annotate-provision-hub-nodes": "lx_annotate.cli:provision_hub_nodes",
    "lx-annotate-storage-relief": "lx_annotate.cli:storage_relief",
    "lx-annotate-acceptance": "lx_annotate.cli:acceptance",
}


def test_python_wheel_exposes_runtime_console_scripts():
    pyproject = tomllib.loads((REPO_ROOT / "pyproject.toml").read_text())

    assert pyproject["project"]["scripts"].items() >= EXPECTED_SCRIPTS.items()
    assert "lx-annotate-bootstrap-terminology" not in pyproject["project"]["scripts"]


def test_cli_entrypoints_keep_luxnix_compatibility_aliases():
    from lx_annotate import cli

    assert cli._normalise_worker_args(["--queue=inference"]) == ["--queues=inference"]
    assert cli._normalise_worker_args(["--queue", "maintenance,default"]) == [
        "--queues",
        "maintenance,default",
    ]
    assert cli._normalise_watch_args(["--once", "--log-level", "INFO"]) == [
        "--process-existing-once",
        "--log-level",
        "INFO",
    ]


def test_export_frames_delegates_default_output_directory_to_command(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
):
    from lx_annotate import cli

    output_dir = tmp_path / "export" / "frames"
    monkeypatch.setenv("LX_ANNOTATE_EXPORT_FRAMES_OUTPUT_DIR", str(output_dir))
    manage_calls: list[list[str]] = []

    def record_manage_call(args: Sequence[str]) -> int:
        manage_calls.append(list(args))
        return 0

    monkeypatch.setattr(
        cli,
        "manage",
        record_manage_call,
    )

    assert cli.export_frames(["--limit", "1"]) == 0

    assert manage_calls == [
        [
            "export_frame_annot",
            "--output-dir",
            str(output_dir),
            "--limit",
            "1",
        ],
    ]
    assert not output_dir.exists()


def test_export_frames_preserves_explicit_output_path(
    monkeypatch: pytest.MonkeyPatch,
):
    from lx_annotate import cli

    manage_calls: list[list[str]] = []

    def record_manage_call(args: Sequence[str]) -> int:
        manage_calls.append(list(args))
        return 0

    monkeypatch.setattr(
        cli,
        "manage",
        record_manage_call,
    )

    assert cli.export_frames(["--output-path=annotations.json"]) == 0
    assert manage_calls == [["export_frame_annot", "--output-path=annotations.json"]]


def test_application_filesystem_mutations_do_not_bypass_canonical_boundary():
    production_sources = (
        REPO_ROOT / "lx_annotate" / "cli.py",
        REPO_ROOT / "lx_annotate" / "services" / "runtime_recovery.py",
        REPO_ROOT / "lx_annotate" / "settings" / "settings_base.py",
    )

    for source_path in production_sources:
        source = source_path.read_text(encoding="utf-8")
        assert "os.makedirs(" not in source
        assert ".mkdir(" not in source


@pytest.mark.parametrize(
    ("function_name", "management_command"),
    [
        ("recover_data", "recover_runtime_data"),
        ("provision_hub_nodes", "provision_hub_nodes"),
        ("storage_relief", "emergency_storage_relief"),
        ("acceptance", "runtime_acceptance"),
    ],
)
def test_operational_entrypoints_delegate_to_management_commands(
    monkeypatch: pytest.MonkeyPatch,
    function_name: str,
    management_command: str,
):
    from lx_annotate import cli

    manage_calls: list[list[str]] = []

    def record_manage_call(args: Sequence[str]) -> int:
        manage_calls.append(list(args))
        return 0

    monkeypatch.setattr(
        cli,
        "manage",
        record_manage_call,
    )

    assert getattr(cli, function_name)(["--example"]) == 0
    assert manage_calls == [[management_command, "--example"]]


@pytest.mark.parametrize(
    "arguments",
    [[], ["--verify"], ["--module-version", "1.0.0", "--reconcile-legacy"]],
)
def test_base_data_entrypoint_selects_v2_and_preserves_explicit_arguments(
    monkeypatch: pytest.MonkeyPatch, arguments: list[str]
) -> None:
    from lx_annotate import cli

    manage_calls: list[list[str]] = []

    def record_manage_call(args: Sequence[str]) -> int:
        manage_calls.append(list(args))
        return 0

    monkeypatch.setattr(cli, "manage", record_manage_call)
    assert cli.load_base_data(arguments) == 0
    assert manage_calls == [
        ["load_base_db_data", "--module-version", "2.0.0", *arguments]
    ]


def test_manage_exposes_command_to_app_startup_and_restores_argv(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from lx_annotate import cli

    original_argv = list(sys.argv)
    observed: list[list[str]] = []

    def fake_execute(argv: list[str]) -> None:
        observed.append(list(sys.argv))
        assert argv == ["lx-annotate-manage", "recover_runtime_data", "--help"]

    monkeypatch.setattr(
        "django.core.management.execute_from_command_line",
        fake_execute,
    )

    assert cli.manage(["recover_runtime_data", "--help"]) == 0
    assert observed == [["lx-annotate-manage", "recover_runtime_data", "--help"]]
    assert sys.argv == original_argv


def test_standalone_environment_is_shell_compatible_and_fails_closed(tmp_path):
    from endoreg_db.utils.file_operations import atomic_write_file

    directory = REPO_ROOT / "deployment_example"
    template = (directory / ".env.systemd.example").read_text()
    env_file = tmp_path / ".env.systemd"

    def load(values: str) -> subprocess.CompletedProcess[str]:
        atomic_write_file(
            destination=env_file, content=[values.encode()], file_mode=0o600
        )
        return subprocess.run(
            [
                "bash",
                "-euc",
                'source ./runtime-env.sh; test "$CENTER_NAME" = "Local Center"; '
                'test "$LX_DTYPES_KB_REGISTRY" = "$LX_RUNTIME_ROOT/terminology/registry.json"',
            ],
            cwd=directory,
            env={"PATH": os.environ["PATH"], "ENV_FILE": str(env_file)},
            capture_output=True,
            text=True,
        )

    local = template.replace("/var/lib/lx-annotate/data", str(tmp_path))
    load(local).check_returncode()
    for override in (
        "LX_RUNTIME_ROOT=relative",
        f"LX_RUNTIME_ROOT={tmp_path / 'missing'}",
        "ENFORCE_AUTH=0",
        "ENFORCE_AUTH=",
        "DJANGO_SETTINGS_MODULE=lx_annotate.settings.settings_dev",
    ):
        assert load(f"{local}\n{override}\n").returncode != 0


def test_web_admits_recovery_at_asgi_import_only() -> None:
    """Stop Daphne at application import, before opening a listener or database."""
    env = os.environ.copy()
    env.pop("PYTEST_CURRENT_TEST", None)
    probe = """
import sys
from lx_annotate import cli
from endoreg_db.services.runtime.startup_reconciliation import should_run_startup_reconciliation

class CheckAdmission:
    def find_spec(self, fullname, *args):
        if fullname == "lx_annotate.asgi":
            assert should_run_startup_reconciliation()
            raise SystemExit(0)

sys.meta_path.insert(0, CheckAdmission())
original = sys.argv
try:
    cli.web(["--port", "8001"])
finally:
    assert sys.argv is original
    assert not should_run_startup_reconciliation()
    assert not should_run_startup_reconciliation(["lx-annotate-manage", "migrate"])
    assert not should_run_startup_reconciliation(["lx-annotate-worker", "worker"])
raise AssertionError("Daphne did not load the application")
"""
    subprocess.run(
        [sys.executable, "-c", probe],
        cwd=REPO_ROOT,
        env=env,
        timeout=30,
        check=True,
    )


# Commands invoked by LuxNix units, service wrappers and the application CLI.
REQUIRED_COMMANDS: frozenset[str] = frozenset(
    """
    backfill_video_timelines bootstrap_center_admin check check_hub_export_health
    check_migration_compatibility dispatch_hub_export_recovery emergency_storage_relief
    export_frame_annot ffmpeg_stream_throttle_state import_clinical_reference_data
    import_sap_ish_zip import_study_preset load_base_db_data materialize_video_hls
    migrate migrate_media_storage prepare_web_assets provision_hub_nodes
    reclaim_media_storage recover_runtime_data repair_legacy_migration_history
    rotate_identity_salt run_filewatcher runtime_acceptance shell site_monitor
    transcode_video verify_encrypted_storage
""".split()
)


def _check_commands(commands: set[str]) -> None:
    missing = REQUIRED_COMMANDS - commands
    assert not missing, f"Missing service commands: {sorted(missing)}"


def test_reject_release_without_storage_sweep() -> None:
    with pytest.raises(AssertionError, match="reclaim_media_storage"):
        _check_commands(set(REQUIRED_COMMANDS) - {"reclaim_media_storage"})


def _check_dependency(requirement: Requirement, installed: str) -> None:
    assert installed in requirement.specifier, (
        f"Expected {requirement}, installed {installed}"
    )


def test_reject_incompatible_backend() -> None:
    with pytest.raises(AssertionError, match="installed 1.9.9"):
        _check_dependency(Requirement("endoreg-db==2.0.0"), "1.9.9")


@pytest.mark.skipif(
    "PACKAGE_VERSION" not in os.environ, reason="Candidate wheel required"
)
def test_installed_service_interface(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """Use only the candidate interpreter and its installed Linux launchers."""
    package = distribution("lx-annotate")
    assert package.version == os.environ["PACKAGE_VERSION"]
    assert Path(str(package.locate_file("lx_annotate/cli.py"))).is_file(), (
        "Editable checkout"
    )
    requirements = {dep.name: dep for dep in map(Requirement, package.requires or [])}
    for name in ("endoreg-db", "lx-dtypes"):
        _check_dependency(requirements[name], distribution(name).version)
    scripts = Path(sys.executable).parent
    # Pytest loads this sibling directly even in the sparse wheel checkout.
    from test_production_celery_routing import _production_settings_environment

    env = _production_settings_environment(tmp_path)
    for name in os.environ.keys() - env.keys():
        monkeypatch.delenv(name)
    for name, value in env.items():
        if os.environ.get(name) != value:
            monkeypatch.setenv(name, value)
    from endoreg_db.utils.rust_backend import derive_hls_reconciliation_action

    from lx_annotate.checks import _native_capability_messages

    assert not (issues := _native_capability_messages()), issues
    assert (
        derive_hls_reconciliation_action(status="materializing", is_stale=False)
        == "preserve"
    )
    assert (
        derive_hls_reconciliation_action(status="queued", is_stale=True)
        == "fail_and_cleanup"
    )

    for name, target in EXPECTED_SCRIPTS.items():
        entries = package.entry_points.select(group="console_scripts", name=name)
        assert [entry.value for entry in entries] == [target], name
        assert callable(entries[name].load()), name
        assert os.access(scripts / name, os.X_OK), name
    # Ask the installed Django registry without running migrations or jobs.
    result = subprocess.run(
        [str(scripts / "lx-annotate-manage"), "help", "--commands"],
        env=env,
        check=True,
        text=True,
        stdout=subprocess.PIPE,
        timeout=90,
    )
    _check_commands(set(result.stdout.splitlines()))
