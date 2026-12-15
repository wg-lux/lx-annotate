import { computed, ref, shallowRef, watch, type Ref } from 'vue'
import { fetchKnowledgeBaseGraphSnapshot } from '@/api/knowledgeBaseGraphApi'
import type { StudyConceptReference, StudyPredicate } from '@/api/studyCohortApi'
import {
  getCoreConceptLocalizedName,
  type CoreConceptBase,
  type CoreConceptCollection
} from '@/types/coreConcepts'

export interface StudyTerminologyConcept {
  name: string
  label: string
  description: string
}

type ConceptsByKind = Record<StudyConceptReference['kind'], StudyTerminologyConcept[]>

// Pinned module/version snapshots are immutable, so one request per identity is shared.
const snapshotRequests = new Map<string, Promise<CoreConceptCollection>>()

export function toStudyTerminologyConcept(concept: CoreConceptBase): StudyTerminologyConcept {
  return {
    name: concept.name,
    label: getCoreConceptLocalizedName(concept, 'de', concept.name),
    description: concept.description ?? ''
  }
}

function loadConcepts(module: string, version: string): Promise<CoreConceptCollection> {
  const key = `${module}@@${version}`
  let request = snapshotRequests.get(key)
  if (!request) {
    request = fetchKnowledgeBaseGraphSnapshot(module, version).then(({ concepts }) => concepts)
    // Failed loads must stay retryable instead of caching the rejection.
    request.catch(() => snapshotRequests.delete(key))
    snapshotRequests.set(key, request)
  }
  return request
}

export function clearStudyTerminologyConceptCache(): void {
  snapshotRequests.clear()
}

export function useStudyTerminologyConcepts(identity: Ref<{ module: string; version: string }>) {
  const vocabulary = shallowRef<CoreConceptCollection | null>(null)
  const concepts = computed<ConceptsByKind | null>(() =>
    vocabulary.value
      ? {
          finding: vocabulary.value.finding.map(toStudyTerminologyConcept),
          examination: vocabulary.value.examination.map(toStudyTerminologyConcept)
        }
      : null
  )
  const loading = ref(false)
  const error = ref<string | null>(null)
  let serial = 0

  async function load(): Promise<void> {
    const { module, version } = identity.value
    const current = ++serial
    vocabulary.value = null
    error.value = null
    if (!module || !version) {
      loading.value = false
      return
    }
    loading.value = true
    try {
      const loaded = await loadConcepts(module, version)
      if (current === serial) vocabulary.value = loaded
    } catch (cause) {
      if (current === serial) {
        error.value = `Terminologie ${module} · ${version} konnte nicht geladen werden: ${
          cause instanceof Error ? cause.message : String(cause)
        }`
      }
    } finally {
      if (current === serial) loading.value = false
    }
  }

  watch(
    () => `${identity.value.module}@@${identity.value.version}`,
    () => void load(),
    { immediate: true }
  )

  return { concepts, vocabulary, loading, error, reload: load }
}

export function studyClassifications(
  vocabulary: CoreConceptCollection | null | undefined,
  unitFinding: string,
  role: StudyPredicate['role']
) {
  if (!vocabulary) return undefined
  const finding = vocabulary.finding.find(({ name }) => name === unitFinding)
  return vocabulary.classification
    .filter(({ name }) => role !== 'index' || finding?.classifications.includes(name))
    .map(toStudyTerminologyConcept)
}

export function studyClassificationDescriptors(
  vocabulary: CoreConceptCollection | null | undefined,
  classification: string,
  numericOnly = false
) {
  if (!vocabulary) return undefined
  const choices = vocabulary.classification.find(
    ({ name }) => name === classification
  )?.classificationChoices
  const descriptorNames = new Set(
    vocabulary.classificationChoice
      .filter(({ name }) => choices?.includes(name))
      .flatMap(({ classificationChoiceDescriptors }) => classificationChoiceDescriptors)
  )
  return vocabulary.classificationChoiceDescriptor.filter(
    ({ name, classificationChoiceDescriptorType }) =>
      descriptorNames.has(name) &&
      (!numericOnly || classificationChoiceDescriptorType === 'numeric')
  )
}

export function searchStudyTerminologyConcepts(
  concepts: readonly StudyTerminologyConcept[],
  query: string,
  limit = 20
): StudyTerminologyConcept[] {
  const needle = query.trim().toLocaleLowerCase('de')
  if (!needle) return concepts.slice(0, limit)
  const rank = (concept: StudyTerminologyConcept): number => {
    const name = concept.name.toLocaleLowerCase('de')
    const label = concept.label.toLocaleLowerCase('de')
    if (name === needle || label === needle) return 0
    if (name.startsWith(needle) || label.startsWith(needle)) return 1
    if (name.includes(needle) || label.includes(needle)) return 2
    if (concept.description.toLocaleLowerCase('de').includes(needle)) return 3
    return -1
  }
  return concepts
    .map((concept) => ({ concept, score: rank(concept) }))
    .filter(({ score }) => score >= 0)
    .sort((a, b) => a.score - b.score || a.concept.label.localeCompare(b.concept.label, 'de'))
    .slice(0, limit)
    .map(({ concept }) => concept)
}
