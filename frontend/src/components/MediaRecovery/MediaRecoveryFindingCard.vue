<template>
  <article class="border rounded p-3 mb-2">
    <h4 class="h6 mb-1">Video {{ item.videoId }}</h4>
    <p class="mb-2">{{ itemStatusLabels[item.status] }}</p>
    <p
      v-if="item.evidence?.inventoryId"
      class="small text-muted mb-2"
    >
      Inventareintrag {{ item.evidence.inventoryId }}
    </p>
    <p
      v-if="item.evidence?.blocker"
      class="small text-muted mb-2"
    >
      {{ blockerLabels[item.evidence.blocker] ?? 'Die Schutzprüfung hat die Aktion gesperrt.' }}
    </p>
    <p
      v-if="guidance"
      class="small mb-2"
      data-test="recovery-handoff"
    >
      {{ guidance }}
      <a
        v-if="maintenanceHandoff"
        :href="
          item.finding === 'processed_output_missing_no_raw'
            ? mediaRestoreRunbook
            : mediaRecoveryRunbook
        "
        target="_blank"
        rel="noopener noreferrer"
        >Wiederherstellungs-Runbook</a
      >
    </p>
    <RouterLink
      v-if="item.options.some(({ action }) => action === 'offer_identity_preserving_revalidation')"
      :to="{
        name: 'AnonymisierungValidierung',
        query: { fileId: String(item.videoId), mediaType: 'video' }
      }"
    >
      Video zur erneuten Freigabe prüfen
    </RouterLink>
    <template v-if="canDecide && options.length">
      <label
        :for="`recovery-choice-${item.id}`"
        class="form-label d-block"
        >Maßnahme</label
      >
      <select
        :id="`recovery-choice-${item.id}`"
        v-model="choice"
        class="form-select"
        :disabled="pending"
      >
        <option
          v-if="!item.decision"
          :value="undefined"
        >
          Keine Maßnahme gewählt
        </option>
        <option
          v-for="option in options"
          :key="option.action"
          :value="option.action"
        >
          {{ actionLabels[option.action] }}
        </option>
      </select>
    </template>
    <p
      v-else-if="item.decision"
      class="mb-0"
    >
      {{ actionLabels[item.decision] }}
    </p>
    <p
      v-else-if="item.options.some(({ action }) => action === 'none_required')"
      class="mb-0"
    >
      Keine Maßnahme erforderlich.
    </p>
    <button
      v-if="canRetry && (requiresNewPlan || noSafeAction)"
      type="button"
      class="btn btn-outline-primary btn-sm mb-0"
      :disabled="pending"
      @click="emit('retry', item.videoId)"
    >
      Video erneut prüfen
    </button>
  </article>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { RecoveryAction, RecoveryItem } from '@/api/mediaRecoveryApi'
import {
  actionLabels,
  blockerLabels,
  itemStatusLabels,
  mediaRecoveryRunbook,
  mediaRestoreRunbook,
  selectableOptions
} from './mediaRecoveryPresentation'

const props = defineProps<{
  item: RecoveryItem
  canDecide: boolean
  canRetry: boolean
  pending: boolean
}>()
const choice = defineModel<RecoveryAction>()
const emit = defineEmits<{ retry: [videoId: number] }>()
const options = computed(() => selectableOptions(props.item))
const requiresNewPlan = computed(() =>
  ['blocked', 'deferred', 'drifted', 'failed'].includes(props.item.status)
)
const noSafeAction = computed(() => props.item.options.every(({ action }) => action === 'blocked'))
const maintenanceHandoff = computed(
  () =>
    noSafeAction.value ||
    ['blocked', 'failed'].includes(props.item.status) ||
    props.item.finding === 'processed_output_missing_no_raw' ||
    props.item.finding.startsWith('integrity_')
)
const guidance = computed(() => {
  const { status, finding } = props.item
  if (status === 'drifted')
    return 'Die Dateilage oder der Datensatz hat sich seit der Prüfung geändert. Erstellen Sie einen neuen Befund für dieses Video.'
  if (status === 'deferred')
    return 'Warten Sie, bis die laufende Verarbeitung oder Sperre beendet ist. Prüfen Sie das Video danach erneut.'
  if (finding === 'processed_output_missing_no_raw')
    return 'Es gibt keine sicher verwendbare Rohdatei. Lassen Sie Quelle, Importnachweis und passende Sicherung durch die Wartung prüfen.'
  if (finding === 'inventory_unsafe_unknown')
    return 'Die Wartung muss Dateityp, Pfad, Eigentümerschaft und aktuelle Verweise anhand des Inventars abgleichen. Dateien bis zur Klärung unverändert lassen.'
  if (finding.startsWith('integrity_'))
    return 'Die Wartung muss die aktuelle Dateifassung mit dem gespeicherten Integritätsnachweis und gegebenenfalls einer passenden Sicherung abgleichen.'
  if (maintenanceHandoff.value)
    return 'Übergeben Sie Video-ID und Befund an die Wartung. Nach Klärung der Ursache kann das Video erneut geprüft werden.'
  return ''
})
</script>
