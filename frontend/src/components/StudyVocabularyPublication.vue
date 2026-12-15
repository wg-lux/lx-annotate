<template>
  <section class="mt-3 border-top pt-3" aria-label="Studienauswahl veröffentlichen">
    <button
      type="button"
      class="btn btn-outline-secondary mb-0"
      data-test="vocabulary-targets"
      :disabled="!saved || busy"
      :aria-expanded="expanded"
      @click="toggle"
    >
      Auswahllisten veröffentlichen …
    </button>
    <small v-if="!saved" class="ms-2">Bitte zuerst die Kohorte speichern.</small>
    <div v-if="expanded" class="mt-2">
      <p v-if="error" class="alert alert-danger" role="alert">{{ error }}</p>
      <p v-else-if="!targets" role="status">Zielsysteme werden geladen …</p>
      <p v-else-if="!targets.length" role="status">Keine Zielsysteme konfiguriert.</p>
      <fieldset v-if="targets?.length" :disabled="busy || !saved">
        <legend class="h6">Zielsysteme für die gespeicherten Auswahllisten</legend>
        <p v-if="reset" class="alert alert-warning">
          Die Studie enthält keine eigenen Einträge. Die Veröffentlichung setzt die Auswahllisten
          auf den Zielsystemen auf die Standardwerte zurück.
        </p>
        <p v-else class="small">
          Die gespeicherten Anpassungen ersetzen die bisherigen Auswahllisten der Studie auf den Zielsystemen.
        </p>
        <label class="d-block">
          <input v-model="all" type="checkbox" data-test="vocabulary-all" />
          Alle erreichbaren konfigurierten Systeme ({{ targets.length }})
        </label>
        <label v-for="target in targets" :key="target.id" class="d-block ms-3">
          <input
            v-model="checked"
            :disabled="all"
            :value="target.id"
            :data-test="`vocabulary-target-${String(target.id)}`"
            type="checkbox"
          />
          {{ target.name }}
        </label>
        <button
          type="button"
          data-test="publish-vocabulary"
          class="btn btn-primary my-2"
          :disabled="!canSend"
          @click="publish"
        >
          {{ busy ? 'Wird veröffentlicht …' : reset ? 'Auswahllisten zurücksetzen' : 'Auswahllisten veröffentlichen' }}
          {{ all ? 'auf allen erreichbaren Systemen' : 'auf den ausgewählten Systemen' }}
        </button>
      </fieldset>
      <div v-if="receipt" role="status" data-test="publication-results">
        <p v-if="!receipt.results.length">Kein Zielsystem hat die Veröffentlichung bestätigt.</p>
        <ul v-else>
          <li v-for="row in receipt.results" :key="row.id" :class="{ 'text-danger': row.status === 'failed' || row.status === 'unreachable' }">
            {{ row.name }} · {{ statusLabels[row.status] }}
          </li>
        </ul>
        <small class="text-break">Prüfsumme der Auswahllisten · {{ receipt.digest }}</small>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { isAxiosError } from 'axios'
import { computed, ref } from 'vue'
import {
  fetchVocabularyTargets,
  publishVocabulary,
  type VocabularyPublication,
  type VocabularyTarget
} from '@/api/studyCohortApi'

const props = defineProps<{ cohortId: number; saved: boolean; reset: boolean }>()
const statusLabels = {
  applied: 'Übernommen',
  pending: 'Empfangen, wartet auf die passende Kohorte',
  review: 'Lokale Prüfung erforderlich',
  rejected: 'Lokal abgelehnt',
  failed: 'Fehlgeschlagen',
  unreachable: 'Nicht erreichbar'
}
const expanded = ref(false)
const busy = ref(false)
const error = ref('')
const targets = ref<VocabularyTarget[]>()
const all = ref(true)
const selected = ref<number[]>([])
const checked = computed({
  get: () => all.value ? targets.value?.map(row => row.id) ?? [] : selected.value,
  set: (ids: number[]) => { selected.value = ids }
})
const receipt = ref<VocabularyPublication>()
const canSend = computed(() => props.saved && !busy.value && targets.value?.length &&
  (all.value || selected.value.length > 0))

function showError(cause: unknown, message: string): void {
  const status = isAxiosError(cause) ? cause.response?.status : undefined
  if (status === 401 || status === 403) {
    targets.value = undefined
    error.value = 'Keine Berechtigung zum Veröffentlichen der Auswahllisten.'
  } else if (status === 400 || status === 404) {
    targets.value = undefined
    error.value = 'Kohorte oder Zielauswahl ist nicht verfügbar. Bitte die Kohorten neu laden.'
  } else if (status === 503) {
    targets.value = undefined
    error.value = 'Die Verbindung zu den Zielsystemen ist nicht verfügbar. Bitte die Konfiguration prüfen.'
  } else {
    error.value = message
  }
}

async function toggle(): Promise<void> {
  if (busy.value || !props.saved) return
  expanded.value = !expanded.value
  if (!expanded.value) return
  error.value = ''
  receipt.value = undefined
  selected.value = []
  targets.value = undefined
  busy.value = true
  try {
    targets.value = await fetchVocabularyTargets()
  } catch (cause) {
    showError(cause, 'Zielsysteme konnten nicht geladen werden.')
  } finally {
    busy.value = false
  }
}

async function publish(): Promise<void> {
  if (!canSend.value) return
  busy.value = true
  error.value = ''
  receipt.value = undefined
  try {
    receipt.value = await publishVocabulary(props.cohortId, all.value ? undefined : selected.value)
  } catch (cause) {
    showError(cause, 'Die Veröffentlichung konnte nicht bestätigt werden. Bitte die Zielsysteme prüfen.')
  } finally {
    busy.value = false
  }
}
</script>
