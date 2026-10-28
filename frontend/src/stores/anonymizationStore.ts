/* @stores/anonymizationStore.ts */
import { defineStore } from 'pinia'
import axiosInstance, { r, silentRequestConfig } from '@/api/axiosInstance'
import axios, { type AxiosError } from 'axios'
import { endpoints } from '@/types/api/endpoints'
import { createRuntimeLogger } from '@/utils/runtimeLogger'
import type { TranscodeOption, VideoTranscodeJob } from '@/api/anonymizationOperations'

const runtimeLogger = createRuntimeLogger('anonymization-store')

/* ------------------------------------------------------------------ */
/* Typen                                                               */
/* ------------------------------------------------------------------ */

export type UploadJobMonitoringStatus =
  | 'pending'
  | 'processing'
  | 'retrying'
  | 'cancel_requested'
  | 'cancelled'
  | 'anonymized'
  | 'error'
  | 'lost'
export type UploadJobIngestMode = 'api' | 'watcher'
export type UploadJobCleanupStatus = 'pending' | 'eligible' | 'deleting' | 'completed' | 'skipped'
export type ImportErrorCode =
  | ''
  | 'dispatch_unavailable'
  | 'duplicate_content'
  | 'invalid_configuration'
  | 'invalid_input'
  | 'media_integrity_failed'
  | 'processing_failed'
  | 'import_interrupted'
  | 'source_missing'
export type HlsMaterializationErrorCode =
  | ''
  | 'dispatch_failed'
  | 'inconsistent_artifact'
  | 'materialization_failed'
  | 'validation_failed'
  | 'stale_attempt'

// Canonical camelCase representation of OverviewUploadJobMonitoringData.
export interface ApiUploadJobOverview {
  id: string
  status: UploadJobMonitoringStatus
  ingestMode: UploadJobIngestMode
  sourceSystem: string
  sourceCenterKey: string | null
  originalFilename: string
  sourceFilePersisted: boolean
  cleanupStatus: UploadJobCleanupStatus
  allowedActions: Array<'safe_reimport' | 'delete' | 'cancel'>
  errorCode: ImportErrorCode
  errorDetail: string
  retryable: boolean
  retryCount: number
  maxRetries: number
  nextRetryAt: string | null
  lastAttemptAt: string | null
  createdAt: string
  updatedAt: string
}

export interface QuarantineUploadJobOverview extends Omit<ApiUploadJobOverview, 'status'> {
  status: 'quarantined'
}

export type UploadJobOverview = ApiUploadJobOverview | QuarantineUploadJobOverview

export interface HlsMaterializationOverview {
  artifactKind: 'raw' | 'processed'
  status: 'queued' | 'materializing' | 'ready' | 'failed'
  triggeringUploadJobId: string | null
  sourceGenerationId: string
  targetGenerationId: string
  segmentCount: number
  errorCode: HlsMaterializationErrorCode
  createdAt: string
  updatedAt: string
}

// Wire tokens of endoreg_db AnonymizationState (resolved by the Rust state engine).
const ANONYMIZATION_STATUSES = [
  'not_started',
  'extracting_frames',
  'processing_anonymization',
  'done_processing_anonymization',
  'validated',
  'failed',
  'started',
  'anonymized'
] as const
export type AnonymizationStatus = (typeof ANONYMIZATION_STATUSES)[number]

// Lifecycle phase classified by the Rust state engine; never re-derive it from statuses here.
const ANONYMIZATION_PHASES = [
  'not_started',
  'in_progress',
  'awaiting_validation',
  'validated',
  'failed'
] as const
export type AnonymizationPhase = (typeof ANONYMIZATION_PHASES)[number]

// AI prediction and frame annotation lifecycle (endoreg_db FrameAnnotationStatus,
// derived by the Rust state engine). Videos only; null for reports and import rows.
const AI_PREDICTION_STATUSES = [
  'not_started',
  'frames_unavailable',
  'prediction_pending',
  'prediction_ready',
  'annotation_ready',
  'annotation_complete'
] as const
export type AiPredictionStatus = (typeof AI_PREDICTION_STATUSES)[number]

export interface FileItem {
  id: number
  filename: string
  mediaType: 'pdf' | 'video' | 'unknown'
  anonymizationStatus: AnonymizationStatus
  anonymizationPhase: AnonymizationPhase
  aiPredictionStatus: AiPredictionStatus | null

