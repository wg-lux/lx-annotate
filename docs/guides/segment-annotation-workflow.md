# Segment Annotation Workflow

This page explains the practical workflow for segment annotation in videos after anonymization.

## Target Audience

- Physicians documenting findings in recorded procedures
- Clinical documentation staff
- Trainers onboarding new users

## Primary Component

- `frontend/src/components/VideoExamination/VideoExaminationAnnotation.vue`

## Clinical Purpose

- Mark clinically relevant video intervals with labels.
- Correct segment start/end boundaries.
- Validate all segments before final use in downstream workflows.

## How Users Enter This Workflow

- From anonymization validation after approving a video.
- Directly with a deep link/query that includes a video ID (`video=<id>`).

## Preconditions

- The selected video must have usable anonymized processed media.
- Segment-validated videos remain selectable for review.
- Segment editing is read-only after segment validation unless an explicit edit override is active.

## Step-by-Step for Medical Users

1. Select the video from the dropdown.
2. Confirm timeline and labels are visible.
3. Choose a label for the segment.
4. Set label start at the current time.
5. Set label end at the appropriate end time.
6. Adjust boundaries by dragging/resizing if needed.
7. Save local edits with `Segmentänderungen speichern`.
8. Complete review with `Alle Segmente validieren` and confirm the dialog.

## What Happens on Full Validation

- The UI sends a bulk validation request for all current segments.
- Current start/end boundaries are submitted.
- The video is marked as validated in segment annotation context.
- `outside` handling is included in this finalization step.

## Operational Monitoring

The `VideoExaminationAnnotation` page has two expensive backend actions that
are watchable at:

- `KI neu berechnen` posts to
  `/api/media/videos/<video_id>/segments/rerun-predictions/`.
- `Außerhalb-Segmente schwärzen` posts to
  `/api/media/videos/<video_id>/segments/blacken-outside/`.

These requests return `202 Accepted` when the backend queued work. The
follow-up Celery work does not run in the generic maintenance worker even
though the task names are listed during that worker's startup.

### Prediction rerun

Prediction reruns dispatch `endoreg_db.video_temporal_inference`.

- Celery queue: `inference`
- Systemd service: `lx-annotate-celery-inference-worker.service`
- Typical log terms: `video_temporal_inference`, `rerun-predictions`,
  `predicting_segments`, `Task ... received`, `succeeded`, `failed`

Monitor it with:

```bash
journalctl -u lx-annotate-celery-inference-worker.service -f -o short-iso
```

### Segment censorship / outside blackening

Outside-segment censorship dispatches `endoreg_db.video_post_validation_rebuild`.
The FFmpeg worker handles staged media regeneration.

- Celery queue: `ffmpeg_media`
- Systemd service: `lx-annotate-celery-ffmpeg-worker.service`
- Typical log terms: `video_post_validation_rebuild`, `blacken-outside`,
  `Starting staged frame extraction`, `Running FFmpeg`, `cleanup_`,
  `Task ... received`, `succeeded`, `failed`

Monitor it with:

```bash
journalctl -u lx-annotate-celery-ffmpeg-worker.service -f -o short-iso
```

### Combined operator view

Use this when testing both buttons from the UI:

```bash
journalctl \
  -u lx-annotate-boot.service \
  -u lx-annotate-celery-inference-worker.service \
  -u lx-annotate-celery-ffmpeg-worker.service \
  -f -o short-iso | rg -i 'rerun-predictions|blacken-outside|video_temporal_inference|video_post_validation_rebuild|Task .*received|succeeded|failed|Running FFmpeg|Starting staged frame extraction|cleanup_|predicting_segments'
```

`lx-annotate-celery-worker.service` is the maintenance/default worker. It may
print `endoreg_db.video_temporal_inference` and
`endoreg_db.video_post_validation_rebuild` in its startup task registry, but
queue routing decides which worker consumes the task. Do not use it as the
primary journal for these two buttons.

### Retiring the legacy extraction queue

