<template>
  <main class="container-fluid py-4 d-flex flex-column gap-3">
    <div class="d-flex flex-wrap justify-content-between align-items-center gap-2">
      <h1 class="h4 mb-0">Berichtsverwaltung</h1>
      <nav
        class="d-flex gap-3"
        aria-label="Berichtswerkzeuge"
      >
        <RouterLink to="/berichtsvorlagen">Berichtsvorlagen</RouterLink>
        <RouterLink to="/reporting">Bericht erstellen</RouterLink>
      </nav>
    </div>

    <section class="card shadow-sm p-3">
      <h2 class="h5">Terminologie importieren</h2>
      <p>
        Wählen Sie einen oder mehrere Paketordner oder ZIP-Dateien aus lokalem oder eingebundenem
        Cloud-Speicher.
      </p>
      <input
        ref="folder"
        type="file"
        class="visually-hidden"
        webkitdirectory
        directory
        multiple
        aria-label="Paketordner"
        @change="importSelection"
      />
      <input
        ref="zip"
        type="file"
        class="visually-hidden"
        accept=".zip,application/zip"
        multiple
        aria-label="ZIP-Dateien"
        @change="importSelection"
      />
      <div class="d-flex flex-wrap gap-2">
        <button
          type="button"
          class="btn btn-outline-primary"
          :disabled="busy"
          @click="folder?.click()"
        >
          Paketordner auswählen
        </button>
        <button
          type="button"
          class="btn btn-outline-primary"
          :disabled="busy"
          @click="zip?.click()"
        >
          ZIP-Dateien auswählen
        </button>
      </div>
      <TerminologyDownload
        :disabled="busy"
        @downloaded="importPackages([$event])"
      />
      <p
        v-if="importing"
        role="status"
      >
        Terminologie wird importiert…
      </p>
      <p
        v-else-if="message"
        :role="failed ? 'alert' : 'status'"
        :class="{ 'text-danger': failed }"
      >
        {{ message }}
      </p>
      <RouterLink to="/einstellungen">Terminologie aktivieren</RouterLink>
    </section>

    <section class="card shadow-sm p-3">
      <h2 class="h5">Bericht importieren</h2>
      <ReportImportPanel />
    </section>

    <section class="card shadow-sm p-3">
      <h2 class="h5">Befund-Tags verwalten</h2>
      <p>Tags helfen bei der Suche im Befundkatalog. Sie ändern keinen Patientenbericht.</p>
      <fieldset
        :disabled="busy"
        class="d-grid gap-2"
      >
        <StudyTerminologySelect
          v-model="identity"
          label="Terminologie"
          optional
        >
          <small>Wählen Sie die Version für den Befundkatalog.</small>
        </StudyTerminologySelect>
        <label
          >Untersuchung
          <select
            id="tag-examination"
            v-model="examinationId"
            class="form-select"
            :disabled="!bundle || examinations.loading"
          >
            <option :value="null">Untersuchung auswählen</option>
            <option
              v-for="exam in examinations.examinationsDropdown"
              :key="exam.id"
              :value="exam.id"
            >
              {{ exam.displayName }}
            </option>
          </select>
        </label>
        <p
          v-if="examinations.error || catalogError"
          role="alert"
          class="text-danger"
        >
          {{ examinations.error || catalogError }}
        </p>
        <p
          v-else-if="loading"
          role="status"
        >
          Befunde werden geladen…
        </p>
        <p
          v-else-if="bundle && examinationId && !catalog.length"
          role="status"
        >
          Keine Befunde für diese Untersuchung verfügbar.
        </p>
        <label v-if="catalog.length"
          >Befund
          <select
            id="tag-finding"
            v-model="findingId"
            class="form-select"
          >
            <option :value="null">Befund auswählen</option>
            <option
              v-for="entry in catalog"
              :key="entry.id"
              :value="entry.id"
            >
              {{ getFindingDisplayName(entry) }}
            </option>
          </select>
        </label>
        <form
          v-if="finding?.tagAssignments"
          @submit.prevent="assignTag"
        >
          <ul
            v-if="finding.tagAssignments.length"
            aria-label="Befund-Tags"
          >
            <li
              v-for="tag in finding.tagAssignments"
              :key="tag.source + ':' + tag.name"
            >
              {{ tag.name }} ({{ tag.source === 'human' ? 'manuell' : 'System' }})
            </li>
          </ul>
          <label for="finding-definition-tag">Tag für diesen Katalogbefund</label>
          <input
            id="finding-definition-tag"
            v-model.trim="tagName"
            list="catalog-tag-suggestions"
            class="form-control"
            maxlength="100"
            required
          />
          <datalist id="catalog-tag-suggestions">
            <option
              v-for="tag in catalogTags"
              :key="tag"
              :value="tag"
            />
          </datalist>
          <button
            type="submit"
            class="btn btn-outline-primary mt-2"
            :disabled="!tagName"
          >
            Tag zuweisen
          </button>
          <p
            v-if="tagError"
            role="alert"
            class="text-danger"
          >
            {{ tagError }}
          </p>
        </form>
        <p
          v-else-if="finding"
          role="status"
        >
          Für diesen Befund ist keine Tag-Zuweisung verfügbar.
        </p>
      </fieldset>
    </section>
  </main>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { getFindingDisplayName, type Finding } from '@/api/findings.contract'
