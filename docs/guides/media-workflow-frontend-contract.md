# Media Workflow Frontend Contract

Status: **read path implemented by endoreg_db** (uncommitted at the time of
writing; see `feature-tracking/MediaWorkflowFrontend.yml`). The frontend mirrors
`endoreg_db/views/media/clinical_workflow.py`. If the backend changes, update
this document and the frontend wire vocabulary in
`frontend/src/api/mediaWorkflowTokens.ts` together.

State names are the `endoreg_db.services.clinical_lifecycle` enums
(`PrivacyStage`, `AnnotationStage`, `ReleaseStage`, `ClinicalLifecycleEvent`).
The frontend never derives a state or decides a transition.

## Endpoints

Below `/api/`, `snake_case` on the wire (converted to `camelCase` by
`axiosInstance`).

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `media/videos/<pk>/workflow/` | Workflow state of one video. |
| GET | `media/pdfs/<pk>/workflow/` | Workflow state of one report. |

| GET | `media/workflow/stages/` | Worklist counts per stage over the caller's centers. |

There is no write endpoint yet. Roles: video items and stage counts need
`video:read`, report items `patient:read`; other centers return 404.

## Stage counts (200)

```json
{ "stages": [{ "stage": "validate", "count": 3, "transient": 1 }], "unmappable": 0 }
```

Stages are always `validate`, `annotate`, `approve_export`, in that order.
`count` waits on a person, `transient` is fed by a system step (poll only while
it is non-zero):

| Stage | `count` | `transient` |
| --- | --- | --- |
| `validate` | privacy `awaiting_validation` | privacy `import_pending`/`importing` |
| `annotate` | annotation `in_progress`, privacy not `failed`/`lost`/`withdrawn` | importing with annotation `not_available` |
| `approve_export` | `raw_purged` + annotation `validated` + `not_released` | same with privacy `validated` (purge pending) |

`unmappable` counts items with inconsistent facts; they are logged, never staged.

## Response (200)

```json
{
  "kind": "video",
  "record_id": 42,
  "privacy": "awaiting_validation",
  "annotation": "not_available",
  "release": "not_released",
  "version": 7,
  "source": "stored",
  "allowed_events": ["anonymization_validated", "correction_requested"]
}
```

- `privacy`: `import_pending`, `importing`, `quarantined`, `awaiting_validation`,
  `validated`, `raw_purged`, `failed`, `lost`, `withdrawn`.
- `annotation`: `not_available`, `in_progress`, `validated`.
- `release`: `not_released`, `export_ready`, `exported`, `dataset_ingested`.
- `source`: `stored` (persisted row) or `projected` (derived from persisted facts,
  no row yet; `version` is 0).
- `allowed_events`: `ClinicalLifecycleEvent` values the reducer accepts in the
  current state. This is **not** a list of events a person may trigger.

The client uses Rust WebAssembly to validate tokens and numbers before it uses
the response. The same validator checks the server-classified anonymization
and AI prediction status tokens in the overview and status polling. The build
compiles the token table shared with the TypeScript response types into Rust.

## Response (409)

Inconsistent persisted facts are never mapped to a state:

```json
{ "kind": "video", "record_id": 42, "violations": ["released_before_raw_purge"] }
```

The client raises `WorkflowInvariantError`; the UI must show the item as
inconsistent, not guess a state.

## Open backend dependencies

Reported by endoreg_db; the frontend stays read-only until they close.

- **Write endpoint:** blocked on the contract naming which events a person may
  trigger. System events such as `raw_purged` must never be postable by a user,
  or an item could be marked purged without the deletion happening. The frontend
  renders no event buttons and never derives triggerability from event names.
- **Wiring:** existing services do not call the event function yet (phase 4), so
  the state may be `projected` or lag real changes until then.
- **Stage counts:** implemented (`media/workflow/stages/`); counts follow
  persisted facts until the wiring lands.
- **User-triggerable marker:** not provided; it needs the lx-data-models contract
  to classify events by role. Until then no event is user-postable.
- **Concurrency and database checks:** only a stale-version write is tested, and
  the state columns accept any token at the database level. Clients keep
  rejecting unknown tokens.

## Interrupted import checkpoints

The existing anonymization overview may include `import_checkpoint` on a video
or report row. Axios converts this to `importCheckpoint` with `stage`,
`completedAt`, `canResume`, `canPrioritize`, and `prioritized`. The only preparation checkpoint is currently
`artifact_prepared`: video anonymization and storage normalization, or report
redaction and extraction, have finished. Publication and required streaming
derivatives still need to complete. This does not permit validation or export.

The overview renders **Priorisieren** when the backend sets `canPrioritize=true`
and supplies the associated upload job. It posts `{"prioritize": true}` to the
existing `anonymization/upload-jobs/<uuid>/retry/` endpoint and refreshes the
overview. Once recorded, `prioritized=true` renders a disabled **Priorisiert**
button. Priority affects the next maintenance dispatch and does not interrupt
running work. Celery resumes eligible retained stacks automatically after
worker restart or periodic reconciliation; users do not need to resume imports.

The server rechecks center access, retained source, cancellation, ownership,
cleanup and the configured retry budget. Exhaustion returns HTTP 409 and never
increases that budget. Rust owns the persisted processing stack and its stage
order. The fixed checkpoint reference, artifact paths, content identities and
extraction evidence remain backend-only.

Checkpoints are persisted by `endoreg_db`, survive page reloads and worker
restarts, and are authenticated before reuse under a fresh import fence.
Missing or corrupt artifacts remain explicit errors. Explicit reprocessing
discards preparation and runs it again; ordinary retries reuse it. Older rows
without checkpoints continue through the existing import path. Both backend
and frontend changes are required to expose checkpoint recovery.

Readiness is tracked by `truthful_import_and_reimport` in
`feature-tracking/VideoLifecycleFrontendReadiness.yml` and by
`import_reconciliation_and_recovery` in endoreg-db's
`feature-tracking/ImportPipelineRobustness.yml`.

## Ownership

| Concern | Owner |
| --- | --- |
| Token vocabulary and transitions | `lx_dtypes` contract / `endoreg_db` reducer |
| Endpoints above | `endoreg_db` |
| Labels (German), progress strip | `lx-annotate` |
