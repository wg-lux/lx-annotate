import { computed, ref } from 'vue'
import type { AnnotationLabel, AnnotationLabelCatalog } from '@/api/annotationLabelsApi'
import { getTranslationForLabel } from '@/utils/videoUtils'

/** Presentation changes never change the canonical label identity used by writes. */
export function useAnnotationLabels() {
  const catalog = ref<AnnotationLabelCatalog | null>(null)
  const scope = ref('')
  const studyCohortId = computed(() => catalog.value?.studyCohortId ?? null)
  const labelsByName = computed(
    () => new Map(catalog.value?.labels.map((label) => [label.name, label]))
  )
  const scopeNames = computed(() => {
    const selected = catalog.value?.scopes.find((item) => item.name === scope.value)
    return selected ? new Set(selected.labels) : null
  })
  function displayName(name: string, preferredName?: string | null): string {
    return getTranslationForLabel(name, labelsByName.value.get(name)?.displayName || preferredName)
  }
  function presentLabels<T extends AnnotationLabel>(
    labels: readonly T[],
    filterScope = true
  ): Array<T & AnnotationLabel> {
    const byName = new Map<string, T[]>()
    for (const label of labels) {
      const group = byName.get(label.name) ?? []
      group.push(label)
      byName.set(label.name, group)
    }
    const ordered = catalog.value
      ? catalog.value.labels.flatMap((presentation) =>
          (byName.get(presentation.name) ?? []).map((label) => ({
            ...label,
            displayName: presentation.displayName,
            color: presentation.color
          }))
        )
      : [...labels]
    const seen = new Set<number>()
    return ordered.filter((label) => {
      if (seen.has(label.id) || (filterScope && scopeNames.value && !scopeNames.value.has(label.name)))
        return false
      seen.add(label.id)
      return true
    })
  }
  function applyCatalog(value: AnnotationLabelCatalog | null): void {
    catalog.value = value
    if (!value?.scopes.some((item) => item.name === scope.value)) scope.value = ''
  }
  return { catalog, scope, studyCohortId, labelsByName, displayName, presentLabels, applyCatalog }
}
