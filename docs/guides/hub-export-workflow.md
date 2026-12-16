# Hub Export Workflow

Hub contract 7.0 sends hub-scoped UUIDv8 pseudonyms in `patient_uuid` and
`examination_uuid`. The linked source UUIDs and demographic identity hashes stay
local. The receiver enforces source ownership using the shared lx-dtypes
contract. Upgrade lx-dtypes, sender and receiver together; other payload schema
versions are rejected. File-integrity checksums remain allowed. Read the
pseudonym linkage section below.
Readiness remains in endoreg-db's `feature-tracking/HubTransfer.yml`.

The same prohibition applies to browser APIs, FHIR and study spreadsheets.
The shared HTTP guard returns 409 `identity_hash_response_blocked` for identity
fields, abbreviated displays and renamed hash pseudonyms. Browser routes now use
local numeric patient/examination IDs and case UUIDs. FHIR version 2.0 and selected
case export contract 2.0 use local IDs; study workbook columns omit hashes.
Local cohort matching still uses hashes internally. Response rejection does
not roll back a completed local mutation; clients must not automatically retry
writes. See `FrontendBackendApiContracts.yml`, criterion
`identity_hash_response_boundary`.


This page defines the sender-side workflow for `lx-annotate` when a site node
exports anonymized resources to a hub deployment.

It is the local companion to the upstream hub receive contract in
`endoreg_db`. The goal is to make outbound transfer restart-safe, idempotent,
and explicit for operators in a high-stakes clinical environment.

## Scope

This workflow applies to:

- anonymized videos
- anonymized reports
- processed media transfer from a site node to a hub

This workflow does not apply to:

- the implementation details of watcher or API ingest into the local node;
  successful ingest is the prerequisite that creates the local video and its
  managed artifacts
- raw-media transfer
- the legacy annotation-segment export screen

## Core Decisions

- `center_key` is the canonical machine-facing center identifier
- transfer is permitted only for anonymized resources
- the sender exports only anonymized processed media
- import alone never makes a video transferable
- transfer is explicit: a resource must be marked for upload before it may be
  queued
- retries must reuse the same logical transfer identity

## Video Reachability From Import To Transfer

The following directed acyclic graph (DAG) separates automated import and
processing from explicit user approvals. Every gate is fail closed. Import may
create a processed artifact, but only the final green path can create and queue
an outbound transfer job.

```mermaid
flowchart TD
    A[Watcher or API video import] --> B[Managed VideoFile and VideoState]
    B --> C[Anonymization pipeline creates processed artifact]
    C --> D{Processed artifact usable?}
    D -- No --> X1[Blocked: processed media missing or unreadable]
    D -- Yes --> E[User validates anonymization]
    E --> F{Anonymization status VALIDATED?}
    F -- No --> X2[Blocked: anonymization not validated]
    F -- Yes --> G[User validates segment annotations]
    G --> H[Post-validation cleanup removes outside segments]
    H --> I{Segment status VALIDATED?}
    I -- No --> X3[Blocked: cleanup required, pending, running, or failed]
    I -- Yes --> J[User requests ready-for-export promotion]
    J --> K[Server hashes final managed processed artifact]
    K --> L{Persisted hashes match and audit entry succeeds?}
    L -- No --> X4[Blocked: integrity or audit failure]
    L -- Yes --> M[Transfer-eligible video]
    M --> N[Authenticated operator marks video for hub upload]
    N --> O[Outbound job MARKED]
    O --> P[Explicit or configured queue action]
    P --> Q[Outbound job QUEUED]
    Q --> R[Register deterministic transfer key]
    R --> S[Upload anonymized processed media]
    S --> T{Matching hub acknowledgement APPLIED?}
    T -- No --> X5[FAILED or reconciliation required]
    T -- Yes --> U[Outbound job COMPLETED]

    V[Processed artifact or segment changes] --> W[Clear ready-for-export proof]
    W --> J
```

The state can therefore be reached through normal product behavior; tests must
not manufacture `ready_for_export` directly. The reachability contract uses
the same model transitions and services as the import pipeline, segment
workflow, ready-for-export endpoint, Hub marking, and queueing code. Any later
processed-artifact replacement or segment mutation revokes the proof and sends
the video back to the readiness gate.

## Read-only operational findings, 12 October 2026

On gc-02, the application, transfer worker and certificate issuance were active,
but the two inspected failed video jobs were rejected locally before hub
registration: one lacked SensitiveMeta identity hashes; the other lacked actual
frame provenance. Both retained raw media. An authenticated mTLS status request
reached gs-02 and returned the expected not-found response for an unregistered
job. Historical applied receipts do not establish current transfer readiness.
On gc-09, certificate issuance lacked the Vault AppRole/CA files and the
application and worker were inactive; enrollment remains a separate prerequisite.
No media reset, secret change, service activation or successful replacement
transfer was performed as part of this diagnosis.

## Backfill an existing video from the overview

A terminal configuration rejection can mean that an older recording lacks
patient/examination identity metadata or actual frame provenance. Repeating the
transfer cannot create those prerequisites. The failure detail now identifies
these known conditions; operator retry validates the payload before queueing it.

In the anonymization overview, choose **Zustand reparieren**, then
**Zurücksetzen prüfen** and **Auf Import zurücksetzen**. This explicitly resets
one video's completion and approval state to the import stage. It preserves its
identity, retained files, metadata, annotations and historical evidence, and
writes an audit entry atomically with the reset. The preview changes no media state or approval.
Bulk resets and combined reset/transcode requests are rejected.

