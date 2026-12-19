# AI readiness for evidence review

**Decision.** Start with offline suggestions about which frame a clinician might
review. Keep all live operations unavailable to autonomous callers pending
per-operation review. The highest-risk discovery is that a report selector
**GET can create a report**. A tool list built from HTTP verbs alone would
grant unintended writes.

This assessment covers the checked-in contracts and selected implementation
paths in LX, installed endoreg-db 1.9.9 and lx-dtypes 0.9.2. It establishes
neither deployed permissions nor clinical accuracy. No model is required for
the existing review, correction, validation or reporting workflow.

## What the interfaces tell a caller

[Routes](../../lx_annotate/urls.py) mount [local and shared
operations](../../lx_annotate/api_urls.py) under `/endoreg-api/` and terminology
under `/dtypes-api/`. Ignore the legacy `/api/` alias when enumerating tools.
The [generated specifications](openapi-type-generation.md) are a starting
inventory. Counting path methods with an operationId in each OpenAPI 3.1 file
gives the following snapshot.

| Document | Paths | Operations | Any 2xx response with content | Operation-level security field |
| --- | ---: | ---: | ---: | ---: |
| [Endoreg](../../openapi/endoreg-api.json) | 218 | 278 | 90 | 31 |
| [Dtypes](../../openapi/dtypes-api.json) | 35 | 38 | 8 | 0 |

Neither document declares global security. Absence of security metadata
grants no access. Content can be an unconstrained object, and some successes
legitimately have no body. Check actual handlers before exposing anything.

| Operation and effect | Observed behavior | Boundary for a future consumer |
| --- | --- | --- |
| Read-only terminology lookup, GET `/dtypes-api/core-concepts/{module_name}` | Describes optional version and public access but no 200 schema. The active vocabulary can change. | Pin module and returned version. Reuse [canonical concepts and adapters](core-concept-contract.md), including semantic names and optional local IDs. Never treat a vocabulary match as patient evidence. |
| Read-only GET `patient-examination-reports/frame-candidates` | Typed query and page. Returns coordinates and positive annotation labels, no pixels, producer, validation history or immutable media revision. | Use only as a review index. Reauthorize media access separately. Empty pages, missing labels and abstention cannot exclude a finding. |
| Potential write, GET `patient-examination-reports/segment-frame-selector` | Generated parameters are empty. The handler reads examination and report IDs and calls `_get_or_create_selection_report`. | Exclude even from read-only discovery. Inspect `auto_created_report` and report ID after uncertain completion. Never retry assuming a pure read. |
| Conditionally reversible draft frame selection | In `endoreg_db.services.reports.frame_selection`, selection persistence locks the report, guards ownership, skips identical payloads and increments the version on change. | Only offer compensation where the prior selection is available and the draft is still editable. Recheck author and version, then verify the saved selection. Restoring content does not rewind version history. |
| Consequential segment validation and prediction replacement | Segment listing describes `source_kind` in prose. The specification describes no response body for single validation and prediction import. Import can replace corrections. Bulk validation can produce frame annotations. | Keep clinician actions separate from machine predictions. Verify affected IDs, attribution and failures. Replacing layers can lose work. No assumed undo. |
| Examination revision finalization | `endoreg_db.views.examination_revision` checks environment and policy permissions and scopes by patient center. Finalization takes `expected_version`. Invalid input and conflicts have distinct 422 and 409 paths. | Treat as irreversible for automation. Require authorized human confirmation of the exact snapshot. Read back revision ID, version and `finalized_at`. A version check alone gives no replay guarantee. |
| Hub mark, dispatch, delivery and cleanup | [Unmark](../../lx_annotate/hub/hub_export_jobs.py) deletes only matching MARKED jobs. [Approval can trigger staging](hub-export-workflow.md). | A pending mark is conditionally reversible. Inspect each resource after a race or partial batch. Remote disclosure and local file reclamation are irreversible effects. Unmark cannot recall data. |

### Enforcement and evidence

