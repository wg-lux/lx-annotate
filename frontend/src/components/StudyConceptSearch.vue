<template>
  <div class="concept-search">
    <label class="d-block">
      Terminologiename
      <input
        v-model="model.name"
        class="form-control concept-input"
        type="search"
        role="combobox"
        autocomplete="off"
        required
        :aria-expanded="open && results.length > 0"
        :aria-controls="listId"
        :placeholder="identityReady ? `${kindLabel} suchen …` : 'Zuerst Terminologiepaket wählen'"
        data-test="concept-search-input"
        @focus="open = true"
        @input="open = true"
        @keydown.esc="open = false"
        @blur="closeSoon"
      />
    </label>
    <ul
      v-if="open && results.length"
      :id="listId"
      class="list-group concept-search-results"
      role="listbox"
    >
      <li
        v-for="concept in results"
        :key="concept.name"
        role="option"
        :aria-selected="concept.name === model.name"
        class="list-group-item list-group-item-action"
        data-test="concept-search-result"
        @mousedown.prevent="choose(concept.name)"
      >
        <span class="fw-medium">{{ concept.label }}</span>
        <small
          v-if="concept.label !== concept.name"
          class="text-muted ms-1"
          >{{ concept.name }}</small
        >
      </li>
    </ul>
    <small
      v-if="loading"
      class="d-block text-muted"
      >Terminologie wird geladen …</small
    >
    <small
      v-else-if="unknownName"
      class="d-block text-warning"
      data-test="concept-search-unknown"
      >„{{ model.name }}“ ist in {{ model.module }} · {{ model.version }} nicht als
      {{ kindLabel }} definiert.</small
    >
    <template v-if="error">
      <small
        class="d-block text-danger"
        role="alert"
        >{{ error }}</small
      >
      <button
        type="button"
        class="btn btn-link btn-sm p-0"
        @click="reload"
      >
        Erneut laden
      </button>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import type { StudyConceptReference } from '@/api/studyCohortApi'
import {
  searchStudyTerminologyConcepts,
  useStudyTerminologyConcepts
} from '@/composables/useStudyTerminologyConcepts'

const model = defineModel<StudyConceptReference>({ required: true })
const listId = `concept-search-${useId()}`
const open = ref(false)

const identity = computed(() => ({ module: model.value.module, version: model.value.version }))
const identityReady = computed(() => Boolean(identity.value.module && identity.value.version))
const { concepts, loading, error, reload } = useStudyTerminologyConcepts(identity)

const kindLabel = computed(() => (model.value.kind === 'examination' ? 'Untersuchung' : 'Befund'))
const candidates = computed(() => concepts.value?.[model.value.kind] ?? [])
const results = computed(() => searchStudyTerminologyConcepts(candidates.value, model.value.name))
const unknownName = computed(
  () =>
    concepts.value !== null &&
    model.value.name.trim() !== '' &&
    !candidates.value.some((concept) => concept.name === model.value.name)
)

function choose(name: string): void {
  model.value.name = name
  open.value = false
}

function closeSoon(): void {
  open.value = false
}
</script>

<style scoped>
.concept-search {
  position: relative;
  min-width: 16rem;
}

.concept-search-results {
  position: absolute;
  z-index: 5;
  width: 100%;
  max-height: 16rem;
  overflow-y: auto;
  cursor: pointer;
}
</style>
