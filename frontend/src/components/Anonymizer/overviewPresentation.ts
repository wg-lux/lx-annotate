import { canReimport, canUseImportAction, isManagedMedia, isUploadJobActive } from '@/stores/anonymizationStore'
import type { Patient } from '@/types/patient'
import { media_file_name, patient_display_name } from '@/utils/patientIdentity'
import type {
  AiPredictionStatus,
  AnonymizationPhase,
  FileItem,
  UploadJobOverview
} from '@/stores/anonymizationStore'

export type OriginalFileDeletionState = 'deleted' | 'present' | 'quarantined' | 'unknown'

export const isAnonymizationProcessing = (file: FileItem): boolean =>
  file.anonymizationPhase === 'in_progress'

export const isImportInterrupted = (file: FileItem): boolean =>
  file.uploadJob?.status === 'cancelled' && isAnonymizationProcessing(file)

export type OverviewSummaryBucket = AnonymizationPhase | 'interrupted' | 'quarantined'

// Every row lands in exactly one bucket, so the summary always adds up to the table.
export const getOverviewSummaryBucket = (file: FileItem): OverviewSummaryBucket => {
  if (file.quarantined) return 'quarantined'
  if (isImportInterrupted(file)) return 'interrupted'
  return file.anonymizationPhase
}

export const getFileDisplayName = (file: FileItem): string =>
  media_file_name(file.filename, file.mediaType, file.id)

export const getFilePatientContext = (
  file: FileItem,
  files: readonly FileItem[],
  patient?: Patient,
  documentLabel?: string
): string => {
  if (file.quarantined || file.importOnly) return ''
  const patient_id = file.pseudoPatientId
  const parts = [
    typeof patient_id === 'number'
      ? `${patient_display_name(patient?.id === patient_id && patient.isRealPerson !== true ? patient : { id: patient_id })} · Patienten-ID: ${String(patient_id)}`
      : 'Patient noch nicht zugeordnet',
    typeof file.pseudoExaminationId === 'number'
      ? `Untersuchung #${String(file.pseudoExaminationId)}`
      : 'Untersuchung noch nicht zugeordnet',
    documentLabel
  ]
  if (typeof patient_id === 'number') {
    const related = files.filter(
      (other) =>
        !other.quarantined &&
        !other.importOnly &&
        other.pseudoPatientId === patient_id &&
        !(other.id === file.id && other.mediaType === file.mediaType)
    )
    const video_count = related.filter((other) => other.mediaType === 'video').length
    const report_count = related.filter((other) => other.mediaType === 'pdf').length
    if (related.length) {
      parts.push(
        `Weitere geladene Medien dieses Patienten: ${String(video_count)} Videos, ${String(report_count)} Befunde`
      )
    }
  }
  return parts.filter(Boolean).join(' · ')
}

export const getFileIdLabel = (file: FileItem) => {
  if (file.quarantined) {
    return `Quarantäne: ${file.quarantineDirectoryLabel || file.quarantineDirectoryKey || 'lx-annotate'}`
  }
  if (file.importOnly && file.uploadJob) {
    return `Import-ID: ${file.uploadJob.id}`
  }
  return file.mediaType === 'video' ? `Video-ID: ${String(file.id)}` : `PDF-ID: ${String(file.id)}`
}

export const getStatusBadgeClass = (status: string) => {
  const classes: { [key: string]: string } = {
    not_started: 'bg-secondary',
    processing_anonymization: 'bg-warning',
    extracting_frames: 'bg-info',
    started: 'bg-warning',
    anonymized: 'bg-info',
    done_processing_anonymization: 'bg-success',
    validated: 'bg-success',
    failed: 'bg-danger'
  }
  return classes[status] || 'bg-secondary'
}

export const getStatusText = (status: string) => {
  const texts: { [key: string]: string } = {
    not_started: 'Nicht gestartet',
    processing_anonymization: 'Anonymisierung läuft',
    extracting_frames: 'Einzelbilder werden extrahiert',
    started: 'Anonymisierung gestartet',
    anonymized: 'Anonymisiert, Metadaten ausstehend',
    done_processing_anonymization: 'Fertig',
    validated: 'Validiert',
    failed: 'Fehlgeschlagen'
  }
  return texts[status] || `Unbekannter Status (${status})`
}

