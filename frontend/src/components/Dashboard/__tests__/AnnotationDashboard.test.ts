import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useAuthKcStore } from '@/stores/auth_kc'
import { useStudySelectionStore } from '@/stores/studySelectionStore'
import AnalyticsFrame from '@/components/AnalyticsFrame.vue'
import AnnotationDashboard from '@/components/Dashboard/AnnotationDashboard.vue'

const api = vi.hoisted(() => ({
  fetchAuditIntegrity: vi.fn(),
  fetchStudyStatistics: vi.fn(),
  fetchAiDatasetOptions: vi.fn(),
  fetchStudyCohortPreview: vi.fn(),
  fetchAdministrationOverview: vi.fn()
}))

const axios = vi.hoisted(() => ({
  get: vi.fn(),
  patch: vi.fn()
}))

vi.mock('@/api/aiDatasetApi', () => ({
  fetchAiDatasetOptions: api.fetchAiDatasetOptions
}))

vi.mock('@/api/studyCohortApi', () => ({ fetchStudyStatistics: api.fetchStudyStatistics }))

vi.mock('@/api/studyApi', () => ({
  fetchStudyCohortPreview: api.fetchStudyCohortPreview
}))

vi.mock('@/api/administrationApi', () => ({
  fetchAuditIntegrity: api.fetchAuditIntegrity,
  fetchAdministrationOverview: api.fetchAdministrationOverview
}))

vi.mock('@/api/axiosInstance', () => ({
  default: axios,
  r: (path: string) => `/endoreg/${path}`
}))

vi.mock('axios', () => ({
  default: axios
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: vi.fn() })
}))

const hubHealth = {
  ready: true,
  sourceNodeConfigured: true,
  sourceNodeKey: 'source-wue',
  exactlyOneActiveHub: true,
  autoQueueEnabled: true,
  hubNodes: [
    {
      nodeKey: 'hub-central',
      displayName: 'Central Hub',
      active: true,
      owningCenterKey: 'wue',
      httpsConfigured: true
    }
  ],
  transport: {
    requireMtls: true,
    clientCertificateConfigured: true,
    clientCertificateReadable: true,
    clientKeyConfigured: true,
    clientKeyReadable: true,
    customCaConfigured: true,
    customCaReadable: true,
    ready: true
  }
}

function mountDashboard() {
  return mount(AnnotationDashboard, {
    global: {
      stubs: {
        AnnotationStatsComponent: true,
        RouterLink: RouterLinkStub
      }
    }
  })
}

