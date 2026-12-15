<template>
  <details
    class="mb-3"
    data-test="table-mapping-assistant"
  >
    <summary>Zuordnung aus der Tabelle erstellen</summary>
    <p
      v-if="!file"
      class="small mt-2 mb-0"
    >
      Zuerst oben eine CSV- oder Excel-Tabelle auswählen. Hier können Sie dann Spalten und Werte
      den Begriffen der Wissensbasis zuordnen.
    </p>
    <p v-else-if="choices.error" class="alert alert-danger" role="alert">
      {{ choices.error }}
      <button type="button" class="btn btn-link" @click="choices.load()">Erneut laden</button>
    </p>
    <p v-else-if="!choices.ready" role="status">Auswahllisten werden geladen …</p>
    <template v-else>
      <p class="small mt-2">
        Die Tabelle wird nur gelesen, nicht gespeichert. Werte werden nur aus Spalten gelesen, die
        Sie Geschlecht, Untersuchung, Befund oder Klassifikation zuordnen.
      </p>
      <div
        class="row g-2 mb-2"
        @input="emit('edited')"
      >
        <div
          v-if="isCsv"
          class="col-sm-4"
        >
          <label
            for="mapping-delimiter"
            class="form-label"
            >Trennzeichen</label
          >
          <select
            id="mapping-delimiter"
            v-model="source.delimiter"
            class="form-select"
            :disabled="busy"
          >
            <StudyVocabularyOptions :options="choices.options('delimiter')" />
          </select>
        </div>
        <div
          v-if="isCsv"
          class="col-sm-4"
        >
          <label
            for="mapping-encoding"
            class="form-label"
            >Zeichenkodierung</label
          >
          <select
            id="mapping-encoding"
            v-model="source.encoding"
            class="form-select"
            :disabled="busy"
          >
            <StudyVocabularyOptions :options="choices.options('encoding')" />
          </select>
        </div>
        <div
          v-if="sheets.length"
          class="col-sm-4"
        >
          <label
            for="mapping-sheet"
            class="form-label"
            >Arbeitsblatt</label
          >
          <select
            id="mapping-sheet"
            v-model="source.sheet"
            class="form-select"
            :disabled="busy"
          >
            <option :value="null">Arbeitsblatt wählen</option>
            <option
              v-for="sheet in sheets"
              :key="sheet"
              :value="sheet"
            >
              {{ sheet }}
            </option>
          </select>
        </div>
        <div class="col-sm-4">
          <label
            for="mapping-header-row"
            class="form-label"
            >Kopfzeile</label
          >
          <input
            id="mapping-header-row"
            v-model.number="source.headerRow"
            class="form-control"
            type="number"
            min="1"
            max="100"
            :disabled="busy"
          />
        </div>
      </div>
      <p v-if="!validSource" role="alert">Bitte Trennzeichen und Zeichenkodierung für diese Studie wählen.</p>
      <button
        class="btn btn-outline-secondary mb-3"
        :disabled="busy || !validSource"
        data-test="read-columns"
        @click="read_columns"
      >
        Spalten einlesen
      </button>
      <p
        v-if="inspection?.sheetRequired"
        role="status"
      >
        Die Arbeitsmappe enthält mehrere Arbeitsblätter. Bitte eines wählen und Spalten erneut
        einlesen.
      </p>

      <template v-if="inspection && !inspection.sheetRequired">
        <p class="small">
          {{ inspection.columns.length }} Spalten, {{ inspection.rowCount }} Datenzeilen. Begriffe
          aus {{ inspection.vocabulary.knowledgeBase.knowledgeBaseModule }}
          {{ inspection.vocabulary.knowledgeBase.knowledgeBaseVersion }}.
        </p>
        <p
          v-if="prefill"
          class="small"
          role="status"
          data-test="mapping-prefill"
        >
          {{
            prefilled.length
              ? `Vorbelegt: ${prefilled.join(', ')}.`
              : 'Keine Spalte anhand der Kopfzeile erkannt.'
          }}
          <template v-if="DETECTION_NOTES[prefill.patientLineDetection]">
            {{ DETECTION_NOTES[prefill.patientLineDetection]
            }}{{ prefill.patientLineColumn ? ` („${prefill.patientLineColumn}“)` : '' }}.
          </template>
          Bitte alle Vorbelegungen prüfen.
        </p>
        <label
          for="mapping-name"
          class="form-label"
          >Name der Zuordnung</label
        >
        <input
          id="mapping-name"
          v-model="draft.name"
          class="form-control mb-3"
          type="text"
          maxlength="255"
          :disabled="busy"
        />

        <h3 class="h6">Identität und Untersuchung</h3>
        <div
          v-for="field in IDENTITY_FIELDS"
          :key="field"
          class="row g-2 mb-2 align-items-end"
        >
          <div class="col-sm-6">
            <label
              :for="`mapping-${field}`"
              class="form-label"
              >{{ FIELD_LABELS[field] }}</label
            >
            <select
              :id="`mapping-${field}`"
              v-model="draft.identity[field].column"
              class="form-select"
              :disabled="busy"
            >
              <option value="">Spalte wählen</option>
              <option
                v-for="name in inspection.columns"
                :key="name"
                :value="name"
              >
                {{ name }}
              </option>
            </select>
          </div>
          <div
            v-if="PATIENT_LINE_FIELDS.has(field)"
            class="col-sm-6 form-check ms-2"
          >
            <input
              :id="`mapping-${field}-spacy`"
              v-model="draft.identity[field].extractor"
              class="form-check-input"
              type="checkbox"
              :disabled="busy"
            />
            <label
              :for="`mapping-${field}-spacy`"
              class="form-check-label"
              >Aus Patientenzeile erkennen (spaCy)</label
            >
          </div>
          <div
            v-if="DATE_FIELDS.has(field) && !draft.identity[field].extractor"
            class="col-sm-6"
          >
            <label
              :for="`mapping-${field}-format`"
              class="form-label"
              >Datumsformat</label
            >
            <select
              :id="`mapping-${field}-format`"
              v-model="draft.identity[field].dateFormat"
              class="form-select"
              :disabled="busy"
            >
              <option value="">ISO (JJJJ-MM-TT) oder Excel-Datum</option>
              <StudyVocabularyOptions :options="choices.options('date_format')" />
            </select>
          </div>
        </div>
        <div class="row g-2 mb-2">
          <div class="col-sm-6">
            <label
              for="mapping-gender"
              class="form-label"
              >{{ FIELD_LABELS.gender }}</label
            >
            <select
              id="mapping-gender"
              :value="draft.gender.column"
              class="form-select"
              :disabled="busy"
              @change="set_column(draft.gender, ($event.target as HTMLSelectElement).value)"
            >
              <option value="">Spalte wählen</option>
              <option
                v-for="name in inspection.columns"
                :key="name"
                :value="name"
              >
                {{ name }}
              </option>
            </select>
          </div>
          <div class="col-sm-6 form-check ms-2 align-self-end">
            <input
              id="mapping-gender-spacy"
              v-model="draft.gender.extractor"
              class="form-check-input"
              type="checkbox"
              :disabled="busy"
              @change="draft.gender.values = {}"
            />
            <label
              for="mapping-gender-spacy"
              class="form-check-label"
              >Aus dem Vornamen der Patientenzeile schätzen (spaCy)</label
            >
          </div>
        </div>
        <fieldset class="mb-3">
          <legend class="form-label fs-6 mb-1">{{ FIELD_LABELS.examination }}</legend>
          <div class="row g-2">
            <div class="col-sm-4">
              <select
                id="mapping-examination-mode"
                v-model="draft.examination.mode"
                class="form-select"
                aria-label="Herkunft der Untersuchung"
                :disabled="busy"
              >
                <StudyVocabularyOptions :options="choices.options('mapping_source')" />
              </select>
            </div>
            <div class="col-sm-8">
              <select
                v-if="draft.examination.mode === 'constant'"
                id="mapping-examination"
                v-model="draft.examination.value"
                class="form-select"
                aria-label="Untersuchung"
                :disabled="busy"
              >
                <option value="">Untersuchung wählen</option>
                <option
                  v-for="term in terminologyOptions(
                    inspection.vocabulary,
                    'Examination',
                    examinationChoices(inspection.vocabulary)
                  )"
                  :key="term.name"
                  :value="term.name"
                >
                  {{ option_label(term) }}
                </option>
              </select>
              <select
                v-else
                id="mapping-examination-column"
                :value="draft.examination.column"
                class="form-select"
                aria-label="Spalte der Untersuchung"
                :disabled="busy"
                @change="set_column(draft.examination, ($event.target as HTMLSelectElement).value)"
              >
                <option value="">Spalte wählen</option>
                <option
                  v-for="name in inspection.columns"
                  :key="name"
                  :value="name"
                >
                  {{ name }}
                </option>
              </select>
            </div>
          </div>
        </fieldset>

        <h3 class="h6">Befunde</h3>
        <div
          v-for="(finding, index) in draft.findings"
          :key="index"
          class="border rounded p-2 mb-2"
          :data-test="`mapping-finding-${String(index)}`"
        >
          <div class="row g-2 align-items-end">
            <div class="col-sm-3">
              <label
                :for="`mapping-finding-key-${String(index)}`"
                class="form-label"
                >Gruppe</label
              >
              <input
                :id="`mapping-finding-key-${String(index)}`"
                v-model="finding.key"
                class="form-control"
                type="text"
                :disabled="busy"
              />
            </div>
            <div class="col-sm-3">
              <select
                v-model="finding.mode"
                class="form-select"
                aria-label="Herkunft des Befunds"
                :disabled="busy"
              >
                <StudyVocabularyOptions :options="choices.options('mapping_source')" />
              </select>
            </div>
            <div class="col-sm-4">
              <select
                v-if="finding.mode === 'constant'"
                v-model="finding.value"
                class="form-select"
                aria-label="Befund"
                :disabled="busy"
              >
                <option value="">Befund wählen</option>
                <option
                  v-for="term in terminologyOptions(
                    inspection.vocabulary,
                    'Finding',
                    findingChoices(draft, inspection.vocabulary)
                  )"
                  :key="term.name"
                  :value="term.name"
                >
                  {{ option_label(term) }}
                </option>
              </select>
              <select
                v-else
                :value="finding.column"
                class="form-select"
                aria-label="Spalte des Befunds"
                :data-test="`mapping-finding-column-${String(index)}`"
                :disabled="busy"
                @change="set_column(finding, ($event.target as HTMLSelectElement).value)"
              >
                <option value="">Spalte wählen</option>
                <option
                  v-for="name in inspection.columns"
                  :key="name"
                  :value="name"
                >
                  {{ name }}
                </option>
              </select>
            </div>
            <div class="col-sm-2">
              <button
                class="btn btn-outline-danger w-100"
                :disabled="busy"
                @click="draft.findings.splice(index, 1)"
              >
                Entfernen
              </button>
            </div>
          </div>
          <div
            v-for="(item, itemIndex) in finding.classifications"
            :key="itemIndex"
            class="row g-2 mt-1 ms-2"
          >
            <div class="col-sm-5">
              <select
                v-model="item.classification"
                class="form-select"
                aria-label="Klassifikation"
                :disabled="busy"
                @change="item.values = {}"
              >
                <option value="">Klassifikation wählen</option>
                <option
                  v-for="term in terminologyOptions(
                    inspection.vocabulary,
                    'Classification',
                    classificationChoices(finding, inspection.vocabulary)
                  )"
                  :key="term.name"
                  :value="term.name"
                >
                  {{ option_label(term) }}
                </option>
              </select>
            </div>
            <div class="col-sm-5">
              <select
                :value="item.column"
                class="form-select"
                aria-label="Spalte der Klassifikation"
                :disabled="busy"
                @change="set_column(item, ($event.target as HTMLSelectElement).value)"
              >
                <option value="">Spalte wählen</option>
                <option
                  v-for="name in inspection.columns"
                  :key="name"
                  :value="name"
                >
                  {{ name }}
                </option>
              </select>
            </div>
            <div class="col-sm-2">
              <button
                class="btn btn-outline-danger w-100"
                :disabled="busy"
                @click="finding.classifications.splice(itemIndex, 1)"
              >
                Entfernen
              </button>
            </div>
          </div>
          <button
            class="btn btn-link btn-sm"
            :disabled="busy"
            @click="finding.classifications.push({ classification: '', column: '', values: {} })"
          >
            Klassifikation hinzufügen
          </button>
        </div>
        <button
          class="btn btn-outline-secondary btn-sm mb-3"
          :disabled="busy"
          data-test="add-finding"
          @click="draft.findings.push(newFinding(draft.findings))"
        >
          Befund hinzufügen
        </button>

        <div class="mb-3">
          <button
            class="btn btn-outline-secondary"
            :disabled="busy || !valueColumns(draft).length"
            data-test="read-values"
            @click="read_values"
          >
            Werte einlesen
          </button>
        </div>
        <p
          v-if="value_targets.length"
          class="small text-muted"
        >
          Eindeutige Begriffe und Aliasse aus dem gewählten Terminologiepaket werden vorbelegt.
          Prüfen Sie die Vorschläge und wählen Sie bei mehrdeutigen Werten den passenden Begriff.
        </p>
        <section
          v-for="target in value_targets"
          :key="target.key"
          class="mb-3"
          :data-test="`value-map-${target.key}`"
        >
          <h4 class="h6">{{ target.label }} – Spalte „{{ target.mapped.column }}“</h4>
          <table class="table table-sm align-middle">
            <thead>
              <tr>
                <th scope="col">Wert in der Tabelle</th>
                <th scope="col">Begriff der Wissensbasis</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="value in target.read.values"
                :key="value"
              >
                <td>
                  <code>{{ value }}</code>
                </td>
                <td>
                  <select
                    v-model="target.mapped.values[value]"
                    class="form-select form-select-sm"
                    :aria-label="`Begriff für ${value}`"
                    :disabled="busy"
                  >
                    <option value="">Nicht zugeordnet</option>
                    <option
                      v-for="term in target.options"
                      :key="term.name"
                      :value="term.name"
                    >
                      {{ target.key === 'gender' ? term.label : option_label(term) }}
                    </option>
                  </select>
                </td>
              </tr>
            </tbody>
          </table>
        </section>

        <ul
          v-if="problems.errors.length || problems.warnings.length"
          class="small"
          data-test="mapping-problems"
        >
          <li
            v-for="message in problems.errors"
            :key="message"
          >
            {{ message }}
          </li>
          <li
            v-for="message in problems.warnings"
            :key="message"
            class="text-warning-emphasis"
          >
            {{ message }}
          </li>
        </ul>
        <button
          class="btn btn-outline-primary"
          :disabled="busy || problems.errors.length > 0"
          data-test="save-assisted-mapping"
          @click="save"
        >
          Zuordnung speichern
        </button>
      </template>
    </template>
    <p
      v-if="error"
      role="alert"
      class="alert alert-danger mt-3"
    >
      {{ error }}
    </p>
  </details>