The [report client](../../frontend/src/api/reportExportApi.ts) already asks for
frame candidates. The wire contract uses snake case. In the installed
`endoreg_db.views.patient_report.patient_examination_report`,
`_get_scoped_patient_examination` resolves the user's allowed centers and
returns 403 for missing or inaccessible examinations. The frame service filters
for anonymized, anonymization-validated, error-free videos and nonnegative
timestamps. These are server predicates. Client-supplied flags cannot satisfy
them. [Segment validation is a separate gate](frontend-workflow-agent-contracts.md).
Preserve prediction source and `prediction_meta`, correction layer, actual actor
and selected annotator separately. A positive annotation alone supplies no
calibrated probability or clinician attestation.

[Hub views](../../lx_annotate/views/hub_export.py) use session authentication,
[route and method policy plus center scope](../../lx_annotate/permissions.py).
Keep these checks at execution, including retries. The
[acknowledgement validator](../../lx_annotate/hub/hub_export_status.py)
matches typed receipts to envelope, ciphertext digest and size, receiver ID
and decision. Require matching APPLIED evidence and the existing fresh
verification before cleanup. A queue ID or HTTP success alone proves neither.
Use this distinction between acceptance and completion for other long jobs.

## Minimal proposal

[One YAML descriptor](ai-operation.yml) binds a reviewed method, path and
operationId to repository-relative OpenAPI and local JSON pointers. In this
example `lx_dtypes.models.contracts.patient_examination_report` owns the query
and result types used by Endoreg. Reuse the generated JSON Schema components
with their reference context. Keep clinical validators on the server. For
missing schemas, fix the owning serializer or export before admission.
Recheck bindings after [regeneration](openapi-type-generation.md). Unknown
versions, effects, missing policy or unresolved references should block use.

The descriptor records existing predicates and proposed review constraints.
Its labels do not enforce permissions. The only new schema describes a
selection within a supplied page or an explicit abstention. A local model,
a rule or a future tool adapter can return the same small value. Never supply
credentials, caller-controlled URLs, policy decisions or write capabilities to
the selector. Treat OCR, reports, labels and model text as untrusted data.

For any later live pilot, require the following before expanding scope.

1. **Read under delegated authority.** Use the current authenticated principal,
   purpose and center scope. Enforce server policy on every page and again
   before displaying underlying media. Discard cancelled or late results.
   Refetch after expiry. Offset pagination has no snapshot guarantee.
2. **Bind evidence before inference.** Record the authorized query, exact
   ordered page digest, immutable source revision, frame coordinates and
   timeline reference in protected storage. Bind the run to that snapshot.
   Record producer and weight revision, preprocessing, prompt or rule version,
   vocabulary version and time. Reject stale, ambiguous or out-of-page
   selections. Reopen the original evidence for review. A digest alone cannot
   prove authorship, eligibility or media integrity.
3. **Keep review independent.** Show an unverified suggestion with uncertainty
   and source alongside manual review. Preserve abstention on insufficient
   evidence. Require calibration and population context before interpreting
   scores as probabilities. Record rejection, edits or acceptance separately
   with reviewer, time, target version and proposed change digest. Invalidate
   approval on change. Continue using existing clinical validation actions.
4. **Gate writes separately.** Require declared side effects, version checks,
   typed failure outcomes and a read-back predicate. For retryable writes,
   require server deduplication scoped to actor, operation, target and request
   digest with a documented lifetime and conflict semantics. Otherwise stop
   after a timeout and reconcile by resource or job ID. Never retry denial or
   validation failure unchanged. Cancel only in documented states, then verify
   the terminal state. Escalate unknown outcomes to an operator. Require
   explicit human approval for finalization, disclosure and destructive cleanup.

Prefer institution-controlled inference using [scoped encrypted
weights](encrypted-model-weights-inference.md) and authorized media access.
Preserve existing storage, transport and audit controls. Keep raw media local.
Disable external inference unless the institution approves the precise data
class, purpose, destination, retention, training use and audit arrangements.
Existing outbound rules still apply, including processed anonymized media only
and required mTLS. Hub approval grants no general model egress permission.
Keep payloads out of logs. Model unavailability must leave manual work intact.