Reset requires retained raw media and refuses integrity failures, active media
operations or processing, and active or remotely registered transfers. Resolve
those blockers before retrying; do not delete transfer identities or fabricate
provenance. After reset, choose **Starten** to process the existing recording
again. This path bypasses generic-import duplicate detection. Recheck metadata,
validate anonymization and annotations, complete cleanup, and promote the final
artifact to ready for export again before retrying the existing failed transfer.
Reset alone neither regenerates evidence nor queues a transfer. The application
and the accompanying endoreg-db existing-record processing change must both be
deployed before using this workflow.

### Local verification of the backfill change

Commands run from LX-Annotate unless a repository is named:

- `PYTHONPATH=/home/admin/endoreg-db .devenv/state/venv/bin/pytest tests/hub -q --tb=short`: 229 passed, including worker, receiver and mTLS integration tests.
- `.devenv/state/venv/bin/pytest tests/api/test_video_lifecycle_readiness.py tests/api/test_video_state_repair_transcode.py tests/hub/test_hub_export_api.py tests/hub/test_publication_readiness_aaa.py -q --tb=short`: 88 passed before the additional missing-integrity regression.
- `.devenv/state/venv/bin/pytest tests/api/test_video_lifecycle_readiness.py -q --tb=short`: 37 passed after adding the missing-integrity regression.
- `npm --prefix frontend run test:unit -- --run src/components/Anonymizer/__tests__/AnonymizationOverviewRow.test.ts src/components/Anonymizer/__tests__/AnonymizationOverviewComponent.test.ts src/components/Anonymizer/__tests__/VideoBackfillRepairPanel.test.ts src/stores/__tests__/anonymizationStore.reimport.spec.ts src/components/Export/__tests__/HubExportOverviewComponent.test.ts`: 103 passed.
- `pyright lx_annotate/services/video_state_reconciliation.py lx_annotate/views/video_state_repair.py lx_annotate/hub/hub_export_jobs.py`: passed. Targeted Ruff and changed-source ESLint passed.
- Endoreg-db: `.devenv/state/venv/bin/pytest tests/views/anonymization/test_anonymization_overview.py -q --tb=short`: 64 passed, 13 skipped. Targeted workflow Pyright and Ruff passed.
- LuxNix: `.devenv/state/venv/bin/pytest tests/test_vault_fleet_enrollment.py -q`: 49 passed; `devenv tasks run docs:check`: passed.

The full hub suite with the installed endoreg-db package initially failed
collection because `clear_sensitive_meta_direct_identifiers` was absent; the
229-test result above uses the sibling source checkout explicitly. Frontend
`npm --prefix frontend run type-check:source` passed Vue/TypeScript compilation
but repository-wide ESLint remains blocked by an existing attribute-order warning
in `AnonymizationValidationComponent.vue`. No production deployment or real-media
backfill acceptance is included in these local results.

## Recoverable operator workflow

The Hub-Export **Handlungsbedarf** filter includes videos without outbound jobs.
Each video's **Nächster Schritt** comes from a structured backend assessment:
processing, anonymization review, segment review/cleanup, identity evidence,
export proof, provenance, integrity, and transport configuration are separate
concerns. Missing identity evidence or an unavailable original requires
administrator recovery; retry cannot manufacture either. Repair and review
links select the video by ID and retain a return link and the originating filters.

Stored readiness is labelled **Nachweis gespeichert**, never unconditional
approval. **Payload vorprüfen** calls
`POST /api/hub-export/videos/<id>/preflight/` using the sender's identity,
payload and provenance validators. It verifies the managed encrypted artifact
under the publication row lock and media guards, and rolls back temporary
leases. It does not approve, reset, mark, queue or change transfer history.
Its result is a point-in-time observation, invalidated by overview refresh;
marking and sending remain separate actions and the sender revalidates its
boundary. A failed preflight exposes only structured, privacy-limited reasons.
Local transport configuration is reported separately and does not prove valid
certificate lifetime, worker availability, Vault health or receiver acceptance.

A historical `completed` row is not fresh acceptance. Preflight compares the
persisted receiver receipt with the current byte-verified artifact and canonical
job identity. A mismatch requires investigation; it never rewrites or replaces
the historical transfer. The existing failed-job retry keeps the same job and
transfer key. The UI displays transfer stages, not fictitious byte percentages.

### Reviewed cleanup restart

Global administrators with the lifecycle write capability and center access can
use **Wiederherstellung untersuchen**. The
`POST /api/hub-export/videos/<id>/inspect-recovery/` endpoint uses shared cleanup
history semantics and dispatcher timeout constants. It reports task age,
configured queue, observed active/reserved/scheduled work, source availability
and media-operation guards. Progress is **unknown** when no trustworthy telemetry
exists. Missing inspection replies remain unknown; absence in replies never
proves that a broker queue or a nonresponding consumer is empty.

The explicit **Geprüften Wiederanlauf starten** action is available only for
one old pending/running history, an observed queue consumer, an unobserved task,
a retained source and no active media lease. Before confirming, the administrator
must investigate the broker and **all** consumers and affirm that the old task
is neither active nor queued. A second confirmation acknowledges that the shared
dispatcher may expire old histories and roll back extracted frame artifacts.
There is no automatic timeout restart or bulk recovery.

`POST /api/hub-export/videos/<id>/restart-cleanup/` requires the signed preview
and both boolean confirmations. The preview expires after five minutes and is
bound to the user, video, history, task ID, status and creation time. The server
locks the video, rechecks scope, preview identity, observations and operation
guards, and calls `dispatch_video_post_validation_rebuild` with the original
validated-only setting. Audit events record the review and dispatch result.
A changed history rejects replay; new activity, missing source, invalid preview,
missing confirmation or insufficient permissions stops before dispatch. A failed
response requires inspection of the resulting history rather than blind retry.
No hub transfer is created by cleanup recovery. Review the cleanup outcome and
repeat all invalidated clinical approvals before exporting.