export type ClinicalStatusTone = 'neutral' | 'progress' | 'action' | 'done' | 'problem'

export interface ClinicalStatus {
  label: string
  tone: ClinicalStatusTone
  hint: string
}

export const ESCALATE_HINT = '„Aktualisieren“ wählen. Bleibt das Problem bestehen, die Technik informieren.'

export function validationRecovery(file: FileItem): string {
  if (showReimportPdf(file)) return 'Metadaten prüfen und bei Bedarf „Erneut importieren“ wählen.'
  if (canCheckPlayback(file)) return 'Unter „Technische Details“ die Videoprüfung öffnen.'
  return ESCALATE_HINT
}

const clinicalPhaseStatus = (file: FileItem): ClinicalStatus => {
  const phase = file.anonymizationPhase
  switch (phase) {
    case 'not_started':
      return { label: 'Bereit zum Start', tone: 'action', hint: 'Mit „Starten“ beginnen.' }
    case 'in_progress':
      return {
        label: 'Wird verarbeitet',
        tone: 'progress',
        hint: file.anonymizationStatus === 'anonymized'
          ? `Metadaten stehen noch aus. ${ESCALATE_HINT}`
          : ESCALATE_HINT
      }
    case 'awaiting_validation':
      return {
        label: 'Bitte validieren',
        tone: 'action',
        hint: file.metadataImported === false ? validationRecovery(file) : 'Anonymisierung prüfen und freigeben.'
      }
    case 'validated':
      return { label: 'Validiert', tone: 'done', hint: '' }
    case 'failed':
      return {
        label: 'Verarbeitung fehlgeschlagen',
        tone: 'problem',
        hint: canRetryFile(file) ? '„Erneut versuchen“ wählen.' : ESCALATE_HINT
      }
    default: {
      const unhandled: never = phase
      throw new Error(`Unbehandelte Anonymisierungsphase: ${String(unhandled)}`)
    }
  }
}

function importOnlyStatus(file: FileItem, status: UploadJobOverview['status']): ClinicalStatus {
  if (isDuplicateKeyImportError(file)) {
    return { label: 'Duplikat erkannt', tone: 'neutral', hint: 'Vorhandene Datei in der Übersicht prüfen.' }
  }
  return {
    label: status === 'error' ? 'Import fehlgeschlagen' : getUploadJobStatusText(status),
    tone: status === 'cancelled' ? 'neutral' : isUploadJobActive(file) ? 'progress' : 'problem',
    hint: showRetryImport(file) ? '„Jetzt erneut versuchen“ wählen.' : ESCALATE_HINT
  }
}

// Plain-language status for clinical staff; raw tokens stay in the technical view.
export const getClinicalStatus = (file: FileItem): ClinicalStatus => {
  if (file.quarantined) {
    return { label: 'Import angehalten', tone: 'problem', hint: 'Quarantäne durch die Administration prüfen lassen.' }
  }
  if (file.importCheckpoint) {
    const hint = showRetryImport(file) && !file.importCheckpoint.prioritized
      ? 'Bei Bedarf „Priorisieren“ wählen.'
      : ESCALATE_HINT
    return { label: 'Import unvollständig', tone: 'neutral', hint }
  }
  if (file.importOnly && file.uploadJob) {
    return importOnlyStatus(file, file.uploadJob.status)
  }
  if (!isManagedMedia(file)) return { label: 'Datei nicht verfügbar', tone: 'problem', hint: ESCALATE_HINT }
  if (isImportInterrupted(file)) {
    return {
      label: 'Verarbeitung unterbrochen',
      tone: 'neutral',
      hint: ESCALATE_HINT
    }
  }
  return clinicalPhaseStatus(file)
}

const clinicalToneBadgeClasses: Record<ClinicalStatusTone, string> = {
  neutral: 'bg-secondary',
  progress: 'bg-info text-dark',
  action: 'bg-primary',
  done: 'bg-success',
  problem: 'bg-danger'
}

