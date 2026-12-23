from __future__ import annotations

import hashlib
import json
import re
import subprocess
from pathlib import Path
from unittest.mock import patch

import pytest
import yaml

REPO_ROOT = Path(__file__).resolve().parents[2]
WORKFLOW_PATH = REPO_ROOT / ".github" / "workflows" / "wheel-testpypi.yml"
PUBLISH_PATH = WORKFLOW_PATH.with_name("publish.yml")
CI_WORKFLOW_PATH = REPO_ROOT / ".github" / "workflows" / "ci-cd.yml"


def _workflow_text() -> str:
    return WORKFLOW_PATH.read_text(encoding="utf-8")


def test_docs_checker_is_pinned() -> None:
    path = CI_WORKFLOW_PATH.with_name("docs-check.yml")
    steps = yaml.safe_load(path.read_text(encoding="utf-8"))["jobs"]["docs"]["steps"]
    hub = next(
        step["with"]
        for step in steps
        if step.get("with", {}).get("repository") == "wg-lux/lx-ecosystem"
    )
    assert re.fullmatch(r"[0-9a-f]{40}", hub["ref"])
    assert any(
        "python3 -I .lx-ecosystem/scripts/docs_check.py" in step.get("run", "")
        for step in steps
    )


def test_package_migration_gate_is_read_only() -> None:
    result = subprocess.run(
        ["make", "--dry-run", "package-migrations", "DEVENV_RUN="],
        cwd=REPO_ROOT,
        capture_output=True,
        text=True,
        check=True,
    )
    command = next(
        line
        for line in result.stdout.splitlines()
        if "manage.py makemigrations" in line
    )
    assert "DJANGO_SETTINGS_MODULE=lx_annotate.settings.settings_test" in command
    assert "makemigrations --check --dry-run --noinput" in command


def test_wheel_workflow_records_and_revalidates_release_evidence() -> None:
    workflow = _workflow_text()
    parsed = yaml.safe_load(workflow)

    assert isinstance(parsed, dict)
    assert "Record immutable release evidence" in workflow
    assert '"commit_sha": os.environ["RELEASE_COMMIT_SHA"]' in workflow
    assert '"release_assessor": os.environ["RELEASE_ACTOR"]' in workflow
    assert '"endoreg-db": version("endoreg-db")' in workflow
    assert '"lx-anonymizer": version("lx-anonymizer")' in workflow
    assert '"lx-dtypes": version("lx-dtypes")' in workflow
    assert ".venv/bin/python - <<'PY'" in workflow
    assert "hashlib.sha256(artifact.read_bytes()).hexdigest()" in workflow
    jobs = parsed["jobs"]
    steps = [
        next(step for step in jobs[job]["steps"] if step.get("shell") == "python")
        for job in ("test-artifact-install", "test-testpypi-install")
    ]
    assert steps[0] == steps[1]
    assert "'lx-anonymizer'" in steps[0]["run"]
    assert "if" not in steps[0]
    assert "continue-on-error" not in steps[0]
    acceptance = next(
        step
        for step in jobs["test-artifact-install"]["steps"]
        if step.get("working-directory") == "hub-acceptance"
    )
    assert "if" not in acceptance and "continue-on-error" not in acceptance
    assert "tests/hub/test_hub_export_worker.py" in acceptance["run"]
    assert "uv export --frozen --no-dev --no-emit-project" in workflow
    assert 'installed_versions != evidence["package_versions"]' in steps[0]["run"]
    assert "lx-annotate installed Hub route mismatch" in steps[0]["run"]
    for prefix in ("/endoreg-api/", "/api/"):
        assert prefix in steps[0]["run"]
    for route in ("create", "status", "media-upload"):
        assert f"hub-transfer-{route}" in steps[0]["run"]


