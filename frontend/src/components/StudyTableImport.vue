<template>
  <section
    class="card mb-4"
    aria-labelledby="table-import-title"
  >
    <div class="card-body">
      <h2
        id="table-import-title"
        class="h5"
      >
        Studientabelle importieren
      </h2>
      <p v-if="!cohort">Bitte zuerst eine gespeicherte Kohorte auswählen oder anlegen.</p>
      <template v-else>
        <p>
          Import in die ausgewählte Kohorte. Vollständiger Name, Geburtsdatum und Untersuchungsdatum
          sind erforderlich. Bei einer neuen Excel-Datei zuerst Paket und Zentrum wählen,
          die Datei öffnen und „Zuordnung aus der Tabelle erstellen“ aufklappen.
          Arbeitsblatt und Kopfzeile prüfen, Vorschläge bestätigen und die Zuordnung speichern.
          Für weitere Dateien mit gleichen Spalten die gespeicherte Zuordnung auswählen.
        </p>
        <label
          for="table-package"
          class="form-label"
          >Terminologiepaket der Kohorte</label
        >
        <select
          id="table-package"
          v-model="package_key"
          class="form-select mb-2"
          :disabled="busy"
          @change="change_package"
        >
          <option value="">Paket auswählen</option>
          <option
            v-for="item in options.packages"
            :key="`${item.knowledgeBaseModule}@${item.knowledgeBaseVersion}`"
            :value="`${item.knowledgeBaseModule}@${item.knowledgeBaseVersion}`"
          >
            {{ item.knowledgeBaseModule }} {{ item.knowledgeBaseVersion }}
          </option>
        </select>
        <p
          v-if="!options.packages.length"
          role="status"
        >
          Bitte zuerst die Terminologieanforderungen der Kohorte speichern.
        </p>
        <label
          for="table-mapping"
          class="form-label"
          >Spaltenzuordnung</label
        >
        <select
          id="table-mapping"
          v-model="mapping_id"
          class="form-select mb-2"
          :disabled="busy"
          @change="load_mapping"
        >
          <option value="">Zuordnung auswählen oder unten aus der Tabelle erstellen</option>
          <option
            v-for="mapping in options.mappings"
            :key="mapping.id"
            :value="mapping.id"
          >
            {{ mapping.name }}
          </option>
        </select>
        <details class="mb-3">
          <summary>YAML-Zuordnung erstellen oder ansehen</summary>
          <button
            class="btn btn-outline-secondary mt-2 d-block"
            :disabled="busy || !options.template"
            @click="new_mapping"
          >
            Neue Zuordnung aus Vorlage
          </button>
          <label
            for="mapping-upload"
            class="form-label mt-2"
            >Vorhandene YAML-Datei laden</label
          >
          <input
            id="mapping-upload"
            class="form-control"
            type="file"
            accept=".yml,.yaml"
            :disabled="busy"
            @change="read_yaml"
          />
          <label
            for="mapping-yaml"
            class="form-label mt-2"
            >YAML-Zuordnung</label
          >
          <textarea
            id="mapping-yaml"
            v-model="mapping_yaml"
            rows="12"
            class="form-control font-monospace"
            :disabled="busy"
            @input="mapping_id = ''"
          />
          <p class="form-text">
            Änderungen benötigen eine neue mapping_id. Die YAML-Datei enthält Spaltennamen und
            Regeln, keine Patientenwerte.
          </p>
          <button
            class="btn btn-outline-primary"
            :disabled="busy || !mapping_yaml.trim()"
            @click="save_mapping"
          >
            Zuordnung speichern
          </button>
        </details>
        <label
          for="table-center"
          class="form-label"
          >Zentrum</label
        >
        <select
          id="table-center"
          v-model="center_id"
          class="form-select mb-2"
          :disabled="busy"
        >
          <option value="">Zentrum auswählen</option>
          <option
            v-for="center in options.centers"
            :key="center.id"
            :value="String(center.id)"
          >
            {{ center.name }}
          </option>
        </select>
        <FileDropInput
          input-id="table-upload"
          label="CSV- oder Excel-Tabelle"
          accept=".csv,.xlsx,.xls"
          :disabled="busy"
          :selected-files="source_file ? [source_file] : []"
          @selected="select_table"
        />
        <StudyTableMappingAssistant
          :file="package_identity ? source_file : null"
          :cohort-id="cohort"
          :knowledge-base="package_identity"
          @edited="clear_mapping"
          @saved="assisted_mapping_saved"
        />
        <div class="d-flex gap-2">
          <button
            class="btn btn-outline-primary"
            :disabled="busy || !selection"
            data-test="validate-table"
            @click="run_import('validate')"
          >
            Tabelle prüfen
          </button>
          <button
            class="btn btn-primary"
            :disabled="busy || !selection || !validated"
            data-test="import-table"
            @click="run_import('import')"
          >
            In Kohorte importieren
          </button>
        </div>
        <p
          v-if="busy"
          role="status"
          class="mt-2"
        >
          Tabelle wird verarbeitet …
        </p>
        <p
          v-if="result"
          role="status"
          class="alert alert-success mt-3"
        >
          {{ completed ? 'Import abgeschlossen.' : 'Prüfung erfolgreich; noch nicht gespeichert.' }}
          {{ result.rows }} Zeilen, {{ result.created }} neue und {{ result.replayed }} bereits
          importierte Einträge. {{ result.videos }} Videos und {{ result.reports }} Berichte
          zugeordnet. {{ result.eligibleExaminations }}
          {{ result.eligibleExaminations === 1 ? 'Untersuchung erfüllt' : 'Untersuchungen erfüllen' }}
          die Kohortenkriterien.
        </p>
      </template>
      <ul
        v-if="warnings.length"
        role="alert"
        class="alert alert-warning mt-3"
      >
        <li
          v-for="warning in warnings"
          :key="warning"
        >
          {{ warning }}
        </li>
      </ul>
      <p
        v-if="error"
        role="alert"
        class="alert alert-danger mt-3"
      >
        {{ error }}
      </p>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { isAxiosError } from 'axios'
