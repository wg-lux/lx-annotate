<template>
  <figure>
    <figcaption>{{ title }}</figcaption>
    <svg
      v-if="rows.length"
      role="img"
      :aria-label="title"
      :viewBox="`0 0 800 ${height}`"
      class="study-forest"
      data-test="forest-plot"
    >
      <line
        :x1="position(reference ?? 0)"
        :x2="position(reference ?? 0)"
        y1="15"
        :y2="height - 35"
        stroke="#888"
        stroke-dasharray="4"
      />
      <g
        v-for="(row, index) in rows"
        :key="row.label"
        :transform="`translate(0, ${30 + index * 42})`"
        data-test="forest-row"
      >
        <title>{{ row.label }}: {{ row.value ?? 'Nicht bestimmbar' }}; {{ row.detail }}</title>
        <text
          x="5"
          y="4"
          font-size="12"
        >
          {{ row.label }}
        </text>
        <template v-if="row.value !== null">
          <line
            v-if="row.low !== null && row.high !== null"
            :x1="position(row.low)"
            :x2="position(row.high)"
            y1="0"
            y2="0"
            stroke="#235789"
            stroke-width="3"
            data-test="confidence-interval"
          />
          <circle
            :cx="position(row.value)"
            cy="0"
            r="5"
            fill="#235789"
          />
        </template>
        <text
          v-else
          x="260"
          y="4"
          font-size="12"
        >
          Nicht bestimmbar
        </text>
        <text
          x="260"
          y="18"
          font-size="10"
        >
          {{ row.detail }}
        </text>
      </g>
      <line
        x1="260"
        x2="760"
        :y1="height - 30"
        :y2="height - 30"
        stroke="currentColor"
      />
      <text
        x="260"
        :y="height - 10"
        font-size="12"
      >
        {{ domain[0].toPrecision(3) }}
      </text>
      <text
        x="760"
        :y="height - 10"
        font-size="12"
        text-anchor="end"
      >
        {{ domain[1].toPrecision(3) }}
      </text>
    </svg>
    <p v-else>Keine auswertbaren Gruppen.</p>
    <details>
      <summary>Plotdaten als Tabelle</summary>
      <table class="table table-sm">
        <thead>
          <tr>
            <th>Label / Term</th>
            <th>Schätzer</th>
            <th>Untergrenze</th>
            <th>Obergrenze</th>
            <th>Beobachtungen</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="row in rows"
            :key="row.label"
          >
            <td>{{ row.label }}</td>
            <td>{{ row.value ?? 'Nicht bestimmbar' }}</td>
            <td>{{ row.low ?? '—' }}</td>
            <td>{{ row.high ?? '—' }}</td>
            <td>{{ row.detail }}</td>
          </tr>
        </tbody>
      </table>
    </details>
  </figure>
</template>
<script setup lang="ts">
import { computed } from 'vue'
import { plotDomain, plotPosition, type ForestRow } from './studyPlots'
const props = defineProps<{
  rows: ForestRow[]
  title: string
  bounds?: [number, number]
  reference?: number
}>()
const domain = computed(
  () =>
    props.bounds ??
    plotDomain([
      props.reference ?? 0,
      ...props.rows.flatMap((row) =>
        [row.value, row.low, row.high].filter((value): value is number => value !== null)
      )
    ])
)
const height = computed(() => Math.max(100, props.rows.length * 42 + 55))
function position(value: number): number {
  return plotPosition(value, domain.value, 260, 500)
}
</script>
<style scoped>
.study-forest {
  width: 100%;
  min-width: 600px;
}
figure {
  overflow-x: auto;
}
</style>
