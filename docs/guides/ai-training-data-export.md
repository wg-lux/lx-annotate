# AI Training Data Export

This guide explains the current `endoreg_db`/`lx-annotate` paths for extracting
frames and annotation payloads for AI training, including GastroNet-style image
multilabel training.

## Data Safety Boundary

Use these exports only after the video has passed anonymization validation. The
export workflows are intended for anonymized processed media and derived
annotations. Raw media export is prohibited.

For clinical deployments, keep the output on the local protected storage or an
approved encrypted volume. If the exported artifact leaves the local storage
boundary, use the LuxNix envelope-encryption transfer workflow rather than
copying raw files directly.

## Recommended User Workflow

Use the application UI when the goal is to create a training-ready dataset with
minimal manual steps.

1. Finish anonymization validation for the video.
2. Open the segment annotation page and validate the clinically relevant
   segments.
3. In the export panel, select the video and mark the segments that should be
   part of the export.
4. Click **Fehlende Annotationen erzeugen** if segment annotations have not yet
   been materialized as frame-level `ImageClassificationAnnotation` rows.
5. Enable **Frames exportieren** when image files should be copied into the
   export directory.
6. Enable **Frames transkodieren** when fresh frame images should be extracted
   from the processed video. The current defaults are 30 FPS in the frontend and
   JPG frame output in the backend exporter.
7. Start the export.

The export panel calls:

- `POST /api/media/videos/<video_id>/ensure-segment-annotations/`
- `POST /api/media/videos/export-annotated/`

The annotation export writes a CSV or JSON metadata file and can also create:

- `videos/` with exported processed video files, when `export_videos` is true
- `frames/video_<video_id>/...` with exported frame files, when `export_frames`
  is true

## Export Output

The frame annotation table contains one row per frame-label annotation. The
current fields are:

- `annotation_id`
- `video_id`
- `raw_video_hash`
- `frame_id`
- `frame_number`
- `frame_relative_path`
- `frame_timestamp`
- `label_id`
- `label_name`
- `value`
- `float_value`
- `annotator`
- `information_source_id`
- `information_source_name`
- `model_meta_id`
- `date_created`
- `date_modified`

For image classification training, use `frame_relative_path` to locate the image
under the exported `frames/` directory and use `label_name`, `label_id`,
`value`, and `float_value` as the multilabel target data.

When `use_frame_pk_paths` is enabled, exported frames use stable names like
`frame_<frame_id>.jpg`. This is the easiest layout for external PyTorch or
GastroNet-like dataloaders because the path can be derived directly from
`frame_id`.

## API Example

The export endpoint accepts snake_case payload keys.

```bash
curl -X POST "$LX_ANNOTATE_BASE_URL/api/media/videos/export-annotated/" \
  -H "Content-Type: application/json" \
  -d '{
    "video_id": 123,
    "output_dir": "data/export/video_123_training",
    "output_path": "annotations.csv",
    "output_format": "csv",
    "use_export_flags": true,
    "export_videos": false,
    "export_frames": true,
    "transcode_frames": true,
    "transcode_fps": 30,
    "transcode_quality": 2,
    "transcode_ext": "jpg",
    "use_frame_pk_paths": true
  }'
```

Use `segment_ids` instead of `use_export_flags` when the caller wants an
explicit segment subset:

```json
{
  "video_id": 123,
  "segment_ids": [10, 11, 12],
  "output_dir": "data/export/video_123_training",
  "output_format": "json",
  "export_frames": true,
  "use_frame_pk_paths": true
}
```

## Management Command Example

The same exporter is available as a Django management command:

```bash
python manage.py export_frame_annot \
  --output-dir data/export/video_123_training \
  --output-path annotations.csv \
  --video-id 123 \
  --only-true \
  --use-export-flags \
  --export-frames \
  --transcode-frames \
  --transcode-fps 30 \
  --transcode-quality 2 \
  --transcode-ext jpg \
  --use-frame-pk-paths
```

To create frame-level annotations from selected segments before export:

```bash
python manage.py ensure_segment_annotations --video-id 123
```

Run this command only after the selected video or segment set has been reviewed;
unlike the UI backfill request, the command does not enforce a validated-only
filter. Use `--dry-run` first to inspect how many annotations would be created:

```bash
python manage.py ensure_segment_annotations --video-id 123 --dry-run
```

## Standardized AI Dataset JSON

For application-level AI datasets, use the settings page:

1. Open `/application-settings`.
2. Choose the AI dataset name and type.
3. Save the settings.
4. Click **KI-Datensatz exportieren**.

The frontend calls:

- `GET /api/settings/application/dropdowns/ai_datasets/`
- `POST /api/settings/application/ai_dataset_export/`

The export writes a validated JSON payload under
`<EXPORT_DIR>/ai_datasets/<dataset>_<type>_<timestamp>.json`.

The JSON payload includes:

- `schema_version`
- `dataset_id`
- `dataset_type`
- `ai_model_type`
- `summary`
- `patient_videos`
- `frame_annotations`

`frame_annotations` contains frame ids, frame numbers, relative paths, labels,
annotation values, annotators, information source names, model metadata ids, and
timestamps. `patient_videos` contains the standardized `lx_dtypes`
`PatientVideoFile` structure and attached video segments.

This JSON path is the better choice when downstream tooling should consume a
single typed contract instead of a flat CSV.

## GastroNet-Style Training

The current backend exposes an image multilabel training path for
`AIDataSet` rows whose:

- `dataset_type` is `image`
- `ai_model_type` is `image_multilabel_classification`

Users can start training from `/model-training`. The UI offers active image
multilabel datasets, sampling strategy controls, and backbone options including
`gastro_rn50`.

The API path is:

- `GET /api/settings/application/model_training/options/`
- `POST /api/settings/application/model_training/runs/`
- `GET /api/settings/application/model_training/runs/<run_id>/`

The equivalent management command is:

```bash
python manage.py train_image_multilabel_model \
  --dataset-id 7 \
  --backbone-name gastro_rn50 \
  --epochs 10 \
  --batch-size 32 \
  --labelset-version 1 \
  --freeze-backbone \
  --treat-unlabeled-as-negative
```

For custom training code, the helper dataset class is
`endoreg_db.utils.ai.model_training.dataset.EndoMultiLabelDataset`. It expects:

- image paths
- label vectors
- label masks

This matches the exported annotation structure: group rows by frame, create one
vector position per label, set the value from `value`, and set the mask for
labels with known annotations.

## Approved LX-AI GPU Jobs

Use the following endpoint for a single-center, operator-approved Kubernetes
Job on a LuxNix host running LX-Annotate. The existing `runs/` API and
`/model-training` continue to use local training.

```text
/endoreg-api/settings/application/model_training/lx-ai/<center_id>/<job_id>/
```

The operator supplies the numeric center ID and approval UUID from
`services.luxnix.lxAiLocal.cluster.api`. Configure the web service's access
to the dedicated socket group on the same host. Only the LuxNix handler
receives the Kubernetes credential. See the LuxNix guide
`docs/lx-annotate-cluster-readiness.md` for Job provisioning and retention.
Each approval must bind a reviewed immutable snapshot, center-scoped database
access, frozen patient-separated splits, training configuration, trusted
image digest and distinct encrypted input and output volumes. Do not mount
the clinical storage tree or supply the clinical master key.

Use an authenticated session with access to that center. Grant
`endoreg_db.view_aimodeltrainingrun` for GET and
`endoreg_db.add_aimodeltrainingrun` for POST. Send the session CSRF token on
POST. Leave the body and query string empty. The caller cannot select a
manifest, command, dataset, image or output location.

1. GET returns `job_id`, `center_id` and `state`. Confirm `ready` before
   requesting a new run. Only use an approval whose Job has been retained
   throughout its lifetime or has never been submitted.
2. POST submits the approved Job. Repeating POST reconciles the same retained
   Kubernetes Job. HTTP 202 indicates `pending` or `running`.
3. Poll GET until `succeeded` or `failed`. A terminal POST also returns HTTP
   200 with the observed state. Success does not register or promote a model.
   The trainer's internal run ID is separate from the approval UUID.

