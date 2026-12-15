<template>
  <main class="container py-4">
    <div class="d-flex flex-wrap justify-content-between align-items-center gap-2">
      <RouterLink to="/studies">Zurück zu den Studien</RouterLink>
      <button class="btn btn-outline-secondary mb-0" :disabled="busy || !!active || !!editing" @click="load">
        Neu laden
      </button>
    </div>
    <h1 class="h3 mt-3">Terminologie und Auswahllisten migrieren</h1>
    <p>Prüfen Sie eingehende Änderungen und bearbeiten Sie markierte Einträge nach.</p>
    <p v-if="busy" role="status">Bitte warten …</p>
    <p v-if="notice" class="alert alert-success" role="status">{{ notice }}</p>
    <p v-if="error" class="alert alert-danger" role="alert">{{ error }}</p>

    <section v-if="!active" class="card card-body mb-4">
      <h2 class="h5">Offene Änderungen ({{ previews.length }})</h2>
      <p v-if="previewError" role="alert">{{ previewError }}</p>
      <p v-else-if="!busy && !previews.length" class="mb-0">Keine Konflikte zur Prüfung.</p>
      <div v-for="item in previews" :key="item.id" class="d-flex flex-wrap justify-content-between gap-2 py-2 border-top">
        <div>
          <strong>{{ item.cohortName }}</strong> · {{ conflictCount(item) }}
          <div class="small">{{ source(item) }} · {{ displayRevision(item) }}</div>
        </div>
        <button class="btn btn-outline-primary mb-0" :disabled="busy || !!editing" data-test="review" @click="open(item)">
          Änderungen prüfen
        </button>
      </div>
    </section>

    <section v-else class="card card-body mb-4">
      <h2 class="h5">{{ active.cohortName }} · {{ source(active) }}</h2>
      <p>Stand {{ displayRevision(active) }} · {{ conflictCount(active) }}</p>
      <p class="alert alert-warning">
        Entscheidungen können Patienten und klinische Daten anderer Studien betreffen.
        Die Zahlen gelten je Eintrag und können sich überschneiden.
        <template v-if="globalPackage">
          Dieses Paket kann nur vollständig angenommen oder abgelehnt werden.
          <template v-if="active.sourceNodeKey === 'terminology'">
            Bitte nach der Zuordnung die Aktivierung der Terminologie erneut starten.
          </template>
        </template>
        <template v-else>
          Bei teilweiser Annahme werden auch konfliktfreie Ergänzungen übernommen.
          Bei vollständiger Ablehnung bleibt der lokale Stand unverändert.
        </template>
      </p>
      <div v-if="active.datasets" class="mb-3" data-test="affected-datasets">
        <h3 class="h6">Möglicherweise betroffene Datensätze ({{ active.datasets.length }})</h3>
        <ul v-if="active.datasets.length" class="mb-0">
          <li v-for="dataset in active.datasets" :key="dataset.id">
            {{ dataset.name || 'Datensatz ohne Namen' }} · #{{ dataset.id }}
          </li>
        </ul>
      </div>
      <label v-if="globalPackage && !reviewing" class="mb-2">
        <input v-model="rejectPackage" type="checkbox" data-test="reject-package" />
        Eingehendes Paket vollständig ablehnen
      </label>
      <p v-if="lockedPackage && !rejectPackage">Dieses Paket kann derzeit nur abgelehnt werden.</p>
      <fieldset v-if="showModes" :disabled="busy || reviewing" class="mb-3">
        <legend class="h6">Was soll bei Zuordnung oder Nachbearbeitung mit den Datensätzen geschehen?</legend>
        <label v-for="option in modes" :key="option.value" class="d-block mb-2">
          <input v-model="mode" type="radio" name="dataset-mode" :value="option.value" />
          <strong>{{ option.label }}</strong> · {{ option.detail }}
        </label>
        <small v-if="!mode">Vor einer Zuordnung oder Nachbearbeitung bitte eine Variante wählen.</small>
      </fieldset>
      <article v-for="(row, i) in active.conflicts" :key="i" class="py-3 border-top">
        <h3 class="h6">{{ fieldName(row.group) }} · {{ row.de }} ({{ row.value }})</h3>
        <small v-if="row.reason === 'label_changed'">Bisherige englische Bezeichnung · {{ row.en }}</small>
        <p class="mb-1">{{ reason(row) }}</p>
        <p class="small mb-2">
          Studieneinträge {{ row.studyCount }} · Klinische Datensätze {{ row.clinicalCount }}
          · {{ globalPackage ? 'Davon in mehreren Studien' : 'Davon außerhalb dieser Studie' }} {{ row.crossStudyCount }}
        </p>
        <strong v-if="rejectPackage">Bisherigen Eintrag behalten</strong>
        <fieldset v-else-if="!reviewing" :disabled="busy">
          <legend class="visually-hidden">Entscheidung für {{ row.de }}</legend>
          <label v-if="!globalPackage" class="d-block">
            <input v-model="draft[i].action" type="radio" :name="'decision-' + i" value="reject" />
            Eingehende Änderung ablehnen und bisherigen Eintrag behalten
          </label>
          <template v-if="row.canApply && !lockedPackage">
            <label class="d-block">
              <input v-model="draft[i].action" type="radio" :name="'decision-' + i" value="map" :disabled="!mode || !row.targets.length" />
              Bisherigen Wert einem eingehenden Wert zuordnen
            </label>
            <select v-if="draft[i].action === 'map'" v-model="draft[i].target" class="form-select mb-2" :aria-label="'Ziel für ' + row.de">
              <option disabled value="">Zielwert wählen</option>
              <option v-for="choice in row.targets" :key="choice.value" :value="choice.value">
                {{ choice.de }} ({{ choice.value }})
              </option>
            </select>
            <label class="d-block">
              <input v-model="draft[i].action" type="radio" :name="'decision-' + i" value="reedit" :disabled="!mode" />
              Alle betroffenen Einträge zur Nachbearbeitung markieren
            </label>
          </template>
          <small v-else>Für diese Änderung ist nur Ablehnen möglich.</small>
        </fieldset>
        <strong v-else>{{ summary(row, draft[i]) }}</strong>
      </article>
      <template v-if="reviewing">
        <p v-if="!changes">Die eingehende Änderung wird vollständig abgelehnt. Alle lokalen Daten bleiben erhalten.</p>
        <label v-if="changes && mode === 'replace'" class="alert alert-danger">
          <input v-model="confirmDelete" type="checkbox" data-test="confirm-delete" :disabled="busy" />
          Ich bestätige, dass alle Verknüpfungen auf die Ersatzdatensätze übertragen und die bisherigen Datensätze anschließend gelöscht werden.
        </label>
        <label class="d-block mb-3">
          <input v-model="confirmed" type="checkbox" data-test="confirm" :disabled="busy" />
          Ich habe alle Entscheidungen und ihre Auswirkungen auf andere Studien geprüft.
        </label>
      </template>
      <div class="d-flex gap-2 flex-wrap">
        <button v-if="!reviewing" class="btn btn-primary" data-test="preview-decisions" :disabled="busy || !decisions" @click="reviewing = true">
          Entscheidungen prüfen
        </button>
        <template v-else>
          <button class="btn btn-primary" data-test="apply" :disabled="!canApply" @click="apply">Verbindlich anwenden</button>
          <button class="btn btn-outline-secondary" :disabled="busy" @click="revise">Entscheidungen ändern</button>
        </template>
        <button class="btn btn-link" :disabled="busy" @click="active = null">Abbrechen</button>
      </div>
    </section>

    <section v-if="!active" class="card card-body">
      <h2 class="h5">Nachbearbeitung ({{ entries.length }})</h2>
      <p v-for="warning in queueErrors" :key="warning" role="alert">{{ warning }}</p>
      <p v-if="!busy && !entries.length && !queueErrors.length" class="mb-0">Keine offenen Einträge.</p>
      <article v-for="row in entries" :key="row.queue + row.id" class="py-3 border-top">
        <h3 class="h6">{{ row.cohortName || 'Ohne Kohortenzuordnung' }} · {{ row.reference }}</h3>
        <p>{{ fieldName(row.group) }} · bisher {{ row.value }}</p>
        <small v-if="!row.canApply || !row.targets.length">Keine zulässige Korrektur verfügbar.</small>
        <div v-else-if="editing === row" class="d-flex flex-wrap gap-2 align-items-center">
          <select v-model="target" class="form-select" :disabled="busy" :aria-label="'Korrektur für ' + row.reference">
            <option disabled value="">Neuen Wert wählen</option>
            <option v-for="option in row.targets" :key="option.value" :value="option.value">
              {{ option.label }} ({{ option.value }})
            </option>
          </select>
          <button class="btn btn-primary mb-0" data-test="save-edit" :disabled="!target || busy" @click="saveEdit">Korrektur bestätigen</button>
          <button class="btn btn-link mb-0" :disabled="busy" @click="editing = null">Abbrechen</button>
        </div>
        <button v-else class="btn btn-outline-primary mb-0" data-test="edit" :disabled="busy || !!editing" @click="startEdit(row)">
          Eintrag bearbeiten
        </button>
      </article>
    </section>
  </main>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { isAxiosError } from 'axios'