@pytest.mark.parametrize("job", ["test-artifact-install", "test-testpypi-install"])
def test_wheel_smoke_checks_digests_before_constrained_install(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, job: str
) -> None:
    steps = yaml.safe_load(_workflow_text())["jobs"][job]["steps"]
    script = next(step["run"] for step in steps if step.get("shell") == "python")
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("GITHUB_JOB", job)
    monkeypatch.setenv("PACKAGE_VERSION", "1.0")
    monkeypatch.setenv("GITHUB_SHA", "a" * 40)
    dist = tmp_path / "dist"
    dist.mkdir()
    source = dist if job == "test-artifact-install" else tmp_path / "testpypi-wheel"
    source.mkdir(exist_ok=True)
    wheel = source / "lx_annotate-1.0-py3-none-any.whl"
    sdist = dist / "lx_annotate-1.0.tar.gz"
    constraints = dist / "constraints.txt"
    evidence = {
        "commit_sha": "a" * 40,
        "package_versions": {"lx-annotate": "1.0"},
        "constraints_sha256": hashlib.sha256(b"locked").hexdigest(),
        "artifacts": [
            {"filename": wheel.name, "sha256": hashlib.sha256(b"wheel").hexdigest()},
            {"filename": sdist.name, "sha256": hashlib.sha256(b"source").hexdigest()},
        ],
    }
    (dist / "RELEASE_EVIDENCE.json").write_text(json.dumps(evidence))
    wheel.write_bytes(b"changed")
    constraints.write_bytes(b"changed")

    def reject_unsupported_wheel(command: list[str]) -> None:
        if command[1:] == ["-m", "pip", "check"]:
            raise subprocess.CalledProcessError(
                1, command, output="decord 0.6.0 is not supported on this platform"
            )

    with patch("subprocess.check_call", side_effect=reject_unsupported_wheel) as call:
        with pytest.raises(SystemExit, match="constraints SHA-256 mismatch"):
            exec(script, {})
        constraints.write_bytes(b"locked")
        with pytest.raises(SystemExit, match="missing or unexpected source"):
            exec(script, {})
        sdist.write_bytes(b"changed")
        with pytest.raises(SystemExit, match="SHA-256 mismatch: .*whl"):
            exec(script, {})
        wheel.write_bytes(b"wheel")
        with pytest.raises(SystemExit, match="SHA-256 mismatch: .*tar.gz"):
            exec(script, {})
        assert all("install" not in args.args[0] for args in call.call_args_list)
        sdist.write_bytes(b"source")
        with pytest.raises(subprocess.CalledProcessError) as error:
            exec(script, {})
        assert error.value.cmd[1:] == ["-m", "pip", "check"]
        assert call.call_args_list[-2].args[0][1:] == [
            "-m",
            "pip",
            "install",
            "--constraint",
            str(constraints),
            str(wheel),
        ]


def test_install_and_publication_download_the_same_immutable_artifact() -> None:
    jobs = yaml.safe_load(_workflow_text())["jobs"]
    build = jobs["build-distribution"]
    upload = next(step for step in build["steps"] if step.get("id") == "upload")
    assert upload["uses"].startswith("actions/upload-artifact@")
    assert build["outputs"]["artifact-id"] == "${{ steps.upload.outputs.artifact-id }}"
    production = yaml.safe_load(PUBLISH_PATH.read_text())["jobs"]
    for name, source in (
        ("test-artifact-install", "build-distribution"),
        ("test-testpypi-install", "build-distribution"),
        ("publish-testpypi", "build-distribution"),
        ("publish-pypi", "verify-wheel"),
    ):
        job = (production if name == "publish-pypi" else jobs)[name]
        assert source in job["needs"]
        (download,) = (
            step
            for step in job["steps"]
            if step.get("uses", "").startswith("actions/download-artifact@")
        )
        assert download["with"] == {
            "artifact-ids": "${{ needs." + source + ".outputs.artifact-id }}",
            "merge-multiple": True,
            "digest-mismatch": "error",
            "path": "dist",
        }


def test_production_and_test_indexes_have_separate_triggers_and_publishers() -> None:
    smoke = yaml.safe_load(_workflow_text())
    production = yaml.safe_load(PUBLISH_PATH.read_text())
    assert production[True] == {
        "push": {"tags": ["v*"]},
        "release": {"types": ["published"]},
    }
    assert "release" not in smoke[True] and "tags" not in smoke[True]["push"]
    assert "publish-pypi" not in smoke["jobs"]
    assert "publish-testpypi" not in production["jobs"]
    verify = production["jobs"]["verify-wheel"]
    assert verify["uses"] == "./.github/workflows/wheel-testpypi.yml"
    assert "if" not in verify and "continue-on-error" not in verify
    outputs = smoke[True]["workflow_call"]["outputs"]
    for key in ("artifact-id", "package-version"):
        assert (
            outputs[key]["value"]
            == "${{ jobs.build-distribution.outputs." + key + " }}"
        )
    install = smoke["jobs"]["test-artifact-install"]
    assert "if" not in install and "continue-on-error" not in install
    test = smoke["jobs"]["publish-testpypi"]
    assert test["environment"] == "testpypi"
    assert (
        "github.event_name == 'workflow_dispatch' && inputs.publish_to_testpypi"
        in test["if"]
    )
    assert "test-artifact-install" in test["needs"]
    for job in (
        test,
        production["jobs"]["github-release"],
        production["jobs"]["publish-pypi"],
    ):
        assert job["if"].startswith("${{ vars.LX_UNANIMOUS_GO_SHA == github.sha && (")


