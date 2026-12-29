# Wheel Deployment

This guide documents the production deployment path for `lx-annotate` when the
application is built in CI as a Python wheel with frontend staticfiles included.

## Scope

- CI builds the frontend with Node.js and packages the result with `hatchling`.
- Production installs the wheel into a regular Python virtualenv.
- Production still needs host-level binaries for media and OCR workloads.

## Package indexes

The production PyPI trusted publisher uses `wg-lux/lx-annotate`, workflow
`publish.yml`, and environment `pypi`. A version tag or published release
runs the shared wheel checks before publishing the verified artifact by ID.
The tag must match the package version and the approved commit.

For a development build, dispatch `wheel-testpypi.yml` manually and select
`publish_to_testpypi`. This uses the separate `testpypi` environment and
TestPyPI index. The default manual run only builds and verifies the wheel.

## Promote a CI wheel to LuxNix

After approved stable PyPI publication, `propose-luxnix` downloads the tested
artifact by ID and matches the commit, version and wheel digest to release
evidence and PyPI. It opens a `release/lx-annotate-VERSION` pull request
against `wg-lux/luxnix` main for the shared wheel URL and SHA-256. TestPyPI,
development builds and failed publication cannot trigger promotion.

Configure the protected `luxnix-promotion` environment for trusted release
tags only. Scope its `LUXNIX_PROMOTION_TOKEN` to LuxNix contents and pull
requests read/write. Require review on main and prevent the automation
identity from bypassing branch protection. Keep controller credentials in
LuxNix. If indexing or proposal creation fails after publication, retry the
failed job with the same artifact. A different existing branch tree, changed
release bytes or a downgrade requires investigation.

