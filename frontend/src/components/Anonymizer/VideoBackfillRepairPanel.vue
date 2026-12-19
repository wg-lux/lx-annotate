<template>
  <section
    ref="panel"
    tabindex="-1"
    class="card mb-3"
    aria-label="Videozustand reparieren"
    data-test="video-backfill-repair"
  >
    <div class="card-body">
      <div class="d-flex justify-content-between align-items-center">
        <h5>Video {{ videoId }} reparieren</h5>
        <button
          type="button"
          class="btn-close"
          aria-label="Schließen"
          :disabled="busy"
          @click="emit('close')"
        ></button>
      </div>
      <p
        v-if="allowImport"
        class="small"
      >
        Die Zustandsprüfung ergänzt belegbare Verarbeitungsschritte. Dateien und Freigaben bleiben
        erhalten.
      </p>
      <div class="d-flex gap-2 flex-wrap">
        <button
          v-if="allowImport"
          class="btn btn-outline-primary"
          :disabled="disabled"
          @click="run('state')"
        >
          Zustand prüfen und ergänzen
        </button>
        <button
          v-if="playback"
          class="btn btn-outline-primary"
          :disabled="disabled"
          @click="run('playlist')"
        >
          Wiedergabe prüfen und ggf. neu erstellen
        </button>
        <button
          v-if="allowImport && missing.length"
          class="btn btn-primary"
          :disabled="disabled"
          @click="run('metadata')"
        >
          Metadaten nachladen
        </button>
      </div>
      <details v-if="allowImport">
        <summary>Auf Import zurücksetzen</summary>
        <p class="small mt-2">
          Bereits erteilte Freigaben für Anonymisierung, Segmentannotation und Export werden
          aufgehoben. Dateien und Annotationen bleiben erhalten.
        </p>
        <button
          class="btn btn-outline-warning me-2"
          :disabled="disabled"
          @click="run('preview')"
        >
          Zurücksetzen prüfen
        </button>
        <button
          v-if="previewReady"
          class="btn btn-warning"
          :disabled="disabled"
          @click="run('reset')"
        >
          Jetzt auf Import zurücksetzen
        </button>
      </details>
      <p
        v-if="busy || message"
        class="mt-2 mb-0"
        :class="{ 'text-danger': failed }"
        :role="failed ? 'alert' : 'status'"
      >
        {{ busy ? 'Auftrag wird geprüft…' : message }}
      </p>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { isAxiosError } from 'axios'
import { checkProcessedPlaylist } from '@/composables/useAuthenticatedVideoStream'
import {
  canResumeMetadata,
  useAnonymizationStore,
  type VideoStateRepairResponse
} from '@/stores/anonymizationStore'

const props = defineProps<{
  videoId: number
  playback?: boolean
  allowImport?: boolean
  processing?: boolean
}>()
const emit = defineEmits<{ close: []; refresh: []; busy: [boolean] }>()
const store = useAnonymizationStore()
const panel = ref<HTMLElement>()
onMounted(() => {
  panel.value?.focus()
})
const busy = ref(false)
const disabled = computed(() => busy.value || props.processing)
const previewReady = ref(false)
const missing = ref<string[]>([])
const message = ref('')
const failed = ref(false)
const controller = new AbortController()
onBeforeUnmount(() => {
  controller.abort()
})

const blockers: Record<string, string> = {
  source_media: 'Die Originalquelle fehlt. Bitte zuerst die Datei wiederherstellen lassen.',
  integrity_failure: 'Die Administration muss die Medienintegrität prüfen.',
  active_transcode: 'Eine Transkodierung läuft. Bitte später erneut prüfen.',
  active_media_operation:
    'Wiedergabe oder Medienverarbeitung ist aktiv. Bitte später erneut prüfen.',
  active_processing: 'Ein Verarbeitungsauftrag ist noch aktiv.',
  registered_or_active_transfer: 'Bitte zuerst den registrierten Hub-Transfer klären.',
  state: 'Der Grundzustand fehlt. Bitte zuerst den Zustand ergänzen.',
  stored_state_drift:
    'Die gespeicherten Zustände widersprechen sich. Bitte die Administration informieren.',
  erased_identity:
    'Die Identitätsdaten wurden bereits gelöscht. Bitte die Administration informieren.'
}

