<template>
  <section
    class="card p-3 mb-3"
    aria-labelledby="recovery-runs"
  >
    <h2
      id="recovery-runs"
      class="h5"
    >
      Prüfläufe
    </h2>
    <p
      v-if="!runs.length"
      class="mb-0"
    >
      Keine Prüfläufe vorhanden.
    </p>
    <ul
      v-else
      class="list-group"
    >
      <li
        v-for="summary in runs"
        :key="summary.id"
        class="list-group-item"
      >
        <button
          type="button"
          class="btn btn-link mb-0 p-0"
          :disabled="pending"
          @click="emit('select', summary.id)"
        >
          {{ formatDate(summary.createdAt) }} · {{ runStatusLabels[summary.status] }}
        </button>
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
import type { RecoveryRunSummary } from '@/api/mediaRecoveryApi'
import { formatDate, runStatusLabels } from './mediaRecoveryPresentation'

defineProps<{ runs: RecoveryRunSummary[]; pending: boolean }>()
const emit = defineEmits<{ select: [id: string] }>()
</script>