import StudyTableMappingAssistant from '@/components/StudyTableMappingAssistant.vue'
import FileDropInput from '@/components/FileDropInput.vue'
import {
  import_study_table,
  list_table_mappings,
  read_table_mapping,
  save_table_mapping,
  type TableImportOptions,
  type TableImportResult
} from '@/api/tableImportApi'

const props = defineProps<{ cohort: number | null }>()
const emit = defineEmits<{ imported: [] }>()
const options = ref<TableImportOptions>({ template: '', mappings: [], centers: [], packages: [] })
const package_key = ref('')
const package_identity = computed(() =>
  options.value.packages.find(
    (item) => `${item.knowledgeBaseModule}@${item.knowledgeBaseVersion}` === package_key.value
  )
)
const mapping_id = ref('')
const center_id = ref('')
const mapping_yaml = ref('')
const source_file = ref<File | null>(null)
const busy = ref(false)
defineExpose({ busy })
const validated = ref(false)
const completed = ref(false)
const result = ref<TableImportResult | null>(null)
const error = ref('')
const warnings = ref<string[]>([])
const selection = computed(() => {
  const cohort = props.cohort
  const file = source_file.value
  const knowledge_base = package_identity.value
  if (!cohort || !file || !knowledge_base || !center_id.value) return null
  if (!options.value.mappings.some((item) => item.id === mapping_id.value)) return null
  return { cohort, file, knowledge_base, mapping: mapping_id.value, center: Number(center_id.value) }
})

watch([() => props.cohort, mapping_id, center_id, source_file, package_key], () => {
  validated.value = false
  result.value = null
  warnings.value = []
  error.value = ''
})

function show_error(cause: unknown): void {
  warnings.value = isAxiosError<{ warnings?: string[] }>(cause)
    ? (cause.response?.data.warnings ?? [])
    : []
  error.value = isAxiosError<{ detail?: string }>(cause)
    ? (cause.response?.data.detail ?? 'Import fehlgeschlagen.')
    : 'Datei konnte nicht verarbeitet werden.'
}

let options_request = 0
async function refresh_options(): Promise<void> {
  const request = ++options_request
  try {
    const response = await list_table_mappings(props.cohort, package_identity.value)
    if (request !== options_request) return
    options.value = response
    if (options.value.packages.length === 1) {
      const item = options.value.packages[0]
      package_key.value = `${item.knowledgeBaseModule}@${item.knowledgeBaseVersion}`
    }
  } catch (cause) {
    if (request === options_request) show_error(cause)
  }
}

function clear_mapping(): void {
  mapping_id.value = ''
  mapping_yaml.value = ''
}

function change_package(): Promise<void> {
  clear_mapping()
  options.value = { ...options.value, mappings: [], template: '' }
  return refresh_options()
}

async function load_mapping(): Promise<void> {
  const id = mapping_id.value
  mapping_yaml.value = ''
  if (!id) return
  try {
    const yaml = await read_table_mapping(id)
    if (id === mapping_id.value) mapping_yaml.value = yaml
  } catch (cause) {
    show_error(cause)
  }
}

async function new_mapping(): Promise<void> {
  busy.value = true
  error.value = ''
  try {
    await refresh_options()
    mapping_id.value = ''
    mapping_yaml.value = options.value.template
  } catch (cause) {
    show_error(cause)
  } finally {
    busy.value = false
  }
}

async function read_yaml(event: Event): Promise<void> {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (!file) return
  if (file.size > 1_048_576) {
    error.value = 'Die YAML-Datei darf höchstens 1 MiB groß sein.'
    return
  }
  busy.value = true
  clear_mapping()
  try {
    mapping_yaml.value = await file.text()
  } catch (cause) {
    show_error(cause)
  } finally {
    busy.value = false
  }
}

function select_table(files: File[]): void {
  if (!busy.value) source_file.value = files[0] ?? null
}

async function save_mapping(): Promise<void> {
  busy.value = true
  error.value = ''
  try {
    const saved = await save_table_mapping(mapping_yaml.value)
    await refresh_options()
    mapping_id.value = saved.id
  } catch (cause) {
    show_error(cause)
  } finally {
    busy.value = false
  }
}

async function assisted_mapping_saved(id: string): Promise<void> {
  mapping_id.value = id
  await refresh_options()
  if (mapping_id.value === id) await load_mapping()
}

async function run_import(mode: 'validate' | 'import'): Promise<void> {
  const selected = selection.value
  if (!selected || busy.value || (mode === 'import' && !validated.value)) return
  busy.value = true
  error.value = ''
  result.value = null
  try {
    const response = await import_study_table(
      selected.cohort,
      selected.mapping,
      selected.center,
      selected.file,
      mode,
      selected.knowledge_base
    )
    if (selected !== selection.value) return
    result.value = response
    warnings.value = response.warnings
    completed.value = mode === 'import'
    validated.value = mode === 'validate'
    if (completed.value) emit('imported')
  } catch (cause) {
    if (selected !== selection.value) return
    validated.value = false
    show_error(cause)
  } finally {
    busy.value = false
  }
}

watch(
  () => props.cohort,
  async () => {
    package_key.value = ''
    options.value = { ...options.value, packages: [] }
    await change_package()
  }
)
onMounted(refresh_options)
</script>
