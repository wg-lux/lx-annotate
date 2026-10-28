<template>
  <main class="container-fluid h-100 w-100 py-3 px-4 export-page">
    <div
      class="btn-group mb-3"
      role="tablist"
      aria-label="Exportart"
    >
      <button
        type="button"
        class="btn"
        :class="activeExport === 'cases' ? 'btn-primary' : 'btn-outline-primary'"
        role="tab"
        :aria-selected="activeExport === 'cases'"
        data-test="case-export-tab"
        @click="activeExport = 'cases'"
      >
        Fallliste
      </button>
      <button
        type="button"
        class="btn"
        :class="activeExport === 'cohort' ? 'btn-primary' : 'btn-outline-primary'"
        role="tab"
        :aria-selected="activeExport === 'cohort'"
        data-test="cohort-export-tab"
        @click="activeExport = 'cohort'"
      >
        Studienkohorte
      </button>
      <button
        type="button"
        class="btn"
        :class="activeExport === 'segments' ? 'btn-primary' : 'btn-outline-primary'"
        role="tab"
        :aria-selected="activeExport === 'segments'"
        data-test="segment-export-tab"
        @click="activeExport = 'segments'"
      >
        Videos und Annotationen
      </button>
      <button
        type="button"
        class="btn"
        :class="activeExport === 'dataset' ? 'btn-primary' : 'btn-outline-primary'"
        role="tab"
        :aria-selected="activeExport === 'dataset'"
        data-test="dataset-export-tab"
        @click="activeExport = 'dataset'"
      >
        Trainingsdatensatz
      </button>
      <button
        type="button"
        class="btn"
        :class="activeExport === 'ledger' ? 'btn-primary' : 'btn-outline-primary'"
        role="tab"
        :aria-selected="activeExport === 'ledger'"
        data-test="ledger-export-tab"
        @click="activeExport = 'ledger'"
      >
        Studienledger
      </button>
    </div>

    <StudyLedgerExchange v-if="activeExport === 'ledger'" />
    <CaseStudyExcelExport v-else-if="activeExport === 'cases'" />
    <StudyCohortExcelExport v-else-if="activeExport === 'cohort'" />
    <DatasetAnnotationExport v-else-if="activeExport === 'dataset'" />
    <ExportAnnotations v-else />
  </main>
</template>

<script setup lang="ts">
import StudyLedgerExchange from '@/components/Export/StudyLedgerExchange.vue'
import DatasetAnnotationExport from '@/components/Export/DatasetAnnotationExport.vue'
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import CaseStudyExcelExport from '@/components/Export/CaseStudyExcelExport.vue'
import StudyCohortExcelExport from '@/components/Export/StudyCohortExcelExport.vue'
import ExportAnnotations from '@/components/VideoExamination/ExportAnnotations.vue'

const exportModes = ['cases', 'cohort', 'segments', 'ledger', 'dataset'] as const
type ExportMode = (typeof exportModes)[number]

const route = useRoute()
const router = useRouter()
const activeExport = computed<ExportMode>({
  get() {
    return exportModes.find((mode) => mode === route.query.mode) ?? 'cases'
  },
  set(mode) {
    void router.replace({ query: { ...route.query, mode }, hash: route.hash })
  }
})
</script>

<style scoped>
.export-page {
  max-width: 1600px;
}
</style>