def test_release_metadata_is_not_uploaded_to_package_indexes() -> None:
    for path, job_name in (
        (WORKFLOW_PATH, "publish-testpypi"),
        (PUBLISH_PATH, "publish-pypi"),
    ):
        steps = yaml.safe_load(path.read_text())["jobs"][job_name]["steps"]
        selection = next(
            step
            for step in steps
            if step.get("name") == "Select application distributions for publication"
        )
        assert selection["run"].splitlines() == [
            "mkdir publish-dist",
            "cp dist/lx_annotate-*.whl dist/lx_annotate-*.tar.gz publish-dist/",
        ]
        publish = next(
            step
            for step in steps
            if step.get("uses", "").startswith("pypa/gh-action-pypi-publish@")
        )
        assert publish["with"]["packages-dir"] == "publish-dist/"
        if path == PUBLISH_PATH:
            assert "repository-url" not in publish["with"]
        else:
            assert publish["with"]["repository-url"] == "https://test.pypi.org/legacy/"
        assert steps.index(selection) < steps.index(publish)


def test_release_install_smoke_targets_supported_linux_runtime() -> None:
    workflow = _workflow_text()

    assert workflow.count("- ubuntu-latest") == 2
    assert "- macos-latest" not in workflow
    assert "- windows-latest" not in workflow
    assert '"pip", "install", "--upgrade", "pip"' not in workflow


@pytest.mark.parametrize(
    ("workflow", "backend", "frontend"),
    [
        (CI_WORKFLOW_PATH, "backend-tests", "frontend-tests"),
        (WORKFLOW_PATH, "build-distribution", "build-distribution"),
    ],
)
def test_full_suites_run_in_ci(workflow: Path, backend: str, frontend: str) -> None:
    jobs = yaml.safe_load(workflow.read_text(encoding="utf-8"))["jobs"]

    def commands(job: str) -> set[str]:
        assert "if" not in jobs[job] and not jobs[job].get("continue-on-error")
        return {
            " ".join(
                arg
                for arg in line.split()
                if arg not in {"-q", "-s"} and not arg.startswith("--cov-report=")
            )
            for step in jobs[job]["steps"]
            if "if" not in step and not step.get("continue-on-error")
            for line in step.get("run", "").splitlines()
        }

    recovery = "tests/system/test_production_celery_redis_recovery.py"
    assert {
        f"uv run --no-sync pytest --ignore={recovery} "
        "--cov=lx_annotate --cov-fail-under=75",
        f"uv run --no-sync pytest {recovery}",
    } <= commands(backend)
    assert "npm --prefix frontend run test:unit -- --run" in commands(frontend)


def test_clean_checkout_installs_dependencies_before_generated_staticfiles() -> None:
    release_workflow = _workflow_text()
    ci_workflow = CI_WORKFLOW_PATH.read_text(encoding="utf-8")

    assert "uv sync --frozen --extra dev --no-install-project" in release_workflow
    assert "uv sync --frozen --extra dev\n" not in release_workflow
    assert ci_workflow.count("uv sync --frozen --extra dev --no-install-project") == 1
    for source in (release_workflow, ci_workflow):
        workflow = yaml.safe_load(source)
        for job in workflow["jobs"].values():
            steps = job.get("steps", [])
            install_index = next(
                (
                    index
                    for index, step in enumerate(steps)
                    if "uv sync --frozen --extra dev --no-install-project"
                    in step.get("run", "")
                ),
                None,
            )
            if install_index is None:
                continue
            for index, step in enumerate(steps):
                if step.get("name") == "Build frontend staticfiles":
                    assert install_index < index
                for command in step.get("run", "").splitlines():
                    if command.strip().startswith("uv run") and any(
                        tool in command for tool in ("pytest", "mypy", "ruff")
                    ):
                        assert install_index < index
                        assert command.strip().startswith("uv run --no-sync ")


