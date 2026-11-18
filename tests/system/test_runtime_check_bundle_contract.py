from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

import pytest

from scripts.evaluate_runtime_check_bundle import (
    SchemaContract,
    _isolated_runtime_root,
    find_contract_gaps,
)


def test_bundle_cli_ignores_deployment_credentials(tmp_path):
    env = os.environ.copy()
    env.update(
        DJANGO_SETTINGS_MODULE="lx_annotate.settings.settings_prod",
        DJANGO_DB_PASSWORD_FILE=str(tmp_path / "unavailable-db-password"),
        DJANGO_SECRET_KEY_FILE=str(tmp_path / "unavailable-secret-key"),
        LX_RUNTIME_ROOT=str(tmp_path / "host-runtime"),
    )
    result = subprocess.run(
        [sys.executable, "scripts/evaluate_runtime_check_bundle.py"],
        cwd=Path(__file__).resolve().parents[2],
        env=env,
        capture_output=True,
        text=True,
        timeout=120,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert "Runtime-check bundle contract passed" in result.stdout
    assert not (tmp_path / "host-runtime").exists()


def test_bundle_runtime_cleanup_and_environment_restore_after_failure():
    previous_root = os.environ["LX_RUNTIME_ROOT"]
    with pytest.raises(RuntimeError, match="schema probe failed"):
        with _isolated_runtime_root():
            isolated_root = Path(os.environ["LX_RUNTIME_ROOT"])
            assert isolated_root.is_dir()
            assert isolated_root.stat().st_mode & 0o777 == 0o700
            raise RuntimeError("schema probe failed")
    assert not isolated_root.exists()
    assert os.environ["LX_RUNTIME_ROOT"] == previous_root


def test_bundle_contract_reports_each_missing_schema_requirement():
    required = SchemaContract(
        tables=frozenset({"complete_table", "missing_table"}),
        columns={"complete_table": frozenset({"id", "missing_column"})},
        constraints={"complete_table": frozenset({"missing_constraint"})},
    )
    provided = SchemaContract(
        tables=frozenset({"complete_table"}),
        columns={"complete_table": frozenset({"id"})},
        constraints={"complete_table": frozenset()},
    )

    assert find_contract_gaps(required=required, provided=provided) == [
        "missing table: missing_table",
        "missing column: complete_table.missing_column",
        "missing constraint: complete_table.missing_constraint",
    ]


def test_bundle_contract_does_not_repeat_missing_tables():
    required = SchemaContract(
        tables=frozenset({"missing_table"}),
        columns={"missing_table": frozenset({"missing_column"})},
        constraints={"missing_table": frozenset({"missing_constraint"})},
    )
    provided = SchemaContract(
        tables=frozenset(),
        columns={},
        constraints={},
    )

    assert find_contract_gaps(required=required, provided=provided) == [
        "missing table: missing_table"
    ]


def test_bundle_contract_accepts_all_required_schema_objects():
    contract = SchemaContract(
        tables=frozenset({"complete_table"}),
        columns={"complete_table": frozenset({"id"})},
        constraints={"complete_table": frozenset({"complete_constraint"})},
    )

    assert find_contract_gaps(required=contract, provided=contract) == []
