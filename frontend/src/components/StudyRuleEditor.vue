<template>
  <fieldset class="border rounded p-2 my-2">
    <legend class="h6">{{ label }}</legend>
    <select
      v-model="model.mode"
      class="form-select"
      aria-label="Regelverknüpfung"
    >
      <StudyVocabularyOptions :options="choices.options('rule_mode')" />
    </select>
    <div
      v-for="(predicate, index) in model.predicates"
      :key="index"
      class="row g-2 my-2"
    >
      <label class="col-md-3"
        >Rolle<select
          v-model="predicate.role"
          class="form-select"
        >
          <StudyVocabularyOptions :options="choices.options('role')" />
        </select></label
      >
      <div
        class="col-md-3 concept-label"
        data-concept-kind="classification"
      >
        <StudyTermField
          v-model="predicate.classification"
          label="Klassifikation"
          :options="studyClassifications(vocabulary, unitFinding, predicate.role)"
          empty-label="Klassifikation wählen"
          :hint="
            vocabulary
              ? 'Für den Indexbefund gilt die Auswertungseinheit.'
              : 'Exakte Kennung der Klassifikation im Analysepaket.'
          "
          required
        />
      </div>
      <div
        class="col-md-3 concept-label"
        data-concept-kind="descriptor"
      >
        <StudyTermField
          :model-value="predicate.descriptor ?? ''"
          label="Deskriptor (optional)"
          :options="
            studyClassificationDescriptors(
              vocabulary,
              predicate.classification,
              numeric(predicate)
            )?.map(toStudyTerminologyConcept)
          "
          empty-label="Ohne Deskriptor"
          hint="Wählen Sie ein Merkmal der Klassifikation oder vergleichen Sie die Klassifikationsauswahl direkt."
          @update:model-value="predicate.descriptor = $event || null"
        />
      </div>
      <label class="col-md-3"
        >Operator<select
          v-model="predicate.operator"
          class="form-select"
          @change="resetValue(predicate)"
        >
          <StudyVocabularyOptions :options="choices.options('operator')" />
        </select></label
      >
      <label
        v-if="
          (predicate.operator === 'eq' || predicate.operator === 'ne') &&
          !choicesByPredicate.get(predicate)
        "
        class="col-md-3"
        >Werttyp
        <select
          :value="typeof predicate.value"
          class="form-select"
          @change="setValueType(predicate, $event)"
        >
          <StudyVocabularyOptions :options="choices.options('value_type')" />
        </select>
      </label>
      <label
        v-if="predicate.operator !== 'present'"
        class="col-md-9"
        >{{ predicate.operator === 'in' ? 'Auswahlwerte (ein Wert pro Zeile)' : 'Wert' }}
        <textarea
          v-if="predicate.operator === 'in' && !choicesByPredicate.get(predicate)"
          :value="displayValue(predicate)"
          class="form-control"
          @input="setValue(predicate, $event)"
        ></textarea>
        <select
          v-else-if="choicesByPredicate.get(predicate)"
          v-model="predicate.value"
          :multiple="predicate.operator === 'in'"
          class="form-select"
          required
        >
          <option
            v-if="predicate.operator !== 'in'"
            value=""
            disabled
          >
            Wert auswählen
          </option>
          <option
            v-for="option in choicesByPredicate.get(predicate)"
            :key="option.name"
            :value="option.name"
          >
            {{ option.label }}
          </option>
        </select>
        <select
          v-else-if="typeof predicate.value === 'boolean'"
          v-model="predicate.value"
          class="form-select"
        >
          <StudyVocabularyOptions :options="choices.options('boolean')" as-boolean />
        </select>
        <input
          v-else
          :value="displayValue(predicate)"
          :type="numeric(predicate) || typeof predicate.value === 'number' ? 'number' : 'text'"
          step="any"
          class="form-control"
          required
          @input="setValue(predicate, $event)"
        />
        <small
          v-if="
            !choicesByPredicate.get(predicate) &&
            !numeric(predicate) &&
            typeof predicate.value !== 'boolean'
          "
          class="form-text"
        >
          Bei Auswahlwerten die Kennung aus der Klassifikation oder dem Deskriptor verwenden.
        </small>
      </label>
      <button
        type="button"
        class="btn btn-link col-md-3"
        @click="model.predicates.splice(index, 1)"
      >
        Bedingung entfernen
      </button>
    </div>
    <button
      type="button"
      class="btn btn-outline-secondary btn-sm"
      data-test="add-predicate"
      @click="
        model.predicates.push({
          role: 'index',
          classification: '',
          descriptor: null,
          operator: 'eq',
          value: ''
        })
      "
    >
      Bedingung hinzufügen
    </button>
  </fieldset>
