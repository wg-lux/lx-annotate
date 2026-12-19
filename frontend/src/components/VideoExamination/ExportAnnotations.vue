<template>
  <div class="card export-annotations">
    <div class="card-header pb-0">
      <h5 class="mb-0">Export-Auswahl</h5>
      <p class="text-muted mb-0">Wähle Segmente für einen PTS-sicheren Trainingsdatenexport aus.</p>
    </div>
    <div class="card-body">
      <div
        v-if="!selectedVideoId"
        class="text-muted"
      >
        Bitte zuerst ein Video auswählen.
      </div>

      <label class="form-label">Video auswählen:</label>
      <select
        v-model.number="selectedVideoId"
        class="form-select"
        :disabled="!hasVideos || isExternalSelection || isBulkUpdating || updatingSegments.size > 0"
        @change="onVideoChange"
      >
        <option :value="null">
          {{ videoSelectionPlaceholder }}
        </option>
        <option
          v-for="video in annotatableVideos"
          :key="video.id"
          :value="video.id"
        >
          📹 {{ video_file_name(video.id) }} · {{ video_patient_context(video.id) }}
          {{ getVideoStatusIndicator(video.id) }}
          | Center: {{ video.centerName || 'Unbekannt' }} | Processor:
          {{ video.processorName || 'Unbekannt' }}
        </option>
      </select>
      <small
        v-if="!hasVideos"
        class="text-muted"
      >
        {{ noVideosMessage }}
      </small>

      <p
        v-if="patient_store.error"
        class="text-warning"
        role="status"
      >
        Patientennamen konnten nicht geladen werden. Die Patienten-ID bleibt sichtbar.
      </p>
      <p
        v-if="selectedVideoId"
        class="small"
        data-test="selected-patient-context"
      >
        {{ video_file_name(selectedVideoId) }} · {{ video_patient_context(selectedVideoId) }}
      </p>

      <VideoExportDownloads
        v-if="selectedVideoId"
        :video="selectedVideoId"
        :marked="useExportFlags"
      />

      <template v-if="hasVideos">
        <div class="export-toggle">
          <label
            class="form-check-label"
            for="export-all-video"
          >
            Alle Segmente dieses Videos für den Export markieren
          </label>
          <div class="form-check form-switch">
            <input
              id="export-all-video"
              class="form-check-input"
              type="checkbox"
              :checked="allSegmentsSelected"
              :disabled="isBulkUpdating || updatingSegments.size > 0 || sortedSegments.length === 0"
              @change="onToggleAllSegments"
            />
          </div>
        </div>

        <div class="export-list mt-3">
          <div class="export-list-header">
            <span>Segmente</span>
          </div>

          <div
            v-if="timelineState === 'failed'"
            role="alert"
            class="text-danger"
          >
            Segmente konnten nicht geladen werden.
            <button
              type="button"
              class="btn btn-link"
              @click="loadSelectedVideo"
            >
              Erneut versuchen
            </button>
          </div>
          <div
            v-else-if="timelineState === 'loading'"
            role="status"
          >
            Segmente werden geladen …
          </div>
          <div
            v-else-if="sortedSegments.length === 0"
            class="text-muted mt-2"
          >
            Keine Segmente vorhanden.
          </div>

          <div
            v-for="segment in sortedSegments"
            :key="segment.id"
            class="export-segment"
          >
            <div class="export-segment-info">
              <span class="segment-label">
                {{ getTranslationForLabel(segment.label) }}
              </span>
              <span class="segment-time">
                {{ formatTime(segment.startTime) }} – {{ formatTime(segment.endTime) }}
              </span>
            </div>
            <div class="form-check form-switch">
              <input
                class="form-check-input"
                type="checkbox"
                :checked="segment.exportSegment === true"
                :disabled="isBulkUpdating || isSegmentUpdating(segment.id)"
                @change="(event) => onToggleSegmentExport(segment.id, event)"
              />
            </div>
          </div>
        </div>
      </template>

      <div
        v-if="selectedVideoId"
        class="export-controls mt-4"
      >
        <div
          class="d-flex flex-column flex-md-row align-items-start align-items-md-center justify-content-between gap-3 mb-3"
        >
          <div class="export-dir-field">
            <label
              class="form-label mb-0"
              for="export-output-dir"
            >
              <small class="text-muted">Ausgabe-Verzeichnis</small>
            </label>
            <div class="input-group input-group-sm">
              <input
                id="export-output-dir"
                v-model="exportOutputDir"
                type="text"
                class="form-control"
                :class="{ 'is-invalid': exportFolderError !== null }"
                data-test="export-output-dir"
                :placeholder="defaultExportOutputDir"
                @input="exportOutputDirEdited = true"
              />
              <button
                type="button"
                class="btn btn-outline-secondary"
                data-test="export-output-dir-reset"
                :disabled="exportOutputDir === defaultExportOutputDir"
                @click="resetExportOutputDir"
              >
                Standard
              </button>
            </div>
            <small
              v-if="exportFolderError"
              class="text-danger"
            >
              {{ exportFolderError }}
            </small>
            <small
              v-else
              class="text-muted"
            >
              Ordnername, der beim Speichern am gewählten Ort angelegt wird, z. B. „{{
                defaultExportOutputDir
              }}“.
            </small>
          </div>
          <div class="d-flex align-items-center gap-2 flex-wrap">
            <label class="form-label mb-0">Format</label>
            <select
              v-model="selectedFormat"
              class="form-select form-select-sm"
            >
              <option value="csv">CSV</option>
              <option value="json">JSON</option>
            </select>
            <div class="form-check form-switch mb-0">
              <input
                id="use-export-flags"
                v-model="useExportFlags"
                class="form-check-input"
                type="checkbox"
              />
              <label
                class="form-check-label"
                for="use-export-flags"
              >
                Export-Flags verwenden
              </label>
            </div>
          </div>
        </div>
        <div class="export-extra d-flex flex-wrap gap-3">
          <div class="form-check form-switch">
            <input
              id="export-videos"
              v-model="exportVideos"
              class="form-check-input"
              type="checkbox"
            />
            <label
              class="form-check-label"
              for="export-videos"
            >
              Video-Dateien exportieren
            </label>
          </div>
          <div class="form-check form-switch">
            <input
              id="export-frames"
              v-model="exportFrames"
              class="form-check-input"
              type="checkbox"
            />
            <label
              class="form-check-label"
              for="export-frames"
            >
              Frames exportieren
            </label>
          </div>
          <div class="form-check form-switch">
            <input
              id="use-frame-pk-paths"
              v-model="useFramePkPaths"
              class="form-check-input"
              type="checkbox"
            />
            <label
              class="form-check-label"
              for="use-frame-pk-paths"
            >
              use_frame_pk_paths verwenden
            </label>
          </div>
        </div>
        <div class="export-extra mt-3">
          <div class="form-check form-switch">
            <input
              id="transcode-frames"
              class="form-check-input"
              type="checkbox"
              :checked="true"
              disabled
            />
            <label
              class="form-check-label"
              for="transcode-frames"
            >
              PTS-genau aus verarbeitetem Video extrahieren
            </label>
          </div>
          <div class="transcode-options row gx-2 mt-2">
            <div class="col-6 col-md-3">
              <label
                class="form-label mb-0"
                for="transcode-quality"
                >Quality</label
              >
              <input
                id="transcode-quality"
                v-model.number="transcodeQuality"
                type="number"
                min="1"
                max="51"
                class="form-control form-control-sm"
              />
            </div>
            <div class="col-12 col-md-4">
              <label
                class="form-label mb-0"
                for="transcode-ext"
                >Extension</label
              >
              <input
                id="transcode-ext"
                v-model="transcodeExt"
                type="text"
                class="form-control form-control-sm"
              />
            </div>
          </div>
        </div>
        <button
          type="button"
          class="btn btn-success w-100"
          :disabled="exportBusy || timelineState !== 'ready'"
          @click="startExport"
        >
          {{ exportButtonLabel }}
        </button>
        <button
          v-if="exportJob?.status === 'completed'"
          type="button"
          class="btn btn-primary w-100 mt-2"
          data-test="export-save"
          :disabled="isSaving"
          @click="saveExport"
        >
          {{ saveButtonLabel }}
        </button>
        <small
          v-if="saveProgress"
          class="text-muted d-block mt-1"
          data-test="export-save-progress"
        >
          {{ saveProgressText }}
        </small>
        <button
          type="button"
          class="btn btn-outline-primary w-100 mt-2"
          :disabled="isBackfilling || !selectedVideoId"
          @click="backfillAnnotations"
        >
          {{ backfillButtonLabel }}
        </button>
        <div
          v-if="exportMessage"
          :class="[
            'alert',
            exportMessage.type === 'success' ? 'alert-success' : 'alert-danger',
            'mt-3'
          ]"
          role="alert"
        >
          {{ exportMessage.text }}
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import VideoExportDownloads from '@/components/Export/VideoExportDownloads.vue'
import axiosInstance, { r } from '@/api/axiosInstance'
import {
  ACTIVE_EXPORT_JOB_STATUSES,
  fetchFrameAnnotationExportJob,
  startFrameAnnotationExport,
  type FrameAnnotationExportJob
} from '@/api/frameAnnotationExportJobsApi'
import { usePolling } from '@/composables/usePolling'
import { useVideoStore, type Segment } from '@/stores/videoStore'
import type { ExportMessage } from '@/types/exportMessage'
import { formatTime as formatTimeHelper } from '@/utils/timeHelpers'
import { useToastStore } from '@/stores/toastStore'
import { useAnonymizationStore } from '@/stores/anonymizationStore'
import { usePatientStore } from '@/stores/patientStore'
import { media_file_name } from '@/utils/patientIdentity'
import { getFilePatientContext } from '@/components/Anonymizer/overviewPresentation'
import { createRuntimeLogger } from '@/utils/runtimeLogger'
import { storeToRefs } from 'pinia'
import {
  buildAnnotationExportRequest,
  getExportFolderError,
  parseAnnotationBackfillResponse
} from './annotationExport'
import {
  downloadExportRunArchive,
  ExportSaveError,
  getDirectoryPicker,
  saveExportRunToDirectory,
  type ExportSaveProgress
} from './annotationExportSave'

