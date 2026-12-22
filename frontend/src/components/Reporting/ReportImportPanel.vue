<template>
  <div class="report-import-panel">
    <input
      ref="fileInput"
      class="visually-hidden"
      type="file"
      accept=".pdf,application/pdf"
      :disabled="isBusy"
      data-test="report-import-input"
      @change="onFileSelected"
    />
    <button
      class="btn btn-outline-primary"
      type="button"
      :disabled="isBusy"
      data-test="report-import-button"
      @click="fileInput?.click()"
    >
      <span
        v-if="isBusy"
        class="spinner-border spinner-border-sm me-1"
        role="status"
        aria-hidden="true"
      ></span>
      <i
        v-else
        class="ni ni-cloud-upload-96 me-1"
        aria-hidden="true"
      ></i>
      {{ isBusy ? 'Bericht wird importiert…' : 'PDF-Bericht importieren' }}
    </button>

    <div
      v-if="selectedFileName || statusMessage"
      class="small mt-1 report-import-status"
      aria-live="polite"
      data-test="report-import-status"
    >
      <span
        v-if="selectedFileName"
        class="text-muted"
        >{{ selectedFileName }} ·
      </span>
      <span :class="errorMessage ? 'text-danger' : 'text-muted'">{{ statusMessage }}</span>
      <RouterLink
        v-if="importStatus !== 'idle' && !completedReportId"
        class="d-block"
        to="/anonymisierung/uebersicht"
        data-test="report-import-overview"
      >
        Importstatus in der Anonymisierungsübersicht prüfen
      </RouterLink>
    </div>

    <div
      v-if="completedReportId"
      class="alert alert-success py-2 px-3 mt-2 mb-0 small"
      data-test="report-import-completed"
    >
      <div>Import abgeschlossen. Die Anonymisierung wurde noch nicht manuell validiert.</div>
      <RouterLink
        class="alert-link"
        :to="validationTarget"
        data-test="report-validation-link"
      >
        Anonymisierung jetzt validieren
      </RouterLink>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { RouterLink } from 'vue-router'
import {
  pollUploadStatus,
  resolveUploadedReportId,
  uploadFiles,
  type UploadStatus,
  type UploadStatusResponse
} from '@/api/upload'

const props = withDefaults(
  defineProps<{
    centerKey?: string
    sourceSystem?: string
    pollIntervalMs?: number
    maxAttempts?: number
  }>(),
  {
    centerKey: undefined,
    sourceSystem: 'lx-annotate-reporting',
    pollIntervalMs: 5000,
    maxAttempts: 30
  }
)

const emit = defineEmits<{
  completed: [reportId: number, status: UploadStatusResponse]
}>()

type ImportUiStatus = 'idle' | 'uploading' | UploadStatus

const fileInput = ref<HTMLInputElement | null>(null)
const selectedFileName = ref('')
const importStatus = ref<ImportUiStatus>('idle')
const errorMessage = ref('')
const completedReportId = ref<number | null>(null)
let activeController: AbortController | null = null

const isBusy = computed(() =>
  ['uploading', 'pending', 'processing', 'retrying', 'cancel_requested'].includes(importStatus.value)
)

const statusMessage = computed(() => {
  if (errorMessage.value) {
    return errorMessage.value
  }
  switch (importStatus.value) {
    case 'uploading':
      return 'Upload läuft.'
    case 'pending':
      return 'Import wartet auf einen Worker.'
    case 'processing':
      return 'Bericht wird importiert und anonymisiert.'
    case 'retrying':
      return 'Der Import wird automatisch erneut versucht.'
    case 'cancel_requested':
      return 'Abbruch angefordert. Bitte die Bestätigung abwarten.'
    case 'anonymized':
      return 'Import und automatische Anonymisierung abgeschlossen.'
    default:
      return ''
  }
})

const validationTarget = computed(() =>
  completedReportId.value
    ? `/anonymisierung/validierung?fileId=${String(completedReportId.value)}&mediaType=pdf`
    : '/anonymisierung/validierung'
)

function isPdf(file: File): boolean {
  return file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')
}

function recoveryMessage(status: ImportUiStatus): string {
  switch (status) {
    case 'cancelled':
      return 'Import abgebrochen. Prüfen Sie in der Übersicht, ob der Bericht bereits vorliegt.'
    case 'lost':
      return 'Importquelle fehlt. Bitte die Technik informieren.'
    case 'error':
      return 'Import fehlgeschlagen. Prüfen Sie in der Übersicht, ob ein erneuter Versuch möglich ist.'
    default:
      return 'Importstatus unklar. Prüfen Sie vor einem erneuten Upload die Übersicht.'
  }
}

async function onFileSelected(event: Event): Promise<void> {
  if (activeController) return
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''

  errorMessage.value = ''
  completedReportId.value = null
  importStatus.value = 'idle'
  if (files.length !== 1) {
    selectedFileName.value = ''
    errorMessage.value = 'Bitte genau eine PDF-Datei auswählen.'
    return
  }

  const file = files[0]
  selectedFileName.value = file.name
  if (!isPdf(file)) {
    errorMessage.value = 'Nur PDF-Berichte können importiert werden.'
    return
  }

  const controller = new AbortController()
  activeController = controller
  importStatus.value = 'uploading'

  try {
    const upload = await uploadFiles([file], {
      centerKey: props.centerKey,
      sourceSystem: props.sourceSystem
    })
    const completed = await pollUploadStatus(upload.statusUrl, {
      signal: controller.signal,
      pollIntervalMs: props.pollIntervalMs,
      maxAttempts: props.maxAttempts,
      onProgress: (status) => {
        importStatus.value = status.status
      }
    })
    if (controller.signal.aborted) return
    importStatus.value = 'anonymized'
    const reportId = resolveUploadedReportId(completed)
    if (!reportId) {
      errorMessage.value =
        'Der Import wurde abgeschlossen, aber es wurde keine stabile Report-ID geliefert. Bitte den Bericht in der Übersicht suchen.'
      return
    }

    completedReportId.value = reportId
    emit('completed', reportId, completed)
  } catch {
    if (controller.signal.aborted) return
    errorMessage.value = recoveryMessage(importStatus.value)
    importStatus.value = 'error'
  } finally {
    activeController = null
  }
}

onBeforeUnmount(() => {
  activeController?.abort()
  activeController = null
})
</script>

<style scoped>
.report-import-panel {
  min-width: min(100%, 16rem);
}

.report-import-status {
  max-width: 24rem;
}
</style>
