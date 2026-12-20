# LX-Annotate

LX-Annotate helps clinical teams review and annotate videos, PDFs, and AI outputs.
It uses Django and Vue. The project began at Universitätsklinikum Würzburg, Bavaria.

## Guiding principle

**Shorten the path from procedure footage to a clinical report whose findings
can be traced back to the evidence.**

Our goal is one continuous workflow. AI flags moments worth reviewing. Clinicians
review the footage, correct suggestions, and link supporting images to findings.
The system drafts the report for clinician approval. Reviewed corrections can
then help improve future predictions through controlled training and evaluation.

## Start Here

Explore the project through the [documentation guide](docs/guides/general-documentation.md).
It links to clinical workflows, technical guidance, and a
[contribution roadmap](docs/guides/general-documentation.md#roadmap).
Contributions can include clearer guides, workflow feedback, tests, and code.

For local development, follow the [quick start](#quick-start-development).
For an unattended Linux host, choose a [headless installation](#headless-installation).
For Podman or Docker archives, start with the [container guide](container/README.md).
Feature requirements and verification evidence live in
[feature-tracking](feature-tracking/README.md).
Branches, pull request targets and releases follow [BRANCHING.md](BRANCHING.md).

## Highlights

- Django backend with REST APIs and optional OIDC authentication
- Vue 3 SPA frontend integrated with Django via `django-vite`
- File watcher for automated video and PDF processing
- Reproducible environments and application images via Nix

## Repository Layout

- `lx_annotate/` Django app and settings
- `frontend/` Vue 3 application
- `scripts/` operational tooling and file watcher scripts
- `data/` runtime data (raw videos, PDFs, model cache)
- `conf_template/` sample configuration templates
- `container/` Nix image workflow documentation and acceptance tests

## Quick Start (Development)

Follow the [local setup guide](docs/SETUP_GUIDE.md) from the repository root.
It covers the Nix development shell, private credentials, a dedicated
PostgreSQL database, the frontend build, migrations and catalogue import.

After setup, with the same development environment and database running, use
`python manage.py runserver 127.0.0.1:8000 --nostatic` and open <http://127.0.0.1:8000/>.
Development permits unauthenticated access by default. Keep it on loopback
and use synthetic data only.

## Tests

After setup, try a single backend test from the repository root in the
development shell. It checks that the repository map is connected and its
references resolve. The `-n 0` flag disables parallel workers.

```bash
python -m pytest -n 0 tests/system/test_structure_manifests.py::test_repository_graph
```

For the full backend suite, run `make test-real`. It validates the repository
map and runs pytest through `./scripts/run-backend-checks.sh`. The wrapper
loads the Nix runtime libraries and accepts pytest arguments if a focused
test fails to import a native dependency such as NumPy.

Run the frontend suite once with `npm --prefix frontend run test:unit -- --run`.

## Environment Variables and Secrets

Production secrets are injected by the host system, LuxNix, or another secret
manager. For local development, provision the private files described in the
[setup guide](docs/SETUP_GUIDE.md).

`secretspec.toml` is the tracked environment contract. It defines profile
defaults and variable names, but it must not contain real production secrets.
The Django settings flow is:

- `secretspec.toml`: declares environment variables and profile defaults.
- `lx_annotate/settings/config.py`: parses environment values into typed app
  config.
- `lx_annotate/settings/settings_prod.py`: applies production security policy
  and fails startup when required settings are missing.

Production should prefer secret-file variables such as
`DJANGO_SECRET_KEY_FILE`, `DJANGO_DB_PASSWORD_FILE`,
`DJANGO_KEYCLOAK_CLIENT_SECRET_FILE`, and `LX_ANNOTATE_MASTER_KEY_FILE`.
Compatibility aliases from the current secretspec contract are also accepted,
including `ALLOWED_HOSTS`, `OIDC_RP_CLIENT_ID`, `OIDC_RP_CLIENT_SECRET`, and
`TIME_ZONE`.

Production check example:

```bash
secretspec --provider dotenv --profile production \
  python -m django check --settings=lx_annotate.settings.settings_prod
```

See `docs/guides/wheel-deployment.md` for the full runtime contract and
<https://secretspec.dev/> for secretspec usage.

## Frontend

See the [frontend guide](frontend/README.md) for Vite development,
build commands, and TypeScript checks.

## File Watcher

Django's development server starts the watcher automatically. Use only
synthetic files in the three folders under `$LX_RUNTIME_ROOT/import/` —
`video_import/`, `report_import/`, and `preanonymized_import/`.

To run the watcher on its own, stop the development server and run
`python manage.py run_filewatcher` in the same development environment.
See the [watcher guide](docs/guides/watcher-scans.md) for one-shot scans.

## Production HLS Materialization

Production video playback uses HLS as the safe streaming path. The watcher or
API first creates an `UploadJob`. The import then stores the source video behind
the encrypted storage boundary, creates the anonymized `processed_file`, and
finalizes the video record. After that point the processed video can be
materialized into HLS.

Materialization is handled by the Django/Celery task
`endoreg_db.tasks.video_hls_materialization`. The task creates or updates a
`VideoHlsArtifact` record, reads the processed video through the storage
boundary, and streams it to FFmpeg. FFmpeg writes a `playlist.m3u8` file and
`seg_*.ts` segments into the protected streamable video root. The HLS segments
are encrypted with FFmpeg's native HLS encryption, while the HLS content key is
managed separately and served through the key endpoint.

Nginx does not serve proprietary `LXENC01` encrypted storage files. Django
returns protected media responses with `X-Accel-Redirect`, and Nginx only
offloads the standard HLS artifacts from the protected media area. Progressive
MP4 streaming is legacy compatibility behavior and redirects to the processed
HLS playlist in production.

The LuxNix runtime exposes two HLS systemd services:

- `lx-annotate-hls-backfill.service`: automatic boot and upgrade dispatcher for
  missing processed-video HLS artifacts. It runs after migrations, base data
  loading, and encrypted-storage validation.
- `lx-annotate-hls-materialization.service`: manual dispatcher for audited
  repair runs. It is exposed but not started by any target.

Both services call the same guarded wrapper,
`runLxAnnotateHlsMaterialization`. The wrapper always uses processed HLS,
dispatches work to the `ffmpeg_media` queue, and rejects unsafe overrides such
as `--force`, `--inline`, and `--artifact-kind`.

Operational requirements:

- the migration containing the `VideoHlsArtifact` model must be applied to the
  production database
- `SERVE_WITH_NGINX=true` and `NGINX_PROTECTED_MEDIA_URL` must match the Nginx
  protected-media configuration
- the `ffmpeg_media` Celery worker must be running and able to reach Redis
- every worker on that Redis broker must use the same
  `CELERY_VISIBILITY_TIMEOUT_SECONDS` value, and it must exceed both the
  longest late-ack task and `FFMPEG_TRANSCODE_TIMEOUT_SECONDS`
- the master key must be readable for encrypted storage and HLS key operations
- `check_production_hls_readiness` must pass against the production database

Upgrade behavior is intentionally idempotent. The backfill dispatcher runs
without `--force`; existing READY artifacts with valid playlist and segment
files are returned as `already_ready`, while missing or inconsistent artifacts
are materialized or fail loudly.

## Ingress Modes

`lx-annotate` supports two first-class ingest boundaries:

- `watcher`: trusted local drop-folder ingestion for files written into the
  runtime import directories
- `api`: authenticated web/API upload ingestion for remote clients and hub-style
  integrations

These are parallel ingress modes, not competing ones. The contract for new
development is:

- both ingress modes remain supported
- both ingress modes create `UploadJob` records
- both ingress modes converge on the shared ingest and managed-storage services
  after boundary-specific checks

The watcher remains the right boundary for local system dropoff and SAP-style
handoff flows. The API remains the right boundary for authenticated remote
uploads and future hub integrations.

## Hub Contract Upgrade

When upgrading to the hub-aware ingest model in `endoreg_db`, treat these as
deployment requirements for LuxNix and host environments:

- use `center_key` for machine-facing API payloads and automation (not mutable
  center display names)
- set `ENDOREG_DEPLOYMENT_ROLE` explicitly to one of:
  `central_hub`, `site_node`, `standalone`
- for `central_hub`, require authenticated API uploads with declared
  `center_key`; do not rely on default-center fallback for API ingest
- keep `STORAGE_DIR` inside
  `LX_ANNOTATE_ENCRYPTED_DATA_DIR`
- run package migrations during upgrade so upload-job and content-hash lifecycle
  changes are active

Deployment role matrix:

- `standalone`: local deployment, no hub transfer receiver behavior
- `site_node`: networked node behavior without central hub receiver policy
- `central_hub`: strict hub ingest policy, authenticated API uploads with
  explicit `center_key`, and production mTLS transfer contract

## Hub Export

Outbound hub transfer is tracked as a separate sender workflow from ingest.

- only anonymized resources are eligible for outbound transfer
- the sender exports processed media only
- resources must be explicitly marked for upload before they are queued
- the Hub Export UI is a dedicated workflow page derived from the
  anonymization overview and remains separate from the legacy annotation
  segment export screen

The sender-side workflow contract is documented in
[docs/guides/hub-export-workflow.md](docs/guides/hub-export-workflow.md).

## Configuration

- Development checks the repository root for `.env` first, then `$LX_RUNTIME_ROOT/.env`.
- Settings are driven by environment variables (see `secretspec.toml` defaults).
- Sample configs live in `conf_template/`.

## Headless installation

**Clinical LX-Annotate on LuxNix requires verified LUKS2 root encryption.**
Run [`devenv shell luxnix setup`](https://github.com/wg-lux/luxnix/blob/main/docs/getting-started.md#choose-a-root-encryption-workflow)
from the LuxNix checkout. After a cold boot, choose **2** on the installed
host to verify storage before clinical use.

| Target | Start here |
| --- | --- |
| Rootless Podman, CPU or NVIDIA | [Build, verify and recheck an image candidate](container/README.md) |
| Linux server with Python 3.12 and systemd | [Install the reviewed wheel](docs/guides/wheel-deployment.md#deployment) |
| Nix package or managed LuxNix host | [Select the runtime and verify service startup](docs/guides/deployment-strategy.md#headless-startup) |

Each path includes the frontend. The server needs no desktop, browser, Node.js
or Vite development process. Use a separate workstation for browser acceptance.
Keep the encrypted data mount, secret files and database outside the artifact.
Production uses `LX_RUNTIME_ROOT` for the absolute protected data root.

## Nix Builds

From a clean reviewed checkout, build the package and verify its installed
assets without loading Django or connecting to a database.

```bash
nix build .#lx-annotate --no-update-lock-file
./result/bin/lx-annotate-check-static --installed
```

The repository flake also exposes the existing `devenv` environment as a Nix
dev shell:

```bash
nix develop --no-pure-eval
```

This evaluates [`devenv.nix`](devenv.nix) through
the top-level `flake.nix`, so the same shell can be entered either with
`devenv`/`direnv` or directly through `nix develop`.

## Wheel Deployment

Release builders use `make package` to build and verify the frontend and
package the wheel and source distribution. See the [asset contract](docs/guides/asset-deployment.md)
and [wheel guide](docs/guides/wheel-deployment.md) for installation,
migration safety, service configuration and acceptance. The standalone
examples under `deployment_example/` require site-specific configuration.
Managed LuxNix hosts use their reviewed host modules and wheel pins.

## Containers

The single image workflow builds with Nix, loads the immutable image, runs
isolated acceptance tests, and writes a release record only after success:

```bash
nix run .#image-release -- /absolute/durable/path/to/new-release
```

Run from a clean, reviewed Git checkout. See [the image workflow](container/README.md)
for prerequisites, resulting pins and the migration boundary for current wheel hosts.

## Import monitoring

The anonymization overview presents import, anonymization, HTTP Live Streaming
(HLS) materialization, annotation, and source cleanup as separate state axes.
Import jobs expose stable error codes and safe operator messages. A `retrying`
job is a transient dispatch failure with a bounded attempt count and next retry
time; `error` and `lost` are terminal and require operator review or a safe
reimport. Duplicate imports are identified by `duplicate_content`, never by
parsing exception text.

Raw and processed HLS are tracked independently as `queued`, `materializing`,
`ready`, or `failed`, with source and target generation identifiers and the
triggering upload job when available. Active import or HLS work disables
competing row actions. Quarantine rows are read-only and show their review
state and permitted next step without exposing filesystem paths or raw
technical errors.

The operational state matrix, retry policy, error-code catalog, diagnostics,
and quarantine workflow are maintained in the endoreg-db
`docs/hub_ingest_operations.md` runbook. Feature readiness is tracked only in
`feature-tracking/ImportMonitoring.yml` in endoreg-db.

## License

MIT. See `LICENSE`.
