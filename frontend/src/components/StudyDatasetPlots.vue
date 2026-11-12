<template>
  <section
    class="border rounded p-3 mt-3"
    data-test="dataset-plots"
  >
    <h4 class="h6">Datensatz nach Labels</h4>
    <div class="row g-2">
      <label class="col"
        >Labelquelle<select
          v-model="source"
          class="form-select"
          data-test="plot-source"
        >
          <option
            v-for="item in sources"
            :key="item"
            :value="item"
          >
            {{ sourceNames[item] }}
          </option>
        </select></label
      >
      <label class="col"
        >Label aus Studien-YAML<select
          v-model="label"
          class="form-select"
          data-test="plot-label"
        >
          <option
            v-for="item in labels"
            :key="item.name"
            :value="item.name"
          >
            {{ item.name }}
          </option>
        </select></label
      >
      <label class="col"
        >Gruppe<select
          v-model="group"
          class="form-select"
          data-test="plot-group"
        >
          <option value="">Alle Gruppen</option>
          <option
            v-for="item in groups"
            :key="item"
            :value="item"
          >
            {{ item }}
          </option>
        </select></label
      >
    </div>
    <template v-if="plots.variables.length >= 2">
      <div class="row g-2 mt-2">
        <label class="col"
          >X-Achse<select
            v-model="x"
            class="form-select"
            data-test="plot-x"
          >
            <option
              v-for="name in plots.variables"
              :key="name"
              :value="name"
            >
              {{ name }}
            </option>
          </select></label
        ><label class="col"
          >Y-Achse<select
            v-model="y"
            class="form-select"
            data-test="plot-y"
          >
            <option
              v-for="name in plots.variables"
              :key="name"
              :value="name"
            >
              {{ name }}
            </option>
          </select></label
        >
      </div>
      <p class="small mt-2">
        {{ points.length }} Punkte · {{ missing }} mit fehlenden Achsenwerten nicht gezeichnet.
        Insgesamt {{ plots.total }} eingeschlossene Einheiten; {{ plots.omitted }} wegen des
        YAML-Punktlimits nicht übertragen (erste Einheiten, keine Zufallsstichprobe).
      </p>
      <figure>
        <figcaption>Streudiagramm: {{ x }} / {{ y }} · {{ label }}</figcaption>
        <svg
          v-if="points.length"
          viewBox="0 0 720 400"
          role="img"
          :aria-label="`Streudiagramm ${x} gegen ${y}, Label ${label}`"
          class="scatter"
          data-test="scatter-plot"
        >
          <line
            x1="80"
            x2="680"
            y1="340"
            y2="340"
            stroke="currentColor"
          />
          <line
            x1="80"
            x2="80"
            y1="30"
            y2="340"
            stroke="currentColor"
          />
          <g
            v-for="tick in [0, 0.25, 0.5, 0.75, 1]"
            :key="tick"
          >
            <text
              :x="80 + tick * 600"
              y="360"
              text-anchor="middle"
              font-size="11"
            >
              {{ (xd[0] + tick * (xd[1] - xd[0])).toPrecision(3) }}
            </text>
            <text
              x="72"
              :y="344 - tick * 310"
              text-anchor="end"
              font-size="11"
            >
              {{ (yd[0] + tick * (yd[1] - yd[0])).toPrecision(3) }}
            </text>
          </g>
          <circle
            v-for="(point, index) in points"
            :key="index"
            :cx="plotPosition(point.x, xd, 80, 600)"
            :cy="plotPosition(point.y, yd, 340, -310)"
            r="4"
            :fill="states[point.state].color"
            fill-opacity="0.75"
            :data-state="point.state"
            data-test="scatter-point"
          >
            <title>
              {{ point.group }} · {{ states[point.state].text }} · {{ x }}: {{ point.x }} · {{ y }}:
              {{ point.y }}
            </title>
          </circle>
          <text
            x="380"
            y="390"
            text-anchor="middle"
          >
            {{ x }}
          </text>
          <text
            transform="translate(16 185) rotate(-90)"
            text-anchor="middle"
          >
            {{ y }}
          </text>
        </svg>
        <p
          v-else
          data-test="scatter-empty"
        >
          Keine vollständigen numerischen Werte für diese Auswahl.
        </p>
      </figure>
      <ul
        class="list-inline"
        aria-label="Legende"
      >
        <li
          v-for="(state, key) in states"
          :key="key"
          class="list-inline-item"
        >
          <span :style="{ color: state.color }">●</span> {{ state.text }} ({{
            points.filter((point) => point.state === key).length
          }})
        </li>
      </ul>
    </template>
    <p v-else>
      Für das Streudiagramm mindestens zwei numerische Variablen in der Studien-YAML konfigurieren.
    </p>
    <p class="small">
      Forest-Plot: Anteil positiver Labels unter positiven und explizit negativen Beobachtungen,
      gesamter eingeschlossener Datensatz. Unbekannte Ergebnisse bleiben außerhalb des Nenners.
      Einheit: Indexbefund; Annotationen werden auf Untersuchungsebene zugeordnet.
    </p>
    <p
      v-if="!plots.independent"
      class="alert alert-info"
    >
      Mehrere Einheiten pro Patient: nur deskriptive Anteile, keine Konfidenzintervalle.
    </p>
    <StudyForestPlot
      :rows="forest"
      :bounds="[0, 1]"
      :title="`Label-Präsenz: ${label} · ${(plots.confidence * 100).toFixed(0)} %-Wilson-Konfidenzintervalle`"
    />
  </section>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { StudyPlotResult, StudyPlotState } from '@/api/studyCohortApi'