</template>

<script setup lang="ts">
import StudyVocabularyOptions from '@/components/StudyVocabularyOptions.vue'
import { useScopedStudyVocabulary, useStudyVocabularyStore } from '@/stores/studyVocabularyStore'
import { computed, reactive, ref, watch } from 'vue'
import { isAxiosError } from 'axios'
import { v4 as uuidv4 } from 'uuid'
import {
  inspect_table,
  save_table_mapping,
  type TableColumnValues,
  type TableInspection,
  type TablePrefill,
  type TableSourceSettings,
  type TableVocabularyTerm
} from '@/api/tableImportApi'
import {
  DATE_FIELDS,
  FIELD_LABELS,
  IDENTITY_FIELDS,
  PATIENT_LINE_FIELDS,
  applyPrefill,
  choiceOptions,
  classificationChoices,
  draftProblems,
  emptyDraft,
  examinationChoices,
  findingChoices,
  genderSpellings,
  inspectedValues,
  mappingDocument,
  matchValues,
  newFinding,
  terminologyOptions,
  terminologySpellings,
  valueColumns,
  type MappedColumn
} from '@/components/studyTableMapping'

const props = defineProps<{
  file: File | null
  cohortId?: number | null
  knowledgeBase?: import('@/api/tableImportApi').TableMappingVocabulary['knowledgeBase']
}>()
const emit = defineEmits<{ saved: [id: string]; edited: [] }>()

