<template>
  <section
    v-for="result in results"
    :key="result.name"
    class="mt-3"
    data-test="categorical-result"
  >
    <h4 class="h6">{{ result.name }} · {{ result.method }}</h4>
    <p>
      Endpunkt: {{ result.endpoint }} · Vollständig: {{ result.observations }} · Ausgeschlossen:
      {{ result.excluded }} · Konfidenzniveau: {{ (1 - result.alpha) * 100 }} %
    </p>
    <p v-if="result.design">Studiendesign: {{ result.design }}</p>
    <p v-if="result.p !== null">Zweiseitiger, unadjustierter p-Wert: {{ result.p }}</p>
    <p v-if="result.statistic !== null">
      χ²: {{ result.statistic }} · Freiheitsgrade: {{ result.df }}
    </p>
    <table
      class="table table-sm"
      aria-label="Kontingenztabelle"
    >
      <thead>
        <tr>
          <th>Gruppe / Indextest</th>
          <th
            v-for="column in result.columns"
            :key="column"
          >
            {{ column }}
          </th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="(row, index) in result.rows"
          :key="row"
        >
          <th>{{ row }}</th>
          <td
            v-for="(count, column) in result.table[index]"
            :key="column"
          >
            {{ count }}
          </td>
        </tr>
      </tbody>
    </table>
    <p class="small">
      {{
        result.method === 'diagnostic_accuracy'
          ? 'Referenzstandard und Indextest stammen aus derselben verknüpften Einheit. Prädiktive Werte und Gesamtgenauigkeit hängen von der untersuchten Population ab.'
          : 'Gruppe 1 relativ zu Gruppe 2. Keine Korrektur für Mehrfachtests, Confounder oder Nullzellen.'
      }}
    </p>
    <StudyForestPlot
      :rows="
        result.estimates.map((item) => ({
          label: labels[item.term] ?? item.term,
          value: item.value,
          low: item.low,
          high: item.high,
          detail: `${intervals[item.interval]}${item.note ? ': ' + item.note : ''}`
        }))
      "
      :title="`${result.name}: Schätzer und Konfidenzintervalle`"
      :reference="result.method === 'diagnostic_accuracy' ? 0 : 1"
      :bounds="result.method === 'diagnostic_accuracy' ? [0, 1] : undefined"
    />
    <p
      v-for="item in result.estimates.filter((item) => item.note)"
      :key="item.term"
      role="status"
    >
      {{ labels[item.term] ?? item.term }}: {{ item.note }}
    </p>
  </section>
</template>
<script setup lang="ts">
import type { StudyCategoricalResult } from '@/api/studyCohortApi'
import StudyForestPlot from './StudyForestPlot.vue'
defineProps<{ results: StudyCategoricalResult[] }>()
const intervals = {
  conditional_exact: 'Exaktes bedingtes Intervall',
  katz_log: 'Katz-Log-Intervall',
  wilson: 'Wilson-Intervall'
}
const labels: Record<string, string> = {
  odds_ratio: 'Odds-Ratio',
  risk_ratio: 'Risiko-Ratio',
  sensitivity: 'Sensitivität',
  specificity: 'Spezifität',
  positive_predictive_value: 'Positiver prädiktiver Wert',
  negative_predictive_value: 'Negativer prädiktiver Wert',
  accuracy: 'Gesamtgenauigkeit'
}
</script>
