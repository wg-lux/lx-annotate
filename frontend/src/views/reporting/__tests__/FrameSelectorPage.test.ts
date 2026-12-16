import { computed, reactive } from 'vue'
import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { endpoints } from '@/types/api/endpoints'
import type { ReportFrameSelection } from '@/utils/frameStreams'

import FrameSelectorPage from '../FrameSelectorPage.vue'

const PATIENT_EXAMINATION_ID = 42
const REPORT_ID = 88
const VIDEO_ID = 5
const SEGMENT_ID = 7
const INITIAL_FRAME_NUMBER = 15
const MANUAL_FRAME_NUMBER = 19
const EXAMINATION_ID = 9

const hoisted = vi.hoisted(() => {
  const query: { finding?: string; video?: string; segment?: string } = {}
  let flowFixture: ReturnType<typeof buildFlowStore> | undefined
  return {
    flowRef: {
      get current(): ReturnType<typeof buildFlowStore> {
        if (flowFixture === undefined) {
          throw new Error('Reporting flow fixture was not initialized.')
        }
        return flowFixture
      },
      set current(value: ReturnType<typeof buildFlowStore>) {
        flowFixture = value
      }
    },
    get: vi.fn(),
    patch: vi.fn(),
    ensureCatalogLoaded: vi.fn(),
    listPatientFindings: vi.fn(),
    loadPreview: vi.fn(),
    query
  }
})

vi.mock('@/api/axiosInstance', () => ({
  default: {
    get: hoisted.get,
    patch: hoisted.patch
  },
  r: (path: string) => path
}))

vi.mock('@/stores/reportingFlowStore', () => ({
  useReportingFlowStore: () => hoisted.flowRef.current
}))

vi.mock('vue-router', () => ({ useRoute: () => ({ query: hoisted.query }) }))
vi.mock('../useReportingKnowledgeBase', () => ({
  useReportingKnowledgeBase: () => ({ getCatalogContext: () => undefined })
}))
vi.mock('@/api/findingsApi', () => ({
  findingsApi: { listPatientFindings: hoisted.listPatientFindings }
}))
vi.mock('@/composables/useAuthenticatedFramePreview', () => ({
  useAuthenticatedFramePreview: () => ({
    imageUrl: computed(() => 'blob:proposal'),
    error: computed(() => null),
    loading: computed(() => false),
    clear: vi.fn(),
    load: hoisted.loadPreview
  })
}))

vi.mock('@/composables/reporting/useFindingSelectors', () => ({
  useFindingSelectors: () => ({
    catalogFindings: computed(() => [
      { id: 11, name: 'polyp', nameDe: 'Polyp' },
      { id: 12, name: 'bleeding', nameDe: 'Blutung' }
    ]),
    ensureCatalogLoaded: hoisted.ensureCatalogLoaded
  })
}))

function buildFrameSelectorState() {
  return {
    patientExaminationId: PATIENT_EXAMINATION_ID,
    reportId: REPORT_ID,
    reportStatus: 'draft',
    count: 1,
    results: [
      {
        segmentId: SEGMENT_ID,
        videoId: VIDEO_ID,
        labelName: 'Antrum',
        startFrameNumber: 10,
        endFrameNumber: 30,
        selectedFrameNumber: INITIAL_FRAME_NUMBER,
        selectionMeta: { selectionSource: null },
        selectedFrame: {
          frameId: 901,
          frameNumber: INITIAL_FRAME_NUMBER,
          timestamp: 1.5,
          relativePath: 'frames/frame-15.jpg',
          fileExists: true
        },
        attachedFinding: {
          patientFindingId: 501,
          findingId: 11,
          findingName: 'Polyp'
        }
      }
    ]
  }
}

function buildFlowStore() {
  const flow = reactive({
    patientExaminationId: PATIENT_EXAMINATION_ID,
    selectedExaminationId: EXAMINATION_ID,
    activeReportId: null as number | null,
    preferredReportFrame: null as ReportFrameSelection | null,
    selectedReportFrames: null as ReportFrameSelection[] | null,
    lookupToken: 'lookup-token',
    mediaPreload: {
      latestFrames: [
        {
          videoId: VIDEO_ID,
          frameNumber: 22,
          category: 'recent',
          streamUrl: `/api/${endpoints.media.videoStream(VIDEO_ID)}?frame=22`
        }
      ]
    },
    setActiveReportId: vi.fn((id: number | null) => {
      flow.activeReportId = id
    }),
    setPreferredReportFrame: vi.fn()
  })

  return flow
}

