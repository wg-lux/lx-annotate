<template>
  <section
    class="card"
    aria-labelledby="dataset-export-title"
  >
    <div class="card-header pb-0">
      <h5
        id="dataset-export-title"
        class="mb-0"
      >
        Trainingsdatensatz exportieren
      </h5>
      <p class="text-muted mb-0">
        Exportiert Frame-Annotationen mehrerer Videos als Hintergrundauftrag. Die Konfiguration
        entspricht der YAML-Datei des Exportskripts und kann importiert oder heruntergeladen werden.
      </p>
    </div>

    <div class="card-body">
      <form
        data-test="dataset-export-form"
        @submit.prevent="startExport"
      >
        <div class="row g-3">
          <div class="col-md-4">
            <label
              class="form-label"
              for="dataset-export-run"
              >Laufname</label
            >
            <input
              id="dataset-export-run"
              v-model.trim="config.output_dir"
              class="form-control"
              data-test="dataset-export-run"
              placeholder="gastronet_run_001"
              required
            />
            <small class="text-muted"
              >Ein Ordnername ohne „/“ im geschützten Exportverzeichnis.</small
            >
          </div>
          <div class="col-md-4">
            <label
              class="form-label"
              for="dataset-export-scope"
              >Zentrum</label
            >
            <select
              id="dataset-export-scope"
              v-model="scopeSelection"
              class="form-select"
              data-test="dataset-export-scope"
              required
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
                data-test="dataset-export-all-centers"
              >
                Alle Zentren
              </option>
            </select>
          </div>
          <div class="col-md-4">
            <label
              class="form-label"
              for="dataset-export-source"
              >Informationsquelle</label
            >
            <input
              id="dataset-export-source"
              v-model.trim="informationSource"
              class="form-control"
              placeholder="manual_annotation"
            />
          </div>
          <div class="col-md-3">
            <label
              class="form-label"
              for="dataset-export-profile"
              >Profil</label
            >
            <select
              id="dataset-export-profile"
              v-model="config.export_profile"
              class="form-select"
            >
              <option value="pts_dataset_v1">PTS-Datensatz (empfohlen)</option>
              <option value="legacy_table_v1">Legacy-Tabelle</option>
            </select>
          </div>
          <div class="col-md-3">
            <label
              class="form-label"
              for="dataset-export-format"
              >Format</label
            >
            <select
              id="dataset-export-format"
              v-model="config.output_format"
              class="form-select"
            >
              <option value="csv">CSV</option>
              <option value="json">JSON</option>
            </select>
          </div>
          <div class="col-md-3">
            <label
              class="form-label"
              for="dataset-export-table"
              >Tabellendatei</label
            >
            <input
              id="dataset-export-table"
              v-model.trim="config.output_path"
              class="form-control"
              required
            />
          </div>
          <div class="col-md-3">
            <label
              class="form-label"
              for="dataset-export-limit"
              >Maximale Zeilen</label
            >
            <input
              id="dataset-export-limit"
              v-model.number="limit"
              class="form-control"
              type="number"
              min="0"
              placeholder="unbegrenzt"
            />
          </div>
        </div>

        <div class="d-flex flex-wrap gap-4 mt-3">
          <div
            v-for="toggle in TOGGLES"
            :key="toggle.key"
            class="form-check form-switch mb-0"
          >
            <input
              :id="`dataset-export-${toggle.key}`"
              v-model="config[toggle.key]"
              class="form-check-input"
              type="checkbox"
            />
            <label
              class="form-check-label"
              :for="`dataset-export-${toggle.key}`"
              >{{ toggle.label }}</label
            >
          </div>
        </div>

        <div
          v-if="message"
          class="alert mt-3 mb-0"
          :class="message.type === 'success' ? 'alert-success' : 'alert-danger'"
          role="alert"
          data-test="dataset-export-message"
        >
          {{ message.text }}
        </div>

        <div class="d-flex flex-wrap justify-content-end gap-2 mt-3">
          <label class="btn btn-outline-secondary mb-0">
            YAML importieren
            <input
              class="d-none"
              type="file"
              accept=".yml,.yaml,text/yaml"
              data-test="dataset-export-yaml-import"
              @change="importYaml"
            />
          </label>
          <button
            type="button"
            class="btn btn-outline-secondary mb-0"
            data-test="dataset-export-yaml-download"
            @click="downloadYaml"
          >
            YAML herunterladen
          </button>
          <button
            type="button"
            class="btn btn-outline-primary mb-0"
            :disabled="busy"
            data-test="dataset-export-validate"
            @click="validateExport"
          >
            Prüfen
          </button>
          <button
            type="submit"
            class="btn btn-success mb-0"
            :disabled="busy"
            data-test="dataset-export-start"
          >
            {{ busy ? 'Wird gesendet…' : 'Export starten' }}
          </button>
        </div>
      </form>

      <h6 class="mt-4">Letzte Exportaufträge</h6>
      <p
        v-if="jobs.length === 0"
        class="text-muted mb-0"
      >
        Noch keine Exportaufträge.
      </p>
      <div
        v-else
        class="table-responsive"
      >
        <table
          class="table table-sm align-middle mb-0"
          data-test="dataset-export-jobs"
        >
          <thead>
            <tr>
              <th>Lauf</th>
              <th>Zentrum</th>
              <th>Status</th>
              <th>Ergebnis</th>
              <th>Erstellt</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="job in jobs"
              :key="job.id"
              :data-test="`dataset-export-job-${job.id}`"
            >
              <td>{{ job.outputDir }}</td>
              <td>{{ job.allCenters ? 'Alle Zentren' : job.centerKey }}</td>
              <td>
                <span
                  class="badge"
                  :class="STATUS_BADGES[job.status]"
                  >{{ STATUS_LABELS[job.status] }}</span
                >
              </td>
              <td class="small">
                <template v-if="job.result">
                  {{ job.result.rowCount }} Zeilen, {{ job.result.exportedFrameCount }} Frames →
                  {{ job.result.outputPath }}
                </template>
                <span
                  v-else-if="job.error"
                  class="text-danger"
                  >{{ job.error }}</span
                >
              </td>
              <td class="small">{{ formatDate(job.createdAt) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { usePolling } from '@/composables/usePolling'
import {
  ACTIVE_EXPORT_JOB_STATUSES,
  defaultFrameAnnotationExportConfig,
  fetchFrameAnnotationExportJobs,
  frameAnnotationExportYaml,
  parseFrameAnnotationExportYaml,
  startFrameAnnotationExport,
  validateFrameAnnotationExport,
  type FrameAnnotationExportCenterOption,
  type FrameAnnotationExportConfig,
  type FrameAnnotationExportJob,
  type FrameAnnotationExportJobStatus
} from '@/api/frameAnnotationExportJobsApi'
import type { ExportMessage } from '@/types/exportMessage'
import { createRuntimeLogger } from '@/utils/runtimeLogger'
import { saveDownload } from '@/utils/saveDownload'

type ToggleKey = 'only_validated' | 'use_export_flags' | 'export_frames' | 'export_videos'

const ALL_CENTERS = '__all_centers__'
const POLL_INTERVAL_MS = 5000
const TOGGLES: ReadonlyArray<{ key: ToggleKey; label: string }> = [
  { key: 'only_validated', label: 'Nur validierte Medien' },
  { key: 'use_export_flags', label: 'Export-Flags verwenden' },
  { key: 'export_frames', label: 'Frames exportieren' },
  { key: 'export_videos', label: 'Videos exportieren' }
]
const STATUS_LABELS: Record<FrameAnnotationExportJobStatus, string> = {
  queued: 'Wartet',
  running: 'Läuft',
  completed: 'Fertig',
  failed: 'Fehlgeschlagen',
  lost: 'Abgebrochen'
}
const STATUS_BADGES: Record<FrameAnnotationExportJobStatus, string> = {
  queued: 'bg-secondary',
  running: 'bg-info',
  completed: 'bg-success',
  failed: 'bg-danger',
  lost: 'bg-warning text-dark'
}

const log = createRuntimeLogger('dataset-annotation-export')
const config = ref<FrameAnnotationExportConfig>(defaultFrameAnnotationExportConfig())
const scopeSelection = ref('')
const centerOptions = ref<FrameAnnotationExportCenterOption[]>([])
const allCentersAllowed = ref(false)
const jobs = ref<FrameAnnotationExportJob[]>([])
const jobsLoaded = ref(false)
const message = ref<ExportMessage | null>(null)
const busy = ref(false)

const informationSource = computed({
  get: () => config.value.information_source_name ?? '',
  set: (value: string) => {
    config.value.information_source_name = value || null
  }
})

const limit = computed<number | ''>({
  get: () => config.value.limit ?? '',
  set: (value: number | '') => {
    config.value.limit = typeof value === 'number' && Number.isFinite(value) ? value : null
  }
})

const hasActiveJob = computed(() =>
  jobs.value.some((job) => ACTIVE_EXPORT_JOB_STATUSES.includes(job.status))
)

watch(scopeSelection, (selection) => {
  config.value.all_centers = selection === ALL_CENTERS
  config.value.center_key = selection && selection !== ALL_CENTERS ? selection : null
})

function scopeFromConfig(value: FrameAnnotationExportConfig): string {
  if (value.all_centers) {
    return ALL_CENTERS
  }
  return value.center_key ?? ''
}

const FALLBACK_ERROR = 'Der Export konnte nicht verarbeitet werden.'

function validationErrorText(item: unknown): string {
  if (typeof item === 'string') {
    return item
  }
  const entry = item as { loc?: unknown; msg?: unknown }
  const location = Array.isArray(entry.loc) ? entry.loc.join('.') : ''
  const text = typeof entry.msg === 'string' ? entry.msg : ''
  return [location, text].filter(Boolean).join(': ')
}

function responseErrorText(data: unknown): string {
  if (!data || typeof data !== 'object') {
    return FALLBACK_ERROR
  }
  const body = data as { errors?: unknown; error?: unknown; detail?: unknown }
  if (Array.isArray(body.errors)) {
    return body.errors.map(validationErrorText).join('; ')
  }
  const text = [body.error, body.detail].find((value) => typeof value === 'string')
  return typeof text === 'string' ? text : FALLBACK_ERROR
}

function readableError(error: unknown): string {
  if (error instanceof Error && !('response' in error)) {
    return error.message || FALLBACK_ERROR
  }
  if (!error || typeof error !== 'object') {
    return FALLBACK_ERROR
  }
  return responseErrorText((error as { response?: { data?: unknown } }).response?.data)
}

function formatDate(value: string): string {
  return new Date(value).toLocaleString('de-DE')
}

async function refreshJobs(): Promise<void> {
  const previous = jobs.value
  const list = await fetchFrameAnnotationExportJobs()
  // A successful submission replaced the list while this poll was in flight.
  if (jobs.value === previous) jobs.value = list.results
  centerOptions.value = list.centerOptions
  allCentersAllowed.value = list.allCentersAllowed
  jobsLoaded.value = true
}

usePolling({
  intervalMs: POLL_INTERVAL_MS,
  initialTask: refreshJobs,
  task: async () => {
    if (!jobsLoaded.value || hasActiveJob.value) {
      await refreshJobs()
    }
  },
  onError: (error) => {
    log.error('jobs.refresh-failed', error)
    message.value = { type: 'error', text: readableError(error) }
  }
})

async function validateExport(): Promise<void> {
  busy.value = true
  message.value = null
  try {
    const validation = await validateFrameAnnotationExport(config.value)
    message.value = {
      type: 'success',
      text: `Konfiguration gültig: Lauf ${validation.outputDir}, ${
        validation.allCenters ? 'alle Zentren' : `Zentrum ${validation.centerKey ?? ''}`
      }.`
    }
  } catch (error) {
    message.value = { type: 'error', text: readableError(error) }
  } finally {
    busy.value = false
  }
}

async function startExport(): Promise<void> {
  busy.value = true
  message.value = null
  try {
    const job = await startFrameAnnotationExport(config.value)
    jobs.value = [job, ...jobs.value.filter((existing) => existing.id !== job.id)]
    message.value = {
      type: 'success',
      text: `Export ${job.outputDir} wurde gestartet. Der Status aktualisiert sich automatisch.`
    }
  } catch (error) {
    log.error('job.start-failed', error)
    message.value = { type: 'error', text: readableError(error) }
  } finally {
    busy.value = false
  }
}

async function importYaml(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) {
    return
  }
  try {
    config.value = parseFrameAnnotationExportYaml(await file.text())
    scopeSelection.value = scopeFromConfig(config.value)
    message.value = {
      type: 'success',
      text: `${file.name} wurde geladen. Bitte vor dem Start prüfen.`
    }
  } catch (error) {
    message.value = { type: 'error', text: readableError(error) }
  }
}

function downloadYaml(): void {
  const name = config.value.output_dir || 'frame_annotation_export'
  saveDownload(
    new Blob([frameAnnotationExportYaml(config.value)], { type: 'text/yaml' }),
    `${name}.yml`
  )
}

</script>