  annotationStatus: 'not_started' | 'validated' | ''
  createdAt: string // ISO
  sensitiveMetaId?: number // Add this for video file lookup
  documentType?: string | null
  pseudoPatientId?: number | null
  pseudoExaminationId?: number | null
  metadataImported?: boolean // New field to track if metadata was properly imported
  fileSize?: number | undefined // Optional field for file size
  rawFile?: string // New field for raw file path (for videos)
  uploadJob?: UploadJobOverview | null
  importCheckpoint?: {
    stage: 'artifact_prepared'
    completedAt: string
    canResume: boolean
    canPrioritize?: boolean
    prioritized?: boolean
  } | null
  hlsMaterializations?: HlsMaterializationOverview[]
  quarantined?: boolean
  quarantineId?: string
  quarantineDirectoryKey?: string
  quarantineDirectoryLabel?: string
  quarantineReviewStatus?: string
  quarantineNextAction?: string
  quarantineOrphaned?: boolean
  errorDetail?: string
  importOnly?: boolean
  canDismissImport?: boolean
}

function isOverviewPollingTerminal(file: FileItem): boolean {
  return file.anonymizationPhase !== 'in_progress' || file.uploadJob?.status === 'cancelled'
}

export interface QuarantineFileItem {
  id: string
  directoryKey: string
  directoryLabel: string
  filename: string
  mediaType: 'pdf' | 'video' | 'unknown'
  size: number
  quarantinedAt?: string | null
  createdAt?: string | null
  modifiedAt?: string | null
  reason?: string
  reviewStatus?: string
  nextAction?: string
  sourceUploadJobId?: string | null
  orphaned?: boolean
}

export interface QuarantineOverviewResponse {
  count: number
  totalSize: number
  files: QuarantineFileItem[]
}

export interface VideoStateRepairResponse {
  dryRun: boolean
  count: number
  summary: Record<'repaired' | 'consistent' | 'reimport_required', number> & { blocked?: number }
  items: Array<{
    videoId: number
    filename: string
    status: 'repaired' | 'consistent' | 'reimport_required' | 'blocked'
    changes: string[]
    missing: string[]
    annotationsPreserved: true
    resetTo?: 'import'
  }>
  annotationsPreserved: true
  transcodes?: {
    count: number
    queued: number
    existing: number
    rejected: number
    nextAfterVideoId: number | null
    items: Array<{
      videoId: number
      status: 'queued' | 'existing' | 'rejected'
      job?: VideoTranscodeJob
      errorCode?: string
    }>
  }
}

export interface AnonymizationState {
  loading: boolean
  error: string | null
  current: SensitiveMeta | null
  // New state for overview functionality
  overview: FileItem[]
  pollingHandles: Partial<Record<string, ReturnType<typeof setTimeout>>>
  isPolling: boolean
  reimportQueuedIds: number[]
}

// Interface matching the actual API response for sensitivemeta
// THIS IS THE SINGLE SOURCE OF TRUTH FOR SENSITIVEMETA IN THE ANONYMIZATION VALIDATION CONTEXT
export interface SensitiveMeta {
  id: number // pk of db Object!!
  casenumber?: string | null
  patientFirstName?: string | null
  patientLastName?: string | null
  patientDob?: string | null
  patientDobDisplay?: string | null
  patientGender: string
  examinationDate: string | null
  centerName?: string
  patientGenderName?: string
  examinersDisplay: string | null
  endoscopeType?: string
  endoscopeSn?: string
  isVerified?: boolean
  dobVerified?: boolean
  namesVerified?: boolean
  anonymizedText?: string
  text?: string
  documentType?: string | null
  document_type?: string | null
  externalId?: string
  externalIdOrigin?: string
  tags?: string[]
  validationComment?: string | null
  validation_comment?: string | null
  pseudoPatientId?: number | null
  pseudoExaminationId?: number | null
  patientExaminationId?: number | null
  patientId?: number | null
}

function unknownErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback
}

function axiosStatus(error: AxiosError): string {
  return String(error.response?.status ?? 'unbekannt')
}

