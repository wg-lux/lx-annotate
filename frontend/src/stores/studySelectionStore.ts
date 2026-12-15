import { defineStore } from 'pinia'
import { shallowRef, watch } from 'vue'
import type { SavedStudyCohort, StudyStatisticsResponse } from '@/api/studyCohortApi'
import { useAuthKcStore } from './auth_kc'

function summarize(result: StudyStatisticsResponse) {
  type Endpoint = Pick<
    StudyStatisticsResponse['analyses'][number]['endpoints'][number],
    'group' | 'endpoint' | 'numerator' | 'denominator' | 'rate'
  >
  const endpoints: (Endpoint & { analysis: string })[] = []
  let endpointCount = 0
  for (const analysis of result.analyses) {
    endpointCount += analysis.endpoints.length
    for (const { group, endpoint, numerator, denominator, rate } of analysis.endpoints.slice(
      0,
      5 - endpoints.length
    )) {
      endpoints.push({
        analysis: analysis.analysisName,
        group,
        endpoint,
        numerator,
        denominator,
        rate
      })
    }
  }
  return {
    datasetExaminationCount: result.datasetExaminationCount,
    evaluatedExaminationCount: result.evaluatedExaminationCount,
    missingRecordCount: result.missingRecordCount,
    endpointCount,
    endpoints
  }
}

export const useStudySelectionStore = defineStore('studySelection', () => {
  const auth = useAuthKcStore()
  const study = shallowRef<Pick<SavedStudyCohort, 'id' | 'name'> | null>(null)
  // Reuse a recent evaluation during navigation, without retaining its full report.
  let recent: { at: number; summary: ReturnType<typeof summarize> } | undefined
  function recentSummary() {
    return recent && Date.now() - recent.at < 60_000 ? recent.summary : undefined
  }
  function recordResult(result: StudyStatisticsResponse) {
    const summary = summarize(result)
    recent = { at: Date.now(), summary }
    return summary
  }
  function clearResult() {
    recent = undefined
  }
  watch(
    () => auth.user?.sub ?? auth.user?.username,
    () => {
      select()
    },
    { flush: 'sync' }
  )

  function select(cohort?: Pick<SavedStudyCohort, 'id' | 'name'>) {
    clearResult()
    study.value = cohort ? { id: cohort.id, name: cohort.name } : null
  }
  return { study, select, recentSummary, recordResult, clearResult }
})
