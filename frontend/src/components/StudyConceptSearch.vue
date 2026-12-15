<template>
  <div class="concept-search">
    <label class="d-block">
      Terminologiename
      <input
        ref="searchInput"
        v-model="model.name"
        class="form-control concept-input"
        type="search"
        role="combobox"
        autocomplete="off"
        required
        :aria-expanded="open && results.length > 0"
        :aria-controls="listId"
        :aria-describedby="`${listId}-help`"
        :placeholder="identityReady ? `${kindLabel} suchen …` : 'Zuerst Terminologiepaket wählen'"
        data-test="concept-search-input"
        @focus="open = true"
        @input="open = true"
        @keydown.esc="open = false"
        @keydown.down.prevent="focusResult"
        @blur="handleBlur"
      />
    </label>
    <small
      :id="`${listId}-help`"
      class="form-text"
    >
      {{
        identityReady
          ? 'Nach Anzeigename oder Kennung suchen. Leeres Feld zeigt die ersten Begriffe.'
          : 'Zuerst ein Paket auswählen, um seine Begriffe zu sehen.'
      }}
    </small>
    <ul
      v-if="open && results.length"
      :id="listId"
      ref="resultList"
      class="list-group concept-search-results"
      role="listbox"
    >
      <li
        v-for="concept in results"
        :key="concept.name"
        role="option"
        tabindex="-1"
        :aria-selected="concept.name === model.name"
        class="list-group-item list-group-item-action"
        data-test="concept-search-result"
        @mousedown.prevent="choose(concept.name)"
        @keydown.enter.prevent="choose(concept.name)"
        @keydown.space.prevent="choose(concept.name)"
        @keydown.down.prevent="focusAdjacent($event, 'next')"
        @keydown.up.prevent="focusAdjacent($event, 'previous')"
        @keydown.esc.prevent="returnToInput"
        @focusout="handleBlur"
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
import { computed, nextTick, ref, useId } from 'vue'
import type { StudyConceptReference } from '@/api/studyCohortApi'
import {
  searchStudyTerminologyConcepts,
  useStudyTerminologyConcepts
} from '@/composables/useStudyTerminologyConcepts'

const model = defineModel<StudyConceptReference>({ required: true })
const listId = `concept-search-${useId()}`
const open = ref(false)
const resultList = ref<HTMLUListElement | null>(null)
const searchInput = ref<HTMLInputElement | null>(null)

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
  returnToInput()
}

function returnToInput(): void {
  searchInput.value?.focus()
  open.value = false
}

async function focusResult(): Promise<void> {
  open.value = true
  await nextTick()
  resultList.value?.querySelector<HTMLElement>('[role="option"]')?.focus()
}

function focusAdjacent(event: KeyboardEvent, direction: 'next' | 'previous'): void {
  const target = event.currentTarget
  if (!(target instanceof HTMLElement)) return
  const sibling = direction === 'next' ? target.nextElementSibling : target.previousElementSibling
  if (sibling instanceof HTMLElement) sibling.focus()
  else if (direction === 'previous') searchInput.value?.focus()
}

function handleBlur(event: FocusEvent): void {
  const next = event.relatedTarget
  if (next === searchInput.value || (next instanceof Node && resultList.value?.contains(next)))
    return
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