These controls require the matching backend and frontend release. Local tests
are not acceptance on gc-02, gc-10 or gs-02, and do not repair their recordings.

Local verification on 13 October 2026 used the sibling `/home/admin/endoreg-db`
source through `PYTHONPATH`: the full Hub suite passed 242 tests, and the final
focused API suite passed 36 tests including reviewed running-history rollback
and retained-media checks. The four affected frontend suites passed 142 tests.
Vue source and Vitest type checks, targeted ESLint/Ruff, Hub Pyright, structure
lint and feature-schema validation passed. This is source-level verification,
not an installed-wheel or live-browser acceptance result.

## Marked For Upload

`marked for upload` means:

- the resource is locally approved for outbound transfer to the configured hub
- the resource is eligible for transfer under the anonymization policy
- the resource has not necessarily been queued or transferred yet

This is a local sender decision, not a remote hub status.

The mark must be:

- persisted durably
- attributable to a user or explicit system action
- reversible before queueing

For the initial implementation, the mark should be per resource. Bulk marking
is allowed as a UI convenience, but it must be implemented as repeated
per-resource state changes, not as a separate domain concept.

### Automatic staging after export validation

A video is staged automatically when an authenticated operator completes the
final validation step (`mark-ready-for-export`). After that approval commits,
endoreg-db sends `video_ready_for_export_committed`. lx-annotate
(`lx_annotate/hub/hub_export_staging.py`) dispatches the
`lx_annotate.stage_ready_video_for_hub_transfer` task on the hub-transfer
queue. The task:

- loads the approving operator and records them as `marked_by`; an inactive or
  missing operator is never replaced by a service identity
- locks the video row and stages only if `ready_for_export` is still set and
  the approved processed-file digest still matches the current generation
- requires exactly one active central hub and an active site node
- reuses the regular marking path, so center scope, fresh processed-media
  verification and the configured local cleanup policy apply unchanged
- is idempotent: an existing job for the same video and hub is left as is

Queueing still follows `LX_ANNOTATE_HUB_EXPORT_AUTO_QUEUE`; with it disabled
the job remains `marked` for operator review. Every skipped approval emits a
`hub_export.auto_stage_skipped` audit event with one of the outcomes
`approver_unavailable`, `sender_not_configured`, `approval_superseded` or
`not_eligible`.

## Eligible Resources

Video candidate eligibility and operator marking are separate states. A video
is a transfer candidate only when all of the following are true:

- it belongs to the local sender center scope
- its managed processed artifact exists and is non-empty
- anonymization status is exactly `VALIDATED`
- segment annotation status is exactly `VALIDATED`, which includes successful
  outside-segment cleanup
- `ready_for_export` is true with an attributable actor and timestamp
- `VideoFile.processed_video_hash` and
  `VideoState.processed_file_sha256` contain the same final processed-artifact
  digest

Overview polling trusts only the persisted integrity proof and does not read
the complete video. The marking and transfer boundaries recalculate the digest
from the actual managed artifact and reject unreadable content or any mismatch.
States such as `ANONYMIZED` and `DONE_PROCESSING_ANONYMIZATION` are useful
workflow progress, but are not transfer eligible until human anonymization
validation and every later gate has completed.

An authenticated operator may then create the separate `marked` transfer
intent. Marking does not repair or bypass a failed eligibility gate.

If the local state becomes ineligible after marking, the sender must refuse to
queue or retry the transfer until the resource becomes eligible again.

## Sender State Machine

The local outbound transfer ledger should use this state model:

- `not_marked`
  The default state. No outbound transfer intent exists.
- `marked`
  Operator-approved for transfer, but not yet queued for delivery.
- `queued`
  Ready for the sender worker to attempt registration with the hub.
- `registering`
  The sender is submitting transfer metadata to the hub.
- `awaiting_media`
  The hub accepted metadata and is waiting for processed media upload.
- `uploading`
  The sender is uploading processed media to the hub.
- `completed`
  The sender has received a terminal successful hub state.
- `failed`
  The last transfer attempt failed. The resource may be retried.

Allowed transitions:

- `not_marked -> marked`
- `marked -> not_marked`
- `marked -> queued`
- `queued -> registering`
- `registering -> awaiting_media`
- `registering -> completed`
- `registering -> failed`
- `awaiting_media -> uploading`
- `awaiting_media -> failed`
- `uploading -> completed`
- `uploading -> failed`
- `failed -> queued`

Terminal behavior:

- `completed` is terminal for the current transfer intent
- any retry after `completed` must first resolve to the existing logical
  transfer, not create a new one

## Transfer Identity

The sender must compute a deterministic `transfer_key`.

New generation-bound jobs use:

- `"processed_v2__{identity_digest}"`, with the digest derived from the canonical
  source node, target node, resource kind, original resource hash and processed
  media hash. Existing `processed_v1` keys retain their original identity.

Required properties:

- stable across retries
- unique for the source, recipient and processed generation of a resource
- independent of local database primary keys

This key must be reused whenever the sender retries the same logical transfer.