def test_tag_release_requires_successful_build_and_artifact_install() -> None:
    workflow = yaml.safe_load(PUBLISH_PATH.read_text())
    # PyYAML's YAML 1.1 loader reads the GitHub Actions "on" key as True.
    assert workflow[True]["push"]["tags"] == ["v*"]
    jobs = workflow["jobs"]
    release = jobs["github-release"]
    assert set(release["needs"]) == {"verify-wheel"}
    assert "always()" not in release["if"]
    assert "github.event_name == 'push'" in release["if"]
    assert "startsWith(github.ref, 'refs/tags/v')" in release["if"]
    assert release["permissions"] == {"contents": "write"}
    assert all("checkout" not in step.get("uses", "") for step in release["steps"])
    assert "github-release" in jobs["publish-pypi"]["needs"]
    assert jobs["publish-pypi"]["if"] == release["if"]
    assert jobs["publish-pypi"]["environment"] == "pypi"
    assert jobs["publish-pypi"]["permissions"]["id-token"] == "write"


def test_release_validation_and_publication_preserve_tested_tag() -> None:
    jobs = yaml.safe_load(_workflow_text())["jobs"]
    version_step = next(
        step
        for step in jobs["build-distribution"]["steps"]
        if step.get("id") == "version"
    )
    assert "github.ref_type == 'tag'" in version_step["env"]["RELEASE_TAG"]
    assert 'release_tag != f"v{base_version}"' in version_step["run"]
    assert "re.fullmatch" in version_step["run"]
    script = yaml.safe_load(PUBLISH_PATH.read_text())["jobs"]["github-release"][
        "steps"
    ][0]["with"]["script"]
    assert "object.sha !== context.sha" in script
    assert "github.rest.git.getTag" in script
    assert script.index("github.rest.repos.getReleaseByTag") < script.index(
        "github.rest.repos.createRelease"
    )
    assert "error.status !== 404 || context.eventName !== 'push'" in script
    assert "target_commitish: context.sha" in script
    assert "generate_release_notes: true" in script
    assert "release.draft || release.prerelease" in script
    assert "updateRef" not in script
    assert "updateRelease" not in script


def test_luxnix_proposal_is_bound_to_the_approved_pypi_wheel(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    jobs = yaml.safe_load(PUBLISH_PATH.read_text())["jobs"]
    job = jobs["propose-luxnix"]
    assert set(job["needs"]) == {"verify-wheel", "publish-pypi"}
    assert "vars.LX_UNANIMOUS_GO_SHA == github.sha" in job["if"]
    assert job["environment"] == "luxnix-promotion"
    download, checkout, _, verify, propose = job["steps"]
    assert download == jobs["publish-pypi"]["steps"][0]
    assert checkout["with"]["repository"] == "wg-lux/luxnix"
    assert checkout["with"]["persist-credentials"] is False
    assert "gh pr create" in propose["run"] and "--force" not in propose["run"]
    subprocess.run(["bash", "-n"], input=propose["run"], text=True, check=True)

    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("GITHUB_SHA", "a" * 40)
    monkeypatch.setenv("PACKAGE_VERSION", "1.10.0")
    monkeypatch.setenv("PIN", job["env"]["PIN"])
    pin = Path("luxnix") / job["env"]["PIN"]
    pin.parent.mkdir(parents=True)
    name = "lx_annotate-1.10.0-py3-none-any.whl"
    url = f"https://files.pythonhosted.org/packages/ab/cd/{name}"
    original = (
        f'url = "{url.replace("1.10.0", "1.9.9")}";\n hash = "sha256-{"A" * 43}=";'
    )
    pin.write_text(original)
    wheel = Path("dist") / name
    wheel.parent.mkdir()
    wheel.write_bytes(b"wheel")
    digest = hashlib.sha256(wheel.read_bytes()).hexdigest()
    proof = {
        "commit_sha": "a" * 40,
        "package_versions": {"lx-annotate": "1.10.0"},
        "artifacts": [{"filename": name, "sha256": digest}],
    }
    Path("dist/RELEASE_EVIDENCE.json").write_text(json.dumps(proof))
    entry = {
        "filename": name,
        "url": url,
        "digests": {"sha256": digest},
        "yanked": False,
    }

    def update(**changes: object) -> None:
        Path("published.json").write_text(json.dumps({"urls": [entry | changes]}))
        exec(verify["run"], {})

    for change in (
        {"yanked": True},
        {"url": url + '"'},
        {"digests": {"sha256": "0" * 64}},
    ):
        with pytest.raises(SystemExit):
            update(**change)
        assert pin.read_text() == original
    wheel.write_bytes(b"tampered")
    with pytest.raises(SystemExit, match="digest mismatch"):
        update()
    wheel.write_bytes(b"wheel")
    update()
    promoted = pin.read_text()
    assert url in promoted and "A" * 43 not in promoted
    update()
    assert pin.read_text() == promoted
    pin.write_text(promoted.replace("1.10.0", "1.11.0"))
    with pytest.raises(SystemExit, match="downgrade"):
        update()
