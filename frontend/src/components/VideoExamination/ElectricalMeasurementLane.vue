<template>
  <section
    class="electrical-lane border rounded p-2 mt-2"
    aria-label="Elektrische Messdaten"
    data-test="electrical-lane"
  >
    <div class="d-flex flex-wrap align-items-center gap-2 mb-1">
      <strong class="me-2">HF-Chirurgie</strong>
      <select
        v-if="overview && overview.measurements.length > 1"
        v-model.number="measurementId"
        class="form-select form-select-sm w-auto"
        aria-label="Messreihe"
        data-test="electrical-measurement-select"
      >
        <option v-for="measurement in overview.measurements" :key="measurement.id" :value="measurement.id">
          Messreihe {{ measurement.id }} ({{ measurement.parserId }} {{ measurement.parserVersion }})
        </option>
      </select>
      <select
        v-if="selectedMeasurement"
        v-model="channelId"
        class="form-select form-select-sm w-auto"
        aria-label="Kanal"
        data-test="electrical-channel-select"
      >
        <option v-for="channel in selectedMeasurement.channels" :key="channel.channelId" :value="channel.channelId">
          {{ channelLabel(channel) }}
        </option>
      </select>
      <small v-if="loadingFrames" class="text-muted" role="status" data-test="electrical-progress">
        Lade Frames {{ loadedFrameCount }} / {{ overview?.totalFrameCount ?? '?' }} …
      </small>
    </div>

    <p v-if="loadingOverview" class="text-muted mb-0" role="status" data-test="electrical-loading">
      Elektrische Messdaten werden geladen …
    </p>
    <p v-else-if="error" class="text-danger mb-0" role="alert" data-test="electrical-error">
      {{ error }}
      <button type="button" class="btn btn-link btn-sm p-0 ms-2" @click="reload">Erneut laden</button>
    </p>
    <p v-else-if="overview && overview.measurements.length === 0" class="text-muted mb-0" data-test="electrical-empty">
      Keine elektrischen Messdaten für dieses Video
    </p>
    <p v-else-if="overview && !overview.electricalMatchingEligible" class="text-warning mb-0" data-test="electrical-ineligible">
      {{ ineligibilityMessage }}
    </p>

    <template v-if="showPlot">
      <div class="d-flex justify-content-between small text-muted">
        <span data-test="electrical-axis-max">{{ formatValue(tracks.valueMax) }}</span>
        <span>{{ unitLabel }}</span>
      </div>
      <svg
        class="electrical-plot"
        :viewBox="`0 0 ${PLOT_WIDTH} ${PLOT_HEIGHT}`"
        preserveAspectRatio="none"
        role="img"
        :aria-label="`Verlauf ${selectedChannel ? channelLabel(selectedChannel) : ''}`"
        data-test="electrical-plot"
        @click="handleSeek"
      >
        <rect
          v-for="(gap, index) in tracks.gaps"
          :key="`gap-${index}`"
          :class="['electrical-gap', `electrical-gap-${gap.status}`]"
          :x="toX(gap.start)"
          y="0"
          :width="Math.max(toX(gap.end) - toX(gap.start), 0.5)"
          :height="PLOT_HEIGHT"
          :data-status="gap.status"
          data-test="electrical-gap"
        >
          <title>{{ FRAME_STATUS_LABELS[gap.status] }} ({{ gap.frameCount }} Frames)</title>
        </rect>
        <template v-for="(run, index) in tracks.runs" :key="`run-${index}`">
          <polygon
            v-if="run.length > 1"
            class="electrical-band"
            :points="bandPoints(run)"
            data-test="electrical-band"
          />
          <polyline
            v-if="run.length > 1"
            class="electrical-line"
            :points="linePoints(run)"
            data-test="electrical-line"
          />
          <circle
            v-else
            class="electrical-point"
            :cx="toX(run[0].time)"
            :cy="toY(run[0].mean)"
            r="1.5"
            data-test="electrical-point"
          />
        </template>
        <line
          class="electrical-cursor"
          :x1="cursorX"
          :x2="cursorX"
          y1="0"
          :y2="PLOT_HEIGHT"
          data-test="electrical-cursor"
        />
      </svg>
      <div class="d-flex justify-content-between small text-muted">
        <span data-test="electrical-axis-min">{{ formatValue(tracks.valueMin) }}</span>
        <span v-if="gapSummary" data-test="electrical-gap-summary">Lücken: {{ gapSummary }}</span>
        <span v-else-if="!loadingFrames">Keine Lücken im geladenen Bereich</span>
      </div>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import axios from 'axios'
