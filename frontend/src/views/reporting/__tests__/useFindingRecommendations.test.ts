import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, reactive } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { provideFindingRecommendations } from '../useFindingRecommendations'

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))
vi.mock('@/api/axiosInstance', () => ({
  silentRequestConfig: () => ({ suppressErrorToast: true }),
  default: api,
  r: (path: string) => path
}))
vi.mock('@/stores/reportingFlowStore', () => ({ useReportingFlowStore: () => flow }))

const candidate = {
  id: 'a'.repeat(64),
  finding: 'polyp',
  source: 'section_note',
  sourceDocument: 'findings',
  start: 5,
  end: 10,
  evidence: 'Polyp',
  modelId: 'matcher',
  modelVersion: '1',
  confidence: null,
  classifications: [{ classification: 'form', choice: 'flat', start: 0, end: 4, evidence: 'flat' }]
}
const payload = {
  patientExaminationId: 7,
  revision: 3,
  knowledgeBaseModule: 'star',
  knowledgeBaseVersion: '1',
  templateName: 'colon',
  candidates: [candidate],
  accepted: []
}
function createFlow() {
  return reactive({
    authSubject: 'doctor',
    patientExaminationId: 7,
    hasUnpersistedDraftChanges: false,
    currentRuntimeDraft: {
      draftId: 'one',
      patientExaminationId: 7,
      revision: 3,
      moduleName: 'star',
      templateName: 'colon',
      verificationStatus: 'verified',
      payload: { knowledgeBaseVersion: '1' }
    }
  })
}
let flow = createFlow()

function mountReview(data: unknown = payload) {
  flow = createFlow()
  api.get.mockResolvedValue({ data })
  api.post.mockResolvedValue({ data: { recorded: true } })
  const wrapper = mount(
    defineComponent({
      setup: () => provideFindingRecommendations(() => true),
      render: () => null
    })
  )
  return { wrapper, review: wrapper.vm.classificationReview }
}

describe('finding recommendations', () => {
  it.each([
    { revision: 2 },
    { patientExaminationId: 8 },
    { knowledgeBaseVersion: '2' },
    { candidates: [{ ...candidate, confidence: 1.2 }] },
    { candidates: [{ ...candidate, start: 6 }] },
    { candidates: [candidate, candidate] }
  ])('rejects mismatched context or bad evidence %#', async (change) => {
    const { wrapper } = mountReview({ ...payload, ...change })
    await flushPromises()
    expect(wrapper.vm.error).toBeTruthy()
    expect(wrapper.vm.candidates).toHaveLength(0)
    wrapper.unmount()
  })

  it('requires confirmed feedback and binds the rail add to the recorded occurrence', async () => {
    const { wrapper } = mountReview()
    await flushPromises()
    const row = wrapper.vm.candidates[0]
    const add = vi.fn((id: string) => Promise.resolve(id))
    api.post.mockResolvedValueOnce({ data: { recorded: false } })
    expect(await wrapper.vm.accept(row, add)).toBe(false)
    expect(add).not.toHaveBeenCalled()
    expect(wrapper.vm.error).toBeTruthy()
    expect(await wrapper.vm.accept(row, add)).toBe(true)
    expect(api.post).toHaveBeenLastCalledWith('patient-examinations/7/finding-recommendations/', {
      action: 'accept',
      revision: 3,
      suggestionId: candidate.id,
      localId: add.mock.calls[0][0]
    })
    expect(wrapper.vm.candidates).toHaveLength(0)
    wrapper.unmount()
  })

  it('records a rejection without transmitting text or modifying the draft', async () => {
    const { wrapper } = mountReview()
    await flushPromises()
    await wrapper.vm.reject(wrapper.vm.candidates[0])
    expect(api.post).toHaveBeenCalledWith(expect.any(String), {
      action: 'reject',
      revision: 3,
      suggestionId: candidate.id
    })
    expect(flow).toEqual(createFlow())
    wrapper.unmount()
  })

  it.each(['subject', 'revision', 'dirty', 'unmount'])(
    'drops late acceptance on %s changes',
    async (change) => {
      const { wrapper } = mountReview()
      await flushPromises()
      const add = vi.fn()
      const pending = wrapper.vm.accept(wrapper.vm.candidates[0], add)
      if (change === 'subject') flow.authSubject = 'another'
      if (change === 'revision') flow.currentRuntimeDraft.revision++
      if (change === 'dirty') flow.hasUnpersistedDraftChanges = true
      if (change === 'unmount') wrapper.unmount()
      await pending
      expect(add).not.toHaveBeenCalled()
      if (change !== 'unmount') wrapper.unmount()
    }
  )

  it('binds choices to one accepted occurrence and distinguishes edits from explicit uptake', async () => {
    const { wrapper, review } = mountReview({
      ...payload,
      candidates: [],
      accepted: [{ localId: 'one', candidate }]
    })
    await flushPromises()
    expect(review.sourceLabel('one')).toBe('Abschnittsnotiz')
    expect(review.suggestions('two', 'polyp', 'form')).toEqual([])
    expect(review.suggestions('one', 'polyp', 'form')).toEqual(['flat'])
    const apply = vi.fn()
    await review.review('one', 'polyp', 'form', 'flat', apply)
    expect(apply).toHaveBeenCalledOnce()
    expect(api.post).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        action: 'accept',
        localId: 'one',
        classification: 'form',
        choice: 'flat'
      })
    )
    await review.review('one', 'polyp', 'form', '')
    expect(api.post).toHaveBeenLastCalledWith(
      expect.any(String),
      expect.objectContaining({ action: 'edit', choice: '' })
    )
    wrapper.unmount()
  })
})
