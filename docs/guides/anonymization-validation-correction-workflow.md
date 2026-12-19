# Anonymization Validation and Correction Workflow

This page explains how anonymized PDFs and videos are reviewed, approved, and corrected before reporting.

## Target Audience

- Medical staff validating anonymization quality
- Clinical documentation staff preparing report-ready records
- Trainers onboarding users into anonymization-to-reporting flow

## Primary Components

- `frontend/src/components/Anonymizer/AnonymizationValidationComponent.vue`
- `frontend/src/components/Anonymizer/AnonymizationCorrectionComponent.vue`

## Clinical Purpose

- Ensure no personal data remains visible.
- Correct patient/examination metadata before final approval.
- Route the user directly into the next clinical documentation step.

## Validation Workflow

### What Users Review

1. Original vs anonymized media side-by-side.
2. Patient fields (name, gender, date of birth, case number).
3. Examination date consistency.
4. Anonymized text content.
5. For PDF: required document type selection.
6. For PDF: optional explicit selection of a `PatientExamination`.

### Skip or reject a file

- Choose **Überspringen** to return to the overview without approving or deleting the file.
- Choose **Ablehnen** to correct the file or permanently delete it. Opening the
  choices does not change the file. Correction keeps the file available for review.
  Check the file type and ID before confirming deletion. Cancel to keep the file.

Choosing correction under **Ablehnen** records the rejection when you select
correction, even if you leave the editor without saving. Confirmed deletion
records it when deletion succeeds. Skipping, cancelling, opening correction
directly, and ordinary removal from the overview do not record a rejection.

The overview and validation page warn **Bereits abgelehnt** for the same
source content, media type and center, even after deletion and a renamed
reimport. A changed file may have a different fingerprint. The warning is
advisory and does not prevent approval. Only rejections recorded since this
feature was introduced can be recognized.

### Approval Behavior

When `Bestätigen` is clicked:

- Validation data is submitted to the anonymization validate endpoint.
- For video media, navigation continues to segment annotation. Anonymization
  approval and [segment validation](segment-annotation-workflow.md) are separate
  decisions. Approving anonymization leaves segment review to the annotation page.
- For PDF media, navigation targets `/reporting/<patient_examination_id>/report-editor` when a case can be resolved.
- If no case is resolvable for a PDF, review the assignment at `/reporting/case-resolution`.

## Correction Workflow

Use correction when anonymization quality is insufficient.

### PDF Correction

1. Open correction from validation (`PDF-Korrektur`).
2. Draw black redaction boxes on sensitive areas.
3. Generate redacted PDF preview.
4. Optionally download result for review.
5. Upload corrected version for re-processing pipeline use.

### Video Correction

1. Open correction from validation (`Video-Korrektur`).
2. Choose masking for persistent sensitive regions.
3. Or choose frame removal for isolated sensitive frames.
4. Start processing and monitor progress.
5. Compare original and processed outputs.
6. Check processing history entries.

## Operational Recommendations

- Approve only after correction output has been visually reviewed.
- For PDF cases, always set document type explicitly to keep downstream report handling consistent.
- If case assignment is ambiguous, set `PatientExamination` manually before approval.

## Common Issues

### Approval is blocked for video

- Check the message beside **Bestätigen**. Verify the patient names, date of birth,
  examination date and choices from the active study vocabulary.

### PDF does not open report editor directly

- Cause: no resolvable `patient_examination_id`.
- Action: select a `PatientExamination` manually or continue through case setup.

### Document type error on PDF approval

- Cause: missing or invalid document type selection.
- Action: choose a valid document type from the dropdown and retry.

## Technical References

- `frontend/src/components/Anonymizer/AnonymizationValidationComponent.vue`
- `frontend/src/components/Anonymizer/AnonymizationCorrectionComponent.vue`
