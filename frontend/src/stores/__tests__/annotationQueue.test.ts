import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

import { useAnnotationQueueStore } from '@/stores/annotationQueue'

const hoisted = vi.hoisted(() => ({
  get: vi.fn<
    (
      url: string,
      config?: { params: Record<string, string | number>; signal?: AbortSignal }
    ) => Promise<{ data: unknown }>
  >(),
  fetchApplicationSettings: vi.fn()
}))

vi.mock('@/api/axiosInstance', () => ({
  default: {
    get: hoisted.get
  },
  r: (path: string) => path
}))

vi.mock('@/api/applicationSettingsApi', () => ({
  fetchApplicationSettings: hoisted.fetchApplicationSettings
}))

function buildTask(frameId: number) {
  return {
    id: `task-${String(frameId)}`,
    frameId,
    imageUrl: `/media/frame-${String(frameId)}.jpg`,
    labelOptions: [{ id: 11, name: 'Polyp' }]
  }
}

type TaskBatchResponse = {
  data: {
    tasks: ReturnType<typeof buildTask>[]
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve
    reject = promiseReject
  })
  return { promise, resolve, reject }
}

async function waitForGetCall(count: number): Promise<void> {
  for (let index = 0; index < 10; index += 1) {
    if (hoisted.get.mock.calls.length >= count) {
      return
    }
    await Promise.resolve()
  }
  expect(hoisted.get).toHaveBeenCalledTimes(count)
}

function expectLastTaskRequestParams(expected: Record<string, string | number>): void {
  const call = hoisted.get.mock.calls.at(-1)
  if (call === undefined) {
    throw new Error('Expected a frame-task request.')
  }
  expect(call[0]).toBe('media/annotations/frames/random-task/')
  expect(call[1]?.params).toMatchObject(expected)
}

