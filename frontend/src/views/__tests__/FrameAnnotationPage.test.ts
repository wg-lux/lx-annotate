import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { reactive } from 'vue'

import type {
  AnnotationInformationSource,
  AnnotationTask,
  AnnotationTaskMode,
  FrameFileType
} from '@/stores/annotationQueue'
import FrameAnnotation from '../FrameAnnotation.vue'
import AnnotationLabelSelector from '@/components/AnnotationLabelSelector.vue'

enableAutoUnmount(afterEach)

interface QueueStore {
  selectedLabelGroupId: string | null
  taskMode: AnnotationTaskMode
  targetLabelName: string
  filterLabelName: string | null
  allowRandomFallback: boolean
  informationSource: AnnotationInformationSource
  frameFileType: FrameFileType
  aiDatasetId: string | null
  aiDatasetName: string | null
  aiDatasetType: string | null
  annotatorPrincipal: string | null
  taskQueue: AnnotationTask[]
  taskQuerySignature: string
  setSelectedLabelGroupId: Mock
  setTaskMode: Mock
  setTargetLabelName: Mock
  setFilterLabelName: Mock
  setAllowRandomFallback: Mock
  setInformationSource: Mock
  setFrameFileType: Mock
  setAiDataset: Mock
  setAnnotatorPrincipal: Mock
  clearQueue: Mock
  fetchBatch: Mock
  popNextTask: Mock
}

const hoisted = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  queueStore: {} as QueueStore,
  fetchAiDatasetOptions: vi.fn(),
  createObjectURL: vi.fn(),
  revokeObjectURL: vi.fn(),
  canOverrideAnnotationPrincipal: true
}))

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function requireLastPostCall(): { url: unknown; payload: Record<string, unknown> } {
  const calls: unknown = hoisted.post.mock.calls
  if (!Array.isArray(calls) || calls.length === 0) {
    throw new Error('Expected an HTTP POST call.')
  }
  const lastCall: unknown = calls.at(-1)
  if (!Array.isArray(lastCall) || !isRecord(lastCall[1])) {
    throw new Error('Expected the last HTTP POST call to contain an object payload.')
  }
  return { url: lastCall[0], payload: lastCall[1] }
}

vi.mock('uuid', () => ({
  v7: () => 'uuid-annotation-1'
}))

vi.mock('@/api/axiosInstance', () => ({
  default: {
    get: hoisted.get,
    post: hoisted.post
  },
  r: (path: string) => path
}))

vi.mock('@/stores/annotationQueue', () => ({
  useAnnotationQueueStore: () => hoisted.queueStore
}))

vi.mock('@/api/aiDatasetApi', () => ({
  fetchAiDatasetOptions: hoisted.fetchAiDatasetOptions
}))

vi.mock('@/stores/auth_kc', () => ({
  useAuthKcStore: () => ({
    user: {
      sub: 'kc-user-7',
      username: 'annotator',
      canOverrideAnnotationPrincipal: hoisted.canOverrideAnnotationPrincipal
    }
  })
}))

function buildQueueStore(overrides: Partial<QueueStore> = {}) {
  const nextTasks: Array<AnnotationTask | null> = [
    {
      id: 'task-1',
      data: {
        frameId: 101,
        videoId: 55,
        frameNumber: 5000,
        relativePath: 'frames/frame_005000.jpg',
        datasetSelectionLabelId: 11,
        datasetSelectionLabelName: 'Polyp',
        datasetSelectionSource: 'segments',
        datasetBucket: 'positive',
        imageUrl: '/api/media/videos/1/frames/101/decoded-stream/?file_type=processed',
        existingExternalId: 'external-101',
        annotationMode: 'multilabel',
        labelOptions: [
          { id: 11, name: 'Polyp' },
          { id: 12, name: 'Bleeding' }
        ],
        manualAnnotations: [
          {
            labelId: 12,
            labelName: 'Bleeding',
            value: false,
            externalAnnotationId: 'existing-bleeding'
          }
        ],
        predictionAnnotations: [
          {
            labelId: 11,
            labelName: 'Polyp',
            value: true,
            floatValue: 0.91,
            modelMetaId: 5
          }
        ],
        suggestedLabelIds: [11]
      }
    },
    null
  ]

  const store = reactive<QueueStore>({
    selectedLabelGroupId: '3',
    taskMode: 'random',
    targetLabelName: 'Polyp',
    filterLabelName: null,
    allowRandomFallback: true,
    informationSource: 'frame_annotation_frontend',
    frameFileType: 'auto',
    aiDatasetId: null,
    aiDatasetName: null,
    aiDatasetType: null,
    annotatorPrincipal: null,
    taskQueue: [],
    taskQuerySignature: 'random|Polyp||frame_annotation_frontend|auto|1',
    setSelectedLabelGroupId: vi.fn(),
    setTaskMode: vi.fn(),
    setTargetLabelName: vi.fn(),
    setFilterLabelName: vi.fn(),
    setAllowRandomFallback: vi.fn(),
    setInformationSource: vi.fn(),
    setFrameFileType: vi.fn(),
    setAiDataset: vi.fn(),
    setAnnotatorPrincipal: vi.fn(),
    clearQueue: vi.fn(),
    fetchBatch: vi.fn().mockResolvedValue(undefined),
    popNextTask: vi.fn(() => nextTasks.shift() ?? null),
    ...overrides
  })

  store.setSelectedLabelGroupId = vi.fn((groupId: string | null) => {
    store.selectedLabelGroupId = groupId && groupId.trim() ? groupId : null
  })
  store.setTaskMode = vi.fn((mode: string) => {
    store.taskMode = mode === 'filtered' ? 'filtered' : 'random'
  })
  store.setTargetLabelName = vi.fn((label: string | null) => {
    store.targetLabelName = label?.trim() ?? ''
  })
  store.setFilterLabelName = vi.fn((label: string | null) => {
    store.filterLabelName = label && label.trim() ? label.trim() : null
  })
  store.setAllowRandomFallback = vi.fn((enabled: boolean) => {
    store.allowRandomFallback = enabled
  })
  store.setInformationSource = vi.fn((source: string | null) => {
    const normalizedSource = source?.trim()
    store.informationSource =
      normalizedSource === 'frame_annotation_frontend' ||
      normalizedSource === 'human_annotation' ||
      normalizedSource === 'lx_anonymizer_evaluation'
        ? normalizedSource
        : 'manual_annotation'
  })
  store.setFrameFileType = vi.fn((fileType: string | null) => {
    store.frameFileType = fileType === 'raw' || fileType === 'processed' ? fileType : 'auto'
    store.taskQuerySignature = `random|Polyp||${store.informationSource}|${store.frameFileType}|1`
  })
  store.setAiDataset = vi.fn(
    (
      datasetName: string | null,
      datasetType: string | null,
      datasetId: number | string | null = null
    ) => {
      store.aiDatasetId =
        datasetId !== null && String(datasetId).trim() ? String(datasetId).trim() : null
      store.aiDatasetName = datasetName?.trim() || null
      store.aiDatasetType = datasetType?.trim() || null
    }
  )
  store.setAnnotatorPrincipal = vi.fn((principal: string | null) => {
    store.annotatorPrincipal = principal?.trim() || null
  })

  return store
}