const log = createRuntimeLogger('export-annotations')

const props = withDefaults(
  defineProps<{
    videoId?: number | null
    segments?: Segment[]
  }>(),
  {
    videoId: null,
    segments: () => []
  }
)

const videoStore = useVideoStore()
const toast = useToastStore()
const anonymizationStore = useAnonymizationStore()
const { overview } = storeToRefs(anonymizationStore)
const patient_store = usePatientStore()
const video_overview = (id: number) =>
  overview.value.find(
    (file) => file.mediaType === 'video' && file.id === id && !file.importOnly && !file.quarantined
  )
const video_file_name = (id: number): string =>
  media_file_name(video_overview(id)?.filename, 'video', id)
const video_patient_context = (id: number): string => {
  const file = video_overview(id)
  if (!file) return 'Patientenzuordnung nicht verfügbar'
  return getFilePatientContext(
    file,
    overview.value,
    patient_store.patients.find((patient) => patient.id === file.pseudoPatientId)
  )
}
const getTranslationForLabel = videoStore.getTranslationForLabel

const updatingSegments = ref<Set<number>>(new Set())
const isBulkUpdating = ref(false)

const selectedVideoId = ref<number | null>(props.videoId)
const timelineState = ref<'ready' | 'loading' | 'failed'>('ready')
let selectionVersion = 0
const isExternalSelection = computed(() => props.videoId !== null)

