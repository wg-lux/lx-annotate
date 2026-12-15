import { computed, onScopeDispose, ref, watch } from 'vue'
import { checkReportLlmStatus, generateLlmReport, type LlmSelection } from '@/api/reportLlmApi'
import { fetchExaminationReportingContext } from '@/api/knowledgeBaseGraphApi'
import type { ReportLanguageCode } from '@/api/reportingLanguagesApi'
import type {
  ReportTemplateIdentity,
  ReportVerbosity,
  ReportTemplateRuntimePatientFindingInput
} from '@/types/reportTemplate'
import { useLlmModelSelection } from '@/composables/reporting/useLlmModelSelection'
import { reportingApiErrorMessage } from '@/views/reporting/reportingError'

export type LlmReportContext = {
  patientExaminationId: number
  moduleName: string
  moduleVersion: string
  examinationName: string
  templateName: string
  templateIdentity: ReportTemplateIdentity
  language: ReportLanguageCode
  verbosity?: ReportVerbosity
  documentedFindings: ReportTemplateRuntimePatientFindingInput[]
  sectionNotes: { name: string; note: string }[]
  existingText: string
}

function selectionPayload(chosen: LlmSelection | null) {
  return chosen ? { llmServer: chosen.server, llmModel: chosen.model } : {}
}

export function useLlmReportGeneration(options: {
  getContext: () => LlmReportContext | null
  applyText: (text: string, patientExaminationId: number, model: string) => void
  confirmReplace: () => boolean
}) {
  const phase = ref<'idle' | 'checking' | 'graph' | 'generating'>('idle')
  const error = ref<string | null>(null)
  const notice = ref<string | null>(null)
  const busy = computed(() => phase.value !== 'idle')
  const disabledReason = computed(() => {
    if (busy.value) return 'Die KI-Erstellung läuft bereits.'
    if (!options.getContext()) {
      return 'Eine Untersuchung mit verifizierter, veröffentlichter Vorlage ist erforderlich. Bitte offene Speicherkonflikte beheben.'
    }
    return null
  })
  const available = computed(() => !disabledReason.value)
  const { servers, selection, modelsError, loadModels, select } = useLlmModelSelection(busy)
  let generation = 0
  let controller: AbortController | null = null

  function cancel() {
    generation += 1
    controller?.abort()
    controller = null
    phase.value = 'idle'
  }

  watch(
    () => JSON.stringify(options.getContext()),
    () => {
      if (busy.value) {
        cancel()
        notice.value =
          'Der Untersuchungskontext oder Berichtstext wurde geändert. Bitte die KI-Erstellung erneut starten.'
      } else {
        notice.value = null
      }
      error.value = null
    },
    { flush: 'sync' }
  )
  onScopeDispose(cancel)

  function captureGenerationContext(): LlmReportContext | null {
    if (busy.value) {
      return null
    }
    const context = options.getContext()
    if (!context) {
      return null
    }
    const replacementAccepted = !context.existingText.trim() || options.confirmReplace()
    return replacementAccepted ? context : null
  }

  function templateMatchesContext(
    template: Awaited<
      ReturnType<typeof fetchExaminationReportingContext>
    >['reportTemplates'][number],
    context: LlmReportContext
  ): boolean {
    const identity = template.identity
    const expected = context.templateIdentity
    const matchesKnowledgeBase =
      identity.moduleName === expected.moduleName &&
      identity.knowledgeBaseVersion === expected.knowledgeBaseVersion
    const matchesTemplateRevision =
      identity.templateVersion === expected.templateVersion &&
      identity.templateHash === expected.templateHash
    return (
      identity.lifecycleStatus === 'published' && matchesKnowledgeBase && matchesTemplateRevision
    )
  }

  function generationPayload(context: LlmReportContext) {
    return {
      patientExaminationId: context.patientExaminationId,
      templateName: context.templateName,
      language: context.language,
      verbosity: context.verbosity ?? 'standard',
      documentedFindings: context.documentedFindings,
      sectionNotes: context.sectionNotes
    }
  }

  async function generate() {
    const context = captureGenerationContext()
    if (!context) {
      return
    }
    const fingerprint = JSON.stringify(context)
    const requestGeneration = ++generation
    controller = new AbortController()
    const signal = controller.signal
    const isCurrent = () =>
      requestGeneration === generation && fingerprint === JSON.stringify(options.getContext())
    error.value = null
    notice.value = null
    phase.value = 'checking'
    try {
      const chosen = selection.value
      await checkReportLlmStatus(signal, chosen)
      if (!isCurrent()) {
        return
      }
      phase.value = 'graph'
      const graph = await fetchExaminationReportingContext(
        context.moduleName,
        context.moduleVersion,
        context.examinationName
      )
      if (!isCurrent()) {
        return
      }
      const template = graph.reportTemplates.find((item) => item.name === context.templateName)
      if (!template || !templateMatchesContext(template, context)) {
        throw new Error('Die gewählte Vorlage gehört nicht zum aktuellen Terminologiegraphen.')
      }
      phase.value = 'generating'
      const { text, model } = await generateLlmReport(
        {
          ...generationPayload(context),
          ...selectionPayload(chosen),
          graph
        },
        signal
      )
      if (!isCurrent()) {
        return
      }
      phase.value = 'idle'
      options.applyText(text, context.patientExaminationId, model)
      notice.value =
        'KI-Entwurf eingefügt. Bitte den Bericht fachlich prüfen und bei Bedarf bearbeiten.'
    } catch (cause: unknown) {
      if (!isCurrent()) {
        return
      }
      error.value = reportingApiErrorMessage(
        cause,
        'Der KI-Bericht konnte nicht erstellt werden. Der bisherige Text bleibt erhalten.'
      )
    } finally {
      if (requestGeneration === generation) {
        phase.value = 'idle'
        controller = null
      }
    }
  }

  return {
    phase,
    busy,
    available,
    disabledReason,
    error,
    notice,
    generate,
    servers,
    selection,
    modelsError,
    loadModels,
    select
  }
}