function mountFrameAnnotation() {
  return mount(FrameAnnotation, {
    global: {
      stubs: {
        AnnotationLabelSelector: true,
        RouterLink: {
          props: ['to'],
          template: '<a :data-to="typeof to === \'string\' ? to : JSON.stringify(to)"><slot /></a>'
        }
      }
    }
  })
}

async function markFrameLoaded(wrapper: ReturnType<typeof mountFrameAnnotation>): Promise<void> {
  await flushPromises()
  await wrapper.get('img[alt="Zu annotierender Frame"]').trigger('load')
}

async function expectTextEventually(
  wrapper: ReturnType<typeof mountFrameAnnotation>,
  text: string
) {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    await flushPromises()
    if (wrapper.text().includes(text)) {
      return
    }
  }
  expect(wrapper.text()).toContain(text)
}

function installGetMock(
  options: {
    streamStatus?: number
    streamBody?: Blob
    streamContentType?: string
    retryAfter?: string
    boxResults?: Array<Record<string, unknown>>
  } = {}
) {
  const {
    streamStatus = 200,
    streamBody = new Blob(['frame'], { type: options.streamContentType ?? 'image/jpeg' }),
    streamContentType = 'image/jpeg'
  } = options

  hoisted.get.mockImplementation((url: string) => {
    if (url === 'media/videos/label-sets/list/') {
      return Promise.resolve({
        data: {
          results: [
            { id: 3, name: 'Upper GI', version: 1, labelCount: 2 },
            { id: 4, name: 'Lower GI', version: 2, labelCount: 4 }
          ]
        }
      })
    }
    if (url === 'media/annotations/frames/boxes/') {
      return Promise.resolve({ data: { results: options.boxResults ?? [] } })
    }
    if (url.startsWith('/media/frame-') || url.includes('/decoded-stream/')) {
      return Promise.resolve({
        status: streamStatus,
        data: streamBody,
        headers: {
          'content-type': streamContentType,
          ...(options.retryAfter ? { 'retry-after': options.retryAfter } : {})
        }
      })
    }
    return Promise.resolve({ data: { results: [] } })
  })
}

