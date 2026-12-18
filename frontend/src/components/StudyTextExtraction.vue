<template>
  <section class="card card-body mb-3" data-test="study-text-extraction">
    <h2 class="h5">Berichte nach Studienkriterien auswerten</h2>
    <p>
      Durchsucht die anonymisierten Berichte der Kohorte mit den gespeicherten Textregeln dieser
      Studie. Vorschläge werden erst nach Ihrer Bestätigung als Befund übernommen und gelangen dann
      über den Ledger in Excel- und Hub-Exporte.
    </p>
    <p class="small text-muted" data-test="study-text-rule-count">
      {{ findingRuleCount }} Befundregeln, {{ classificationRuleCount }} Klassifikationsregeln.
      Regeln werden in der Studiendefinition (YAML) gepflegt.
    </p>
    <div class="d-flex gap-2 flex-wrap mb-2">
      <button
        type="button"
        class="btn btn-primary"
        :disabled="!cohortId || !saved || !findingRuleCount || busy"
        data-test="run-study-text-extraction"
        @click="run"
      >
        Berichte auswerten
      </button>
      <button
        type="button"
        class="btn btn-outline-secondary"
        :disabled="!cohortId || !saved || busy"
        data-test="load-study-text-suggestions"
        @click="reload"
      >
        Vorschläge laden
      </button>
    </div>
    <p v-if="cohortId && !saved" class="small text-warning">
      Speichern Sie die Studie, bevor Berichte ausgewertet werden.
    </p>
    <p v-if="summary" role="status" data-test="study-text-summary">
      {{ summary.extractedReportCount }} Berichte neu ausgewertet,
      {{ summary.unchangedReportCount }} bereits ausgewertet,
      {{ summary.candidateReportCount }} Berichte in der Kohorte.
      <template v-if="summary.overLimitReportCount">
        {{ summary.overLimitReportCount }} Berichte liegen über der Fallgrenze und wurden nicht
        ausgewertet.
      </template>
    </p>
    <div v-if="error" class="alert alert-danger" role="alert">{{ error }}</div>
    <p v-if="loaded && !suggestions.length" class="text-muted">
      Keine Befundvorschläge für die gespeicherte Studiendefinition.
    </p>
    <ul v-if="suggestions.length" class="list-group" data-test="study-text-suggestions">
      <li
        v-for="suggestion in suggestions"
        :id="`suggestion-${suggestion.instance}`"
        :key="suggestion.instance"
        tabindex="-1"
        class="list-group-item"
      >
        <strong>{{ suggestion.title }}</strong>
        <span class="ms-2 small text-muted">Bericht {{ suggestion.report }}</span>
        <span class="badge ms-2" :class="presence_class[suggestion.presence]">
          {{ presence_label[suggestion.presence] }}
        </span>
        <ul class="small mt-2">
          <li v-for="item in suggestion.evidence" :key="item">{{ item }}</li>
        </ul>
        <small v-if="suggestion.approved && suggestion.classifications.length" class="text-muted">
          Klassifikationsvorschläge · Gespeicherte Auswahl hier nicht verfügbar
        </small>
        <component
          :is="suggestion.approved ? 'div' : 'label'"
          v-for="item in suggestion.classifications"
          :key="choice_key(item)"
          :class="{ 'form-check': !suggestion.approved }"
        >
          <input
            v-if="!suggestion.approved"
            v-model="selected[suggestion.instance]"
            class="form-check-input"
            type="checkbox"
            :value="choice_key(item)"
            :disabled="busy"
          />
          {{ item.title }} <span class="text-muted">({{ item.evidence.join(', ') }})</span>
        </component>
        <span v-if="suggestion.approved" class="text-success" role="status">
          Als Befund übernommen
        </span>
        <button
          v-else
          type="button"
          class="btn btn-outline-primary btn-sm mt-2"
          :disabled="busy || suggestion.presence !== 'present'"
          data-test="approve-study-text-suggestion"
          @click="approve(suggestion)"
        >
          Als Befund übernehmen
        </button>
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import type { StudyMetadata } from '@/api/studyCohortApi'
import {
  approve_study_text_suggestion,
  load_study_text_suggestions,
  run_study_text_extraction,
  study_text_error_message,
  type StudyClassificationSuggestion,
  type StudyFindingSuggestion,
  type StudyTextExtractionSummary
} from '@/api/studyTextExtractionApi'

