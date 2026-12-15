<template>
  <section
    class="border rounded p-3 mb-3"
    aria-label="Studienlabels"
  >
    <div class="d-flex flex-wrap gap-3 align-items-end">
      <label
        >Studie (optional)
        <select
          :value="selectedStudyId ?? ''"
          class="form-select"
          :disabled="disabled"
          data-test="label-study"
          @change="changeStudy"
        >
          <option value="">Ohne Studie – alle Labels</option>
          <option
            v-if="selectedStudyId !== null && !studies.some((study) => study.id === selectedStudyId)"
            :value="selectedStudyId"
          >
            Ausgewählte Studie
          </option>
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
import { computed, onUnmounted, ref, watch } from 'vue'
import { fetchAnnotationLabelCatalog, type AnnotationLabelCatalog } from '@/api/annotationLabelsApi'
import { fetchStudyCohorts, type SavedStudyCohort } from '@/api/studyCohortApi'

const props = defineProps<{
  catalog: AnnotationLabelCatalog | null
  scope: string
  disabled?: boolean
  beforeChange?: () => boolean
  beforeScopeChange?: () => boolean
  rememberFor?: string
}>()
const emit = defineEmits<{
  catalog: [value: AnnotationLabelCatalog | null]
  'update:scope': [value: string]
  'context-blocked': [value: boolean]
}>()
const studies = ref<SavedStudyCohort[]>([])
const loading = ref(false)
const error = ref('')
type LabelPreference = { studyId: number; scope: string }
const preferredContext = ref<LabelPreference | null>(null)
const preferenceKey = computed(() =>
  props.rememberFor ? `videoAnnotationLabels.v1.${props.rememberFor}` : ''
)
const selectedStudyId = computed(
  () => preferredContext.value?.studyId ?? props.catalog?.studyCohortId ?? null
)
let generation = 0

function readPreference(key: string): LabelPreference | null {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null') as Partial<LabelPreference> | null
    if (value && typeof value.studyId === 'number' && Number.isSafeInteger(value.studyId) &&
        value.studyId > 0 && typeof value.scope === 'string') {
      return { studyId: value.studyId, scope: value.scope }
    }
  } catch {
    // Browser storage is optional.
  }
  return null
}

function savePreference(studyId: number | null, scope = ''): void {
  const key = preferenceKey.value
  if (!key) return
  try {
    if (studyId === null) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify({ studyId, scope }))
  } catch {
    // The current selection is still available in the view.
  }
}

function clearRestoration(): void {
  if (!preferredContext.value) return
  preferredContext.value = null
  emit('context-blocked', false)
}

function applyLoadedCatalog(catalog: AnnotationLabelCatalog): void {
  const studyId = catalog.studyCohortId
  emit('catalog', catalog)
  if (preferenceKey.value) {
    const pending = preferredContext.value
    const requestedScope = pending?.studyId === studyId
      ? pending.scope
      : props.catalog?.studyCohortId === studyId ? props.scope : ''
    const scope = catalog.scopes.some((item) => item.name === requestedScope) ? requestedScope : ''
    emit('update:scope', scope)
    savePreference(studyId, scope)
  }
  clearRestoration()
}

async function load(studyId: number | null, refreshStudies: boolean): Promise<void> {
  const request = ++generation
  loading.value = true
  error.value = ''
  const catalogRequest = fetchAnnotationLabelCatalog(studyId)
  const studiesRequest = refreshStudies ? fetchStudyCohorts() : Promise.resolve(null)
  const [catalogResult, studiesResult] = await Promise.allSettled([catalogRequest, studiesRequest])
  if (request !== generation) return
  if (catalogResult.status === 'fulfilled' && catalogResult.value.studyCohortId === studyId) {
    applyLoadedCatalog(catalogResult.value)
  } else {
    error.value = preferredContext.value
      ? 'Gespeicherte Studienlabels konnten nicht geladen werden. Bitte erneut laden oder die Studie wechseln bzw. abwählen.'
      : 'Labels konnten nicht geladen werden. Die bisherige Auswahl bleibt aktiv.'
  }
  if (studiesResult.status === 'fulfilled') {
    if (studiesResult.value) studies.value = studiesResult.value
  } else {
    error.value +=
      ' Die Studienauswahl konnte nicht geladen werden; Annotation ohne Studie bleibt möglich.'
  }
  loading.value = false
}
function changeStudy(event: Event): void {
  const select = event.target as HTMLSelectElement
  const id = select.value ? Number(select.value) : null
  select.value = selectedStudyId.value === null ? '' : String(selectedStudyId.value)
  if (props.beforeChange && !props.beforeChange()) return
  if (id === null) {
    generation += 1
    loading.value = false
    error.value = ''
    emit('catalog', null)
    emit('update:scope', '')
    savePreference(null)
    clearRestoration()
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
  savePreference(props.catalog?.studyCohortId ?? null, select.value)
}
function reload(): void {
  if (props.beforeChange && !props.beforeChange()) return
  void load(selectedStudyId.value, true)
}
async function loadStudies(): Promise<void> {
  const request = generation
  try {
    const available = await fetchStudyCohorts()
    if (request === generation) studies.value = available
  } catch {
    if (request === generation && !error.value) {
      error.value = 'Die Studienauswahl konnte nicht geladen werden; Annotation ohne Studie bleibt möglich.'
    }
  }
}
watch(preferenceKey, (key, previousKey) => {
  generation += 1
  loading.value = false
  error.value = ''
  studies.value = []
  if (previousKey) {
    emit('catalog', null)
    emit('update:scope', '')
  }
  clearRestoration()
  preferredContext.value = key ? readPreference(key) : null
  if (preferredContext.value) {
    emit('context-blocked', true)
    if (!props.beforeChange || props.beforeChange()) {
      void load(preferredContext.value.studyId, true)
      return
    }
    error.value = 'Die gespeicherten Studienlabels warten auf Bestätigung. Bitte erneut laden oder die Studie abwählen.'
  }
  void loadStudies()
}, { immediate: true })
onUnmounted(() => {
  generation += 1
})
</script>
