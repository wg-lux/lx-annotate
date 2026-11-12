<template>
  <fieldset class="border rounded p-3 mt-3">
    <legend class="h6">Hypothesentests und lineare Regression</legend>
    <p class="small">
      Zweiseitige Tests ohne Korrektur für Mehrfachtests. Eine Auswertungseinheit pro Patient;
      gepaarte Werte stammen aus derselben verknüpften Einheit. Regression mit Achsenabschnitt und
      numerischen Prädiktoren setzt unabhängige, homoskedastische Fehler voraus.
    </p>
    <div
      v-for="(variable, index) in model.variables ?? []"
      :key="index"
      class="row g-2 mb-2"
      data-test="numeric-variable"
    >
      <label class="col"
        >Variablenname<input
          v-model="variable.name"
          class="form-control"
          required
      /></label>
      <label class="col"
        >Rolle<select
          v-model="variable.role"
          class="form-select"
        >
          <option value="index">Indexbefund</option>
          <option value="polyp">Polyp</option>
          <option value="previous_follow_up">Vorherige Kontrolle</option>
          <option value="follow_up">Kontrolle</option>
        </select></label
      >
      <label class="col"
        >Klassifikation<input
          v-model="variable.classification"
          class="form-control"
          required
      /></label>
      <label class="col"
        >Numerischer Deskriptor<input
          v-model="variable.descriptor"
          class="form-control"
          required
      /></label>
      <button
        type="button"
        class="btn btn-link"
        @click="model.variables?.splice(index, 1)"
      >
        Variable entfernen
      </button>
    </div>
    <button
      type="button"
      class="btn btn-outline-secondary btn-sm"
      data-test="add-variable"
      @click="addVariable"
    >
      Variable hinzufügen
    </button>
    <article
      v-for="(test, index) in model.inference ?? []"
      :key="index"
      class="border rounded p-2 mt-3"
      data-test="inference-config"
    >
      <label
        >Name<input
          v-model="test.name"
          class="form-control"
          required
      /></label>
      <label
        >Methode<select
          v-model="test.method"
          class="form-select"
          data-test="inference-method"
          @change="resetMethod(test)"
        >
          <option value="welch_t_test">Unabhängiger t-Test (Welch)</option>
          <option value="paired_t_test">Gepaarter t-Test</option>
          <option value="linear_regression">Multiple lineare Regression</option>
        </select></label
      >
      <label
        >Zielvariable<select
          v-model="test.outcome"
          class="form-select"
          required
        >
          <option
            value=""
            disabled
          >
            Variable wählen
          </option>
          <option
            v-for="variable in model.variables ?? []"
            :key="variable.name"
            :value="variable.name"
          >
            {{ variable.name }}
          </option>
        </select></label
      >
      <label v-if="test.method === 'paired_t_test'"
        >Vergleichsmessung (Ziel minus Vergleich)<select
          v-model="test.pairedVariable"
          class="form-select"
          required
        >
          <option
            v-for="variable in model.variables ?? []"
            :key="variable.name"
            :value="variable.name"
          >
            {{ variable.name }}
          </option>
        </select></label
      >
      <label v-if="test.method === 'linear_regression'"
        >Prädiktoren (Mehrfachauswahl)<select
          v-model="test.predictors"
          multiple
          class="form-select"
          required
        >
          <option
            v-for="variable in model.variables ?? []"
            :key="variable.name"
            :value="variable.name"
          >
            {{ variable.name }}
          </option>
        </select></label
      >
      <template v-if="test.method === 'welch_t_test'"
        ><label
          v-for="slot in [0, 1]"
          :key="slot"
          >Gruppe {{ slot + 1 }} (Gruppe 1 minus Gruppe 2)<select
            v-model="test.groups[slot]"
            class="form-select"
            required
          >
            <option
              v-for="group in model.groups"
              :key="group.name"
              :value="group.name"
            >
              {{ group.name }}
            </option>
          </select></label
        ></template
      >
      <label
        >Signifikanzniveau α<input
          v-model.number="test.alpha"
          type="number"
          min="0.000001"
          max="0.999999"
          step="any"
          class="form-control"
          required
      /></label>
      <label
        >Fehlende Werte<select
          v-model="test.missing"
          class="form-select"
        >
          <option value="error">Auswertung abbrechen</option>
          <option value="complete_case">Nur vollständige Beobachtungen (Ausschlüsse zählen)</option>
        </select></label
      >
      <button
        type="button"
        class="btn btn-link"
        @click="model.inference?.splice(index, 1)"
      >
        Test entfernen
      </button>
    </article>
    <button
      type="button"
      class="btn btn-outline-secondary btn-sm ms-2"
      data-test="add-inference"
      @click="addInference"
    >
      Test / Regression hinzufügen
    </button>
  </fieldset>
</template>
<script setup lang="ts">
import type { StudyAnalysisDefinition, StudyInference } from '@/api/studyCohortApi'
const model = defineModel<StudyAnalysisDefinition>({ required: true })
function addVariable(): void {
  model.value.variables = [
    ...(model.value.variables ?? []),
    { name: '', role: 'index', classification: '', descriptor: '' }
  ]
}
function addInference(): void {
  model.value.inference = [
    ...(model.value.inference ?? []),
    {
      name: '',
      method: 'welch_t_test',
      outcome: '',
      predictors: [],
      pairedVariable: null,
      groups: [],
      alpha: 0.05,
      missing: 'error'
    }
  ]
}
function resetMethod(test: StudyInference): void {
  test.predictors = []
  test.pairedVariable = null
  test.groups = []
}
</script>
