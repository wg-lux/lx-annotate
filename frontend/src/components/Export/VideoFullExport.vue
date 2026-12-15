<template>
  <section
    class="border rounded p-3 mt-3"
    aria-labelledby="full-export-title"
  >
    <h6 id="full-export-title">Vollständiger Export aller Videos</h6>
    <p class="text-muted">
      Exportiert alle validierten Videos des gewählten Zentrums mit sämtlichen Segmenten
      (Segment-Manifest und Annotationstabelle) als Hintergrundauftrag. Anschließend wird der
      Exportordner am gewählten Speicherort abgelegt. Videos ohne validierte Annotationen sind nicht
      enthalten.
    </p>

    <div class="row g-2">
      <div class="col-md-5">
        <label
          class="form-label mb-0"
          for="full-export-scope"
          ><small class="text-muted">Zentrum</small></label
        >
        <select
          id="full-export-scope"
          v-model="scopeSelection"
          class="form-select form-select-sm"
          data-test="full-export-scope"
          :disabled="locked"
        >
          <option
            value=""
            disabled
          >
            Bitte wählen
          </option>
          <option
            v-for="center in centerOptions"
            :key="center.centerKey"
            :value="center.centerKey"
          >
            {{ center.name }}
          </option>
          <option
            v-if="allCentersAllowed"
            :value="ALL_CENTERS"
            data-test="full-export-all-centers"
          >
            Alle Zentren
          </option>
        </select>
      </div>
      <div class="col-md-7">
        <label
          class="form-label mb-0"
          for="full-export-output-dir"
          ><small class="text-muted">Ausgabe-Verzeichnis</small></label
        >
        <input
          id="full-export-output-dir"
          v-model="outputDir"
          type="text"
          class="form-control form-control-sm"
          :class="{ 'is-invalid': folderError !== null }"
          data-test="full-export-output-dir"
          :disabled="locked"
        />
        <small
          v-if="folderError"
          class="text-danger"
          >{{ folderError }}</small
        >
        <small
          v-else
          class="text-muted"
          >Ordnername, der beim Speichern am gewählten Ort angelegt wird.</small
        >
      </div>
    </div>

    <div class="form-check form-switch mt-2">
      <input
        id="full-export-frames"
        v-model="exportFrames"
        class="form-check-input"
        type="checkbox"
        data-test="full-export-frames"
        :disabled="locked"
      />
      <label
        class="form-check-label"
        for="full-export-frames"
        >Zusätzlich annotierte Frames PTS-genau extrahieren</label
      >
    </div>

    <div class="d-flex flex-wrap gap-2 mt-3">
      <button
        type="button"
        class="btn btn-success"
        data-test="full-export-start"
        :disabled="locked || startError !== null"
        @click="startExport"
      >
        {{ isStarting || isJobActive ? 'Vollexport läuft …' : 'Vollexport starten' }}
      </button>
      <button
        v-if="job?.status === 'completed'"
        type="button"
        class="btn btn-primary"
        data-test="full-export-save"
        :disabled="isSaving"
        @click="saveExport"
      >
        {{ saveButtonLabel }}
      </button>
    </div>
    <small
      v-if="saveProgress"
      class="text-muted d-block mt-1"
      data-test="full-export-save-progress"
    >
      {{ String(saveProgress.filesWritten) }} / {{ String(saveProgress.fileCount) }} Dateien
    </small>

    <p
      v-if="message"
      class="alert mt-2 mb-0"
      :class="message.type === 'success' ? 'alert-success' : 'alert-danger'"
      role="alert"
      data-test="full-export-message"
    >
      {{ message.text }}
    </p>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  ACTIVE_EXPORT_JOB_STATUSES,
  defaultFrameAnnotationExportConfig,
  fetchFrameAnnotationExportJob,
  fetchFrameAnnotationExportJobs,
  startFrameAnnotationExport,
  type FrameAnnotationExportCenterOption,
  type FrameAnnotationExportConfig,
  type FrameAnnotationExportJob
} from '@/api/frameAnnotationExportJobsApi'
import { usePolling } from '@/composables/usePolling'
import { getExportFolderError } from '@/components/VideoExamination/annotationExport'
import {
  downloadExportRunArchive,
  ExportSaveError,
  getDirectoryPicker,
  saveExportRunToDirectory,
  type ExportSaveProgress
} from '@/components/VideoExamination/annotationExportSave'
import type { ExportMessage } from '@/types/exportMessage'
import { createRuntimeLogger } from '@/utils/runtimeLogger'