export const getClinicalStatusBadgeClass = (status: ClinicalStatus): string =>
  clinicalToneBadgeClasses[status.tone]

// Errors that are only explained in the technical view; clinicians just see a marker.
export const hasHiddenTechnicalIssue = (file: FileItem): boolean => {
  const uploadJob = file.uploadJob
  const importFailed =
    !file.importOnly &&
    !!uploadJob &&
    (uploadJob.status === 'error' || uploadJob.status === 'lost') &&
    uploadJob.errorCode !== 'duplicate_content'
  const streamFailed = visibleHlsMaterializations(file).some(
    (materialization) => materialization.status === 'failed'
  )
  return importFailed || streamFailed
}

const aiPredictionLabels: Record<AiPredictionStatus, { text: string; badgeClass: string }> = {
  not_started: { text: 'KI: nicht gestartet', badgeClass: 'bg-secondary' },
  frames_unavailable: { text: 'KI: Einzelbilder fehlen', badgeClass: 'bg-secondary' },
  prediction_pending: { text: 'KI-Vorhersage ausstehend', badgeClass: 'bg-warning text-dark' },
  prediction_ready: { text: 'KI-Vorhersage bereit', badgeClass: 'bg-info text-dark' },
  annotation_ready: { text: 'KI-Segmente erstellt', badgeClass: 'bg-success' },
  annotation_complete: { text: 'KI-Annotationen erstellt', badgeClass: 'bg-success' }
}

export const getAiPredictionLabel = (status: AiPredictionStatus) => aiPredictionLabels[status]

export const getUploadJobStatusBadgeClass = (status: string) => {
  const classes: { [key: string]: string } = {
    pending: 'bg-secondary',
    processing: 'bg-warning',
    retrying: 'bg-info text-dark',
    cancel_requested: 'bg-warning text-dark',
    cancelled: 'bg-secondary',
    anonymized: 'bg-success',
    quarantined: 'bg-warning text-dark',
    error: 'bg-danger',
    lost: 'bg-danger'
  }
  return classes[status] || 'bg-secondary'
}

export const getUploadJobStatusText = (status: string) => {
  const texts: { [key: string]: string } = {
    pending: 'Import wartet',
    processing: 'Import läuft',
    retrying: 'Import wird erneut versucht',
    cancel_requested: 'Abbruch angefordert',
    cancelled: 'Import abgebrochen',
    anonymized: 'Import abgeschlossen',
    quarantined: 'In Quarantäne',
    error: 'Importfehler',
    lost: 'Importquelle fehlt (LOST)'
  }
  return texts[status] || `Unbekannter Importstatus (${status})`
}

const DUPLICATE_IMPORT_NOTICE =
  'Duplikat erkannt. Der vorhandene Validierungsstatus bleibt unverändert.'
const IMPORT_ERROR_NOTICE = 'Importfehler. Details sind im Server-Log verfügbar.'

const isUploadJobError = (uploadJob: UploadJobOverview) => {
  const status = uploadJob.status.toLowerCase()
  return status === 'error' || status === 'lost'
}

const isDuplicateKeyImportError = (file: FileItem) => {
  return file.uploadJob?.errorCode === 'duplicate_content'
}

export const getUploadJobNotice = (file: FileItem) => {
  if (!file.uploadJob) {
    return ''
  }

  if (file.uploadJob.status === 'cancel_requested') {
    return 'Abbruch angefordert. Der Import stoppt am nächsten sicheren Verarbeitungsschritt; die Quelle bleibt erhalten.'
  }
  if (file.uploadJob.status === 'cancelled') {
    return 'Import abgebrochen. Die Quelle und bereits veröffentlichte gültige Medien bleiben erhalten.'
  }

  if (isDuplicateKeyImportError(file)) {
    return DUPLICATE_IMPORT_NOTICE
  }

  if (file.uploadJob.status === 'retrying') {
    const retryCount = file.uploadJob.retryCount
    const maxRetries = file.uploadJob.maxRetries
    const schedule = file.uploadJob.nextRetryAt
      ? ` Nächster Versuch: ${formatDate(file.uploadJob.nextRetryAt)}.`
      : ''
    return `Vorübergehender Importfehler. Versuch ${String(retryCount)}/${String(maxRetries)}.${schedule}`
  }

  if (isUploadJobError(file.uploadJob)) {
    return IMPORT_ERROR_NOTICE
  }

  return ''
}