HTTP 403 indicates an authorization or CSRF failure. HTTP 404 indicates no
matching approval. On HTTP 503 or timeout, submission may have succeeded.
Check the same UUID and reconcile with the cluster operator before retrying.
Retire the approval before deleting its Job. Deleting a Job while the
approval is active would allow the name to be reused. Issue a new UUID for
each new experiment.

## Practical Checks

### Protected release candidates

`build_release_candidate` prepares processed MP4 videos and their saved frame
and non-prediction segment annotations under the encrypted storage root. It
does not authorize or perform public distribution. Readiness is tracked in
[`ClinicalPublicationReadiness.yml`](../../feature-tracking/ClinicalPublicationReadiness.yml).

Run `python manage.py build_release_candidate --help` in the application
environment. Required arguments are `--plan-id`, `--user-id`, `--label-codes`,
`--ages-at-examination`, and `--transformation-version`. The user must be active
and authorized for every participating center. The plan must already exist.
Both input files are YAML mappings: internal label ID to an explicitly selected
public code, and video ID to curator-verified age at examination (0–125).
Keep these input files inside the institution's protected evidence boundary.
Do not derive age from generated display demographics. Missing or extra age
entries fail; no birth date, exact age, calendar date, name, gender, center,
staff identity, source filename or internal identifier enters the manifest.

The output reports a random release ID and SHA-256 manifest digest, with
`published: false`. Artifacts reside below `release_candidates/<release-id>/`;
both the media and `manifest.json` are ciphertext. Read them only through
`EncryptedStorage`. Each build assigns independent UUIDv4 patient/video IDs,
stores five-year age bands (`age_band_start` through `age_band_start + 4`), and
preserves the saved test holdout (`validation_fold: null`) and validation folds.
Repeated media digests are rejected. Cross-site patient reconciliation remains
an institutional prerequisite; local patient IDs do not establish it.

The v1 allowlist is executable in `lx_annotate/schemas/publication.py`. Each
video record includes its release/schema identity, random patient/video IDs,
age band, fold, processed-byte checksum and size, integer presentation timestamps,
rational time base, and half-open frame/segment labels. Unknown fields, floats,
out-of-range coordinates and changed record digests fail validation. Public
codes are restricted to ASCII letters, numbers, dots, underscores and hyphens.
Canonical JSON sorts object keys, uses compact separators and ASCII encoding,
preserves array order, and includes explicit nulls. Integers remain within the
exact JavaScript integer range. A schema change requires a new version.

The packager checks existing review/integrity gates and persisted canonical
processed timelines, locks selected database records, streams storage-mediated
plaintext directly into encrypted candidate storage, and checks the copied
bytes against their approval digest. It writes and verifies the manifest last,
then records `release_candidate_built` with the manifest digest and split-plan
reference in the protected audit ledger. Failures remove candidate artifacts;
cleanup errors propagate. Storage lock metadata may remain. A process kill can
leave encrypted orphan candidates; it is not a successful build or release.

Use `verify_release_candidate(storage=..., release_id=...,
expected_manifest_sha256=...)` before consuming a candidate. Retain the expected
digest independently in the evidence archive. This checks every record and
media byte but is not a digital signature. Rebuilding creates new IDs; verifying
the same frozen candidate is deterministic. Byte-identical media remain
linkable across releases even with new IDs, so cross-release disclosure review
is still required. The v1 command does not package PDFs, infer annotation
adjudication, perform hidden-channel redaction, or integrate model training.

Public release requires a separately accepted media/text/metadata review,
scientific assessment, lawful-processing decision, and institutional authority
bound to this exact manifest. No public download endpoint is enabled by this
command. The current transaction spans media copying; large-cohort contention
and crash recovery require operational evaluation before production adoption.

### Training export checks

Before handing an export to model training, verify:

- The source video was anonymization-validated.
- Segment validation and frame annotation creation are complete.
- The exported CSV or JSON has non-zero annotation rows.
- Every `frame_relative_path` resolves under the exported `frames/` directory
  when frame files are needed.
- The dataset type matches the model path: image multilabel training only uses
  `AIDataSet` rows with `dataset_type=image`.

## Recovering queued training runs