import {
  fetchElectricalAlignedFrames,
  fetchElectricalMeasurements,
  isSupportedElectricalProtocol,
  type ElectricalFrameWindow,
  type ElectricalMeasurementsOverview
} from '@/api/electricalMeasurementsApi'
import {
  FRAME_STATUS_LABELS,
  buildElectricalTracks,
  channelLabel,
  defaultChannelId,
  gapStatusCounts,
  unitSymbol,
  type ElectricalTrackPoint
} from './electricalLane'

const props = defineProps<{ videoId: number; duration: number; currentTime: number }>()
const emit = defineEmits<{ seek: [time: number] }>()

const PLOT_WIDTH = 1000
const PLOT_HEIGHT = 60

const overview = ref<ElectricalMeasurementsOverview | null>(null)
const measurementId = ref<number | null>(null)
const channelId = ref<string | null>(null)
const frames = shallowRef<ElectricalFrameWindow[]>([])
const loadingOverview = ref(false)
const loadingFrames = ref(false)
const error = ref('')
let controller: AbortController | null = null
let overviewController: AbortController | null = null

const INELIGIBILITY_MESSAGES: Readonly<Record<string, string>> = {
  provenance_unresolved:
    'Die Frame-Herkunft dieses Videos ist ungeklärt; elektrische Messdaten können nicht zugeordnet werden.',
  provenance_unavailable:
    'Für die aktuelle Videogeneration ist keine verifizierte Frame-Herkunft vorhanden; keine Zuordnung möglich.',
  synchronization_missing:
    'Es fehlen Synchronisationsanker zwischen Video- und Generatoruhr; keine Zuordnung möglich.'
}

const REFUSAL_MESSAGES: Readonly<Record<string, string>> = {
  stale_generation: 'Die Videogeneration hat sich geändert. Bitte erneut laden.',
  recording_mismatch: 'Die Messreihe gehört zu einer anderen Aufnahme.',
  alignment_rejected: 'Die Zuordnung wurde abgelehnt (Toleranz oder Synchronisation verletzt).',
  source_integrity_failed: 'Die gespeicherte Messreihe hat die Integritätsprüfung nicht bestanden.',
  ...INELIGIBILITY_MESSAGES
}

const selectedMeasurement = computed(
  () => overview.value?.measurements.find((m) => m.id === measurementId.value) ?? null
)
const selectedChannel = computed(
  () => selectedMeasurement.value?.channels.find((c) => c.channelId === channelId.value) ?? null
)
const unitLabel = computed(() => {
  const channel = selectedChannel.value
  if (!channel) return ''
  return unitSymbol(channel.unit) || 'Anteil'
})
const ineligibilityMessage = computed(
  () =>
    INELIGIBILITY_MESSAGES[overview.value?.ineligibilityCode ?? ''] ??
    'Elektrische Messdaten können diesem Video derzeit nicht zugeordnet werden.'
)
const showPlot = computed(
  () =>
    frames.value.length > 0 &&
    !loadingOverview.value &&
    !error.value &&
    overview.value?.electricalMatchingEligible === true &&
    selectedChannel.value !== null
)
const loadedFrameCount = ref(0)
const tracks = computed(() =>
  buildElectricalTracks(frames.value, channelId.value ?? '', props.duration)
)
const gapSummary = computed(() =>
  Object.entries(gapStatusCounts(tracks.value.gaps))
    .map(([status, count]) => `${FRAME_STATUS_LABELS[status as keyof typeof FRAME_STATUS_LABELS]}: ${String(count)} Frames`)
    .join(' · ')
)

function toX(time: number): number {
  if (!Number.isFinite(props.duration) || props.duration <= 0) return 0
  return Math.min(Math.max((time / props.duration) * PLOT_WIDTH, 0), PLOT_WIDTH)
}

function toY(value: number): number {
  const min = tracks.value.valueMin ?? 0
  const max = tracks.value.valueMax ?? 0
  if (max <= min) return PLOT_HEIGHT / 2
  return PLOT_HEIGHT - ((value - min) / (max - min)) * PLOT_HEIGHT
}

function linePoints(run: ElectricalTrackPoint[]): string {
  return run.map((p) => `${String(toX(p.time))},${String(toY(p.mean))}`).join(' ')
}

function bandPoints(run: ElectricalTrackPoint[]): string {
  const upper = run.map((p) => `${String(toX(p.time))},${String(toY(p.maximum))}`)
  const lower = [...run].reverse().map((p) => `${String(toX(p.time))},${String(toY(p.minimum))}`)
  return [...upper, ...lower].join(' ')
}

const cursorX = computed(() => toX(props.currentTime))

function formatValue(value: number | null): string {
  return value === null ? '–' : value.toLocaleString('de-DE', { maximumFractionDigits: 3 })
}

function handleSeek(event: MouseEvent): void {
  const target = event.currentTarget as SVGSVGElement | null
  const rect = target?.getBoundingClientRect()
  if (!rect || rect.width <= 0 || props.duration <= 0) return
  const fraction = Math.min(Math.max((event.clientX - rect.left) / rect.width, 0), 1)
  emit('seek', fraction * props.duration)
}

