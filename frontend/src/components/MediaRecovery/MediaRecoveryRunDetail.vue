<template>
  <section
    class="card p-3"
    aria-labelledby="recovery-findings"
  >
    <h2
      id="recovery-findings"
      class="h5"
    >
      Befunde
    </h2>
    <p>{{ runStatusLabels[run.status] }}</p>
    <p
      v-if="run.status === 'failed'"
      class="alert alert-warning"
    >
      Übergeben Sie die Lauf-ID {{ run.id }} zur Diagnose an die Wartung. Starten Sie nach Klärung
      eine neue Prüfung für die betroffenen Video-IDs.
      <a
        :href="mediaRecoveryRunbook"
        target="_blank"
        rel="noopener noreferrer"
        >Wiederherstellungs-Runbook</a
      >
    </p>
    <p v-if="!run.items.length">Keine Befunde für diesen Lauf.</p>
    <section
      v-for="group in groups"
      :key="group.finding"
      class="border-top py-3"
    >
      <h3 class="h6">{{ findingLabels[group.finding] ?? 'Unbekannter Befund' }}</h3>
      <MediaRecoveryFindingCard
        v-for="item in group.items"
        :key="item.id"
        :item="item"
        :model-value="choices[item.id]"
        :can-decide="canDecide"
        :can-retry="canRetry && run.status !== 'applying' && run.status !== 'apply_queued'"
        :pending="pending || reviewOpen"
        @update:model-value="(action) => emit('choose', item.id, action)"
        @retry="emit('retry', $event)"
      />
    </section>
    <div class="d-flex flex-wrap gap-2">
      <button
        v-if="canCancel"
        type="button"
        class="btn btn-outline-secondary mb-0"
        :disabled="pending || reviewOpen"
        @click="emit('cancel', run.id)"
      >
        Prüflauf abbrechen
      </button>
      <button
        v-if="canDecide"
        type="button"
        class="btn btn-primary mb-0"
        :disabled="pending || reviewOpen || !canReview"
        @click="emit('review')"
      >
        Maßnahmen prüfen und anwenden
      </button>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { RecoveryAction, RecoveryItem, RecoveryRun } from '@/api/mediaRecoveryApi'
import { findingLabels, mediaRecoveryRunbook, runStatusLabels } from './mediaRecoveryPresentation'
import MediaRecoveryFindingCard from './MediaRecoveryFindingCard.vue'

const props = defineProps<{
  run: RecoveryRun
  choices: Partial<Record<string, RecoveryAction>>
  canDecide: boolean
  canCancel: boolean
  canRetry: boolean
  canReview: boolean
  reviewOpen: boolean
  pending: boolean
}>()
const emit = defineEmits<{
  choose: [itemId: string, action: RecoveryAction | undefined]
  retry: [videoId: number]
  cancel: [runId: string]
  review: []
}>()

const groups = computed(() => {
  const grouped = new Map<string, RecoveryItem[]>()
  for (const item of props.run.items) {
    const items = grouped.get(item.finding) ?? []
    items.push(item)
    grouped.set(item.finding, items)
  }
  return Array.from(grouped, ([finding, items]) => ({ finding, items }))
})
</script>
