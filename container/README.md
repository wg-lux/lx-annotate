# Nix application image

The supported image build is the flake's `image` output, implemented in
`nix/image.nix`. It packages the same application closure as the default Nix
package. No Dockerfile, base distribution image, package installation at
startup, or development checkout is required at runtime.

## One release workflow

From a clean, reviewed Git checkout on x86_64 Linux:

```bash
nix run .#image-release -- /home/admin/release-artifacts/lx-annotate/new-release
```

For x86_64 NVIDIA hosts, use the same workflow with `--profile cuda` before the
output directory. It selects `image-cuda` and `image-check-cuda`, retaining the
CUDA 12.4 Torch wheels and NVIDIA libraries already pinned in `uv.lock`.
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
same command. The host needs Nix with flakes, configured rootless Podman user
namespaces, and enough disk **and filesystem metadata** space for the Nix store,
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
Torchaudio includes its FFmpeg 6 plugin and matching libraries; its alternative
FFmpeg 4/5 plugins are omitted. The application's FFmpeg CLI remains separate.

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

Mount the host-managed encrypted runtime root and set `LX_RUNTIME_ROOT` (or the
existing compatible `LX_ANNOTATE_ENCRYPTED_DATA_DIR` contract) to that mount.
Supply ownership and permissions for UID 10001 and separate the secret mounts.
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
credentials and data, and remove their containers and database. The CPU video
probe uses 64x64 frames; Decord's observed 16x16 channel-padding limitation is not
an annotation acceptance guarantee for tiny clips.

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