// The import page can select a different cohort from the active study.
const active = useStudyVocabularyStore()
const localId = computed(() => props.cohortId !== active.cohortId ? props.cohortId : undefined)
const local = reactive(useScopedStudyVocabulary(localId))
const choices = computed(() => localId.value != null ? local : active)
watch(choices, (current) => { void current.load() }, { immediate: true })

const source = reactive<TableSourceSettings>({
  delimiter: ';',
  encoding: 'utf-8-sig',
  sheet: null,
  headerRow: 1
})
const draft = reactive(emptyDraft())
const inspection = ref<TableInspection | null>(null)
const prefill = ref<TablePrefill | null>(null)
const prefilled = ref<string[]>([])
const sheets = ref<string[]>([])
const busy = ref(false)
const error = ref('')
const isCsv = computed(() => props.file?.name.toLowerCase().endsWith('.csv') ?? false)
const validSource = computed(() => !isCsv.value || Boolean(
  choices.value.resolve('delimiter', source.delimiter) && choices.value.resolve('encoding', source.encoding)
))
let contextRevision = 0

function resetInspection(name = ''): void {
  contextRevision += 1
  busy.value = false
  inspection.value = null
  prefill.value = null
  prefilled.value = []
  error.value = ''
  Object.assign(draft, emptyDraft(), { name })
}