EndoReg DB owns the run, its input options, lease and published artifact paths.
The site submits the run ID after commit. Read the run endpoint above for
completion. An interrupted attempt can leave private output files behind.
Use only the winning completed run's paths for verification and keep model
promotion under human review.

1. Install matching AI Core (including the `model` artifact kind), anonymizer
   and EndoReg versions on training and maintenance workers first. Drain older
   workers before updating producers to send a single run ID. During rollback,
   revert producers and drain ID-only messages before reverting workers.
2. Run one site Celery Beat scheduler and a maintenance consumer. Every minute
   `endoreg_db.retry_due_model_training_runs` checks stale dispatches, expired
   leases and due retries. Investigate `lost` runs with exhausted retry budgets.
   Inspect both worker health and storage before submitting another run.
3. LX-Annotate defaults to `MODEL_TRAINING_SHARED_ARTIFACTS=0`. Set it to
   `1` on maintenance workers only after verifying read access at identical
   paths for all trainer outputs. A missing file can trigger retraining.
4. In an isolated test deployment on gs-01 and gs-02, use a synthetic dataset.
   Redeliver one run ID twice and verify a single active lease. Suspend the test
   worker mid-run, allow lease expiry and recovery, then resume the old worker.
   Verify that only the later attempt can complete and its sizes and hashes
   match the manifest. Record recovery time and orphan paths before cleanup.

The LuxNix coordinator manages capacity. Keep training inputs and run options
on the site. The separate `lx.atomic.v1` queue accepts bounded numeric work.
A missing receipt is inconclusive, and repeated delivery may repeat computation.

## Idle review selection

Run `manage.py idle_active_learning --request review.json --worker inference@HOST --worker pipeline@HOST`
with the actual node names for the workers sharing resources. Repeat `--worker`
for each relevant worker. Supply one request per invocation. This command
requires the matching lx-ai-core native build with `admit_idle_selection` and
weighted selection. The published 0.0.4 API predates these additions.

LuxNix supplies `MODEL_TRAINING_STAGING_ROOT` and the foreground throttle
directory. Place the request directly inside that staging root. Its contents
are a JSON object of at most 64 KiB. Keep media, patient text, vectors,
weights and review evidence out of ephemeral staging. Paths for inputs and
outputs must resolve inside the application's protected runtime root.

| Field | Imaging | Finding NER |
| --- | --- | --- |
| `kind` | `imaging` | `ner` |
| Scope | `dataset_id` | `center_id`, `report_id` |
| Model | `model_name`, `metadata_name`, `model_version` as strings | `package` and `revision` as strings |
| Selection | `candidates_json`, `config_yaml` | `budget` from 1 to 256 |
| Destination | `output_json` | `output_json` |

Rust checks active, reserved and scheduled tasks on the named workers and
probes the frontend's shared activity lock without holding it during scoring.
An incomplete inspection fails closed. A busy host defers the request without
creating output. Pass `--wait-seconds` (up to 86400) for automatic Rust-controlled retries
while busy, or reinvoke the request during a later idle window. The
check is a snapshot. New work can arrive during scoring. Use small pools.
Each successful run requires a fresh output path.

Imaging uses the ordered labelset of the pinned metadata. The caller must
supply probabilities and embeddings from that exact model and exclude holdout
patients upstream. The legacy candidate format carries no cryptographic
evidence of the producer. For segment-only candidates the multiplier is
the square root of the sampling interval divided by the greater of the
interval and the shortest covering annotation length. The interval is at
least one frame. A four-interval annotation gets half weight. Independent
frame review gets full weight. The existing shortlist command exposes this
option as `--weight-segments`.

NER accepts an installed spaCy pipeline or `provisioned` for the
deployment-supplied local model. The pipeline must have an NER component,
the exact requested revision and matching finding labels. Generic German
entity labels are insufficient for clinical finding names. Disagreements
on exact offsets and labels come first among uncaptured, positive mentions
linked to attributed findings. The output omits report text. Use
`report_concept_embeddings ner-example` after review to obtain partial
supervision. Preserve unmatched tokens as unknown during training.

Both outputs are review suggestions. Training and promotion require separate
actions. Keep acquisition versions pinned across a round. Compare per-label
precision-recall and calibration on patient-separated validation data before
an authorized change to the active inference metadata.
