import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { useStudyVocabularyStore } from '@/stores/studyVocabularyStore'
import { createPinia, setActivePinia } from 'pinia'
import { AxiosHeaders, type AxiosResponse } from 'axios'

import VideoExaminationAnnotation from '../VideoExaminationAnnotation.vue'
import Timeline from '../Timeline.vue'
import { useAnonymizationStore } from '@/stores/anonymizationStore'
import { useVideoStore } from '@/stores/videoStore'

// vitest 5 types a bare vi.fn() as a void function or constructor; these fixtures return values.
type UntypedMock = Mock<(...args: never[]) => unknown>

interface MediaVideoFixture {
  id: number
  original_file_name: string
  centerName: string
  segmentAnnotationsValidated: boolean
  status: string
  processorName: string
  validatedAnnotators?: string[]
  segmentAnnotationStatus?: string
  outsideSegmentsRemoved?: boolean
  postValidationRebuild?: {
    id?: number
    status: string
    details: string
  }
}

interface RouterMocks {
  query: Record<string, string>
  replace: UntypedMock
  push: UntypedMock
}

interface ApiMocks {
  get: UntypedMock
  post: UntypedMock
  delete: UntypedMock
}

const apiResponse = <T>(data: T): AxiosResponse<T> => ({
  data,
  status: 200,
  statusText: 'OK',
  headers: new AxiosHeaders(),
  config: {
    headers: new AxiosHeaders()
  }
})

const resolvedApiResponse = <T>(data: T): Promise<AxiosResponse<T>> =>
  Promise.resolve(apiResponse(data))

const routerMocks = vi.hoisted((): RouterMocks => ({
  query: {},
  replace: vi.fn(),
  push: vi.fn()
}))

const apiMocks = vi.hoisted((): ApiMocks => ({
  get: vi.fn(),
  post: vi.fn(),
  delete: vi.fn()
}))

vi.mock('@/api/axiosInstance', () => ({
  default: apiMocks,
  r: (path: string) => path,
  silentRequestConfig: () => ({ suppressErrorToast: true })
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({
    replace: routerMocks.replace,
    push: routerMocks.push
  }),
  useRoute: () => ({
    query: routerMocks.query
  })
}))

vi.mock('@/utils/videoUtils', () => ({
  formatTime: (seconds: number) =>
    `${String(Math.floor(seconds / 60))}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`,
  getTranslationForLabel: (label: string) => label,
  getColorForLabel: () => '#ff0000'
}))

vi.mock('@/stores/auth_kc', () => ({
  useAuthKcStore: () => ({
    user: {
      sub: 'kc-user-7',
      username: 'annotator'
    }
  })
}))

interface DropdownFixtureFactories {
  mediaVideos: () => MediaVideoFixture[]
  fpsNormalizationState: (videoId: number) => Record<string, unknown>
  videoLabels: () => Array<{ id: number; name: string; color: string }>
}

const predictionModelsFixture = {
  models: [
    {
      id: 7,
      name: 'segmentation-meta',
      version: '3',
      modelName: 'segmentation-model',
      aiModelId: 5,
      labelsetName: 'colon-labels',
      labelsetVersion: 1,
      labelsetId: 9,
      weightsAvailable: true,
      isActive: true
    }
  ],
  defaultHuggingfaceModelId: 'wg-lux/custom-segmentation',
  defaultModelName: 'segmentation-model',
  defaultLabelsetName: 'colon-labels',
  huggingfaceModels: []
}

const aiDatasetsFixture = [
  {
    id: 300,
    value: 'segment-study',
    label: 'segment-study',
    datasetType: 'video',
    aiModelType: 'video_segment_classification',
    isActive: true,
    nameCount: 1
  }
]

