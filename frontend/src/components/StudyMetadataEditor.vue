<template>
  <fieldset class="mt-4">
    <legend class="h6">Studienprotokoll</legend>
    <p class="text-sm">
      Alle Einschlusskriterien müssen erfüllt sein; Referenzen innerhalb eines Kriteriums sind
      Alternativen. Altersgruppen gelten einschließlich ihrer Grenzen in vollendeten Jahren am
      Untersuchungsbeginn. Fehlende Alters- oder Versionsangaben schließen eine Untersuchung bei
      entsprechenden Kriterien aus.
    </p>
    <h6>Teilnehmende Patientenzentren</h6>
    <p class="small">Ohne Auswahl gelten alle zugänglichen Patientenzentren.</p>
    <label v-for="center in availableCenters" :key="center.key" class="form-check">
      <input
        v-model="selectedCenterKeys"
        type="checkbox"
        class="form-check-input"
        :value="center.key"
        :data-test="`participating-center-${center.key}`"
      />
      {{ center.label }}
    </label>

    <h6 class="mt-3">Altersgruppen</h6>
    <div
      v-for="(group, index) in model.ageGroups"
      :key="index"
      class="d-flex gap-2 mb-2"
    >
      <label
        >Name
        <input
          v-model="group.name"
          class="form-control"
          required
      /></label>
      <label
        >Mindestalter
        <input
          v-model.number="group.minimumAge"
          class="form-control"
          type="number"
          min="0"
          max="150"
          required
      /></label>
      <label
        >Höchstalter (optional)
        <input
          :value="group.maximumAge"
          class="form-control"
          type="number"
          min="0"
          max="150"
          @input="setMaximumAge(index, $event)"
      /></label>
      <button
        type="button"
        class="btn btn-link"
        @click="model.ageGroups.splice(index, 1)"
      >
        Entfernen
      </button>
    </div>
    <button
      type="button"
      class="btn btn-outline-secondary btn-sm"
      @click="model.ageGroups.push({ name: '', minimumAge: 0, maximumAge: null })"
    >
      Altersgruppe hinzufügen
    </button>

    <h6 class="mt-3">Erforderliche Terminologieversionen</h6>
    <div
      v-for="(requirement, index) in model.terminologyRequirements"
      :key="index"
      class="d-flex gap-2 mb-2"
    >
      <StudyTerminologySelect v-model="model.terminologyRequirements[index]" />
      <button
        type="button"
        class="btn btn-link"
        @click="model.terminologyRequirements.splice(index, 1)"
      >
        Entfernen
      </button>
    </div>
    <button
      type="button"
      class="btn btn-outline-secondary btn-sm"
      @click="model.terminologyRequirements.push({ module: '', version: '' })"
    >
      Terminologie hinzufügen
    </button>

    <h6 class="mt-3">Einschlusskriterien</h6>
    <div
      v-for="(criterion, index) in model.inclusionCriteria"
      :key="index"
      class="border rounded p-3 mb-2"
    >
      <label class="d-block"
        >Name
        <input
          v-model="criterion.name"
          class="form-control"
          required
      /></label>
      <label class="d-block"
        >Beschreibung
        <textarea
          v-model="criterion.description"
          class="form-control"
        ></textarea>
      </label>
      <div
        v-for="(concept, conceptIndex) in criterion.concepts"
        :key="conceptIndex"
        class="d-flex flex-wrap gap-2 mt-2 concept-panel"
        :data-concept-kind="concept.kind"
      >
        <StudyTerminologySelect
          v-model="criterion.concepts[conceptIndex]"
          :study-terminology="studyTerminology"
        />
        <label
          >Typ
          <select
            v-model="concept.kind"
            class="form-select concept-input"
          >
            <StudyVocabularyOptions :options="choices.options('concept_kind')" />
          </select></label
        >
        <StudyConceptSearch v-model="criterion.concepts[conceptIndex]" />
        <button
          type="button"
          class="btn btn-link"
          @click="criterion.concepts.splice(conceptIndex, 1)"
        >
          Referenz entfernen
        </button>
      </div>
      <button
        type="button"
        class="btn btn-outline-secondary btn-sm mt-2"
        @click="criterion.concepts.push({ module: '', version: '', kind: 'finding', name: '' })"
      >
        Referenz hinzufügen
      </button>
      <button
        type="button"
        class="btn btn-link"
        @click="model.inclusionCriteria.splice(index, 1)"
      >
        Kriterium entfernen
      </button>
    </div>
    <button
      type="button"
      class="btn btn-outline-secondary btn-sm"
      @click="model.inclusionCriteria.push({ name: '', description: '', concepts: [] })"
    >
      Kriterium hinzufügen
    </button>
    <label class="d-block my-3">
      Datenquelle für Auswertung und Studienexport
      <select v-model="preferredProfession" class="form-select" data-test="preferred-report-profession">
        <option :value="null">Gespeicherte Untersuchungsdaten</option>
        <StudyVocabularyOptions :options="choices.options('profession')" />
      </select>
      <small v-if="preferredProfession" class="text-muted">
        Die Berufsangabe stammt aus der Selbstauskunft beim Speichern. Es gilt der jüngste
        abgeschlossene Bericht der bevorzugten Gruppe, sonst der jüngste abgeschlossene Bericht
        mit zugeordnetem Benutzer und strukturierten Daten. Ohne solchen Bericht gelten die
        gespeicherten Untersuchungsdaten.
      </small>
    </label>
    <StudyAnalysisEditor v-model="analyses" :study-terminology="studyTerminology" />
    <StudyLabelPresentationEditor v-model="model.labelPresentation" />
  </fieldset>