To rehearse with synthetic messages on a disposable Redis socket, run
`python -m pytest -n 0 tests/system/test_production_celery_redis_recovery.py::test_legacy_backlog_survives_current_queue_drain`
with `redis-server` on PATH. The test verifies that draining FFmpeg leaves
the legacy message pending. Fleet checks still require live broker inventory.

For a snapshot run `python -m scripts.check_queue_retirement worker1@host worker2@host`
from the matching checkout with the deployed settings. Replace the examples
with every expected Celery worker nodename for this Redis virtual host.
The probe sends transient Celery inspection queries and reads Redis counts.
It never consumes, requeues or acknowledges application work. Exit 1 means
a nonempty legacy queue, a legacy consumer or task, or any broker-wide
unacknowledged entries. Repeat on a quiet broker because unrelated reservations
also count. Exit 2 means incomplete visibility, including missing or unexpected
workers. Exit 0 describes one observation only. Verify historical priority
steps and key prefixes still match the active Redis transport configuration.

Check active subscriptions against each host's effective LuxNix worker modes.
The maintenance worker serves `maintenance` and `default`. The pipeline,
FFmpeg and inference workers normally start automatically. Training and LLM
inference default to manual activation. Hub transfer starts automatically for
outbound transfer with certificate provisioning ready or for enabled balancing.
Confirm an active consumer before submitting work to an optional queue.

Before a rolling update, use the deployment inventory and read-only broker
monitoring for each broker and virtual host. A healthy FFmpeg worker tells you
nothing about messages left in the legacy queue.

1. Account for all web, watcher, worker and scheduler versions, including
   disconnected nodes and rollback candidates. Confirm they cannot enqueue
   `endoreg_db.frame_extraction_request`. A stale route alone does not prove
   a producer is active.
2. Check ready counts across every priority bucket of `frame_extraction`.
   Inspect active, reserved, scheduled, retried and unacknowledged deliveries
   for the retired task across workers. Record counts and versions only.
   Missing worker responses or unknown ownership block retirement.
3. If any work remains, retain it and arrange completion through the previously
   approved compatible release. Never purge, manually acknowledge production
   messages or redirect them to the FFmpeg queue. Verify durable outcomes.
4. Repeat the checks through the configured visibility and retry windows and
   any outstanding future schedules. Confirm zero pending work and zero new
   submissions before releasing the replacement. Recheck after cutover.

## Training Notes

- Teach users to finish boundary corrections before full validation.
- Encourage short iterative saves before the final validation click.
- Use keyboard shortcuts for efficient operation during longer videos.

## Common Issues

### Export selection reports that a segment cannot be updated

Export selection must submit only `id` and `export_segment` to the bulk segment
endpoint. It does not edit timestamps and must work without loaded playback
metadata, including for the final segment. The backend must preserve frame
annotations and segment review status for these flag-only updates; actual
timeline edits still invalidate review. Deploy the frontend and backend fixes
together. Do not shorten stored segments or repeat validation merely to repair
an export checkbox error.

### No video can be selected

- Cause: no video has usable anonymized media for the current workflow.
- Action: return to anonymization workflow and check status.

### Validation button reports no segments

- Cause: no segments were created for the selected video.
- Action: create at least one segment before full validation.

### Segment boundaries look wrong after validation

- Cause: stale local state before submit.
- Action: reload segments, adjust boundaries, save, then validate again.

## Technical References

- `frontend/src/components/VideoExamination/VideoExaminationAnnotation.vue`
- `frontend/src/components/VideoExamination/Timeline.vue`

## Saved segment review and media recovery

Full default-database `migrate` commands automatically run endoreg-db 1.8.2's
`backfill_video_timelines --apply` after schema migration succeeds, even when no
schema changes are pending. This includes `manage.py migrate`,
`lx-annotate-manage migrate`, and `lx-annotate-migrate`. Backfill failures propagate
to the migration caller with exit status 3; LuxNix must not attempt legacy schema
history repair for that status. Schema changes already committed are not rolled back.
Read-only `--plan`/`--check`, `--fake`, `--prune`, targeted app migrations and
non-default databases do not run this automatic pass.

