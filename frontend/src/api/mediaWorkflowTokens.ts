// Mirrors the wire vocabulary in lx_dtypes.models.contracts.media_workflow.
// The frontend types and the Rust validator both use this table.
export const workflowTokens = {
  kind: ['video', 'report'],
  source: ['stored', 'projected'],
  privacy: [
    'import_pending', 'importing', 'quarantined', 'awaiting_validation', 'validated',
    'raw_purged', 'failed', 'lost', 'withdrawn'
  ],
  annotation: ['not_available', 'in_progress', 'validated'],
  release: ['not_released', 'export_ready', 'exported', 'dataset_ingested'],
  allowedEvents: [
    'import_started', 'quarantined', 'quarantine_released', 'artifact_published',
    'correction_requested', 'anonymization_validated', 'identity_preserving_revalidation',
    'raw_purged', 'processing_failed',
    'integrity_lost', 'retry_requested', 'reconcile_retry', 'reconcile_fail', 'consent_withdrawn',
    'annotation_completed', 'annotation_reopened', 'export_approved', 'export_revoked',
    'exported', 'dataset_ingested'
  ],
  // Server-classified overview and polling states used by anonymizationStore.
  anonymizationStatus: [
    'not_started', 'extracting_frames', 'processing_anonymization',
    'done_processing_anonymization', 'validated', 'failed', 'started', 'anonymized'
  ],
  anonymizationPhase: ['not_started', 'in_progress', 'awaiting_validation', 'validated', 'failed'],
  aiPredictionStatus: [
    'not_started', 'frames_unavailable', 'prediction_pending', 'prediction_ready',
    'annotation_ready', 'annotation_complete'
  ]
} as const

export type WorkflowToken<Field extends keyof typeof workflowTokens> =
  (typeof workflowTokens)[Field][number]