watch(
  () => props.videoId,
  (nextId) => {
    selectedVideoId.value = nextId
  }
)

const videos = computed(() => videoStore.videoList.videos)
const annotatableVideos = computed(() => videos.value)

const hasVideos = computed(() => annotatableVideos.value.length > 0)
const selectedCenterKey = computed(
  () => videos.value.find((video) => video.id === selectedVideoId.value)?.centerKey?.trim() ?? ''
)

const noVideosMessage = computed(() => {
  if (videos.value.length === 0) {
    return 'Keine Videos verfügbar. Bitte laden Sie zuerst Videos hoch.'
  }
  return 'Keine exportierbaren Videos verfügbar.'
})

const effectiveSegments = computed<Segment[]>(() => {
  if (props.videoId !== null) {
    return props.segments
  }
  if (!selectedVideoId.value || timelineState.value !== 'ready') {
    return []
  }
  return videoStore.allSegments
})

const sortedSegments = computed(() => {
  return [...effectiveSegments.value].sort((a, b) => a.startTime - b.startTime)
})

const allSegmentsSelected = computed(() => {
  if (!selectedVideoId.value) {
    return false
  }
  if (sortedSegments.value.length === 0) {
    return false
  }
  return sortedSegments.value.every((s) => s.exportSegment === true)
})