watch(
  [
    () => props.file,
    () => props.cohortId,
    () => props.knowledgeBase?.knowledgeBaseModule,
    () => props.knowledgeBase?.knowledgeBaseVersion
  ],
  () => {
    sheets.value = []
    source.sheet = null
    resetInspection()
  },
  { flush: 'sync' }
)

// A new file resets the draft without changing a reusable saved mapping.
watch(draft, () => {
  if (inspection.value) emit('edited')
})

// Headers and values read under other source settings no longer apply.
watch(
  () => ({ ...source }),
  () => {
    resetInspection(draft.name)
  },
  { flush: 'sync' }
)

function show_error(cause: unknown): void {
  error.value = isAxiosError<{ detail?: string }>(cause)
    ? (cause.response?.data.detail ?? 'Tabelle konnte nicht gelesen werden.')
    : 'Tabelle konnte nicht gelesen werden.'
}

const DETECTION_NOTES: Record<TablePrefill['patientLineDetection'], string> = {
  found: 'Patientenzeile per spaCy erkannt',
  not_found: 'Keine Patientenzeile erkannt',
  not_needed: '',
  unavailable: 'Erkennung der Patientenzeile nicht verfügbar (spaCy-Modell fehlt)'
}

/** A new column invalidates the value map read for the previous one. */
function set_column(target: MappedColumn, column: string): void {
  target.column = column
  target.values = {}
}