For videos, `resource_hash` and every `raw_video_hash` reference come from
`VideoFile.raw_video_hash`, calculated from the original input before processing
with `endoreg_db.utils.hashs.get_file_hash`. Reimport uses this same identity.
Anonymization, transcoding, and frame operations may change `processed_video_hash`,
but cannot change the raw identity. A newly approved processed generation gets
its own transfer job; retries of that job retain its key and historical receipt.
An older started transfer without verified completion blocks dispatch of a newer
generation. The receiver also checks that the locally recorded publication
predecessor has not changed before replacing its master.

Recovery deliberately remains blocked when a historical transfer's source has
already been replaced and its envelope cannot be reconciled safely. Incomplete
legacy flat envelope pairs likewise require explicit recovery; do not recreate
possibly transmitted ciphertext. Metadata changes with identical processed bytes
remain a payload conflict rather than implicitly creating a metadata revision.

Backend migration `0122_outbound_transfer_generation` adds immutable source and
processed-generation snapshots. It backfills only matching authenticated receipt
evidence; unknown historical identity remains unknown. Deploy compatible backend
and sender code together. Once several generation jobs exist for one resource,
the previous uniqueness constraints cannot be restored without discarding
history. Use reviewed forward repair or restore a consistent pre-migration backup;
do not delete transfer histories merely to reverse this migration.

The local lx-dtypes contract
uses `raw_video_hash` throughout; the former `video_hash` payload name is rejected.
Upgrade both transfer endpoints together.


## Transfer Mode Policy

The sender must use:

- `metadata_and_processed_media`

The sender must not use:

- `metadata_and_raw_media`
- `metadata_raw_and_processed_media`

That keeps the sender aligned with the upstream policy that only anonymized
data may be transferred.

## Retry And Reuse Rules

The sender must treat the following as idempotent reuse cases:

- the local outbound job restarts after a crash
- the metadata registration request times out and is retried
- the hub responds with an already-existing transfer for the same
  `transfer_key`
- processed media upload is retried after partial network failure

Temporary local conditions are retryable at every stage: an active media lock, a
lock timeout, or too little free space for the encrypted upload copy. They are
recorded as `transient_retry` and use the normal retry limit. If such a condition
blocks receipt verification, the job stays in flight and a later recovery run
checks it again. Integrity, identity and configuration failures stay terminal.

Recovery processes every stale job even if one raises an unexpected error. It
emits `hub_export.recovery_job_error` for that job and then fails the recovery
task so that the error stays visible.

The sender must not create a new logical transfer when:

- the resource hash is unchanged
- the target node is unchanged
- the transfer mode is unchanged

A new logical transfer is required only when the transfer intent changes in a
way that would materially alter the hub-side contract, such as:

- a different target hub node
- a different resource hash
- a different transfer mode

## Sender Payload Responsibilities

Before contacting the hub, the sender must build a canonical payload that
matches the upstream transfer serializer.

At minimum, the payload must include:

- `transfer_key`
- `source_node_key`
- `target_node_key`
- `source_center_key`
- `resource_kind`
- `resource_hash`
- `transfer_mode`
- `processing_policy`
- `processing_intent`
- `cleanup_policy`
- `resource_rows`
- `processing_snapshot`

For video transfer, the sender must provide:

- `resource_rows.video_file`
- `resource_rows.video_state`
- `resource_rows.sensitive_meta` where available

For report transfer, the sender must provide:

- `resource_rows.raw_pdf_file`
- `resource_rows.raw_pdf_state`
- `resource_rows.sensitive_meta` where available

The sender must validate the payload locally before any network request is
issued.

For processed video media, local validation recalculates the Secure Hash
Algorithm 256-bit (SHA-256) digest from the actual processed artifact and
requires it to match both persisted video hash fields. The sender also requires
the declared source center to match the active source node's owning center and
requires the deterministic transfer key to match the source node, resource
kind, resource hash, and processed-media mode. Any mismatch stops before
registration, so neither metadata nor media is disclosed to the hub.

## Verified Hub Acknowledgement

Registration, status reconciliation, and media upload responses are treated as
untrusted protocol input even though the channel uses mutual Transport Layer
Security (mTLS). Every response must identify the same remote transfer, transfer
key, source node, target node, source center, resource kind, resource hash,
processed-media hash, transfer mode, and payload schema version.

The local job reaches `completed`, and local cleanup can become eligible, only
when the hub returns `applied` with this complete matching identity. A missing
or different field is a terminal acknowledgement-integrity failure; it is
persisted as `failed`, is not retried automatically, and does not permit local
cleanup.

## UI Workflow

The operator-facing export workflow should be derived from the anonymization
overview.

The new export page should:

- show anonymization readiness first
- allow marking and unmarking eligible resources
- show current outbound sender state
- keep the legacy annotation export page separate

The default filtered view should show only resources that are:

- anonymized
- locally complete enough to export
- not already completed for the current transfer intent

## Operational Requirements

Before queueing any transfer, the local node must have:

- one active local site `NetworkNode`
- one active target `central_hub` `NetworkNode`
- a configured source center scope
- a valid hub base URL
- valid node authentication material

If any of these are missing, the UI and sender worker must refuse to start
transfer work.

## Deployment And Operator Procedure

The site-node deployment must keep all credentials in mounted secret files,
not in Git, the database, or frontend configuration. A production sender uses
at least:

```sh
ENDOREG_DEPLOYMENT_ROLE=site_node
LX_ANNOTATE_HUB_EXPORT_REQUIRE_MTLS=true
LX_ANNOTATE_HUB_EXPORT_CLIENT_CERT_FILE=/run/secrets/hub-client.crt
LX_ANNOTATE_HUB_EXPORT_CLIENT_KEY_FILE=/run/secrets/hub-client.key
LX_ANNOTATE_HUB_EXPORT_CA_FILE=/run/secrets/hub-ca.crt
LX_ANNOTATE_HUB_EXPORT_RECIPIENT_PUBLIC_KEY_FILE=/run/secrets/hub-recipient.pub
LX_ANNOTATE_HUB_EXPORT_ENVELOPE_STAGING_DIR=/var/lib/lx-annotate/data/hub-export-envelopes
LX_ANNOTATE_HUB_SOURCE_NODE_SECRET_FILE=/run/secrets/hub-node-secret
LX_ANNOTATE_HUB_EXPORT_AUTO_QUEUE=false
LX_ANNOTATE_HUB_EXPORT_REQUEST_TIMEOUT_SECONDS=21600
LX_ANNOTATE_HUB_EXPORT_STALE_AFTER_SECONDS=25200
LX_ANNOTATE_HUB_EXPORT_LOCAL_CLEANUP_POLICY=eligible_after_verified_apply
```

Use the node-specific
`LX_ANNOTATE_HUB_SOURCE_NODE_SECRET_<NORMALIZED_NODE_KEY>_FILE` setting when a
deployment has more than one sender identity. Never set TLS verification to
false. The target `NetworkNode.base_url` must use `https://`.

Registration is synchronous: the hub validates and imports the complete typed
annotation graph before returning. The sender timeout and the reverse proxy's
read/send timeouts must therefore cover the largest expected annotation import
and encrypted media apply. The packaged sender and deployment example default
to 21600 seconds. Stale recovery defaults to 25200 seconds so it cannot race a
request that is still legitimately importing. A timeout is a transient transfer
failure; retry the same deterministic transfer key so the receiver can reuse
the existing ledger entry.
Redis availability does not control this synchronous HTTP registration path.

Large report registration retains the complete validated `anonymized_text`
field. Operational events record only its character count and collection row
counts, never the text itself. Processed PDF and video media remain envelope
encrypted and are uploaded as a fixed-length `application/octet-stream` body
from disk in bounded 1 MiB chunks. The `X-Hub-Media-Role` and
`X-Hub-Media-Envelope` headers carry the small, size-bounded control metadata;
multipart media uploads are not supported. Upload events include
plaintext/ciphertext byte counts, the chunk size, and request timeout so
operators can distinguish expected large-transfer latency from a stalled job.

Before enabling queueing, an authenticated operator must:

1. Open the administration overview and confirm that one active site node,
   exactly one active hub target, an HTTPS target, readable mTLS files, the
   configured certificate-authority bundle, the recipient public key, and an
   envelope staging directory inside `LX_ANNOTATE_ENCRYPTED_DATA_DIR` are
   reported ready.
2. Open the hub-export overview and confirm the displayed operator identity,
   target node, selected resource count, anonymization readiness, and privacy
   summary.
3. Mark only the reviewed resources. The overview must then show the persisted
   operator name and marking time. Do not use client-supplied actor fields.
4. Queue or enable automatic queueing only after this review. Bulk marking and
   unmarking are atomic; unmarking is allowed only while the job remains
   `marked`.
5. Follow the local job through registration, processed-media upload, and the
   verified remote `applied` acknowledgement. `awaiting_media`, `failed`, and
   `inconsistent` are not successful completion.

For a bounded recovery pass after a worker or broker outage, run:

```sh
python manage.py dispatch_hub_export_recovery --source-node-key <site-node-key>
```

This command only dispatches reconciliation. Inspect the administration
overview and the structured `lx_annotate.hub_export.audit` events afterward.
Retry exhaustion remains visible and must not be reset by changing the
`transfer_key`. A configuration or payload rejection and an acknowledgement
integrity inconsistency are terminal until an operator corrects and reviews
the cause.

Certificate rotation, hub-side proxy checks, storage-capacity response,
database-plus-media restore, quarantine handling, and the full incident
procedure are defined in the matching `endoreg_db` runbook:
`docs/hub_ingest_operations.md`. Rotate the certificate authority first, then
the client certificate and key with an overlap window; verify a complete
transfer before revoking the old identity.

During an incident, preserve the sender ledger, receiver ledger, proxy logs,
worker logs, and structured audit events. Correlate by outbound job ID,
`transfer_key`, source and target node, source center, remote transfer ID,
attempt number, acknowledgement, and cleanup decision. Do not copy secrets,
raw media, raw report text, absolute paths, or long-lived keys into tickets.
Disable the affected sender node when authentication or integrity compromise
is suspected, and resume only with the same transfer identity after the cause
has been reviewed.

The application implements the Phase 2 transfer boundary: mutual Transport
Layer Security (mTLS) authenticates and protects the channel, while every
standalone processed artifact is encrypted with a per-transfer data-encryption
key wrapped for the receiving hub. Shared secrets authenticate requests only;
the long-lived master key is never a payload-encryption substitute and never
leaves its node.

## Retained Hub Copy Through An SSH Tunnel

For an additional copy of anonymized edited media and its exported annotations,
use the existing hub export workflow through SSH local TCP forwarding. The
tunnel carries the HTTPS connection; the sender still authenticates the hub
certificate, presents its mTLS identity, and envelope-encrypts processed media.
Only the annotation graph supported by the export payload is included. This
does not back up raw media, all application data, or the application master key,
and does not establish full disaster recovery.

Before queueing, configure
`LX_ANNOTATE_HUB_EXPORT_LOCAL_CLEANUP_POLICY=retain_processed_media` in the
host-managed sender environment. For individual video marking requests,
`retain_local_processed_media=true` selects retention explicitly. Check each
job's persisted policy: changing the environment does not update existing jobs,
and a per-request choice can override the default. Keep cleanup disabled for
existing jobs until their retention choices have been reviewed.