const formatTime = (value: number | undefined) => {
  if (typeof value !== 'number' || Number.isNaN(value)) {
    return '00:00'
  }
  return formatTimeHelper(value)
}

const isSegmentUpdating = (segmentId: number) => updatingSegments.value.has(segmentId)

const onToggleAllSegments = async (event: Event) => {
  const target = event.target as HTMLInputElement
  const nextValue = target.checked
  const updateSucceeded = await selectAllSegments(nextValue)
  if (!updateSucceeded) {
    target.checked = !nextValue
  }
}

const onToggleSegmentExport = async (segmentId: number, event: Event) => {
  const target = event.target as HTMLInputElement
  const nextValue = target.checked
  updatingSegments.value.add(segmentId)
  try {
    const updateSucceeded = await videoStore.setSegmentExportFlag(segmentId, nextValue)
    if (!updateSucceeded) {
      target.checked = !nextValue
      toast.error({ text: 'Segment-Export-Flag konnte nicht gespeichert werden.' })
    }
  } finally {
    updatingSegments.value.delete(segmentId)
  }
}

const selectAllSegments = async (flag: boolean): Promise<boolean> => {
  const selection = selectionVersion
  if (sortedSegments.value.length === 0) {
    return false
  }
  isBulkUpdating.value = true
  let okAll = true
  try {
    for (const segment of sortedSegments.value) {
      if (selection !== selectionVersion) return false
      if (segment.exportSegment === flag) {
        continue
      }
      updatingSegments.value.add(segment.id)
      const updateSucceeded = await videoStore.setSegmentExportFlag(segment.id, flag)
      if (!updateSucceeded) {
        toast.error({ text: `Segment ${String(segment.id)} konnte nicht aktualisiert werden.` })
        okAll = false
        break
      }
      updatingSegments.value.delete(segment.id)
    }
  } finally {
    updatingSegments.value.clear()
    isBulkUpdating.value = false
  }
  return okAll
}

const getVideoStatusIndicator = (videoId: number): string => {
  const item = overview.value.find((o) => o.id === videoId && o.mediaType === 'video')
  if (!item) {
    return ''
  }

  const statusIndicators: Record<string, string> = {
    not_started: '⏳ Wartend',
    processing_anonymization: '🔄 In Verarbeitung',
    extracting_frames: '🎬 Frames',
    done_processing_anonymization: '✅ Anonymisiert - Validierung steht aus',
    validated: '🛡️ Validiert & Anonymisiert',
    failed: '❌ Fehler'
  }

  return statusIndicators[item.anonymizationStatus] || item.anonymizationStatus
}

const loadSelectedVideo = async () => {
  if (isExternalSelection.value) {
    return
  }
  if (!selectedVideoId.value) {
    videoStore.clearVideo()
    return
  }
  const selection = selectionVersion
  timelineState.value = 'loading'
  try {
    const loaded = await videoStore.fetchAllSegments(selectedVideoId.value)
    if (selection === selectionVersion) timelineState.value = loaded ? 'ready' : 'failed'
  } catch (error) {
    log.error('segments.load-failed', error)
    if (selection === selectionVersion) timelineState.value = 'failed'
  }
}

const onVideoChange = async () => {
  await loadSelectedVideo()
}

const autoSelectInitialVideo = async () => {
  if (isExternalSelection.value) {
    return
  }
  if (selectedVideoId.value) {
    return
  }
  const firstVideo = annotatableVideos.value.at(0)
  if (firstVideo) {
    selectedVideoId.value = firstVideo.id
    await loadSelectedVideo()
  }
}