interface ValueTarget {
  key: string
  label: string
  mapped: MappedColumn
  read: TableColumnValues
  identifiers: string[]
  kind?: TableVocabularyTerm['kind']
}

function option_label(term: { name: string; label: string }): string {
  return term.name === term.label ? term.name : `${term.label} (${term.name})`
}

const value_targets = computed(() => {
  const current = inspection.value
  if (!current) return []
  const vocabulary = current.vocabulary
  const candidates: Omit<ValueTarget, 'read'>[] = draft.gender.extractor
    ? []
    : [
        {
          key: 'gender',
          label: FIELD_LABELS.gender,
          mapped: draft.gender,
          identifiers: choices.value.options('gender')
            .map(({ value }) => value)
            .filter((name) => vocabulary.genders.includes(name))
        }
      ]
  if (draft.examination.mode === 'column') {
    candidates.push({
      key: 'examination',
      label: FIELD_LABELS.examination,
      mapped: draft.examination,
      kind: 'Examination',
      identifiers: examinationChoices(vocabulary)
    })
  }
  draft.findings.forEach((finding, index) => {
    if (finding.mode === 'column') {
      candidates.push({
        key: `finding-${String(index)}`,
        label: `Befund ${finding.key}`,
        mapped: finding,
        kind: 'Finding',
        identifiers: findingChoices(draft, vocabulary)
      })
    }
    finding.classifications.forEach((item, itemIndex) => {
      candidates.push({
        key: `finding-${String(index)}-${String(itemIndex)}`,
        label: `Befund ${finding.key}, ${item.classification || 'Klassifikation'}`,
        mapped: item,
        kind: 'ClassificationChoice',
        identifiers: choiceOptions(item.classification, vocabulary)
      })
    })
  })
  return candidates.flatMap((candidate) => {
    const read = candidate.mapped.column
      ? inspectedValues(current, candidate.mapped.column)
      : undefined
    if (!read) return []
    const terms = candidate.kind
      ? terminologyOptions(vocabulary, candidate.kind, candidate.identifiers)
      : []
    const options = candidate.kind
      ? terms
      : candidate.identifiers.map((name) => ({ name, label: choices.value.label('gender', name) }))
    return [{ ...candidate, read, terms, options }]
  })
})