import { findingsApi } from '@/api/findingsApi'
import ReportImportPanel from '@/components/Reporting/ReportImportPanel.vue'
import TerminologyDownload from '@/components/Reporting/TerminologyDownload.vue'
import StudyTerminologySelect from '@/components/StudyTerminologySelect.vue'
import { useExaminationStore } from '@/stores/examinationStore'
import { useReportingFlowStore } from '@/stores/reportingFlowStore'
import { terminologyBatchImportMessage, useTerminologyStore } from '@/stores/terminologyStore'
import { reportingApiErrorMessage } from './reportingError'

const terminology = useTerminologyStore()
const examinations = useExaminationStore()
const flow = useReportingFlowStore()
const folder = ref<HTMLInputElement | null>(null)
const zip = ref<HTMLInputElement | null>(null)
const importing = ref(false)
const message = ref('')
const failed = ref(false)
const saving = ref(false)
const busy = computed(() => importing.value || terminology.importing || saving.value)

onMounted(() => examinations.fetchExaminations())

function importSelection(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  return importPackages(files, input === folder.value)
}

async function importPackages(files: File[], fromFolder = false) {
  if (!files.length || busy.value) return
  importing.value = true
  try {
    if (flow.hasUnpersistedDraftChanges) await flow.flushDraftAutosave()
    const result = await (fromFolder
      ? terminology.importBundleFolders(files)
      : terminology.importBundles(files))
    failed.value = result.failures.length > 0
    message.value = terminologyBatchImportMessage(result)
    if (result.imported.length) {
      examinationId.value = null
      await examinations.fetchExaminations()
    }
  } catch (error) {
    failed.value = true
    message.value = reportingApiErrorMessage(error, 'Terminologie konnte nicht importiert werden.')
  } finally {
    importing.value = false
  }
}

const identity = ref({ module: '', version: '' })
const bundle = computed(() =>
  terminology.bundles.find(
    (entry) =>
      entry.moduleName === identity.value.module && entry.version === identity.value.version
  )
)
const examinationId = ref<number | null>(null)
const findingId = ref<number | null>(null)
const catalog = ref<Finding[]>([])
const catalogError = ref('')
const loading = ref(false)
const finding = computed(() => catalog.value.find((entry) => entry.id === findingId.value))
const catalogTags = computed(() =>
  [
    ...new Set(catalog.value.flatMap((entry) => entry.tagAssignments?.map((tag) => tag.name) ?? []))
  ].sort((a, b) => a.localeCompare(b, 'de'))
)
const tagName = ref('')
const tagError = ref('')

watch([bundle, examinationId], async ([selected, id], _, onCleanup) => {
  const request = { stale: false }
  onCleanup(() => {
    request.stale = true
  })
  findingId.value = null
  catalog.value = []
  catalogError.value = ''
  loading.value = !!(id && selected)
  if (!id || !selected) return
  try {
    const rows = await findingsApi.getExaminationFindings(id, {
      moduleName: selected.moduleName,
      moduleVersion: selected.version
    })
    if (!request.stale) catalog.value = rows
  } catch (error) {
    if (!request.stale)
      catalogError.value = reportingApiErrorMessage(
        error,
        'Befundkatalog konnte nicht geladen werden.'
      )
  } finally {
    if (!request.stale) loading.value = false
  }
})

watch(finding, () => {
  tagName.value = ''
  tagError.value = ''
})

async function assignTag() {
  const selected = finding.value
  if (!selected?.tagAssignments || !tagName.value || busy.value) return
  saving.value = true
  tagError.value = ''
  try {
    const tag = await findingsApi.assignTag(selected.id, tagName.value)
    if (finding.value !== selected) return
    if (
      !selected.tagAssignments.some(
        (entry) => entry.source === tag.source && entry.name === tag.name
      )
    ) {
      selected.tagAssignments.push(tag)
    }
    tagName.value = ''
  } catch {
    if (finding.value === selected)
      tagError.value =
        'Tag konnte nicht zugewiesen werden. Bitte Berechtigung und Verbindung prüfen.'
  } finally {
    saving.value = false
  }
}
</script>