onMounted(async () => {
  if (videoStore.videoList.videos.length === 0) {
    try {
      await videoStore.fetchAllVideos()
    } catch (error) {
      log.error('videos.load-failed', error)
      toast.error({ text: 'Videos konnten nicht geladen werden.' })
    }
  }

  if (overview.value.length === 0) {
    try {
      await anonymizationStore.fetchOverview()
    } catch (error) {
      log.error('anonymization-overview.load-failed', error)
    }
  }

  await patient_store.fetchPatients()
  await autoSelectInitialVideo()
})
const selectedFormat = ref<'csv' | 'json'>('csv')
const useExportFlags = ref(true)
const exportVideos = ref(false)
const exportFrames = ref(true)
const transcodeQuality = ref(23)
const transcodeExt = ref('jpg')
const useFramePkPaths = ref(false)
const isExporting = ref(false)
const exportMessage = ref<ExportMessage | null>(null)
const isBackfilling = ref(false)
const jobsByVideo = ref(new Map<number, FrameAnnotationExportJob>())
const exportJob = computed(() => {
  const id = selectedVideoId.value
  return id === null ? null : jobsByVideo.value.get(id) ?? null
})
const isSaving = ref(false)
const saveProgress = ref<ExportSaveProgress | null>(null)
const directoryPicker = getDirectoryPicker()

const EXPORT_JOB_POLL_INTERVAL_MS = 2000

// Invalidate outstanding requests even when returning to the same video.
watch(
  selectedVideoId,
  () => {
    selectionVersion++
    timelineState.value = 'ready'
    exportMessage.value = null
    saveProgress.value = null
  },
  { flush: 'sync' }
)

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object'

// Names the server run and the folder created at the destination the user picks.
const defaultExportOutputDir = computed(() =>
  selectedVideoId.value ? `video_${String(selectedVideoId.value)}_annotated` : ''
)
const exportOutputDir = ref(defaultExportOutputDir.value)
const exportOutputDirEdited = ref(false)
const exportFolderError = computed(() =>
  selectedVideoId.value ? getExportFolderError(exportOutputDir.value) : null
)

// Follow the per-video default until the user chooses a folder explicitly.
watch(defaultExportOutputDir, (nextDefault) => {
  if (!exportOutputDirEdited.value) {
    exportOutputDir.value = nextDefault
  }
})

const resetExportOutputDir = () => {
  exportOutputDir.value = defaultExportOutputDir.value
  exportOutputDirEdited.value = false
}

const exportSegmentIds = computed(() =>
  sortedSegments.value
    .filter((segment) => segment.exportSegment === true)
    .map((segment) => segment.id)
)

const getExportGuardError = (): string | null => {
  if (!selectedVideoId.value) {
    return 'Bitte zuerst ein Video auswählen.'
  }
  if (!selectedCenterKey.value) {
    return 'Das Zentrum des Videos ist nicht verfügbar. Bitte die Videoliste neu laden.'
  }
  if (exportFolderError.value) {
    return exportFolderError.value
  }
  if (!useExportFlags.value && exportSegmentIds.value.length === 0) {
    return 'Bitte mindestens ein Segment markieren oder "Export-Flags verwenden" aktivieren.'
  }
  return null
}

const isExportJobActive = computed(
  () => exportJob.value !== null && ACTIVE_EXPORT_JOB_STATUSES.includes(exportJob.value.status)
)
const exportBusy = computed(
  () =>
    isExporting.value ||
    isExportJobActive.value ||
    isSaving.value ||
    isBulkUpdating.value ||
    updatingSegments.value.size > 0
)

const exportButtonLabel = computed(() =>
  isExporting.value || isExportJobActive.value ? 'Export läuft …' : 'Export starten'
)

const saveButtonLabel = computed(() => {
  if (isSaving.value) {
    return 'Wird gespeichert …'
  }
  return directoryPicker ? 'In Ordner speichern …' : 'Als ZIP herunterladen'
})

