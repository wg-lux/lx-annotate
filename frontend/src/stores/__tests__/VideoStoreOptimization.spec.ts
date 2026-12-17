import { setActivePinia, createPinia } from 'pinia'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { backendSegmentToSegment, useVideoStore } from '@/stores/videoStore'

type AxiosMockMethod = (url: string, ...args: unknown[]) => Promise<{ data: unknown }>

const axiosMocks = vi.hoisted(() => ({
  get: vi.fn<AxiosMockMethod>(),
  post: vi.fn<AxiosMockMethod>(),
  delete: vi.fn<AxiosMockMethod>(),
  patch: vi.fn<AxiosMockMethod>()
}))

vi.mock('@/api/axiosInstance', () => ({
  default: axiosMocks,
  r: (path: string) => path,
  a: (path: string) => path
}))

const axiosGet = axiosMocks.get
const axiosPost = axiosMocks.post

const listedVideo = {
  id: 101,
  original_file_name: 'Video A',
  center_name: 'Center',
  processor_name: 'Processor',
  status: 'available'
}
const polyp = { id: 500, videoId: 101, labelName: 'polyp', startTime: 1, endTime: 2 }

function requireVideo(store: ReturnType<typeof useVideoStore>, videoId: number) {
  const video = store.videoList.videos.find((candidate) => candidate.id === videoId)
  if (!video) throw new Error(`Expected video ${String(videoId)} to be loaded.`)
  return video
}