const playbackResults = {
  ready: 'Die Wiedergabeliste ist verfügbar.',
  preparing: 'Die Wiedergabe wird vorbereitet. Der Fortschritt erscheint in der Übersicht.',
  unavailable: 'Der Mediendienst ist nicht verfügbar. Bitte später erneut prüfen.'
}

async function reconcile(command: 'state' | 'preview' | 'reset') {
  const reset = command === 'state' ? undefined : { dryRun: command === 'preview' }
  const item = await store.repairVideoState(props.videoId, reset)
  if (item.status === 'blocked' || item.status === 'reimport_required') {
    explainBlock(item, !reset)
    return
  }
  if (item.status === 'consistent') {
    message.value = reset
      ? 'Das Video steht bereits am Importanfang.'
      : 'Der gespeicherte Zustand ist konsistent.'
  } else if (reset) {
    previewReady.value = reset.dryRun
    message.value = reset.dryRun
      ? 'Zurücksetzen ist möglich. Es wurde noch nichts geändert.'
      : 'Auf Import zurückgesetzt. Wählen Sie „Starten“ in der Übersicht, um die Verarbeitung fortzusetzen.'
  } else {
    message.value = 'Videozustand ergänzt. Es wurden keine Medien neu verarbeitet.'
  }
}

function explainBlock(item: VideoStateRepairResponse['items'][number], allowResume: boolean) {
  if (allowResume && item.status === 'reimport_required' && canResumeMetadata(item.missing)) {
    missing.value = item.missing
    message.value = 'Metadaten fehlen. Sie können den Import ohne neue KI-Vorhersagen fortsetzen.'
    return
  }
  failed.value = true
  message.value =
    item.missing.map((reason) => blockers[reason]).find(Boolean) ||
    'Der Auftrag ist blockiert. Bitte die Administration informieren.'
}

function failureMessage(error: unknown) {
  const status = isAxiosError(error) ? error.response?.status : undefined
  return status === 403
    ? 'Für diesen Auftrag fehlt die Berechtigung.'
    : status === 404
      ? 'Video oder Quelldatei nicht verfügbar. Bitte die Übersicht aktualisieren.'
      : 'Auftrag nicht bestätigt. Bitte vor einem erneuten Versuch die Übersicht aktualisieren.'
}

async function checkPlayback() {
  const result = await checkProcessedPlaylist(props.videoId, controller.signal)
  failed.value = result === 'unavailable'
  message.value = playbackResults[result]
  if (!failed.value) emit('refresh')
}

async function resumeMetadata() {
  const accepted = await store.resumeVideoMetadataImport(props.videoId, missing.value)
  if (accepted) missing.value = []
  failed.value = !accepted
  message.value = accepted ? 'Metadatenimport angefordert.' : 'Metadatenimport nicht bestätigt.'
}

async function run(command: 'state' | 'playlist' | 'metadata' | 'preview' | 'reset') {
  if (command === 'playlist' ? !props.playback : !props.allowImport) return
  if (disabled.value || (command === 'reset' && !previewReady.value)) return
  busy.value = true
  emit('busy', true)
  previewReady.value = false
  failed.value = false
  try {
    if (command === 'playlist') {
      await checkPlayback()
      return
    }
    if (command === 'metadata') {
      await resumeMetadata()
      return
    }
    missing.value = []
    await reconcile(command)
  } catch (error) {
    failed.value = true
    message.value = failureMessage(error)
  } finally {
    busy.value = false
    emit('busy', false)
  }
}
</script>
