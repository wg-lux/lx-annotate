<template>
  <section
    class="border rounded p-3 mb-3"
    aria-label="Studienlabels"
  >
    <div class="d-flex flex-wrap gap-3 align-items-end">
      <label
        >Studie (optional)
        <select
          :value="catalog?.studyCohortId ?? ''"
          class="form-select"
          :disabled="disabled"
          data-test="label-study"
          @change="changeStudy"
        >
          <option value="">Ohne Studie – alle Labels</option>
          <option
            v-for="study in studies"
            :key="study.id"
            :value="study.id"
          >
            {{ study.name }}
          </option>
        </select>
      </label>
      <label v-if="catalog?.scopes.length"
        >Expertise / Label-Bereich
        <select
          :value="scope"
          class="form-select"
          :disabled="loading || disabled"
          data-test="label-scope"
          @change="changeScope"
        >
          <option value="">Alle Bereiche</option>
          <option
            v-for="item in catalog.scopes"
            :key="item.name"
            :value="item.name"
          >
            {{ item.displayName }}
          </option>
        </select>
      </label>
      <button
        type="button"
        class="btn btn-outline-secondary mb-0"
        :disabled="loading || disabled"
        data-test="reload-label-catalog"
        @click="reload"
      >
        {{ loading ? 'Labels werden geladen …' : 'Studien und Labels neu laden' }}
      </button>
    </div>
    <p
      v-if="catalog?.locked"
      class="small mt-2 mb-0"
    >
      Studienlabels gesperrt: Neue Annotationen verwenden nur die konfigurierten Labels. Vorhandene
      Annotationen bleiben sichtbar.
    </p>
    <p
      v-if="catalog?.scopes.length"
      class="small mt-2 mb-0"
    >
      Bereiche gruppieren Labels nach Expertise; sie ändern keine Berechtigungen.
    </p>
    <p
      v-if="error"
      role="alert"
      class="text-danger mb-0 mt-2"
    >
      {{ error }}
    </p>
  </section>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { fetchAnnotationLabelCatalog, type AnnotationLabelCatalog } from '@/api/annotationLabelsApi'
import { fetchStudyCohorts, type SavedStudyCohort } from '@/api/studyCohortApi'

const props = defineProps<{
  catalog: AnnotationLabelCatalog | null
  scope: string
  disabled?: boolean
  beforeChange?: () => boolean
  beforeScopeChange?: () => boolean
}>()
const emit = defineEmits<{
  catalog: [value: AnnotationLabelCatalog | null]
  'update:scope': [value: string]
}>()
const studies = ref<SavedStudyCohort[]>([])
const loading = ref(false)
const error = ref('')
let generation = 0

async function load(studyId: number | null, refreshStudies: boolean): Promise<void> {
  const request = ++generation
  loading.value = true
  error.value = ''
  const catalogRequest = fetchAnnotationLabelCatalog(studyId)
  const studiesRequest = refreshStudies ? fetchStudyCohorts() : Promise.resolve(studies.value)
  const [catalogResult, studiesResult] = await Promise.allSettled([catalogRequest, studiesRequest])
  if (request !== generation) return
  if (catalogResult.status === 'fulfilled') emit('catalog', catalogResult.value)
  else error.value = 'Labels konnten nicht geladen werden. Die bisherige Auswahl bleibt aktiv.'
  if (studiesResult.status === 'fulfilled') studies.value = studiesResult.value
  else
    error.value +=
      ' Die Studienauswahl konnte nicht geladen werden; Annotation ohne Studie bleibt möglich.'
  loading.value = false
}
function changeStudy(event: Event): void {
  const select = event.target as HTMLSelectElement
  const id = select.value ? Number(select.value) : null
  select.value = props.catalog?.studyCohortId == null ? '' : String(props.catalog.studyCohortId)
  if (props.beforeChange && !props.beforeChange()) return
  if (id === null) {
    generation += 1
    loading.value = false
    error.value = ''
    emit('catalog', null)
    emit('update:scope', '')
    return
  }
  void load(id, false)
}
function changeScope(event: Event): void {
  const select = event.target as HTMLSelectElement
  if (props.beforeScopeChange && !props.beforeScopeChange()) {
    select.value = props.scope
    return
  }
  emit('update:scope', select.value)
}
function reload(): void {
  if (props.beforeChange && !props.beforeChange()) return
  void load(props.catalog?.studyCohortId ?? null, true)
}
async function loadStudies(): Promise<void> {
  const request = generation
  try {
    const available = await fetchStudyCohorts()
    if (request === generation) studies.value = available
  } catch {
    if (request === generation) error.value = 'Die Studienauswahl konnte nicht geladen werden; Annotation ohne Studie bleibt möglich.'
  }
}
onMounted(() => { void loadStudies() })
onUnmounted(() => {
  generation += 1
})
</script>
