import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import StudyTextExtraction from '../StudyTextExtraction.vue'
import type { StudyFindingSuggestion } from '@/api/studyTextExtractionApi'
import { emptyStudyMetadata, type StudyMetadata } from '@/api/studyCohortApi'

const api = vi.hoisted(() => ({ run: vi.fn(), load: vi.fn(), approve: vi.fn() }))
vi.mock('@/api/studyTextExtractionApi', () => ({
  run_study_text_extraction: api.run,
  load_study_text_suggestions: api.load,
  approve_study_text_suggestion: api.approve,
  study_text_error_message: () => 'Speichern Sie die Studie.'
}))

const rule = { module: 'research', version: '1.0.0', finding: 'polyp', pattern: [{ lower: 'polyp' }] }
function metadata(): StudyMetadata {
  return {
    ...emptyStudyMetadata(),
    textExtraction: [{ ...rule, presence: 'present' }],
    classificationTextExtraction: [{ ...rule, classification: 'paris', choice: 'ip' }]
  }
}
function suggestion(presence: StudyFindingSuggestion['presence'] = 'present'): StudyFindingSuggestion {
  return {
    report: 4, examination: 9, finding: 'polyp', title: 'Kolonpolyp', presence,
    evidence: ['Polyp'],
    classifications: [
      { classification: 'paris', choice: 'ip', title: 'gestielt', evidence: ['gestielt'] },
      { classification: 'paris', choice: 'is', title: 'sessil', evidence: ['sessil'] }
    ],
    instance: 'fe9b02e0-421a-547b-9363-c3304b2c87e1', approved: false
  }
}

describe('study text extraction', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    api.run.mockResolvedValue({
      definitionSha256: 'a'.repeat(64), candidateReportCount: 3, extractedReportCount: 2,
      unchangedReportCount: 1, overLimitReportCount: 0
    })
    api.load.mockResolvedValue([suggestion()])
    api.approve.mockResolvedValue(undefined)
  })

  it('does nothing until the saved study is explicitly evaluated', async () => {
    const wrapper = mount(StudyTextExtraction, { props: { cohortId: 5, saved: false, metadata: metadata() } })
    await flushPromises()
    expect(api.run).not.toHaveBeenCalled()
    expect(api.load).not.toHaveBeenCalled()
    expect(wrapper.get('[data-test="run-study-text-extraction"]').attributes('disabled')).toBeDefined()
    expect(wrapper.text()).toContain('Speichern Sie die Studie')
  })

  it('is disabled when the study defines no finding rules', () => {
    const wrapper = mount(StudyTextExtraction, {
      props: { cohortId: 5, saved: true, metadata: emptyStudyMetadata() }
    })
    expect(wrapper.get('[data-test="run-study-text-extraction"]').attributes('disabled')).toBeDefined()
  })

  it('runs, lists suggestions and approves only the classifications left checked', async () => {
    const wrapper = mount(StudyTextExtraction, { props: { cohortId: 5, saved: true, metadata: metadata() } })
    await wrapper.get('[data-test="run-study-text-extraction"]').trigger('click')
    await flushPromises()
    expect(api.run).toHaveBeenCalledWith(5)
    expect(wrapper.get('[data-test="study-text-summary"]').text()).toContain('2 Berichte neu ausgewertet')
    const boxes = wrapper.findAll('input[type="checkbox"]')
    expect(boxes).toHaveLength(2)
    await boxes[1].setValue(false)
    api.load.mockResolvedValue([{ ...suggestion(), approved: true }])
    await wrapper.get('[data-test="approve-study-text-suggestion"]').trigger('click')
    await flushPromises()
    expect(api.approve).toHaveBeenCalledWith(5, suggestion(), [suggestion().classifications[0]])
    expect(wrapper.emitted('approved')).toHaveLength(1)
    expect(api.load).toHaveBeenCalledTimes(2)
    await wrapper.get('[data-test="load-study-text-suggestions"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('input[type="checkbox"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('Als Befund übernommen')
    expect(wrapper.text()).toContain('Gespeicherte Auswahl hier nicht verfügbar')
    expect(wrapper.text()).toContain('sessil (sessil)')
  })

  it('advances only after approval and preserves the next reviewer selection', async () => {
    const next = { ...suggestion(), instance: 'fe9b02e0-421a-547b-9363-c3304b2c87e2' }
    const gap = { ...suggestion('uncertain'), instance: 'fe9b02e0-421a-547b-9363-c3304b2c87e3' }
    api.load.mockResolvedValueOnce([suggestion(), gap, next])
      .mockResolvedValueOnce([{ ...suggestion(), approved: true }, gap, next])
    const wrapper = mount(StudyTextExtraction, {
      attachTo: document.body, props: { cohortId: 5, saved: true, metadata: metadata() }
    })
    try {
      await wrapper.get('[data-test="load-study-text-suggestions"]').trigger('click')
      await flushPromises()
      const target = wrapper.get('#suggestion-' + next.instance)
      await target.get('input').setValue(false)
      const approve = wrapper.get('[data-test="approve-study-text-suggestion"]')
      api.approve.mockRejectedValueOnce(new Error('failed'))
      await approve.trigger('click')
      await flushPromises()
      expect(document.activeElement).not.toBe(target.element)
      expect(wrapper.emitted('approved')).toBeUndefined()
      await approve.trigger('click')
      await flushPromises()
      expect(document.activeElement).toBe(target.element)
      expect(target.get<HTMLInputElement>('input').element.checked).toBe(false)
      expect(wrapper.emitted('approved')).toHaveLength(1)
      expect(api.approve).toHaveBeenCalledTimes(2)
      api.load.mockResolvedValue([{ ...suggestion(), approved: true }, gap, next])
      await wrapper.get('[data-test="load-study-text-suggestions"]').trigger('click')
      await flushPromises()
      expect(target.get<HTMLInputElement>('input').element.checked).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it.each(['absent', 'uncertain'] as const)('never approves %s mentions', async (presence) => {
    api.load.mockResolvedValue([suggestion(presence)])
    const wrapper = mount(StudyTextExtraction, { props: { cohortId: 5, saved: true, metadata: metadata() } })
    await wrapper.get('[data-test="load-study-text-suggestions"]').trigger('click')
    await flushPromises()
    expect(
      wrapper.get('[data-test="approve-study-text-suggestion"]').attributes('disabled')
    ).toBeDefined()
  })

  it('discards results when the definition becomes unsaved and shows server errors', async () => {
    const wrapper = mount(StudyTextExtraction, { props: { cohortId: 5, saved: true, metadata: metadata() } })
    await wrapper.get('[data-test="load-study-text-suggestions"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="study-text-suggestions"]').exists()).toBe(true)
    await wrapper.setProps({ saved: false })
    expect(wrapper.find('[data-test="study-text-suggestions"]').exists()).toBe(false)
    await wrapper.setProps({ saved: true })
    api.run.mockRejectedValue(new Error('boom'))
    await wrapper.get('[data-test="run-study-text-extraction"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toBe('Speichern Sie die Studie.')
  })
})