Run the tunnel on the sender worker's machine, using an approved SSH account
and an independently verified, already provisioned SSH host key. Enter the
hub's certificate DNS name and the SSH destination from the deployment inventory:

```bash
read -r -p 'Hub TLS DNS name: ' hub_tls_name
read -r -p 'Approved SSH destination (user@host or configured alias): ' ssh_peer
ssh -NT -o BatchMode=yes -o StrictHostKeyChecking=yes \
  -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 \
  -o ServerAliveCountMax=3 \
  -L "127.0.0.1:8443:${hub_tls_name}:443" "$ssh_peer"
```

The SSH server must permit forwarding to that hub HTTPS endpoint and resolve
the hub name to its actual destination. Bind only to loopback. Do not use agent
forwarding, disable SSH host verification, or forward a plaintext application
port. `ExitOnForwardFailure` detects listener setup failure; it does not prove
that the hub is reachable from the SSH server.

Provision sender-side name resolution so the same hub certificate DNS name
resolves to `127.0.0.1` in the worker's network namespace. Set the target
`NetworkNode.base_url` to that name with scheme `https` and port `8443`.
Preserve the certificate DNS name in the URL for both TLS SNI and hostname
verification; a URL using `localhost` or `127.0.0.1` is unsuitable unless the
hub certificate explicitly covers it. Ensure the service's proxy bypass
configuration includes that name. A containerized worker requires the tunnel
and listener to be reachable in its own network namespace. Review the effects
of name-resolution changes on other services before applying them.

Use the existing readiness, marking, queueing, and receipt-verification steps
above. A successful SSH login or listener is insufficient. Verify on an
isolated representative transfer that:

- the hub returns `applied` with a matching envelope receipt and digest;
- exported annotations can be reloaded and processed media can be played on
  the hub, while the sender's retained artifact remains accessible;
- an unavailable tunnel leaves the job incomplete and preserves local media;
- an incorrect CA or client identity fails before payload disclosure;
- retry after reconnecting reconciles the same transfer identity.

Use a host-managed SSH service for unattended operation, with monitoring for
tunnel failure and incomplete transfers. Host provisioning and deployment
remain governed by the deployment source hygiene workflow. No live SSH tunnel
or deployed transfer is verified by this procedure's documentation alone.
The hub also needs its own database, media, and key recovery procedure from
[secure-backup-disaster-recovery.md](secure-backup-disaster-recovery.md).

## Audit Requirements

The sender must record:

- who marked the resource for upload
- when it was queued
- when metadata registration started and finished
- when media upload started and finished
- the last failure reason
- the final sender-visible hub outcome

## Local Cleanup Policy

Sender-side cleanup is separate from hub receive-side cleanup.

The default policy is `eligible_after_verified_apply`: a local processed
artifact becomes cleanup-eligible only after the hub has returned a verified
successful terminal state. A deployment that must keep site copies sets
`retain_processed_media`. An unrecognized value falls back to retention.

Allowed sender policies:

- `eligible_after_verified_apply` (default)
- `retain_processed_media`

This policy must never delete local artifacts before the sender has a verified
successful hub outcome.

The sender persists the validated typed envelope receipt with the completed
job. Reconciliation must validate and persist the same receipt; an `applied`
status without a matching receipt is an integrity failure and cannot authorize
cleanup.

Reclamation runs on the schedule described below. The operator command uses the
same reaper and is a dry run unless `--apply` is given:

```bash
lx-annotate-manage reap_verified_hub_exports \
  --source-node-key <site-node-key> \
  --limit 100
```

After reviewing the candidate count and bytes, add `--apply` to remove only the
local processed-video object. The reaper first requests authenticated
`verify_media=true` evidence from the hub and requires the exact persisted
receipt. Missing, corrupt or unreachable receiver media blocks reclamation.
This network request runs outside database row locks. The reaper then rechecks
the same receipt under its cleanup locks, verifies the local plaintext digest
and size, takes the video row lock, rejects active media leases
or processing histories, writes a durable `cleaning` marker, deletes through
the audited endoreg-db storage wrapper, clears the local `processed_file`
reference, and records `cleaned`. It never removes raw media. Processed reports
remain eligible but are not reaped because they do not yet have an equivalent
lease boundary. A job whose preconditions fail is listed under `blocked_jobs`,
stays `eligible`, and makes the command exit non-zero after the other jobs ran.

Every `local_cleanup_status` change goes through endoreg-db
`set_outbound_local_cleanup_status`, which locks the row and asks the native
`hub_outbound_local_cleanup` table: cleaning starts only from `eligible`, and
`cleaned` is final.

### Explicit cleanup of retained videos

After a video transfer completes, **Lokale Dateien löschen** in the Hub Export
overview can reclaim the entire owned local file set even when the transfer was
submitted with retention enabled. Confirmation names raw media, playback files
and import copies. The action keeps the local video/annotation records and the
transfer receipt. It does not remove the hub copy or send raw media.

`POST /api/media/videos/hub-transfers/<job-id>/local-files/` requires the existing
operator permission and center scope. The sender asks the authenticated hub to
re-read the received master with `status/?verify_media=true` and compares the
receipt before invoking backend cleanup. Unavailable or older hubs, changed
generations, active work and shared files block deletion. Durable cleanup intent
allows the same request to resume after partial filesystem failure. Repeating a
completed cleanup returns success without another deletion.

Repeated retry requests for queued, active or completed transfers return the
existing job; they do not dispatch again. Worker and reconciliation execution
share a process-owned lock in the protected runtime locks directory. Killing a
process releases ownership; recovery continues to use the same transfer key and
persisted envelope. New queue timestamps take precedence over older attempts
when deciding whether work is stale.