</template>
<script setup lang="ts">
import StudyVocabularyOptions from '@/components/StudyVocabularyOptions.vue'
import { useStudyVocabularyStore } from '@/stores/studyVocabularyStore'
import { computed } from 'vue'
import type { StudyPredicate, StudyRule } from '@/api/studyCohortApi'
import type { CoreConceptCollection } from '@/types/coreConcepts'
import StudyTermField from '@/components/StudyTermField.vue'
import {
  studyClassifications,
  studyClassificationDescriptors,
  toStudyTerminologyConcept
} from '@/composables/useStudyTerminologyConcepts'

const choices = useStudyVocabularyStore()
const props = withDefaults(
  defineProps<{ label: string; vocabulary?: CoreConceptCollection | null; unitFinding?: string }>(),
  { unitFinding: '', vocabulary: null }
)
const model = defineModel<StudyRule>({ required: true })
const choicesByPredicate = computed(
  () => new Map(model.value.predicates.map((predicate) => [predicate, choicesFor(predicate)]))
)

function availableChoices(
  predicate: StudyPredicate
): { name: string; label: string }[] | undefined {
  const vocabulary = props.vocabulary
  if (!vocabulary || numeric(predicate) || !predicate.classification) return undefined
  if (predicate.descriptor) {
    const descriptor = studyClassificationDescriptors(vocabulary, predicate.classification)?.find(
      ({ name }) => name === predicate.descriptor
    )
    return descriptor?.selectionOptions.map((name) => ({ name, label: name }))
  }
  const classification = vocabulary.classification.find(
    ({ name }) => name === predicate.classification
  )
  return classification
    ? vocabulary.classificationChoice
        .filter(({ name }) => classification.classificationChoices.includes(name))
        .map(toStudyTerminologyConcept)
    : undefined
}

function choicesFor(predicate: StudyPredicate) {
  const choices = availableChoices(predicate)
  if (!choices?.length) return undefined
  const current = Array.isArray(predicate.value) ? predicate.value : [predicate.value]
  return [
    ...choices,
    ...current
      .filter((name): name is string => typeof name === 'string' && name !== '')
      .filter((name) => !choices.some((option) => option.name === name))
      .map((name) => ({ name, label: `${name} (nicht in der Auswahlliste)` }))
  ]
}
function numeric(predicate: StudyPredicate): boolean {
  return ['ge', 'gt', 'le', 'lt'].includes(predicate.operator)
}
function displayValue(predicate: StudyPredicate): string {
  return Array.isArray(predicate.value) ? predicate.value.join('\n') : String(predicate.value ?? '')
}
function resetValue(predicate: StudyPredicate): void {
  predicate.value =
    predicate.operator === 'present'
      ? null
      : predicate.operator === 'in'
        ? []
        : numeric(predicate)
          ? 0
          : ''
}
function setValueType(predicate: StudyPredicate, event: Event): void {
  if (!(event.target instanceof HTMLSelectElement)) return
  predicate.value =
    event.target.value === 'number' ? 0 : event.target.value === 'boolean' ? false : ''
}
function setValue(predicate: StudyPredicate, event: Event): void {
  const target = event.target
  if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) return
  predicate.value =
    predicate.operator === 'in'
      ? target.value.split('\n').filter(Boolean)
      : numeric(predicate) || typeof predicate.value === 'number'
        ? target.value === ''
          ? null
          : Number(target.value)
        : target.value
}
</script>