describe('annotationQueue store', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    setActivePinia(createPinia())
    hoisted.fetchApplicationSettings.mockResolvedValue({
      aiDatasetId: 7,
      aiDatasetName: 'Primary Labels',
      aiDatasetType: 'image',
      primaryAnnotationDatasetValid: true,
      primaryAnnotationDatasetError: null
    })
  })

  it('retains the explicit random fallback for an exhausted filtered queue', async () => {
    hoisted.get
      .mockRejectedValueOnce({
        response: { status: 404, data: { error: 'No frame task available.' } }
      })
      .mockResolvedValueOnce({ data: { tasks: [buildTask(302)] } })
    const store = useAnnotationQueueStore()
    store.setAiDataset('test', 'image', 7)
    store.setTaskMode('filtered')
    store.setAllowRandomFallback(true)
    await store.fetchBatch()
    expect(hoisted.get).toHaveBeenCalledTimes(2)
    expectLastTaskRequestParams({ task_mode: 'random' })
    expect(store.taskQueue.map((task) => task.data.frameId)).toEqual([302])
    expect(store.lastError).toBeNull()
  })

  it('shares concurrent fetches and enqueues once', async () => {
    const response = deferred<TaskBatchResponse>()
    hoisted.get.mockReturnValueOnce(response.promise)
    const store = useAnnotationQueueStore()
    store.setAiDataset('test', 'image', 7)
    const first = store.fetchBatch()
    const second = store.fetchBatch()
    await waitForGetCall(1)
    response.resolve({ data: { tasks: [buildTask(301)] } })
    await Promise.all([first, second])
    expect(hoisted.get).toHaveBeenCalledTimes(1)
    expect(store.taskQueue.map((task) => task.data.frameId)).toEqual([301])
  })

  it('aborts obsolete requests and ignores late failures', async () => {
    const response = deferred<TaskBatchResponse>()
    hoisted.get.mockReturnValueOnce(response.promise)
    const store = useAnnotationQueueStore()
    store.setAiDataset('test', 'image', 7)
    const pending = store.fetchBatch()
    await waitForGetCall(1)
    const signal = hoisted.get.mock.calls[0]?.[1]?.signal
    expect(signal?.aborted).toBe(false)
    store.setTargetLabelName('new-label')
    expect(signal?.aborted).toBe(true)
    response.reject(new Error('old failure'))
    await pending
    expect(store.lastError).toBeNull()
    expect(store.taskQueue).toEqual([])
  })

  it('does not retry empty queues or validation errors', async () => {
    hoisted.get.mockRejectedValueOnce({
      response: { status: 400, data: { error: 'Unknown target_label.' } }
    })
    const store = useAnnotationQueueStore()
    store.setAiDataset('test', 'image', 7)
    store.setTaskMode('filtered')
    store.setAllowRandomFallback(true)
    await store.fetchBatch()
    expect(store.popNextTask()).toBeUndefined()
    await Promise.resolve()
    expect(hoisted.get).toHaveBeenCalledTimes(1)
    expect(store.lastError).toBe('Unknown target_label.')
  })

  it('discards stale batch results after clearQueue invalidates the queue generation', async () => {
    const staleRequest = deferred<TaskBatchResponse>()
    hoisted.get
      .mockReturnValueOnce(staleRequest.promise)
      .mockResolvedValueOnce({ data: { tasks: [buildTask(202)] } })

    const store = useAnnotationQueueStore()
    store.setSelectedLabelGroupId('3')
    store.setAnnotatorPrincipal('old-annotator')

    const staleBatch = store.fetchBatch(10)
    await waitForGetCall(1)

    store.clearQueue()
    staleRequest.resolve({ data: { tasks: [buildTask(101)] } })

    await expect(staleBatch).resolves.toEqual([])
    expect(store.taskQueue).toHaveLength(0)

    const freshBatch = await store.fetchBatch(10)

    expect(freshBatch.map((task) => task.data.frameId)).toEqual([202])
    expect(store.taskQueue.map((task) => task.data.frameId)).toEqual([202])
  })

  it('discards stale batch results when the task query signature changes', async () => {
    const staleRequest = deferred<TaskBatchResponse>()
    hoisted.get
      .mockReturnValueOnce(staleRequest.promise)
      .mockResolvedValueOnce({ data: { tasks: [buildTask(303)] } })

    const store = useAnnotationQueueStore()
    store.setSelectedLabelGroupId('3')
    store.setAnnotatorPrincipal('old-annotator')

    const staleBatch = store.fetchBatch(10)
    await waitForGetCall(1)

    store.setAnnotatorPrincipal('new-annotator')
    staleRequest.resolve({ data: { tasks: [buildTask(101)] } })

    await expect(staleBatch).resolves.toEqual([])
    expect(store.taskQueue).toHaveLength(0)

    const freshBatch = await store.fetchBatch(10)

    expect(hoisted.get.mock.calls[0]?.[1]?.params.annotator).toBe('old-annotator')
    expect(hoisted.get.mock.calls[1]?.[1]?.params.annotator).toBe('new-annotator')
    expect(freshBatch.map((task) => task.data.frameId)).toEqual([303])
    expect(store.taskQueue.map((task) => task.data.frameId)).toEqual([303])
  })

  it('does not expose stale errors after the task query signature changes', async () => {
    const staleRequest = deferred<TaskBatchResponse>()
    hoisted.get.mockReturnValueOnce(staleRequest.promise)

    const store = useAnnotationQueueStore()
    store.setSelectedLabelGroupId('3')
    store.setAnnotatorPrincipal('old-annotator')

    const staleBatch = store.fetchBatch(10)
    await waitForGetCall(1)

    store.setAnnotatorPrincipal('new-annotator')
    staleRequest.reject({ message: 'old request failed' })

    await expect(staleBatch).resolves.toEqual([])
    expect(store.lastError).toBeNull()
    expect(store.taskQueue).toHaveLength(0)
  })

  it('preserves backend frame and dataset selection metadata on tasks', async () => {
    hoisted.get.mockResolvedValueOnce({
      data: {
        tasks: [
          {
            id: 'task-101',
            frame_id: 101,
            video_id: 55,
            frame_number: 5000,
            relative_path: 'frames/frame_005000.jpg',
            frame_stream_path: '/api/media/videos/55/frames/5000/stream/',
            decoded_frame_stream_path:
              '/api/media/videos/55/frames/5000/decoded-stream/?file_type=processed',
            frame_file_type: 'processed',
            dataset_selection_label_id: 11,
            dataset_selection_label_name: 'Polyp',
            dataset_selection_source: 'segments',
            dataset_bucket: 'positive',
            label_options: [{ id: 11, name: 'Polyp' }]
          }
        ]
      }
    })

    const store = useAnnotationQueueStore()
    store.setSelectedLabelGroupId('3')

    const tasks = await store.fetchBatch(1)

    expect(tasks[0].data).toMatchObject({
      frameId: 101,
      videoId: 55,
      frameNumber: 5000,
      relativePath: 'frames/frame_005000.jpg',
      imageUrl: '/api/media/videos/55/frames/5000/decoded-stream/?file_type=processed',
      frameFileType: 'processed',
      datasetSelectionLabelId: 11,
      datasetSelectionLabelName: 'Polyp',
      datasetSelectionSource: 'segments',
      datasetBucket: 'positive'
    })
  })

  it('sends selected AI dataset id when requesting frame tasks', async () => {
    hoisted.get.mockResolvedValueOnce({ data: { tasks: [buildTask(101)] } })

    const store = useAnnotationQueueStore()
    store.setSelectedLabelGroupId('3')
    store.setAiDataset('Dataset A', 'image', 7)

    await store.fetchBatch(1)

    expectLastTaskRequestParams({
      ai_dataset_id: '7',
      ai_dataset_name: 'Dataset A',
      ai_dataset_type: 'image',
      frame_file_type: 'auto'
    })
  })

  it('sends explicit study context and invalidates the task query identity when it changes', async () => {
    hoisted.get.mockResolvedValue({ data: { tasks: [buildTask(101)] } })
    const store = useAnnotationQueueStore()
    store.setSelectedLabelGroupId('3')
    const unscoped = store.taskQuerySignature
    store.studyCohortId = 7
    expect(store.taskQuerySignature).not.toBe(unscoped)
    await store.fetchBatch(1)
    expectLastTaskRequestParams({ study_cohort_id: 7 })
    store.studyCohortId = null
    store.clearQueue()
    await store.fetchBatch(1)
    expect(hoisted.get.mock.calls.at(-1)?.[1]?.params).not.toHaveProperty('study_cohort_id')
  })

  it('uses the locked study instead of an unrelated legacy label group', async () => {
    hoisted.get.mockResolvedValue({ data: { tasks: [buildTask(101)] } })
    const store = useAnnotationQueueStore()
    store.setSelectedLabelGroupId('3')
    store.studyCohortId = 7
    store.studyLabelsLocked = true
    await store.fetchBatch(1)
    expectLastTaskRequestParams({ study_cohort_id: 7 })
    expect(hoisted.get.mock.calls.at(-1)?.[1]?.params).not.toHaveProperty('label_group_id')
    store.studyLabelsLocked = false
    store.clearQueue()
    await store.fetchBatch(1)
    expectLastTaskRequestParams({ study_cohort_id: 7, label_group_id: '3' })
  })

  it('hydrates the primary annotation dataset by stable id', async () => {
    hoisted.get.mockResolvedValueOnce({ data: { tasks: [buildTask(101)] } })

    const store = useAnnotationQueueStore()
    store.setSelectedLabelGroupId('3')

    await store.fetchBatch(1)

    expectLastTaskRequestParams({
      ai_dataset_id: '7',
      ai_dataset_name: 'Primary Labels',
      ai_dataset_type: 'image'
    })
  })

  it('fails closed when the primary annotation dataset is invalid', async () => {
    hoisted.fetchApplicationSettings.mockResolvedValueOnce({
      aiDatasetId: 9,
      primaryAnnotationDatasetValid: false,
      primaryAnnotationDatasetError: 'Primary dataset is inactive.'
    })

    const store = useAnnotationQueueStore()
    store.setSelectedLabelGroupId('3')

    await expect(store.fetchBatch(1)).resolves.toEqual([])
    expect(store.lastError).toBe('Primary dataset is inactive.')
    expect(hoisted.get).not.toHaveBeenCalled()
  })

  it('sends selected frame file type when requesting frame tasks', async () => {
    hoisted.get.mockResolvedValueOnce({ data: { tasks: [buildTask(101)] } })

    const store = useAnnotationQueueStore()
    store.setSelectedLabelGroupId('3')
    store.setFrameFileType('processed')

    await store.fetchBatch(1)

    expectLastTaskRequestParams({ frame_file_type: 'processed' })
  })

  it('deduplicates prefetched frames that are already active or queued', async () => {
    hoisted.get
      .mockResolvedValueOnce({ data: { tasks: [buildTask(101), buildTask(102)] } })
      .mockResolvedValueOnce({
        data: { tasks: [buildTask(101), buildTask(102), buildTask(103)] }
      })

    const store = useAnnotationQueueStore()
    store.setSelectedLabelGroupId('3')
    await store.fetchBatch(2)

    expect(store.popNextTask()?.data.frameId).toBe(101)
    await waitForGetCall(2)
    await Promise.resolve()
    await Promise.resolve()

    expect(store.taskQueue.map((task) => task.data.frameId)).toEqual([102, 103])
  })

  it('replaces legacy non-interactive information sources with the safe default', () => {
    localStorage.setItem('annotationQueue.informationSource.v1', 'model_prediction')

    const store = useAnnotationQueueStore()

    expect(store.informationSource).toBe('manual_annotation')
  })
})
