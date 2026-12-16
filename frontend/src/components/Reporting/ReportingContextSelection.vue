<template>
  <div
    v-if="!activePatientExaminationId"
    class="reporting-required-fields"
  >
    <div>
      <label
        class="form-label form-label-sm mb-1"
        for="reporting-patient-select"
      >
        <span class="required-field-step">1</span>
        Patient auswählen
        <span
          class="text-danger"
          aria-hidden="true"
          >*</span
        >
      </label>
      <select
        id="reporting-patient-select"
        class="form-select"
        data-testid="patient-select"
        :value="selectedPatientId ?? ''"
        :disabled="patientsLoading || patientExaminationCreationLoading"
        aria-label="Patient für eine neue Patientenuntersuchung auswählen"
        required
        @change="emit('selectPatient', ($event.target as HTMLSelectElement).value)"
      >
        <option
          value=""
          disabled
        >
          {{
            patientsLoading
              ? 'Patienten werden geladen...'
              : patients.length
                ? 'Bitte Patient wählen'
                : 'Keine Patienten verfügbar'
          }}
        </option>
        <option
          v-for="patient in patients"
          :key="patient.id"
          :value="patient.id"
        >
          {{ patient.displayName }}
        </option>
      </select>
    </div>
    <div>
      <label
        class="form-label form-label-sm mb-1 concept-label"
        for="reporting-examination-type-select"
        data-concept-kind="examination"
      >
        <span class="required-field-step">2</span>
        Untersuchung auswählen
        <span
          class="text-danger"
          aria-hidden="true"
          >*</span
        >
      </label>
      <select
        id="reporting-examination-type-select"
        class="form-select concept-input"
        data-concept-kind="examination"
        data-testid="examination-select"
        :value="selectedExaminationId ?? ''"
        :disabled="examinationsLoading || patientExaminationCreationLoading"
        aria-label="Untersuchungstyp für eine neue Patientenuntersuchung auswählen"
        required
        @change="emit('selectExamination', ($event.target as HTMLSelectElement).value)"
      >
        <option
          value=""
          disabled
        >
          {{
            examinationsLoading
              ? 'Untersuchungen werden geladen...'
              : examinations.length
                ? 'Bitte Untersuchung wählen'
                : 'Keine Untersuchungen verfügbar'
          }}
        </option>
        <option
          v-for="examination in examinations"
          :key="examination.id"
          :value="examination.id"
        >
          {{ examination.displayName }}
        </option>
      </select>
    </div>
    <div class="reporting-persistence-action"><slot name="template-selection" /></div>
    <div class="reporting-persistence-action">
      <button
        class="btn btn-primary"
        type="button"
        data-testid="persist-patient-examination"
        aria-describedby="reporting-creation-hint"
        :disabled="
          patientExaminationCreationLoading ||
          !selectedPatientId ||
          !selectedExaminationId ||
          creationBlocked
        "
        @click="emit('create')"
      >
        <span
          v-if="patientExaminationCreationLoading"
          class="spinner-border spinner-border-sm me-1"
        ></span>
        Patientenuntersuchung anlegen
      </button>
      <small
        id="reporting-creation-hint"
        class="text-muted"
        role="status"
      >
        <template v-if="patientExaminationCreationLoading">Untersuchung wird angelegt…</template>
        <template v-else-if="!selectedPatientId">Bitte wählen Sie einen Patienten aus.</template>
        <template v-else-if="!selectedExaminationId"
          >Bitte wählen Sie die Untersuchung aus.</template
        >
        <template v-else-if="creationBlocked"
          >Wählen Sie die Berichtsvorlage und die passende Paketversion aus.</template
        >
        <template v-else
          >Prüfen Sie die Auswahl und legen Sie die Untersuchung an, um den Bericht zu
          beginnen.</template
        >
      </small>
    </div>
  </div>

  <div
    v-else
    class="reporting-resolved-context"
    data-testid="resolved-patient-examination"
  >
    <button
      class="btn btn-outline-secondary btn-sm"
      type="button"
      @click="emit('restart')"
    >
      Neue Patientenuntersuchung
    </button>
  </div>
</template>

<script setup lang="ts">
interface ContextOption {
  id?: number
  displayName: string
}

defineProps<{
  activePatientExaminationId: number | null
  selectedPatientId: number | null
  selectedExaminationId: number | null
  patients: readonly ContextOption[]
  examinations: readonly ContextOption[]
  patientsLoading: boolean
  examinationsLoading: boolean
  patientExaminationCreationLoading: boolean
  creationBlocked?: boolean
}>()

const emit = defineEmits<{
  selectPatient: [value: string]
  selectExamination: [value: string]
  create: []
  restart: []
}>()
</script>

<style scoped>
.reporting-required-fields {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.75rem;
}

.reporting-persistence-action {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  gap: 0.75rem;
}

.required-field-step {
  display: inline-flex;
  width: 1.35rem;
  height: 1.35rem;
  align-items: center;
  justify-content: center;
  margin-right: 0.25rem;
  border-radius: 999px;
  color: #fff;
  background: #315a94;
  font-size: 0.75rem;
  font-weight: 700;
}

@media (max-width: 767.98px) {
  .reporting-required-fields {
    grid-template-columns: 1fr;
  }

  .reporting-persistence-action {
    flex-direction: column;
    align-items: stretch;
  }
}

.form-select {
  min-width: min(100%, 20rem);
}
.btn {
  flex: 0 0 auto;
  white-space: nowrap;
}
@media (max-width: 575.98px) {
  .reporting-resolved-context .btn,
  .reporting-persistence-action .btn {
    width: 100%;
  }
}
</style>