## Reproduce the synthetic example

Run `python tests/system/test_ai_operation.py` from the repository root in the
development environment. The [example](../../tests/system/test_ai_operation.py)
validates an invented examination page against the actual API components.
A synthetic selector picks index zero. The test derives video 42, frame 180
and timestamp 6 from that page, attaches run provenance and leaves the result
unverified and uncalibrated. It also checks abstention, malformed exchanges,
forged verification and missing evidence.

## Active learning round

The same command runs `SyntheticRound`. Its scope is image multilabel
classification. Reject unsupported dataset and model combinations before
inference. See the [loop criteria](../../feature-tracking/AnalysisActiveLearningLoop.yml)
and [idle selection contract](ai-training-data-export.md#idle-review-selection).

| Stage | What the offline exercise checks | Required live boundary |
| --- | --- | --- |
| Freeze inputs | Record synthetic dataset, split, fold, model, ordered labels and run. Exclude reviewed, unprocessed and unvalidated frames and a second video from a holdout patient. | Resolve authenticated center scope, dataset membership and patient links before inference. Pin the saved plan, training fold, model generation and annotation snapshot. Abort on drift. |
| Infer and select | Fit two logistic classifiers on synthetic pixel intensities. Feed ordered probabilities and in-memory features to the installed Endoreg selector. A budget of one selects frame 106 from two candidates. | Use [encrypted model loading](encrypted-model-weights-inference.md) and validated processed media. Check the exact ordered labelset, source and model revision. Keep predictions and embeddings on-node. |
| Request review | Bind the selected coordinates to a synthetic page. Expose only the selected ID to the simulated reviewer. The acquisition score ranks work and carries no clinical confidence claim. | Use Endoreg's `build_active_learning_review_shortlist` for persisted identity and media checks. Save an immutable, scoped round with configuration, scores and pool evidence. Keep predictions hidden by default. |
| Accept human feedback | Validate explicit decisions in label order. Reject predictions, model attribution, missing values, wrong frames, duplicate labels, revoked scope and replay. A rejected decision leaves the queue unchanged. | Use the [existing annotation queue](frame-annotation-availability.md), authenticated actor and annotator scope. Recheck eligibility on delivery and submission. A claimed manual source cannot establish human authorship. Never infer a negative from a skip. |
| Retrain and evaluate | Refit with the reviewed frame, confirm it leaves the pool and compare per-label Brier scores on the same two held-out patients. | Use the canonical training manifest and saved training membership. Tune only on validation data. Record per-label support, thresholds, AUROC, AUPRC, F1 and calibration, retaining undefined values. Reserve the fixed test set for evaluation. |

The frame-candidates response alone lacks a persisted frame ID, patient split,
model generation and label order. Never derive training membership from a page
index. The test supplies these facts independently. The selector uses the
shared candidate, configuration and selection types referenced in the YAML.
The test uses the installed scikit-learn package for synthetic inference only.
Its two-pixel examples and metrics provide no evidence of clinical performance.

**Cancellation and recovery.** Discard uncommitted synthetic work. For a live
round, stop scheduling new batches, preserve human annotations and prior round
history, then reconcile the job and remaining membership before resuming.
Never silently switch model versions or substitute random frames. Keep ordinary
manual sampling available independently.

**Deployment decisions still open.** The exercise discards features when the
round ends and disables promotion. A live implementation needs an institutional
decision on embedding retention and the authorized promotion role. Require an
audited comparison against the current model before any promotion. No score
changes the default model automatically.

The exercise runs in memory without network, database, external weights or
clinical writes. It uses the real selection function and simulated queue and
review actions. It does not test the database shortlist builder, live access
controls, worker cancellation, split-aware production trainer, persisted
evaluation or promotion. These remain separate acceptance checks.
