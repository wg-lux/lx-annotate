<template>
  <div class="container-fluid py-4 d-flex flex-column gap-3">
    <section
      class="card shadow-sm"
      aria-labelledby="template-authoring-title"
    >
      <div class="card-body d-flex flex-column flex-lg-row gap-3 justify-content-between">
        <div>
          <div class="small text-uppercase text-muted fw-semibold">Werkzeuge</div>
          <h4
            id="template-authoring-title"
            class="mb-1"
          >
            Berichtsvorlagen erstellen
          </h4>
          <p class="small text-muted mb-0">
            Vorlagen werden unabhängig von einem Patientenfall gepflegt. Veröffentlichte Vorlagen
            stehen danach unter „Bericht erstellen“ beim Anlegen einer Untersuchung zur Auswahl.
          </p>
        </div>
        <div class="template-authoring-terminology">
          <StudyTerminologySelect v-model="identity" />
        </div>
      </div>
    </section>

    <ReportTemplateBuilderPage />
  </div>
</template>

<script setup lang="ts">
import { computed, provide, ref } from 'vue'
import StudyTerminologySelect from '@/components/StudyTerminologySelect.vue'
import ReportTemplateBuilderPage from './ReportTemplateBuilderPage.vue'
import { reportTemplateLifecycleContextKey } from './reportTemplateLifecycleContext'

// Authoring pins its own terminology package/version and deliberately does not change the
// bundle selected for reporting, so editing templates cannot switch an open report.
const identity = ref({ module: '', version: '' })

provide(reportTemplateLifecycleContextKey, {
  activeModuleName: computed(() => identity.value.module),
  activeModuleVersion: computed(() => identity.value.version),
  // No patient examination exists on this page, so no examination is preselected.
  activeExaminationName: computed(() => ''),
  // No reporting session is mounted here; the reporting shell loads the current published
  // templates whenever it is opened, so there is no cached template list to refresh.
  notifyLifecycleChanged: () => Promise.resolve()
})
</script>

<style scoped>
.template-authoring-terminology {
  min-width: min(100%, 20rem);
}
</style>
