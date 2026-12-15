import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, reactive } from 'vue'
import StudyConceptSearch from './StudyConceptSearch.vue'
import { fetchKnowledgeBaseGraphSnapshot } from '@/api/knowledgeBaseGraphApi'
import type { StudyConceptReference } from '@/api/studyCohortApi'
import {
  clearStudyTerminologyConceptCache,
  searchStudyTerminologyConcepts
} from '@/composables/useStudyTerminologyConcepts'
import type { KnowledgeBaseGraphSnapshot } from '@/types/knowledgeBaseGraph'

vi.mock('@/api/knowledgeBaseGraphApi', () => ({
  fetchKnowledgeBaseGraphSnapshot: vi.fn()
}))

function snapshot(): KnowledgeBaseGraphSnapshot {
  return {
    concepts: {
      finding: [
        { name: 'colon_polyp', nameDe: 'Kolonpolyp', tags: [] },
        { name: 'colon_lesion_ulcer', nameDe: 'Ulkus', tags: [], description: 'Schleimhautdefekt' }
      ],
      examination: [{ name: 'colonoscopy', nameDe: 'Koloskopie', tags: [] }]
    }
  } as unknown as KnowledgeBaseGraphSnapshot
}

function mountSearch(initial: Partial<StudyConceptReference> = {}) {
  const reference = reactive<StudyConceptReference>({
    module: 'editor_package',
    version: '1.2.3',
    kind: 'finding',
    name: '',
    ...initial
  })
  const Host = defineComponent(() => () =>
    h(StudyConceptSearch, {
      modelValue: reference,
      'onUpdate:modelValue': (value: StudyConceptReference) => Object.assign(reference, value)
    })
  )
  return { reference, wrapper: mount(Host) }
}

describe('StudyConceptSearch', () => {
  beforeEach(() => {
    clearStudyTerminologyConceptCache()
    vi.mocked(fetchKnowledgeBaseGraphSnapshot).mockReset()
  })

  it('searches the pinned package version by localized name and fills the reference', async () => {
    vi.mocked(fetchKnowledgeBaseGraphSnapshot).mockResolvedValue(snapshot())
    const { reference, wrapper } = mountSearch()
    await flushPromises()
    expect(fetchKnowledgeBaseGraphSnapshot).toHaveBeenCalledWith('editor_package', '1.2.3')

    const input = wrapper.get('[data-test="concept-search-input"]')
    await input.trigger('focus')
    await input.setValue('kolon')
    const results = wrapper.findAll('[data-test="concept-search-result"]')
    expect(results.map((result) => result.text())).toEqual(['Kolonpolypcolon_polyp'])

    await results[0].trigger('mousedown')
    expect(reference.name).toBe('colon_polyp')
    expect(wrapper.find('[data-test="concept-search-result"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="concept-search-unknown"]').exists()).toBe(false)
  })

  it('limits results to the selected kind and warns about names missing from the package', async () => {
    vi.mocked(fetchKnowledgeBaseGraphSnapshot).mockResolvedValue(snapshot())
    const { wrapper } = mountSearch({ kind: 'examination', name: 'colon_polyp' })
    await flushPromises()
    await wrapper.get('[data-test="concept-search-input"]').trigger('focus')
    expect(wrapper.findAll('[data-test="concept-search-result"]')).toHaveLength(0)
    expect(wrapper.get('[data-test="concept-search-unknown"]').text()).toContain(
      'editor_package · 1.2.3 nicht als Untersuchung definiert'
    )
  })

  it('lets keyboard users open the available terms and select one', async () => {
    vi.mocked(fetchKnowledgeBaseGraphSnapshot).mockResolvedValue(snapshot())
    const { reference, wrapper } = mountSearch()
    await flushPromises()
    await wrapper.get('[data-test="concept-search-input"]').trigger('keydown.down')
    await wrapper.get('[data-test="concept-search-result"]').trigger('keydown.enter')
    expect(reference.name).toBe('colon_polyp')
    expect(wrapper.find('[data-test="concept-search-result"]').exists()).toBe(false)
  })

  it('does not request a snapshot without a pinned identity', async () => {
    const { wrapper } = mountSearch({ module: '', version: '' })
    await flushPromises()
    expect(fetchKnowledgeBaseGraphSnapshot).not.toHaveBeenCalled()
    expect(wrapper.get('input').attributes('placeholder')).toBe('Zuerst Terminologiepaket wählen')
  })

  it('shares one request per pinned identity across references', async () => {
    vi.mocked(fetchKnowledgeBaseGraphSnapshot).mockResolvedValue(snapshot())
    mountSearch()
    mountSearch({ kind: 'examination' })
    await flushPromises()
    expect(fetchKnowledgeBaseGraphSnapshot).toHaveBeenCalledTimes(1)
  })

  it('shows load failures, keeps the typed name and retries', async () => {
    vi.mocked(fetchKnowledgeBaseGraphSnapshot).mockRejectedValueOnce(new Error('not found'))
    const { reference, wrapper } = mountSearch({ name: 'historical_finding' })
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('not found')
    expect(reference.name).toBe('historical_finding')

    vi.mocked(fetchKnowledgeBaseGraphSnapshot).mockResolvedValue(snapshot())
    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(fetchKnowledgeBaseGraphSnapshot).toHaveBeenCalledTimes(2)
  })
})

describe('searchStudyTerminologyConcepts', () => {
  it('ranks exact and prefix matches before substring and description matches', () => {
    const concepts = [
      { name: 'b_polyp', label: 'Sessiler Polyp', description: '' },
      { name: 'polyp', label: 'Polyp', description: '' },
      { name: 'ulcer', label: 'Ulkus', description: 'nach Polyp-Abtragung' }
    ]
    expect(searchStudyTerminologyConcepts(concepts, 'polyp').map((c) => c.name)).toEqual([
      'polyp',
      'b_polyp',
      'ulcer'
    ])
  })
})
