"""Build and verify one immutable image; emit a candidate pin only on success."""
from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import platform
import subprocess
import tarfile
import xml.etree.ElementTree as ET
from pathlib import Path


def command(*args, **kwargs):
    return subprocess.run(args, check=True, text=True, **kwargs)


def output(*args):
    return command(*args, stdout=subprocess.PIPE).stdout.strip()


def archive_identity(archive):
    """Read Docker config identity without unpacking the multi-GB filesystem."""
    manifest = None
    configs = {}
    with tarfile.open(archive, "r|gz") as bundle:
        for member in bundle:
            name = member.name.removeprefix("./")
            if name == "manifest.json" or (len(name) == 69 and name.endswith(".json")):
                if not member.isfile() or member.size > 1024 * 1024:
                    raise ValueError("Invalid image metadata member")
                payload = bundle.extractfile(member).read()
                if name == "manifest.json":
                    manifest = json.loads(payload)
                else:
                    configs[name] = hashlib.sha256(payload).hexdigest()
    if not isinstance(manifest, list) or len(manifest) != 1:
        raise ValueError("Expected exactly one image in archive")
    config = manifest[0]["Config"]
    digest = configs[config]
    if config != digest + ".json":
        raise ValueError("Image configuration digest mismatch")
    return "sha256:" + digest


def assert_acceptance(path):
    suites = list(ET.parse(path).getroot().iter("testsuite"))
    if sum(int(s.get("tests", 0)) for s in suites) < 5 or any(
        int(s.get(result, 0))
        for s in suites
        for result in ("errors", "failures", "skipped")
    ):
        raise ValueError("Release requires all image checks without skips or failures")


def assert_profile(inspected, profile):
    if (
        inspected["Config"].get("Labels", {}).get("org.lx-annotate.runtime.profile")
        != profile
    ):
        raise ValueError("Loaded image does not match the requested runtime profile")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--profile", choices=("cpu", "cuda"), default="cpu")
    parser.add_argument(
        "output", type=Path, help="new absolute release directory outside the checkout"
    )
    args = parser.parse_args()
    if platform.system() != "Linux" or platform.machine() != "x86_64":
        parser.error("The verified release profile currently requires x86_64 Linux")
    root = Path(output("git", "rev-parse", "--show-toplevel")).resolve()
    destination = args.output.resolve()
    if not args.output.is_absolute() or destination.is_relative_to(root):
        parser.error("Choose an absolute output directory outside the checkout")
    if any(
        destination.is_relative_to(path)
        for path in (Path("/tmp"), Path("/var/tmp"), Path("/run"), Path("/dev"))
    ):
        parser.error(
            "Release evidence requires durable storage, not temporary runtime storage"
        )
    os.chdir(root)
    if output("git", "status", "--porcelain", "--untracked-files=normal"):
        parser.error(
            "Commit/review the source first; the release checkout must be clean"
        )
    revision = output("git", "rev-parse", "HEAD")
    reference = root.as_uri().replace("file:", "git+file:", 1) + "?rev=" + revision
    podman_info = subprocess.run(
        ("podman", "info", "--format", "{{.Host.Security.Rootless}}"),
        check=False,
        text=True,
        capture_output=True,
    )
    if podman_info.returncode != 0:
        detail = podman_info.stderr.strip() or "no error output"
        parser.error(
            "Podman is not usable (podman info exited with "
            f"{podman_info.returncode}): {detail}"
        )
    if podman_info.stdout.strip() != "true":
        parser.error("Configure rootless Podman before running image acceptance")
    destination.mkdir(parents=True, exist_ok=False)
    archive = destination / "image.tar.gz"
    checker = destination / "checker"
    suffix = "-cuda" if args.profile == "cuda" else ""
    with (destination / "build.log").open("w") as log:
        for attribute, link in (("image", archive), ("image-check", checker)):
            command(
                "nix",
                "build",
                reference + "#" + attribute + suffix,
                "--no-write-lock-file",
                "--no-update-lock-file",
                "--out-link",
                str(link),
                "-L",
                stdout=log,
                stderr=subprocess.STDOUT,
            )
    image_id = archive_identity(archive)
    with archive.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").digest()
    with (destination / "load.log").open("w") as log:
        exists = subprocess.run(["podman", "image", "exists", image_id], check=False)
        if exists.returncode == 1:
            command(
                "podman",
                "load",
                "--input",
                str(archive),
                stdout=log,
                stderr=subprocess.STDOUT,
            )
        elif exists.returncode == 0:
            log.write(f"Exact immutable image already loaded: {image_id}\n")
        else:
            raise RuntimeError("Cannot inspect local Podman storage")
    inspected = json.loads(output("podman", "image", "inspect", image_id))[0]
    if inspected["Id"].removeprefix("sha256:") != image_id.removeprefix("sha256:"):
        raise ValueError("Loaded image does not match archive")
    assert_profile(inspected, args.profile)
    with (destination / "tests.log").open("w") as log:
        command(
            str(checker / "bin/lx-annotate-image-check"),
            image_id,
            "--junitxml=" + str(destination / "tests.xml"),
            stdout=log,
            stderr=subprocess.STDOUT,
        )
    assert_acceptance(destination / "tests.xml")
    record = {
        "schema_version": 1,
        "status": "tested-candidate",
        "source": {"revision": revision, "flake": reference},
        "lockfiles": {
            name: hashlib.sha256(
                command(
                    "git", "show", revision + ":" + name, capture_output=True
                ).stdout.encode()
            ).hexdigest()
            for name in ("flake.lock", "uv.lock")
        },
        "archive": {
            "file": archive.name,
            "sha256": digest.hex(),
            "hash": "sha256-" + base64.b64encode(digest).decode(),
        },
        "image": {
            "id": image_id,
            "architecture": inspected["Architecture"],
            "profile": args.profile,
            "version": inspected["Config"]["Labels"][
                "org.opencontainers.image.version"
            ],
        },
        "verification": {
            "suite": "container/tests/test_image.py",
            "junit": "tests.xml",
            "log": "tests.log",
        },
        "deployment": "Not activated; current wheel hosts require a separately tested image runtime adapter.",
    }
    pending = destination / "release.json.pending"
    pending.write_text(json.dumps(record, indent=2) + "\n")
    pending.replace(destination / "release.json")
    print(f"Verified {image_id}; candidate pin: {destination / 'release.json'}")


if __name__ == "__main__":
    main()