describe('AnnotationDashboard operational state', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    api.fetchAuditIntegrity.mockResolvedValue({ status: 'unknown', source: 'default', checkedAt: null })
    axios.get.mockResolvedValue({
      data: { practitioner: 'alice', count: 0, total: 0, page: 1, pages: 1, results: [] }
    })
    api.fetchAiDatasetOptions.mockResolvedValue([
      {
        id: 4,
        value: 'colonoscopy-images',
        label: 'Colonoscopy Images',
        datasetType: 'image',
        aiModelType: 'image_multilabel_classification',
        isActive: true,
        nameCount: 1
      },
      {
        id: 5,
        value: 'legacy-segments',
        label: 'Legacy Segments',
        datasetType: 'video',
        aiModelType: 'video_segment_classification',
        isActive: false,
        nameCount: 1
      }
    ])
    api.fetchStudyCohortPreview.mockResolvedValue({
      cases: [{ id: 1 }],
      summary: { caseCount: 12, patientCount: 9, reportCount: 8, videoCount: 11 }
    })
    api.fetchAdministrationOverview.mockResolvedValue({ hubHealth })
  })

  it('only loads the selected study, bounds its preview and discards superseded results', async () => {
    const wrapper = mountDashboard()
    const selection = useStudySelectionStore()
    await flushPromises()
    expect(api.fetchStudyStatistics).not.toHaveBeenCalled()
    let finishFirst!: (value: unknown) => void
    const pending = new Promise<unknown>((resolve) => {
      finishFirst = resolve
    })
    const endpoint = { endpoint: 'Follow-up', group: 'A', numerator: 0, denominator: 0, rate: null }
    const response = {
      datasetExaminationCount: 10,
      evaluatedExaminationCount: 8,
      missingRecordCount: 2,
      analyses: [
        { analysisName: 'Outcome', endpoints: Array.from({ length: 6 }, () => endpoint), plots: {} }
      ]
    }
    api.fetchStudyStatistics.mockReturnValueOnce(pending).mockResolvedValueOnce(response)
    selection.select({ id: 1, name: 'First' })
    selection.select({ id: 2, name: 'Second' })
    await flushPromises()
    finishFirst({ ...response, missingRecordCount: 9 })
    await flushPromises()
    const report = () => wrapper.getComponent(AnalyticsFrame).props('report')
    expect(report()).toMatchObject({
      selectedStudy: 'Second',
      studyResult: {
        endpointCount: 6,
        missingRecordCount: 2,
        endpoints: Array.from({ length: 5 }, () => ({ ...endpoint, analysis: 'Outcome' }))
      }
    })
    expect(api.fetchStudyStatistics).toHaveBeenLastCalledWith(2, expect.any(AbortSignal))
    api.fetchStudyStatistics.mockRejectedValueOnce(new Error('forbidden'))
    await wrapper.get('[data-test="refresh-operational-state"]').trigger('click')
    await flushPromises()
    expect(report()).toMatchObject({ studyResult: null })
    selection.select()
    await flushPromises()
    expect(report()).toMatchObject({ selectedStudy: undefined, studyResult: undefined })
    expect(api.fetchStudyStatistics).toHaveBeenCalledTimes(3)
  })

  it('clears the selected study when the authenticated account changes', async () => {
    const auth = useAuthKcStore()
    auth.user = { username: 'alice', roles: [] }
    const selection = useStudySelectionStore()
    selection.select({ id: 1, name: 'First' })
    api.fetchStudyStatistics.mockRejectedValueOnce(new Error('unavailable'))
    const wrapper = mountDashboard()
    await flushPromises()
    auth.user = { username: 'bob', roles: [] }
    await flushPromises()
    expect(selection.study).toBeNull()
    expect(wrapper.getComponent(AnalyticsFrame).props('report')).toMatchObject({
      selectedStudy: undefined,
      studyResult: undefined
    })
    expect(api.fetchStudyStatistics).toHaveBeenCalledTimes(1)
  })

  it('aborts pending dashboard transfers on navigation, including selected study statistics', () => {
    useStudySelectionStore().select({ id: 1, name: 'First' })
    api.fetchStudyStatistics.mockReturnValueOnce(new Promise(() => {}))
    const wrapper = mountDashboard()
    const { signal } = axios.get.mock.lastCall?.[1] as { signal: AbortSignal }
    const studySignal = api.fetchStudyStatistics.mock.lastCall?.[1] as AbortSignal
    expect(api.fetchAiDatasetOptions).toHaveBeenCalledWith({ signal })
    expect(api.fetchStudyCohortPreview).toHaveBeenCalledWith({ limit: 1 }, signal)
    expect(api.fetchAdministrationOverview).toHaveBeenCalledWith(signal)
    expect(signal.aborted).toBe(false)
    expect(studySignal.aborted).toBe(false)
    wrapper.unmount()
    expect(signal.aborted).toBe(true)
    expect(studySignal.aborted).toBe(true)
  })

  it('reuses only a recent evaluation when navigating back to the dashboard', async () => {
    vi.useFakeTimers()
    try {
      useStudySelectionStore().select({ id: 1, name: 'First' })
      api.fetchStudyStatistics.mockResolvedValue({
        datasetExaminationCount: 10, evaluatedExaminationCount: 8, missingRecordCount: 2, analyses: []
      })
      const first = mountDashboard()
      await flushPromises()
      first.unmount()
      const second = mountDashboard()
      expect(second.getComponent(AnalyticsFrame).props('report')).toMatchObject({ studyResult: { missingRecordCount: 2 } })
      expect(api.fetchStudyStatistics).toHaveBeenCalledTimes(1)
      second.unmount()
      vi.advanceTimersByTime(60_000)
      mountDashboard().unmount()
      expect(api.fetchStudyStatistics).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('polls only the audit status, clears stale success and stops on unmount', async () => {
    vi.useFakeTimers()
    try {
      api.fetchAuditIntegrity
        .mockResolvedValueOnce({ status: 'verified', source: 'database', checkedAt: '2026-10-12T10:00:00Z' })
        .mockRejectedValueOnce(new Error('private'))
      const wrapper = mountDashboard()
      await flushPromises()
      expect(wrapper.text()).toContain('Integrität bestätigt')
      await vi.advanceTimersByTimeAsync(60_000)
      expect(wrapper.text()).toContain('Status nicht verfügbar')
      expect(wrapper.text()).not.toContain('Integrität bestätigt')
      expect(wrapper.text()).not.toContain('private')
      expect(api.fetchAdministrationOverview).toHaveBeenCalledTimes(1)
      wrapper.unmount()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(api.fetchAuditIntegrity).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('renders the current datasets, aggregate cohort, and hub readiness', async () => {
    const wrapper = mountDashboard()
    await flushPromises()

    expect(api.fetchStudyCohortPreview).toHaveBeenCalledWith({ limit: 1 }, expect.any(AbortSignal))
    const receive = vi.fn<(payload: { view: string; report: Record<string, unknown> }) => void>()
    wrapper
      .get('iframe')
      .element.dispatchEvent(new CustomEvent('lx-analytics-request', { detail: receive }))
    const [snapshot] = receive.mock.calls[0]
    expect(snapshot.view).toBe('dashboard')
    expect(snapshot.report).toMatchObject({
      datasets: [{ label: 'Colonoscopy Images' }, { label: 'Legacy Segments' }],
      hub: { ready: true },
      comparisons: { practitioner: 'alice' }
    })
    expect(snapshot.report.cohort).toEqual({
      caseCount: 12,
      patientCount: 9,
      reportCount: 8,
      videoCount: 11
    })

    const links = wrapper.findAllComponents(RouterLinkStub)
    expect(links.map((link) => link.props('to'))).toEqual(
      expect.arrayContaining([
        '/ai-dataset-settings',
        '/studies',
        '/administration',
        '/video-untersuchung',
        '/frame-annotation'
      ])
    )
  })

  it('shows each unavailable source explicitly without inventing zero values', async () => {
    api.fetchAiDatasetOptions.mockRejectedValueOnce(new Error('dataset unavailable'))
    api.fetchStudyCohortPreview.mockRejectedValueOnce(new Error('cohort unavailable'))
    api.fetchAdministrationOverview.mockRejectedValueOnce(new Error('hub unavailable'))

    const wrapper = mountDashboard()
    await flushPromises()

    expect(wrapper.getComponent(AnalyticsFrame).props('report')).toMatchObject({
      datasets: null,
      cohort: null,
      hub: null,
      comparisons: { total: 0 }
    })
  })

  it('publishes available sources while the hub is pending and rejects an outdated comparison page', async () => {
    let finishHub: (value: { hubHealth: typeof hubHealth }) => void = () => {
      throw new Error('Hub request was not started')
    }
    api.fetchAdministrationOverview.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishHub = resolve
        })
    )
    axios.get.mockResolvedValueOnce({ data: { page: 1, pages: 1, results: [] } })
    const wrapper = mountDashboard()
    await flushPromises()
    const frame = wrapper.get('iframe').element
    const updated = vi.fn()
    frame.addEventListener('lx-analytics-update', updated)
    expect(wrapper.getComponent(AnalyticsFrame).props('report')).toMatchObject({
      hub: undefined,
      comparisons: null,
      cohort: { caseCount: 12 }
    })
    finishHub({ hubHealth })
    await flushPromises()
    expect(updated).toHaveBeenCalled()
    expect(wrapper.get('iframe').element).toBe(frame)
    expect(wrapper.getComponent(AnalyticsFrame).props('report')).toMatchObject({
      hub: { ready: true }
    })
  })

  it('pages comparisons without fetching the operational sources again', async () => {
    const result = { practitioner: 'alice', count: 3, total: 10, page: 1, pages: 2, results: [] }
    axios.get
      .mockResolvedValueOnce({ data: result })
      .mockResolvedValueOnce({ data: { ...result, page: 2 } })
    const wrapper = mountDashboard()
    await flushPromises()
    await wrapper.get('[aria-label="Vergleichsseiten"] button:last-child').trigger('click')
    await flushPromises()
    expect(axios.get).toHaveBeenLastCalledWith('/endoreg/media/annotations/comparisons/', {
      params: { page: 2 }, signal: expect.any(AbortSignal) as AbortSignal
    })
    expect(wrapper.getComponent(AnalyticsFrame).props('report')).toMatchObject({
      comparisons: { page: 2 }
    })
    expect(api.fetchAiDatasetOptions).toHaveBeenCalledTimes(1)
  })

  it('refreshes all read-only operational sources', async () => {
    const wrapper = mountDashboard()
    await flushPromises()

    await wrapper.get('[data-test="refresh-operational-state"]').trigger('click')
    await flushPromises()

    expect(api.fetchAiDatasetOptions).toHaveBeenCalledTimes(2)
    expect(api.fetchStudyCohortPreview).toHaveBeenCalledTimes(2)
    expect(api.fetchAdministrationOverview).toHaveBeenCalledTimes(2)
  })
})

describe('audit status API', () => {
  const receipt = { status: 'verified', verified: true, source: 'database', checkedAt: '2026-10-12T10:00:00Z' }
  it.each([{ verified: false }, { source: 'cache' }, { checkedAt: null }, { status: 'invalid' }])(
    'rejects inconsistent evidence %j',
    async (change) => {
      const { fetchAuditIntegrity } = await vi.importActual<typeof import('@/api/administrationApi')>('@/api/administrationApi')
      axios.get.mockResolvedValueOnce({ data: { ...receipt, ...change } })
      await expect(fetchAuditIntegrity(new AbortController().signal)).rejects.toThrow(TypeError)
    }
  )

  it('keeps only display fields from the authenticated route', async () => {
    const { fetchAuditIntegrity } = await vi.importActual<typeof import('@/api/administrationApi')>('@/api/administrationApi')
    axios.get.mockResolvedValueOnce({ data: { ...receipt, error: 'private' } })
    const signal = new AbortController().signal
    expect(await fetchAuditIntegrity(signal)).toEqual({
      status: 'verified', source: 'database', checkedAt: receipt.checkedAt
    })
    expect(axios.get).toHaveBeenLastCalledWith('/endoreg/audit-ledger/integrity/', { signal, timeout: 10000 })
  })
})
