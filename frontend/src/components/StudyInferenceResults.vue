<template>
  <section
    v-for="result in results"
    :key="result.name"
    class="mt-3"
    data-test="inference-result"
  >
    <h4 class="h6">{{ result.name }} · {{ result.method }}</h4>
    <p>
      Vollständig: {{ result.observations }} · Fehlend ausgeschlossen:
      {{ result.missingObservations }} · Freiheitsgrade: {{ result.degreesOfFreedom }} · α:
      {{ result.alpha }}
    </p>
    <p v-if="result.rSquared !== null">R²: {{ result.rSquared }}</p>
    <p
      v-for="entry in result.groupCounts"
      :key="entry.group"
    >
      {{ entry.group }}: {{ entry.count }}
    </p>
    <p class="small">
      Zweiseitige, unadjustierte p-Werte; Konfidenzniveau {{ (1 - result.alpha) * 100 }} %. Keine
      automatische Bestätigung der Studienhypothese.
    </p>
    <StudyForestPlot
      :rows="
        result.estimates.map((item) => ({
          label: item.term,
          value: item.estimate,
          low: item.confidenceLow,
          high: item.confidenceHigh,
          detail: `p = ${item.pValue}`
        }))
      "
      :title="`${result.name}: Schätzer und Konfidenzintervalle`"
    />
    <div class="table-responsive">
      <table class="table table-sm">
        <thead>
          <tr>
            <th>Term</th>
            <th>Schätzer</th>
            <th>Standardfehler</th>
            <th>t</th>
            <th>p</th>
            <th>Konfidenzintervall</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="estimate in result.estimates"
            :key="estimate.term"
          >
            <td>{{ estimate.term }}</td>
            <td>{{ estimate.estimate }}</td>
            <td>{{ estimate.standardError }}</td>
            <td>{{ estimate.statistic }}</td>
            <td>{{ estimate.pValue }}</td>
            <td>{{ estimate.confidenceLow }} bis {{ estimate.confidenceHigh }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>
<script setup lang="ts">
import StudyForestPlot from './StudyForestPlot.vue'
import type { StudyInferenceResult } from '@/api/studyCohortApi'
defineProps<{ results: StudyInferenceResult[] }>()
</script>
