import { defineStore } from 'pinia'
import { reactive, ref, watch } from 'vue'
import { emptyStudyMetadata } from '@/api/studyCohortApi'
import type { StudySource } from '@/views/studies/studySetupGuide'
import { useAuthKcStore } from './auth_kc'

type TriStateFilter = '' | 'true' | 'false'

function emptyFilters() {
  return {
    dateFrom: '',
    dateTo: '',
    centerKey: '',
    examinationName: '',
    documentType: '',
    finding: '',
    annotationLabel: '',
    limit: 100
  }
}

/**
 * Unsaved study setup form, held only in this Pinia session (never browser
 * storage) so it survives navigating away, e.g. to adjust terminology, and back.
 * Saved cohorts on the server remain authoritative.
 */
export const useStudySetupDraftStore = defineStore('studySetupDraft', () => {
  const auth = useAuthKcStore()
  const selectedCohortId = ref('')
  const savedFormSignature = ref('')
  const studyName = ref('')
  const hypothesis = ref('')
  const studyMetadata = ref(emptyStudyMetadata())
  const selectedDatasetIds = ref<number[]>([])
  const hasReportFilter = ref<TriStateFilter>('')
  const hasVideoFilter = ref<TriStateFilter>('')
  const filters = reactive(emptyFilters())
  // UI-only source selection; saved filters, links and protocol stay authoritative.
  const selectedSources = ref<StudySource[]>([])

  function reset(): void {
    selectedCohortId.value = ''
    savedFormSignature.value = ''
    studyName.value = ''
    hypothesis.value = ''
    studyMetadata.value = emptyStudyMetadata()
    selectedDatasetIds.value = []
    hasReportFilter.value = ''
    hasVideoFilter.value = ''
    Object.assign(filters, emptyFilters())
    selectedSources.value = []
  }

  watch(() => auth.user?.sub ?? auth.user?.username, reset, { flush: 'sync' })

  return {
    selectedCohortId,
    savedFormSignature,
    studyName,
    hypothesis,
    studyMetadata,
    selectedDatasetIds,
    hasReportFilter,
    hasVideoFilter,
    filters,
    selectedSources,
    reset
  }
})
