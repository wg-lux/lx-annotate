<template>
  <section class="border rounded p-2 mt-2" aria-label="HF-Aktivierungen" data-test="activation-lane">
    <strong>HF-Aktivierungen – Zusammenfassungen</strong>
    <p v-if="error" role="alert" class="text-danger mb-1">
      {{ error }} <button type="button" class="btn btn-link btn-sm" @click="revision++">Erneut laden</button>
    </p>
    <p v-else-if="loading" role="status">Aktivierungen werden geladen …</p>
    <p v-else-if="overview && !overview.activationLogs.length">Keine Aktivierungsdatei für dieses Video.</p>
    <p v-else-if="overview && !overview.electricalMatchingEligible" class="text-warning">
      Keine verifizierte Zeitzuordnung: {{ overview.ineligibilityReason }}
    </p>
    <select v-if="overview && overview.activationLogs.length > 1" v-model.number="logId" class="form-select form-select-sm w-auto" aria-label="Aktivierungsdatei">
      <option v-for="log in overview.activationLogs" :key="log.id" :value="log.id">Datei {{ log.id }} ({{ log.sourceFormat }})</option>
    </select>
    <template v-if="page">
      <p class="small text-muted mb-1">
        Werte gelten je Aktivierung. Sprungzeiten beziehen sich auf verifizierte Frame-Grenzen.
        Uhr-/Importunsicherheit: {{ page.timingErrorSeconds }} s. Quellen-Zeitzone: {{ selectedLog?.sourceTimezone }}.
      </p>
      <p v-if="unmappedCount" class="text-warning" data-test="activation-unmapped">
        {{ unmappedCount }} Aktivierungen auf dieser Seite ohne begrenzte, verifizierte Zuordnung; Werte ausgeblendet.
      </p>
      <div class="table-responsive" style="max-height: 240px">
        <table class="table table-sm mb-1">
          <thead><tr><th>Video (s)</th><th>Modus</th><th>Dauer (s)</th><th>Mittlere Leistung (W)</th><th>Energie (J)</th></tr></thead>
          <tbody>
            <tr v-for="row in mappedRows" :key="row.activationIndex" :class="{ 'table-active': isActive(row) }" data-test="activation-summary">
              <td><button type="button" class="btn btn-link btn-sm p-0" @click="seek(row)">{{ row.startSeconds }} – {{ row.endSeconds }}</button></td>
              <td>{{ row.summary?.modeLabel }}</td><td>{{ row.summary?.durationS }}</td>
              <td>{{ row.summary?.averagePowerW }}</td><td>{{ row.summary?.energyJ }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="d-flex align-items-center gap-2">
        <button type="button" class="btn btn-sm btn-outline-secondary" :disabled="firstActivation === 0" @click="firstActivation = Math.max(0, firstActivation - PAGE_SIZE)">Zurück</button>
        <small>{{ firstActivation + 1 }}–{{ firstActivation + page.range.activationCount }} / {{ page.range.totalActivationCount }}</small>
        <button type="button" class="btn btn-sm btn-outline-secondary" :disabled="page.range.nextFirstActivation === null" @click="nextPage">Weiter</button>
      </div>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  fetchActivationPage, fetchActivationsOverview,
  type ActivationCoverage, type ActivationPage, type ActivationsOverview
} from '@/api/electricalActivationsApi'

const props = defineProps<{ videoId: number; currentTime: number }>()
const emit = defineEmits<{ seek: [time: number] }>()
const PAGE_SIZE = 100
const revision = ref(0)
const overview = ref<ActivationsOverview | null>(null)
const logId = ref<number | null>(null)
const firstActivation = ref(0)
const page = ref<ActivationPage | null>(null)
const error = ref('')
const loading = ref(false)
const selectedLog = computed(() => overview.value?.activationLogs.find(log => log.id === logId.value))
const mappedRows = computed(() => page.value?.activations.filter(row => row.status === 'mapped') ?? [])
const unmappedCount = computed(() => (page.value?.activations.length ?? 0) - mappedRows.value.length)

watch([() => props.videoId, revision], async ([videoId], _, onCleanup) => {
  const controller = new AbortController()
  onCleanup(() => { controller.abort() })
  overview.value = null
  logId.value = null
  page.value = null
  error.value = ''
  loading.value = true
  try {
    const result = await fetchActivationsOverview(videoId, controller.signal)
    if (controller.signal.aborted) return
    overview.value = result
    logId.value = result.activationLogs.at(0)?.id ?? null
  } catch (reason: unknown) {
    if (!controller.signal.aborted) error.value = reason instanceof TypeError ? reason.message : 'Aktivierungen konnten nicht geladen werden.'
  } finally {
    if (!controller.signal.aborted) loading.value = false
  }
}, { immediate: true })

watch(logId, () => { firstActivation.value = 0 }, { flush: 'sync' })

const request = computed(() => {
  const current = overview.value
  const log = selectedLog.value
  if (!current?.electricalMatchingEligible || !current.generationContentHash || !log) return null
  return { videoId: current.videoId, log, generationContentHash: current.generationContentHash,
    firstActivation: firstActivation.value, activationCount: PAGE_SIZE }
})

watch(request, async (value, _, onCleanup) => {
  const controller = new AbortController()
  onCleanup(() => { controller.abort() })
  page.value = null
  if (!value) return
  error.value = ''
  loading.value = true
  try {
    const result = await fetchActivationPage(value, controller.signal)
    if (!controller.signal.aborted) page.value = result
  } catch {
    if (!controller.signal.aborted) error.value = 'Keine verifizierte Aktivierungszuordnung verfügbar. Bitte neu laden.'
  } finally {
    if (!controller.signal.aborted) loading.value = false
  }
})

function isActive(row: ActivationCoverage): boolean {
  return row.startSeconds !== null && row.endSeconds !== null &&
    props.currentTime >= row.startSeconds && props.currentTime < row.endSeconds
}
function seek(row: ActivationCoverage): void {
  if (row.startSeconds !== null) emit('seek', row.startSeconds)
}
function nextPage(): void {
  const next = page.value?.range.nextFirstActivation
  if (typeof next === 'number') firstActivation.value = next
}
</script>
