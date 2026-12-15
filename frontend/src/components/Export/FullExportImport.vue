<template>
  <section
    class="card card-body mt-3"
    aria-labelledby="full-export-import"
  >
    <h3
      id="full-export-import"
      class="h6"
    >
      Vollexport mit Videos und Annotationen
    </h3>
    <p class="small mb-2">
      Legen Sie die ZIP-Datei eines Vollexports ab. Sie wird in Teilen in das verschlüsselte
      Anwendungsverzeichnis übertragen und zuerst geprüft. Erst nach Ihrer Bestätigung werden Videos
      und Annotationen importiert. Einen entpackten Exportordner packen Sie vorher als ZIP.
    </p>
    <label for="full-export-center">Zielzentrum (center_key)</label>
    <input
      id="full-export-center"
      v-model="centerKey"
      class="form-control mb-2"
      :disabled="locked"
    />
    <FileDropInput
      input-id="full-export-archive"
      label="Vollexport (ZIP)"
      accept=".zip"
      :disabled="locked"
      :selected-files="file ? [file] : []"
      @selected="selectFile"
    />
    <div class="d-flex flex-wrap gap-2">
      <button
        v-if="!session || session.state === 'uploading'"
        type="button"
        class="btn btn-primary"
        data-test="full-export-upload"
        :disabled="uploading || !file || !centerKey.trim()"
        @click="upload"
      >
        {{ uploadLabel }}
      </button>
      <button
        v-if="session?.state === 'failed' && !session.verification"
        type="button"
        class="btn btn-outline-primary"
        data-test="full-export-reverify"
        @click="verify"
      >
        Erneut prüfen
      </button>
      <button
        v-if="session && !running && !uploading && session.state !== 'applied'"
        type="button"
        class="btn btn-outline-secondary"
        data-test="full-export-discard"
        @click="discard"
      >
        Verwerfen
      </button>
    </div>
    <div
      v-if="uploading"
      class="mt-2"
    >
      <progress
        class="w-100"
        :max="file?.size ?? 0"
        :value="sentBytes"
      />
      <p
        role="status"
        class="small mb-0"
      >
        {{ mib(sentBytes) }} von {{ mib(file?.size ?? 0) }} MiB übertragen
      </p>
    </div>
    <p
      v-if="running"
      role="status"
      class="small mt-2 mb-0"
    >
      {{
        session?.state === 'verifying'
          ? 'Export wird geprüft. Das kann bei vielen Videos einige Minuten dauern …'
          : 'Videos und Annotationen werden importiert …'
      }}
    </p>
    <div
      v-if="canApply && session?.verification"
      class="mt-3"
      data-test="full-export-verification"
    >
      <p class="small mb-2">
        Prüfung erfolgreich: {{ session.verification.videos }} Videos,
        {{ session.verification.annotations }} Annotationen,
        {{ session.verification.segments }} Segmente<template
          v-if="session.verification.reusedVideos"
          >, davon {{ session.verification.reusedVideos }} Videos bereits vorhanden</template
        >. Zielzentrum: {{ session.centerKey }}.
      </p>
      <div class="form-check mb-2">
        <input
          id="full-export-confirm"
          v-model="confirmed"
          class="form-check-input"
          type="checkbox"
        />
        <label
          class="form-check-label small"
          for="full-export-confirm"
        >
          Ich bestätige, dass dies ein freigegebener, anonymisierter Export ist.
        </label>
      </div>
      <button
        type="button"
        class="btn btn-primary"
        data-test="full-export-apply"
        :disabled="!confirmed"
        @click="apply"
      >
        Importieren
      </button>
    </div>
    <p
      v-if="session?.state === 'applied' && session.result"
      role="status"
      class="small mt-3 mb-0"
    >
      Import abgeschlossen: {{ session.result.videos }} Videos,
      {{ session.result.annotations }} Annotationen und {{ session.result.segments }} Segmente
      übernommen.
    </p>
    <p
      v-if="message"
      role="alert"
      class="small text-danger mt-2 mb-0"
    >
      {{ message }}
    </p>
  </section>
</template>