import StudyForestPlot from './StudyForestPlot.vue'
import { plotDomain, plotPosition } from './studyPlots'
const props = defineProps<{ plots: StudyPlotResult }>()
const sourceNames = {
  endpoint: 'Studienendpunkt',
  image_annotation: 'Bildannotation',
  video_annotation: 'Validiertes Videosegment'
}
const states: Record<StudyPlotState, { color: string; text: string }> = {
  positive: { color: '#0072b2', text: 'Positiv' },
  negative: { color: '#d55e00', text: 'Negativ' },
  missing: { color: '#777777', text: 'Fehlend' },
  conflicting: { color: '#cc79a7', text: 'Widersprüchlich' },
  ineligible: { color: '#009e73', text: 'Nicht geeignet' },
  eligibility_unknown: { color: '#8a6500', text: 'Eignung unbekannt' }
}
const sources = computed(() => [...new Set(props.plots.labels.map((item) => item.source))])
const source = ref(props.plots.labels[0]?.source ?? 'endpoint')
const labels = computed(() => props.plots.labels.filter((item) => item.source === source.value))
const label = ref(labels.value[0]?.name ?? '')
const x = ref(props.plots.variables[0] ?? '')
const y = ref(props.plots.variables[1] ?? '')
const group = ref('')
const groups = computed(() => [...new Set(props.plots.rates.map((row) => row.group))])
watch(labels, (choices) => {
  if (!choices.some((item) => item.name === label.value)) label.value = choices[0]?.name ?? ''
})
const selected = computed(() =>
  props.plots.points.filter((point) => !group.value || point.group === group.value)
)
const points = computed(() =>
  selected.value.flatMap((point) => {
    const horizontal = point.values.find((item) => item.name === x.value)?.value
    const vertical = point.values.find((item) => item.name === y.value)?.value
    const state = point.labels.find((item) => item.name === label.value)?.state ?? 'missing'
    return typeof horizontal === 'number' &&
      Number.isFinite(horizontal) &&
      typeof vertical === 'number' &&
      Number.isFinite(vertical)
      ? [{ x: horizontal, y: vertical, state, group: point.group }]
      : []
  })
)
const missing = computed(() => selected.value.length - points.value.length)
const xd = computed(() => plotDomain(points.value.map((point) => point.x)))
const yd = computed(() => plotDomain(points.value.map((point) => point.y)))
const forest = computed(() =>
  props.plots.rates
    .filter((row) => row.label === label.value && (!group.value || row.group === group.value))
    .map((row) => ({
      label: row.group,
      value: row.rate,
      low: row.low,
      high: row.high,
      detail: `${String(row.positive)} / ${String(row.positive + row.negative)}; unbekannt: ${String(row.unknown)}`
    }))
)
</script>
<style scoped>
.scatter {
  width: 100%;
  min-width: 480px;
}
figure {
  overflow-x: auto;
}
</style>
