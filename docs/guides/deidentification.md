# De-identification evidence and release limits

**Decision — production suitability remains unestablished.** A synthetic marker
inside the Olympus image window survived both tested transforms. A clean overlay
margin cannot establish absence of identifiers. Hub contract 7 retains linkable
patient and examination pseudonyms and file digests. Treat this as
pseudonymized data. Clinical approval, technical de-identification and legal
authorization are separate decisions.

## What to do before approval

Review the complete processed sequence, first and last frames, transitions,
in-image labels and transient overlays against the source in the authorized
review environment. Check all PDF pages, rendered pixels, selectable text and
the separately exported report text. Confirm identifiers using independent
source evidence. Treat unknown names, placeholder dates, empty detections,
fallbacks, partial coverage and disagreements as unresolved. Hold for correction
or reprocessing. Do not approve on the strength of a UUID, file digest,
successful job or a model score.

Check the device, firmware, resolution, orientation and layout before relying on
a mask. Stop on unknown geometry, unreadable content, missing required models,
unaccounted streams, evidence gaps or unresolved discrepancies. Keep source
evidence protected under the applicable retention policy. Record reviewer,
generation digest, device profile, software/model versions, uncertainties and
disposition without copying identifiers into logs. Repeat review on change.
Segment review and promotion remain separate video export gates.

## Scope of the inspection

The locked packages were lx-anonymizer 1.1.6 and endoreg-db 1.9.9.
The following findings distinguish source inspection from measured results.

| Boundary | Observed behavior and limits |
| --- | --- |
| Intake | The [watcher](watcher-scans.md) recognizes MP4, AVI, MOV, MKV, WebM, M4V, PDF and TXT. File extensions select routing only. The watcher coalesces in-flight events. EndoReg video and report import services own content reuse, attempt fencing, staging cleanup and publication. Reused content still needs current review and integrity evidence. Never merge patients on the basis of file equality. |
| Device | EndoReg's endoscopy processor table and the library device JSON agree on Olympus CV-1500, 1920 × 1080, retained x interval [550, 1900), full height. First and last name origins differ between the table (80,110 and 70,83) and JSON (70,75 and 70,120). Both put dates, time, DOB, instrument type and serial in the left margin. Use the actual processor record for import. The zero-sized default provides no calibration. |
| Video | EndoReg normalizes regions and checks model execution and coverage. A reported mask fallback, model failure or reprocessing flag blocks completion. Deadline-capped analysis can still be partial. The streaming mask command maps the first video, drops audio, metadata and chapters and preserves presentation timestamps. Canonical execution disallows crop. Alternate copy, removal, transcode and playback derivatives need their own checks. No independent per-export stream scanner was added. |
| Extraction | The OCR and metadata factories isolate model selection. Conventional OCR can survive vision failure. Vision requests can contain the image and OCR text. Keep providers disabled outside an explicitly authorized protected processing boundary. No provider was invoked in this evaluation. Report extraction can use a configured local fallback. EndoReg checks attempt, source digest, provider policy and output containment. OCR fallback with no word boxes can return no redactions. Neither a fallback nor an empty result establishes safety. |
| Identity | EndoReg's sensitive metadata logic excludes unknown identifiers and the sentinel 1900-01-01 from demographic linkage. Separately established external identity and audited erasure have distinct paths. An unknown-name display pseudonym seed can repeat across records. Never use it to identify a patient. |
| PDF | The library maps rendered coordinates back through crop and rotation, applies redactions and saves the document. Ordinary save can retain unused objects. EndoReg verifies parseability, rendering and digest. Those checks alone permit attachments. The additional sender inspection below addresses selected channels only. |
| Storage and logs | Authenticated field reads are mandatory. The sender inspects in memory. Storage publication uses the existing scoped localizer. Inventory temporary OCR files, frames, mask previews, thumbnails, HLS, caches, failed attempts, backups and crash residues independently. Watcher path references and generic inspection errors reduce exposure. Upstream gender inference can log a first name and vision fallback can log exception text. Resolve and test these upstream before production. |
| Retention | EndoReg report validation defaults to post-commit raw deletion with generation and lifecycle checks. This can precede export inspection. A later block cannot recover the source. Verify retention and holds before approval. Duplicate intake cleanup, raw deletion and receipt-based processed video cleanup are separate operations. No retention settings changed. |

