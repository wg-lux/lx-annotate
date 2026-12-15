<template>
  <label
    :for="id"
    class="form-label"
    >{{ label }}</label
  >
  <select
    v-if="options && !manual"
    :id="id"
    v-model="model"
    class="form-select"
    :data-test="props.id"
    :required="required"
    :aria-describedby="`${id}-help`"
  >
    <option
      value=""
      :disabled="required"
    >
      {{ emptyLabel ?? 'Alle' }}
    </option>
    <option
      v-if="outsideOptions"
      :value="model"
    >
      {{ model }} (nicht in der Auswahlliste)
    </option>
    <option
      v-for="option in options"
      :key="option.name"
      :value="option.name"
    >
      {{ option.label }}
    </option>
  </select>
  <template v-else>
    <input
      :id="id"
      v-model="model"
      class="form-control"
      type="text"
      :list="suggestions?.length ? `${id}-suggestions` : undefined"
      autocomplete="off"
      :data-test="props.id"
      :aria-describedby="`${id}-help`"
      :required="required"
      :placeholder="emptyLabel ?? 'Alle'"
    />
    <datalist
      v-if="suggestions?.length"
      :id="`${id}-suggestions`"
    >
      <option
        v-for="name in suggestions"
        :key="name"
        :value="name"
      />
    </datalist>
  </template>
  <button
    v-if="allowManual && options"
    type="button"
    class="btn btn-link btn-sm d-block p-0"
    @click="manual = !manual"
  >
    {{ manual ? 'Auswahlliste verwenden' : 'Andere Kennung eingeben' }}
  </button>
  <small
    :id="`${id}-help`"
    class="form-text"
  >
    {{ hint }}
  </small>
</template>

<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import type { StudyTerminologyConcept } from '@/composables/useStudyTerminologyConcepts'

const props = defineProps<{
  id?: string
  label: string
  options?: readonly Pick<StudyTerminologyConcept, 'name' | 'label'>[]
  hint: string
  suggestions?: readonly string[]
  emptyLabel?: string
  required?: boolean
  allowManual?: boolean
}>()
const model = defineModel<string>({ required: true })
const manual = ref(false)
const generatedId = useId()
const id = computed(() => props.id ?? generatedId)
const outsideOptions = computed(
  () => model.value !== '' && !props.options?.some((option) => option.name === model.value)
)
</script>