Review the shared pin and any per-host overrides before merging the pin alone.
Follow the [protected LuxNix rollout](https://github.com/wg-lux/luxnix/blob/main/docs/deployment-guide.md#release-lx-annotate-to-active-machines).
Verify the exact plan, backup, schema compatibility and free space for the
previous runtime before approving a full system switch. A failed preflight
leaves the active generation in place. Failed startup or acceptance after
activation triggers host-local wheel and generation recovery. Verify restored
service health separately. Other successful hosts retain the release. Keep
writers stopped on a schema mismatch and reconcile data independently.
An open pull request or a successful publication provides no host acceptance.

## Local child packages for LX-Annotate 1.9.6

Start from the local EndoReg DB 2.0.1 baseline at
`86ef9e8dfd41977a487a289523cb2737dd5e8d51`. Its dependency declarations
determine which child versions to rehearse. Record the final reviewed
revisions and wheel SHA-256 digests when pins change.

1. Build and verify changed leaf packages from their local checkouts first.
   The baseline pins `lx-dtypes==0.9.3`. A different local data-model version
   requires a coordinated compatibility check. Give the corrected anonymizer
   a new release version before publishing it. The published 1.1.6 and the
   edited checkout have different PDF redaction behavior.
2. Update EndoReg DB's exact child requirements and lock after the child
   releases. Build EndoReg DB with its `scripts/release_wheel.sh`, verify the
   installed wheel and publish the reviewed database package before LX.
3. Update LX's requirements and lock to the released versions. Install the
   candidate in isolation without sibling source overrides. Verify the wheel
   digests, migration paths, hub access and deletion denials, PDF redaction,
   video masking and replay before releasing LX last.

For pre-release testing, install the locally built wheels by explicit path
in a disposable environment. Verify import locations and archive hashes.
Keep this evidence separate from the final index installation and never
publish a same-version rehearsal build.

## Published Dependencies

Use Python 3.12. Read the selected release's `pyproject.toml`, `uv.lock`
and [dependency evidence](https://github.com/wg-lux/lx-annotate/blob/main/feature-tracking/reports/dependency-wheel-verification.yml).
The wheel declares dependencies, but pip does not consume `uv.lock`.
Supply reviewed constraints and a controlled package source. Check the
resolved application, `endoreg-db` and `lx-dtypes` versions against the
reviewed release before activation. Keep builds that require Rust/Cargo
and a C linker on the builder.

For container and Nix hosts, use the [headless startup guide](deployment-strategy.md#headless-startup).
The standalone installer below targets a dedicated systemd host.

## Installed service interface

Use a disposable Linux environment with the candidate wheel, its resolved
dependencies and pytest installed. The release workflow checks the installed
application before publication. To repeat that check locally, set
`CANDIDATE_PYTHON` to the absolute path of the candidate interpreter and
`RELEASE_VERSION` to the expected version from release evidence.

```bash
PACKAGE_VERSION="${RELEASE_VERSION:?}" PYTEST_DISABLE_PLUGIN_AUTOLOAD=1 \
  "${CANDIDATE_PYTHON:?}" -I -m pytest -c /dev/null -p no:cacheprovider --noconftest -q \
  tests/system/test_console_scripts_contract.py::test_installed_service_interface
```

The check enforces the wheel’s declared EndoReg DB and LX-Dtypes requirements.
It uses the application’s native HTTP Live Streaming (HLS) capability check
(`hls_state_machine/hls_state_v1`) and calls the Rust reconciliation decision
for both active and stale work without changing any job.

The check resolves each public launcher through installed metadata, checks the
executable next to the interpreter and asks the installed `lx-annotate-manage
help --commands` for the Django registry. Keep `test_production_celery_routing.py`
beside the probe. Its isolated production settings fixture places runtime data
and synthetic credentials in temporary storage, including on read-only Nix
installations. Pytest suppresses deployment readiness checks. This verifies
command availability without running migrations or starting a server. Update
the required commands when LuxNix units or the application CLI change.

All inspected 1.9.1, 1.9.3, 1.9.4 and 1.9.5 wheels expose the same 15 console scripts.
Their Django commands differ. The 1.9.1 wheel lacks `site_monitor` and
`reclaim_media_storage`. The 1.9.3 wheel includes only the former. Both 1.9.4
and 1.9.5 include these commands. The check targets the current interface. Keep units
requiring missing commands disabled on older deployments. Compare the candidate
digest with the reviewed pin even when the version matches.

## Host Packages

On a Debian or Ubuntu host where `python3` is Python 3.12, review and run

```bash
sudo ./deployment_example/bootstrap-host.sh
```

The bootstrap script uses sudo and apt. Provision the following packages
through host management for unattended installs.

- `python3`, `python3-venv`, `rsync`
- `ffmpeg`
- `tesseract-ocr`, `tesseract-ocr-eng`, `tesseract-ocr-deu`
- `libgl1`, `libglib2.0-0`, `libxcb1`

Also provision Bash, sudo, systemd, curl, cmp, the CA trust chain and Nginx.
Run `python3 --version`, `ffmpeg -version` and `tesseract --list-langs`.
Confirm the required OCR languages and `TESSDATA_PREFIX` on this distribution.

Because these host binaries come from the OS package manager rather than Nix,
minor package drift is now an operational concern. Treat FFmpeg and Tesseract
updates as deployment changes: review them, pin or hold them if needed, and
update `deployment_example/bootstrap-host.sh` whenever runtime dependencies change.

## Runtime Contract

Have the host administrator render `/var/lib/lx-annotate/.env.systemd`
from `deployment_example/.env.systemd.example`. Restrict write access to
trusted administrators. The example scripts source this file with Bash and
the units use `EnvironmentFile=`. Use simple assignments, quote spaces,
and exclude shell expressions and inline secrets. Supply site values for

- `DJANGO_SECRET_KEY_FILE`
- `DJANGO_SALT_FILE` and `LX_ANNOTATE_MASTER_KEY_FILE`
- `DJANGO_DB_*` including `DJANGO_DB_PASSWORD_FILE` and `DJANGO_DB_SSLMODE`
- `CELERY_BROKER_URL`, `KEYCLOAK_BASE_URL`, `KEYCLOAK_REALM`,
  `OIDC_RP_CLIENT_ID` and `ENFORCE_AUTH=1`
- `DJANGO_KEYCLOAK_CLIENT_SECRET_FILE`
- host/origin values such as `BASE_URL`, `DJANGO_ALLOWED_HOSTS`,
  `DJANGO_CSRF_TRUSTED_ORIGINS`, and `DJANGO_CORS_ALLOWED_ORIGINS`

Keep these runtime values explicitly defined:

- `LX_RUNTIME_ROOT=/var/lib/lx-annotate/data`, equal to
  `LX_ANNOTATE_ENCRYPTED_DATA_DIR`; endoreg-db no longer reads legacy data-root
  aliases as its runtime root
- `TESSDATA_PREFIX=/usr/share/tesseract-ocr/5/tessdata`
- `PYTORCH_ALLOC_CONF=expandable_segments:True`

In LuxNix, set `services.luxnix.lxAnnotateLocal.runtime.identitySaltFile` to the
provisioned file containing the **established** identity-hashing salt. The
module exports that handle to service wrappers and both runtime environment
files. Provision it before migration, bootstrap, web, and worker startup. It
must be a regular file (not a symlink), readable by the service account, owned
by that account or root, with no group or other permissions (normally `0600`).
Its value must be one nonblank, non-default line. Inline `DJANGO_SALT` does not
satisfy production startup. Do not generate a new salt to make an upgrade start:
changing it changes identity hashes and requires an identity migration review.

The previous backend silently used `default_salt` when `DJANGO_SALT` was absent.
The new loader rejects that literal even inside a correctly provisioned file.
Migration `0081_sensitive_meta_identity_fingerprint` adds empty fingerprint
fields; it does not rehash or migrate legacy identities. A deployment that used
the default is therefore blocked pending an explicit identity migration and
review of preserved patient/examination links. Creating a fresh secret or
copying the old default into a file does not provide a compatible upgrade.

Set deployment role explicitly:

- `ENDOREG_DEPLOYMENT_ROLE=central_hub|site_node|standalone`

Role matrix:

- `standalone`: local deployment behavior
- `site_node`: networked node behavior without central receiver policy
- `central_hub`: strict ingest + transfer receiver profile

Prefer secret file references such as `DJANGO_SECRET_KEY_FILE`,
`DJANGO_DB_PASSWORD_FILE`, and `LX_ANNOTATE_MASTER_KEY_FILE` over literal
secret values. Do not add shell tracing such as `set -x` to deployment scripts
or service wrappers, and restrict `journalctl` access to trusted operators on
the host.

The runtime layout is intentionally split:

- code and virtualenv under the service user home
- data, staticfiles, and `.env.systemd` under `/var/lib/lx-annotate`

This split is required for encrypted data storage and tighter filesystem access
control around patient data.

### Deployment wheel staging cleanup

LuxNix stages the install input at one bounded path below the wheel application
root: `.install-wheel.whl`. The installed virtual environment and immutable Nix
source retain deployment provenance; version-named wheel copies below
`/var/lib/lx-annotate` are staging artifacts, not rollback releases.

After the coordinated endoreg-db command is installed, inventory obsolete
top-level staging files as the runtime service account. Dry-run is the default:

```bash
lx-annotate-manage reap_runtime_wheel_staging \
  --runtime-root /var/lib/lx-annotate
```

Review `candidate_count`, `candidate_bytes`, and every candidate name. The
command accepts only valid `lx-annotate` wheel filenames, rejects symlinks,
malformed matching names, noncanonical roots, oversized inventories, and files
whose identity changes during the operation. It never descends into the data
tree. Apply only after the reviewed dry-run and active-generation check:

```bash
lx-annotate-manage reap_runtime_wheel_staging \
  --runtime-root /var/lib/lx-annotate \
  --apply
```

Each deletion uses the endoreg-db filesystem wrapper and emits a structured
file-operation event. For a reviewed wheel that contains the command, enable
`services.luxnix.lxAnnotateLocal.runtime.enableObsoleteWheelCleanup`; LuxNix
then runs the same apply command as the service owner after successful
migrations. The option defaults off so an older compatible wheel cannot fail
startup because it lacks the command. Repeated cleanup runs are idempotent.
Rollback continues through the selected immutable Nix generation and its
locked wheel input, not through copies retained in the protected runtime root.

### Database compatibility and stale boot generations

Before migration, legacy-history repair, or runtime startup, the reviewed release
must run `lx-annotate-manage check_migration_compatibility`. This read-only command
rejects applied dependency migrations absent from the installed canonical or
explicitly supported legacy contract. Recognized legacy history still uses the
existing explicit repair procedure; the check never rewrites migration records.
Passing this check does not establish physical schema equivalence or replace
normal migrations and runtime schema checks.

The September 7 gc-10 incident demonstrated why selecting an older immutable
generation is insufficient for safe rollback: its installer downgraded the shared
environment to lx-annotate 0.9.51/endoreg-db 1.0.8.0 while the database retained
migrations through 0076 and the package stopped at 0056. Required HLS columns were
then absent from the model. Repeating those inserts cannot repair incompatibility.
Do not drop constraints, add database defaults, or rewrite history to hide it.

LuxNix must reject package downgrades before replacing the shared environment.
Previously deployed boot generations retain their old installer scripts and do
not acquire new safeguards automatically. Recovery therefore requires a reviewed
schema-compatible release and generation selection, followed by durable unit,
archive, worker, capacity, and browser acceptance before job replay. Temporary
overrides under `/run/systemd/system.control` do not establish reboot readiness.

## Settings And Secretspec

Runtime configuration has three layers:

- `secretspec.toml` is the deployable environment contract. It lists the
  variables that development, CI, LuxNix, and systemd-style deployments are
  expected to provide.
- `lx_annotate/settings/config.py` converts environment values into the typed
  `AppConfig` object used by Django settings. It parses comma-separated list
  values, booleans, paths, secret-file references, and accepted legacy aliases.
- `lx_annotate/settings/settings_prod.py` applies production policy. It turns
  off debug mode, configures static assets, CORS, CSRF, Keycloak, database
  settings, and security headers, then fails startup if required production
  secrets or origins are missing.

The settings loader accepts values from the process environment and from an
explicit env file when one is passed by the base settings module. Env files may
use plain `KEY=value` lines or `export KEY=value` lines. Base settings take the first matching value from the selected file and
then the process environment. Production also reloads configuration from
the process environment. Keep the systemd file, its protected copy and the
maintenance environment consistent.

For list values, use comma-separated strings:

```bash
DJANGO_ALLOWED_HOSTS=annotate.example.test,localhost
DJANGO_CSRF_TRUSTED_ORIGINS=https://annotate.example.test
DJANGO_CORS_ALLOWED_ORIGINS=https://frontend.example.test
```

Prefer the canonical Django-prefixed names in new deployments:

- `DJANGO_ALLOWED_HOSTS`
- `DJANGO_CSRF_TRUSTED_ORIGINS`
- `DJANGO_CORS_ALLOWED_ORIGINS`
- `DJANGO_KEYCLOAK_CLIENT_ID`
- `DJANGO_KEYCLOAK_CLIENT_SECRET_FILE`
- `DJANGO_TIME_ZONE`

The loader also accepts these aliases for compatibility with existing
secretspec and Keycloak conventions:

- `ALLOWED_HOSTS` for allowed hosts
- `OIDC_RP_CLIENT_ID` for the Keycloak/OIDC client id
- `OIDC_RP_CLIENT_SECRET` for the Keycloak/OIDC client secret
- `TIME_ZONE` for the Django time zone

Use secret file variables for production secrets whenever possible:

- `DJANGO_SECRET_KEY_FILE`
- `DJANGO_DB_PASSWORD_FILE`
- `DJANGO_KEYCLOAK_CLIENT_SECRET_FILE`
- `LX_ANNOTATE_MASTER_KEY_FILE`

Keep the established master key local to the node. Use the
[private file or keyring contract](encrypted-storage-process.md#key-loading).
Production rejects inline master keys.

Production startup requires these values to resolve to non-empty settings:

- `DJANGO_SALT_FILE` or an approved identity keyring
- `DJANGO_SECRET_KEY` or `DJANGO_SECRET_KEY_FILE`
- `DJANGO_ALLOWED_HOSTS` or `ALLOWED_HOSTS`
- `DJANGO_CSRF_TRUSTED_ORIGINS`
- `DJANGO_CORS_ALLOWED_ORIGINS`
- `DJANGO_DB_PASSWORD` or `DJANGO_DB_PASSWORD_FILE`
- `DJANGO_KEYCLOAK_CLIENT_SECRET`, `OIDC_RP_CLIENT_SECRET`, or
  `DJANGO_KEYCLOAK_CLIENT_SECRET_FILE`

### Secretspec Usage

Use `secretspec.toml` as the source of variable names and profile defaults. The
tracked defaults are not production secrets; production values must come from
the host secret manager, an operator-owned env file, or LuxNix-generated
environment.

For local development follow the
[setup guide](../SETUP_GUIDE.md).
For the installed application, run `lx-annotate-manage check` in the
service environment, outside the source checkout.

For systemd deployments, generate or maintain `/var/lib/lx-annotate/.env.systemd`
with the same variable names from `secretspec.toml`, then load it through
`EnvironmentFile=` in the service unit. Keep file permissions restricted to the
service user and trusted operators.

Set `LX_RUNTIME_ROOT` to the absolute protected mount. If provided,
`LX_ANNOTATE_ENCRYPTED_DATA_DIR` must refer to the same location.

The app-owned variables are the values lx-annotate derives or defaults from the
application contract:

- `DJANGO_SETTINGS_MODULE`, `DJANGO_SETTINGS_MODULE_PRODUCTION`, and
  `DJANGO_ENV`: packaged runtime settings defaults.
- `STATIC_URL`, `MEDIA_URL`, `NGINX_PROTECTED_MEDIA_URL`, and
  `SERVE_WITH_NGINX`: application URL defaults for static and protected media
  handoff.
- `LX_ANNOTATE_DATA_DIR`: compatibility alias for the protected runtime root.
- `DATA_DIR`: legacy compatibility alias for the protected runtime root.
- `STORAGE_DIR`: managed storage subtree, normally
  `${LX_ANNOTATE_ENCRYPTED_DATA_DIR}/storage`.
- `PROTECTED_MEDIA_ROOT`: Nginx/Django protected-media handoff root, normally
  the same managed storage subtree.
- `LX_ANNOTATE_STREAMABLE_VIDEO_ROOT`,
  `LX_ANNOTATE_STREAMABLE_VIDEO_RAW_ROOT`, and
  `LX_ANNOTATE_STREAMABLE_VIDEO_PROCESSED_ROOT`: streamable video subtrees under
  `${STORAGE_DIR}/streamable_videos`.

The host-owned variables are the values a deployment must supply or source from
its secret manager:

- root and service paths: `LX_RUNTIME_ROOT`, `XDG_DATA_HOME`,
  `DJANGO_STATIC_ROOT`, `HOME_DIR`, `WORKING_DIR`, and optional watcher paths
  such as `WATCHER_VIDEO_DIR`.
- network and role values: `DJANGO_HOST`, `DJANGO_PORT`, `BASE_URL`,
  `DJANGO_ALLOWED_HOSTS`, `ALLOWED_HOSTS`, `DJANGO_CORS_ALLOWED_ORIGINS`,
  `DJANGO_CSRF_TRUSTED_ORIGINS`, `ENDOREG_DEPLOYMENT_ROLE`, and hub transfer
  flags.
- secret handles and service endpoints: `DJANGO_SECRET_KEY_FILE`,
  `DJANGO_DB_PASSWORD_FILE`, `LX_ANNOTATE_MASTER_KEY_FILE`, `DJANGO_DB_*`,
  `OIDC_RP_CLIENT_ID`, `DJANGO_KEYCLOAK_CLIENT_SECRET_FILE`, and
  `CELERY_BROKER_URL`.
- worker-delivery policy: `CELERY_VISIBILITY_TIMEOUT_SECONDS`. Keep the same
  value on every Celery consumer sharing a Redis broker. It must be strictly
  greater than every late-ack task limit and `FFMPEG_TRANSCODE_TIMEOUT_SECONDS`;
  the production default is 90000 seconds for the 86400-second FFmpeg ceiling.
  Restart all consumers together after changing it because Kombu captures the
  value when each broker channel is created.

The application should not generate or manage encryption keys itself. A
dedicated LuxNix service or external KMS/secrets system should own key
management and unlock policy.

### Environment-variable lifecycle

There are four distinct layers. Treating them as interchangeable is the main
source of deployment-only configuration bugs:

1. `secretspec.toml` is the application contract and local-development catalog.
   It declares names, descriptions, safe defaults, and file handles. It never
   contains production secret material.
2. LuxNix host options select production values. LuxNix renders those values
   into `/var/lib/lx-annotate/.env.systemd` and the compatibility copy below the
   protected data root. Systemd services and maintenance commands must receive
   the same contract.
3. `lx_annotate.settings.settings_base` converts external strings once into
   typed Django settings. Code in `endoreg_db` reads those uppercase Django
   settings; defining an environment variable alone is insufficient if the
   settings module does not export it.
4. Runtime validation checks the referenced secret file's existence, format,
   permissions, ownership, and cryptographic identity. A configured path proves
   only that the handle was propagated, not that the key is usable.

The inbound Hub receiver requires this complete set:

| Variable | Owner and format | Purpose |
| --- | --- | --- |
| `ENDOREG_DEPLOYMENT_ROLE` | host; enum | Must be `central_hub` for intake. |
| `ENDOREG_ENABLE_INCOMING_HUB_TRANSFERS` | host; boolean | The single Django receiver switch; no compatibility alias is rendered. |
| `ENDOREG_HUB_TRANSFER_REQUIRE_SECURE_TRANSPORT` | host; boolean | Keeps HTTPS enforcement fail closed. |
| `ENDOREG_HUB_TRANSFER_REQUIRE_MTLS` | host; boolean | Requires the reverse proxy's verified client identity. |
| `ENDOREG_HUB_TRANSFER_MTLS_META_KEY` / `..._VALUE` | host; strings | Django META key and expected success marker forwarded by Nginx. |
| `ENDOREG_HUB_TRANSFER_MAX_UPLOAD_BYTES` | host; positive integer bytes | Django's encrypted-envelope limit; align it with Nginx. |
| `ENDOREG_HUB_TRANSFER_RECIPIENT_PRIVATE_KEY_FILES` | host; comma-separated absolute paths | Current key first, optionally followed by retiring keys during rotation. Values are PEM file handles, never PEM contents. Paths may not contain commas. |
| `ENDOREG_HUB_TRANSFER_REQUIRE_ROOT_OWNED_PRIVATE_KEYS` | host; boolean | Normally `true`; permits only root-owned recipient private keys. |

The sender uses the public counterpart through
`LX_ANNOTATE_HUB_EXPORT_RECIPIENT_PUBLIC_KEY_FILE`. Never copy the Hub private
key to a sender, put it into `secretspec.toml`, write it into the Nix store, or
embed it in an environment variable. Environment files containing only secret
paths are still sensitive configuration and should remain mode `0640` or
stricter.

For rotation, install the new private key before publishing its public key to
senders, render both private-key paths on the Hub, restart and verify the Hub,
then switch senders. Remove the retiring key only after every envelope created
with its public key has either completed or expired. Restart affected services
after any env-file or keyring-list change; a file replacement at the same path
still needs an operational verification of the loaded key identity.

Before allowing a large retry, verify the effective process contract rather
than only the interactive shell:

```bash
systemctl show lx-annotate --property=EnvironmentFiles --property=User
```

Run `lx-annotate-manage check` through the installed service wrapper
with the same credentials and environment as the receiver.

Do not print secret contents during diagnosis. Record variable names, resolved
paths, boolean policy, file metadata, public-key fingerprints, application
version, and service restart time. A startup failure for a missing receiver
keyring is intentional: it prevents a multi-gigabyte upload from failing only
after transfer.

## Knowledge-base startup gate

Before migrations or any Django service starts, run the CLI shipped by the
installed `lx-dtypes` dependency:

```bash
lx-dtypes-kb-registry bootstrap --registry "$LX_DTYPES_KB_REGISTRY"
```

The command provisions the registry, reuses matching validation receipts,
preserves a valid custom active identity, and exits nonzero for malformed or
unloadable state. LX-Annotate does not provide a compatibility wrapper for this
command. Deployment must stop when the gate fails.

## Ingress Contract

`lx-annotate` supports two first-class ingest boundaries:

- `api`: authenticated remote upload intake through `/api/upload/`

Both boundaries now converge on the shared `endoreg_db.services.hub` ingest services
and create `UploadJob` records with normalized provenance. The watcher
is not a separate import stack anymore; it is a boundary adapter over the same
core ingest contract.

Hub-mode policy is intentionally asymmetric:

- `watcher` may keep default-center behavior for trusted local drop zones
- `api` in `ENDOREG_DEPLOYMENT_ROLE=central_hub` requires authenticated callers and declared
  `center_key`
- `/api/upload/` is the primary hub boundary
- `/api/media/hub/transfers/` is the secondary boundary in `central_hub` role

For `ENDOREG_DEPLOYMENT_ROLE=central_hub`:

- API uploads must be authenticated
- API uploads must declare `center_key` and do not use default-center fallback
- production deployments must use a non-SQLite database

For production hub deployments, operators should assume that incorrect center
resolution is a clinical data-isolation failure. Treat `center_key` as the only
machine-facing center identifier in automation and integrations.

## Storage Recommendations

Follow the [protected storage requirements](deployment-strategy.md#storage-recommendations).
Keep the managed storage subtree below `LX_RUNTIME_ROOT`. A hub requires
durable storage for media and uploads across restarts.

## Hub Deployment Profile

For `ENDOREG_DEPLOYMENT_ROLE=central_hub`, the minimum deployment contract is:

- PostgreSQL or another durable multi-user production database
- explicit `DJANGO_DB_*` configuration or `DATABASE_URL`
- explicit `LX_RUNTIME_ROOT`
- encrypted managed storage enabled
- authenticated API access before exposing `/api/upload/`
- center-scoped operational monitoring and log retention

Use PostgreSQL for both the documented development path and hub deployment.

## Secure Hub Transfer

If the deployment enables `/api/media/hub/transfers/`, treat it as a stricter
boundary than `/api/upload/`.

The channel retains the Phase 1 transport and authentication requirements:

- secure transport is required:
  `ENDOREG_HUB_TRANSFER_REQUIRE_SECURE_TRANSPORT=true`
- proxy-verified mTLS is required:
  `ENDOREG_HUB_TRANSFER_REQUIRE_MTLS=true`
- Django must receive the proxy attestation through:
  `ENDOREG_HUB_TRANSFER_MTLS_META_KEY`
  and
  `ENDOREG_HUB_TRANSFER_MTLS_META_VALUE`

On LuxNix-managed hosts, the `lx-annotate-local` module now expresses that
contract directly:

- `hub.transferApi.enable = true` is opt-in
- transfer API enablement is rejected unless mTLS is enabled
- Nginx verifies client certificates against `hub.transferApi.clientCaFile`
- Nginx forwards the verification result as
  `X-Client-Cert-Verified`

Operationally, this means:

- transfer intake must be behind HTTPS
- transfer intake must be behind Nginx client-certificate verification
- sender nodes must present a client certificate trusted by the configured CA
- plain shared-secret authentication alone is not enough for transfer-enabled
  hub deployments

The deployed transfer boundary also implements Phase 2 envelope encryption:

- transport confidentiality and node authentication are enforced through TLS
  and mTLS
- request authentication still uses `NetworkNode.shared_secret`
- every standalone processed artifact is encrypted with a fresh per-transfer
  data-encryption key before upload
- the data-encryption key is wrapped to the receiving hub key configured by
  `LX_ANNOTATE_HUB_EXPORT_RECIPIENT_PUBLIC_KEY_FILE`
- persisted envelope staging must be inside `LX_ANNOTATE_ENCRYPTED_DATA_DIR`;
  configure it with `LX_ANNOTATE_HUB_EXPORT_ENVELOPE_STAGING_DIR`
- neither the sender nor receiver transmits or reuses a long-lived application
  master key for payload encryption

Hub registration synchronously validates and imports the complete annotation
graph. Large videos can therefore hold the registration response open for much
longer than an ordinary API call. Keep
`LX_ANNOTATE_HUB_EXPORT_REQUEST_TIMEOUT_SECONDS` aligned with the dedicated
Nginx `/api/media/hub/transfers/` read/send timeouts; the packaged deployment
contract defaults all three to 21600 seconds. Stale transfer recovery must use
a strictly larger window and defaults to 25200 seconds. This HTTP timeout
budget is independent of Redis and the Celery worker broker.

## Deployment

Use this procedure for the standalone systemd examples only. Keep the
scripts and `runtime-env.sh` together. Use a clean service environment
outside the development shell. Schedule downtime for upgrades because
`deploy.sh` replaces packages in place. Stop intake and workers, verify a
restorable backup, and review the [migration history](deployment-strategy.md#canonical-migration-history-safety)
before changing an existing database.

1. Provision the `lx-annotate` user and group, the application directory
   `/home/lx-annotate/lx-annotate-wheel` and the runtime directories listed
   below. Verify the encrypted mount and key identity before creating any
   application state. Grant the service account access only where required.
   Use an independent, empty static destination for a new release. Preserve
   previous assets for rollback.
2. Configure PostgreSQL, the broker, OIDC, private files and the
   [runtime environment](#runtime-contract). Set the real external HTTPS
   hostname in `BASE_URL` and the corresponding hosts and origins. Keep the
   example Daphne listener on `127.0.0.1:8000`. Verify the selected Python
   and dependency constraints before running pip.
3. Install `deployment_example/lx-annotate.service` in `/etc/systemd/system/`.
   Install the watcher unit only for local intake. Run `sudo systemctl daemon-reload`.
   Configure Nginx using `deployment_example/nginx-lx-annotate.conf`,
   install the site certificate, test with `sudo nginx -t` and start or
   reload the proxy before acceptance. Keep external traffic drained.
4. Use the reviewed wheel's absolute path in `WHEEL` and the SHA-256 from
   its trusted release record in `WHEEL_SHA256`. Run the following in Bash
   as the deployment account with access to the application directory,
   service credentials and the narrowly authorized non-interactive service
   restart. Keep the service environment file administrator-controlled.
   Preconfigure pip's reviewed package source and constraints.

```bash
set -euo pipefail
test -f "${WHEEL:?Set the reviewed wheel path}"
test "$(sha256sum -- "$WHEEL" | cut -d' ' -f1)" = "${WHEEL_SHA256:?Set the reviewed digest}"
./deployment_example/deploy.sh "$WHEEL"
```

The installer reads the service environment, installs the wheel, validates
its frontend, bootstraps the registry, checks migration compatibility,
migrates once and prepares static assets. It uses `sudo -n systemctl restart`
and then runs `acceptance-smoke.sh`. A missing credential, failed migration
or failed smoke check requires investigation. A failure after restart can
leave the new service running.

5. Confirm the installed versions, service state and migration state from
   the service environment. The smoke check validates Django, encrypted
   storage, watcher configuration and the static tree. It connects to
   loopback HTTPS using the external hostname and compares the returned
   manifest with the local file. Install the issuing CA in the host trust
   store if needed. Run full runtime acceptance and verify a login and
   protected media access through the proxy before enabling traffic.

```bash
set -euo pipefail
source ./deployment_example/runtime-env.sh
cd "$APP_DIR"
.venv/bin/python -m pip check
.venv/bin/python -m pip show lx-annotate endoreg-db lx-dtypes
.venv/bin/lx-annotate-manage migrate --check
.venv/bin/lx-annotate-acceptance
systemctl is-active lx-annotate.service
```

6. Have the administrator run `sudo systemctl enable lx-annotate.service`.
   Enable `lx-annotate-watcher.service` with `sudo systemctl enable --now lx-annotate-watcher.service`
   only if intake is configured. Start workers under their own supervisor.
   Retain release evidence and follow the [staging cleanup procedure](#deployment-wheel-staging-cleanup)
   after verifying the installed entrypoints.

## Current Services

The current wheel deployment environment is expected to contain:

- `lx-annotate.service`: Daphne ASGI service
- `lx-annotate-watcher.service`: separate file watcher service
- `lx-annotate-sap-import.service`: one-shot SAP IS-H zip converter in LuxNix deployments
- `lx-annotate-sap-import.path`: path trigger watching `${DATA_DIR}/import/sap_import/*.zip` in LuxNix deployments
- Nginx: reverse proxy plus static/media handoff
- `/var/lib/lx-annotate/.env.systemd`: runtime environment source of truth

The shipped service units currently assume:

- app root: `/home/lx-annotate/lx-annotate-wheel`
- virtualenv: `/home/lx-annotate/lx-annotate-wheel/.venv`
- runtime state root: `/var/lib/lx-annotate`
- runtime data root: `/var/lib/lx-annotate/data`
- staticfiles root: `/var/lib/lx-annotate/staticfiles`

`lx-annotate.service` and `lx-annotate-watcher.service` both read the same
`/var/lib/lx-annotate/.env.systemd` file and both require write access to
`/var/lib/lx-annotate`.

The watcher unit and the web unit are intentionally separate processes, but
they are not allowed to diverge in ingest semantics. They share the same
runtime environment and the same upstream hub ingest contract.

In LuxNix-managed environments, SAP drops are also wired into the runtime data
tree:

- incoming SAP IS-H zip bundles: `/var/lib/lx-annotate/data/import/sap_import/`
- processed SAP zips: `/var/lib/lx-annotate/data/import/sap_import_processed/`
- failed SAP zips: `/var/lib/lx-annotate/data/import/sap_import_failed/`
- generated watcher payloads: `/var/lib/lx-annotate/data/import/preanonymized_import/`

The SAP unit runs `manage.py import_sap_ish_zip ... --output_dir ...` and
converts supported SAP IS-H `.zip` bundles into watcher-compatible
preanonymized `.txt` plus `.json` sidecar pairs. Those generated files then
feed the normal preanonymized watcher ingest path.

## LuxNix Permission Contract

The current LuxNix service definitions are broadly aligned with the application
readiness checks:

- `/protected_media/` is aliased to the protected storage root
- the service process runs with `LD_LIBRARY_PATH` set for NumPy/video runtime
  dependencies
- the protected runtime root, storage root, and streamable roots are created
  with service-user ownership and restrictive modes
- Nginx is added to the service group so protected media can be served without
  exposing the storage tree publicly

Observed LuxNix runtime modes:

- protected runtime root: `0750`
- managed storage root: `0750`
- streamable video roots: `0750`
- import root: `0770`
- static/runtime frontend output: `0775`

Minimum required process access:

- watcher service user: read, write, execute on and its import
  subdirectories; read, write, execute on `${STORAGE_DIR}` and streamable roots
- web application service user: read, write, execute on `${STORAGE_DIR}`,
  streamable roots, and protected runtime roots
- Nginx worker user: execute on parent directories and read on
  `${PROTECTED_MEDIA_ROOT}` through shared group membership only

LuxNix gap identified by the audit:

- the main roots are provisioned correctly, but watcher-facing import
  subdirectories are not all created eagerly by `tmpfiles` or the main boot
  pre-start step

Operational recommendation:

- keep canonical storage and streamable-video directories on the same
  filesystem when atomic move semantics are expected
- treat any missing import subtree as a failed deployment, not as a recoverable
  runtime surprise

## Data Recovery Behavior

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

## Failure Recovery

If `deploy.sh` fails during `migrate`, the script stops before restarting the
service. The current wheel is not auto-rolled back. Recovery is manual:

1. Inspect the migration error and database lock state.
2. Restore the previous database state according to your backup/restore policy.
3. Reinstall the previous known-good wheel if application code must be rolled
   back together with the schema.
4. Restart `lx-annotate.service` only after the database is healthy again.

This flow should be rehearsed outside production before enabling unattended
deployments.

## Service Isolation

Run the file watcher as a separate `systemd` unit. A corrupted media file or
OOM in the watcher must not take down Daphne. The supplied
`deployment_example/lx-annotate-watcher.service` keeps that blast radius separate.

That isolation is operational only. Ingest logic, provenance, and cleanup
policy still live in the shared core package and should not be reimplemented in
the watcher unit.

## Authentication

Keep `ENFORCE_AUTH=1`. Supply the actual Keycloak endpoint, client ID
and client secret file. Verify the login redirect, callback and access
controls through the public HTTPS origin before admitting traffic.

## Nginx Handoff

Daphne should not serve static bundles directly in production. Serve these
paths at the reverse proxy:

- `/static/` from `/var/lib/lx-annotate/staticfiles/`
- `/media/` only from `/var/lib/lx-annotate/data/public_media/`
- `/protected_media/` as an internal Nginx location

The example Nginx config covers the proxy and static routing. Application code
still needs to emit the appropriate `X-Accel-Redirect` headers for protected
media responses.

## Notes

- The wheel includes Django templates and built frontend staticfiles.
- The application still expects an external `.env.systemd` file at runtime.
- `pip --force-reinstall` is run with `PIP_NO_CACHE_DIR=1` to avoid local pip
  cache growth on long-lived hosts.