<script setup lang="ts">
import { isAxiosError } from 'axios'
import { computed, onBeforeUnmount, ref } from 'vue'
import {
  applyFullExportImport,
  createFullExportImport,
  discardFullExportImport,
  fetchFullExportImport,
  uploadFullExportArchive,
  verifyFullExportImport,
  type FullExportImportSession
} from '@/api/fullExportImportApi'
import FileDropInput from '@/components/FileDropInput.vue'

const POLL_MS = 2000

const centerKey = ref('')
const file = ref<File | null>(null)
const session = ref<FullExportImportSession | null>(null)
const uploading = ref(false)
const sentBytes = ref(0)
const confirmed = ref(false)
const message = ref('')
let timer: ReturnType<typeof setTimeout> | undefined
let disposed = false

const running = computed(
  () => session.value?.state === 'verifying' || session.value?.state === 'applying'
)
const locked = computed(() => uploading.value || !!session.value)
const canApply = computed(
  () =>
    session.value?.state === 'verified' ||
    (session.value?.state === 'failed' && !!session.value.verification)
)
const uploadLabel = computed(() => {
  if (uploading.value) return 'Upload läuft …'
  return session.value ? 'Upload fortsetzen' : 'Hochladen und prüfen'
})

function mib(bytes: number): string {
  return (bytes / 1024 ** 2).toFixed(1)
}

function detail(error: unknown, fallback: string): string {
  const text = isAxiosError<{ detail?: string } | null>(error)
    ? error.response?.data?.detail
    : undefined
  return text ? `${fallback} ${text}` : fallback
}

function selectFile(files: File[]) {
  if (locked.value) return
  file.value = files[0] ?? null
  message.value = ''
}

function show(next: FullExportImportSession) {
  session.value = next
  if (next.state === 'failed') {
    message.value = next.verification
      ? `Import fehlgeschlagen: ${next.error}. Der Import kann wiederholt werden.`
      : `Prüfung fehlgeschlagen: ${next.error}`
  }
  if (running.value) schedulePoll()
}

function schedulePoll() {
  clearTimeout(timer)
  if (disposed) return
  timer = setTimeout(() => void poll(), POLL_MS)
}

async function poll() {
  if (!session.value || disposed) return
  try {
    show(await fetchFullExportImport(session.value.id))
  } catch {
    message.value = 'Status konnte nicht geladen werden. Es wird erneut versucht.'
    schedulePoll()
  }
}

async function upload() {
  if (!file.value || uploading.value) return
  uploading.value = true
  message.value = ''
  try {
    const current =
      session.value ?? (await createFullExportImport(centerKey.value.trim(), file.value))
    session.value = current
    session.value = await uploadFullExportArchive(current, file.value, (bytes) => {
      sentBytes.value = bytes
    })
    uploading.value = false
    await verify()
  } catch (error) {
    message.value = detail(
      error,
      session.value
        ? 'Upload unterbrochen. Mit „Upload fortsetzen“ werden nur fehlende Teile übertragen.'
        : 'Upload konnte nicht gestartet werden. Zentrum, Berechtigung und Speicherplatz prüfen.'
    )
  } finally {
    uploading.value = false
  }
}

async function verify() {
  if (!session.value) return
  message.value = ''
  try {
    show(await verifyFullExportImport(session.value.id))
  } catch (error) {
    message.value = detail(error, 'Prüfung konnte nicht gestartet werden.')
  }
}

async function apply() {
  if (!session.value || !confirmed.value) return
  message.value = ''
  try {
    show(await applyFullExportImport(session.value.id))
  } catch (error) {
    message.value = detail(error, 'Import konnte nicht gestartet werden.')
  }
}

async function discard() {
  if (!session.value) return
  try {
    await discardFullExportImport(session.value.id)
    session.value = null
    file.value = null
    confirmed.value = false
    sentBytes.value = 0
    message.value = ''
  } catch (error) {
    message.value = detail(error, 'Verwerfen fehlgeschlagen.')
  }
}

onBeforeUnmount(() => {
  disposed = true
  clearTimeout(timer)
})
</script>
