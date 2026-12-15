<template>
  <fieldset class="mt-4">
    <legend class="h6">Auswertbare Studienregeln</legend>
    <p class="small">
      Regeln verwenden die exakte Terminologieversion. Fehlende Beobachtungen werden separat
      gezählt. Entwürfe sind nicht auswertbar; deskriptive Ergebnisse bestätigen keine Hypothese.
    </p>
    <StudyAnalysisTerms
      v-for="(analysis, index) in model"
      :key="index"
      v-slot="{ findings, vocabulary }"
      :identity="analysis"
    >
      <div class="row g-2">
        <label class="col-md-4"
          >Analyse<input
            v-model="analysis.name"
            class="form-control"
            required
        /></label>
        <StudyTerminologySelect
          v-model="model[index]"
          :study-terminology="studyTerminology"
          class="col-md-8"
        />
        <div class="col-md-6">
          <StudyTermField
            v-model="analysis.unitFinding"
            label="Befund als Auswertungseinheit"
            :options="findings"
            empty-label="Befund auswählen"
            hint="Dieser Befund bestimmt die Klassifikationen für die Rolle „Indexbefund“."
            required
          />
        </div>
        <label class="col-md-6"
          >Protokollstatus<select
            v-model="analysis.status"
            class="form-select"
          >
            <StudyVocabularyOptions :options="choices.options('analysis_status')" />
          </select></label
        >
        <label class="col-12"
          >Offene Protokollfragen (eine pro Zeile)<textarea
            :value="analysis.unresolvedRequirements.join('\n')"
            class="form-control"
            @input="setRequirements(analysis, $event)"
          ></textarea>
        </label>
      </div>
      <StudyRuleEditor
        v-if="analysis.inclusion"
        v-model="analysis.inclusion"
        :vocabulary="vocabulary"
        :unit-finding="analysis.unitFinding"
        label="Analysepopulation"
      />
      <button
        type="button"
        class="btn btn-link"
        @click="analysis.inclusion = analysis.inclusion ? null : emptyRule()"
      >
        {{ analysis.inclusion ? 'Populationsregel entfernen' : 'Populationsregel hinzufügen' }}
      </button>
      <div
        v-for="(group, groupIndex) in analysis.groups"
        :key="groupIndex"
      >
        <label
          >Gruppenname<input
            v-model="group.name"
            class="form-control"
            required
        /></label>
        <StudyRuleEditor
          v-model="group.rule"
          :vocabulary="vocabulary"
          :unit-finding="analysis.unitFinding"
          label="Gruppenzuordnung"
        />
        <button
          type="button"
          class="btn btn-link"
          @click="analysis.groups.splice(groupIndex, 1)"
        >
          Gruppe entfernen
        </button>
      </div>
      <button
        type="button"
        class="btn btn-outline-secondary btn-sm"
        @click="analysis.groups.push({ name: '', rule: emptyRule() })"
      >
        Gruppe hinzufügen
      </button>
      <div
        v-for="(endpoint, endpointIndex) in analysis.endpoints"
        :key="endpointIndex"
        class="mt-3"
      >
        <label
          >Endpunkt<input
            v-model="endpoint.name"
            class="form-control"
            required
        /></label>
        <StudyRuleEditor
          v-model="endpoint.positive"
          :vocabulary="vocabulary"
          :unit-finding="analysis.unitFinding"
          label="Positives Ergebnis"
        />
        <StudyRuleEditor
          v-model="endpoint.negative"
          :vocabulary="vocabulary"
          :unit-finding="analysis.unitFinding"
          label="Negatives Ergebnis"
        />
        <StudyRuleEditor
          v-if="endpoint.eligible"
          v-model="endpoint.eligible"
          :vocabulary="vocabulary"
          :unit-finding="analysis.unitFinding"
          label="Für Endpunkt geeignet"
        />
        <button
          type="button"
          class="btn btn-link"
          @click="endpoint.eligible = endpoint.eligible ? null : emptyRule()"
        >
          {{ endpoint.eligible ? 'Eignungsregel entfernen' : 'Eignungsregel hinzufügen' }}
        </button>
        <button
          type="button"
          class="btn btn-link"
          @click="analysis.endpoints.splice(endpointIndex, 1)"
        >
          Endpunkt entfernen
        </button>
      </div>
      <div class="d-flex gap-2 mt-2">
        <button
          type="button"
          class="btn btn-outline-secondary btn-sm"
          @click="
            analysis.endpoints.push({
              name: '',
              positive: emptyRule(),
              negative: emptyRule(),
              eligible: null
            })
          "
        >
          Endpunkt hinzufügen
        </button>
        <button
          type="button"
          class="btn btn-link"
          @click="model.splice(index, 1)"
        >
          Analyse entfernen
        </button>
      </div>
      <StudyInferenceEditor
        v-model="model[index]"
        :vocabulary="vocabulary"
      />
      <StudyCategoricalEditor v-model="model[index]" />
    </StudyAnalysisTerms>
    <button
      type="button"
      class="btn btn-outline-secondary btn-sm"
      data-test="add-analysis"
      @click="addAnalysis"
    >
      Analyse hinzufügen
    </button>
  </fieldset>
</template>
<script setup lang="ts">
import StudyVocabularyOptions from '@/components/StudyVocabularyOptions.vue'
import { useStudyVocabularyStore } from '@/stores/studyVocabularyStore'
import type { StudyAnalysisDefinition, StudyRule } from '@/api/studyCohortApi'
import StudyTerminologySelect from '@/components/StudyTerminologySelect.vue'
import StudyAnalysisTerms from '@/components/StudyAnalysisTerms.vue'
import StudyTermField from '@/components/StudyTermField.vue'
import StudyRuleEditor from '@/components/StudyRuleEditor.vue'
import StudyInferenceEditor from '@/components/StudyInferenceEditor.vue'
import StudyCategoricalEditor from '@/components/StudyCategoricalEditor.vue'
const choices = useStudyVocabularyStore()
defineProps<{ studyTerminology?: { module: string; version: string } }>()
const model = defineModel<StudyAnalysisDefinition[]>({ required: true })
function emptyRule(): StudyRule {
  return {
    mode: 'all',
    predicates: [{ role: 'index', classification: '', descriptor: null, operator: 'eq', value: '' }]
  }
}
function addAnalysis(): void {
  model.value = [
    ...model.value,
    {
      schemaVersion: '1',
      name: '',
      module: '',
      version: '',
      unitFinding: '',
      status: 'draft',
      unresolvedRequirements: [],
      inclusion: null,
      groups: [],
      endpoints: []
    }
  ]
}
function setRequirements(analysis: StudyAnalysisDefinition, event: Event): void {
  if (event.target instanceof HTMLTextAreaElement)
    analysis.unresolvedRequirements = event.target.value.split('\n').filter(Boolean)
}
</script>