import { useStudyVocabularyStore } from '@/stores/studyVocabularyStore'
import {
  correctEntry, fetchClinicalReviews, fetchMigrationPreviews, fetchStudyReviews, resolveMigration,
  type DatasetMode, type MigrationDecision, type MigrationPreview, type ReviewEntry, type VocabularyConflict
} from '@/api/studyVocabularyMigrationApi'

const modes = [
  { value: 'per_study', label: 'Eine Kopie pro Studie', detail: 'Jede Studie erhält einen eigenen Datensatz. Geschützte Originaldateien bleiben gemeinsam genutzt.' },
  { value: 'in_place', label: 'Bestehenden Datensatz migrieren', detail: 'Der Datensatz wird ohne Kopie geändert. Die Änderungen werden protokolliert.' },
  { value: 'replace', label: 'Ersetzen und alten Datensatz löschen', detail: 'Ein Ersatzdatensatz übernimmt alle Verknüpfungen. Der alte Datensatz wird anschließend gelöscht.' }
]
const fields: Record<string, string> = {
  gender: 'Geschlecht', document_type: 'Dokumenttyp', profession: 'Beruf', media_type: 'Medientyp',
  name_confirmation: 'Namensprüfung', validation_tag: 'Kennzeichnung', examination_link: 'Untersuchungszuordnung',
  role: 'Rolle', rule_mode: 'Verknüpfung', operator: 'Vergleich', value_type: 'Werttyp', boolean: 'Wahrheitswert',
  inference_method: 'Testverfahren', categorical_method: 'Kategoriale Auswertung', design: 'Studiendesign',
  missing: 'Fehlende Werte', analysis_status: 'Protokollstatus', delimiter: 'Trennzeichen', encoding: 'Zeichenkodierung',
  mapping_source: 'Spaltenzuordnung', concept_kind: 'Begriffsart', date_format: 'Datumsformat',
  catalogue: 'Katalog', finding: 'Befund', classification: 'Klassifikation', classification_choice: 'Klassifikationswert', examination: 'Untersuchung'
}
const fieldName = (group: string) => fields[group] ?? group
const reasons: Record<string, string> = {
  catalogue_conflict: 'Konflikt mit dem lokalen Katalog',
  removed: 'Wert wurde entfernt', disabled: 'Wert ist nicht mehr auswählbar',
  label_changed: 'Bezeichnung geändert', aliases_changed: 'Schreibweisen geändert', changed: 'Definition geändert'
}
function reason(row: VocabularyConflict) {
  const replacement = row.targets.find(t => t.value === row.value)
  const description = reasons[row.reason] ?? row.reason
  return replacement ? `${description} · Neu „${replacement.de}“ (${replacement.en})` : description
}
function conflictCount(item: MigrationPreview) {
  return item.conflicts.length === 1 ? '1 Konflikt' : `${String(item.conflicts.length)} Konflikte`
}
function displayRevision(item: MigrationPreview) {
  const date = new Date(item.revision)
  return Number.isNaN(date.valueOf()) ? item.revision : date.toLocaleString('de-DE')
}
function source(item: MigrationPreview) {
  if (item.cohortId !== null) return `Quelle ${item.sourceNodeKey}`
  return item.sourceNodeKey === 'terminology' ? 'Zentrale Terminologie' : 'Zentraler Katalog'
}