Deploy the backend with migration `0118` and the hub verification endpoint before
the sender and frontend. Scope/evidence remain in
[`HubExportFailedVideoRetry.yml`](../../feature-tracking/HubExportFailedVideoRetry.yml)
and endoreg-db `feature-tracking/HubTransfer.yml`; this is not production approval.

### Scheduled processed-only cleanup

Unless the policy is `retain_processed_media`, Celery beat schedules
`lx_annotate.reap_verified_local_processed_videos` every 15 minutes on the
maintenance queue. Each run calls the same `reap_verified_local_processed_videos`
as the command, with apply, for at most 25 eligible video jobs and the active
site node as source identity; without an active site node the task fails. A
blocked job (active lease, receipt mismatch, changed digest) is reported as a
`hub_export.local_cleanup_blocked` audit event and retried next run without
stopping the other jobs. Raw media and processed reports are never removed.

A central hub (`ENDOREG_DEPLOYMENT_ROLE=central_hub`) holds the only processed
master, so this schedule is never registered there. As a hard stop,
`cleanup_verified_local_processed_video`, the single deletion point used by
the task and the command, raises `HubExportCleanupForbiddenOnHub` on a hub and
aborts the whole run.

On the hub side, the endoreg-db reapers do not remove a current master either:

- Generation cleanup deletes only superseded generations. It is blocked while
  any `VideoFile.processed_file` or storage placement still references that
  generation.
- The upload-source and staging reapers refuse paths that a processed file
  references.
- Storage rotation and rekey cleanup delete an old copy only after a verified
  replacement placement exists.

## Central Hub AI Availability

The receiver atomically publishes the verified anonymized video as its managed
`VideoFile.processed_file` before returning `applied`. Central temporal
inference uses the processed frame source through
`iter_video_file_frame_samples`, which materializes that managed processed
file. When Hub storage balancing is enabled and the central copy has been moved
to protected storage, the configured remote processed-video provider retrieves
the one committed, digest-matching placement under a media lease. Site cleanup
therefore does not remove the Hub-side AI source.

## Summary

The sender-side workflow is intentionally explicit:

- processing completion plus the required human validations and persisted
  integrity proof makes a resource eligible
- operator marking authorizes export
- a local transfer ledger tracks progress
- retries reuse the same deterministic transfer identity
- only anonymized processed media is transferred

## Unresolved frame provenance

When a complete recording-to-frame mapping is missing, the sender checks the approved
processed file and decodes its presentation timestamps. The receiver verifies those
timestamps against the uploaded bytes. The video and its processed-frame coordinates
remain usable without a recording start or end time. The receipt uses
`decoded_processed_timeline_v1` and carries no original-frame mapping. Deploy the
updated lx-dtypes contract on the receiver before enabling the updated sender.

For conflicting recording evidence, **Frame-Zuordnung prüfen** opens the recovery panel
in the affected Hub Export row. The same recovery panel is available on the
video examination page. It is available to authenticated users in the video's
center, including ordinary users. Preview checks the current media and hash;
explicit confirmation stores an unresolved frame-mapping receipt. Available
original presentation timestamps and known recording start/end are retained in
endoreg-db. Unknown original timestamps are never inferred from frame rate.

This permits transfer of otherwise eligible usable media while recording that
future electrical-data matching is unavailable. It preserves media, annotations,
clinical approvals and immutable provenance evidence. It cannot clear a failed
outside-frame rebuild or a content-integrity failure. A replaced processed
artifact needs fresh verification and a receipt for that exact generation.

For an already-marked failed transfer, save the explicit recovery receipt, then retry
that existing job in Hub Export. Saving recovery discards the selected video's old
preflight result, refreshes the overview, and explains the separate retry action.
If refresh fails, the page displays that failure; refresh before proceeding.
Recovery alone does not queue a transfer. The retry
keeps its transfer identity and local retention policy and rechecks normal export
gates. Missing or recording-mismatched provenance messages point to this panel;
unknown errors remain sanitized. A receipt does not reconstruct missing ancestry.

