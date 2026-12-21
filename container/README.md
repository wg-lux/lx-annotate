# Nix application image

The supported image build is the flake's `image` output, implemented in
`nix/image.nix`. It packages the same application closure as the default Nix
package. No Dockerfile, base distribution image, package installation at
startup, or development checkout is required at runtime.

## Choose the task

- Building a candidate on a headless Linux machine? Start with the preflight below.
- Already have the reviewed bundle? [Verify and load it](#verify-a-received-archive).
- Configuring a supervisor? Follow the [runtime contract](#runtime-contract)
  and the [headless startup order](../docs/guides/deployment-strategy.md#headless-startup).
- Installing directly on a systemd host? Use the [wheel guide](../docs/guides/wheel-deployment.md).

## One release workflow

From the reviewed checkout on x86_64 Linux, run these checks as the
unprivileged account that will build and test the image.

```bash
git status --porcelain --untracked-files=normal
git rev-parse HEAD
sha256sum flake.lock uv.lock
podman info --format '{{.Host.Security.Rootless}} {{.Store.GraphRoot}}'
df -h /nix/store "$HOME"
df -i /nix/store "$HOME"
```

Stop on any Git status output or if Podman does not report `true`. Check
capacity on the reported graph root and release filesystem too. Record the
source path, revision, lock hashes, profile and intended target. Use a new
durable directory for each attempt. For a CPU build run

```bash
nix run .#image-release -- /home/admin/release-artifacts/lx-annotate/new-release
```

For x86_64 NVIDIA hosts, use the same workflow with `--profile cuda` before the
output directory. It selects `image-cuda` and `image-check-cuda`, retaining the
CUDA 13.0 Torch wheels and NVIDIA libraries already pinned in `uv.lock`.
The single-host profile excludes optional RDMA and cluster transport plugins.
The host must provide a compatible NVIDIA driver and Podman CDI device
`nvidia.com/gpu=all`. On NixOS, the entrypoint preserves the driver directory
provided by `NVIDIA_CTK_LIBCUDA_DIR`; the image contains CUDA user-space libraries,
not a host driver. ONNX uses its CUDA execution provider; TensorRT is excluded.

CUDA acceptance requires actual GPU matrix operations, torchvision CUDA NMS,
ONNX execution without CPU fallback, and an NVENC video encode. A build alone
is not GPU acceptance. `nix build .#image-cuda --out-link /absolute/image` can
build the archive separately when container import capacity is unavailable;
that command does not produce a tested release pin.

Choose a new absolute directory outside the checkout and outside temporary
storage. `make image-release IMAGE_OUTPUT=/absolute/new-release` invokes the
same command. Both Nix wrappers use the host's rootless Podman on `PATH`.
Configure subordinate UID and GID ranges and the host's `newuidmap` and
`newgidmap` helpers for the build account. Run the preflight as that account.
The host also needs Nix with flakes and enough disk **and filesystem metadata** space for the Nix store,
archive and loaded image (allow at least 35 GiB spare for a cold build).

The workflow pins the Git commit, refuses a dirty checkout and lockfile updates,
builds `image` and `image-check`, reads the image ID from the archive, loads it,
and runs acceptance against that full ID. It writes `release.json` only after
all checks pass. A tag is never used as the acceptance or deployment identity.

Outputs:

- `image.tar.gz`: Nix-rooted Docker-compatible archive, usable with Podman or Docker.
- `release.json`: source revision, lockfile hashes, archive SHA-256/SRI hash,
  image configuration ID, architecture, selected runtime profile and test-evidence paths.
- `tests.xml`, `tests.log`, `build.log`, `load.log`: acceptance and build evidence.
- `checker`: Nix-rooted test runner with its pinned Python/PostgreSQL tooling.

The image CI job in `.github/workflows/ci-cd.yml` invokes this exact command and
uploads the tested bundle. `LX_IMAGE_RUNNER` can select a sufficiently provisioned
Linux x86_64 runner. Neither the command nor CI publishes to a registry or changes
a running host. Image configuration IDs are **not** registry manifest digests;
a later registry publication must record and verify its own digest.

The default CPU package uses hash-pinned CPU wheels for Torch, Torchaudio, Torchvision and
ONNX Runtime, matching their versions in `uv.lock`. Sources are recorded in
`nix/cpu-wheels.nix`; update them together with those locked versions. This avoids
mixing the older Nixpkgs NumPy 1 binaries with the application's NumPy 2
dependencies. GPU inference/training is not established by the CPU profile. The
runtime has no Nix daemon and does not require a NixOS container host.
Image acceptance exercises Torchaudio resampling directly. FFmpeg encodes
synthetic video and OpenCV decodes the resulting frames.
Both CPU wheel sets have version checks. The application lock currently
targets Linux x86-64, so the ARM64 wheel pins alone do not enable an ARM image.

## Verify a received archive

On a headless host, use the same rootless Podman account for load and
verification. The builder's archive and checker are Nix out-links. Transfer
the actual archive bytes with the evidence, and keep the original roots on
the builder. A copied symlink may be dangling on another host.

Run this Bash block in the bundle directory with Python 3.12. Authenticate
`release.json` against the independently reviewed release record first.
The checksum alone cannot establish who supplied the bundle.

```bash
set -euo pipefail
IMAGE_ID=$(python3 - <<'PY'
import hashlib, json
from pathlib import Path

record = json.loads(Path("release.json").read_text())
if record["status"] != "tested-candidate":
    raise SystemExit("Missing image acceptance")
with open("image.tar.gz", "rb") as archive:
    if hashlib.file_digest(archive, "sha256").hexdigest() != record["archive"]["sha256"]:
        raise SystemExit("Archive digest mismatch")
print(record["image"]["id"])
PY
)
podman load --input image.tar.gz
podman image inspect "$IMAGE_ID" | python3 -c '
import json, sys
loaded = json.load(sys.stdin)[0]["Id"].removeprefix("sha256:")
if loaded != sys.argv[1].removeprefix("sha256:"):
    raise SystemExit("Loaded image ID mismatch")
' "$IMAGE_ID"
podman run --rm --pull=never --network=none --read-only --cap-drop=ALL \
  --security-opt=no-new-privileges "$IMAGE_ID" lx-annotate-check-static --installed
```

The last command checks the packaged frontend without starting Django.
Repeat the [profile-specific acceptance checks](#acceptance-and-repeat-checks)
on a matching builder. Docker can import the archive with
`docker load --input image.tar.gz`. The project's acceptance runner uses
rootless Podman and provides no Docker runtime certification.

## Runtime contract

The default command is `lx-annotate-web`, running production settings as UID/GID
`10001:10001` on port 8117. Override the command with the packaged
`lx-annotate-worker`, `lx-annotate-migrate`, `lx-annotate-load-base-data`, or
`lx-annotate-manage` entrypoints as appropriate. Web replicas never run migrations
automatically. The package also exposes Python for Kubernetes command overrides.

Provide the existing production configuration and secret files through the
deployment mechanism: database and broker endpoints, allowed hosts and trusted
origins, OIDC configuration, established identity salt, application signing
secret and media encryption key. Prefer the supported file handles
`DJANGO_SECRET_KEY_FILE`, `DJANGO_DB_PASSWORD_FILE`,
`DJANGO_KEYCLOAK_CLIENT_SECRET_FILE`, `DJANGO_SALT_FILE` and
`LX_ANNOTATE_MASTER_KEY_FILE`. The image contains no credentials and generates
none during ordinary startup. Missing required configuration must fail.

Mount the host-managed encrypted runtime root and set `LX_RUNTIME_ROOT` to
its absolute **container** path. If `LX_ANNOTATE_ENCRYPTED_DATA_DIR` is
present, keep it equal to that path. The alias alone cannot select the root.
Check permissions as the mapped container user. Rootless Podman can use
`--userns=keep-id:uid=10001,gid=10001` for a dedicated service account.
Mount private credential files read-only, separately from writable data.
Use regular files with no group or world permissions. Keep temporary space
and the application home writable when using a read-only root filesystem.
Use endpoints reachable from the container network. Loopback refers to
the container itself unless it shares the host network. Exposing port 8117
in image metadata does not publish it. Restrict access to the trusted proxy.
The writable home `/var/lib/lx-annotate` alone is not a protected-data mount.
Keep TLS ingress, mTLS machine transfer, database/broker protection, backup and
restore under the existing deployment contracts.

Static assets are already collected and verified in the immutable Nix store.
`DJANGO_STATIC_ROOT` points there by default. For the LuxNix Nginx sidecar, set it
to the shared per-pod static volume and run
`python -m django prepare_web_assets` before Daphne. The installed wheel metadata
and its original frontend assets are retained, so the same command works with
this image. The web application itself is not a replacement for the protected
Nginx media-delivery configuration.

## Acceptance and repeat checks

The Nix-packaged runner requires no developer virtualenv or host application
installation. It tests non-root/read-only execution, installed assets, CPU
library versions and operations, synthetic video encode/decode, missing-config
rejection, disposable PostgreSQL migrations, writable static-volume preparation,
and production HTTPS/login redirects and asset delivery.

To recheck an already loaded image, pass its complete 64-character configuration
ID (or `sha256:` plus that ID):

```bash
nix run .#image-check -- "$IMAGE_ID"
```

Use `nix run .#image-check-cuda -- "$IMAGE_ID"` for a loaded CUDA image. Both
checkers reject an image with a missing or mismatched runtime-profile label.

An absent ID is an error, not a skipped-success test run. Tests create isolated
credentials and data, and remove their containers and database. FFmpeg encodes
a synthetic H.264 clip with libx264 at 128×96. The CUDA profile also encodes
at 256×256 with NVENC. OpenCV must decode exactly five three-channel frames
at the expected dimensions, with different first and last frames. Both probes
use CPU decoding. GPU decoding and clinical annotation remain unverified.

## Replacing current wheel pins

`release.json` is the tested **candidate** pin for the replacement artifact.
The current LuxNix host module accepts wheel/repo runtime modes, not an image
archive. Do not put an image hash into `wheelHash` or replace `wheelPath` with a
tarball. Existing wheels and `.github/workflows/wheel-testpypi.yml` remain solely
for those active hosts until their runtime adapter is migrated.

LuxNix now has a separately imported, disabled-by-default CPU staging target at
`modules/nixos/services/lx-annotate-local/image-staging.nix`; its `OWNERSHIP.md`
describes required storage, identity, environment and secret inputs. It consumes
the archive/hash and exact image ID together, with separate image-load,
preparation and web units. It is not selected by any host and does not yet replace
the complete wheel service contract. NixOS runtime integration must still cover:

- Existing service UID/GID (currently 400 by default), supplementary secret group,
  unchanged encrypted storage ownership and read-only secret mounts.
- Existing Nginx protected-media/static contracts, host database/broker endpoints,
  service names, ordering, resource controls and graceful container shutdown.
- Separate migration/static-preparation units and rollback/schema compatibility.
- The current hub OIDC route-policy bridge; it is currently wheel-specific.
- GPU/NVENC workloads where enabled; these require the CUDA image and host
  integration beyond the existing CPU-only staging module.

Only then select a named staging host and change its runtime/pin. No current host
pins, secrets or production services are changed by this workflow. Real OIDC
login, clinical annotation, partner authorization, 20-user load, GPU processing
and multi-node failover remain deployment acceptance work.

Deployment manifests belong to LuxNix's `kubernetes/lx-annotate/` domain. There
are no application-local Dockerfiles, container entrypoint installers or
Kubernetes templates competing with this workflow.

## Submit a named Rust computation

A running application can request a small CPU task from the LuxNix compute
pool. Supply a dedicated broker hostname, TLS port and read-only mounts for
the compute CA and this producer's certificate and key. Restrict key access
to the application identity. Do not mount a container engine socket or reuse
the clinical worker broker. The web container needs no Podman privileges.

```python
from lx_annotate.atomic_compute import AtomicCompute

pool = AtomicCompute(
    broker_hostname, 6380,
    ca="/run/compute/ca.pem",
    cert="/run/compute/cert.pem",
    key="/run/compute/key.pem",
)
job_id = pool.submit("timeline_span", [100, 120, 171])
# Persist the UUID and check later outside the request's critical path.
receipt = pool.result(job_id)
```

The example returns `{"status": "done", "result": 71}` once complete.
`retry` means the automatic retry budget was exhausted. `unresolvable`
requires correcting the task name or input, or investigating the processor.
`None` means no receipt exists yet or it expired after 24 hours. Connection
failures propagate to the caller. Never treat missing results as success.

Only send bounded non-clinical unsigned integers. Do not encode files,
patient identifiers or keys as numbers. The worker selects the executable
from the reviewed Rust task catalog. See the LuxNix cluster readiness guide
under **Named Rust compute pool** for host setup, name registration and limits.