export const getUploadJobNoticeClass = (file: FileItem) => {
  if (isDuplicateKeyImportError(file)) {
    return 'text-muted'
  }
  if (file.uploadJob?.status === 'retrying' || file.uploadJob?.status === 'cancel_requested') {
    return 'text-warning'
  }
  if (file.uploadJob?.status === 'cancelled') return 'text-muted'
  return 'text-danger'
}

export const getHlsStatusBadgeClass = (status: string) => {
  const classes: Record<string, string> = {
    queued: 'bg-secondary',
    materializing: 'bg-warning text-dark',
    ready: 'bg-success',
    failed: 'bg-danger'
  }
  return classes[status] || 'bg-secondary'
}

export const getHlsStatusText = (status: string) => {
  const texts: Record<string, string> = {
    queued: 'Wartet',
    materializing: 'Wird erzeugt',
    ready: 'Bereit',
    failed: 'Fehlgeschlagen'
  }
  return texts[status] || `Unbekannter HLS-Status (${status})`
}

export const getHlsArtifactKindText = (artifactKind: string) =>
  artifactKind === 'raw' ? 'Rohvideo' : 'Anonymisiert'

export const getQuarantineReviewLabel = (file: FileItem) => {
  if (!file.quarantined) {
    return ''
  }
  const statusTexts: Record<string, string> = {
    pending_review: 'Review erforderlich',
    retained: 'Aufbewahrung beschlossen',
    approved_for_deletion: 'Löschung freigegeben',
    failed: 'Bedienereingriff erforderlich',
    unindexed: 'Ledger-Abgleich erforderlich'
  }
  return statusTexts[file.quarantineReviewStatus || ''] || ''
}

export const getUploadJobOriginLabel = (uploadJob: UploadJobOverview) => {
  const parts: string[] = []
  if (uploadJob.ingestMode === 'watcher') {
    parts.push('Ordnerimport')
  } else {
    parts.push('API')
  }

  if (uploadJob.sourceSystem) {
    parts.push(uploadJob.sourceSystem)
  }

  if (uploadJob.sourceCenterKey) {
    parts.push(uploadJob.sourceCenterKey)
  }

  return parts.join(' / ')
}

const getUploadJobCleanupStatusText = (status: string) => {
  const texts: { [key: string]: string } = {
    pending: 'Bereinigung offen',
    eligible: 'Bereinigung bereit',
    completed: 'Bereinigt',
    skipped: 'Bereinigung übersprungen'
  }
  return texts[status] || `Unbekannter Bereinigungsstatus (${status})`
}

export const getUploadJobCleanupLabel = (uploadJob: UploadJobOverview) => {
  const sourceLabel = uploadJob.sourceFilePersisted ? 'Quelle vorhanden' : 'Quelle bereinigt'

  const cleanupLabel = getUploadJobCleanupStatusText(uploadJob.cleanupStatus)

  return [sourceLabel, cleanupLabel].filter(Boolean).join(' - ')
}

export const getOriginalFileDeletionText = (file: FileItem): string => {
  const texts: Record<OriginalFileDeletionState, string> = {
    deleted: 'Ja, gelöscht',
    present: 'Nein, vorhanden',
    quarantined: 'In Quarantäne',
    unknown: 'Unbekannt'
  }
  return texts[getOriginalFileDeletionState(file)]
}

export const getOriginalFileDeletionClass = (file: FileItem): string => {
  const classes: Record<OriginalFileDeletionState, string> = {
    deleted: 'text-success',
    present: 'text-warning',
    quarantined: 'text-warning',
    unknown: 'text-muted'
  }
  return classes[getOriginalFileDeletionState(file)]
}

export const getOriginalFileDeletionIcon = (file: FileItem): string => {
  const icons: Record<OriginalFileDeletionState, string> = {
    deleted: 'ni ni-check-bold',
    present: 'ni ni-single-copy-04',
    quarantined: 'ni ni-settings-gear-65',
    unknown: 'ni ni-settings-gear-65'
  }
  return icons[getOriginalFileDeletionState(file)]
}