## Storage publication

Use the publication UUID for processed video or PDF. The worker reloads the
managed generation, checks current EndoReg video readiness or report approval,
and passes the approved SHA-256 to placement. The transfer client compares
the prepared envelope digest with the expected digest before upload, including
during rebalancing and rekeying. The generic path-only task cannot supply
approval for video, PDF, HLS or streamable video. HLS and streamable derivatives
need independently approved digests before admission. Sidecars and manifests
remain separate artifact types. Restrict task producers and audit their
contents, since a declared type alone cannot detect mislabeled bytes.
The Python digest argument is an internal integrity assertion. It cannot
establish reviewer authorization for an untrusted caller.

## PDF release checks

The hub worker builds and validates the payload before registration. A report
requires validated status, nonempty reviewed text and an existing matching
processed SHA-256. The sender reads authenticated bytes once for inspection.
Storage publication rechecks the digest of the scoped source immediately before
use. Both reject inputs outside 1 byte through 64 MiB, a conservative per-worker
input limit. Peak memory can exceed that limit during joining and parsing.
Measure resource use and isolate parsers before increasing it.

The checks reject unreadable, encrypted, repaired, empty and incremental PDFs,
standard nonempty descriptive metadata, catalog metadata, attachments, named
trees, outlines, optional content groups, forms, selected actions, page
annotations, thumbnails, page metadata and invisible or zero-opacity text
reported by the parser. Benign producer tags, links and scanned PDFs with OCR
layers can therefore block transfer. Correct the source through the authorized
workflow and review the new generation. Never bypass the gate or replace an
approved file in place. Overview eligibility can precede this inspection.

This check cannot exclude covered or off-page text, private keys in PDF
dictionaries, abandoned streams, image metadata, barcodes, steganography,
faces, handwriting, residual visible identifiers or differences between PDF
and registration text. It does not certify local downloads, other exports,
historical copies or previously committed publications. A human review flag
does not cryptographically bind every parallel text field.

## Reproduce the synthetic screen

Use the frozen development dependencies, isolated Django test settings,
temporary PostgreSQL, FFmpeg and ffprobe, and Tesseract with English and German
data. Run serially on Linux. No source media directory is an input.

```sh
export DJANGO_SETTINGS_MODULE=lx_annotate.settings.settings_test
export OMP_THREAD_LIMIT=1 OPENBLAS_NUM_THREADS=1
python -m pytest -o addopts='' -qs tests/system/test_deidentification.py
python -m pytest -o addopts='' -q tests/ingestion/test_file_watcher*.py \
  tests/hub/test_publication_readiness_aaa.py tests/hub/test_hub_export_payload*.py \
  tests/hub/test_hub_export_worker.py tests/hub/test_hub_export_envelope.py \
  tests/hub/test_hub_export_video_state_path.py tests/hub/test_hub_export_end_to_end.py
python -m pytest -o addopts='' -q tests/hub/test_storage_balance_worker.py \
  tests/hub/test_storage_transfer_client.py tests/hub/test_tasks.py
```

The test drives the installed native filter and streaming command with a
lossless grayscale FFV1/Matroska clip. A three-frame sequence with distinct
intensities checks order and PTS at 0, 100 and 300 ms. The decoder also uses
timestamp passthrough to avoid filling the gap. One synthetic clip covers nine
distinct configured rectangles across the two profiles, some overlapping.
The mask and crop each removed all nine and preserved every retained pixel,
including one deliberately misplaced identifier on one frame. These are
dependent challenges, not independent samples of detector sensitivity.
Audio and the seeded global title disappeared. The test does not challenge
attached pictures, additional video streams or per-stream identifiers.

The OCR task uses a known target and a separate control word. It exercises
localization and PDF redaction, with ground-truth boxes for rotated geometry.
A black pixel and extracted text are checked separately. No clinical semantic
model performance or clinician review times can be inferred.

