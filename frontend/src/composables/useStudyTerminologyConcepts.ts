import { ref, watch, type Ref } from 'vue'
import { fetchKnowledgeBaseGraphSnapshot } from '@/api/knowledgeBaseGraphApi'
import type { StudyConceptReference } from '@/api/studyCohortApi'
import { getCoreConceptLocalizedName, type CoreConceptBase } from '@/types/coreConcepts'

export interface StudyTerminologyConcept {
  name: string
  label: string
  description: string
}

type ConceptsByKind = Record<StudyConceptReference['kind'], StudyTerminologyConcept[]>

// Pinned module/version snapshots are immutable, so one request per identity is shared.
const snapshotRequests = new Map<string, Promise<ConceptsByKind>>()

function toConcept(concept: CoreConceptBase): StudyTerminologyConcept {
  return {
    name: concept.name,
    label: getCoreConceptLocalizedName(concept, 'de', concept.name),
    description: concept.description ?? ''
  }
}

function loadConcepts(module: string, version: string): Promise<ConceptsByKind> {
  const key = `${module}@@${version}`
  let request = snapshotRequests.get(key)
  if (!request) {
    request = fetchKnowledgeBaseGraphSnapshot(module, version).then(({ concepts }) => ({
      finding: concepts.finding.map(toConcept),
      examination: concepts.examination.map(toConcept)
    }))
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
  const concepts = ref<ConceptsByKind | null>(null)
  const loading = ref(false)
  const error = ref<string | null>(null)
  let serial = 0

  async function load(): Promise<void> {
    const { module, version } = identity.value
    const current = ++serial
    concepts.value = null
    error.value = null
    if (!module || !version) {
      loading.value = false
      return
    }
    loading.value = true
    try {
      const loaded = await loadConcepts(module, version)
      if (current === serial) concepts.value = loaded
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

  return { concepts, loading, error, reload: load }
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