describe('VideoStore Performance Optimization', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('loads videos and segments from the list request (fixes N+1 problem)', async () => {
    const store = useVideoStore()

    const mockLabels = [
      { id: 1, name: 'polyp', color: '#ff0000' },
      { id: 2, name: 'instrument', color: '#00ff00' }
    ]

    const mockVideosResponse = {
      results: [
        {
          id: 101,
          original_file_name: 'Video A',
          center_key: 'north',
          center_name: 'Center North',
          status: 'available',
          processor_name: 'processor-x',
          validated_annotators: ['reviewer-one'],
          segments: [
            {
              id: 500,
              labelId: 1,
              labelName: 'polyp',
              startTime: 10.5,
              endTime: 20.0,
              startFrameNumber: 525,
              endFrameNumber: 1000
            }
          ]
        },
        {
          id: 102,
          original_file_name: 'Video 102',
          center_key: 'south',
          center_name: 'Center South',
          status: 'available',
          processor_name: 'processor-y',
          segments: []
        }
      ]
    }

    axiosGet.mockResolvedValueOnce({ data: mockLabels })
    axiosGet.mockResolvedValueOnce({ data: mockVideosResponse })

    await store.fetchAllVideos()

    expect(store.videoList.videos.length).toBe(2)

    const videoA = requireVideo(store, 101)
    expect(videoA.validatedAnnotators).toEqual(['reviewer-one'])
    expect(videoA.centerKey).toBe('north')
    expect(videoA.centerName).toBe('Center North')
    const videoASegments = videoA.segments
    if (!videoASegments) throw new Error('Expected Video A segments to be loaded.')
    expect(videoASegments).toHaveLength(1)
    expect(videoASegments[0]?.label).toBe('polyp')
    expect(videoASegments[0]?.startTime).toBe(10.5)

    const videoB = requireVideo(store, 102)
    expect(videoB.original_file_name).toBe('Video 102')
    expect(videoB.centerKey).toBe('south')
    expect(videoB.centerName).toBe('Center South')
    const videoBSegments = videoB.segments
    if (!videoBSegments) throw new Error('Expected Video B segments to be loaded.')
    expect(videoBSegments).toHaveLength(0)

    expect(axiosGet).toHaveBeenCalledTimes(2)
    expect(axiosGet).toHaveBeenNthCalledWith(1, 'media/videos/labels/list/')
    expect(axiosGet).toHaveBeenNthCalledWith(2, 'media/videos/')

    const calls = axiosGet.mock.calls.map(([url]) => url)
    const segmentCalls = calls.filter((url) => url.includes('/segments/'))

    expect(segmentCalls.length).toBe(0)
  })

  it('fetches omitted timelines once and never treats filtered rows as a complete timeline', async () => {
    const store = useVideoStore()
    axiosGet
      .mockResolvedValueOnce({ data: [] })
      .mockResolvedValueOnce({ data: [listedVideo, { ...listedVideo, id: 102, segments: [] }] })
      .mockResolvedValueOnce({ data: [polyp] })
      .mockResolvedValueOnce({ data: [] })
      .mockResolvedValueOnce({ data: [polyp] })
    await store.fetchAllVideos()
    await store.fetchAllSegments(102)
    expect(axiosGet).toHaveBeenCalledTimes(2)
    await store.fetchAllSegments(101)
    await store.fetchAllSegments(101)
    expect(axiosGet).toHaveBeenCalledTimes(3)
    expect(store.segments.map((row) => row.id)).toEqual([500])
    await store.fetchAllSegments(101, false, { sourceKind: 'prediction' })
    expect(store.segments).toEqual([])
    await store.fetchAllSegments(101)
    expect(store.segments.map((row) => row.id)).toEqual([500])
    expect(axiosGet).toHaveBeenCalledTimes(5)
  })

  it('does not cache a filtered timeline as complete after a malformed refresh', async () => {
    const store = useVideoStore()
    axiosGet
      .mockResolvedValueOnce({ data: [] })
      .mockResolvedValueOnce({ data: [listedVideo] })
      .mockResolvedValueOnce({ data: [polyp] })
      .mockResolvedValueOnce({ data: { results: null } })
    await store.fetchAllVideos()
    await store.fetchAllSegments(101, true, { sourceKind: 'prediction' })
    expect(await store.fetchAllSegments(101, true)).toBe(false)
    expect(store.segments[0].id).toBe(500)
    axiosPost.mockResolvedValueOnce({ data: { deleted: [500] } })
    expect(await store.deleteSegment(500)).toBe(true)
    expect(requireVideo(store, 101).segments).toBeUndefined()
  })

  it('discards a late timeline when switching to an already cached video', async () => {
    const store = useVideoStore()
    axiosGet
      .mockResolvedValueOnce({ data: [] })
      .mockResolvedValueOnce({ data: [{ ...listedVideo, id: 102, segments: [] }] })
      .mockResolvedValueOnce({ data: [polyp] })
    await store.fetchAllVideos()
    const pending = store.fetchAllSegments(101)
    await store.fetchAllSegments(102)
    await pending
    expect(store.currentVideo?.id).toBe(102)
    expect(store.segmentsByLabel).toEqual({})
  })

  it('keeps unsaved timing edits when the server acknowledges an export flag', async () => {
    const store = useVideoStore()
    axiosGet.mockResolvedValueOnce({ data: [polyp] })
    await store.fetchAllSegments(101)
    store.updateSegmentInMemory(500, { endTime: 3 }, true)
    axiosPost.mockResolvedValueOnce({ data: { updated: [{ ...polyp, exportSegment: true }] } })
    expect(await store.setSegmentExportFlag(500, true)).toBe(true)
    expect(store.segments[0]).toMatchObject({ endTime: 3, isDirty: true, exportSegment: true })
  })

  it('does not insert an export update into another video', async () => {
    const store = useVideoStore()
    axiosGet.mockResolvedValueOnce({ data: [polyp] })
    await store.fetchAllSegments(101)
    axiosPost.mockResolvedValueOnce({ data: { updated: [{ ...polyp, exportSegment: true }] } })
    const pending = store.setSegmentExportFlag(500, true)
    store.setCurrentVideo(102)
    await pending
    expect(store.segmentsByLabel).toEqual({})
  })

  it.each([
    { updated: [] },
    { updated: [{ id: 501, exportSegment: true }] },
    { updated: [{ id: 500, video_file: 102, export_segment: true }] },
    { updated: [{ id: 500, exportSegment: false }] }
  ])('rejects an invalid export acknowledgement without marking a timeline edit (%#)', async (data) => {
    const store = useVideoStore()
    axiosGet.mockResolvedValueOnce({ data: [polyp] })
    await store.fetchAllSegments(101)
    axiosPost.mockResolvedValueOnce({ data })
    expect(await store.setSegmentExportFlag(500, true)).toBe(false)
    expect(store.segments[0].isDirty).toBeFalsy()
    expect(store.segments[0].exportSegment).toBe(false)
  })

  it('does not reselect an old video when its prediction run completes', async () => {
    const store = useVideoStore()
    store.setCurrentVideo(101)
    axiosPost.mockResolvedValueOnce({ data: { status: 'completed', videoId: 101 } })
    const pending = store.rerunPredictionSegments(101, { modelMetaId: 7 })
    store.setCurrentVideo(102)
    await pending
    expect(store.currentVideo?.id).toBe(102)
    expect(axiosGet).not.toHaveBeenCalled()
  })

  it('reuses loaded labels when refreshing the video list', async () => {
    const store = useVideoStore()
    axiosGet
      .mockResolvedValueOnce({ data: [] })
      .mockResolvedValueOnce({ data: [] })
      .mockResolvedValueOnce({ data: [] })

    await store.fetchAllVideos()
    await store.fetchAllVideos()

    expect(axiosGet.mock.calls.map(([url]) => url)).toEqual([
      'media/videos/labels/list/',
      'media/videos/',
      'media/videos/'
    ])
  })

  it('starts the video-list request without waiting for labels to finish', async () => {
    const store = useVideoStore()
    let resolveLabels!: (value: { data: unknown[] }) => void
    const labelsResponse = new Promise<{ data: unknown[] }>((resolve) => {
      resolveLabels = resolve
    })
    axiosGet.mockImplementation((url: string) => {
      if (url === 'media/videos/labels/list/') return labelsResponse
      if (url === 'media/videos/') return Promise.resolve({ data: { results: [] } })
      return Promise.reject(new Error(`Unexpected request: ${url}`))
    })

    const request = store.fetchAllVideos()
    await Promise.resolve()

    expect(axiosGet).toHaveBeenCalledWith('media/videos/labels/list/')
    expect(axiosGet).toHaveBeenCalledWith('media/videos/')

    resolveLabels({ data: [] })
    await request
  })

  it('shares concurrent label loads and allows an explicit reload afterward', async () => {
    const store = useVideoStore()
    let resolveLabels!: (value: { data: unknown[] }) => void
    axiosGet.mockReturnValueOnce(new Promise((resolve) => { resolveLabels = resolve }))

    const first = store.fetchLabels()
    const second = store.fetchLabels()
    expect(axiosGet).toHaveBeenCalledTimes(1)
    resolveLabels({ data: [{ id: 1, name: 'polyp' }] })
    const results = await Promise.all([first, second])
    expect(results[0]).toEqual(results[1])
    expect(store.videoList.labels[0]?.name).toBe('polyp')

    axiosGet.mockResolvedValueOnce({ data: [{ id: 2, name: 'blood' }] })
    await store.fetchLabels()
    expect(axiosGet).toHaveBeenCalledTimes(2)
    expect(store.videoList.labels.map((label) => label.name)).toEqual(['blood'])
  })

  it('rejects every concurrent caller on failure and permits a retry', async () => {
    const store = useVideoStore()
    axiosGet.mockRejectedValueOnce(new Error('Labels unavailable'))
    const results = await Promise.allSettled([store.fetchLabels(), store.fetchLabels()])
    expect(results.map((result) => result.status)).toEqual(['rejected', 'rejected'])
    expect(axiosGet).toHaveBeenCalledTimes(1)
    expect(store.videoList.labels).toEqual([])

    axiosGet.mockResolvedValueOnce({ data: [{ id: 1, name: 'polyp' }] })
    await store.fetchLabels()
    expect(axiosGet).toHaveBeenCalledTimes(2)
    expect(store.videoList.labels[0]?.name).toBe('polyp')
  })

  it('reloads label presentation without changing segment identity and restores unscoped labels', async () => {
    const store = useVideoStore()
    axiosGet.mockResolvedValue({ data: [{ id: 1, name: 'water_jet', displayName: 'Water jet' }] })
    await store.fetchLabels()
    store.setAnnotationLabelCatalog({
      studyCohortId: 7, locked: true,
      labels: [{ id: 1, name: 'water_jet', displayName: 'Water', color: '#123456' }], scopes: []
    })
    expect(store.getTranslationForLabel('water_jet')).toBe('Water')
    expect(store.getColorForLabel('water_jet')).toBe('#123456')
    expect(store.labels[0].name).toBe('water_jet')
    store.setAnnotationLabelCatalog(null)
    expect(store.getTranslationForLabel('water_jet')).toBe('Water jet')
    expect(store.studyCohortId).toBeNull()
  })

  it('normalizes prediction segment origin metadata from the backend', () => {
    const segment = backendSegmentToSegment({
      id: 700,
      labelName: 'outside',
      startTime: 12,
      endTime: 18,
      startFrameNumber: 300,
      endFrameNumber: 450,
      source_name: 'prediction',
      segment_origin: 'prediction',
      prediction_meta_id: 44
    })

    expect(segment.segmentOrigin).toBe('prediction')
    expect(segment.sourceName).toBe('prediction')
    expect(segment.predictionMetaId).toBe(44)
  })

  it('normalizes prediction corrections as a separate segment origin', () => {
    const segment = backendSegmentToSegment({
      id: 702,
      labelName: 'outside',
      startTime: 12,
      endTime: 18,
      source_name: 'prediction_correction',
      segment_origin: 'manual'
    })

    expect(segment.segmentOrigin).toBe('prediction_correction')
    expect(segment.sourceName).toBe('prediction_correction')
  })

  it('normalizes raw snake_case video segment payloads', () => {
    const segment = backendSegmentToSegment({
      id: 701,
      video_id: 101,
      label_id: 2,
      label_name: 'blood',
      start_time: 1.5,
      end_time: 3,
      start_frame_number: 75,
      end_frame_number: 150,
      export_segment: true,
      source_name: 'prediction',
      prediction_meta_id: 8
    })

    expect(segment).toMatchObject({
      id: 701,
      videoID: 101,
      labelID: 2,
      label: 'blood',
      startTime: 1.5,
      endTime: 3,
      startFrameNumber: 75,
      endFrameNumber: 150,
      exportSegment: true,
      sourceName: 'prediction',
      segmentOrigin: 'prediction',
      predictionMetaId: 8
    })
  })

  it('indexes nested time-segment frames by frame id', () => {
    const segment = backendSegmentToSegment({
      id: 702,
      videoId: 101,
      labelId: 2,
      labelName: 'polyp',
      startTime: 2,
      endTime: 4,
      timeSegments: {
        segmentId: 702,
        segmentStart: 100,
        segmentEnd: 200,
        startTime: 2,
        endTime: 4,
        frames: [
          {
            frameId: 100,
            frameFilename: 'frame_0100.jpg',
            frameFilePath: 'frames/frame_0100.jpg',
            frameUrl: '/media/frames/frame_0100.jpg',
            allClassifications: [],
            predictions: [],
            manualAnnotations: []
          }
        ]
      }
    })

    expect(segment.frames?.['100']?.frameId).toBe(100)
    expect(segment.frames?.['100']?.frameFilename).toBe('frame_0100.jpg')
  })

  it('passes source_kind when loading a non-default segment source', async () => {
    const store = useVideoStore()
    axiosGet.mockResolvedValueOnce({
      data: [
        {
          id: 1,
          labelName: 'outside',
          startTime: 1,
          endTime: 2,
          startFrameNumber: 25,
          endFrameNumber: 50,
          source_name: 'prediction',
          segment_origin: 'prediction'
        }
      ]
    })

    store.setCurrentVideo(101)
    await store.fetchAllSegments(101, true, { sourceKind: 'prediction' })

    expect(axiosGet).toHaveBeenCalledWith(
      'media/videos/101/segments/',
      expect.objectContaining({
        params: { source_kind: 'prediction' }
      })
    )
    expect(store.currentVideo?.segments[0].segmentOrigin).toBe('prediction')
  })

  it('does not apply another video segments after a cancelled request', async () => {
    const store = useVideoStore()
    axiosGet.mockResolvedValueOnce({ data: [] }).mockResolvedValueOnce({
      data: {
        results: [
          {
            id: 101,
            original_file_name: 'Video A',
            center_name: 'Center',
            processor_name: 'Processor',
            status: 'available',
            segments: []
          },
          {
            id: 102,
            original_file_name: 'Video B',
            center_name: 'Center',
            processor_name: 'Processor',
            status: 'available',
            segments: []
          }
        ]
      }
    })
    await store.fetchAllVideos()

    let rejectVideoA!: (reason: Error) => void
    const videoAResponse = new Promise<{ data: unknown }>((_resolve, reject) => {
      rejectVideoA = reject
    })
    axiosGet.mockImplementation((url: string) => {
      if (url === 'media/videos/101/segments/') return videoAResponse
      if (url === 'media/videos/102/segments/') {
        return Promise.resolve({
          data: [
            {
              id: 202,
              videoId: 102,
              labelName: 'outside',
              startTime: 2,
              endTime: 4
            }
          ]
        })
      }
      return Promise.reject(new Error(`Unexpected request: ${url}`))
    })

    const videoALoad = store.fetchAllSegments(101, true)
    const videoBLoad = store.fetchAllSegments(102, true)
    await videoBLoad

    const cancellation = Object.assign(new Error('request cancelled'), {
      code: 'ERR_CANCELED',
      name: 'CanceledError'
    })
    rejectVideoA(cancellation)
    await videoALoad

    expect(store.currentVideo?.id).toBe(102)
    expect(store.currentVideo?.segments.map((segment) => segment.id)).toEqual([202])
    expect(store.videoList.videos.find((video) => video.id === 101)?.segments).toEqual([])
    expect(store.videoList.videos.find((video) => video.id === 102)?.segments?.[0]?.id).toBe(202)
  })

  it('loads prediction model options for KI reruns', async () => {
    const store = useVideoStore()
    axiosGet.mockResolvedValueOnce({
      data: {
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
    })

    const models = await store.fetchPredictionModels()

    expect(axiosGet).toHaveBeenCalledWith('media/videos/prediction-models/list/')
    expect(models).toHaveLength(1)
    expect(store.predictionModels[0]?.id).toBe(7)
    expect(store.defaultHuggingfaceModelId).toBe('wg-lux/custom-segmentation')
    expect(store.defaultPredictionLabelsetName).toBe('colon-labels')
  })

  it('reruns prediction segments and reloads prediction source rows', async () => {
    const store = useVideoStore()
    const payload = {
      hfModelId: 'wg-lux/custom-segmentation',
      labelsetName: 'colon-labels',
      replacePredictionSegments: true
    }

    axiosPost.mockResolvedValueOnce({
      data: {
        success: true,
        status: 'completed',
        queued: true,
        pending: false,
        videoId: 101,
        modelMeta: {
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
        },
        deletedPredictionSegments: 2,
        predictionSegmentsCount: 1,
        job: {
          taskId: 'completed-task',
          historyId: 9,
          mode: 'inline',
          queue: 'inference'
        }
      }
    })
    axiosGet.mockResolvedValueOnce({
      data: [
        {
          id: 501,
          labelName: 'outside',
          startTime: 3,
          endTime: 8,
          startFrameNumber: 75,
          endFrameNumber: 200,
          source_name: 'prediction',
          segment_origin: 'prediction',
          prediction_meta_id: 7
        }
      ]
    })

    store.setCurrentVideo(101)
    const response = await store.rerunPredictionSegments(101, payload)

    expect(axiosPost).toHaveBeenCalledWith('media/videos/101/segments/rerun-predictions/', payload)
    expect(axiosGet).toHaveBeenCalledWith(
      'media/videos/101/segments/',
      expect.objectContaining({
        params: { source_kind: 'prediction' }
      })
    )
    expect(response.predictionSegmentsCount).toBe(1)
    expect(store.currentVideo?.segments[0].predictionMetaId).toBe(7)
    expect(store.currentVideo?.segments[0].segmentOrigin).toBe('prediction')
  })
})
