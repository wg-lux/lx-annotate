"""Reject ambiguous or altered archives before a deployment pin can be emitted."""
from __future__ import annotations

import hashlib
import importlib.util
import io
import json
import re
import subprocess
import sys
import tarfile
import tomllib
from pathlib import Path
from urllib.parse import unquote

import pytest

spec = importlib.util.spec_from_file_location(
    "image_release", Path(__file__).resolve().parents[2] / "scripts/image-release.py"
)
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)


def test_preflight_keeps_failure_diagnostics_on_stderr(capfd):
    with pytest.raises(subprocess.CalledProcessError):
        release.output(
            sys.executable, "-c", "import sys; sys.exit('rootless runtime unavailable')"
        )
    assert "rootless runtime unavailable" in capfd.readouterr().err


@pytest.mark.parametrize("arch", ["x86_64", "aarch64"])
def test_cpu_wheels_match_locked_runtime(arch):
    root = Path(__file__).resolve().parents[2]
    packages = tomllib.loads((root / "uv.lock").read_text())["package"]
    versions = {p["name"]: p["version"] for p in packages}
    pins = (root / "nix/cpu-wheels.nix").read_text()
    block = pins.split(f"{arch}-linux = {{")[1].split("\n  };")[0]
    urls = re.findall(r'url = "([^"]+)";', block)
    expected = {"torch", "torchvision", "torchaudio", "onnxruntime-gpu"}
    for url in urls:
        name, version, interpreter, abi, platform = unquote(url).split("/")[-1].split("-")
        key = "onnxruntime-gpu" if name == "onnxruntime" else name
        expected.remove(key)
        assert version.removesuffix("+cpu") == versions[key]
        assert interpreter == abi == "cp312"
        assert platform.endswith(f"_{arch}.whl")
    assert not expected


@pytest.mark.parametrize("tampered, images", [(False, 1), (True, 1), (False, 2)])
def test_archive_config_identity(tmp_path, tampered, images):
    config = b'{"User":"10001:10001"}'
    digest = hashlib.sha256(config).hexdigest()
    filename = digest + ".json"
    archive = tmp_path / "image.tar.gz"
    with tarfile.open(archive, "w:gz") as bundle:
        for name, payload in (
            (filename, config + b" " if tampered else config),
            ("manifest.json", json.dumps([{"Config": filename}] * images).encode()),
        ):
            member = tarfile.TarInfo(name)
            member.size = len(payload)
            bundle.addfile(member, io.BytesIO(payload))
    if tampered or images != 1:
        with pytest.raises(ValueError):
            release.archive_identity(archive)
    else:
        assert release.archive_identity(archive) == "sha256:" + digest


@pytest.mark.parametrize(
    "tests, skipped, failures", [(5, 0, 0), (0, 0, 0), (5, 1, 0), (5, 0, 1)]
)
def test_candidate_requires_complete_acceptance(tmp_path, tests, skipped, failures):
    evidence = tmp_path / "tests.xml"
    evidence.write_text(
        f'<testsuites><testsuite tests="{tests}" skipped="{skipped}" failures="{failures}" errors="0" /></testsuites>'
    )
    if tests >= 5 and not skipped and not failures:
        release.assert_acceptance(evidence)
    else:
        with pytest.raises(ValueError):
            release.assert_acceptance(evidence)


@pytest.mark.parametrize(
    "requested, actual",
    [("cpu", "cpu"), ("cuda", "cuda"), ("cuda", "cpu"), ("cpu", None)],
)
def test_release_refuses_a_different_or_unlabelled_runtime_profile(requested, actual):
    image = {"Config": {"Labels": {"org.lx-annotate.runtime.profile": actual}}}
    if requested == actual:
        release.assert_profile(image, requested)
    else:
        with pytest.raises(ValueError, match="runtime profile"):
            release.assert_profile(image, requested)
