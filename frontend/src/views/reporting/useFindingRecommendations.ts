import {
  computed,
  onScopeDispose,
  provide,
  ref,
  shallowRef,
  watch,
  toRaw,
  type InjectionKey
} from 'vue'
import { v4 as uuidv4 } from 'uuid'
import {
  fetchRecommendations,
  recordFeedback,
  type Feedback,
  type FindingRecommendation,
  type RecommendationContext
} from '@/api/findingRecommendations'
import { useReportingFlowStore } from '@/stores/reportingFlowStore'

export function suggestionSource(source: FindingRecommendation['source']): string {
  switch (source) {
    case 'llm': return 'KI-Entwurf'
    case 'section_note': return 'Abschnittsnotiz'
    case 'imported_report': return 'Importierter Bericht'
  }
}

type ClassificationReview = {
  sourceLabel(localId: string): string
  suggestions(localId: string, finding: string, classification: string): string[]
  review(
    localId: string,
    finding: string,
    classification: string,
    choice: string,
    apply?: () => void
  ): Promise<void>
  busy: Readonly<{ value: boolean }>
}

export const classificationReviewKey: InjectionKey<ClassificationReview> =
  Symbol('classification-review')

export function provideFindingRecommendations(enabled: () => boolean) {
  const flow = useReportingFlowStore()
  const candidates = shallowRef<FindingRecommendation[]>([])
  const accepted = shallowRef(new Map<string, FindingRecommendation>())
  const loading = ref(false)
  const busy = ref(false)
  const error = ref('')
  let generation = 0
  let scopeGeneration = 0

  const available = computed(
    () => enabled() && flow.authSubject && !flow.draftConflict && !flow.savingFinalReport
  )
  const unavailable = computed(() => busy.value || loading.value || flow.hasUnpersistedDraftChanges)
  const context = computed<RecommendationContext | null>(() => {
    const draft = flow.currentRuntimeDraft
    if (
      !available.value ||
      !draft?.templateName ||
      !draft.revision ||
      draft.verificationStatus !== 'verified' ||
      draft.patientExaminationId !== flow.patientExaminationId
    )
      return null
    const version =
      draft.templateIdentity?.knowledgeBaseVersion || draft.payload.knowledgeBaseVersion
    if (!version) return null
    return {
      patientExaminationId: draft.patientExaminationId,
      revision: draft.revision,
      knowledgeBaseModule: draft.moduleName,
      knowledgeBaseVersion: version,
      templateName: draft.templateName
    }
  })

  async function reload() {
    const request = ++generation
    candidates.value = []
    error.value = ''
    busy.value = loading.value = false
    const current = context.value
    if (!current || flow.hasUnpersistedDraftChanges) return
    loading.value = true
    try {
      const result = await fetchRecommendations(current)
      if (request !== generation) return
      candidates.value = result.candidates
      accepted.value = new Map(
        result.accepted.map(({ localId, candidate }) => [localId, candidate])
      )
    } catch {
      if (request === generation)
        error.value =
          'Vorschläge konnten nicht geladen werden. Die manuelle Erfassung bleibt verfügbar.'
    } finally {
      if (request === generation) loading.value = false
    }
  }

  // An edit immediately invalidates pending decisions. Keep occurrence links for manual
  // corrections during autosave, but never carry them into a different draft.
  const scopeKey = computed(() =>
    JSON.stringify([
      flow.authSubject,
      flow.currentRuntimeDraft?.draftId,
      flow.currentRuntimeDraft?.templateIdentity?.templateHash,
      context.value && { ...context.value, revision: undefined }
    ])
  )
  watch(
    [scopeKey, () => context.value?.revision, () => flow.hasUnpersistedDraftChanges],
    ([scope], [previous]) => {
      if (scope !== previous) {
        ++scopeGeneration
        accepted.value = new Map()
      }
      void reload()
    },
    { immediate: true, flush: 'sync' }
  )
  onScopeDispose(() => {
    ++generation
    ++scopeGeneration
  })

  type AddFinding = (localId: string) => Promise<string | null | undefined>
  async function submit(
    candidate: FindingRecommendation,
    feedback: Feedback,
    apply?: () => void | Promise<void>
  ) {
    const current = context.value
    if (!current) return
    const manual = feedback.action === 'edit'
    if (!manual) {
      if (unavailable.value) return
      busy.value = true
    }
    const request = generation
    const scope = scopeGeneration
    try {
      await recordFeedback(current, candidate.id, feedback)
      if (request === generation && apply) await apply()
    } catch {
      if (scope === scopeGeneration)
        error.value = 'Rückmeldung fehlgeschlagen. Bitte Vorschläge erneut laden.'
    } finally {
      if (!manual && request === generation) busy.value = false
    }
  }

  async function decide(candidate: FindingRecommendation, add?: AddFinding): Promise<boolean> {
    if (!candidates.value.includes(toRaw(candidate))) return false
    const localId = uuidv4()
    const request = generation
    error.value = ''
    const scope = scopeGeneration
    // Assigned inside the commit callback, so keep the declared type wide.
    let completed = false as boolean
    await submit(
      candidate,
      add ? { action: 'accept', localId } : { action: 'reject' },
      async () => {
        candidates.value = candidates.value.filter((item) => item.id !== candidate.id)
        completed = !add || (await add(localId)) === localId
        if (!completed && request === generation) {
          error.value = 'Befund konnte nicht übernommen werden. Bitte Vorschläge erneut laden.'
        }
      }
    )
    return completed && scope === scopeGeneration
  }

  function linkedChoices(localId: string, finding: string, classification: string) {
    const candidate = accepted.value.get(localId)
    if (!candidate || candidate.finding !== finding) return []
    return candidate.classifications
      .filter((item) => item.classification === classification)
      .map((item) => item.choice)
  }

  async function review(
    localId: string,
    finding: string,
    classification: string,
    choice: string,
    apply?: () => void
  ) {
    const candidate = accepted.value.get(localId)
    const choices = linkedChoices(localId, finding, classification)
    if (!candidate || !choices.length || (apply && !choices.includes(choice))) return
    await submit(
      candidate,
      { action: apply ? 'accept' : 'edit', localId, classification, choice },
      apply
    )
  }

  const classificationReview: ClassificationReview = {
    sourceLabel(id) {
      const candidate = accepted.value.get(id)
      return candidate ? suggestionSource(candidate.source) : ''
    },
    suggestions: (id, finding, classification) =>
      unavailable.value || error.value ? [] : linkedChoices(id, finding, classification),
    review,
    busy
  }
  provide(classificationReviewKey, classificationReview)
  return {
    classificationReview,
    candidates,
    loading,
    error,
    busy,
    reload,
    accept: (candidate: FindingRecommendation, add: AddFinding) => decide(candidate, add),
    reject: (candidate: FindingRecommendation) => decide(candidate)
  }
}
