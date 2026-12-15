import { computed, unref, type MaybeRef } from 'vue'
import { useReportingFlowStore } from '@/stores/reportingFlowStore'
import { useTerminologyStore } from '@/stores/terminologyStore'
import {
  readReportingKnowledgeBaseIdentity,
  resolveReportingKnowledgeBaseContext,
  type ReportingKnowledgeBaseIdentity
} from './reportingKnowledgeBaseContext'
import type { FindingsCatalogContext } from '@/api/findingsApi'

export function useReportingKnowledgeBase(detailRef?: MaybeRef<Record<string, unknown> | null>) {
  const flow = useReportingFlowStore()
  const terminology = useTerminologyStore()

  const pinnedIdentity = computed<ReportingKnowledgeBaseIdentity | null>(() => {
    const examinationBinding = readReportingKnowledgeBaseIdentity(unref(detailRef))
    if (examinationBinding) return examinationBinding

    // Nested editors may only have a validated runtime draft.
    const runtimeDraft = flow.currentRuntimeDraft
    const payload = runtimeDraft ? runtimeDraft.payload : null
    if (payload && payload.knowledgeBaseModule && payload.knowledgeBaseVersion) {
      return {
        moduleName: payload.knowledgeBaseModule,
        moduleVersion: payload.knowledgeBaseVersion
      }
    }

    const templateIdentity = runtimeDraft ? runtimeDraft.templateIdentity : null
    if (templateIdentity && templateIdentity.moduleName && templateIdentity.knowledgeBaseVersion) {
      return {
        moduleName: templateIdentity.moduleName,
        moduleVersion: templateIdentity.knowledgeBaseVersion
      }
    }

    return null
  })

  function getCatalogContext(): FindingsCatalogContext | undefined {
    const bundle = terminology.activeBundle
    const patientExaminationId = flow.patientExaminationId
    if (!bundle || !patientExaminationId) {
      return undefined
    }

    return resolveReportingKnowledgeBaseContext({
      patientExaminationId,
      pinnedIdentity: pinnedIdentity.value,
      activeBundle: bundle
    })
  }

  return {
    pinnedIdentity,
    getCatalogContext
  }
}