export const getOriginalFileDeletionHint = (file: FileItem): string => {
  if (file.quarantined) {
    return getQuarantineReviewLabel(file) || 'Import wurde vor der Datenbankanlage gestoppt'
  }
  if (file.uploadJob?.cleanupStatus) {
    return getUploadJobCleanupStatusText(file.uploadJob.cleanupStatus)
  }
  if (file.rawFile && file.rawFile.trim() !== '') {
    return 'Rohdatei ist noch referenziert'
  }
  return ''
}

export const formatDate = (dateString: string | null) => {
  if (!dateString) {
    return '-'
  }

  const date = new Date(dateString)
  return date.toLocaleDateString('de-DE', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  })
}

export const visibleHlsMaterializations = (file: FileItem) =>
  (file.hlsMaterializations ?? []).filter(
    (materialization) =>
      file.anonymizationStatus !== 'validated' || materialization.artifactKind === 'processed'
  )

export const isHlsMaterializationActive = (file: FileItem) =>
  visibleHlsMaterializations(file).some(
    (materialization) =>
      materialization.status === 'queued' || materialization.status === 'materializing'
  )

const uploadJobDeletionState = (
  uploadJob?: UploadJobOverview | null
): OriginalFileDeletionState | null => {
  if (typeof uploadJob?.sourceFilePersisted === 'boolean') {
    return uploadJob.sourceFilePersisted ? 'present' : 'deleted'
  }
  const cleanupStatus = uploadJob?.cleanupStatus.toLowerCase()
  if (cleanupStatus === 'completed') return 'deleted'
  if (cleanupStatus === 'pending' || cleanupStatus === 'eligible') return 'present'
  return null
}

export const getOriginalFileDeletionState = (file: FileItem): OriginalFileDeletionState => {
  if (file.quarantined) {
    return 'quarantined'
  }

  const uploadJobState = uploadJobDeletionState(file.uploadJob)
  if (uploadJobState) return uploadJobState
  if (file.rawFile?.trim()) {
    return 'present'
  }
  return 'unknown'
}

const needsReimport = (file: FileItem) => {
  const metadataMissing = file.sensitiveMetaId == null || file.metadataImported === false

  // Video files need re-import if metadata is missing
  if (file.mediaType === 'video') {
    return metadataMissing
  }

  // PDF files might need re-import if anonymization failed or no text extracted
  if (file.mediaType === 'pdf') {
    return (
      metadataMissing ||
      file.anonymizationStatus === 'failed' ||
      file.anonymizationStatus === 'not_started'
    )
  }

  return false
}

export type OverviewActionIntent =
  | 'cancel-import'
  | 'retry-import'
  | 'repair-video'
  | 'reimport-pdf'
  | 'start-anonymization'
  | 'correct'
  | 'dismiss-import'
  | 'delete'

export const canCancelImport = (file: FileItem): boolean =>
  Boolean(
    !file.quarantined &&
    file.mediaType === 'video' &&
    file.uploadJob?.allowedActions?.includes('cancel') &&
    ['pending', 'processing', 'retrying'].includes(file.uploadJob.status)
  )

interface OverviewAction {
  intent: OverviewActionIntent
  visible: boolean | undefined | null
  label: string
  buttonClass: string
  icon?: string
  testSelector?: string
  title?: string
  ariaLabel?: string
  disabled?: boolean
}

const canRetryFile = (file: FileItem) => file.anonymizationStatus === 'failed' && canReimport(file)

const showRetryImport = (file: FileItem) =>
  Boolean(
    file.uploadJob &&
    (file.importCheckpoint
      ? file.importCheckpoint.canPrioritize || file.importCheckpoint.prioritized
      : file.importOnly && !isDuplicateKeyImportError(file) &&
        (file.uploadJob.retryable || canUseImportAction(file, 'safe_reimport')))
  )

export const canCheckPlayback = (file: FileItem) =>
  file.mediaType === 'video' &&
  isManagedMedia(file) &&
  ['validated', 'done_processing_anonymization'].includes(file.anonymizationStatus)