interface Draft {
  action: MigrationDecision['action'] | ''
  target: string
}
const vocabulary = useStudyVocabularyStore()
const busy = ref(false)
const notice = ref('')
const error = ref('')
const previewError = ref('')
const queueErrors = ref<string[]>([])
const previews = ref<MigrationPreview[]>([])
const active = ref<MigrationPreview | null>(null)
const globalPackage = computed(() => !!active.value && active.value.id < 0)
const lockedPackage = computed(() => globalPackage.value && active.value?.conflicts.some(row => !row.canApply))
const rejectPackage = ref(false)
const mode = ref<DatasetMode>()
const draft = ref<Draft[]>([])
const reviewing = ref(false)
const confirmed = ref(false)
const confirmDelete = ref(false)
const entries = ref<ReviewEntry[]>([])
const editing = ref<ReviewEntry | null>(null)
const target = ref('')

function message(cause: unknown, fallback: string): string {
  const status = isAxiosError(cause) ? cause.response?.status : undefined
  if (status === 403 || status === 401) return 'Keine Berechtigung für diese Aktion.'
  if (status === 409 || status === 404) return 'Der Stand hat sich geändert. Bitte neu laden und erneut prüfen.'
  return fallback
}

async function queue(loadItems: () => Promise<ReviewEntry[]>, label: string) {
  try {
    return await loadItems()
  } catch (cause) {
    queueErrors.value.push(label + ' · ' + message(cause, 'Einträge konnten nicht geladen werden.'))
    return []
  }
}