</template>

<script setup lang="ts">
import StudyVocabularyOptions from '@/components/StudyVocabularyOptions.vue'
import { useStudyVocabularyStore } from '@/stores/studyVocabularyStore'
import { computed } from 'vue'
import StudyTerminologySelect from '@/components/StudyTerminologySelect.vue'
import StudyConceptSearch from '@/components/StudyConceptSearch.vue'
import StudyAnalysisEditor from '@/components/StudyAnalysisEditor.vue'
import StudyLabelPresentationEditor from '@/components/StudyLabelPresentationEditor.vue'
import type { StudyCohortCenterOption } from '@/api/studyApi'
import type { StudyMetadata } from '@/api/studyCohortApi'

const choices = useStudyVocabularyStore()
const props = defineProps<{ centers?: StudyCohortCenterOption[] }>()
const model = defineModel<StudyMetadata>({ required: true })
const studyTerminology = computed(() => {
  const requirements = model.value.terminologyRequirements
  const [requirement] = requirements
  return requirements.length === 1 && requirement.module && requirement.version
    ? requirement
    : undefined
})
const availableCenters = computed(() => {
  const options = new Map((props.centers ?? []).map((center) => [center.key, center]))
  for (const { centerKey, name } of model.value.participatingCenters) {
    if (!options.has(centerKey)) options.set(centerKey, { key: centerKey, label: name })
  }
  return [...options.values()]
})
const selectedCenterKeys = computed({
  get: () => model.value.participatingCenters.map(({ centerKey }) => centerKey),
  set: (keys: string[]) => {
    model.value.participatingCenters = availableCenters.value
      .filter(({ key }) => keys.includes(key))
      .map(({ key, label }) => ({ centerKey: key, name: label }))
  }
})
const preferredProfession = computed({
  get: () => model.value.preferredReportProfession ?? null,
  set: (value) => {
    model.value.preferredReportProfession = value
  }
})
const analyses = computed({
  get: () => model.value.analysisDefinitions ?? [],
  set: (value) => {
    model.value.analysisDefinitions = value
  }
})

function setMaximumAge(index: number, event: Event): void {
  const group = model.value.ageGroups[index]
  if (!(event.target instanceof HTMLInputElement)) return
  group.maximumAge = event.target.value === '' ? null : event.target.valueAsNumber
}
</script>