const ALL_CENTERS = '__all_centers__'
const POLL_INTERVAL_MS = 3000
const FALLBACK_ERROR = 'Der Vollexport konnte nicht verarbeitet werden.'

const log = createRuntimeLogger('video-full-export')
const directoryPicker = getDirectoryPicker()

const centerOptions = ref<FrameAnnotationExportCenterOption[]>([])
const allCentersAllowed = ref(false)
const scopeSelection = ref('')
const outputDir = ref(defaultRunName(new Date()))
const exportFrames = ref(false)
const job = ref<FrameAnnotationExportJob | null>(null)
const isStarting = ref(false)
const isSaving = ref(false)
const saveProgress = ref<ExportSaveProgress | null>(null)
const message = ref<ExportMessage | null>(null)

const folderError = computed(() => getExportFolderError(outputDir.value))
const isJobActive = computed(
  () => job.value !== null && ACTIVE_EXPORT_JOB_STATUSES.includes(job.value.status)
)
const locked = computed(() => isStarting.value || isJobActive.value || isSaving.value)
const startError = computed(() =>
  scopeSelection.value === '' ? 'Bitte ein Zentrum wählen.' : folderError.value
)
const saveButtonLabel = computed(() => {
  if (isSaving.value) return 'Wird gespeichert …'
  return directoryPicker ? 'In Ordner speichern …' : 'Als ZIP herunterladen'
})

function defaultRunName(now: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  const date = `${String(now.getFullYear())}${pad(now.getMonth() + 1)}${pad(now.getDate())}`
  const time = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  return `vollexport_${date}-${time}`
}

/** Every video in scope with all of its segments; only validated media leave the system. */
function fullExportConfig(): FrameAnnotationExportConfig {
  const allCenters = scopeSelection.value === ALL_CENTERS
  return {
    ...defaultFrameAnnotationExportConfig(),
    output_dir: outputDir.value.trim(),
    output_path: 'annotations.csv',
    output_format: 'csv',
    export_profile: 'pts_dataset_v1',
    center_key: allCenters ? null : scopeSelection.value,
    all_centers: allCenters,
    video_id: null,
    segment_ids: null,
    use_export_flags: false,
    only_validated: true,
    export_videos: true,
    export_frames: exportFrames.value,
    transcode_frames: exportFrames.value
  }
}

function validationErrorText(item: unknown): string {
  if (typeof item === 'string') return item
  const entry = item as { loc?: unknown; msg?: unknown }
  const location = Array.isArray(entry.loc) ? entry.loc.join('.') : ''
  const text = typeof entry.msg === 'string' ? entry.msg : ''
  return [location, text].filter(Boolean).join(': ')
}

function responseErrorText(data: unknown): string {
  if (!data || typeof data !== 'object') return FALLBACK_ERROR
  const body = data as { errors?: unknown; error?: unknown; detail?: unknown }
  if (Array.isArray(body.errors)) return body.errors.map(validationErrorText).join('; ')
  const text = [body.error, body.detail].find((value) => typeof value === 'string')
  return typeof text === 'string' ? text : FALLBACK_ERROR
}

// File downloads use responseType 'blob', so their error bodies arrive as Blob.
async function responseBodyErrorText(data: unknown): Promise<string> {
  if (!(data instanceof Blob)) return responseErrorText(data)
  try {
    return responseErrorText(JSON.parse(await data.text()))
  } catch {
    return FALLBACK_ERROR
  }
}

function localErrorText(error: unknown): string | null {
  if (error instanceof ExportSaveError || error instanceof TypeError) return error.message
  if (error instanceof DOMException) return `Speichern fehlgeschlagen: ${error.message}`
  if (!error || typeof error !== 'object') return FALLBACK_ERROR
  if ('response' in error) return null
  return error instanceof Error && error.message ? error.message : FALLBACK_ERROR
}