const props = defineProps<{ cohortId: number | null; saved: boolean; metadata: StudyMetadata }>()
const emit = defineEmits<{ approved: [] }>()

const summary = ref<StudyTextExtractionSummary | null>(null)
const suggestions = ref<StudyFindingSuggestion[]>([])
const selected = ref<Record<string, string[]>>({})
const loaded = ref(false)
const busy = ref(false)
const error = ref('')
let generation = 0

const findingRuleCount = computed(() => props.metadata.textExtraction?.length ?? 0)
const classificationRuleCount = computed(
  () => props.metadata.classificationTextExtraction?.length ?? 0
)
const presence_label = {
  present: 'Vorhanden',
  absent: 'Verneint',
  uncertain: 'Unsicher / widersprüchlich'
}
const presence_class = {
  present: 'bg-success',
  absent: 'bg-secondary',
  uncertain: 'bg-warning text-dark'
}

function choice_key(item: StudyClassificationSuggestion): string {
  return `${item.classification}\u0000${item.choice}`
}

function reset(): void {
  generation += 1
  summary.value = null
  suggestions.value = []
  selected.value = {}
  loaded.value = false
  busy.value = false
  error.value = ''
}

// A different cohort or unsaved edits invalidate results computed for the old definition.
watch(() => [props.cohortId, props.saved] as const, reset)
onBeforeUnmount(() => { generation += 1 })

async function guarded(action: (cohort_id: number) => Promise<void>): Promise<void> {
  const cohort_id = props.cohortId
  if (cohort_id === null || !props.saved || busy.value) return
  const request_generation = ++generation
  busy.value = true
  error.value = ''
  try {
    await action(cohort_id)
  } catch (failure: unknown) {
    if (request_generation === generation) error.value = study_text_error_message(failure)
  } finally {
    if (request_generation === generation) busy.value = false
  }
}

async function load(cohort_id: number): Promise<void> {
  const request_generation = generation
  const rows = await load_study_text_suggestions(cohort_id)
  if (request_generation !== generation) return
  suggestions.value = rows
  selected.value = Object.fromEntries(
    rows.filter((row) => !row.approved).map((row) => [
      row.instance,
      selected.value[row.instance] ?? row.classifications.map(choice_key)
    ])
  )
  loaded.value = true
}

async function run(): Promise<void> {
  await guarded(async (cohort_id) => {
    const request_generation = generation
    const result = await run_study_text_extraction(cohort_id)
    if (request_generation !== generation) return
    summary.value = result
    await load(cohort_id)
  })
}

async function reload(): Promise<void> {
  await guarded(load)
}

async function approve(suggestion: StudyFindingSuggestion): Promise<void> {
  await guarded(async (cohort_id) => {
    const request = generation
    const index = suggestions.value.indexOf(suggestion)
    const chosen = new Set(selected.value[suggestion.instance] ?? [])
    await approve_study_text_suggestion(
      cohort_id,
      suggestion,
      suggestion.classifications.filter((item) => chosen.has(choice_key(item)))
    )
    if (request !== generation) return
    suggestions.value[index] = { ...suggestion, approved: true }
    emit('approved')
    await load(cohort_id)
    await nextTick()
    if (request !== generation) return
    const rows = suggestions.value
    const current = rows.findIndex((row) => row.instance === suggestion.instance)
    const start = current < 0 ? index : current + 1
    const next = [...rows.slice(start), ...rows.slice(0, start)].find(
      (row) => !row.approved && row.presence === 'present' && row.instance !== suggestion.instance
    )
    if (next) document.getElementById(`suggestion-${next.instance}`)?.focus()
  })
}
</script>