function describeFailure(caught: unknown): string {
  if (axios.isAxiosError<{ code?: string; error?: string }>(caught)) {
    const code = caught.response?.data.code ?? ''
    return REFUSAL_MESSAGES[code] ?? 'Elektrische Messdaten konnten nicht geladen werden.'
  }
  return 'Elektrische Messdaten konnten nicht geladen werden.'
}

function abort(): void {
  controller?.abort()
  controller = null
  loadingFrames.value = false
}

const frameRequest = computed(() => {
  const current = overview.value
  const measurement = selectedMeasurement.value
  const channel = selectedChannel.value
  if (!current?.electricalMatchingEligible || !current.generationContentHash || !current.totalFrameCount || !measurement || !channel) return null
  return {
    videoId: props.videoId,
    measurementId: measurement.id,
    measurementSourceSha256: measurement.sourceSha256,
    generationContentHash: current.generationContentHash,
    frameCount: current.maxFramesPerRequest,
    totalFrameCount: current.totalFrameCount,
    channel
  }
})

async function loadFrames(): Promise<void> {
  abort()
  frames.value = []
  loadedFrameCount.value = 0
  const request = frameRequest.value
  if (!request) return
  error.value = ''
  const own = new AbortController()
  controller = own
  loadingFrames.value = true
  // A page-ending gap has no known end until the next PTS arrives.
  const aligned: ElectricalFrameWindow[] = []
  let firstFrame: number | null = 0
  try {
    while (firstFrame !== null) {
      const page = await fetchElectricalAlignedFrames(
        { ...request, firstFrame },
        own.signal
      )
      if (own.signal.aborted) return
      for (const frame of page.frames) aligned.push(frame)
      loadedFrameCount.value = aligned.length
      firstFrame = page.range.nextFirstFrame
    }
    frames.value = aligned
  } catch (caught: unknown) {
    if (own.signal.aborted) return
    frames.value = []
    error.value = describeFailure(caught)
  } finally {
    if (controller === own) {
      loadingFrames.value = false
      controller = null
    }
  }
}

function requireSupportedTimeline(data: ElectricalMeasurementsOverview): void {
  if (!data.electricalMatchingEligible || !data.measurements.length) return
  if (
    !isSupportedElectricalProtocol(data.timelineVersion, data.algorithm) ||
    !data.generationContentHash || !Number.isSafeInteger(data.totalFrameCount) ||
    (data.totalFrameCount ?? 0) <= 0
  ) throw new TypeError('Unexpected electrical measurement timeline')
}

async function reload(): Promise<void> {
  abort()
  overviewController?.abort()
  const own = new AbortController()
  overviewController = own
  const videoId = props.videoId
  overview.value = null
  frames.value = []
  error.value = ''
  loadingOverview.value = true
  try {
    const data = await fetchElectricalMeasurements(videoId, own.signal)
    if (own.signal.aborted) return
    requireSupportedTimeline(data)
    overview.value = data
    const latest = data.measurements.at(-1) ?? null
    measurementId.value = latest?.id ?? null
    channelId.value = latest ? defaultChannelId(latest.channels) : null
  } catch (caught: unknown) {
    if (own.signal.aborted) return
    error.value = describeFailure(caught)
  } finally {
    if (overviewController === own) {
      loadingOverview.value = false
      overviewController = null
    }
  }
}

// Keep the selected channel valid for the selected series before loading.
watch(
  measurementId,
  () => {
    const channels = selectedMeasurement.value?.channels ?? []
    if (!channels.some((channel) => channel.channelId === channelId.value)) {
      channelId.value = defaultChannelId(channels)
    }
  },
  { flush: 'sync' }
)
watch([overview, measurementId, channelId], () => void loadFrames())
watch(() => props.videoId, () => void reload(), { immediate: true })
onBeforeUnmount(() => {
  abort()
  overviewController?.abort()
})
</script>

<style scoped>
.electrical-plot {
  width: 100%;
  height: 60px;
  display: block;
  cursor: pointer;
  background: var(--bs-light, #f8f9fa);
}
.electrical-line {
  fill: none;
  stroke: #0d6efd;
  stroke-width: 1.2;
  vector-effect: non-scaling-stroke;
}
.electrical-band {
  fill: rgba(13, 110, 253, 0.15);
  stroke: none;
}
.electrical-point {
  fill: #0d6efd;
}
.electrical-gap {
  fill: rgba(108, 117, 125, 0.18);
}
.electrical-gap-sample_gap,
.electrical-gap-insufficient_samples {
  fill: rgba(220, 53, 69, 0.2);
}
.electrical-cursor {
  stroke: #dc3545;
  stroke-width: 1.5;
  vector-effect: non-scaling-stroke;
}
</style>