const formatBytes = (bytes: number): string => {
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

const saveProgressText = computed(() => {
  const progress = saveProgress.value
  if (!progress) {
    return ''
  }
  return `${String(progress.filesWritten)} / ${String(progress.fileCount)} Dateien, ${formatBytes(
    progress.bytesWritten
  )} / ${formatBytes(progress.totalBytes)}`
})

const backfillButtonLabel = computed(() =>
  isBackfilling.value ? 'Annotationen werden erzeugt …' : 'Fehlende Annotationen erzeugen'
)

const getRequestErrorMessage = (error: unknown, fallback: string): string => {
  if (!error || typeof error !== 'object') {
    return fallback
  }
  const errorRecord = isRecord(error) ? error : {}
  const response = isRecord(errorRecord.response) ? errorRecord.response : {}
  const data = isRecord(response.data) ? response.data : {}
  if (Array.isArray(data.errors)) {
    return data.errors
      .map((item: unknown) => {
        if (typeof item === 'string') {
          return item
        }
        const entry = isRecord(item) ? item : {}
        const location = Array.isArray(entry.loc) ? entry.loc.join('.') : ''
        const text = typeof entry.msg === 'string' ? entry.msg : ''
        return [location, text].filter(Boolean).join(': ')
      })
      .join('; ')
  }
  const message = data.detail ?? data.error ?? errorRecord.message
  return typeof message === 'string' ? message : fallback
}

// File downloads use responseType 'blob', so their error bodies arrive as Blob.
const getSaveErrorMessage = async (error: unknown): Promise<string> => {
  const fallback = 'Speichern fehlgeschlagen'
  if (error instanceof ExportSaveError || error instanceof TypeError) {
    return error.message
  }
  if (error instanceof DOMException) {
    return `${fallback}: ${error.message}`
  }
  const response = isRecord(error) && isRecord(error.response) ? error.response : {}
  if (response.data instanceof Blob) {
    try {
      const body: unknown = JSON.parse(await response.data.text())
      return getRequestErrorMessage({ response: { data: body } }, fallback)
    } catch {
      return fallback
    }
  }
  return getRequestErrorMessage(error, fallback)
}

const backfillAnnotations = async () => {
  const selection = selectionVersion
  exportMessage.value = null
  if (!selectedVideoId.value) {
    exportMessage.value = { type: 'error', text: 'Bitte zuerst ein Video auswählen.' }
    return
  }

  isBackfilling.value = true
  try {
    const resp = await axiosInstance.post<unknown>(
      r(`media/videos/${String(selectedVideoId.value)}/ensure-segment-annotations/`),
      { only_validated: true }
    )

    if (selection !== selectionVersion) return
    const { annotationsCreated } = parseAnnotationBackfillResponse(resp.data)
    exportMessage.value = {
      type: 'success',
      text: `Backfill abgeschlossen. Neu erzeugte Annotationen: ${String(annotationsCreated)}.`
    }
  } catch (error: unknown) {
    log.error('annotation-backfill.failed', error)
    if (selection !== selectionVersion) return
    exportMessage.value = {
      type: 'error',
      text: getRequestErrorMessage(error, 'Backfill fehlgeschlagen')
    }
  } finally {
    isBackfilling.value = false
  }
}

const startExport = async () => {
  const selection = selectionVersion
  exportMessage.value = null
  const guardError = getExportGuardError()
  if (guardError) {
    exportMessage.value = { type: 'error', text: guardError }
    return
  }

  const videoId = selectedVideoId.value
  if (videoId === null) {
    return
  }
  const payload = buildAnnotationExportRequest({
    outputDir: exportOutputDir.value,
    outputFormat: selectedFormat.value,
    videoId,
    centerKey: selectedCenterKey.value,
    segmentIds: exportSegmentIds.value,
    useExportFlags: useExportFlags.value,
    exportVideos: exportVideos.value,
    exportFrames: exportFrames.value,
    useFramePkPaths: useFramePkPaths.value,
    transcodeFrames: true,
    transcodeQuality: transcodeQuality.value,
    transcodeExt: transcodeExt.value
  })

  isExporting.value = true
  jobsByVideo.value.delete(videoId)
  saveProgress.value = null
  try {
    const job = await startFrameAnnotationExport(payload)
    jobsByVideo.value.set(videoId, job)
    if (selectedVideoId.value !== videoId) return
    exportMessage.value = {
      type: 'success',
      text: `Export ${job.outputDir} wurde gestartet. Der Status aktualisiert sich automatisch.`
    }
  } catch (error: unknown) {
    log.error('annotation-export.failed', error)
    if (selection !== selectionVersion) return
    exportMessage.value = {
      type: 'error',
      text: getRequestErrorMessage(error, 'Export fehlgeschlagen')
    }
  } finally {
    isExporting.value = false
  }
}

const completedJobText = (job: FrameAnnotationExportJob): string => {
  const rows = String(job.result?.rowCount ?? 0)
  const frames = String(job.result?.exportedFrameCount ?? 0)
  return `Export abgeschlossen: ${rows} Annotationen, ${frames} Frames. Jetzt am gewünschten Ort speichern.`
}

const jobErrorText = (job: FrameAnnotationExportJob, fallback: string): string =>
  job.error || fallback

const describeFinishedJob = (job: FrameAnnotationExportJob): ExportMessage | null => {
  switch (job.status) {
    case 'queued':
    case 'running':
      return null
    case 'completed':
      return { type: 'success', text: completedJobText(job) }
    case 'failed':
      return {
        type: 'error',
        text: `Export fehlgeschlagen: ${jobErrorText(job, 'unbekannter Fehler')}`
      }
    case 'lost':
      return {
        type: 'error',
        text: `Export abgebrochen (Status „lost“): ${jobErrorText(job, 'der Export-Worker antwortet nicht mehr')}`
      }
  }
}

usePolling({
  intervalMs: EXPORT_JOB_POLL_INTERVAL_MS,
  task: async () => {
    const videoId = selectedVideoId.value
    const job = exportJob.value
    if (videoId === null || !job || !ACTIVE_EXPORT_JOB_STATUSES.includes(job.status)) {
      return
    }
    const next = await fetchFrameAnnotationExportJob(job.id).catch((error: unknown) => {
      if (exportJob.value === job) throw error
      return null
    })
    if (!next || exportJob.value !== job || job.id !== next.id) {
      return
    }
    jobsByVideo.value.set(videoId, next)
    const finished = describeFinishedJob(next)
    if (finished) {
      exportMessage.value = finished
    }
  },
  onError: (error) => {
    log.error('annotation-export.status-failed', error)
    exportMessage.value = {
      type: 'error',
      text: getRequestErrorMessage(error, 'Exportstatus konnte nicht geladen werden')
    }
  }
})

const saveExport = async () => {
  const job = exportJob.value
  if (!job || job.status !== 'completed') {
    return
  }
  isSaving.value = true
  saveProgress.value = null
  try {
    if (directoryPicker) {
      const result = await saveExportRunToDirectory({
        jobId: job.id,
        picker: directoryPicker,
        onProgress: (progress) => {
          if (exportJob.value === job) saveProgress.value = progress
        }
      })
      if (result && exportJob.value === job) {
        exportMessage.value = {
          type: 'success',
          text: `Ordner „${result.outputDir}“ gespeichert: ${String(result.fileCount)} Dateien, ${formatBytes(result.totalBytes)}.`
        }
      }
    } else {
      const outputDir = await downloadExportRunArchive(job.id)
      if (exportJob.value !== job) return
      exportMessage.value = {
        type: 'success',
        text: `Download von ${outputDir}.zip wurde gestartet. Den Speicherort wählt der Browser-Download-Dialog.`
      }
    }
  } catch (error: unknown) {
    log.error('annotation-export.save-failed', error)
    const text = await getSaveErrorMessage(error)
    if (exportJob.value === job) exportMessage.value = { type: 'error', text }
  } finally {
    isSaving.value = false
  }
}
const videoSelectionPlaceholder = computed(() =>
  hasVideos.value ? 'Bitte Video auswählen...' : 'Keine Videos verfügbar'
)
</script>

<style scoped>
.export-annotations {
  border: 1px solid #e9ecef;
}

.export-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px;
  border-radius: 8px;
  background: #f8f9fa;
}

.export-list-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-weight: 600;
}

.export-list-header button {
  white-space: nowrap;
}

.export-segment {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  margin-top: 8px;
  border-radius: 8px;
  border: 1px solid #f1f3f5;
  background: #fff;
}

.export-segment-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.segment-label {
  font-weight: 600;
}

.segment-time {
  font-size: 12px;
  color: #6c757d;
}

.export-controls {
  border-top: 1px solid #e9ecef;
  padding-top: 16px;
}

.export-dir-field {
  min-width: 0;
  flex: 1 1 320px;
  max-width: 480px;
}

.export-extra {
  border-top: 1px solid #e9ecef;
  padding-top: 12px;
}

.transcode-options .form-control-sm {
  max-width: 100%;
}
</style>
