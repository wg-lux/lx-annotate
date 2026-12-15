<template>
  <fieldset class="border rounded p-3 mt-3">
    <legend class="h6">Kategoriale Endpunkte und diagnostische Güte</legend>
    <p class="small">
      Eine Einheit pro Patient. Positive und negative Zustände werden aus den konfigurierten
      Endpunkten ermittelt. Unbekannte Zustände sind keine negativen Befunde.
    </p>
    <article
      v-for="(test, index) in model.categorical ?? []"
      :key="index"
      class="border rounded p-2 mt-2"
      data-test="categorical-config"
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
          data-test="categorical-method"
          @change="reset(test)"
        >
          <StudyVocabularyOptions :options="choices.options('categorical_method')" />
        </select></label
      >
      <label
        >{{ test.method === 'diagnostic_accuracy' ? 'Indextest-Endpunkt' : 'Ereignis-Endpunkt'
        }}<select
          v-model="test.endpoint"
          class="form-select"
          required
          data-test="categorical-endpoint"
        >
          <option
            disabled
            value=""
          >
            Endpunkt wählen
          </option>
          <option
            v-for="endpoint in model.endpoints"
            :key="endpoint.name"
            :value="endpoint.name"
          >
            {{ endpoint.name }}
          </option>
        </select></label
      >
      <label v-if="test.method === 'diagnostic_accuracy'"
        >Referenzstandard-Endpunkt<select
          v-model="test.reference"
          class="form-select"
          required
          data-test="categorical-reference"
        >
          <option
            v-for="endpoint in model.endpoints.filter((item) => item.name !== test.endpoint)"
            :key="endpoint.name"
            :value="endpoint.name"
          >
            {{ endpoint.name }}
          </option>
        </select></label
      >
      <template v-else>
        <label
          >Studiendesign<select
            v-model="test.design"
            class="form-select"
            required
            data-test="categorical-design"
          >
            <StudyVocabularyOptions :options="choices.options('design')" />
          </select></label
        >
        <label
          v-for="slot in [0, 1]"
          :key="slot"
          >{{ slot === 0 ? 'Gruppe 1 / Exponierte' : 'Gruppe 2 / Referenzgruppe'
          }}<select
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
        >
        <p class="small">
          Verhältnisse: Gruppe 1 relativ zu Gruppe 2. Chi-Quadrat benötigt erwartete Zellzahlen ≥ 5;
          für dünn besetzte Tabellen Fisher explizit wählen.
        </p>
      </template>
      <label
        >Signifikanzniveau α<input
          v-model.number="test.alpha"
          class="form-control"
          type="number"
          min="0.000001"
          max="0.999999"
          step="any"
          required
      /></label>
      <label
        >Unbekannte, widersprüchliche oder nicht geeignete Endpunkte<select
          v-model="test.missing"
          class="form-select"
        >
          <StudyVocabularyOptions :options="choices.options('missing')" />
        </select></label
      >
      <button
        type="button"
        class="btn btn-link"
        @click="model.categorical?.splice(index, 1)"
      >
        Auswertung entfernen
      </button>
    </article>
    <button
      type="button"
      class="btn btn-outline-secondary btn-sm mt-2"
      data-test="add-categorical"
      @click="add"
    >
      Kategoriale Auswertung hinzufügen
    </button>
  </fieldset>
</template>
<script setup lang="ts">
import StudyVocabularyOptions from '@/components/StudyVocabularyOptions.vue'
import { useStudyVocabularyStore } from '@/stores/studyVocabularyStore'
import type { StudyAnalysisDefinition, StudyCategorical } from '@/api/studyCohortApi'
const choices = useStudyVocabularyStore()
const model = defineModel<StudyAnalysisDefinition>({ required: true })
function add(): void {
  model.value.categorical = [
    ...(model.value.categorical ?? []),
    {
      name: '',
      method: 'fisher_exact',
      endpoint: '',
      reference: null,
      groups: [],
      design: 'cohort',
      alpha: 0.05,
      missing: 'error'
    }
  ]
}
function reset(test: StudyCategorical): void {
  test.groups = []
  test.reference = null
  test.design = test.method === 'diagnostic_accuracy' ? null : 'cohort'
}
</script>
