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
    query: { finding: '', video: '' }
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
    hoisted.query = { finding: '', video: '' }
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
    await getButtonByText(wrapper, 'Setzen').trigger('click')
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
    expect(wrapper.getComponent(RouterLinkStub).props('to')).toContain('#patient-finding-502')
    expect(hoisted.flowRef.current.setPreferredReportFrame).not.toHaveBeenCalled()
    await getButtonByText(wrapper, 'Gespeicherte Segmentbilder für den PDF-Export verwenden')
      .trigger('click')
    expect(hoisted.flowRef.current.setPreferredReportFrame).toHaveBeenCalledWith(null, 'idle')
  })
})