export const canRepairVideoState = (file: FileItem) =>
  file.mediaType === 'video' && canReimport(file)

const showReimportPdf = (file: FileItem) =>
  file.mediaType === 'pdf' &&
  file.anonymizationStatus !== 'failed' &&
  needsReimport(file) &&
  canReimport(file)

const showStart = (file: FileItem) =>
  isManagedMedia(file) && file.anonymizationStatus === 'not_started'

const showCorrection = (file: FileItem) =>
  isManagedMedia(file) &&
  (file.anonymizationStatus === 'done_processing_anonymization' ||
    file.anonymizationStatus === 'validated')

const showDismissImport = (file: FileItem) =>
  Boolean(file.importOnly && file.uploadJob && file.canDismissImport && !file.quarantined)

export const getOverviewActions = (file: FileItem): OverviewAction[] => {
  const actions: OverviewAction[] = [
    {
      intent: 'cancel-import',
      visible: canCancelImport(file),
      label: 'Import abbrechen',
      buttonClass: 'btn btn-outline-danger',
      testSelector: 'cancel-upload-job-button',
      title: 'Import am nächsten sicheren Verarbeitungsschritt stoppen; Quelle erhalten'
    },
    {
      intent: 'retry-import',
      visible: showRetryImport(file),
      label: file.importCheckpoint
        ? file.importCheckpoint.prioritized
          ? 'Priorisiert'
          : 'Priorisieren'
        : 'Jetzt erneut versuchen',
      disabled: file.importCheckpoint?.prioritized,
      buttonClass: 'btn btn-outline-warning',
      testSelector: 'retry-upload-job-button',
      title: file.importCheckpoint
        ? 'Bei der nächsten Einplanung bevorzugen; laufende Verarbeitung wird nicht unterbrochen'
        : 'Gespeicherte Importquelle erneut verarbeiten',
      icon: 'ni ni-bold-right'
    },
    {
      intent: 'repair-video',
      visible: canCheckPlayback(file) || (canRepairVideoState(file) && needsReimport(file)),
      label: canRepairVideoState(file) ? 'Zustand reparieren' : 'Wiedergabe prüfen',
      buttonClass: 'btn btn-outline-info',
      title: 'Verfügbare Reparaturen für dieses Video anzeigen',
      icon: 'ni ni-bold-right'
    },
    {
      intent: 'reimport-pdf',
      visible: showReimportPdf(file),
      label: 'Erneut importieren',
      buttonClass: 'btn btn-outline-info',
      title: 'PDF erneut importieren und verarbeiten',
      icon: 'ni ni-bold-right'
    },
    {
      intent: 'start-anonymization',
      visible: showStart(file),
      label: 'Starten',
      buttonClass: 'btn btn-outline-primary',
      icon: 'ni ni-button-play'
    },
    {
      intent: 'start-anonymization',
      visible: canRetryFile(file),
      label: 'Erneut versuchen',
      buttonClass: 'btn btn-outline-warning',
      icon: 'ni ni-bold-right'
    },
    {
      intent: 'correct',
      visible: showCorrection(file),
      label: 'Korrektur',
      buttonClass: 'btn btn-outline-warning',
      testSelector: 'correction-button',
      icon: 'ni ni-single-copy-04'
    },
    {
      intent: 'dismiss-import',
      visible: showDismissImport(file),
      label: 'Aus Übersicht entfernen',
      buttonClass: 'btn btn-outline-secondary',
      testSelector: 'dismiss-import-button',
      title: 'Fehlgeschlagenen Import ausblenden; Quelldatei und Verlauf bleiben erhalten'
    },
    {
      intent: 'delete',
      visible: isManagedMedia(file) && canUseImportAction(file, 'delete'),
      label: 'Löschen',
      buttonClass: 'btn btn-outline-danger',
      testSelector: 'delete-file-button',
      title: 'Datei permanent löschen',
      icon: 'ni ni-settings-gear-65',
      ariaLabel: `Datei ${String(file.id)} löschen`
    }
  ]
  return actions.filter((action) => action.visible)
}