function axiosErrorField(error: AxiosError, field: string): string | null {
  const data = error.response?.data
  if (!isRecord(data)) {
    return null
  }
  const value = data[field]
  return typeof value === 'string' ? value : null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

interface AnonymizationStatusResponse {
  anonymizationStatus?: unknown
  anonymizationPhase?: unknown
}

interface PdfReimportResponse {
  sensitiveMetaCreated?: boolean
  sensitive_meta_created?: boolean
}

function isAnonymizationStatus(value: unknown): value is AnonymizationStatus {
  return typeof value === 'string' && (ANONYMIZATION_STATUSES as readonly string[]).includes(value)
}

function isAnonymizationPhase(value: unknown): value is AnonymizationPhase {
  return typeof value === 'string' && (ANONYMIZATION_PHASES as readonly string[]).includes(value)
}

function isAiPredictionStatus(value: unknown): value is AiPredictionStatus {
  return typeof value === 'string' && (AI_PREDICTION_STATUSES as readonly string[]).includes(value)
}

// Persisted videos always carry a server-derived prediction state; nothing else may.
function hasValidAiPredictionStatus(row: Partial<Record<keyof FileItem, unknown>>): boolean {
  if (row.mediaType === 'video' && row.importOnly !== true) {
    return isAiPredictionStatus(row.aiPredictionStatus)
  }
  return row.aiPredictionStatus === null
}

// Reject overview rows without a server-classified state instead of guessing one.
function assertOverviewRowsClassified(rows: FileItem[]): void {
  for (const row of rows as Array<Partial<Record<keyof FileItem, unknown>>>) {
    if (
      !isAnonymizationStatus(row.anonymizationStatus) ||
      !isAnonymizationPhase(row.anonymizationPhase) ||
      !hasValidAiPredictionStatus(row)
    ) {
      throw new Error('Übersicht enthält einen nicht klassifizierten Anonymisierungsstatus.')
    }
  }
}

function syntheticQuarantineId(quarantineId: string, usedIds: Set<number>): number {
  let hash = 0
  for (let i = 0; i < quarantineId.length; i += 1) {
    hash = (hash * 31 + quarantineId.charCodeAt(i)) | 0
  }

  let candidate = -Math.max(1, Math.abs(hash))
  while (usedIds.has(candidate)) {
    candidate -= 1
  }
  usedIds.add(candidate)
  return candidate
}

function buildQuarantineOverviewRows(
  quarantineFiles: QuarantineFileItem[],
  existingIds: Set<number>
): FileItem[] {
  return quarantineFiles.map((file) => {
    const mediaType =
      file.mediaType === 'pdf' || file.mediaType === 'video' ? file.mediaType : 'unknown'
    const quarantineTimestamp = file.quarantinedAt || file.createdAt || file.modifiedAt || ''
    const reason = file.reason || 'Die Datei wurde vor dem Import in die Quarantäne verschoben.'

    return {
      id: syntheticQuarantineId(file.id, existingIds),
      filename: file.filename,
      mediaType,
      anonymizationStatus: 'failed',
      anonymizationPhase: 'failed',
      aiPredictionStatus: null,
      annotationStatus: '',
      createdAt: quarantineTimestamp,
      metadataImported: false,
      fileSize: file.size,
      uploadJob: {
        id: file.id,
        status: 'quarantined',
        ingestMode: 'watcher',
        sourceSystem: file.directoryLabel,
        sourceCenterKey: null,
        originalFilename: file.filename,
        sourceFilePersisted: true,
        cleanupStatus: 'skipped',
        allowedActions: [],
        errorCode: 'processing_failed',
        errorDetail: reason,
        retryable: false,
        retryCount: 0,
        maxRetries: 0,
        nextRetryAt: null,
        lastAttemptAt: null,
        createdAt: quarantineTimestamp,
        updatedAt: file.modifiedAt || quarantineTimestamp
      },
      quarantined: true,
      quarantineId: file.id,
      quarantineDirectoryKey: file.directoryKey,
      quarantineDirectoryLabel: file.directoryLabel,
      quarantineReviewStatus: file.reviewStatus,
      quarantineNextAction: file.nextAction,
      quarantineOrphaned: file.orphaned,
      errorDetail: reason
    }
  })
}

const STATUS_POLL_INTERVAL_MS = 15000
const STATUS_POLL_BACKOFF_MS = 30000
const STATUS_POLL_JITTER_MS = 5000
const STATUS_POLL_STORAGE_PREFIX = 'lx-annotate:anonymization-status:next-check'
const FINAL_ANONYMIZATION_PHASES: ReadonlySet<AnonymizationPhase> = new Set([
  'awaiting_validation',
  'validated',
  'failed'
])
const ACTIVE_UPLOAD_JOB_STATUSES = new Set(['pending', 'processing', 'retrying'])
function isUploadJobActive(file: FileItem): boolean {
  return ACTIVE_UPLOAD_JOB_STATUSES.has((file.uploadJob?.status || '').toLowerCase())
}

function statusPollIntervalMs(fileId: number): number {
  return STATUS_POLL_INTERVAL_MS + (Math.abs(fileId) % 5) * 500
}

function statusPollStorageKey(fileId: number, kind: string): string {
  return `${STATUS_POLL_STORAGE_PREFIX}:${kind}:${String(fileId)}`
}

function getStatusPollStorage(): Storage | null {
  if (typeof window === 'undefined') {
    return null
  }
  try {
    return window.localStorage
  } catch {
    return null
  }
}

function claimStatusPollSlot(fileId: number, kind: string, delayMs: number): boolean {
  const storage = getStatusPollStorage()
  if (!storage) {
    return true
  }

  try {
    const key = statusPollStorageKey(fileId, kind)
    const currentTime = Date.now()
    const nextCheckAt = Number(storage.getItem(key) || '0')
    if (Number.isFinite(nextCheckAt) && nextCheckAt > currentTime) {
      return false
    }

    storage.setItem(key, String(currentTime + delayMs))
    return true
  } catch {
    return true
  }
}

function deferStatusPollSlot(fileId: number, kind: string, delayMs: number): void {
  const storage = getStatusPollStorage()
  if (!storage) {
    return
  }

  try {
    storage.setItem(statusPollStorageKey(fileId, kind), String(Date.now() + delayMs))
  } catch {
    // Ignore storage failures; polling still has the per-tab interval guard.
  }
}

/* ------------------------------------------------------------------ */
/* Store                                                               */
/* ------------------------------------------------------------------ */

export const useAnonymizationStore = defineStore('anonymization', {
  state: (): AnonymizationState => ({
    loading: false,
    error: null,
    current: null,
    overview: [],
    pollingHandles: {},
    isPolling: false,
    reimportQueuedIds: []
  }),

  getters: {
    getCurrentItem: (state) => state.current,
    isAnyFileProcessing: (state) =>
      state.overview.some((f) => f.anonymizationPhase === 'in_progress'),
    processingFiles: (state) =>
      state.overview.filter((f) => f.anonymizationPhase === 'in_progress'),
    isVideoReimportQueued: (state) => (fileId: number) => state.reimportQueuedIds.includes(fileId)
  },

  actions: {
    /** Gets the next anonymization file + its metadata */
    async fetchNext(lastId?: number): Promise<SensitiveMeta | null | undefined> {
      this.loading = true
      this.error = null

      try {
        // Check if we have a specific file selected from overview
        if (lastId) {
          const item = this.overview.find((f) => f.id === lastId)
          if (!item) {
            this.error = `Datei mit ID ${String(lastId)} nicht gefunden.`
            return null
          }
          await this.setCurrentForValidation(item.id, item.mediaType)
          return this.current
        } else {
          if (this.current) {
            return
          } else {
            runtimeLogger.warn('fetch-next-selection-missing')
            const currentItem = this.getCurrentItem
            if (currentItem && currentItem.id) {
              this.current = currentItem
              return await this.fetchNext(currentItem.id)
            } else {
              runtimeLogger.warn('fetch-next-current-item-missing')
              return null
            }
          }
        }
      } catch (err: unknown) {
        runtimeLogger.error('fetch-next-failed', err)
        if (axios.isAxiosError<unknown>(err)) {
          this.error = `Fehler beim Laden der Metadaten (${axiosStatus(err)}): ${err.message}`
        } else {
          this.error = unknownErrorMessage(err, 'Unbekannter Fehler beim Laden.')
        }
        this.$patch({ current: null })
        return null
      } finally {
        this.loading = false
      }
    },

    /* ---------------------------------------------------------------- */
    /* Update-Methoden                                                  */
    /* ---------------------------------------------------------------- */

    async patchPdf(payload: { id: number; [key: string]: unknown }) {
      if (!payload.id) {
        throw new Error('patchPdf: PDF ID fehlt im Payload.')
      }
      runtimeLogger.debug('sensitive-metadata-patch-started', { fileType: 'pdf' })

      // Remove id from payload before sending (it's in URL)
      const { id, ...updateData } = payload

      // Use Modern Media Framework endpoint
      return axiosInstance.patch(r(endpoints.media.pdfSensitiveMetadata(id)), updateData)
    },

    async patchVideo(payload: { id: number; [key: string]: unknown }) {
      if (!payload.id) {
        throw new Error('patchVideo: Video ID fehlt im Payload.')
      }
      runtimeLogger.debug('sensitive-metadata-patch-started', { fileType: 'video' })

      // Remove id from payload before sending (it's in URL)
      const { id, ...updateData } = payload

      // Use Modern Media Framework endpoint
      return axiosInstance.patch(r(endpoints.media.videoSensitiveMetadata(id)), updateData)
    },
    /**
     * Fetch overview of all uploaded files with their statuses
     */
    async fetchOverview() {
      this.loading = true
      this.error = null

      try {
        runtimeLogger.debug('overview-fetch-started')
        const { data } = await axiosInstance.get<FileItem[]>(
          r(endpoints.anonymization.itemsOverview)
        )
        runtimeLogger.debug('overview-fetch-completed', { count: data.length })
        assertOverviewRowsClassified(data)
        let quarantineRows: FileItem[] = []
        try {
          const quarantineResponse = await axiosInstance.get<QuarantineOverviewResponse>(
            r(endpoints.runtime.quarantine),
            silentRequestConfig()
          )
          quarantineRows = buildQuarantineOverviewRows(
            quarantineResponse.data.files,
            new Set(data.map((file) => file.id))
          )
        } catch {
          runtimeLogger.warn('quarantine-overview-unavailable', { operation: 'fetch-overview' })
        }

        const overviewData = [...data, ...quarantineRows]

        // Update overview and available files
        this.overview = overviewData

        this.reimportQueuedIds = this.reimportQueuedIds.filter((id) => {
          const queuedFile = overviewData.find((f) => f.id === id && f.mediaType === 'video')
          return !!queuedFile && queuedFile.anonymizationPhase === 'in_progress'
        })

        // NEW: Polling sofort stoppen für
        // 1) Dateien, die nicht mehr existieren
        const existingKeys = new Set(overviewData.map((f) => `${f.mediaType}:${String(f.id)}`))
        for (const pollingKey of Object.keys(this.pollingHandles)) {
          if (!existingKeys.has(pollingKey)) {
            const timer = this.pollingHandles[pollingKey]
            clearTimeout(timer)
            Reflect.deleteProperty(this.pollingHandles, pollingKey)
          }
        }
        // 2) Dateien mit finalem Status oder die nicht gepollt werden sollen
        for (const fileOverview of overviewData) {
          if (
            isOverviewPollingTerminal(fileOverview) &&
            (fileOverview.mediaType === 'pdf' || fileOverview.mediaType === 'video')
          ) {
            this.stopPolling(fileOverview.id, fileOverview.mediaType)
          }
        }
        this.isPolling = Object.keys(this.pollingHandles).length > 0
        return overviewData
      } catch (err: unknown) {
        runtimeLogger.error('overview-fetch-failed', err)
        if (axios.isAxiosError<unknown>(err)) {
          this.error = `Fehler beim Laden der Übersicht (${axiosStatus(err)}): ${err.message}`
        } else {
          this.error = unknownErrorMessage(err, 'Unbekannter Fehler beim Laden der Übersicht.')
        }
        return []
      } finally {
        this.loading = false
      }
    },

    async dismissUploadJob(jobId: string): Promise<boolean> {
      this.error = null
      try {
        await axiosInstance.post(r(endpoints.anonymization.dismissUploadJob(jobId)))
        await this.fetchOverview()
        return true
      } catch (err: unknown) {
        runtimeLogger.error('upload-job-dismiss-failed', err)
        this.error =
          'Der Import konnte nicht aus der Übersicht entfernt werden. Bitte aktualisieren und erneut versuchen.'
        return false
      }
    },

    async retryUploadJob(jobId: string, prioritize = false): Promise<boolean> {
      try {
        await axiosInstance.post(
          r(endpoints.anonymization.retryUploadJob(jobId)),
          prioritize ? { prioritize: true } : {}
        )
        await this.fetchOverview()
        return true
      } catch (err: unknown) {
        runtimeLogger.error('upload-job-retry-failed', err)
        if (axios.isAxiosError<unknown>(err)) {
          this.error = `Fehler beim erneuten Starten des Imports (${axiosStatus(err)}): ${err.message}`
        } else {
          this.error = unknownErrorMessage(
            err,
            'Unbekannter Fehler beim erneuten Starten des Imports.'
          )
        }
        return false
      }
    },

    /**
     * Start anonymization for a specific file
     */
    async startAnonymization(id: number, mediaType: 'video' | 'pdf') {
      const file = this.overview.find((f) => f.id === id && f.mediaType === mediaType)
      if (!file) {
        this.error = `Datei mit ID ${String(id)} nicht gefunden.`
        return false
      }

      try {
        runtimeLogger.debug('anonymization-start-requested', { fileType: file.mediaType })

        // Trigger anonymization
        await axiosInstance.post(r(endpoints.anonymization.start(id)), { media_type: mediaType })
        runtimeLogger.info('anonymization-start-accepted', { fileType: file.mediaType })

        // Start polling
        this.startPolling(id, mediaType)

        return true
      } catch (err: unknown) {
        runtimeLogger.error('anonymization-start-failed', err, { fileType: file.mediaType })

        if (axios.isAxiosError<unknown>(err)) {
          this.error = `Fehler beim Starten der Anonymisierung (${axiosStatus(err)}): ${err.message}`
        } else {
          this.error = unknownErrorMessage(
            err,
            'Unbekannter Fehler beim Starten der Anonymisierung.'
          )
        }
        return false
      }
    },

    /**
     * Start polling status for a specific file
     */
    startPolling(id: number, mediaType: 'video' | 'pdf') {
      const pollingKey = `${mediaType}:${String(id)}`
      if (this.pollingHandles[pollingKey] !== undefined) {
        runtimeLogger.debug('status-poll-already-running')
        return
      }

      // 1. Find the file to determine its type
      const file = this.overview.find((f) => f.id === id && f.mediaType === mediaType)
      if (!file || file.importOnly || file.quarantined) {
        runtimeLogger.warn('status-poll-file-missing')
        return
      }

      runtimeLogger.debug('status-poll-started', { fileType: file.mediaType })
      this.isPolling = true

      const kindParam = mediaType === 'pdf' ? 'report' : 'video'
      let nextDelayMs = statusPollIntervalMs(id)
      const jitter = () => Math.floor(Math.random() * STATUS_POLL_JITTER_MS)

      const applyStatusUpdate = (data: AnonymizationStatusResponse): boolean => {
        const currentFile = this.overview.find(
          (candidate) => candidate.id === id && candidate.mediaType === mediaType
        )
        if (
          !currentFile ||
          !isAnonymizationStatus(data.anonymizationStatus) ||
          !isAnonymizationPhase(data.anonymizationPhase)
        ) {
          return false
        }
        runtimeLogger.debug('status-poll-update-applied', { fileType: currentFile.mediaType })
        currentFile.anonymizationStatus = data.anonymizationStatus
        currentFile.anonymizationPhase = data.anonymizationPhase
        if (!FINAL_ANONYMIZATION_PHASES.has(data.anonymizationPhase)) return false
        runtimeLogger.info('status-poll-final-state-reached', { fileType: currentFile.mediaType })
        this.stopPolling(id, mediaType)
        return true
      }

      const updateDelayAfterFailure = (error: unknown): void => {
        if (axios.isAxiosError(error) && error.response?.status === 429) {
          nextDelayMs = STATUS_POLL_BACKOFF_MS
          runtimeLogger.debug('status-poll-rate-limited', { httpStatus: 429 })
          return
        }
        nextDelayMs = statusPollIntervalMs(id)
        runtimeLogger.error('status-poll-failed', error, { fileType: file.mediaType })
      }

      const poll = async () => {
        if (this.pollingHandles[pollingKey] === undefined) {
          return
        }

        if (!claimStatusPollSlot(id, kindParam, nextDelayMs)) {
          this.pollingHandles[pollingKey] = setTimeout(() => void poll(), nextDelayMs + jitter())
          return
        }

        try {
          const { data } = await axiosInstance.get<AnonymizationStatusResponse>(
            r(endpoints.anonymization.status(id)),
            { params: { kind: kindParam } }
          )

          if (this.pollingHandles[pollingKey] === undefined) return
          if (applyStatusUpdate(data)) return
          nextDelayMs = statusPollIntervalMs(id)
        } catch (err) {
          updateDelayAfterFailure(err)
        }

        if (this.pollingHandles[pollingKey] === undefined) {
          return
        }
        deferStatusPollSlot(id, kindParam, nextDelayMs)
        this.pollingHandles[pollingKey] = setTimeout(() => void poll(), nextDelayMs + jitter())
      }

      this.pollingHandles[pollingKey] = setTimeout(() => void poll(), nextDelayMs + jitter())
    },
    /**
     * Stop polling for a specific file
     */
    stopPolling(id: number, mediaType: 'video' | 'pdf') {
      const pollingKey = `${mediaType}:${String(id)}`
      const timer = this.pollingHandles[pollingKey]
      if (timer !== undefined) {
        clearTimeout(timer)
        Reflect.deleteProperty(this.pollingHandles, pollingKey)
        runtimeLogger.debug('status-poll-stopped')
      }

      // Update global polling state
      this.isPolling = Object.keys(this.pollingHandles).length > 0
    },

    /**
     * Stop all polling
     */
    stopAllPolling() {
      for (const timer of Object.values(this.pollingHandles)) {
        if (timer !== undefined) clearTimeout(timer)
      }
      this.pollingHandles = {}
      this.isPolling = false
      runtimeLogger.debug('all-status-polls-stopped')
    },

    /**
     * Set current item for validation (called when clicking "Validate")
     */
    async setCurrentForValidation(id: number, mediaType: string) {
      try {
        runtimeLogger.debug('validation-selection-started')

        // Find the item in overview to know if wrong parameters were passed.
        const item = this.overview.find((f) => f.id === id)
        if (!item) {
          throw new Error(`Item with ID ${String(id)} not found in overview`)
        }

        runtimeLogger.debug('validation-selection-found', { fileType: item.mediaType })

        if (mediaType === 'video') {
          runtimeLogger.debug('sensitive-metadata-fetch-started', { fileType: 'video' })
          const { data: sensitiveMeta } = await axiosInstance.get<SensitiveMeta>(
            r(endpoints.media.videoSensitiveMetadata(item.id))
          )
          runtimeLogger.debug('sensitive-metadata-fetch-completed', { fileType: 'video' })

          this.current = sensitiveMeta
          return this.current
        } else if (mediaType === 'pdf') {
          runtimeLogger.debug('validation-selection-confirmed', { fileType: 'pdf' })

          const metaUrl = r(endpoints.media.pdfSensitiveMetadata(item.id))
          runtimeLogger.debug('sensitive-metadata-fetch-started', { fileType: 'pdf' })
          const { data: sensitiveMeta } = await axiosInstance.get<SensitiveMeta>(metaUrl)
          runtimeLogger.debug('sensitive-metadata-fetch-completed', { fileType: 'pdf' })

          if (typeof sensitiveMeta.id !== 'number') {
            runtimeLogger.error(
              'sensitive-metadata-contract-invalid',
              new TypeError('Sensitive metadata response contract invalid'),
              { fileType: 'pdf' }
            )
            throw new Error('Ungültige Metadaten vom Backend empfangen.')
          }
          this.current = sensitiveMeta
          return sensitiveMeta
        }
      } catch (err: unknown) {
        runtimeLogger.error('validation-selection-failed', err)
        if (axios.isAxiosError<unknown>(err)) {
          this.error = `Fehler beim Laden der Validierungsdaten (${axiosStatus(err)}): ${err.message}`
        } else {
          this.error = unknownErrorMessage(
            err,
            'Unbekannter Fehler beim Laden der Validierungsdaten.'
          )
        }
        return null
      }
    },

    /**
     * Refresh overview data
     */
    async refreshOverview() {
      await this.fetchOverview()
    },

    async repairAllVideoStates(
      dryRun = false,
      transcode?: { option: TranscodeOption; idempotencyKey: string; afterVideoId: number }
    ): Promise<VideoStateRepairResponse | null> {
      this.error = null
      try {
        const { data } = await axiosInstance.post<VideoStateRepairResponse>(
          r(endpoints.runtime.videoStateRepair),
          {
            dry_run: dryRun,
            ...(transcode
              ? {
                  transcode: {
                    option: transcode.option,
                    idempotency_key: transcode.idempotencyKey
                  },
                  after_video_id: transcode.afterVideoId,
                  batch_size: 100
                }
              : {})
          }
        )
        await this.fetchOverview()
        return data
      } catch (err: unknown) {
        const detail = axios.isAxiosError<unknown>(err)
          ? axiosErrorField(err, 'error') || err.message
          : unknownErrorMessage(err, 'Unbekannter Fehler.')
        this.error = `Videozustände konnten nicht repariert werden: ${detail}`
        return null
      }
    },

    async resetVideoForBackfill(
      fileId: number,
      dryRun: boolean
    ): Promise<VideoStateRepairResponse> {
      const { data } = await axiosInstance.post<VideoStateRepairResponse>(
        r(endpoints.runtime.videoStateRepairOne(fileId)),
        { dry_run: dryRun, reset_to: 'import' }
      )
      if (!dryRun) await this.fetchOverview()
      return data
    },

    async resumeVideoMetadataImport(fileId: number, missing: string[]): Promise<boolean> {
      if (
        !missing.length ||
        missing.some((reason) => reason !== 'sensitive_metadata' && reason !== 'technical_metadata')
      ) {
        this.error = `Video ${String(fileId)} muss neu importiert werden (${missing.join(', ')}). Annotationen wurden nicht gelöscht.`
        return false
      }
      await axiosInstance.post(r(endpoints.media.videoReimport(fileId)), {
        refresh_predictions: false
      })
      this.error = null
      await this.fetchOverview()
      this.startPolling(fileId, 'video')
      return true
    },

    /** Repair state, or resume metadata import through the existing pipeline. */
    async reimportVideo(fileId: number) {
      const file = this.overview.find((f) => f.id === fileId && f.mediaType === 'video')
      if (!file) {
        this.error = `Video mit ID ${String(fileId)} nicht gefunden.`
        return false
      }

      if (isUploadJobActive(file)) {
        this.startPolling(fileId, 'video')
        return true
      }

      try {
        if (file.anonymizationStatus === 'failed') {
          await axiosInstance.post(r(endpoints.media.videoReimport(fileId)), {
            refresh_predictions: false
          })
          this.error = null
          await this.fetchOverview()
          this.startPolling(fileId, 'video')
          return true
        }
        const { data } = await axiosInstance.post<VideoStateRepairResponse>(
          r(endpoints.runtime.videoStateRepairOne(fileId)),
          { dry_run: false }
        )
        if (data.items.length !== 1) {
          throw new Error('Die Reparaturantwort enthält keinen eindeutigen Videozustand.')
        }
        const item = data.items[0]
        if (item.status === 'blocked') {
          this.error = `Video ${String(fileId)} kann derzeit nicht repariert werden: Eine Medienoperation ist aktiv.`
          return false
        }
        if (item.status === 'reimport_required') {
          return await this.resumeVideoMetadataImport(fileId, item.missing)
        }
        await this.fetchOverview()
        return true
      } catch (err: unknown) {
        runtimeLogger.error('video-state-repair-failed', err)
        if (axios.isAxiosError<unknown>(err)) {
          const errorMessage = axiosErrorField(err, 'error') || err.message
          this.error = `Fehler beim Reparieren (${axiosStatus(err)}): ${errorMessage}`
        } else {
          this.error = unknownErrorMessage(err, 'Unbekannter Fehler beim Reparieren.')
        }
        return false
      }
    },

    /**
     * Re-import a PDF file to regenerate metadata
     * Follows the same pattern as reimportVideo for consistency
     */
    async reimportPdf(fileId: number) {
      const file = this.overview.find((f) => f.id === fileId && f.mediaType === 'pdf')
      if (!file) {
        this.error = `PDF mit ID ${String(fileId)} nicht gefunden.`
        return false
      }

      if (file.mediaType !== 'pdf') {
        this.error = `Datei mit ID ${String(fileId)} ist kein PDF.`
        return false
      }

      try {
        runtimeLogger.debug('media-reimport-started', { fileType: 'pdf' })

        // Trigger re-import via backend using media framework endpoint
        const response = await axiosInstance.post<PdfReimportResponse>(
          r(endpoints.media.pdfReimport(fileId))
        )
        runtimeLogger.info('media-reimport-accepted', { fileType: 'pdf' })

        runtimeLogger.debug('media-reimport-poll-started', { fileType: 'pdf' })
        this.startPolling(fileId, 'pdf')

        // Check if re-import was successful
        if (response.data.sensitiveMetaCreated ?? response.data.sensitive_meta_created) {
          runtimeLogger.info('media-reimport-metadata-ready', { fileType: 'pdf' })
        } else {
          runtimeLogger.warn('media-reimport-metadata-incomplete', { fileType: 'pdf' })
        }

        return true
      } catch (err: unknown) {
        runtimeLogger.error('media-reimport-failed', err, { fileType: 'pdf' })

        if (axios.isAxiosError<unknown>(err)) {
          const errorMessage = axiosErrorField(err, 'error') || err.message
          this.error = `Fehler beim erneuten Importieren (${axiosStatus(err)}): ${errorMessage}`
        } else {
          this.error = unknownErrorMessage(err, 'Unbekannter Fehler beim erneuten Importieren.')
        }
        return false
      }
    }
  }
})
