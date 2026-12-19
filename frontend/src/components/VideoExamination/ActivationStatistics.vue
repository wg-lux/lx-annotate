<template>
  <div class="my-2">
    <p role="status">
      {{ events.length }} von {{ total }} Aktivierungen zugeordnet ·
      {{ total - events.length }} ausgeschlossen. Auswertung je Aktivierung, keine Patientenzahlen.
    </p>
    <ScientificExplorer
      v-if="events.length"
      :table="table"
      :context="`Verifizierte Zuordnung · ${events.length} / ${total}`"
      seekable
      @select="(index) => emit('seek', events[index].start)"
    />
  </div>
</template>
<script setup lang="ts">
import { computed } from 'vue'
import ScientificExplorer from '@/components/Export/ScientificExplorer.vue'
export interface ActivationEvent {
  mode: string
  duration: number
  energy: number
  power: number
  start: number
}
const props = defineProps<{ events: ActivationEvent[]; total: number }>()
const emit = defineEmits<{ seek: [seconds: number] }>()
const table = computed(() => ({
  columns: ['hfmode', 'duration_s', 'P_avg_W', 'E_tot_J'],
  rows: props.events.map((e) => [e.mode, String(e.duration), String(e.power), String(e.energy)])
}))
</script>