### Observations from 2026-12-18

One serial run used Python 3.12.14, FFmpeg 9.0.1, PyMuPDF 1.27.2.3 and
Tesseract 5.5.3. The host was swapping. Timings include process startup for
the native mask command and exclude fixture creation and scoring. They cannot
predict sustained clinical throughput.

| Challenge | Observation | Interpretation |
| --- | --- | --- |
| Preserve dimensions / crop | 9.19 / 43.58 frames per second for three frames each | Zero retained pixel errors in each. Both leaked the unexpected marker. |
| Cropped PDF | 2.013 seconds for known-word OCR and redaction at 0°. No target residues or control losses in four rotations | 90°, 180° and 270° exercise geometry with supplied boxes only. |
| Local OCR and sensitive region detection | 1.043 seconds for one page. 1/3 sensitive lines retained text and 2/3 nonsensitive lines lost content | 1/3 control lines preserved. Three lines need review and correction. Reviewer minutes were not measured. |

The last task runs full-image Tesseract, the library's sensitive region
cropper and PDF redaction. Its six lines are a synthetic DOB, labeled case
number, short identifier, heading, measurement and numeric control. A positive
line counts as missed if any selectable text survives, even a label. A control
counts as lost if its text changes. This measures line-level redaction
outcomes, separate from box detection and independent visual adjudication.
The regression allows the observed error counts to expose deterioration.
**Passing it does not authorize release.** There was no full EAST, vision
provider, GPU or real-device evaluation.

## Evidence still needed

1. Freeze a consented or synthetic corpus manifest with opaque case IDs,
   generation hashes, processor geometry, software and model hashes, language,
   channel inventory, exact timeline and independent ground truth. Split by
   patient, session, device and site. Keep duplicates and recompressions in one
   split. Lock thresholds and the held-out set before comparing adapters.
2. Cross each deployed device and firmware with resolutions, scaling, rotation,
   mirror, letterbox, unexpected layouts and clean controls. Include every
   routed container and codec, VFR, B-frames, gaps, one-frame overlays, damaged
   streams, subtitles, chapters, alternate audio, cover art and data tracks.
   Include digital, scanned, mixed, rotated, cropped and multilingual multipage
   reports, hidden layers, attachments and incremental saves. Unrepresented
   combinations are unsupported for unattended release.
3. Inject unavailable dependencies, timeout, malformed evidence, provider
   disagreement, corruption, wrong keys, duplicate arrivals, interruption,
   disk exhaustion and cleanup failure. Require zero unauthorized releases.
   Check logs, retry state, human escalation, source retention and residual
   plaintext after success, failure and restart. Test the actual sender and
   receiver with protected synthetic inputs and disabled external egress.
4. Have two blinded reviewers independently mark sensitive entities and
   clinical controls, then adjudicate disagreements. Use EndoReg's
   evaluate_phi_region_confusion_matrix on isolated labeled cases with explicit
   video IDs. Record its IoU threshold and skip reasons. Separately score any
   readable residue per entity, frame, page and case, even after a box match.
   Report FN/(TP+FN), FP/(FP+TN) on defined negative controls, false detections
   per minute/page and precision. Missing labels or empty denominators are
   unmeasured. Include failures and abstentions in coverage and review counts.
5. Measure retained anatomy, clinical token preservation, frame order, PTS
   error and clinical usability. Record cold and warm end-to-end throughput,
   p50/p95 latency, memory, review minutes per case, correction rate and
   disagreement by stratum. Include failures in the workload. Use independent
   case-level confidence intervals and clustered resampling for repeated media.
   Zero misses among n independent positive cases gives a one-sided 95% upper
   bound of 1 − 0.05^(1/n), not zero risk.
6. Require pre-agreed clinical and privacy limits in every stratum, independent
   replication, sign-off on residual risks, retention and provider boundaries,
   traceable approval of the exact media and text, and a tested withdrawal and
   revalidation process. Repeat after any device, model, codec or workflow
   change. Technical results alone cannot establish legal compliance.