Follow the canonical [endoreg-db recovery procedure](https://github.com/wg-lux/endoreg-db/blob/main/docs/video_storage_normalization.md#recover-usable-media-with-unresolved-frame-mapping).
Deploy the shared contract, backend and frontend together on sender and receiver.

## Hub-scoped pseudonym linkage (contract 7.0)

Hub transfers derive `patient_uuid` and `examination_uuid` pseudonyms from linked
source records through the shared hub identity service. Retries to the same hub
preserve these pseudonyms; source UUIDs and local integer patient IDs are never
sent. Source and processed content hashes remain artifact identifiers and
integrity checks. They do not replace clinical record identities.

Deploy matching lx-dtypes, endoreg-db and lx-annotate packages and apply
`0103_patient_examination_uuid` before enabling transfers. The hub preserves
the received pseudonyms and rejects ownership or patient-link conflicts. Older jobs require
explicit reconciliation; no automatic schema fallback or identity merge is
performed. See endoreg-db's `docs/hub_transfer_typed_contract.md` and authoritative
`feature-tracking/HubTransfer.yml` for the contract and readiness evidence.

## Acknowledgement ownership and timeline authority

Shared video/report eligibility and integrity evidence are owned by endoreg-db's
`services/hub/outbound_export_readiness.py`. LX-Annotate retains compatibility
imports of those exact objects, not a second implementation. The backend's
`outbound_transfer_state.py` also owns resource-locked generation dispatch
admission. Application code retains scheduling, audit events and receipt checks.

`hub_export_status.py` owns acknowledgement identity checks and envelope receipt
validation for both the sender worker and reconciliation. Rust's
`hub_transfer_state_v2` owns every outbound status change as one typed event
(queue, retry, operator retry, redispatch, start registration, start upload,
ineligible, acknowledge, fail) and retry classification. All writers, including
eligibility sync and operator retry, apply events through endoreg-db's
`services/hub/outbound_transfer_state.py`, which reloads the row under
`SELECT ... FOR UPDATE` before deciding. Duplicate, late or superseded events are
no-ops: completion is absorbing, a stale worker stops once another writer failed
or completed the transfer, a transfer that was never dispatched rejects hub
acknowledgements, a receiver `lost` status is a non-retryable integrity failure,
and the first non-retryable failure is never replaced by a later report. Persistence and API code import the same
failure-category enum; startup verifies the Python mirrors against Rust's
exported local-status, receiver-status and failure vocabularies. A missing native
capability or vocabulary mismatch blocks execution; there is no Python reducer
fallback. The empty database failure value represents absence, not an enum member.

Failure persistence records a nonblank reason before envelope cleanup. Receiver
failure statuses without details retain the validated status as the reason;
HTTP failures retain only validated rejection-code, phase and field tokens, never
raw response bodies. Configuration and malformed-acknowledgement failures use the
same failure writer. Cleanup errors still propagate and cannot erase the recorded
failure or downgrade a completed transfer.

Transitions refresh the job under its database row lock. The Rust reducer is pure
and holds no shared mutable state; database and execution locks serialize writers
across threads and processes. Deploy the rebuilt native extension with matching
Python packages before restarting workers.
Repeated completion keeps the original receipt and completion/cleanup timestamps;
delayed status or failure reports cannot downgrade it. Conflicting receipts fail
closed. Retry admission uses the persisted failure category; error-prefix matching
is reserved for historical jobs that have no category.

Presentation timestamps are the coordinate authority. Frame ordinals select
entries in the canonical timeline; nominal frame rates do not reconstruct it.
The sender exports exact integer ticks, rational time bases and verified ancestry
through the shared endoreg-db services and lx-dtypes contracts. Electrical clocks
remain independent acquisition clocks: their relationship to video resolves
through recorded presentation-timestamp anchors and the shared lx-dtypes mapping,
without inferred offsets or extrapolation. An unresolved ancestry receipt cannot
authorize electrical matching.

Scope and verification remain in
[`HubExportFailedVideoRetry.yml`](../../feature-tracking/HubExportFailedVideoRetry.yml)
and endoreg-db's `feature-tracking/HubTransfer.yml`.

## Stored study collections

The study exchange panel uses the same `StudyExchangeBundle` as ledger Excel
exports (`mode=ledger`). The bundle contains stored observations, their original
assessments, immutable terminology snapshots, study and cohort rules, and
persistent patient/examination UUID links. Local database IDs and source identity
hashes are excluded. Definitions and historical assessment provenance remain
separate; the receiver validates both through lx-dtypes.

Before exporting an existing cohort, use **Exportabdeckung prüfen** and
**Aktuelle Kohorte im Ledger speichern** on the cohort page. The exact complete
package snapshot must already have been projected with
`import_clinical_reference_data`. Hub export and Excel export share the same
coverage check: uncaptured current cohort examinations produce HTTP 409 until
capture succeeds. Mapped spreadsheet import captures its records automatically;
validation runs capture in a transaction that is rolled back.

An authenticated study owner can select an active source site node and an optional
hub target in the panel. The explicit send action calls
`POST /api/media/studies/<study_uuid>/hub-transfer/` with `source_node_key` and,
optionally, `target_node_key`. All stored observations must be accessible and
belong to the selected source center; partial exports fail. The existing hub mTLS
configuration and node authentication apply. This metadata-only transfer needs no
attached video or report and never triggers media cleanup or processing.

The hub archives validated evidence under a deterministic source-and-content
transfer key. A retry of unchanged evidence reuses that identity. The sender
reports success only after verifying the hub's `applied` receipt against the exact
source, target, center, bundle digest and policies. Operator and transfer identity
are recorded in structured audit events; clinical payloads are not logged.

On the receiving site, a researcher explicitly accepts the returned transfer UUID
in the study exchange panel, calling
`POST /api/media/studies/hub-transfers/<transfer_uuid>/accept/` with an empty body.
Acceptance checks the researcher's current center scope and existing persistent
patient/examination UUID links before importing into that researcher's workspace.
It does not infer patient matches, assign the sender's owner, or activate imported
dataset selections. An archived definition-only bundle has no patient scope and
must use the separate authoring workflow instead of collection acceptance.

Deploy matching lx-dtypes, endoreg-db and lx-annotate versions and apply the
endoreg-db study transfer kind migration before enabling this workflow. Local
verification does not establish connectivity or authorization on a deployed hub.

### Timestamp recovery when export starts

Export approval, hub marking (including bulk queueing), failed-job retry and worker
payload preparation start legacy processed-timeline recovery before eligibility is
checked. Authorized MP4 and CSV download requests do the same. The shared
`endoreg_db` service decodes authenticated processed media and permits at most two
seconds of unambiguous correction when frame counts and ordinals match. Labels
are preserved; coordinate changes clear segment and export validation while
preserving anonymization approval. The operator must review segments and complete
cleanup/export approval again before transfer can proceed. Repairs persist when
that subsequent eligibility check rejects the export. Overview and preflight
remain read-only. Conflicting ancestry still requires review.
