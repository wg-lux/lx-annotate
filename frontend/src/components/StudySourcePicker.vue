<template>
  <div data-test="study-source-picker">
    <fieldset>
      <legend class="h6">Welche Datenquellen beschreiben die Fälle?</legend>
      <p class="small text-muted">
        Alle Quellen beziehen sich auf dieselben Patientenuntersuchungen. Wählen Sie beliebig viele
        oder keine; ohne Quelle prüft die Studie nur Untersuchungen und Protokoll. Die Auswahl
        steuert, welche Einstellungen hier angezeigt werden, und wird nicht gespeichert.
      </p>
      <div class="d-flex flex-wrap gap-3">
        <div v-for="source in STUDY_SOURCES" :key="source" class="form-check">
          <input
            :id="`study-source-${source}`"
            v-model="model"
            class="form-check-input"
            type="checkbox"
            :value="source"
            :data-test="`study-source-${source}`"
          />
          <label class="form-check-label" :for="`study-source-${source}`">
            {{ SOURCE_LABELS[source] }}
          </label>
        </div>
      </div>
    </fieldset>

    <div class="table-responsive mt-3">
      <table class="table table-sm align-middle mb-0" data-test="hypothesis-coverage">
        <caption class="caption-top small">
          Was liefert jede gewählte Quelle für die Hypothese?
        </caption>
        <thead>
          <tr>
            <th scope="col">Quelle</th>
            <th scope="col">Index-Befund / Exposition</th>
            <th scope="col">Endpunkte</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="!coverage.length">
            <td colspan="3" class="text-muted">
              Keine Quelle gewählt. Population und Endpunkte kommen dann nur aus dem Protokoll.
            </td>
          </tr>
          <tr v-for="row in coverage" :key="row.source" :data-test="`coverage-${row.source}`">
            <th scope="row">{{ row.label }}</th>
            <td>
              <span class="badge me-1" :class="badge[row.index.state]">
                {{ state_label[row.index.state] }}
              </span>
              {{ row.index.detail }}
            </td>
            <td>
              <span class="badge me-1" :class="badge[row.endpoint.state]">
                {{ state_label[row.endpoint.state] }}
              </span>
              {{ row.endpoint.detail }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  SOURCE_LABELS,
  STUDY_SOURCES,
  type CoverageState,
  type SourceCoverage,
  type StudySource
} from '@/views/studies/studySetupGuide'

const model = defineModel<StudySource[]>({ required: true })
defineProps<{ coverage: SourceCoverage[] }>()

const state_label: Record<CoverageState, string> = {
  covered: 'Abgedeckt',
  open: 'Offen',
  not_applicable: 'Nicht zutreffend'
}
const badge: Record<CoverageState, string> = {
  covered: 'bg-success',
  open: 'bg-warning text-dark',
  not_applicable: 'bg-secondary'
}
</script>