function getButtonByText(wrapper: ReturnType<typeof mount>, label: string) {
  const button = wrapper.findAll('button').find((candidate) => candidate.text().includes(label))

  if (!button) {
    throw new Error(`Button with label "${label}" not found.`)
  }

  return button
}

describe('FrameSelectorPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    hoisted.flowRef.current = buildFlowStore()
    hoisted.ensureCatalogLoaded.mockResolvedValue(undefined)
    hoisted.query = {}
    hoisted.listPatientFindings.mockResolvedValue([
      { id: 501, finding: 11, patientExamination: PATIENT_EXAMINATION_ID, isActive: true },
      { id: 502, finding: 11, patientExamination: PATIENT_EXAMINATION_ID, isActive: true }
    ])
    hoisted.loadPreview.mockResolvedValue({
      videoId: VIDEO_ID, frameNumber: INITIAL_FRAME_NUMBER, timestamp: 1.5
    })
  })

  it('loads the selector state on mount and opens latest preload frames', async () => {
    hoisted.get.mockResolvedValue({ data: buildFrameSelectorState() })

    const wrapper = mount(FrameSelectorPage, {
      global: {
        stubs: {
          LookupStatusPanel: true, RouterLink: RouterLinkStub
        }
      }
    })
    await flushPromises()

    expect(hoisted.ensureCatalogLoaded).toHaveBeenCalledWith(EXAMINATION_ID, undefined)
    expect(hoisted.get).toHaveBeenCalledWith(
      'patient-examination-reports/segment-frame-selector?patient_examination_id=42'
    )
    expect(hoisted.flowRef.current.setActiveReportId).toHaveBeenCalledWith(REPORT_ID)
    expect(wrapper.text()).toContain('Antrum')
    expect(wrapper.text()).toContain('Vorschlag: 15')

    await getButtonByText(wrapper, '#22').trigger('click')
    expect(hoisted.loadPreview).toHaveBeenCalledWith(VIDEO_ID, 22)
  })

  it('shows German segment and attached finding names instead of identifiers', async () => {
    const state = buildFrameSelectorState()
    const [segment] = state.results
    segment.labelName = 'outside'
    segment.attachedFinding = { patientFindingId: 501, findingId: 12, findingName: 'bleeding' }
    hoisted.get.mockResolvedValue({ data: state })

    const wrapper = mount(FrameSelectorPage, {
      global: { stubs: { LookupStatusPanel: true, RouterLink: RouterLinkStub } }
    })
    await flushPromises()

    const text = wrapper.text()
    expect(text).toContain('Außerhalb')
    expect(text).toContain('Aktuell: Blutung')
    expect(text).not.toContain('outside')
    expect(text).not.toContain('bleeding')
  })

  it('does not replace the active report when the selector response omits its report id', async () => {
    hoisted.get.mockResolvedValue({
      data: {
        ...buildFrameSelectorState(),
        reportId: undefined
      }
    })

    const wrapper = mount(FrameSelectorPage, {
      global: {
        stubs: {
          LookupStatusPanel: true, RouterLink: RouterLinkStub
        }
      }
    })
    await flushPromises()

    expect(hoisted.flowRef.current.setActiveReportId).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('Antrum')
  })

  it('patches segment actions and manual frame selection through the reporting route', async () => {
    hoisted.get.mockResolvedValue({ data: buildFrameSelectorState() })
    hoisted.patch.mockResolvedValueOnce({ data: buildFrameSelectorState() }).mockResolvedValueOnce({
      data: {
        ...buildFrameSelectorState(),
        results: [
          {
            ...buildFrameSelectorState().results[0],
            selectedFrameNumber: MANUAL_FRAME_NUMBER,
            selectedFrame: {
              frameId: 902,
              frameNumber: MANUAL_FRAME_NUMBER,
              timestamp: 1.9,
              relativePath: 'frames/frame-19.jpg',
              fileExists: true
            }
          }
        ]
      }
    })

    const wrapper = mount(FrameSelectorPage, {
      global: {
        stubs: {
          LookupStatusPanel: true, RouterLink: RouterLinkStub
        }
      }
    })
    await flushPromises()

    await getButtonByText(wrapper, 'Zufallsbild').trigger('click')
    await flushPromises()

    expect(hoisted.patch).toHaveBeenNthCalledWith(
      1,
      'patient-examination-reports/segment-frame-selector',
      {
        patientExaminationId: PATIENT_EXAMINATION_ID,
        reportId: REPORT_ID,
        segmentId: SEGMENT_ID,
        action: 'random'
      }
    )

    await wrapper.get('input[type="number"]').setValue('19')
    await getButtonByText(wrapper, 'Bild speichern').trigger('click')
    await flushPromises()

    expect(hoisted.patch).toHaveBeenNthCalledWith(
      2,
      'patient-examination-reports/segment-frame-selector',
      {
        patientExaminationId: PATIENT_EXAMINATION_ID,
        reportId: REPORT_ID,
        segmentId: SEGMENT_ID,
        action: 'set',
        frameNumber: MANUAL_FRAME_NUMBER
      }
    )
    expect(wrapper.text()).toContain('Bild manuell gesetzt.')
  })

  async function mountSelector(state = buildFrameSelectorState()) {
    hoisted.get.mockResolvedValue({ data: state })
    const wrapper = mount(FrameSelectorPage, {
      global: { stubs: { LookupStatusPanel: true, RouterLink: RouterLinkStub } }
    })
    await flushPromises()
    return wrapper
  }

  it('opens only the requested reviewed segment within the requested video', async () => {
    hoisted.query = { video: '5', segment: '7', finding: '' }
    const state = buildFrameSelectorState()
    state.results.unshift({ ...state.results[0], segmentId: 6, labelName: 'Fundus' })
    const wrapper = await mountSelector(state)
    expect(wrapper.get('.segment-list .active').text()).toContain('Antrum')
    wrapper.unmount()

    hoisted.loadPreview.mockClear()
    hoisted.query.video = '4'
    const missing = await mountSelector(state)
    expect(missing.find('.segment-list .active').exists()).toBe(false)
    expect(missing.text()).toContain('Bitte ein Segment auswählen')
    expect(hoisted.loadPreview).not.toHaveBeenCalled()
    expect(hoisted.patch).not.toHaveBeenCalled()
    await getButtonByText(missing, 'Weitere Untersuchungsbilder anzeigen').trigger('click')
    expect(hoisted.loadPreview).toHaveBeenCalledWith(VIDEO_ID, 22)
    missing.unmount()
  })

  it('browses verified frames without saving and links only the displayed frame', async () => {
    hoisted.loadPreview.mockImplementation((videoId: number, frameNumber: number) =>
      Promise.resolve({ videoId, frameNumber, timestamp: 2.125 })
    )
    const wrapper = await mountSelector()
    await wrapper.get('#segment-patient-finding').setValue('502')
    await getButtonByText(wrapper, '-5 Bilder').trigger('click')
    await flushPromises()
    expect(getButtonByText(wrapper, '-1 Bild').attributes('disabled')).toBeDefined()
    await getButtonByText(wrapper, '+1 Bild').trigger('click')
    await flushPromises()
    expect(hoisted.loadPreview).toHaveBeenLastCalledWith(VIDEO_ID, 11)
    expect(wrapper.text()).toContain('Bild 11 · 2,125 s')
    await wrapper.get('#report-frame-number').setValue('29')
    const link = getButtonByText(wrapper, 'Bild mit Befund verknüpfen')
    expect(link.attributes('disabled')).toBeDefined()
    await getButtonByText(wrapper, 'Vorschau anzeigen').trigger('click')
    await flushPromises()
    expect(getButtonByText(wrapper, '+1 Bild').attributes('disabled')).toBeDefined()
    expect(hoisted.patch).not.toHaveBeenCalled()
    hoisted.patch.mockResolvedValueOnce({ data: buildFrameSelectorState() })
    await link.trigger('click')
    await flushPromises()
    expect(hoisted.patch).toHaveBeenCalledTimes(1)
    expect(wrapper.text()).toContain('Verknüpfung nicht bestätigt')
    expect(hoisted.patch.mock.calls[0][1]).toMatchObject({
      segmentId: SEGMENT_ID, frameNumber: 29, patientFindingId: 502
    })
    wrapper.unmount()
  })

  it('blocks linking mismatched previews and rejects a different report', async () => {
    hoisted.query.video = '5'
    hoisted.loadPreview.mockResolvedValueOnce({ videoId: 6, frameNumber: 15, timestamp: 1.5 })
    const wrapper = await mountSelector()
    expect(getButtonByText(wrapper, 'Bild mit Befund verknüpfen').attributes('disabled')).toBeDefined()
    wrapper.unmount()

    hoisted.flowRef.current.activeReportId = 99
    hoisted.loadPreview.mockClear()
    const mismatch = await mountSelector()
    expect(hoisted.loadPreview).not.toHaveBeenCalled()
    expect(hoisted.flowRef.current.activeReportId).toBe(99)
    mismatch.unmount()
  })

  it('discards a late save when switching reports for the same examination', async () => {
    hoisted.query.video = '5'
    const wrapper = await mountSelector()
    let finish!: (value: { data: ReturnType<typeof buildFrameSelectorState> }) => void
    hoisted.patch.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    await getButtonByText(wrapper, 'Bild mit Befund verknüpfen').trigger('click')
    const next = buildFrameSelectorState()
    next.reportId = 99
    next.results[0].labelName = 'Fundus'
    hoisted.get.mockResolvedValueOnce({ data: next })
    hoisted.flowRef.current.activeReportId = 99
    await flushPromises()
    finish({ data: buildFrameSelectorState() })
    await flushPromises()
    expect(hoisted.get).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('Fundus')
    expect(wrapper.text()).not.toContain('Antrum')
    expect(wrapper.text()).not.toContain('mit dem Befund verknüpft')
    expect(hoisted.flowRef.current.activeReportId).toBe(99)
    wrapper.unmount()
  })

  it('links an authenticated proposal to the exact finding selected in the report', async () => {
    hoisted.query = { finding: '502', video: '5' }
    hoisted.flowRef.current.selectedReportFrames = []
    const state = buildFrameSelectorState()
    const selected = state.results[0]
    hoisted.get.mockResolvedValue({
      data: { ...state, results: [{ ...selected, videoId: 4, segmentId: 6 }, selected] }
    })
    hoisted.patch.mockResolvedValue({
      data: {
        ...state,
        results: [{
          ...selected,
          attachedFinding: { ...selected.attachedFinding, patientFindingId: 502 },
          selectionMeta: { selectionSource: 'set' }
        }]
      }
    })
    const wrapper = mount(FrameSelectorPage, {
      global: { stubs: { LookupStatusPanel: true, RouterLink: RouterLinkStub } }
    })
    await flushPromises()

    expect(hoisted.loadPreview).toHaveBeenCalledWith(VIDEO_ID, INITIAL_FRAME_NUMBER)
    expect(wrapper.get<HTMLSelectElement>('#segment-patient-finding').element.value).toBe('502')
    await getButtonByText(wrapper, 'Bild mit Befund verknüpfen').trigger('click')
    await flushPromises()

    expect(hoisted.patch).toHaveBeenCalledWith('patient-examination-reports/segment-frame-selector', {
      patientExaminationId: PATIENT_EXAMINATION_ID,
      reportId: REPORT_ID,
      segmentId: SEGMENT_ID,
      action: 'set',
      frameNumber: INITIAL_FRAME_NUMBER,
      patientFindingId: 502
    })
    expect(wrapper.text()).toContain('Gespeichert: 15')
    expect(wrapper.text()).toContain('mit dem Befund verknüpft')
    expect(wrapper.getComponent(RouterLinkStub).props('to')).toContain('#patient-finding-502')
    expect(hoisted.flowRef.current.setPreferredReportFrame).not.toHaveBeenCalled()
    await getButtonByText(wrapper, 'Gespeicherte Segmentbilder für den PDF-Export verwenden')
      .trigger('click')
    expect(hoisted.flowRef.current.setPreferredReportFrame).toHaveBeenCalledWith(null, 'idle')
  })
})
