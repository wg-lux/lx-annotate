import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { reactive } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useStudyVocabularyStore } from '@/stores/studyVocabularyStore'

import { endpoints } from '@/types/api/endpoints'
import FinalizedResultPage from '../FinalizedResultPage.vue'

const setActiveReportId = vi.fn()
const axiosGet = vi.hoisted(() => vi.fn())

vi.mock('@/api/axiosInstance', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/axiosInstance')>()),
  default: {
    get: axiosGet
  }
}))

const route = reactive({ params: { patient_examination_id: '17' } })
vi.mock('vue-router', () => ({ useRoute: () => route }))

vi.mock('@/stores/reportingFlowStore', () => ({
  useReportingFlowStore: () => ({
    patientExaminationId: null,
    selectedPatientId: 9,
    setActiveReportId
  })
}))

enableAutoUnmount(afterEach)

describe('FinalizedResultPage', () => {
  const pdfViewUrl = `/endoreg-api/${endpoints.media.pdfStream(12)}?type=raw`
  const pdfDownloadUrl = `/endoreg-api/${endpoints.media.pdfStream(12)}?type=raw&download=1`
  const patientTimelineUrl = `/endoreg-api/${endpoints.media.patientTimeline(9)}`

  beforeEach(() => {
    vi.clearAllMocks()
    useStudyVocabularyStore().$patch({
      groups: [{
        group: 'document_type',
        options: [{ value: 'report_final', de: 'Finaler Bericht', en: 'Final report', selectable: true, aliases: [] }]
      }]
    })
    route.params.patient_examination_id = '17'
  })

  it('loads latest report and displays artifact links', async () => {
    axiosGet
      .mockResolvedValueOnce({
        data: [
          { id: 89, status: 'draft' },
          { id: 88, status: 'final', version: 4, updatedAt: '2026-02-27T08:00:00Z' }
        ]
      })
      .mockResolvedValueOnce({
        data: {
          id: 88,
          status: 'final',
          patientExaminationId: 17,
          persistedArtifacts: {
            documentType: 'report_final',
            pdfViewUrl,
            pdfDownloadUrl,
            patientTimelineUrl
          }
        }
      })

    const wrapper = mount(FinalizedResultPage)
    await flushPromises()

    expect(setActiveReportId).not.toHaveBeenCalled()
    expect(axiosGet).toHaveBeenCalledWith(
      `/endoreg-api/${endpoints.report.patientExaminationReportById(88)}`
    )
    expect(wrapper.text()).toContain('Der abgeschlossene Bericht wurde geladen.')
    expect(wrapper.text()).toContain('Abgeschlossen')
    expect(wrapper.text()).toContain('Dokumenttyp: Finaler Bericht')
    expect(wrapper.text()).not.toContain('Bericht #88')
    expect(
      wrapper.get('[data-testid="finalized-technical-details"]').attributes('open')
    ).toBeUndefined()

    const hrefs = wrapper.findAll('a').map((a) => a.attributes('href'))
    expect(hrefs).toContain(pdfViewUrl)
    expect(hrefs).toContain(pdfDownloadUrl)
    expect(hrefs).toContain(`${patientTimelineUrl}?patient_examination_id=17`)
    for (const link of wrapper.findAll('a')) {
      expect(link.element.origin).toBe(window.location.origin)
    }
  })

  it('ignores a pending artifact response after switching to a draft-only examination', async () => {
    let resolveDetail!: (response: unknown) => void
    const pendingDetail = new Promise((resolve) => {
      resolveDetail = resolve
    })
    axiosGet
      .mockResolvedValueOnce({ data: [{ id: 88, status: 'final' }] })
      .mockReturnValueOnce(pendingDetail)
      .mockResolvedValueOnce({ data: [{ id: 89, status: 'draft' }] })

    const wrapper = mount(FinalizedResultPage)
    await flushPromises()
    route.params.patient_examination_id = '18'
    await flushPromises()
    resolveDetail({
      data: {
        id: 88,
        status: 'final',
        patientExaminationId: 17,
        persistedArtifacts: { pdfViewUrl }
      }
    })
    await flushPromises()

    expect(axiosGet).toHaveBeenCalledTimes(3)
    expect(wrapper.text()).toContain('noch kein abgeschlossener Bericht')
    expect(wrapper.findAll('a')).toHaveLength(0)
    expect(wrapper.find('.alert-success').exists()).toBe(false)
  })

  it.each([
    { id: 89, patientExaminationId: 17, status: 'final' },
    { id: 88, patientExaminationId: 18, status: 'final' },
    { id: 88, patientExaminationId: 17, status: 'draft' }
  ])('withholds artifact links for a mismatched detail response %o', async (detail) => {
    axiosGet
      .mockResolvedValueOnce({ data: [{ id: 88, status: 'final' }] })
      .mockResolvedValueOnce({ data: { ...detail, persistedArtifacts: { pdfViewUrl } } })

    const wrapper = mount(FinalizedResultPage)
    await flushPromises()

    expect(wrapper.get('.alert-danger').text()).toContain('nicht bestätigt')
    expect(wrapper.findAll('a')).toHaveLength(0)
    expect(wrapper.find('.alert-success').exists()).toBe(false)
  })

  it('builds fallback timeline link with patient_examination_id filter', async () => {
    axiosGet
      .mockResolvedValueOnce({
        data: [{ id: 88, status: 'final', version: 4, updatedAt: '2026-02-27T08:00:00Z' }]
      })
      .mockResolvedValueOnce({
        data: {
          id: 88,
          status: 'final',
          patientExaminationId: 17,
          persistedArtifacts: {
            pdfViewUrl,
            pdfDownloadUrl
          }
        }
      })

    const wrapper = mount(FinalizedResultPage)
    await flushPromises()

    const hrefs = wrapper.findAll('a').map((a) => a.attributes('href'))
    expect(hrefs).toContain(`${patientTimelineUrl}?patient_examination_id=17`)
    for (const link of wrapper.findAll('a')) {
      expect(link.element.origin).toBe(window.location.origin)
    }
  })
})