async function load() {
  busy.value = true
  error.value = ''
  previewError.value = ''
  queueErrors.value = []
  active.value = null
  editing.value = null
  previews.value = []
  entries.value = []
  try {
    previews.value = await fetchMigrationPreviews()
  } catch (cause) {
    previewError.value = message(cause, 'Konflikte konnten nicht geladen werden.')
  }
  entries.value = (await Promise.all([
    queue(() => fetchStudyReviews('entries'), 'Studieneinträge'),
    queue(() => fetchStudyReviews('terminology/entries'), 'Terminologie'),
    queue(fetchClinicalReviews, 'Klinische Daten')
  ])).flat()
  busy.value = false
}
onMounted(load)

function revise() {
  reviewing.value = false
  confirmed.value = false
  confirmDelete.value = false
}
function open(item: MigrationPreview) {
  notice.value = error.value = ''
  active.value = item
  rejectPackage.value = false
  draft.value = item.conflicts.map(() => ({ action: '', target: '' }))
  mode.value = undefined
  revise()
}
const decisions = computed<MigrationDecision[] | null>(() => {
  if (!active.value) return null
  if (rejectPackage.value) {
    return active.value.conflicts.map(({ group, value }) => ({ group, value, action: 'reject' }))
  }
  const result: MigrationDecision[] = []
  for (const [i, row] of active.value.conflicts.entries()) {
    const { action, target } = draft.value[i]
    if (!action || (action !== 'reject' && (!mode.value || !row.canApply))) return null
    if (action === 'map' && !row.targets.some(option => option.value === target)) return null
    result.push({ group: row.group, value: row.value, action, ...targetField(action, target) })
  }
  return result
})
function targetField(action: MigrationDecision['action'], value: string) {
  return action === 'map' ? { target: value } : {}
}
const changes = computed(() => decisions.value?.some(row => row.action !== 'reject'))
const showModes = computed(() => !lockedPackage.value && !rejectPackage.value &&
  (!reviewing.value || changes.value) && active.value?.conflicts.some(row => row.canApply))
const canApply = computed(() => !busy.value && reviewing.value && confirmed.value &&
  !!decisions.value && (!changes.value || mode.value !== 'replace' || confirmDelete.value))

function summary(row: VocabularyConflict, edit: Draft) {
  if (edit.action === 'reject') return 'Bisherigen Eintrag behalten'
  if (edit.action === 'reedit') return 'Alle betroffenen Einträge zur Nachbearbeitung markieren'
  const destination = row.targets.find(option => option.value === edit.target)
  return `Zuordnen zu ${destination?.de ?? ''} (${edit.target})`
}

async function apply() {
  if (!canApply.value || !active.value || !decisions.value) return
  busy.value = true
  try {
    const result = await resolveMigration(active.value, decisions.value, mode.value)
    if (result === 'rejected') {
      notice.value = 'Änderungen abgelehnt. Der lokale Stand bleibt unverändert.'
    } else {
      notice.value = active.value.sourceNodeKey === 'terminology' && globalPackage.value
        ? 'Entscheidungen gespeichert. Bitte die Aktivierung der Terminologie erneut starten.'
        : 'Entscheidungen gespeichert. Bitte prüfen Sie die offenen Nachbearbeitungen.'
      vocabulary.reload()
    }
    await load()
  } catch (cause) {
    error.value = message(cause, 'Änderungen konnten nicht bestätigt werden. Bitte neu laden und erneut prüfen.')
    active.value = null
    previews.value = []
    previewError.value = 'Bitte die Konfliktliste neu laden.'
  } finally {
    busy.value = false
  }
}

function startEdit(row: ReviewEntry) {
  target.value = notice.value = error.value = ''
  editing.value = row
}
async function saveEdit() {
  if (busy.value || !editing.value || !target.value) return
  busy.value = true
  try {
    await correctEntry(editing.value, target.value)
    notice.value = 'Korrektur gespeichert.'
    await load()
  } catch (cause) {
    error.value = message(cause, 'Korrektur konnte nicht bestätigt werden. Bitte neu laden.')
    editing.value = null
  } finally {
    busy.value = false
  }
}
</script>