Celery Beat scans video timelines every 15 minutes through
`lx_annotate.dispatch_video_timeline_backfills` on the `maintenance` queue.
The scan uses the read-only backend report and queues each candidate as
`lx_annotate.backfill_video_timeline` on `ffmpeg_media`, consumed by
`lx-annotate-celery-ffmpeg-worker.service`. Recovery therefore runs outside web
requests and startup gates. Each worker reclassifies its video before applying
the existing backend backfill, preserving hash verification, writer admission,
per-video locking and atomic rollback. Duplicate deliveries become no-ops once
the timeline is ready. Active-writer failures can be retried by a later scan.

Missing presentation timestamps (PTS) are decoded from the canonical transcoded
anonymized `processed_file` when it exists, including when the raw video is no
longer available. Recovery preserves its actual variable-rate timestamps rather
than estimating them from nominal frames per second. The processed content hash
must verify, and encrypted media is decrypted only within scoped materialization.
Existing frame identities and segment boundaries remain unchanged; partially
populated coordinates require review rather than automatic replacement.

The `video_timeline_backfill_report` JSON log event includes status counts and
every non-ready video with its reason. Apply failures also fail the Celery task;
blocked videos remain unchanged. Missing media, lost integrity, stale timelines,
invalid metadata, segments without frames, and existing timestamps without a
source timeline require separate review. A hash mismatch remains a blocker;
this job does not replace stored hashes or infer coordinates.

Release prerequisite: deploy an endoreg-db release containing
`services.video_files.timeline_backfill` together with this worker integration.
Verify that the installed backend contains that service before activation.
Run `backfill_video_timelines` without
`--apply` in the prepared host runtime before activation to review the initial
report. Monitor the maintenance and ffmpeg worker journals in the `lx-annotate`
namespace. No production backfill has been verified by the local tests.

Bulk segment validation saves the review before asynchronous media work finishes.
The interface reports saved review separately from a failed outside-frame rebuild.
Retry blackening to complete that media gate. **Video für Transfer reparieren**
opens the explicit unresolved-provenance acknowledgment described in the
[hub export workflow](hub-export-workflow.md#unresolved-frame-provenance); it does
not reapprove segments or claim that blackening succeeded.

## Dashboard progress and reflection

The Streamlit dashboard shows the authenticated practitioner's total number of distinct
frame-label annotation pairs across accessible videos, including annotations from
segment validation. Participation milestones advance through 10, 50, 100, 500 and
1,000 annotations, then in increments of 1,000. Duplicate source records count once;
these totals are not validated-track counts and do not award clinical quality scores. No progress state is stored separately.

The separate peer and AI overlap summaries divide summed intersections by summed unions across
video/practitioner or video/prediction-run pairs with available timing and a positive union on the current
comparison page. It is not an average of percentages or an all-pages aggregate.
Unavailable timing stays distinct from measured zero overlap. Detailed named
comparisons, denominators, conflicts and report mapping limitations remain visible.

The guidance links to segment annotation, frame annotation and comparison review.
It does not change anonymization acceptance or segment validation permissions.

AI comparisons use existing prediction segment ranges and remain separated by run in
the detail tables. Missing predictions are unavailable, not zero agreement. Deploy the
updated endoreg-db contract alongside the frontend; older contracts produce a visible
load error rather than an invented total.

The progress bar shows the current volume level and distance to the next milestone.
The dashboard also displays dataset collections, aggregate study counts and hub readiness.
Each source uses its existing authorized API. Changing comparison pages requests only
that page. Streamlit widgets operate on the result in the current browser session.

For saved studies, evaluate the saved rules from the study page. Select an analysis to
inspect endpoint denominators, missingness and confidence intervals. Use the label,
group and axis selectors to explore the returned observations. Editing the study clears
the displayed result until the saved definition is evaluated again.