async function readableError(error: unknown): Promise<string> {
  const local = localErrorText(error)
  if (local !== null) return local
  return responseBodyErrorText((error as { response?: { data?: unknown } }).response?.data)
}

function completedJobText(next: FrameAnnotationExportJob): string {
  const videos = String(next.result?.exportedVideoCount ?? 0)
  const rows = String(next.result?.rowCount ?? 0)
  const frames = String(next.result?.exportedFrameCount ?? 0)
  return `Vollexport abgeschlossen: ${videos} Videos, ${rows} Annotationen, ${frames} Frames. Jetzt am gewünschten Ort speichern.`
}

function describeFinishedJob(next: FrameAnnotationExportJob): ExportMessage | null {
  switch (next.status) {
    case 'queued':
    case 'running':
      return null
    case 'completed':
      return { type: 'success', text: completedJobText(next) }
    case 'failed':
      return { type: 'error', text: `Vollexport fehlgeschlagen: ${next.error || 'unbekannter Fehler'}` }
    case 'lost':
      return {
        type: 'error',
        text: `Vollexport abgebrochen (Status „lost“): ${next.error || 'der Export-Worker antwortet nicht mehr'}`
      }
  }
}

async function loadScopeOptions(): Promise<void> {
  const list = await fetchFrameAnnotationExportJobs()
  centerOptions.value = list.centerOptions
  allCentersAllowed.value = list.allCentersAllowed
  if (scopeSelection.value !== '') return
  if (list.allCentersAllowed) {
    scopeSelection.value = ALL_CENTERS
  } else if (list.centerOptions.length === 1) {
    scopeSelection.value = list.centerOptions[0].centerKey
  }
}

usePolling({
  intervalMs: POLL_INTERVAL_MS,
  initialTask: loadScopeOptions,
  task: async () => {
    const current = job.value
    if (!current || !ACTIVE_EXPORT_JOB_STATUSES.includes(current.status)) return
    const next = await fetchFrameAnnotationExportJob(current.id)
    if (job.value?.id !== next.id) return
    job.value = next
    const finished = describeFinishedJob(next)
    if (finished) message.value = finished
  },
  onError: (error) => {
    log.error('full-export.poll-failed', error)
    void readableError(error).then((text) => {
      message.value = { type: 'error', text }
    })
  }
})

async function startExport(): Promise<void> {
  if (startError.value) {
    message.value = { type: 'error', text: startError.value }
    return
  }
  isStarting.value = true
  message.value = null
  job.value = null
  saveProgress.value = null
  try {
    job.value = await startFrameAnnotationExport(fullExportConfig())
    message.value = {
      type: 'success',
      text: `Vollexport ${job.value.outputDir} wurde gestartet. Der Status aktualisiert sich automatisch.`
    }
  } catch (error: unknown) {
    log.error('full-export.start-failed', error)
    message.value = { type: 'error', text: await readableError(error) }
  } finally {
    isStarting.value = false
  }
}

async function saveExport(): Promise<void> {
  const current = job.value
  if (!current || current.status !== 'completed') return
  isSaving.value = true
  saveProgress.value = null
  try {
    if (directoryPicker) {
      const result = await saveExportRunToDirectory({
        jobId: current.id,
        picker: directoryPicker,
        onProgress: (progress) => {
          saveProgress.value = progress
        }
      })
      if (result) {
        message.value = {
          type: 'success',
          text: `Ordner „${result.outputDir}“ gespeichert: ${String(result.fileCount)} Dateien.`
        }
      }
    } else {
      const name = await downloadExportRunArchive(current.id)
      message.value = {
        type: 'success',
        text: `Download von ${name}.zip wurde gestartet. Den Speicherort wählt der Browser-Download-Dialog.`
      }
    }
  } catch (error: unknown) {
    log.error('full-export.save-failed', error)
    message.value = { type: 'error', text: await readableError(error) }
  } finally {
    isSaving.value = false
  }
}
</script>
