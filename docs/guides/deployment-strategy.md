# Deployment Strategy

This page documents the intended deployment model for `lx-annotate` and how the
different deployment assets in this repository fit together.

## Overview

The application image workflow is built and tested with Nix. Run
`nix run .#image-release -- /absolute/durable/new-release` from a clean reviewed
checkout. It produces an immutable archive and a candidate pin only after image
acceptance passes. See [the canonical image workflow](https://github.com/wg-lux/lx-annotate/blob/main/container/README.md)
for its prerequisites, evidence and host-migration gates.

## Headless startup

**LuxNix clinical hosts require verified LUKS2 root encryption.** From the
LuxNix checkout run [`devenv shell luxnix setup`](https://github.com/wg-lux/luxnix/blob/main/docs/getting-started.md#choose-a-root-encryption-workflow).
After a cold boot, choose **2** on the installed target. Resolve failed
inspection before clinical use. A healthy application and encrypted media
alone cannot establish that host credentials are protected at rest.

Choose the artifact before preparing the server. No desktop session or
frontend compiler is required on a runtime host.

| Runtime | Installation and ownership |
| --- | --- |
| Standalone Linux with systemd | Follow the [wheel installation steps](wheel-deployment.md#deployment). The example units use loopback port 8000. |
| Packaged Nix service | Build `nix build .#lx-annotate --no-update-lock-file` from the reviewed checkout. Use `./result/bin/lx-annotate-check-static --installed` to check the package. Pin the closure in the host configuration before activation. |
| Container supervisor | Follow the [image workflow](https://github.com/wg-lux/lx-annotate/blob/main/container/README.md) for a tested candidate. The image defaults to port 8117. LuxNix owns host and Kubernetes integration. |
| Existing LuxNix host | Follow the selected host's deployment guide and unit ordering. Keep the approved wheel pin until a replacement has passed host acceptance. |

### Startup order for supervisors

Use the installed commands in the service environment. In a container,
run each one-shot command as a separate job with the same image ID,
mounts, network and credentials as the web service. On managed hosts,
let the configured units run these steps once.

1. Mount and verify the encrypted volume before starting any application
   process. Supply the absolute `LX_RUNTIME_ROOT`, provisioned credentials,
   PostgreSQL, broker, OIDC, allowed hosts and HTTPS origins from the
   [runtime contract](wheel-deployment.md#runtime-contract). Confirm that
   the service account can read private files without printing their contents.
2. Run `lx-annotate-check-static --installed` and
   `lx-dtypes-kb-registry bootstrap --registry "$LX_DTYPES_KB_REGISTRY"`.
   Use an absolute registry path below the protected root.
3. Run `lx-annotate-manage check_migration_compatibility`. For legacy
   installations review the [history plan](#canonical-migration-history-safety)
   before making changes. With a verified backup and an approved plan, run
   `lx-annotate-migrate` once. Confirm `lx-annotate-manage migrate --check`
   exits zero. Schedule `lx-annotate-load-base-data` separately when
   provisioning catalogue 2.0.0. Review any conflicts before continuing.
4. For a writable static volume, follow the [asset guide](asset-deployment.md#disposable-web-pod-preparation).
   Keep the default Nix static tree immutable. Run `lx-annotate-manage check`
   and `lx-annotate-acceptance` before admitting traffic.
5. Start `lx-annotate-web` behind the TLS proxy. Supervise
   `lx-annotate-worker` with the site's queue selection separately.
   If intake is enabled, verify `lx-annotate-watch --dry-run` before starting
   `lx-annotate-watch`. The [one-shot scan](watcher-scans.md) processes files.
6. Verify HTTPS, static assets, login, authorization and protected media
   from a client. Record the runtime versions, artifact digest and results.
   Stop on any failure and retain diagnostics. A locally passing command
   cannot establish fleet readiness.

## Existing Production Hosts

Current LuxNix hosts still consume wheel pins. Their compatibility procedures
remain here until the image runtime adapter passes host-level integration tests;
the image workflow does not automatically convert those hosts.

Runtime layout:

- application state root: `/var/lib/lx-annotate`
- wheel app root: service user home
- data directory: `/var/lib/lx-annotate/data`
- staticfiles directory: `/var/lib/lx-annotate/staticfiles`
- runtime environment file: `/var/lib/lx-annotate/.env.systemd`
- virtual environment: `/home/lx-annotate/lx-annotate-wheel/.venv` for the standalone deploy
  scripts, or under the service user home in LuxNix wheel mode

### Deployment Source Hygiene

Production hosts must consume an immutable, attributable wheel or Nix closure.
A repository checkout, Git worktree, generated documentation tree, frontend
build directory, smoke-test environment, or package cache below `/tmp` is not a
deployment source. This restriction matters especially in LuxNix because shared
configuration can affect every machine in the clinical network.

The approved boundaries are:

- a reviewed lx-annotate release artifact with its version and digest recorded;
- a reviewed LuxNix revision with its locked inputs recorded;
- a named, clean release worktree outside `/tmp` when a worktree is required;
- the activated Nix closure rooted by the system profile and
  `/run/current-system`.

`/tmp` may hold a wheel briefly while an installation command consumes it. It
may also hold disposable build, render, test, and diagnostic output. Such paths
must not be referenced by persistent service configuration, used as an extra
long-lived Nix GC root, or treated as release evidence. They must contain no
secrets, master keys, clinical data, or durable audit logs.

After a successful deployment, verify the active system generation, service
entrypoints, installed lx-annotate version, and post-deployment acceptance gate
before removing temporary artifacts. Preserve any unique commit with a durable
branch or tag before removing its checkout. Never remove a Nix store path
directly; remove only a redundant root after confirming that the active profile
still protects the closure.

Runtime services:

- ASGI app via Daphne
- optional file watcher as a separate `systemd` unit
- optional SAP IS-H import path and conversion units in LuxNix deployments
- one-shot data recovery/migration unit during legacy-to-runtime data moves
- Nginx serving static assets and enforcing internal protected-media routes

## Build Strategy

The image job in `.github/workflows/ci-cd.yml` runs the same Nix release
command as local verification. It builds the frontend and application together,
loads and tests the exact image ID, and uploads the archive with its release
record and JUnit evidence. `.github/workflows/wheel-testpypi.yml` retains wheel
publication for existing hosts; it is not an alternative image build path.

## Runtime Strategy

### Foreground resource priority

The NixOS module puts the web service in `lx-annotate-foreground.slice` and
Celery workers, file watching, SAP import, frame export and idle transcoding in
`lx-annotate-background.slice`. These are sibling slices with CPU and I/O weights
of 1000 and 100 respectively. Background workers share their allocation in
aggregate, so adding workers does not multiply their share relative to the web
service. Background work can use spare capacity when foreground work is idle.
Startup migrations and terminology provisioning remain outside these slices.

LuxNix's existing request-admission controller further restricts the background
slice during API requests and its trailing activity window. Keep external import
or transcode services, including `move-my-files.service`, in that same background
slice. The Django middleware holds its reservation through response delivery and
returns a retryable 503 if a configured controller cannot acknowledge admission.

Weights do not override a hard CPU quota, memory limit, GPU contention or database
locks. Size the web service's `CPUQuota` and `MemoryHigh` for interactive load;
50% allows only half of one CPU core even on a multi-core host. Check the web
cgroup's `cpu.stat`, `memory.events` and pressure counters while seeking, stepping
frames and saving annotations with background jobs running. Verify actual browser
responsiveness, not only an unauthenticated health response. I/O weights depend
on the underlying device and scheduler supporting proportional I/O control.

Host scheduling overrides remain supported and must preserve foreground
priority deliberately. Applying slice membership changes requires a reviewed
service rollout; let active background jobs finish before restarting them.
Installing a Python wheel alone does not apply these NixOS service definitions.

The wheel is only a Python artifact. It does not bundle host binaries such as:

- `ffmpeg`
- `tesseract-ocr`
- shared libraries required by video/OCR/image dependencies

Those are provisioned on the host by `deployment_example/bootstrap-host.sh`.

The [standalone installer](wheel-deployment.md#deployment) consumes a
pre-provisioned environment and protected mount. Configure the proxy and
service units before running it.

The runtime split is deliberate:

- code and virtualenv under the service user home
- operational state and protected data under `/var/lib/lx-annotate`

This keeps the patient-data boundary clean for encrypted storage and future
mount-level access controls.

The rewritten endoreg-db requires the host-owned `LX_RUNTIME_ROOT` to be an
absolute path to that protected data root. LuxNix derives it from
`runtime.encryptedDataDir`, alongside `LX_ANNOTATE_ENCRYPTED_DATA_DIR`.
`LX_ANNOTATE_DATA_DIR` and `DATA_DIR` remain compatibility aliases for older
code paths; they do not configure the current endoreg-db runtime root.

The runtime path variables currently mean:

- `LX_RUNTIME_ROOT`: canonical protected runtime root consumed by endoreg-db.
- `LX_ANNOTATE_ENCRYPTED_DATA_DIR`: deployment compatibility handle for the same
  protected root; keep it equal to `LX_RUNTIME_ROOT`.
- `LX_ANNOTATE_DATA_DIR`: compatibility alias for the same protected runtime
  root.
- `DATA_DIR`: legacy compatibility alias for the protected runtime root. New
  deployment code should not treat it as a separate concept.
- `STORAGE_DIR`: managed storage subtree under the protected runtime root,
  typically `${LX_ANNOTATE_ENCRYPTED_DATA_DIR}/storage`.
- `PROTECTED_MEDIA_ROOT` and `LX_ANNOTATE_STREAMABLE_VIDEO_*`: app-owned
  storage paths derived under `STORAGE_DIR`.


When documenting or wiring new deployment code, write
`LX_RUNTIME_ROOT` and the matching `LX_ANNOTATE_ENCRYPTED_DATA_DIR` from the host
and let lx-annotate derive
`STORAGE_DIR`, `PROTECTED_MEDIA_ROOT`, and streamable-video roots instead of
inventing independent roots.

The same app-owned runtime contract covers settings and media URL defaults such
as `DJANGO_SETTINGS_MODULE`, `DJANGO_ENV`, `STATIC_URL`, `MEDIA_URL`,
`NGINX_PROTECTED_MEDIA_URL`, and `SERVE_WITH_NGINX`. Host-owned environment
files should carry host paths, network settings, service endpoints, and secret
file references.

Do not treat app-generated random keys as a valid encryption design. The Django
app should consume an already-mounted or already-unlocked data path. Encryption
keys and unlock policy belong in a dedicated LuxNix service or external
secrets/KMS system.

## Storage Recommendations

Mount encrypted storage before startup and keep managed files behind the
[encrypted storage backend](encrypted-storage-process.md). A filesystem
mount protects the volume while Django storage authenticates and decrypts
managed artifacts, including video. Keep the master key local to the node.

Authorize access in Django. Only hand off an authorized, directly servable
representation to an internal Nginx route. Never serve a managed ciphertext
path as plaintext or expose the protected root as a public media directory.

## Service Topology

The production service split is intentional:

- `deployment_example/lx-annotate.service`
  runs Daphne
- `deployment_example/lx-annotate-watcher.service`
  runs the file watcher separately

The watcher must remain isolated from the web process so media ingestion
failures, CPU spikes, or OOM events do not kill the ASGI service.

## Ingress Contract

`lx-annotate` supports two first-class ingress modes:

- `watcher`: trusted local filesystem dropoff monitored by the separate watcher
  service
- `api`: authenticated upload ingestion through the web application

These ingress modes must coexist. The intended contract is:

- both boundaries are supported in the product and deployment model
- both boundaries create `UploadJob` records for provenance and processing state
- both boundaries converge on the shared ingest services after
  boundary-specific validation and acceptance checks

This means the watcher is not a legacy path scheduled for removal, and the API
ingest path is not a separate product line. They are two ingress adapters over
the same managed ingest core.

Operationally, that split implies:

- watcher ingress remains appropriate for trusted local drop folders, SAP-style
  handoff, and system-local automation
- API ingest remains appropriate for authenticated remote uploads and hub-style
  centre-to-server submission
- downstream processing, upload-job tracking, and managed storage should be
  reasoned about as shared components rather than watcher-only or API-only logic

Watcher producers must use an atomic handoff contract. A producer that writes
directly into a watcher import directory must write to a name outside the
watched final pattern, for example `*.part` or `*.tmp`, then `close()` and
`fsync()` the file and atomically rename it to the final `.mp4` or `.pdf` name.
External uploaders that bypass `lx_annotate.file_watcher` and call the
`endoreg_db` hub ingest service directly must follow the same rule. The ingest
service treats `*.part` and `*.tmp` names as in-progress files and only hashes
or persists post-rename final media paths after a defensive stability check.

Role-driven API policy should be set explicitly with:

- `ENDOREG_DEPLOYMENT_ROLE=central_hub|site_node|standalone`

Role matrix:

- `standalone`: local operation, no central-hub receiver policy
- `site_node`: network node, but not the central receiver
- `central_hub`: strict API center scoping, authenticated API uploads, and
  hardened transfer security contract

## Hub Export Contract

Outbound transfer to a hub is a separate sender workflow from ingest.

- ingest covers how resources enter the local node
- hub export covers how already processed, anonymized resources leave the local
  node for a configured central hub

The sender-side rules are:

- only anonymized resources are export-eligible
- only processed media is exported
- resources must be explicitly marked for upload before queueing
- retries must reuse a deterministic transfer identity

The detailed sender workflow is documented in
[Hub Export Workflow](hub-export-workflow.md).

## Current Service Environment

The current wheel-based environment in this repository has these runtime
components:

- `lx-annotate.service`: long-running ASGI app, started with Daphne from the
  wheel virtualenv under `/home/lx-annotate/lx-annotate-wheel/.venv`
- `lx-annotate-watcher.service`: long-running file watcher, started from the
  same virtualenv and using the same runtime environment file
- `lx-annotate-sap-import.service`: one-shot SAP IS-H zip conversion unit in
  the active LuxNix topology
- `lx-annotate-sap-import.path`: path trigger watching the SAP import drop
  directory under the runtime data root
- Nginx: serves `/static/`, `/media/`, and `/protected_media/`, and proxies
  dynamic traffic to Daphne
- `.env.systemd`: host-owned runtime environment source of truth at
  `/var/lib/lx-annotate/.env.systemd`
- runtime data root: `/var/lib/lx-annotate/data`
- staticfiles root: `/var/lib/lx-annotate/staticfiles`

The shipped service units in `deployment_example/` are wheel-mode units. They assume:

- service user and group: `lx-annotate`
- app root: `/home/lx-annotate/lx-annotate-wheel`
- writable runtime state: `/var/lib/lx-annotate`
- `EnvironmentFile=/var/lib/lx-annotate/.env.systemd`

In LuxNix-managed environments, the runtime data tree also includes these SAP
handoff directories under `/var/lib/lx-annotate/data/import/`:

- `sap_import/`: incoming SAP IS-H zip bundles
- `sap_import_processed/`: successfully converted SAP zips
- `sap_import_failed/`: failed SAP zips retained for operator review
- `preanonymized_import/`: watcher-ready `.txt` plus `.json` sidecar pairs

The SAP conversion unit runs `manage.py import_sap_ish_zip` and writes
preanonymized watcher payloads into `preanonymized_import/`, where they then
enter the existing preanonymized watcher ingest path.

## LuxNix Audit Findings

The current LuxNix NixOS service is close to the runtime contract enforced by
the new readiness checks:

- host-generated `.env.systemd` writes `LX_RUNTIME_ROOT` and
  other host values only
- lx-annotate derives `STORAGE_DIR`, `PROTECTED_MEDIA_ROOT`, and streamable
  video root variables from the protected runtime root
- the service user receives writable `ReadWritePaths` for the protected runtime
  tree
- main runtime roots are created through `systemd.tmpfiles` with restrictive
  ownership and mode settings

The remaining deployment weakness is not the main storage roots but the import
subtree:

- watcher-facing subdirectories such as `video_import/`, `report_import/`, and
  `preanonymized_import/` are not all provisioned eagerly by `tmpfiles`
- some SAP-related subdirectories are created lazily by helper scripts instead
  of by the boot-time directory contract

For production operations, treat those watcher and SAP import directories as
required infrastructure, not convenience directories. A clean boot should not
depend on the first ingest helper script to make the runtime writable shape
exist.

The Nix module in `nix/module.nix`
documents a simpler packaged service shape. It does not cover the fuller
LuxNix topology described here, including the separate watcher, SAP-import,
and data-recovery units, so operators should treat the wheel deployment docs
plus active LuxNix host configuration as the current operational source of
truth for multi-service production setups.

The fleet-wide source-selection, release-worktree, temporary-file, and cleanup
rules are documented in the LuxNix `docs/deployment-guide.md`. Application
documentation does not override those host-level controls.

## Runtime Schema Gate And Feature-Tracker Alignment

The `lx-annotate` runtime schema gate and the `endoreg_db` feature tracker
answer different questions:

- the feature tracker records reviewed production-readiness evidence for a
  feature in the `endoreg-db` source repository
- the installed `endoreg_db` package determines the models, services, and
  upstream migrations available to the deployed application
- the installed dependency packages determine the canonical migration graph
  applied by this Django project
- the live database determines whether the required tables, columns,
  constraints, and existing rows are consistent

### Canonical Migration History Safety

LX-Annotate now uses the canonical migrations shipped by `endoreg_db` and
`lx-dtypes`. The earlier bridge migration modules are no longer included. An
existing database may contain either the canonical history or the complete
reviewed legacy history or a recognized contiguous prefix of that history.

Migration-history repair is intentionally not a registered Django system
check. Registered checks run before `migrate` and previously prevented an old
database from reaching the repair path. Run the explicit repair command before
`migrate` instead:

```bash
lx-annotate-manage repair_legacy_migration_history
lx-annotate-manage repair_legacy_migration_history --apply
lx-annotate-manage migrate --noinput
```

The first invocation is a read-only plan. `--apply` locks
`django_migrations` on PostgreSQL and atomically records only the canonical
prefix reviewed as schema-equivalent to the detected legacy leaf. For example,
legacy `endoreg_db` leaf `0038` maps through canonical `0059`; migrations
`0060` and later remain unapplied so Django executes them normally. The command
does not execute schema operations, delete legacy records, or inspect or alter
application payloads. It is idempotent for fresh, canonical, and already
repaired databases.

The repair contract is additive and does not pin a dependency version or the
complete canonical manifest. Future canonical migrations can be added without
invalidating older repair checkpoints. The command still refuses unknown
identities, gaps before a legacy leaf, an unreviewed legacy checkpoint, or a
history changed concurrently after the dry-run plan. Investigate those cases
instead of fabricating migration records manually.

Release acceptance still requires a successful repair plan, an empty canonical
migration plan, a fresh canonical database migration, runtime acceptance
checks, and normalized PostgreSQL schema comparison against the reviewed
bridge-release graph. Retain the canonical identities during rollback.

A tracker entry marked done therefore does not prove that a particular host has
the matching wheel or an up-to-date database. Conversely, a database
introspection failure does not prove that the tracker or installed package is
out of sync.

At application startup, `lx_annotate.checks.assert_runtime_checks_pass()` checks
the live database for the required `endoreg_db` tables, columns, constraints,
and constraint-compatible data. The migration management commands are excluded
from this startup gate so that `migrate` can repair an older schema. The web
runtime runs the gate after the migration stage has had that opportunity.

Interpret the check identifiers in two groups:

- `lx_annotate.endoreg_db_schema_introspection_failed` and
  `lx_annotate.endoreg_db_constraint_introspection_failed` mean that Django
  could not query the database. Check the endpoint, TLS mode, credentials,
  service ordering, and database-role permissions before reasoning about
  migration drift.
- `lx_annotate.endoreg_db_schema_table_missing`,
  `lx_annotate.endoreg_db_schema_column_missing`,
  `lx_annotate.endoreg_db_schema_constraint_missing`, and
  `lx_annotate.endoreg_db_constraint_violated` mean that connectivity worked
  and the checker found a concrete schema or data incompatibility.

The same connection failure may be reported repeatedly because each required
table, constraint, and data predicate is checked independently. The repetition
does not mean that several unrelated migrations failed.

### How The LuxNix Module Handles The Gate

The LuxNix module at
`/home/admin/luxnix/modules/nixos/services/lx-annotate-local` makes the
deployment sequence explicit:

1. `lx-annotate-runtime-env.service` writes
   `/var/lib/lx-annotate/.env.systemd`, including `DJANGO_DB_NAME`,
   `DJANGO_DB_USER`, `DJANGO_DB_HOST`, `DJANGO_DB_PORT`, and
   `DJANGO_DB_SSLMODE`. It copies the locally provisioned database password to
   the application configuration directory with mode `0600`; the environment
   file contains the password-file path, not the password.
2. When no external PostgreSQL host is configured, LuxNix enables and orders
   the application after `postgresql.service` and
   `postgres-endoreg-setup.service`. An external host removes those local
   service dependencies.
3. `lx-annotate-migrate.service` runs
   `lx-annotate-manage migrate --noinput` with the same generated database
   environment as the application services.
4. The master-key check requires the migration unit. Application and intake
   services start against the migrated schema and verified storage, then the
   application runs its live schema gate. Base-data reconciliation is an
   explicit maintenance operation after migrations, with conflicts recorded
   by its own unit.
5. `lx-annotate-acceptance.service` is the preferred post-deployment check
   because it exercises Django checks with the generated production
   environment as well as the encrypted-storage and Nginx handoff contracts.

The module's local database defaults are port `5433` and
`database.sslMode = "prefer"`, rather than the repository development shell's
fallback values. `scripts/env.nix` exports the selected value as
`DJANGO_DB_SSLMODE` to every application unit and wrapper. This is why a
traceback produced by an ad-hoc `devenv shell` without the generated LuxNix
environment does not describe the effective NixOS service configuration.

For an external PostgreSQL endpoint, set a fail-closed TLS mode and the
corresponding trust configuration explicitly. The module currently passes
`database.sslMode` through but does not assert that an external database uses a
non-fallback TLS policy. Do not use `prefer` as the security policy for
node-to-node database traffic.

LuxNix does not read or enforce the `endoreg-db/feature-tracking` YAML at host
startup. Release alignment remains a deployment responsibility: verify the
effective `lx-annotate` wheel or repository revision, its installed
`endoreg_db` version, the matching feature-tracker revision, and the live
database gate as separate pieces of evidence.

Host-level commands for diagnosing this gate are documented in the LuxNix
module's `Diagnostics.md`.

## Data Recovery Unit

Runtime paths come from `endoreg_db.utils.paths.get_runtime_paths()` and the
single `LX_RUNTIME_ROOT` setting. Video and PDF media share the central filename
policy; temporary media stays below the model's `transcoding` directory.

`scripts/migrate_data_dir.py` is a compatibility entrypoint for
`manage.py migrate_media_storage`. It accepts that command's arguments, defaults
to a dry run, and requires `--apply` plus the existing migration approvals for
changes. Legacy `--target`, `--repo-root`, and `--allow-merge` arguments are removed.
The command reconciles stored references and probable legacy filenames, rejects
ambiguous content, and retains source files unless verified deletion is explicitly
requested and permitted. The LuxNix streamable-migration service delegates to the
same video/PDF command.

The separate `recover_runtime_data` command accepts legacy source trees, preserves
existing destination files, and then invokes canonical media reconciliation.
Its target must equal `LX_RUNTIME_ROOT`; completion markers live under the model's
`logs` directory. Neither entrypoint establishes production migration approval.

## Reverse Proxy Strategy

Daphne should not serve large static bundles in production. The reverse proxy is
responsible for:

- serving `/static/` from `/var/lib/lx-annotate/staticfiles/`
- serving only explicitly public files at `/media/` from `/var/lib/lx-annotate/data/public_media/`
- handling `/protected_media/` as an internal location
- proxying dynamic requests to Daphne

The reference Nginx config lives in
`deployment_example/nginx-lx-annotate.conf`.

## LuxNix Strategy

The LuxNix module supports two runtime modes:

- `runtime.mode = "repo"` keeps the legacy repository/devenv startup path
- `runtime.mode = "wheel"` installs and starts the packaged wheel

That switch lives in
`/home/admin/luxnix/modules/nixos/services/lx-annotate-local/default.nix`.

Use `repo` mode for local development or legacy setups that still depend on a
live checkout. Use `wheel` mode for standardized production-style deployments.

In LuxNix wheel mode, the split is:

- app root and wheel virtualenv under the service user home
- runtime data and staticfiles under `/var/lib/lx-annotate`

### LuxNix Wheel Auxiliary Units

In the current LuxNix topology, the watcher and frame-export services are
conditional in wheel mode. They are only instantiated when explicit wheel-mode
commands are configured for them.

The packaged runtime exposes stable commands so LuxNix can call application
entrypoints directly instead of rebuilding Django, Celery, or watcher command
strings:

- `lx-annotate-web`
- `lx-annotate-manage`
- `lx-annotate-worker`
- `lx-annotate-watch`

Without those command values, these wheel-mode artifacts drop out of the
evaluated system configuration:

- `runLocalFileWatcher`
- `unit-lx-annotate-filewatcher.service`
- `runLocalExportFrames`
- `unit-lx-annotate-export-frames.service`

SAP import is different in the current LuxNix module. Its wheel-mode helper and
units are unconditional, so `lx-annotate-sap-import.service` and
`lx-annotate-sap-import.path` still evaluate even when watcher and export
commands are unset.

### LuxNix Master Key Permissions

Wheel mode uses encrypted Django storage during boot-time repair and runtime
storage initialization. That means the application service user must be able to
read the configured master key file.

Follow the [private key file contract](encrypted-storage-process.md#key-loading).
Provide the established key or keyring as a regular file owned by root or the
service account with no group or world permissions. Verify readability as
the actual service identity. Use host credential delivery when root-only
source files need to be presented to a non-root service. Group readability
alone fails the private-file check. Keep volume unlock material separate.

## Current Limits

- Host-level package drift must be managed explicitly because those binaries are
  no longer pinned by Nix in production.
- Database rollback on failed migrations is still an operator procedure, not an
  automated rollback path.

## Related Guides

- [Wheel Deployment](wheel-deployment.md)
- [Frontend Asset Deployment Contract](asset-deployment.md)