function createGetImplementation(factories: DropdownFixtureFactories) {
  return (url: string): Promise<AxiosResponse<unknown>> => {
    const exactResponses: Partial<Record<string, () => unknown>> = {
      'media/videos/labels/list/': factories.videoLabels,
      'media/videos/prediction-models/list/': () => predictionModelsFixture,
      'settings/application/dropdowns/ai_datasets/': () => aiDatasetsFixture,
      'media/videos/': factories.mediaVideos
    }
    const exactResponse = exactResponses[url]
    if (exactResponse) return resolvedApiResponse(exactResponse())

    const staticPatterns = [
      {
        matches: url.includes('/sensitive-metadata/'),
        data: { patient_dob: null, patient_gender_name: 'd' }
      },
      { matches: url.includes('/examinations/'), data: [] },
      { matches: url.includes('/details/'), data: { duration: 90 } },
      {
        matches: url.includes('/metadata/'),
        data: {
          duration: 90,
          fps: 25,
          frameCount: 2250,
          originalFileName: 'synthetic.mp4',
          centerName: 'Test center',
          processorName: 'test-processor',
          assignedUser: null,
          status: 'available'
        }
      },
      { matches: url.includes('/fps/'), data: { fps: 25 } },
      {
        matches: url.includes('/segments/validation-status/'),
        data: { validationComplete: true, byLabel: { outside: { total: 1, validated: 1 } } }
      }
    ]
    const staticResponse = staticPatterns.find((candidate) => candidate.matches)
    if (staticResponse) return resolvedApiResponse(staticResponse.data)

    const normalizationMatch = url.match(/media\/videos\/(\d+)\/segments\/normalize-fps\//)
    if (normalizationMatch) {
      return resolvedApiResponse(factories.fpsNormalizationState(Number(normalizationMatch[1])))
    }
    const segmentMatch = url.match(/media\/videos\/(\d+)\/segments\//)
    if (!segmentMatch) return resolvedApiResponse({})
    const videoId = Number(segmentMatch[1])
    return resolvedApiResponse([
      {
        id: videoId * 100,
        videoId,
        labelName: 'outside',
        startTime: 1,
        endTime: 5,
        startFrameNumber: 25,
        endFrameNumber: 125
      }
    ])
  }
}

describe('VideoExaminationAnnotation dropdown status display', () => {
  let get: ReturnType<typeof createGetImplementation>
  let mediaVideosFactory: () => MediaVideoFixture[]
  let fpsNormalizationStateFactory: (videoId: number) => Record<string, unknown>
  let videoLabelsFactory: () => Array<{ id: number; name: string; color: string }>

  const baseMediaVideos = () => [
    {
      id: 6,
      original_file_name: 'needs-validation.mp4',
      centerName: 'Center A',
      status: 'available',
      processorName: 'processor-a',
      segmentAnnotationsValidated: false
    },
    {
      id: 8,
      original_file_name: 'ready-for-reporting.mp4',
      centerName: 'Center B',
      status: 'available',
      processorName: 'processor-b',
      segmentAnnotationsValidated: false
    },
    {
      id: 10,
      original_file_name: 'already-segment-validated.mp4',
      centerName: 'Center C',
      status: 'available',
      processorName: 'processor-b',
      segmentAnnotationsValidated: true,
      validatedAnnotators: ['oidc:reviewer-previous']
    },
    {
      id: 14,
      original_file_name: 'cleanup-running.mp4',
      centerName: 'Center E',
      status: 'available',
      processorName: 'processor-c',
      segmentAnnotationsValidated: false,
      segmentAnnotationStatus: 'cleanup_running'
    },
    {
      id: 16,
      original_file_name: 'cleanup-failed.mp4',
      centerName: 'Center F',
      status: 'available',
      processorName: 'processor-c',
      segmentAnnotationsValidated: true,
      segmentAnnotationStatus: 'cleanup_failed',
      outsideSegmentsRemoved: true,
      postValidationRebuild: {
        status: 'failed',
        details: 'frame verification failed'
      }
    },
    {
      id: 12,
      original_file_name: 'still-processing.mp4',
      centerName: 'Center D',
      status: 'in_progress',
      processorName: 'processor-d',
      segmentAnnotationsValidated: false
    }
  ]

  const mountComponent = () =>
    mount(VideoExaminationAnnotation, {
      global: {
        stubs: {
          Timeline: true,
          RouterLink: {
            props: ['to'],
            template: '<a><slot /></a>'
          }
        }
      }
    })

  it('carries the selected video assignment into reporting and resolves an unlinked video separately', async () => {
    routerMocks.query = { video: '8' }
    const wrapper = mountComponent()
    await flushPromises()
    const button = requireDefined(
      findButtonByText(wrapper, 'Zur Dokumentation wechseln'),
      'Reporting button'
    )
    apiMocks.get.mockResolvedValueOnce(apiResponse({ linkedPatientExaminationId: 314 }))
    await button.trigger('click')
    await flushPromises()
    expect(apiMocks.get).toHaveBeenCalledWith('media/videos/8/case-resolution/')
    expect(routerMocks.push).toHaveBeenLastCalledWith({
      path: '/reporting/case-setup',
      query: {
        fileId: '8',
        mediaType: 'video',
        returnTo: '/video-untersuchung?video=8',
        patient_examination_id: '314'
      }
    })
    await selectVideoFromDropdown(wrapper, 'already-segment-validated.mp4')
    apiMocks.get.mockResolvedValueOnce(apiResponse({ linkedPatientExaminationId: null }))
    await button.trigger('click')
    await flushPromises()
    expect(routerMocks.push).toHaveBeenLastCalledWith({
      path: '/reporting/case-resolution',
      query: {
        fileId: '10',
        mediaType: 'video',
        returnTo: '/video-untersuchung?video=10'
      }
    })
    wrapper.unmount()
  })

  it('keeps the video open when its reporting assignment cannot be resolved', async () => {
    routerMocks.query = { video: '8' }
    const wrapper = mountComponent()
    await flushPromises()
    apiMocks.get.mockRejectedValueOnce(new Error('Assignment unavailable'))
    const button = requireDefined(
      findButtonByText(wrapper, 'Zur Dokumentation wechseln'),
      'Reporting button'
    )
    await button.trigger('click')
    await flushPromises()
    expect(routerMocks.push).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('Die Fallzuordnung konnte nicht geladen werden')
    expect(button.attributes('disabled')).toBeUndefined()
    wrapper.unmount()
  })

  it('opens report frame proposals for the reviewed video and its linked examination', async () => {
    routerMocks.query = { video: '10' }
    const wrapper = mountComponent()
    await flushPromises()
    const button = requireDefined(
      findButtonByText(wrapper, 'Videobilder für den Bericht auswählen'),
      'Reviewed video reporting button'
    )
    apiMocks.get.mockResolvedValueOnce(apiResponse({ linkedPatientExaminationId: 314 }))
    await button.trigger('click')
    await flushPromises()

    expect(apiMocks.get).toHaveBeenCalledWith('media/videos/10/case-resolution/')
    expect(routerMocks.push).toHaveBeenLastCalledWith({
      path: '/reporting/314/frame-selector',
      query: { video: '10' }
    })

    const store = useVideoStore()
    const video = requireDefined(store.currentVideo ?? undefined, 'Reviewed video')
    store.setVideo({
      ...video,
      segments: [{ id: 17, videoID: 10, label: 'inside', startTime: 1, endTime: 2, avgConfidence: 1, labelID: 2 }]
    })
    const timeline = wrapper.getComponent(Timeline)
    timeline.vm.$emit('segment-select', -1)
    await flushPromises()
    expect(button.attributes('disabled')).toBeDefined()
    timeline.vm.$emit('segment-select', 17)
    await flushPromises()
    apiMocks.get.mockResolvedValueOnce(apiResponse({ linkedPatientExaminationId: 314 }))
    await button.trigger('click')
    await flushPromises()
    expect(routerMocks.push).toHaveBeenLastCalledWith({
      path: '/reporting/314/frame-selector',
      query: { video: '10', segment: '17' }
    })
    store.removeSegment(17)
    await flushPromises()
    expect(button.text()).toContain('Videobilder für den Bericht auswählen')
    expect(button.attributes('disabled')).toBeUndefined()
    wrapper.unmount()
  })

  const findButtonByText = (wrapper: ReturnType<typeof mount>, text: string) =>
    wrapper.findAll('button').find((button) => button.text().includes(text))

  const openVideoDropdown = async (wrapper: ReturnType<typeof mount>) => {
    await wrapper.find('.video-dropdown-trigger').trigger('click')
    await flushPromises()
  }

  const getDropdownItems = (wrapper: ReturnType<typeof mount>) =>
    wrapper.findAll('.video-dropdown-item')

  const findDropdownFilterButton = (wrapper: ReturnType<typeof mount>, labelPrefix: string) =>
    wrapper
      .findAll('.video-dropdown-filter-button')
      .find((button) => button.text().startsWith(labelPrefix))

  const requireDefined = <Value>(value: Value | undefined, context: string): Value => {
    if (value === undefined) {
      throw new Error(`${context} was not rendered.`)
    }
    return value
  }

  const chooseDropdownFilter = async (wrapper: ReturnType<typeof mount>, labelPrefix: string) => {
    const button = findDropdownFilterButton(wrapper, labelPrefix)
    expect(button).toBeTruthy()
    await requireDefined(button, `Dropdown filter "${labelPrefix}"`).trigger('click')
    await flushPromises()
  }

  const expectVisibleVideos = (wrapper: ReturnType<typeof mount>, expectedNames: string[]) => {
    const itemTexts = getDropdownItems(wrapper).map((item) => item.text())
    expect(itemTexts).toHaveLength(expectedNames.length)
    expectedNames.forEach((name) => {
      expect(itemTexts.some((text) => text.includes(name))).toBe(true)
    })
  }

  const expectDropdownItemState = (
    wrapper: ReturnType<typeof mount>,
    videoText: string,
    itemClass: string,
    badgeClass: string,
    statusText: string
  ) => {
    const item = getDropdownItems(wrapper).find((entry) => entry.text().includes(videoText))
    expect(item).toBeTruthy()
    const renderedItem = requireDefined(item, `Dropdown item "${videoText}"`)
    expect(renderedItem.classes()).toContain(itemClass)
    expect(renderedItem.find('.video-dropdown-status-badge').classes()).toContain(badgeClass)
    expect(renderedItem.text()).toContain(statusText)
  }

  const selectVideoFromDropdown = async (wrapper: ReturnType<typeof mount>, videoText: string) => {
    await openVideoDropdown(wrapper)
    const item = wrapper
      .findAll('.video-dropdown-item')
      .find((entry) => entry.text().includes(videoText))
    expect(item).toBeTruthy()
    await requireDefined(item, `Dropdown item "${videoText}"`).trigger('click')
    await flushPromises()
    await flushPromises()
  }

  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    routerMocks.query = {}
    setActivePinia(createPinia())
    useStudyVocabularyStore().$patch({
      groups: [{
        group: 'gender',
        options: [{ value: 'other', de: 'Divers', en: 'Other', selectable: true, aliases: ['d'] }]
      }]
    })
    mediaVideosFactory = baseMediaVideos
    fpsNormalizationStateFactory = () => ({ status: 'ready', fps: 25, maxFps: 50 })
    videoLabelsFactory = () => []

    const anonymizationStore = useAnonymizationStore()

    // Regression guard: anonymization validation and segment annotation
    // validation are distinct gates and must not collapse into one green state.
    anonymizationStore.overview = [
      {
        id: 6,
        filename: 'needs-validation.mp4',
        mediaType: 'video',
        anonymizationStatus: 'done_processing_anonymization',
        anonymizationPhase: 'awaiting_validation',
        aiPredictionStatus: 'prediction_pending' as const,
        annotationStatus: 'not_started',
        createdAt: '2026-04-30T08:00:00Z'
      },
      {
        id: 8,
        filename: 'ready-for-reporting.mp4',
        mediaType: 'video',
        anonymizationStatus: 'validated',
        anonymizationPhase: 'validated',
        aiPredictionStatus: 'prediction_pending' as const,
        annotationStatus: 'validated',
        createdAt: '2026-04-30T08:15:00Z'
      },
      {
        id: 10,
        filename: 'already-segment-validated.mp4',
        mediaType: 'video',
        anonymizationStatus: 'validated',
        anonymizationPhase: 'validated',
        aiPredictionStatus: 'prediction_pending' as const,
        annotationStatus: 'validated',
        createdAt: '2026-04-30T08:30:00Z'
      },
      {
        id: 14,
        filename: 'cleanup-running.mp4',
        mediaType: 'video',
        anonymizationStatus: 'validated',
        anonymizationPhase: 'validated',
        aiPredictionStatus: 'prediction_pending' as const,
        annotationStatus: 'validated',
        createdAt: '2026-04-30T08:35:00Z'
      },
      {
        id: 16,
        filename: 'cleanup-failed.mp4',
        mediaType: 'video',
        anonymizationStatus: 'validated',
        anonymizationPhase: 'validated',
        aiPredictionStatus: 'prediction_pending' as const,
        annotationStatus: 'validated',
        createdAt: '2026-04-30T08:40:00Z'
      },
      {
        id: 12,
        filename: 'still-processing.mp4',
        mediaType: 'video',
        anonymizationStatus: 'processing_anonymization',
        anonymizationPhase: 'in_progress',
        aiPredictionStatus: 'prediction_pending' as const,
        annotationStatus: 'not_started',
        createdAt: '2026-04-30T08:45:00Z'
      }
    ]
    anonymizationStore.fetchOverview = vi.fn().mockResolvedValue(undefined)

    get = createGetImplementation({
      mediaVideos: () => mediaVideosFactory(),
      fpsNormalizationState: (videoId) => fpsNormalizationStateFactory(videoId),
      videoLabels: () => videoLabelsFactory()
    })
    apiMocks.get.mockImplementation(get)
  })

  it('prioritizes both dropdown sources before optional requests without waiting for optional responses', async () => {
    let finishOverview!: () => void
    const anonymizationStore = useAnonymizationStore()
    anonymizationStore.fetchOverview = vi.fn(() => new Promise<typeof anonymizationStore.overview>((resolve) => {
      finishOverview = () => { resolve(anonymizationStore.overview) }
    }))
    let finishVideos!: (response: AxiosResponse<unknown>) => void
    apiMocks.get.mockImplementation((url: string) => {
      if (url === 'media/videos/') {
        return new Promise<AxiosResponse<unknown>>((resolve) => { finishVideos = resolve })
      }
      if (url === 'media/videos/prediction-models/list/' || url === 'settings/application/dropdowns/ai_datasets/') {
        return new Promise<AxiosResponse<unknown>>(() => {})
      }
      return get(url)
    })
    const wrapper = mountComponent()
    await flushPromises()
    expect(apiMocks.get).toHaveBeenCalledWith('media/videos/')
    const expectOptionalRequestsPending = () => {
      expect(apiMocks.get).not.toHaveBeenCalledWith('media/videos/prediction-models/list/')
      expect(apiMocks.get).not.toHaveBeenCalledWith('settings/application/dropdowns/ai_datasets/')
      expect(wrapper.find('.video-dropdown-trigger').attributes('disabled')).toBeDefined()
    }
    expectOptionalRequestsPending()
    finishVideos(apiResponse(baseMediaVideos()))
    await flushPromises()
    expectOptionalRequestsPending()
    finishOverview()
    await flushPromises()
    expect(apiMocks.get).toHaveBeenCalledWith('media/videos/prediction-models/list/')
    expect(apiMocks.get).toHaveBeenCalledWith('settings/application/dropdowns/ai_datasets/')
    expect(wrapper.find('.video-dropdown-trigger').attributes('disabled')).toBeUndefined()
    await openVideoDropdown(wrapper)
    expect(getDropdownItems(wrapper)).toHaveLength(baseMediaVideos().length)
    wrapper.unmount()
  })

  it('bounds metadata requests and discards late results after closing the picker', async () => {
    const wrapper = mountComponent()
    await flushPromises()
    // vitest 5 types an untyped vi.fn() implementation as a function or a constructor.
    const get = requireDefined(apiMocks.get.getMockImplementation(), 'API fixture') as (url: string) => unknown
    const pending: Array<() => void> = []
    const signals: AbortSignal[] = []
    apiMocks.get.mockImplementation((url: string, config: { signal: AbortSignal }) => {
      if (!url.includes('/sensitive-metadata/')) return get(url)
      signals.push(config.signal)
      return new Promise((resolve) => {
        pending.push(() => { resolve(apiResponse({ patientGenderName: 'd' })) })
      })
    })
    await openVideoDropdown(wrapper)
    expect(pending).toHaveLength(4)
    pending[0]()
    await flushPromises()
    expect(pending).toHaveLength(5)
    await wrapper.get('.video-dropdown-trigger').trigger('click')
    expect(signals.every((signal) => signal.aborted)).toBe(true)
    for (const finish of pending.slice(1)) finish()
    await flushPromises()
    expect(pending).toHaveLength(5)

    apiMocks.get.mockImplementation(get)
    apiMocks.get.mockClear()
    await openVideoDropdown(wrapper)
    expect(apiMocks.get.mock.calls.filter(([url]) => String(url).includes('/sensitive-metadata/')))
      .toHaveLength(baseMediaVideos().length - 1)
    expect(getDropdownItems(wrapper).every((item) => item.text().includes('Divers'))).toBe(true)
    wrapper.unmount()
  })

  it('reports metadata failures and retries only missing results on reopen', async () => {
    const wrapper = mountComponent()
    await flushPromises()
    apiMocks.get.mockRejectedValueOnce(new Error('metadata unavailable'))
    await openVideoDropdown(wrapper)
    expect(wrapper.text()).toContain('Einige Patientendaten konnten nicht geladen werden')
    await wrapper.get('.video-dropdown-trigger').trigger('click')
    apiMocks.get.mockClear()
    await openVideoDropdown(wrapper)
    expect(apiMocks.get).toHaveBeenCalledTimes(1)
    expect(wrapper.text()).not.toContain('Einige Patientendaten konnten nicht geladen werden')
    expect(getDropdownItems(wrapper).every((item) => item.text().includes('Divers'))).toBe(true)
    wrapper.unmount()
  })

  it('refreshes indexed statuses when lists are replaced and ignores non-video overview entries', async () => {
    const wrapper = mountComponent()
    await flushPromises()
    await openVideoDropdown(wrapper)
    expect(wrapper.text()).toContain('Geschlecht: Divers')
    const store = useAnonymizationStore()
    store.overview = [
      { ...store.overview[0], mediaType: 'pdf', anonymizationStatus: 'validated' },
      ...store.overview
    ]
    await flushPromises()
    expect(getDropdownItems(wrapper)[0].classes()).toContain('video-dropdown-item-pending')
    store.overview = store.overview.map((item) => ({ ...item, anonymizationStatus: 'validated' }))
    await flushPromises()
    expect(getDropdownItems(wrapper)[0].classes()).toContain('video-dropdown-item-ready')
    mediaVideosFactory = () => baseMediaVideos().map((video) => ({
      ...video, segmentAnnotationStatus: 'validated', segmentAnnotationsValidated: true
    }))
    await useVideoStore().fetchAllVideos()
    await flushPromises()
    expect(getDropdownItems(wrapper)[0].classes()).toContain('video-dropdown-item-validated')
    wrapper.unmount()
  })

  it('navigates sorted segments in both directions and filters the queue by multiple labels', async () => {
    videoLabelsFactory = () => [
      { id: 1, name: 'outside', color: '#ff0000' },
      { id: 2, name: 'inside', color: '#00ff00' },
      { id: 3, name: 'empty', color: '#0000ff' }
    ]
    const wrapper = mountComponent()
    await flushPromises()
    await selectVideoFromDropdown(wrapper, 'already-segment-validated.mp4')
    const store = useVideoStore()
    if (!store.currentVideo) throw new Error('Selected video was not loaded')
    store.setVideo({
      ...store.currentVideo,
      segments: [
        {
          id: 2,
          videoID: 10,
          label: 'inside',
          startTime: 20,
          endTime: 30,
          avgConfidence: 1,
          labelID: 2
        },
        {
          id: 1,
          videoID: 10,
          label: 'outside',
          startTime: 2,
          endTime: 6,
          avgConfidence: 1,
          labelID: 1
        }
      ]
    })
    await flushPromises()
    const video = wrapper.get('video').element
    Object.defineProperty(video, 'duration', { configurable: true, value: 90 })
    await wrapper.get('video').trigger('loadedmetadata')
    const next = wrapper.get('[data-test="segment-next"]')
    const previous = wrapper.get('[data-test="segment-previous"]')
    for (const time of [2, 4, 6, 20, 25, 30]) {
      await next.trigger('click')
      expect(video.currentTime).toBe(time)
    }
    expect(next.attributes('disabled')).toBeDefined()
    for (const time of [25, 20, 6, 4, 2]) {
      await previous.trigger('click')
      expect(video.currentTime).toBe(time)
    }
    expect(previous.attributes('disabled')).toBeDefined()
    await wrapper.get('input[type="checkbox"][value="inside"]').setValue(true)
    await next.trigger('click')
    expect(video.currentTime).toBe(20)
    expect(previous.attributes('disabled')).toBeDefined()
    await wrapper.get('input[type="checkbox"][value="outside"]').setValue(true)
    await previous.trigger('click')
    expect(video.currentTime).toBe(6)
    await wrapper.get('input[type="checkbox"][value="inside"]').setValue(false)
    await wrapper.get('input[type="checkbox"][value="outside"]').setValue(false)
    await wrapper.get('input[type="checkbox"][value="empty"]').setValue(true)
    expect(next.attributes('disabled')).toBeDefined()
    expect(previous.attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })

  it('patches a moved draft once and commits only the active draft', async () => {
    const wrapper = await compactFixture()
    const store = useVideoStore()
    store.startDraft('outside', 2)
    const id = requireDefined(store.draftSegment?.id, 'Draft ID')
    const patch = vi.spyOn(store, 'patchDraftSegment')
    const commit = vi.spyOn(store, 'commitDraft').mockResolvedValue(null)
    const timeline = wrapper.getComponent(Timeline)
    timeline.vm.$emit('segment-resize', id - 1, 3, 7, 'drag', true)
    timeline.vm.$emit('segment-resize', id, 3, 7, 'drag', true)
    expect(patch).toHaveBeenCalledTimes(1)
    expect(patch).toHaveBeenCalledWith(id, { startTime: 3, endTime: 7 })
    expect(commit).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('resizes the timeline with bounded pointer and keyboard controls and cleans up listeners', async () => {
    const wrapper = mountComponent()
    await flushPromises()
    await selectVideoFromDropdown(wrapper, 'ready-for-reporting.mp4')
    const handle = wrapper.get('[role="separator"]')
    const timeline = wrapper.getComponent({ name: 'Timeline' })
    const pointer = (type: string, clientY: number, pointerId = 1) => {
      const event = new MouseEvent(type, { clientY, button: 0, bubbles: true })
      Object.defineProperty(event, 'pointerId', { value: pointerId })
      return event
    }
    expect(timeline.props('height')).toBe(216)
    handle.element.dispatchEvent(pointer('pointerdown', 300))
    window.dispatchEvent(pointer('pointermove', 500, 2))
    await flushPromises()
    expect(timeline.props('height')).toBe(216)
    window.dispatchEvent(pointer('pointermove', 500))
    await flushPromises()
    expect(timeline.props('height')).toBe(416)
    window.dispatchEvent(pointer('pointermove', 2000))
    await flushPromises()
    expect(timeline.props('height')).toBe(800)
    window.dispatchEvent(pointer('pointermove', 0))
    await flushPromises()
    expect(timeline.props('height')).toBe(180)
    window.dispatchEvent(pointer('pointercancel', 0))
    window.dispatchEvent(pointer('pointermove', 500))
    await flushPromises()
    expect(timeline.props('height')).toBe(180)
    await handle.trigger('keydown', { key: 'ArrowDown' })
    expect(timeline.props('height')).toBe(236)
    await handle.trigger('keydown', { key: 'End' })
    expect(handle.attributes('aria-valuenow')).toBe('800')
    await handle.trigger('keydown', { key: 'Home' })
    expect(timeline.props('height')).toBe(180)
    handle.element.dispatchEvent(pointer('pointerdown', 300))
    window.dispatchEvent(pointer('pointerup', 300))
    window.dispatchEvent(pointer('pointermove', 500))
    await flushPromises()
    expect(timeline.props('height')).toBe(180)
    handle.element.dispatchEvent(pointer('pointerdown', 300))
    const removeListener = vi.spyOn(window, 'removeEventListener')
    wrapper.unmount()
    for (const type of ['pointermove', 'pointerup', 'pointercancel', 'blur']) {
      expect(removeListener).toHaveBeenCalledWith(type, expect.any(Function))
    }
  })

  const compactFixture = async (labels = ['outside', 'inside']) => {
    videoLabelsFactory = () =>
      labels.map((name, index) => ({ id: index + 1, name, color: '#111111' }))
    const wrapper = mountComponent()
    await flushPromises()
    await selectVideoFromDropdown(wrapper, 'ready-for-reporting.mp4')
    await wrapper.get('.fullscreen-toggle').trigger('click')
    await flushPromises()
    return wrapper
  }
  const key = async (
    value: string,
    init: KeyboardEventInit = {},
    target: EventTarget = document
  ) => {
    const event = new KeyboardEvent('keydown', {
      key: value,
      bubbles: true,
      cancelable: true,
      ...init
    })
    target.dispatchEvent(event)
    await flushPromises()
    return event
  }
  const wheel = async (
    wrapper: ReturnType<typeof mount>,
    deltaY: number,
    init: WheelEventInit = {}
  ) => {
    const event = new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true, ...init })
    wrapper.get('video').element.dispatchEvent(event)
    await flushPromises()
    return event
  }

  it('sets all ten jumpmarks, replaces slots and restores them only for their video after remount', async () => {
    let wrapper = await compactFixture()
    const video = wrapper.get<HTMLVideoElement>('video').element
    const marks = () => wrapper.getComponent(Timeline).props('jumpmarks')
    await key('w')
    for (const number of '1234567890') {
      video.currentTime = Number(number) + 10.25
      await key(number)
    }
    expect(marks()).toHaveLength(10)
    video.currentTime = 42.75
    await key('3', { repeat: true })
    expect(marks()).toContainEqual({ number: '3', time: 13.25 })
    await key('3')
    expect(marks()).toContainEqual({ number: '3', time: 42.75 })
    document.dispatchEvent(new KeyboardEvent('keyup', { key: 'w' }))
    video.currentTime = 5
    await key('3')
    expect(video.currentTime).toBe(42.75)
    expect(marks()).toContainEqual({ number: '3', time: 42.75 })
    wrapper.getComponent(Timeline).vm.$emit('seek', 42.75)
    await flushPromises()
    expect(video.currentTime).toBe(42.75)
    await selectVideoFromDropdown(wrapper, 'already-segment-validated.mp4')
    expect(marks()).toEqual([])
    await selectVideoFromDropdown(wrapper, 'ready-for-reporting.mp4')
    expect(marks()).toHaveLength(10)
    wrapper.unmount()
    wrapper = await compactFixture()
    expect(marks()).toContainEqual({ number: '3', time: 42.75 })
    wrapper.unmount()
  })

  it('seeks saved marks with plain digits while ignoring missing marks, repeats and text input', async () => {
    const wrapper = await compactFixture()
    const video = wrapper.get<HTMLVideoElement>('video').element
    await key('w')
    video.currentTime = 15.25
    await key('1')
    video.currentTime = 30.5
    await key('0')
    document.dispatchEvent(new KeyboardEvent('keyup', { key: 'w' }))
    await key('1')
    expect(video.currentTime).toBe(15.25)
    await key('0')
    expect(video.currentTime).toBe(30.5)
    const input = document.createElement('input')
    document.body.appendChild(input)
    await key('1', {}, input)
    await key('1', { ctrlKey: true })
    await key('1', { repeat: true })
    await key('2')
    expect(video.currentTime).toBe(30.5)
    input.remove()
    await wrapper.get('.fullscreen-toggle').trigger('click')
    await key('1')
    expect(video.currentTime).toBe(15.25)
    wrapper.unmount()
  })

  it('ignores jumpmark chords in inputs and with modifiers and resets W after blur', async () => {
    const wrapper = await compactFixture()
    const input = document.createElement('input')
    document.body.appendChild(input)
    await key('w', {}, input)
    await key('1')
    await key('w', { ctrlKey: true })
    await key('1')
    await key('w')
    await key('1', { altKey: true })
    await key('1', {}, input)
    window.dispatchEvent(new Event('blur'))
    await key('1')
    expect(wrapper.getComponent({ name: 'Timeline' }).props('jumpmarks')).toEqual([])
    input.remove()
    wrapper.unmount()
  })

  it('reports jumpmark storage failures without displaying an unsaved mark', async () => {
    const wrapper = await compactFixture()
    const storage = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('Storage unavailable')
    })
    await key('w')
    await key('1')
    expect(wrapper.text()).toContain('Sprungmarke konnte nicht gespeichert werden')
    expect(wrapper.getComponent({ name: 'Timeline' }).props('jumpmarks')).toEqual([])
    storage.mockRestore()
    wrapper.unmount()
  })

  it('rejects malformed stored jumpmarks and leaves the stored value intact', async () => {
    const storageKey = 'lxAnnotate.jumpmarks.v1:oidc%3Akc-user-7:8'
    localStorage.setItem(storageKey, '[{"number":"1","time":-5}]')
    const wrapper = await compactFixture()
    expect(wrapper.text()).toContain('Gespeicherte Sprungmarken konnten nicht geladen werden')
    expect(wrapper.getComponent(Timeline).props('jumpmarks')).toEqual([])
    await key('w')
    await key('1')
    expect(localStorage.getItem(storageKey)).toBe('[{"number":"1","time":-5}]')
    wrapper.unmount()
  })

  it('keeps the native fullscreen video, selection and draft while excluding the management panel', async () => {
    const wrapper = await compactFixture()
    const video = wrapper.get<HTMLVideoElement>('video').element
    const container = wrapper.get('.video-container').element
    const panel = wrapper.get('#video-annotation-panel').element
    await wheel(wrapper, 100)
    await key('+')
    const draft = useVideoStore().draftSegment
    video.currentTime = 12
    const paused = video.paused
    await wrapper.get('.fullscreen-toggle').trigger('click')
    let fullscreenElement: Element | null = container
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      get: () => fullscreenElement
    })
    document.dispatchEvent(new Event('fullscreenchange'))
    await flushPromises()
    expect(container.contains(panel)).toBe(false)
    expect(wrapper.get('.compact-annotation-toolbar').findAll('button')).toHaveLength(2)
    expect(container.querySelector('timeline-stub')).toBeNull()
    fullscreenElement = null
    document.dispatchEvent(new Event('fullscreenchange'))
    await flushPromises()
    expect(wrapper.get('video').element).toBe(video)
    expect(video.currentTime).toBe(12)
    expect(video.paused).toBe(paused)
    expect(useVideoStore().draftSegment).toBe(draft)
    expect(wrapper.get<HTMLSelectElement>('[data-cy="label-select"]').element.value).toBe('outside')
    expect(wrapper.find('.compact-annotation-toolbar').exists()).toBe(false)
    Reflect.deleteProperty(document, 'fullscreenElement')
    wrapper.unmount()
  })

  it.each([false, true])('redirects native video fullscreen to the annotation container (request rejected: %s)', async (rejectRequest) => {
    videoLabelsFactory = () => [{ id: 1, name: 'outside', color: '#111111' }]
    const wrapper = mountComponent()
    await flushPromises()
    await selectVideoFromDropdown(wrapper, 'ready-for-reporting.mp4')
    const video = wrapper.get<HTMLVideoElement>('video').element
    const container = wrapper.get<HTMLElement>('.video-container').element
    video.currentTime = 12
    let fullscreenElement: Element | null = video
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      get: () => fullscreenElement
    })
    const request = vi.fn(() => {
      if (rejectRequest) return Promise.reject(new Error('User activation required'))
      fullscreenElement = container
      document.dispatchEvent(new Event('fullscreenchange'))
      return Promise.resolve()
    })
    Object.defineProperty(container, 'requestFullscreen', { configurable: true, value: request })
    const exit = vi.fn(() => {
      fullscreenElement = null
      document.dispatchEvent(new Event('fullscreenchange'))
      return Promise.resolve()
    })
    Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: exit })
    document.dispatchEvent(new Event('fullscreenchange'))
    await flushPromises()
    expect(request).toHaveBeenCalledOnce()
    expect(exit).toHaveBeenCalledTimes(rejectRequest ? 1 : 0)
    expect(container.contains(wrapper.get('.compact-annotation-toolbar').element)).toBe(true)
    await wrapper.get('[role="combobox"]').trigger('click')
    expect(wrapper.get('[role="listbox"]').isVisible()).toBe(true)
    await wrapper.get('[role="option"]').trigger('click')
    expect(wrapper.get('[role="combobox"]').text()).toContain('outside')
    expect(wrapper.find('[role="listbox"]').exists()).toBe(false)
    expect(wrapper.get('video').element).toBe(video)
    expect(video.currentTime).toBe(12)
    wrapper.unmount()
    Reflect.deleteProperty(document, 'fullscreenElement')
    Reflect.deleteProperty(document, 'exitFullscreen')
  })

  it('wheel selects immediately, captures the draft label and commits exactly once with boundary shortcuts', async () => {
    const wrapper = await compactFixture()
    const video = wrapper.get<HTMLVideoElement>('video')
    video.element.currentTime = 2
    await video.trigger('timeupdate')
    await wheel(wrapper, 100)
    await key('+', { shiftKey: true })
    const store = useVideoStore()
    const draftId = store.draftSegment?.id
    await key('+')
    await wheel(wrapper, 100)
    expect(store.draftSegment).toMatchObject({ id: draftId, label: 'outside', startTime: 2 })
    expect(wrapper.get('.compact-mark-button').attributes('aria-label')).toContain('outside')
    expect(wrapper.get('[role="combobox"]').text()).toContain('inside')
    video.element.currentTime = 7
    await video.trigger('timeupdate')
    let resolve!: (value: AxiosResponse<unknown>) => void
    apiMocks.post.mockReturnValueOnce(
      new Promise<AxiosResponse<unknown>>((res) => {
        resolve = res
      })
    )
    await key('-', { code: 'NumpadSubtract' })
    await key('-')
    await wrapper.get('.compact-mark-button').trigger('click')
    expect(apiMocks.post).toHaveBeenCalledTimes(1)
    expect(store.draftSegment).toMatchObject({ label: 'outside', startTime: 2, endTime: 7 })
    resolve(
      apiResponse({
        created: [
          {
            segment: {
              id: 999,
              videoId: 8,
              labelId: 1,
              labelName: 'outside',
              startTime: 2,
              endTime: 7
            }
          }
        ],
        updated: [],
        deleted: []
      })
    )
    await flushPromises()
    expect(store.draftSegment).toBeNull()
    expect(store.segments.find((segment) => segment.id === 999)).toMatchObject({
      label: 'outside',
      startTime: 2,
      endTime: 7
    })
    wrapper.unmount()
  })

  it('normalizes wheel direction, wrapping, trackpads and zoom exclusions', async () => {
    const wrapper = await compactFixture()
    const selection = () => wrapper.get('[role="combobox"]').text()
    await wheel(wrapper, -1, { deltaMode: 2 })
    expect(selection()).toContain('inside')
    await wheel(wrapper, 3, { deltaMode: 1 })
    expect(selection()).toContain('outside')
    for (let i = 0; i < 3; i++) await wheel(wrapper, 10)
    expect(selection()).toContain('outside')
    await wheel(wrapper, 10)
    expect(selection()).toContain('inside')
    expect((await wheel(wrapper, 100, { ctrlKey: true })).defaultPrevented).toBe(false)
    expect((await wheel(wrapper, 100, { metaKey: true })).defaultPrevented).toBe(false)
    await wrapper.get('[role="combobox"]').trigger('wheel', { deltaY: 100 })
    expect(selection()).toContain('outside')
    await wrapper.get('.fullscreen-toggle').trigger('click')
    expect((await wheel(wrapper, 100)).defaultPrevented).toBe(false)
    wrapper.unmount()
  })

  it.each([{ labels: [] }, { labels: ['outside'] }])(
    'handles an empty or single label list: %j',
    async ({ labels }) => {
      const wrapper = await compactFixture(labels)
      await wheel(wrapper, 100)
      await wheel(wrapper, -100)
      expect(wrapper.get('[role="combobox"]').text()).toContain(
        labels.length ? 'outside' : 'Label auswählen'
      )
      expect(useVideoStore().draftSegment).toBeNull()
      wrapper.unmount()
    }
  )

  it('supports focused selector arrows, direct options and numpad without confirmation', async () => {
    const wrapper = await compactFixture()
    // Attach for document-level event propagation and real focus semantics.
    document.body.appendChild(wrapper.element)
    await key('o')
    const selector = wrapper.get('[role="combobox"]').element
    expect(document.activeElement).toBe(selector)
    await key('ArrowDown', {}, selector)
    await key('Add', { code: 'NumpadAdd' }, selector)
    expect(useVideoStore().draftSegment?.label).toBe('outside')
    await wrapper.findAll('[role="option"]')[1].trigger('click')
    expect(useVideoStore().draftSegment?.label).toBe('outside')
    await key('Enter', {}, selector)
    expect(wrapper.find('[role="listbox"]').exists()).toBe(false)
    await key('Escape', {}, selector)
    expect(useVideoStore().draftSegment).toBeNull()
    wrapper.unmount()
    if (wrapper.element instanceof HTMLElement) wrapper.element.remove()
  })

  it('ignores composition, modifiers, repeated keys and unrelated text inputs', async () => {
    const wrapper = await compactFixture()
    await wheel(wrapper, 100)
    for (const init of [
      { ctrlKey: true },
      { metaKey: true },
      { altKey: true },
      { isComposing: true },
      { repeat: true }
    ])
      await key('+', init)
    const input = document.createElement('input')
    document.body.appendChild(input)
    await key('+', {}, input)
    input.remove()
    expect(useVideoStore().draftSegment).toBeNull()
    await key('-')
    expect(apiMocks.post).not.toHaveBeenCalled()
    await key('+')
    await key('-', { repeat: true })
    expect(apiMocks.post).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('retains a failed draft and obeys mutation locks', async () => {
    const wrapper = await compactFixture()
    await wheel(wrapper, 100)
    await key('+')
    const video = wrapper.get<HTMLVideoElement>('video')
    video.element.currentTime = 5
    await video.trigger('timeupdate')
    apiMocks.post.mockRejectedValueOnce(new Error('save failed'))
    await key('-')
    expect(useVideoStore().draftSegment?.label).toBe('outside')
    expect(wrapper.find('.alert-success').exists()).toBe(false)
    wrapper.unmount()
    const locked = await compactFixture()
    await locked.get('.fullscreen-toggle').trigger('click')
    await selectVideoFromDropdown(locked, 'segment-validated.mp4')
    await locked.get('.fullscreen-toggle').trigger('click')
    await wheel(locked, 100)
    expect(locked.get('.compact-mark-button').attributes('disabled')).toBeDefined()
    await key('+')
    expect(useVideoStore().draftSegment).toBeNull()
    locked.unmount()
  })

  it('falls back on rejected fullscreen and restores scroll and listeners on exit/unmount', async () => {
    const remove = vi.spyOn(document, 'removeEventListener')
    const original = document.body.style.overflow
    document.body.style.overflow = 'scroll'
    const request = vi.fn().mockRejectedValue(new Error('denied'))
    Object.defineProperty(HTMLElement.prototype, 'requestFullscreen', {
      configurable: true,
      value: request
    })
    const wrapper = await compactFixture()
    expect(request).toHaveBeenCalledOnce()
    expect(document.fullscreenElement).toBeFalsy()
    expect(wrapper.get('.video-container').classes()).toContain('compact-fullscreen')
    expect(document.body.style.overflow).toBe('hidden')
    await key('Escape')
    expect(document.body.style.overflow).toBe('scroll')
    await key('f')
    wrapper.unmount()
    expect(document.body.style.overflow).toBe('scroll')
    expect(remove.mock.calls.some(([name]) => name === 'keydown')).toBe(true)
    expect(remove.mock.calls.some(([name]) => name === 'fullscreenchange')).toBe(true)
    document.body.style.overflow = original
    Reflect.deleteProperty(HTMLElement.prototype, 'requestFullscreen')
    remove.mockRestore()
  })

  it('blocks segment mutations while validation has not responded', async () => {
    const wrapper = mountComponent()
    await flushPromises()
    await selectVideoFromDropdown(wrapper, 'ready-for-reporting.mp4')
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    let finish!: (value: AxiosResponse<unknown>) => void
    apiMocks.post.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    await requireDefined(findButtonByText(wrapper, 'Alle Segmente validieren'), 'Validate').trigger(
      'click'
    )
    await flushPromises()
    expect(apiMocks.post).toHaveBeenCalledWith(
      'media/videos/8/segments/validate-bulk/',
      expect.anything()
    )
    expect(
      requireDefined(findButtonByText(wrapper, 'Segmentänderungen speichern'), 'Save').attributes(
        'disabled'
      )
    ).toBeDefined()
    expect(
      requireDefined(findButtonByText(wrapper, 'KI neu berechnen'), 'KI rerun').attributes(
        'disabled'
      )
    ).toBeDefined()
    finish(apiResponse({ status: 'completed', segmentAnnotationStatus: 'validated' }))
    await flushPromises()
    wrapper.unmount()
  })

  it('keeps saved reviews distinct from a failed rebuild and exposes provenance repair', async () => {
    const wrapper = mountComponent()
    try {
      await flushPromises()
      await selectVideoFromDropdown(wrapper, 'cleanup-failed.mp4')
      vi.spyOn(window, 'confirm').mockReturnValue(true)
      apiMocks.post.mockRejectedValueOnce({ response: { data: {
        updated_count: 40, message: 'Bulk validation completed. 40 segments updated.',
        segment_annotation_status: 'cleanup_failed'
      } } })
      await requireDefined(findButtonByText(wrapper, 'Validierung erneut starten'), 'Validate').trigger('click')
      await flushPromises()
      expect(wrapper.text()).toContain('Segmentprüfung gespeichert (40 Segmente)')
      expect(wrapper.text()).not.toContain('Validierung fehlgeschlagen: Bulk validation completed')
      await wrapper.get('[data-test="repair-transfer-media-button"]').trigger('click')
      const panel = wrapper.get('[data-test="provenance-repair"]')
      const video = wrapper.get('video').element as HTMLVideoElement
      const pause = vi.spyOn(video, 'pause').mockImplementation(() => {})
      apiMocks.post.mockImplementationOnce(() => {
        expect(pause).toHaveBeenCalledOnce()
        return Promise.reject(Object.assign(new Error('Active media lease'), {
          isAxiosError: true, response: { status: 409, data: {
            code: 'active_media_operation', error: 'Active media lease'
          } }
        }))
      })
      await panel.findAll('button')[0].trigger('click')
      await flushPromises()
      expect(pause).toHaveBeenCalledOnce()
      expect(panel.text()).toContain('Aktiver Medienzugriff')
    } finally {
      wrapper.unmount()
    }
  })

  it('shows validation progress before dispatch and hides stale errors on retry', async () => {
    const wrapper = mountComponent()
    try {
      await flushPromises()
      await selectVideoFromDropdown(wrapper, 'cleanup-failed.mp4')
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
      const validate = () =>
        requireDefined(findButtonByText(wrapper, 'Validierung erneut starten'), 'Validate').trigger(
          'click'
        )

      await validate()
      expect(apiMocks.post).not.toHaveBeenCalled()
      expect(wrapper.find('[data-test="segment-validation-waiting"]').exists()).toBe(false)

      confirm.mockReturnValue(true)
      apiMocks.post.mockRejectedValueOnce(new Error('validation request failed'))
      await validate()
      await flushPromises()
      expect(wrapper.text()).toContain('Validierung fehlgeschlagen: validation request failed')
      expect(wrapper.find('[data-test="segment-cleanup-failed"]').exists()).toBe(true)

      let reject!: (error: Error) => void
      apiMocks.post.mockImplementationOnce(() => {
        expect(wrapper.find('[data-test="segment-validation-waiting"]').exists()).toBe(true)
        expect(wrapper.find('[data-test="segment-cleanup-failed"]').exists()).toBe(false)
        expect(wrapper.text()).not.toContain('validation request failed')
        return new Promise((_resolve, rejectRequest) => {
          reject = rejectRequest
        })
      })
      await validate()
      await flushPromises()
      expect(wrapper.find('[data-test="segment-validation-waiting"]').exists()).toBe(true)
      reject(new Error('retry failed'))
      await flushPromises()
      expect(wrapper.find('[data-test="segment-validation-waiting"]').exists()).toBe(false)
      expect(wrapper.text()).toContain('Validierung fehlgeschlagen: retry failed')
    } finally {
      wrapper.unmount()
    }
  })

  it('undoes only confirmed deletes, retries failed restores and clears history across videos', async () => {
    const wrapper = mountComponent()
    try {
      await flushPromises()
      await selectVideoFromDropdown(wrapper, 'ready-for-reporting.mp4')
      const store = useVideoStore()
      const segment = { id: 801, videoID: 8, label: 'outside', labelID: 1, startTime: 5, endTime: 7, avgConfidence: 1 }
      const remove = () => { wrapper.getComponent(Timeline).vm.$emit('segment-delete', segment); }
      const undo = () => { wrapper.getComponent(Timeline).vm.$emit('undo-delete'); }
      let finishDelete!: (result: boolean) => void
      const deletion = vi.spyOn(store, 'deleteSegment').mockResolvedValue(true)
      deletion.mockImplementationOnce(() => new Promise((resolve) => { finishDelete = resolve }))
      const create = vi.spyOn(store, 'createSegment').mockResolvedValue(segment)
      remove()
      undo()
      finishDelete(false)
      await flushPromises()
      undo()
      expect(create).not.toHaveBeenCalled()

      remove()
      await flushPromises()
      create.mockResolvedValueOnce(null)
      undo()
      undo()
      await flushPromises()
      expect(create).toHaveBeenCalledTimes(1)
      expect(wrapper.text()).toContain('Segment konnte nicht erstellt werden.')
      expect(wrapper.text()).not.toContain('Löschung rückgängig gemacht')
      undo()
      await flushPromises()
      expect(create).toHaveBeenLastCalledWith(8, 'outside', 5, 7)
      expect(wrapper.text()).toContain('Löschung rückgängig gemacht')
      undo()
      expect(create).toHaveBeenCalledTimes(2)

      remove()
      await flushPromises()
      deletion.mockImplementationOnce(() => new Promise((resolve) => { finishDelete = resolve }))
      remove()
      await selectVideoFromDropdown(wrapper, 'already-segment-validated.mp4')
      await selectVideoFromDropdown(wrapper, 'ready-for-reporting.mp4')
      finishDelete(true)
      await flushPromises()
      undo()
      expect(create).toHaveBeenCalledTimes(2)
    } finally {
      wrapper.unmount()
    }
  })

  it('preserves validation after a failed paste or a late paste from another video', async () => {
    const wrapper = mountComponent()
    await flushPromises()
    await selectVideoFromDropdown(wrapper, 'ready-for-reporting.mp4')
    const store = useVideoStore()
    const create = vi.spyOn(store, 'createSegment').mockResolvedValueOnce(null)
    const paste = () => {
      wrapper.getComponent(Timeline).vm.$emit('segment-create', {
        label: 'outside', start: 5, end: 7
      })
    }
    const blacken = () => wrapper.get('[data-test="blacken-outside-segments-button"]')
    paste()
    await flushPromises()
    expect(wrapper.text()).toContain('Segment konnte nicht erstellt werden.')
    expect(blacken().attributes('disabled')).toBeUndefined()
    let finish!: (value: Awaited<ReturnType<typeof store.createSegment>>) => void
    create.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    paste()
    await selectVideoFromDropdown(wrapper, 'already-segment-validated.mp4')
    finish({ id: 801, videoID: 8, label: 'outside', labelID: 1, startTime: 5, endTime: 7, avgConfidence: 1 })
    await flushPromises()
    expect(blacken().attributes('disabled')).toBeUndefined()
    expect(wrapper.text()).not.toContain('Segment erstellt:')
    wrapper.unmount()
  })

  it('discards edits only from the active source and reports a failed reload', async () => {
    const wrapper = mountComponent()
    await flushPromises()
    await selectVideoFromDropdown(wrapper, 'ready-for-reporting.mp4')
    const discard = requireDefined(findButtonByText(wrapper, 'Änderungen verwerfen'), 'Discard')
    apiMocks.get.mockClear()
    apiMocks.get.mockRejectedValueOnce(new Error('reload failed'))
    await discard.trigger('click')
    await flushPromises()
    expect(apiMocks.get).toHaveBeenCalledWith(
      'media/videos/8/segments/',
      expect.objectContaining({ params: { source_kind: 'manual' } })
    )
    expect(wrapper.text()).toContain('Fehler beim Laden der Videosegmente.')
    expect(wrapper.text()).not.toContain('Lokale Änderungen verworfen')
    wrapper.unmount()
  })

  it('does not replace the next video timeline after a delayed prediction import', async () => {
    const wrapper = mountComponent()
    await flushPromises()
    await selectVideoFromDropdown(wrapper, 'ready-for-reporting.mp4')
    await wrapper.get('select.source-select').setValue('prediction')
    await flushPromises()
    let finish!: (value: AxiosResponse<unknown>) => void
    apiMocks.post.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    await requireDefined(findButtonByText(wrapper, 'Als manuelle Segmente übernehmen'), 'Import')
      .trigger('click')
    await selectVideoFromDropdown(wrapper, 'already-segment-validated.mp4')
    const reload = vi.spyOn(useVideoStore(), 'fetchAllSegments')
    finish(apiResponse({}))
    await flushPromises()
    expect(reload).not.toHaveBeenCalled()
    expect(wrapper.text()).not.toContain('als separater Korrektur-Track übernommen')
    wrapper.unmount()
  })

  it('keeps delayed KI submission bound to its original video', async () => {
    const wrapper = mountComponent()
    await flushPromises()
    await selectVideoFromDropdown(wrapper, 'ready-for-reporting.mp4')
    const videoStore = useVideoStore()
    let finish!: (value: Awaited<ReturnType<typeof videoStore.rerunPredictionSegments>>) => void
    const rerun = vi.spyOn(videoStore, 'rerunPredictionSegments').mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    const history = vi.spyOn(videoStore, 'fetchPredictionProcessingHistory')
    const model = videoStore.predictionModels.at(0)
    if (!model) throw new Error('Missing prediction model fixture')
    await requireDefined(findButtonByText(wrapper, 'KI neu berechnen'), 'KI rerun').trigger('click')
    await flushPromises()
    expect(rerun).toHaveBeenCalledWith(8, expect.anything())
    expect(
      requireDefined(findButtonByText(wrapper, 'Segmentänderungen speichern'), 'Save').attributes(
        'disabled'
      )
    ).toBeDefined()
    await selectVideoFromDropdown(wrapper, 'already-segment-validated.mp4')
    finish({
      success: true,
      status: 'queued',
      queued: true,
      pending: false,
      videoId: 8,
      modelMeta: model,
      job: { taskId: 'task-a', historyId: 81, mode: 'prediction', queue: 'inference' },
      deletedPredictionSegments: 0,
      predictionSegmentsCount: 0
    })
    await flushPromises()
    expect(history).not.toHaveBeenCalled()
    expect(wrapper.text()).not.toContain('KI-Vorhersagen neu berechnet')
    wrapper.unmount()
  })

  it('starts FPS normalization automatically before loading segments', async () => {
    fpsNormalizationStateFactory = () => ({ status: 'required', fps: 60, maxFps: 50 })
    apiMocks.post.mockResolvedValueOnce(apiResponse({ status: 'queued', fps: 60, max_fps: 50 }))

    const wrapper = mountComponent()
    await flushPromises()
    await selectVideoFromDropdown(wrapper, 'ready-for-reporting.mp4')

    expect(apiMocks.post).toHaveBeenCalledWith('media/videos/8/segments/normalize-fps/', {})
    expect(wrapper.text()).toContain('wird automatisch auf maximal 50 fps normalisiert')
    expect(wrapper.find('[data-cy="label-select"]').attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })

  it('reuses normalization FPS while loading metadata and segments once', async () => {
    const wrapper = mountComponent()
    await flushPromises()
    apiMocks.get.mockClear()

    await selectVideoFromDropdown(wrapper, 'ready-for-reporting.mp4')

    const urls = apiMocks.get.mock.calls.map(([url]) => String(url))
    expect(urls.filter((url) => url === 'media/videos/8/metadata/')).toHaveLength(1)
    expect(urls.filter((url) => url === 'media/videos/8/fps/')).toHaveLength(0)
    expect(urls.filter((url) => url === 'media/videos/8/segments/')).toHaveLength(1)
    expect(urls.filter((url) => url === 'media/videos/8/segments/validation-status/')).toHaveLength(
      1
    )
    expect(urls.filter((url) => url.includes('/details/'))).toHaveLength(0)
    wrapper.unmount()
  })

  it('loads one timeline for a direct video link and for the next selection', async () => {
    routerMocks.query = { video: '8' }
    const wrapper = mountComponent()
    await flushPromises()

    const urls = apiMocks.get.mock.calls.map(([url]) => String(url))
    expect(urls.filter((url) => url === 'media/videos/8/metadata/')).toHaveLength(1)
    expect(urls.filter((url) => url === 'media/videos/8/segments/')).toHaveLength(1)
    expect(urls.filter((url) => url === 'media/videos/8/segments/normalize-fps/')).toHaveLength(1)
    expect(wrapper.findAllComponents({ name: 'Timeline' })).toHaveLength(1)
    expect(wrapper.find('.simple-timeline-track').exists()).toBe(false)

    apiMocks.get.mockClear()
    await selectVideoFromDropdown(wrapper, 'already-segment-validated.mp4')
    const nextUrls = apiMocks.get.mock.calls.map(([url]) => String(url))
    expect(nextUrls.filter((url) => url === 'media/videos/10/metadata/')).toHaveLength(1)
    expect(nextUrls.filter((url) => url === 'media/videos/10/segments/')).toHaveLength(1)
    expect(wrapper.findAllComponents({ name: 'Timeline' })).toHaveLength(1)
    wrapper.unmount()
  })

  it.each([
    ['validationStatus', 'cleanup_failed'],
    ['validation_status', 'cleanup_failed'],
    ['validationStatus', 'validated']
  ])('keeps a queued expansion pending despite stale failure (%s, %s)', async (field, finalStatus) => {
    vi.useFakeTimers()
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
    const wrapper = mountComponent()
    try {
      await flushPromises()
      await selectVideoFromDropdown(wrapper, 'cleanup-failed.mp4')
      vi.spyOn(window, 'confirm').mockReturnValue(true)
      apiMocks.post.mockResolvedValueOnce(apiResponse({
        [field]: 'annotation_expansion_queued',
        segment_annotation_status: 'cleanup_failed'
      }))
      await requireDefined(findButtonByText(wrapper, 'Validierung erneut starten'), 'Validate').trigger('click')
      await flushPromises()
      await vi.advanceTimersByTimeAsync(5000)
      await flushPromises()
      expect(wrapper.find('[data-test="segment-validation-waiting"]').exists()).toBe(true)
      expect(wrapper.find('[data-test="segment-cleanup-failed"]').exists()).toBe(false)

      mediaVideosFactory = () => baseMediaVideos().map((video) => video.id === 16 ? {
        ...video,
        segmentAnnotationStatus: finalStatus,
        postValidationRebuild: finalStatus === 'validated' ? undefined :
          { id: 99, status: 'failed', details: 'new rebuild failure' }
      } : video)
      await vi.advanceTimersByTimeAsync(5000)
      await flushPromises()
      expect(wrapper.find('[data-test="segment-validation-waiting"]').exists()).toBe(false)
      expect(wrapper.text()).toContain(finalStatus === 'validated' ?
        'Segmentvalidierung abgeschlossen.' : 'Segmentvalidierung fehlgeschlagen: new rebuild failure')
    } finally {
      wrapper.unmount()
      vi.useRealTimers()
    }
  })

  it('describes required cleanup without claiming a failed check', async () => {
    mediaVideosFactory = () => baseMediaVideos().map((video) => video.id === 16 ? {
      ...video, segmentAnnotationStatus: 'cleanup_required', postValidationRebuild: undefined
    } : video)
    const wrapper = mountComponent()
    try {
      await flushPromises()
      await selectVideoFromDropdown(wrapper, 'cleanup-failed.mp4')
      expect(wrapper.text()).toContain('Die Prüfung der Außerhalb-Frames steht noch aus.')
      expect(wrapper.text()).not.toContain('Die Prüfung der Außerhalb-Frames ist fehlgeschlagen.')
    } finally {
      wrapper.unmount()
    }
  })

  it('shares one cancellable cleanup poll across pending videos', async () => {
    vi.useFakeTimers()
    try {
      mediaVideosFactory = () =>
        baseMediaVideos().map((video) =>
          video.id === 16
            ? {
                ...video,
                segmentAnnotationStatus: 'cleanup_running'
              }
            : video
        )

      const wrapper = mountComponent()
      await flushPromises()
      const mediaListCalls = () =>
        apiMocks.get.mock.calls.filter(([url]) => url === 'media/videos/').length
      const labelCalls = () =>
        apiMocks.get.mock.calls.filter(([url]) => url === 'media/videos/labels/list/').length

      expect(mediaListCalls()).toBe(1)
      expect(labelCalls()).toBe(1)

      await vi.advanceTimersByTimeAsync(5000)
      await flushPromises()
      expect(mediaListCalls()).toBe(2)
      expect(labelCalls()).toBe(1)

      wrapper.unmount()
      await vi.advanceTimersByTimeAsync(5000)
      await flushPromises()
      expect(mediaListCalls()).toBe(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows explicit readiness text and enlarged status-bar classes in the video dropdown', async () => {
    const wrapper = mountComponent()
    await flushPromises()

    await openVideoDropdown(wrapper)

    const items = wrapper.findAll('.video-dropdown-item')
    expect(items).toHaveLength(6)
    expect(items[0].classes()).toContain('video-dropdown-item-pending')
    expect(items[1].classes()).toContain('video-dropdown-item-ready')
    expect(items[2].classes()).toContain('video-dropdown-item-validated')
    expect(items[3].classes()).toContain('video-dropdown-item-cleanup')
    expect(items[4].classes()).toContain('video-dropdown-item-pending')
    expect(items[5].classes()).toContain('video-dropdown-item-unusable')
    expect(items[0].text()).toContain('Zurück zu Schritt 1 - Anonymisierung validieren')
    expect(items[1].text()).toContain('Video startklar für Dokumentation!')
    expect(items[2].text()).toContain('Video bereits validiert')
    expect(items[2].text()).toContain('Vorannotation von: oidc:reviewer-previous')
    expect(items[3].text()).toContain('Segmentvalidierung läuft')
    expect(items[4].text()).toContain('Segmentvalidierung prüfen')
    expect(items[5].text()).toContain('Noch nicht nutzbar: Anonymisierung läuft')
    expect(wrapper.find('.video-dropdown-status-badge i').exists()).toBe(false)

    const filterButtons = wrapper.findAll('.video-dropdown-filter-button')
    expect(filterButtons.map((button) => button.text())).toEqual([
      'Alle (6)',
      'Nutzbar (5)',
      'Anonymisierung prüfen (1)',
      'Bereit (1)',
      'Validierung läuft (1)',
      'Validierung prüfen (1)',
      'Segmentvalidiert (1)',
      'Nicht nutzbar (1)'
    ])
    expect(filterButtons[0].classes()).toContain('active')

    expectVisibleVideos(wrapper, [
      'needs-validation.mp4',
      'ready-for-reporting.mp4',
      'already-segment-validated.mp4',
      'cleanup-running.mp4',
      'cleanup-failed.mp4',
      'still-processing.mp4'
    ])
    const itemTexts = getDropdownItems(wrapper).map((item) => item.text())
    expect(itemTexts.some((text) => text.includes('Center A'))).toBe(true)
    expect(itemTexts.some((text) => text.includes('Center B'))).toBe(true)
    expect(itemTexts.some((text) => text.includes('Center C'))).toBe(true)
    expectDropdownItemState(
      wrapper,
      'needs-validation.mp4',
      'video-dropdown-item-pending',
      'badge-pending',
      'Zurück zu Schritt 1 - Anonymisierung validieren'
    )
    expectDropdownItemState(
      wrapper,
      'ready-for-reporting.mp4',
      'video-dropdown-item-ready',
      'badge-ready',
      'Video startklar für Dokumentation!'
    )
    expectDropdownItemState(
      wrapper,
      'already-segment-validated.mp4',
      'video-dropdown-item-validated',
      'badge-validated',
      'Video bereits validiert'
    )
    expectDropdownItemState(
      wrapper,
      'cleanup-running.mp4',
      'video-dropdown-item-cleanup',
      'badge-cleanup',
      'Segmentvalidierung läuft'
    )
    expectDropdownItemState(
      wrapper,
      'cleanup-failed.mp4',
      'video-dropdown-item-pending',
      'badge-pending',
      'Segmentvalidierung prüfen'
    )
    expectDropdownItemState(
      wrapper,
      'still-processing.mp4',
      'video-dropdown-item-unusable',
      'badge-unusable',
      'Noch nicht nutzbar: Anonymisierung läuft'
    )

    await chooseDropdownFilter(wrapper, 'Nutzbar')
    expectVisibleVideos(wrapper, [
      'needs-validation.mp4',
      'ready-for-reporting.mp4',
      'already-segment-validated.mp4',
      'cleanup-running.mp4',
      'cleanup-failed.mp4'
    ])
    expect(wrapper.text()).not.toContain('still-processing.mp4')
    expectDropdownItemState(
      wrapper,
      'needs-validation.mp4',
      'video-dropdown-item-pending',
      'badge-pending',
      'Zurück zu Schritt 1 - Anonymisierung validieren'
    )
    expectDropdownItemState(
      wrapper,
      'ready-for-reporting.mp4',
      'video-dropdown-item-ready',
      'badge-ready',
      'Video startklar für Dokumentation!'
    )
    expectDropdownItemState(
      wrapper,
      'already-segment-validated.mp4',
      'video-dropdown-item-validated',
      'badge-validated',
      'Video bereits validiert'
    )
    expectDropdownItemState(
      wrapper,
      'cleanup-running.mp4',
      'video-dropdown-item-cleanup',
      'badge-cleanup',
      'Segmentvalidierung läuft'
    )
    expectDropdownItemState(
      wrapper,
      'cleanup-failed.mp4',
      'video-dropdown-item-pending',
      'badge-pending',
      'Segmentvalidierung prüfen'
    )

    await chooseDropdownFilter(wrapper, 'Anonymisierung prüfen')
    expectVisibleVideos(wrapper, ['needs-validation.mp4'])
    expectDropdownItemState(
      wrapper,
      'needs-validation.mp4',
      'video-dropdown-item-pending',
      'badge-pending',
      'Zurück zu Schritt 1 - Anonymisierung validieren'
    )

    await chooseDropdownFilter(wrapper, 'Bereit')
    expectVisibleVideos(wrapper, ['ready-for-reporting.mp4'])
    expectDropdownItemState(
      wrapper,
      'ready-for-reporting.mp4',
      'video-dropdown-item-ready',
      'badge-ready',
      'Video startklar für Dokumentation!'
    )

    await chooseDropdownFilter(wrapper, 'Validierung läuft')
    expectVisibleVideos(wrapper, ['cleanup-running.mp4'])
    expectDropdownItemState(
      wrapper,
      'cleanup-running.mp4',
      'video-dropdown-item-cleanup',
      'badge-cleanup',
      'Segmentvalidierung läuft'
    )

    await chooseDropdownFilter(wrapper, 'Validierung prüfen')
    expectVisibleVideos(wrapper, ['cleanup-failed.mp4'])
    expectDropdownItemState(
      wrapper,
      'cleanup-failed.mp4',
      'video-dropdown-item-pending',
      'badge-pending',
      'Segmentvalidierung prüfen'
    )

    await chooseDropdownFilter(wrapper, 'Segmentvalidiert')
    expectVisibleVideos(wrapper, ['already-segment-validated.mp4'])
    expectDropdownItemState(
      wrapper,
      'already-segment-validated.mp4',
      'video-dropdown-item-validated',
      'badge-validated',
      'Video bereits validiert'
    )
    expect(getDropdownItems(wrapper)[0].classes()).not.toContain('video-dropdown-item-ready')

    await chooseDropdownFilter(wrapper, 'Nicht nutzbar')
    expectVisibleVideos(wrapper, ['still-processing.mp4'])

    const filteredItems = wrapper.findAll('.video-dropdown-item')
    expect(filteredItems).toHaveLength(1)
    expect(filteredItems[0].text()).toContain('still-processing.mp4')

    await filteredItems[0].trigger('click')
    await flushPromises()

    expect(routerMocks.replace).toHaveBeenLastCalledWith({ query: { video: 12 } })
    expect(wrapper.text()).toContain('Dieses Video ist noch nicht für die Segmentansicht nutzbar')
    expect(wrapper.text()).not.toContain('Video löschen?')
  })

  it('does not let a segment edit override bypass pending anonymization approval', async () => {
    routerMocks.query = { editSegments: '1' }
    mediaVideosFactory = () => baseMediaVideos().map((video) =>
      video.id === 6 ? { ...video, segmentAnnotationsValidated: true } : video
    )
    const wrapper = mountComponent()
    await flushPromises()
    await selectVideoFromDropdown(wrapper, 'needs-validation.mp4')
    expect(wrapper.get('[data-cy="label-select"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-test="blacken-outside-segments-button"]').attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })

  it('keeps processed videos pending anonymization validation viewable but not mutable', async () => {
    const wrapper = mountComponent()
    await flushPromises()

    await selectVideoFromDropdown(wrapper, 'needs-validation.mp4')

    expect(routerMocks.replace).toHaveBeenLastCalledWith({ query: { video: 6 } })
    const player = wrapper.find('[data-cy="video-player"]')
    expect(player.exists()).toBe(true)
    expect(player.attributes('crossorigin')).toBe('use-credentials')
    expect(wrapper.text()).not.toContain('Video löschen?')
    expect(wrapper.text()).not.toContain('Alle Segmente validieren')

    const saveButton = findButtonByText(wrapper, 'Segmentänderungen speichern')
    const rerunButton = findButtonByText(wrapper, 'KI neu berechnen')
    expect(saveButton?.attributes('disabled')).toBeDefined()
    expect(rerunButton?.attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-cy="label-select"]').attributes('disabled')).toBeDefined()
  })

  it('keeps cleanup-running segment validation non-final and non-mutable', async () => {
    const wrapper = mountComponent()
    await flushPromises()

    await selectVideoFromDropdown(wrapper, 'cleanup-running.mp4')

    expect(routerMocks.replace).toHaveBeenLastCalledWith({ query: { video: 14 } })
    expect(wrapper.text()).toContain('Außerhalb-Frames werden geschwärzt')
    expect(wrapper.find('[data-test="segment-cleanup-processing"]').exists()).toBe(true)
    expect(findButtonByText(wrapper, 'Alle Segmente validieren')).toBeUndefined()
    expect(wrapper.text()).not.toContain('Video bereits validiert')
    expect(
      findButtonByText(wrapper, 'Segmentänderungen speichern')?.attributes('disabled')
    ).toBeDefined()
    expect(findButtonByText(wrapper, 'KI neu berechnen')?.attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-cy="label-select"]').attributes('disabled')).toBeDefined()
  })

  it('allows the blackening dispatch to be retried while backend status is pending', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    apiMocks.post.mockResolvedValueOnce(
      apiResponse({
        status: 'already_queued',
        outside_segment_count: 1,
        post_processing_job: { status: 'already_queued' }
      })
    )
    const wrapper = mountComponent()
    try {
      await flushPromises()
      await selectVideoFromDropdown(wrapper, 'cleanup-running.mp4')

      const button = wrapper.find('[data-test="blacken-outside-segments-button"]')
      expect(button.attributes('disabled')).toBeUndefined()
      await button.trigger('click')
      await flushPromises()

      expect(apiMocks.post).toHaveBeenCalledWith('media/videos/14/segments/blacken-outside/', {
        onlyValidated: true
      })
      expect(wrapper.text()).toContain('läuft bereits')
    } finally {
      wrapper.unmount()
    }
  })

  it('polls queued manual outside blackening and surfaces async failure details', async () => {
    vi.useFakeTimers()
    let mediaVideoRequests = 0
    mediaVideosFactory = () => {
      mediaVideoRequests += 1
      const videos = baseMediaVideos()
      if (mediaVideoRequests <= 1) return videos
      return videos.map((video) =>
        video.id === 16
          ? {
              ...video,
              segmentAnnotationStatus: 'cleanup_failed',
              postValidationRebuild: {
                status: 'failed',
                details: 'async frame failure'
              }
            }
          : video
      )
    }
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    apiMocks.post.mockResolvedValueOnce(
      apiResponse({
        status: 'queued',
        outside_segment_count: 1,
        post_processing_job: {
          status: 'queued'
        }
      })
    )

    const wrapper = mountComponent()
    try {
      await flushPromises()
      await selectVideoFromDropdown(wrapper, 'cleanup-failed.mp4')

      const button = wrapper.find('[data-test="blacken-outside-segments-button"]')
      expect(button.attributes('disabled')).toBeUndefined()
      await button.trigger('click')
      await flushPromises()
      await vi.advanceTimersByTimeAsync(5000)
      await flushPromises()

      expect(apiMocks.post).toHaveBeenCalledWith('media/videos/16/segments/blacken-outside/', {
        onlyValidated: true
      })
      expect(wrapper.text()).toContain('Segmentvalidierung fehlgeschlagen: async frame failure')
    } finally {
      wrapper.unmount()
      vi.useRealTimers()
    }
  })

  it('keeps segment-validated videos read-only until the same-user edit override is active', async () => {
    const readOnlyWrapper = mountComponent()
    await flushPromises()

    await selectVideoFromDropdown(readOnlyWrapper, 'already-segment-validated.mp4')

    expect(readOnlyWrapper.text()).toContain('Video bereits validiert')
    expect(findButtonByText(readOnlyWrapper, 'Segmente bearbeiten')).toBeTruthy()
    expect(
      findButtonByText(readOnlyWrapper, 'Segmentänderungen speichern')?.attributes('disabled')
    ).toBeDefined()
    expect(
      findButtonByText(readOnlyWrapper, 'KI neu berechnen')?.attributes('disabled')
    ).toBeDefined()

    routerMocks.query = { editSegments: '1' }
    const overrideWrapper = mountComponent()
    await flushPromises()

    await selectVideoFromDropdown(overrideWrapper, 'already-segment-validated.mp4')

    expect(overrideWrapper.text()).toContain('Segmentbearbeitung aktiv')
    expect(
      findButtonByText(overrideWrapper, 'Segmentänderungen speichern')?.attributes('disabled')
    ).toBeUndefined()
    expect(
      findButtonByText(overrideWrapper, 'KI neu berechnen')?.attributes('disabled')
    ).toBeUndefined()
  })

  it('allows another annotator override to edit and validate a segment-validated video', async () => {
    localStorage.setItem(
      `lxAnnotate.annotationPrincipalOverride.v1:${encodeURIComponent('oidc:kc-user-7')}:${encodeURIComponent('video:10')}`,
      'oidc:reviewer-new'
    )
    localStorage.setItem(
      `lxAnnotate.annotationPrincipalOverride.v1:${encodeURIComponent('annotator')}:${encodeURIComponent('video:10')}`,
      'oidc:reviewer-new'
    )
    const wrapper = mountComponent()
    await flushPromises()

    await selectVideoFromDropdown(wrapper, 'already-segment-validated.mp4')

    expect(wrapper.text()).toContain('Aktiver Annotator: oidc:reviewer-new (Override)')
    expect(
      findButtonByText(wrapper, 'Segmentänderungen speichern')?.attributes('disabled')
    ).toBeUndefined()
    expect(
      findButtonByText(wrapper, 'Annotation validieren')?.attributes('disabled')
    ).toBeUndefined()
  })

  it('opens and navigates the label overlay with keyboard shortcuts', async () => {
    videoLabelsFactory = () => [
      { id: 1, name: 'outside', color: '#111111' },
      { id: 2, name: 'polyp', color: '#222222' }
    ]
    const wrapper = mountComponent()
    await flushPromises()
    await selectVideoFromDropdown(wrapper, 'ready-for-reporting.mp4')

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', cancelable: true }))
    await flushPromises()

    expect(wrapper.find('.label-overlay').exists()).toBe(true)
    expect(wrapper.findAll('.label-overlay-item')).toHaveLength(2)
    expect(
      wrapper.findAll('.label-overlay-item').every((item) => !item.classes().includes('active'))
    ).toBe(true)

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', cancelable: true }))
    await flushPromises()
    expect(wrapper.findAll('.label-overlay-item')[0].classes()).toContain('active')

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', cancelable: true }))
    await flushPromises()
    expect(wrapper.findAll('.label-overlay-item')[1].classes()).toContain('active')

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }))
    await flushPromises()
    expect(wrapper.find('.label-overlay').exists()).toBe(false)

    wrapper.unmount()
  })

  it('does not trigger global label shortcuts while typing in the video search', async () => {
    videoLabelsFactory = () => [{ id: 1, name: 'outside', color: '#111111' }]
    const wrapper = mountComponent()
    await flushPromises()
    await selectVideoFromDropdown(wrapper, 'ready-for-reporting.mp4')
    await openVideoDropdown(wrapper)

    const searchInput = wrapper.find<HTMLInputElement>('.video-dropdown-search-input')
    await searchInput.trigger('keydown', { key: 'o' })
    await flushPromises()

    expect(wrapper.find('.label-overlay').exists()).toBe(false)
    expect(wrapper.find('.video-dropdown-menu').exists()).toBe(true)

    wrapper.unmount()
  })

  it('disables repeated finish clicks and preserves a replacement marking after a late save', async () => {
    videoLabelsFactory = () => [{ id: 1, name: 'outside', color: '#111111' }]
    const wrapper = mountComponent()
    await flushPromises()
    await selectVideoFromDropdown(wrapper, 'ready-for-reporting.mp4')
    const store = useVideoStore()
    await wrapper.get('[data-cy="label-select"]').setValue('outside')
    await wrapper.get('[data-cy="start-label-button"]').trigger('click')
    const video = wrapper.get<HTMLVideoElement>('video')
    video.element.currentTime = 5
    await video.trigger('timeupdate')
    let resolve!: (value: AxiosResponse<unknown>) => void
    apiMocks.post.mockReturnValueOnce(
      new Promise<AxiosResponse<unknown>>((res) => {
        resolve = res
      })
    )
    const finish = wrapper.get('[data-cy="finish-label-button"]')
    await finish.trigger('click')
    expect(finish.attributes('disabled')).toBeDefined()
    await finish.trigger('click')
    expect(apiMocks.post).toHaveBeenCalledTimes(1)
    store.cancelDraft()
    store.startDraft('outside', 10)
    const replacementId = store.draftSegment?.id
    resolve(
      apiResponse({
        created: [
          {
            segment: {
              id: 999,
              videoId: store.currentVideo?.id,
              labelId: 1,
              labelName: 'outside',
              startTime: 0,
              endTime: 5,
              startFrameNumber: 0,
              endFrameNumber: 125
            }
          }
        ],
        updated: [],
        deleted: []
      })
    )
    await flushPromises()
    expect(store.draftSegment?.id).toBe(replacementId)
    expect(wrapper.get('[data-cy="finish-label-button"]').attributes('disabled')).toBeUndefined()
    wrapper.unmount()
  })

  it('explains an incomplete draft without showing a successful save', async () => {
    videoLabelsFactory = () => [{ id: 1, name: 'outside', color: '#111111' }]
    const wrapper = mountComponent()
    await flushPromises()
    await selectVideoFromDropdown(wrapper, 'ready-for-reporting.mp4')
    await wrapper.get('[data-cy="label-select"]').setValue('outside')
    await wrapper.get('[data-cy="start-label-button"]').trigger('click')
    const save = requireDefined(
      wrapper.findAll('button').find((button) => button.text() === 'Segmentänderungen speichern'),
      'Save button'
    )
    await save.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain(
      'Bitte zuerst die Label-Markierung abschließen oder abbrechen.'
    )
    expect(wrapper.text()).not.toContain('Segment-Änderungen gespeichert')
    expect(apiMocks.post).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('starts and cancels a segment draft through the documented keyboard workflow', async () => {
    videoLabelsFactory = () => [{ id: 1, name: 'outside', color: '#111111' }]
    const wrapper = mountComponent()
    await flushPromises()
    await selectVideoFromDropdown(wrapper, 'ready-for-reporting.mp4')

    const videoStore = useVideoStore()
    const startDraft = vi.spyOn(videoStore, 'startDraft')
    const cancelDraft = vi.spyOn(videoStore, 'cancelDraft')
    await wrapper.find<HTMLSelectElement>('[data-cy="label-select"]').setValue('outside')

    document.dispatchEvent(new KeyboardEvent('keydown', { key: '+', cancelable: true }))
    await flushPromises()

    expect(startDraft).toHaveBeenCalledOnce()
    expect(startDraft).toHaveBeenCalledWith('outside', 0)
    expect(videoStore.draftSegment).toMatchObject({
      label: 'outside',
      startTime: 0,
      endTime: null
    })
    expect(wrapper.find('[data-cy="finish-label-button"]').exists()).toBe(true)

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
    await flushPromises()

    expect(cancelDraft).toHaveBeenCalledOnce()
    expect(videoStore.draftSegment).toBeNull()
    expect(wrapper.find('[data-cy="start-label-button"]').exists()).toBe(true)

    wrapper.unmount()
  })
})