describe('FrameAnnotation route', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    hoisted.canOverrideAnnotationPrincipal = true
    let objectUrlCounter = 0
    hoisted.createObjectURL.mockImplementation(() => {
      objectUrlCounter += 1
      return `blob:frame-${String(objectUrlCounter)}`
    })
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: hoisted.createObjectURL
    })
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: hoisted.revokeObjectURL
    })
    localStorage.clear()
    window.history.pushState({}, '', '/frame-annotation')
    hoisted.fetchAiDatasetOptions.mockResolvedValue([
      {
        id: 7,
        value: 'Dataset A',
        label: 'Dataset A',
        datasetType: 'image',
        aiModelType: 'image_multilabel_classification',
        isActive: true,
        nameCount: 1
      },
      {
        id: 9,
        value: 'PHI Dataset',
        label: 'PHI Dataset',
        datasetType: 'image',
        aiModelType: 'phi_region_detector',
        isActive: true,
        nameCount: 1
      }
    ])
    hoisted.queueStore = buildQueueStore()
    installGetMock()
  })

  it.each(['array', 'results', 'labels', 'labelSets', 'label_sets', 'groups', 'empty', 'invalid'])(
    'preserves label-list filtering and wrapper precedence for %s',
    async (shape) => {
      // Arrange
      const rows = [null, false, 'invalid', { id: 3, name: 'Upper GI' }]
      const data =
        shape === 'array'
          ? rows
          : shape === 'invalid'
            ? null
            : shape === 'empty'
              ? { results: [], labels: rows }
              : { results: false, [shape]: rows, groups: shape === 'groups' ? rows : [] }
      hoisted.get.mockResolvedValueOnce({ data })
      // Act
      const wrapper = mountFrameAnnotation()
      await flushPromises()
      // Assert
      expect(
        wrapper.findAll('#label-group-id option').map((option) => option.attributes('value'))
      ).toEqual(shape === 'empty' || shape === 'invalid' ? [] : ['', '3'])
    }
  )

  it('keeps the label dropdown and blocks a target outside its group', async () => {
    hoisted.queueStore = buildQueueStore({ targetLabelName: 'cold_snare', taskQueue: [] })
    hoisted.get.mockResolvedValue({
      data: {
        results: [{ id: 3, name: 'Upper GI', version: 1, labels: [{ id: 11, name: 'Polyp' }] }]
      }
    })
    const wrapper = mountFrameAnnotation()
    await flushPromises()
    expect(wrapper.get('#target-label-name').element.tagName).toBe('SELECT')
    expect(wrapper.text()).toContain('Das Ziellabel gehört nicht zur gewählten Label-Gruppe')
    expect(hoisted.queueStore.fetchBatch).not.toHaveBeenCalled()
    expect(wrapper.get('#target-label-name').text()).toContain('Polyp')
  })

  it('loads label groups and submits multilabel frame annotations through the route API', async () => {
    hoisted.post.mockResolvedValue({ data: { ok: true } })

    const wrapper = mountFrameAnnotation()
    await flushPromises()
    await markFrameLoaded(wrapper)

    expect(hoisted.get).toHaveBeenCalledWith('media/videos/label-sets/list/')
    expect(hoisted.fetchAiDatasetOptions).toHaveBeenCalledTimes(1)
    expect(hoisted.queueStore.fetchBatch).toHaveBeenCalledWith(10)
    expect(wrapper.get('[data-test="frame-number-badge"]').text()).toContain('Frame 5000')
    expect(wrapper.get('[data-test="frame-id-badge"]').text()).toContain('Frame-ID 101')
    expect(wrapper.get('[data-test="video-id-badge"]').text()).toContain('Video-ID 55')
    expect(wrapper.get('[data-test="dataset-selection-badge"]').text()).toContain('Polyp')
    expect(wrapper.text()).toContain('Polyp')
    expect(wrapper.text()).toContain('Bleeding')
    expect(wrapper.text()).toContain('KI 91%')

    await wrapper.get('button.btn-success').trigger('click')
    await flushPromises()

    expect(hoisted.post).toHaveBeenCalledWith('media/annotations/frames/bulk-upsert/', {
      videoId: 55,
      annotations: [
        {
          frameId: 101,
          labelId: 11,
          value: true,
          floatValue: null,
          informationSourceName: 'frame_annotation_frontend',
          annotator: 'oidc:kc-user-7',
          externalAnnotationId: 'external-101:11',
          modelMetaId: null
        },
        {
          frameId: 101,
          labelId: 12,
          value: false,
          floatValue: null,
          informationSourceName: 'frame_annotation_frontend',
          annotator: 'oidc:kc-user-7',
          externalAnnotationId: 'existing-bleeding',
          modelMetaId: null
        }
      ]
    })
    expect(hoisted.queueStore.popNextTask).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('Keine Annotationsaufgaben verfügbar.')
  })

  it('renders study display names but writes original task IDs and preserves historical labels', async () => {
    hoisted.post.mockResolvedValue({ data: { ok: true } })
    const wrapper = mountFrameAnnotation()
    await flushPromises()
    await markFrameLoaded(wrapper)
    wrapper.findComponent(AnnotationLabelSelector).vm.$emit('catalog', {
      studyCohortId: 7, locked: true,
      labels: [{ id: 999, name: 'Polyp', displayName: 'Lesion', color: '#123456' }], scopes: []
    })
    await flushPromises()
    expect(wrapper.get('[data-test="historical-label"]').text()).toContain('Bleeding')
    expect(wrapper.get('.label-grid').text()).toContain('Lesion')
    await wrapper.get('button.btn-success').trigger('click')
    await flushPromises()
    expect(requireLastPostCall().payload).toMatchObject({ studyCohortId: 7, annotations: [{ labelId: 11, value: true }] })
    expect(requireLastPostCall().payload.annotations).toHaveLength(1)
  })

  it('reloads the same study without replacing the current task when its target leaves the whitelist', async () => {
    const wrapper = mountFrameAnnotation()
    await flushPromises()
    const selector = wrapper.findComponent(AnnotationLabelSelector)
    selector.vm.$emit('catalog', {
      studyCohortId: 7, locked: true,
      labels: [{ id: 11, name: 'Polyp', displayName: 'Lesion', color: null }], scopes: []
    })
    await flushPromises()
    const loads = hoisted.queueStore.popNextTask.mock.calls.length
    hoisted.queueStore.setTargetLabelName.mockImplementation((name: string) => {
      hoisted.queueStore.targetLabelName = name
      hoisted.queueStore.taskQuerySignature = `target:${name}`
    })
    selector.vm.$emit('catalog', {
      studyCohortId: 7, locked: true,
      labels: [{ id: 12, name: 'Bleeding', displayName: 'Blood', color: null }], scopes: []
    })
    await flushPromises()
    expect(hoisted.queueStore.targetLabelName).toBe('')
    expect(hoisted.queueStore.popNextTask).toHaveBeenCalledTimes(loads)
    expect(wrapper.get('.label-grid').text()).toContain('Blood')
  })

  it('uses configured locked-study labels even when the old label group is disjoint', async () => {
    hoisted.post.mockResolvedValue({ data: { ok: true } })
    const wrapper = mountFrameAnnotation()
    await flushPromises()
    await markFrameLoaded(wrapper)
    wrapper.findComponent(AnnotationLabelSelector).vm.$emit('catalog', {
      studyCohortId: 7, locked: true,
      labels: [{ id: 20, name: 'water_jet', displayName: 'Water jet', color: null }], scopes: []
    })
    await flushPromises()
    expect(wrapper.get('.label-grid').text()).toContain('Water jet')
    expect(wrapper.get('#label-group-id').attributes('disabled')).toBeDefined()
    expect(wrapper.get('#target-label-name').text()).toContain('Water jet')
    await wrapper.get('#frame-label-20').setValue(true)
    await wrapper.get('button.btn-success').trigger('click')
    await flushPromises()
    expect(requireLastPostCall().payload).toMatchObject({ studyCohortId: 7, annotations: [{ labelId: 20, value: true }] })
  })

  it('never submits unseen label IDs or false annotations outside the selected expertise scope', async () => {
    hoisted.post.mockResolvedValue({ data: { ok: true } })
    const wrapper = mountFrameAnnotation()
    await flushPromises()
    await markFrameLoaded(wrapper)
    const selector = wrapper.findComponent(AnnotationLabelSelector)
    selector.vm.$emit('catalog', {
      studyCohortId: 7, locked: true,
      labels: [{ id: 11, name: 'Polyp', displayName: 'Lesion', color: null }, { id: 12, name: 'Bleeding', displayName: 'Blood', color: null }],
      scopes: [{ name: 'expert', displayName: 'Expert', labels: ['Bleeding'] }]
    })
    await flushPromises()
    selector.vm.$emit('update:scope', 'expert')
    await flushPromises()
    expect(wrapper.find('#frame-label-11').exists()).toBe(false)
    await wrapper.get('#frame-label-12').setValue(true)
    await wrapper.get('button.btn-success').trigger('click')
    await flushPromises()
    expect(requireLastPostCall().payload.annotations).toEqual([
      expect.objectContaining({ labelId: 12, value: true })
    ])
  })

  it('clears an incompatible study target when returning to the legacy unscoped group', async () => {
    const wrapper = mountFrameAnnotation()
    await flushPromises()
    const selector = wrapper.findComponent(AnnotationLabelSelector)
    selector.vm.$emit('catalog', {
      studyCohortId: 7, locked: true,
      labels: [{ id: 20, name: 'water_jet', displayName: 'Water jet', color: null }], scopes: []
    })
    await flushPromises()
    hoisted.queueStore.setTargetLabelName('water_jet')
    selector.vm.$emit('catalog', null)
    await flushPromises()
    expect(hoisted.queueStore.targetLabelName).toBe('')
    expect(wrapper.get('#label-group-id').attributes('disabled')).toBeUndefined()
    expect(wrapper.get('#target-label-name').text()).not.toContain('Water jet')
  })

  it('keeps the screen usable but refuses an empty locked label selection', async () => {
    const wrapper = mountFrameAnnotation()
    await flushPromises()
    await markFrameLoaded(wrapper)
    wrapper.findComponent(AnnotationLabelSelector).vm.$emit('catalog', {
      studyCohortId: 7, locked: true, labels: [], scopes: []
    })
    await flushPromises()
    await wrapper.get('button.btn-success').trigger('click')
    expect(hoisted.post).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('aktuelle Label-Auswahl sind keine Labels verfügbar')
    expect(wrapper.find('[data-test="frame-id-badge"]').exists()).toBe(true)
  })

  it('keeps the task open and allows retry after an explicitly uncommitted retryable write', async () => {
    hoisted.post.mockRejectedValueOnce({
      isAxiosError: true,
      response: {
        data: {
          status: 'error',
          error: 'Frame annotation storage is temporarily unavailable.',
          code: 'frame_annotation_write_temporarily_unavailable',
          retryable: true,
          writeCommitted: false
        }
      }
    })

    const wrapper = mountFrameAnnotation()
    await flushPromises()
    await markFrameLoaded(wrapper)
    await wrapper.get('button.btn-success').trigger('click')
    await flushPromises()

    expect(hoisted.queueStore.popNextTask).toHaveBeenCalledTimes(1)
    expect(wrapper.get('[data-test="frame-id-badge"]').text()).toContain('Frame-ID 101')
    expect(wrapper.get('[role="alert"]').text()).toContain('Es wurden keine Daten gespeichert')
    expect(wrapper.get('button.btn-success').attributes('disabled')).toBeUndefined()
  })

  it('keeps the task open and blocks retry after a non-retryable write conflict', async () => {
    hoisted.post.mockRejectedValueOnce({
      isAxiosError: true,
      response: {
        data: {
          status: 'error',
          error: 'Frame annotations conflict with persisted data.',
          code: 'frame_annotation_write_conflict',
          retryable: false,
          writeCommitted: false
        }
      }
    })

    const wrapper = mountFrameAnnotation()
    await flushPromises()
    await markFrameLoaded(wrapper)
    await wrapper.get('button.btn-success').trigger('click')
    await flushPromises()

    expect(hoisted.queueStore.popNextTask).toHaveBeenCalledTimes(1)
    expect(wrapper.get('[data-test="frame-id-badge"]').text()).toContain('Frame-ID 101')
    expect(wrapper.get('[role="alert"]').text()).toContain('erneutes Speichern ist')
    expect(wrapper.get('button.btn-success').attributes('disabled')).toBeDefined()
  })

  it('blocks retry when the server does not provide an unambiguous commit status', async () => {
    hoisted.post.mockRejectedValueOnce({
      isAxiosError: true,
      response: {
        data: {
          error: 'Proxy response did not include the write contract.'
        }
      }
    })

    const wrapper = mountFrameAnnotation()
    await flushPromises()
    await markFrameLoaded(wrapper)
    await wrapper.get('button.btn-success').trigger('click')
    await flushPromises()

    expect(hoisted.queueStore.popNextTask).toHaveBeenCalledTimes(1)
    expect(wrapper.get('[data-test="frame-id-badge"]').text()).toContain('Frame-ID 101')
    expect(wrapper.get('[role="alert"]').text()).toContain(
      'Speicherstatus der Annotation ist unklar'
    )
    expect(wrapper.get('button.btn-success').attributes('disabled')).toBeDefined()
  })

  it('uses the probed frame blob directly as the image source', async () => {
    const frameBlob = new Blob(['frame'], { type: 'image/jpeg' })
    installGetMock({ streamBody: frameBlob })

    const wrapper = mountFrameAnnotation()
    await flushPromises()
    await markFrameLoaded(wrapper)

    expect(hoisted.createObjectURL).toHaveBeenCalledWith(frameBlob)
    expect(wrapper.get('[data-test="frame-box-stage"] img').attributes('src')).toBe('blob:frame-1')
    expect(
      hoisted.get.mock.calls.filter(
        ([url]) => url === '/api/media/videos/1/frames/101/decoded-stream/?file_type=processed'
      )
    ).toHaveLength(1)

    wrapper.unmount()

    expect(hoisted.revokeObjectURL).toHaveBeenCalledWith('blob:frame-1')
  })

  it('serializes frame requests and reuses the sequential prefetch for the next task', async () => {
    const store = buildQueueStore()
    const firstTask = store.popNextTask() as unknown as AnnotationTask | null
    if (!firstTask) {
      throw new Error('Expected the first frame task fixture.')
    }
    const secondTask: AnnotationTask = {
      ...firstTask,
      id: 'task-2',
      data: {
        ...firstTask.data,
        frameId: 202,
        frameNumber: 5001,
        imageUrl: '/api/media/videos/1/frames/202/decoded-stream/?file_type=processed'
      }
    }
    store.taskQueue = [secondTask]
    store.popNextTask
      .mockReset()
      .mockImplementationOnce(() => firstTask)
      .mockImplementationOnce(() => {
        store.taskQueue = []
        return secondTask
      })
    hoisted.queueStore = store
    hoisted.post.mockResolvedValue({ data: { ok: true } })

    let resolveFirstFrame!: (value: object) => void
    let resolveSecondFrame!: (value: object) => void
    const firstFrameResponse = new Promise<object>((resolve) => {
      resolveFirstFrame = resolve
    })
    const secondFrameResponse = new Promise<object>((resolve) => {
      resolveSecondFrame = resolve
    })
    let activeFrameRequests = 0
    let maximumActiveFrameRequests = 0
    const frameRequestUrls: string[] = []
    hoisted.get.mockImplementation((url: string) => {
      if (url === 'media/videos/label-sets/list/') {
        return Promise.resolve({ data: { results: [{ id: 3, name: 'Upper GI', version: 1 }] } })
      }
      if (url === 'media/annotations/frames/boxes/') {
        return Promise.resolve({ data: { results: [] } })
      }
      if (url === firstTask.data.imageUrl || url === secondTask.data.imageUrl) {
        frameRequestUrls.push(url)
        activeFrameRequests += 1
        maximumActiveFrameRequests = Math.max(maximumActiveFrameRequests, activeFrameRequests)
        const response = url === firstTask.data.imageUrl ? firstFrameResponse : secondFrameResponse
        return response.finally(() => {
          activeFrameRequests -= 1
        })
      }
      return Promise.resolve({ data: { results: [] } })
    })

    const wrapper = mountFrameAnnotation()
    await flushPromises()

    expect(frameRequestUrls).toEqual([
      '/api/media/videos/1/frames/101/decoded-stream/?file_type=processed'
    ])
    resolveFirstFrame({
      status: 200,
      data: new Blob(['first-frame'], { type: 'image/jpeg' }),
      headers: { 'content-type': 'image/jpeg' }
    })
    await flushPromises()

    expect(frameRequestUrls).toEqual([
      '/api/media/videos/1/frames/101/decoded-stream/?file_type=processed',
      '/api/media/videos/1/frames/202/decoded-stream/?file_type=processed'
    ])
    await markFrameLoaded(wrapper)
    await wrapper.get('[data-test="exclude-dataset-button"]').trigger('click')
    await flushPromises()

    expect(frameRequestUrls).toEqual([
      '/api/media/videos/1/frames/101/decoded-stream/?file_type=processed',
      '/api/media/videos/1/frames/202/decoded-stream/?file_type=processed'
    ])
    resolveSecondFrame({
      status: 200,
      data: new Blob(['second-frame'], { type: 'image/jpeg' }),
      headers: { 'content-type': 'image/jpeg' }
    })
    await flushPromises()

    expect(maximumActiveFrameRequests).toBe(1)
    expect(wrapper.get('[data-test="frame-number-badge"]').text()).toContain('Frame 5001')
  })

  it('keeps label submission disabled until the frame is rendered', async () => {
    const wrapper = mountFrameAnnotation()
    await flushPromises()

    expect(wrapper.get('button.btn-success').attributes('disabled')).toBeDefined()

    await markFrameLoaded(wrapper)

    expect(wrapper.get('button.btn-success').attributes('disabled')).toBeUndefined()
  })

  it('honors Retry-After when decoded frame capacity is saturated', async () => {
    vi.useFakeTimers()
    try {
      installGetMock({
        streamStatus: 429,
        streamBody: new Blob(
          [JSON.stringify({ status: 'frame_decode_throttled', retry_after_seconds: 2 })],
          { type: 'application/json' }
        ),
        streamContentType: 'application/json',
        retryAfter: '2'
      })

      mountFrameAnnotation()
      await flushPromises()
      const streamCallCount = () =>
        hoisted.get.mock.calls.filter(
          ([url]) => url === '/api/media/videos/1/frames/101/decoded-stream/?file_type=processed'
        ).length

      expect(streamCallCount()).toBe(1)
      await vi.advanceTimersByTimeAsync(1999)
      expect(streamCallCount()).toBe(1)
      await vi.advanceTimersByTimeAsync(1)
      await flushPromises()
      expect(streamCallCount()).toBe(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps secondary queue selectors collapsed by default', async () => {
    const wrapper = mountFrameAnnotation()
    await flushPromises()

    expect(wrapper.find('[data-test="frame-ai-dataset-select"]').exists()).toBe(false)
    expect(wrapper.find('#task-mode').exists()).toBe(false)
    expect(wrapper.find('#frame-file-type').exists()).toBe(false)
    expect(wrapper.find('#information-source').exists()).toBe(false)
    expect(wrapper.find('#label-group-id').exists()).toBe(true)
    expect(wrapper.find('#target-label-name').exists()).toBe(true)

    await wrapper.get('[data-test="advanced-queue-settings-toggle"]').trigger('click')

    expect(wrapper.find('[data-test="frame-ai-dataset-select"]').exists()).toBe(true)
    expect(wrapper.find('#task-mode').exists()).toBe(true)
    expect(wrapper.find('#frame-file-type').exists()).toBe(true)
    expect(wrapper.find('#information-source').exists()).toBe(true)
  })

  it('loads one initial task when the first label group is auto-selected', async () => {
    hoisted.queueStore = buildQueueStore({ selectedLabelGroupId: null })

    mountFrameAnnotation()
    await flushPromises()

    expect(hoisted.queueStore.setSelectedLabelGroupId).toHaveBeenCalledWith('4')
    expect(hoisted.queueStore.fetchBatch).toHaveBeenCalledTimes(1)
    expect(hoisted.queueStore.popNextTask).toHaveBeenCalledTimes(1)
  })

  it('includes the selected ai dataset id when saving frame labels', async () => {
    hoisted.queueStore = buildQueueStore({
      aiDatasetId: '7',
      aiDatasetName: 'Dataset A',
      aiDatasetType: 'image'
    })
    hoisted.post.mockResolvedValue({ data: { ok: true } })

    const wrapper = mountFrameAnnotation()
    await flushPromises()
    await markFrameLoaded(wrapper)

    await wrapper.get('[data-test="positive-example-button"]').trigger('click')
    await flushPromises()

    expect(hoisted.post).toHaveBeenCalledWith(
      'media/annotations/frames/bulk-upsert/',
      expect.objectContaining({
        videoId: 55,
        aiDatasetId: 7
      })
    )
  })

  it('skips the current task via the frame-annotation route endpoint', async () => {
    hoisted.post.mockResolvedValue({ data: { ok: true } })

    const wrapper = mountFrameAnnotation()
    await flushPromises()
    await markFrameLoaded(wrapper)

    await wrapper.get('[data-test="exclude-dataset-button"]').trigger('click')
    await flushPromises()

    expect(hoisted.post).toHaveBeenCalledWith('media/annotations/frames/skip/', {
      frameId: 101,
      videoId: 55,
      annotator: 'oidc:kc-user-7',
      informationSourceName: 'frame_annotation_frontend'
    })
  })

  it('restarts the frame annotation queue with an override annotator and can revert it', async () => {
    const wrapper = mountFrameAnnotation()
    await flushPromises()

    expect(hoisted.queueStore.setAnnotatorPrincipal).toHaveBeenLastCalledWith('oidc:kc-user-7')

    await wrapper.get('[data-test="annotator-override-input"]').setValue('reviewer-two')
    await wrapper.get('[data-test="annotator-override-apply"]').trigger('click')
    await flushPromises()

    expect(hoisted.queueStore.setAnnotatorPrincipal).toHaveBeenLastCalledWith('reviewer-two')
    expect(hoisted.queueStore.clearQueue).toHaveBeenCalled()
    expect(hoisted.queueStore.fetchBatch).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('Aktiver Annotator: reviewer-two (Override)')

    await wrapper.get('[data-test="annotator-override-revert"]').trigger('click')
    await flushPromises()

    expect(hoisted.queueStore.setAnnotatorPrincipal).toHaveBeenLastCalledWith('oidc:kc-user-7')
    expect(wrapper.text()).toContain('Aktiver Annotator: oidc:kc-user-7')
  })

  it('keeps the authenticated annotator identity read-only without override privileges', async () => {
    hoisted.canOverrideAnnotationPrincipal = false

    const wrapper = mountFrameAnnotation()
    await flushPromises()

    expect(wrapper.find('[data-test="annotator-override-input"]').exists()).toBe(false)
    expect(wrapper.get('[data-test="annotator-identity-readonly"]').text()).toContain(
      'Servergebundene Identität: oidc:kc-user-7'
    )
    expect(hoisted.queueStore.setAnnotatorPrincipal).toHaveBeenLastCalledWith('oidc:kc-user-7')
  })

  it('lets the user switch the active dataset queue on the frame screen', async () => {
    const wrapper = mountFrameAnnotation()
    await flushPromises()

    await wrapper.get('[data-test="advanced-queue-settings-toggle"]').trigger('click')

    await wrapper.get('[data-test="frame-ai-dataset-select"]').setValue('9')
    await flushPromises()

    expect(hoisted.queueStore.setAiDataset).toHaveBeenCalledWith('PHI Dataset', 'image', 9)
    expect(wrapper.text()).toContain('Aktive KI-Datensatz-Warteschlange: PHI Dataset (image)')
    expect(wrapper.text()).toContain('ID 9')
    expect(wrapper.text()).toContain(
      'Patienteninformationen-Datensätze verwenden nur Frames aus Videos mit vorhandenem Rohmaterial.'
    )
  })

  it('lets the user switch the decoded frame source', async () => {
    const wrapper = mountFrameAnnotation()
    await flushPromises()

    await wrapper.get('[data-test="advanced-queue-settings-toggle"]').trigger('click')

    await wrapper.get('#frame-file-type').setValue('processed')
    await flushPromises()

    expect(hoisted.queueStore.setFrameFileType).toHaveBeenCalledWith('processed')
    expect(hoisted.queueStore.clearQueue).toHaveBeenCalled()
  })

  it('shows a visible extraction status while the backend reports pending frame extraction', async () => {
    installGetMock({
      streamStatus: 202,
      streamBody: new Blob([JSON.stringify({ status: 'frame_extraction_pending' })], {
        type: 'application/json'
      }),
      streamContentType: 'application/json'
    })

    const wrapper = mountFrameAnnotation()
    await flushPromises()

    expect(wrapper.get('[data-test="frame-image-status"]').text()).toContain('Frame wird geladen')
  })

  it('shows decoded frame stream failures from the backend payload', async () => {
    installGetMock({
      streamStatus: 409,
      streamBody: new Blob(
        [JSON.stringify({ status: 'frame_decode_failed', error: 'decode failed' })],
        {
          type: 'application/json'
        }
      ),
      streamContentType: 'application/json'
    })

    const wrapper = mountFrameAnnotation()

    await expectTextEventually(wrapper, 'Frame konnte nicht dekodiert werden: decode failed')
  })

  it('offers a manual retry when frame loading fails', async () => {
    installGetMock({
      streamStatus: 500,
      streamBody: new Blob(['failed'], { type: 'text/plain' }),
      streamContentType: 'text/plain'
    })

    const wrapper = mountFrameAnnotation()
    await expectTextEventually(wrapper, 'Frame-Anfrage fehlgeschlagen (HTTP 500).')
    const streamCallsBeforeRetry = hoisted.get.mock.calls.filter(
      ([url]) => url === '/api/media/videos/1/frames/101/decoded-stream/?file_type=processed'
    ).length

    await wrapper.get('[data-test="frame-image-retry-button"]').trigger('click')
    await flushPromises()

    const streamCallsAfterRetry = hoisted.get.mock.calls.filter(
      ([url]) => url === '/api/media/videos/1/frames/101/decoded-stream/?file_type=processed'
    ).length
    expect(streamCallsAfterRetry).toBe(streamCallsBeforeRetry + 1)
  })

  it('shows the HTTP status for an unexpected frame response', async () => {
    installGetMock({
      streamStatus: 502,
      streamBody: new Blob(['proxy failure'], { type: 'text/plain' }),
      streamContentType: 'text/plain'
    })

    const wrapper = mountFrameAnnotation()
    await expectTextEventually(wrapper, 'Frame-Anfrage fehlgeschlagen (HTTP 502).')
  })

  it('supports negative quick example action for the target label', async () => {
    hoisted.post.mockResolvedValue({ data: { ok: true } })

    const wrapper = mountFrameAnnotation()
    await flushPromises()
    await markFrameLoaded(wrapper)

    await wrapper.get('[data-test="negative-example-button"]').trigger('click')
    await flushPromises()

    expect(hoisted.post).toHaveBeenCalledWith('media/annotations/frames/bulk-upsert/', {
      videoId: 55,
      annotations: [
        {
          frameId: 101,
          labelId: 11,
          value: false,
          floatValue: null,
          informationSourceName: 'frame_annotation_frontend',
          annotator: 'oidc:kc-user-7',
          externalAnnotationId: 'external-101:11',
          modelMetaId: null
        },
        {
          frameId: 101,
          labelId: 12,
          value: false,
          floatValue: null,
          informationSourceName: 'frame_annotation_frontend',
          annotator: 'oidc:kc-user-7',
          externalAnnotationId: 'existing-bleeding',
          modelMetaId: null
        }
      ]
    })
  })

  it('supports positive quick example action for the target label', async () => {
    hoisted.post.mockResolvedValue({ data: { ok: true } })

    const wrapper = mountFrameAnnotation()
    await flushPromises()
    await markFrameLoaded(wrapper)

    await wrapper.get('[data-test="positive-example-button"]').trigger('click')
    await flushPromises()

    expect(hoisted.post).toHaveBeenCalledWith('media/annotations/frames/bulk-upsert/', {
      videoId: 55,
      annotations: [
        {
          frameId: 101,
          labelId: 11,
          value: true,
          floatValue: null,
          informationSourceName: 'frame_annotation_frontend',
          annotator: 'oidc:kc-user-7',
          externalAnnotationId: 'external-101:11',
          modelMetaId: null
        },
        {
          frameId: 101,
          labelId: 12,
          value: false,
          floatValue: null,
          informationSourceName: 'frame_annotation_frontend',
          annotator: 'oidc:kc-user-7',
          externalAnnotationId: 'existing-bleeding',
          modelMetaId: null
        }
      ]
    })
  })

  it('applies the PHI region route preset and completes empty background frames', async () => {
    window.history.pushState(
      {},
      '',
      '/frame-annotation?mode=phi_region&targetLabel=sensitive_region&informationSource=lx_anonymizer_evaluation&returnTo=/anonymisierung/validierung%3FfileId%3D5%26mediaType%3Dvideo'
    )
    const nextTasks = [
      {
        id: 'task-phi',
        data: {
          frameId: 202,
          imageUrl: '/api/media/videos/1/frames/202/decoded-stream/?file_type=processed',
          annotationMode: 'multilabel',
          labelOptions: [
            { id: 21, name: 'sensitive_region' },
            { id: 22, name: 'safe_ui' }
          ],
          manualAnnotations: [],
          predictionAnnotations: [],
          suggestedLabelIds: []
        }
      },
      null
    ]
    hoisted.queueStore = buildQueueStore({
      targetLabelName: '',
      informationSource: 'manual_annotation',
      aiDatasetId: '9',
      aiDatasetName: 'PHI Dataset',
      aiDatasetType: 'image',
      popNextTask: vi.fn(() => nextTasks.shift() ?? null)
    })
    hoisted.post.mockResolvedValue({ data: { ok: true } })

    const wrapper = mountFrameAnnotation()
    await flushPromises()
    await markFrameLoaded(wrapper)

    expect(hoisted.queueStore.setTaskMode).toHaveBeenCalledWith('random')
    expect(hoisted.queueStore.setTargetLabelName).toHaveBeenCalledWith('sensitive_region')
    expect(hoisted.queueStore.setInformationSource).toHaveBeenCalledWith('lx_anonymizer_evaluation')
    expect(wrapper.get('[data-test="box-label-select"]').element).toHaveProperty('disabled', true)
    expect(wrapper.text()).toContain('Boxen werden als sensitive_region gespeichert.')

    await wrapper.get('[data-test="phi-empty-background-button"]').trigger('click')
    await flushPromises()

    expect(hoisted.post).toHaveBeenCalledWith('media/annotations/frames/boxes/', {
      frame_id: 202,
      replace: true,
      information_source_name: 'lx_anonymizer_evaluation',
      annotator: 'oidc:kc-user-7',
      annotations: []
    })
    expect(hoisted.post).toHaveBeenCalledWith('media/annotations/frames/bulk-upsert/', {
      aiDatasetId: 9,
      annotations: [
        {
          frameId: 202,
          labelId: 21,
          value: false,
          floatValue: null,
          informationSourceName: 'lx_anonymizer_evaluation',
          annotator: 'oidc:kc-user-7',
          externalAnnotationId: 'uuid-annotation-1',
          modelMetaId: null
        },
        {
          frameId: 202,
          labelId: 22,
          value: false,
          floatValue: null,
          informationSourceName: 'lx_anonymizer_evaluation',
          annotator: 'oidc:kc-user-7',
          externalAnnotationId: 'uuid-annotation-1',
          modelMetaId: null
        }
      ]
    })
    expect(hoisted.queueStore.popNextTask).toHaveBeenCalledTimes(2)
  })

  it('completes a box task with a positive classification for the box label', async () => {
    installGetMock({
      boxResults: [
        {
          id: 41,
          frameId: 101,
          labelId: 11,
          labelName: 'Polyp',
          value: true,
          x: 10,
          y: 12,
          width: 100,
          height: 80,
          imageWidth: 800,
          imageHeight: 600,
          annotator: 'oidc:kc-user-7',
          externalAnnotationId: 'box-41'
        }
      ]
    })

    const wrapper = mountFrameAnnotation()
    await flushPromises()
    await markFrameLoaded(wrapper)

    await wrapper.get('[data-test="box-save-button"]').trigger('click')
    await flushPromises()

    const { url, payload } = requireLastPostCall()
    expect(url).toBe('media/annotations/frames/bulk-upsert/')
    expect(payload.annotations).toEqual(
      expect.arrayContaining([expect.objectContaining({ labelId: 11, value: true })])
    )
    expect(hoisted.queueStore.popNextTask).toHaveBeenCalledTimes(2)
  })
})
