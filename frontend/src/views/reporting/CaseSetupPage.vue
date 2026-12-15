<template>
  <div class="card shadow-sm">
    <div class="card-header d-flex justify-content-between align-items-center">
      <div>
        <h5 class="mb-0">Fall und Patientenuntersuchung</h5>
        <small class="text-muted">Aktueller Reporting-Kontext und nächste Schritte.</small>
      </div>
      <span
        class="badge"
        :class="sessionBadgeClass"
        >{{ sessionBadgeLabel }}</span
      >
    </div>
    <div class="card-body">
      <div
        v-if="returnToPath"
        class="alert alert-info py-2"
      >
        Nach dem Anlegen der Patientenuntersuchung im Reporting-Kontext können Sie direkt zur
        Anonymisierungsvalidierung zurückkehren. Eine minimale Untersuchung, zum Beispiel
        <code>Koloskopie</code>, ist dafür ausreichend. Befunde können später ergänzt werden.
      </div>
      <div
        v-if="errorMessage"
        class="alert alert-danger py-2"
      >
        {{ errorMessage }}
      </div>

      <div
        v-if="!flow.patientExaminationId"
        class="setup-requirement mb-3"
        role="status"
        data-testid="setup-requirement"
      >
        <i
          class="ni ni-notification-70"
          aria-hidden="true"
        ></i>
        <div>
          <strong class="setup-requirement-title"
            >Neue Untersuchung oben im Reporting-Kontext anlegen</strong
          >
          <small class="setup-requirement-description"
            >Patient, Untersuchung und Berichtsvorlage dort wählen. Die Vorlage gilt danach für den
            gesamten Bericht.</small
          >
        </div>
      </div>

      <RouterLink
        v-if="returnToPath"
        class="btn btn-outline-secondary btn-sm"
        :to="returnToPath"
      >
        Zurück zur Validierung
      </RouterLink>

      <details
        class="setup-secondary mt-3"
        data-testid="setup-secondary-actions"
      >
        <summary class="setup-secondary-toggle">Weitere Aktionen und technische Details</summary>
        <div class="mt-2 d-flex flex-wrap gap-2">
          <button
            class="btn btn-outline-danger btn-sm"
            @click="clearFlow"
          >
            Auswahl zurücksetzen
          </button>
        </div>
        <dl class="setup-technical-grid mb-0 mt-3">
          <div class="setup-technical-fact">
            <dt class="setup-technical-label">Fallreferenz</dt>
            <dd class="setup-technical-value">{{ flow.caseId || 'Noch nicht angelegt' }}</dd>
          </div>
          <div class="setup-technical-fact">
            <dt class="setup-technical-label">Patientenuntersuchung</dt>
            <dd class="setup-technical-value">
              {{ flow.patientExaminationId || 'Noch nicht angelegt' }}
            </dd>
          </div>
          <div class="setup-technical-fact">
            <dt class="setup-technical-label">Entwurf</dt>
            <dd class="setup-technical-value">
              {{ flow.currentRuntimeDraft ? 'Geladen' : 'Noch nicht geladen' }}
            </dd>
          </div>
        </dl>
      </details>

      <div
        v-if="flow.patientExaminationId"
        class="mt-4"
      >
        <h6 class="mb-2">Nächster Schritt</h6>
        <RouterLink
          v-if="flow.caseId && flow.selectedPatientId"
          class="btn btn-outline-primary btn-sm me-2"
          :to="{
            path: '/reporting/medication',
            query: {
              ...route.query,
              patient_id: flow.selectedPatientId,
              case_id: flow.caseId,
              patient_examination_id: flow.patientExaminationId
            }
          }"
        >
          Medikation und Laborwerte zuordnen
        </RouterLink>
        <RouterLink
          v-if="flow.caseId && flow.selectedPatientId"
          class="btn btn-outline-primary btn-sm me-2"
          :to="{
            path: '/reporting/examination-records',
            query: { patient_id: flow.selectedPatientId, case_id: flow.caseId }
          }"
          >Untersuchungsfassungen und Fallabschluss</RouterLink
        >
        <RouterLink
          class="btn btn-dark btn-sm"
          :class="{ disabled: !flow.patientExaminationId }"
          :to="nextRoute"
        >
          Zur klinischen Dokumentation
        </RouterLink>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { useReportingFlowStore } from '@/stores/reportingFlowStore'
import { useExaminationStore } from '@/stores/examinationStore'
import { reportingApiErrorMessage } from './reportingError'
import { requireResolvedReportingExamination } from './reportingExaminationResolution'

// Patient examinations are created only in the reporting shell's context menu, together
// with their report template. This page summarizes the context and preselects a requested
// examination type for that menu.
const flow = useReportingFlowStore()
const examinationStore = useExaminationStore()
const route = useRoute()

const errorMessage = ref<string | null>(null)

const examinations = computed(() => examinationStore.examinationsDropdown)
const returnToPath = computed(() => {
  const returnPath = route.query.returnTo
  return typeof returnPath === 'string' && returnPath.trim() ? returnPath : null
})

const nextRoute = computed(() =>
  flow.patientExaminationId
    ? `/reporting/${String(flow.patientExaminationId)}/findings`
    : '/reporting/case-setup'
)

const sessionBadgeLabel = computed(() => {
  return flow.patientExaminationId ? 'Patientenuntersuchung gewählt' : 'Kein Kontext'
})

const sessionBadgeClass = computed(() => {
  return flow.patientExaminationId ? 'bg-success' : 'bg-secondary'
})

function applyPreferredExaminationSelection() {
  const preferredRaw = route.query.preferredExamination
  if (typeof preferredRaw !== 'string' || !preferredRaw.trim()) {
    return
  }
  if (flow.selectedExaminationId) {
    return
  }

  try {
    const match = requireResolvedReportingExamination({
      catalog: examinations.value,
      selectedExaminationId: null,
      examinationName: preferredRaw
    })
    flow.setCaseSelection({ selectedExaminationId: match.id })
  } catch (error: unknown) {
    errorMessage.value = reportingApiErrorMessage(
      error,
      'Die bevorzugte Untersuchung konnte nicht aufgelöst werden.'
    )
  }
}

function clearFlow() {
  errorMessage.value = null
  flow.clearAll()
}

onMounted(async () => {
  await examinationStore.fetchExaminations()
  applyPreferredExaminationSelection()
})
</script>

<style scoped>
.setup-requirement {
  display: flex;
  gap: 0.65rem;
  align-items: flex-start;
  padding: 0.75rem;
  border: 1px solid #e4b55d;
  border-radius: 8px;
  color: #5c3b00;
  background: #fff8e7;
}

.setup-requirement .setup-requirement-title,
.setup-requirement .setup-requirement-description {
  display: block;
}

.setup-requirement .setup-requirement-description {
  margin-top: 0.15rem;
}


.setup-secondary {
  border-top: 1px solid #d9e0ea;
  padding-top: 0.65rem;
}

.setup-secondary .setup-secondary-toggle {
  width: fit-content;
  color: #526174;
  cursor: pointer;
  font-size: 0.85rem;
  font-weight: 600;
}

.setup-technical-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
  gap: 0.75rem;
}

.setup-technical-grid .setup-technical-fact {
  padding: 0.6rem;
  border-radius: 6px;
  background: #f5f7fa;
}

.setup-technical-grid .setup-technical-label {
  color: #66768c;
  font-size: 0.75rem;
}

.setup-technical-grid .setup-technical-value {
  margin: 0.15rem 0 0;
  font-weight: 600;
}
</style>
