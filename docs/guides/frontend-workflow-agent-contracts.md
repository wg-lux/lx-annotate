# Frontend Workflow Contracts For Agents

Domain rules for agents changing the video annotation, segment validation,
and lookup frontends. The repository-wide agent protocol is `AGENTS.md`;
this page holds the frontend workflow detail it delegates.

## Video Status Terminology For Frontend Agents

Do not conflate anonymization validation with segment annotation validation.
They are different workflow gates and must be displayed separately.

- `overview[].anonymizationStatus` belongs to the anonymization pipeline.
  `done_processing_anonymization` means processed media exists but still needs
  anonymization validation. `validated` means anonymization was accepted and the
  processed video may be used downstream.
- `videoList.videos[].segmentAnnotationsValidated` means segment review for the
  video is complete. In `VideoExaminationAnnotation`, this should make segment
  editing read-only unless an explicit edit override is active.
- `overview[].annotationStatus` can describe overview/workflow state, but the
  VideoExamination annotation UI should prefer `segmentAnnotationsValidated`
  from the video list when deciding whether segment editing is allowed.
- The `VideoExaminationAnnotation` dropdown should keep anonymized and already
  segment-validated videos selectable for viewing. It should only filter out
  videos whose anonymization is not usable yet.
- Dropdown labels/colors should distinguish at least these states:
  pending anonymization validation, ready for segment annotation, and segment
  annotation already validated. A segment-validated video must not be shown as
  green "ready for processing".

## Annotation Restart And Prediction Segment Notes

- Frame annotation and video segment validation can deliberately write under an
  explicit `annotator` principal. Frontend overrides must be scoped to the
  current base user and annotation target, and must be reversible back to the
  authenticated user.
- Frame annotation task loading must send the active annotator as well as
  submit/skip actions; otherwise another user's restart still consumes the
  original user's lock/exclusion scope.
- Video segment validation creates frame-level annotations from segments. When
  restarting under another annotator, the validation payload must include
  `annotator` so generated `ImageClassificationAnnotation` rows are scoped to
  that annotator.
- The video dropdown can show `validated_annotators` from the backend. Keep it
  as a hint that another annotator already has a validated annotation track;
  do not use it as the sole source of whether editing is locked.
- The `VideoExaminationAnnotation` KI/prediction segment view is fed by
  `LabelVideoSegment` rows marked with `prediction_meta` or source
  `prediction`; the frontend loads them through `source_kind=prediction`.
- Watcher ingest may delete the watched source file as part of successful
  upload-job cleanup. That must not be treated as proof that prediction
  segments already exist; `pipe_1` still needs to run unless the video state and
  prediction-segment rows show the prediction pipeline is complete.
- `VideoState.lvs_created` is not enough by itself when prediction returned
  segment ranges. `pipe_1` must materialize `LabelVideoSegment` rows marked with
  `prediction_meta` or source `prediction`, otherwise the
  `VideoExaminationAnnotation` KI segment view has nothing to load.
- Frontend-triggered KI reruns should replace existing prediction
  `LabelVideoSegment` rows before calling `pipe_1`. Mixing rows from old and new
  model metadata makes the KI segment view ambiguous.
- Hugging Face model selection for video segments should resolve through
  `ModelMeta.setup_default_from_huggingface` and then call `pipe_1` with the
  resolved `model_name` and `model_meta_version`.
- Operational monitoring for `KI neu berechnen` and
  `Außerhalb-Segmente schwärzen` must follow Celery queue routing, not the
  task registry a worker prints at startup. The endpoint, task, queue, and
  systemd unit mapping is maintained in
  [Segment Annotation Workflow](segment-annotation-workflow.md#operational-monitoring).

## Lookup Contract Guide For Frontend Agents

### Purpose

This guide defines how frontend agents should interact with lookup endpoints
and how to surface unfulfilled requirements to users.

Primary goals:

- Keep request payloads stable and typed.
- Use `snake_case` keys.
- Render requirement failures and `suggested_actions` consistently.
- Treat requirement evaluation as advisory guidance, not a hard protocol lock.

### Canonical Contract Source

Lookup contracts are defined in `lx_dtypes`:

- `lx_dtypes.models.knowledge_base.report_template.LookupState`
- `lx_dtypes.models.knowledge_base.report_template.LookupStateDataDict`

`endoreg_db` imports these contracts through:

- `endoreg_db/schemas/lookup_state.py`

Treat `lx_dtypes` as the source of truth.