const problems = computed(() => draftProblems(draft, inspection.value))

async function read_columns(): Promise<void> {
  if (!props.file || busy.value || !validSource.value) return
  const revision = contextRevision
  busy.value = true
  error.value = ''
  try {
    const result = await inspect_table(props.file, { ...source }, [], true, {
      cohortId: props.cohortId,
      knowledgeBase: props.knowledgeBase
    })
    if (revision !== contextRevision) return
    inspection.value = result
    sheets.value = result.sheets
    if (result.prefill) {
      prefill.value = result.prefill
      prefilled.value = applyPrefill(draft, prefill.value)
    }
  } catch (cause) {
    if (revision !== contextRevision) return
    inspection.value = null
    show_error(cause)
  } finally {
    if (revision === contextRevision) busy.value = false
  }
}

async function read_values(): Promise<void> {
  if (!props.file || busy.value) return
  const revision = contextRevision
  busy.value = true
  error.value = ''
  try {
    const result = await inspect_table(props.file, { ...source }, valueColumns(draft), false, {
      cohortId: props.cohortId,
      knowledgeBase: props.knowledgeBase
    })
    if (revision !== contextRevision) return
    inspection.value = result
    const gender = genderSpellings(prefill.value)
    for (const target of value_targets.value) {
      target.mapped.values = matchValues(
        target.read.values,
        target.identifiers,
        target.mapped.values,
        target.key === 'gender' ? gender : terminologySpellings(target.terms)
      )
    }
  } catch (cause) {
    if (revision === contextRevision) show_error(cause)
  } finally {
    if (revision === contextRevision) busy.value = false
  }
}

async function save(): Promise<void> {
  const current = inspection.value
  if (!current || busy.value || problems.value.errors.length) return
  const revision = contextRevision
  busy.value = true
  error.value = ''
  try {
    const document = mappingDocument(draft, { ...source }, current.vocabulary, uuidv4())
    const saved = await save_table_mapping(JSON.stringify(document, null, 2))
    if (revision === contextRevision) emit('saved', saved.id)
  } catch (cause) {
    if (revision === contextRevision) show_error(cause)
  } finally {
    if (revision === contextRevision) busy.value = false
  }
}
</script>
