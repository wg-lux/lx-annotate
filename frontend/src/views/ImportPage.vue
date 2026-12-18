<template>
  <main
    class="container-fluid py-4 px-4 import-page"
    @dragover.prevent
    @drop.prevent
  >
    <h1 class="h3 mb-3">Import</h1>
    <div class="row g-3">
      <section
        class="col-xl-6"
        aria-label="Rohvideos und PDF-Berichte"
      >
        <BrowserUploadPanel allow-folders />
      </section>
      <section
        class="col-xl-6"
        aria-labelledby="lx-export-import"
      >
        <h2
          id="lx-export-import"
          class="h5"
        >
          LX-Annotate-Exporte
        </h2>
        <p class="small text-muted mb-2">
          Arbeitsmappen aus Export → Studienledger (.xlsx) und Vollexporte (.zip) können Sie hier
          ablegen.
        </p>
        <section aria-label="Studienexport">
          <StudyLedgerExchange
            import-only
            @imported="loadCohorts"
          />
        </section>
        <FullExportImport />
      </section>
      <section
        class="col-12"
        aria-labelledby="import-tables"
      >
        <div class="card p-3 mb-3">
          <h2
            id="import-tables"
            class="h5"
          >
            Excel- und CSV-Tabellen
          </h2>
          <label
            for="import-cohort"
            class="form-label"
            >Zielkohorte</label
          >
          <select
            id="import-cohort"
            v-model="selectedCohort"
            class="form-select"
            :disabled="loading || tableImport?.busy"
          >
            <option :value="null">Kohorte auswählen</option>
            <option
              v-for="cohort in cohorts"
              :key="cohort.id"
              :value="cohort.id"
            >
              {{ cohort.name }}
            </option>
          </select>
          <p
            v-if="loading"
            role="status"
            class="small mt-2 mb-0"
          >
            Kohorten werden geladen …
          </p>
          <div
            v-else-if="error"
            class="mt-2"
          >
            <p
              role="alert"
              class="small text-danger mb-2"
            >
              Kohorten konnten nicht geladen werden.
            </p>
            <button
              type="button"
              class="btn btn-sm btn-outline-primary mb-0"
              @click="loadCohorts"
            >
              Erneut laden
            </button>
          </div>
          <p
            v-else-if="!cohorts.length"
            class="small mt-2 mb-0"
          >
            <RouterLink to="/studies">Zuerst eine Kohorte speichern</RouterLink>
          </p>
        </div>
        <StudyTableImport
          v-if="selectedCohort !== null"
          :key="selectedCohort"
          ref="tableImport"
          :cohort="selectedCohort"
        />
      </section>
    </div>
  </main>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { fetchStudyCohorts, type SavedStudyCohort } from '@/api/studyCohortApi'
import BrowserUploadPanel from '@/components/Anonymizer/BrowserUploadPanel.vue'
import FullExportImport from '@/components/Export/FullExportImport.vue'
import StudyLedgerExchange from '@/components/Export/StudyLedgerExchange.vue'
import StudyTableImport from '@/components/StudyTableImport.vue'

const cohorts = ref<SavedStudyCohort[]>([])
const selectedCohort = ref<number | null>(null)
const tableImport = ref<InstanceType<typeof StudyTableImport> | null>(null)
const loading = ref(false)
const error = ref(false)
let cohortRequest = 0

async function loadCohorts() {
  const request = ++cohortRequest
  loading.value = true
  error.value = false
  try {
    const result = await fetchStudyCohorts()
    if (request !== cohortRequest) return
    cohorts.value = result
    if (!cohorts.value.some((cohort) => cohort.id === selectedCohort.value)) {
      selectedCohort.value = null
    }
  } catch {
    if (request === cohortRequest) error.value = true
  } finally {
    if (request === cohortRequest) loading.value = false
  }
}

onMounted(loadCohorts)
</script>

<style scoped>
.import-page {
  max-width: 1400px;
}
</style>
