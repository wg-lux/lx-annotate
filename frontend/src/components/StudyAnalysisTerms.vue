<template>
  <article class="border rounded p-3 mb-3">
    <p
      v-if="loading"
      class="small text-muted"
      role="status"
    >
      Paketbegriffe werden geladen …
    </p>
    <div
      v-if="error"
      class="small text-danger"
      role="alert"
    >
      {{ error }}
      <button
        type="button"
        class="btn btn-link btn-sm p-0"
        @click="reload"
      >
        Erneut laden
      </button>
    </div>
    <slot
      :findings="concepts?.finding"
      :vocabulary="vocabulary"
    />
  </article>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useStudyTerminologyConcepts } from '@/composables/useStudyTerminologyConcepts'

const props = defineProps<{ identity: { module: string; version: string } }>()
const { concepts, vocabulary, loading, error, reload } = useStudyTerminologyConcepts(
  computed(() => props.identity)
)
</script>
