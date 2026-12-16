import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

import {
  useAnonymizationStore,
  type ApiUploadJobOverview,
  type FileItem
} from '@/stores/anonymizationStore'

const hoisted = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn()
}))

vi.mock('@/api/axiosInstance', () => ({
  default: {
    get: hoisted.get,
    post: hoisted.post
  },
  r: (path: string) => `api/${path}`,
  silentRequestConfig: () => ({ suppressErrorToast: true })
}))

const silent = { suppressErrorToast: true }
const repair = { videoId: 42, annotationsPreserved: true }

function buildUploadJob(overrides: Partial<ApiUploadJobOverview> = {}): ApiUploadJobOverview {
  return {
    id: 'upload-job',
    status: 'pending',
    ingestMode: 'api',
    sourceSystem: 'test-suite',
    sourceCenterKey: 'test-center',
    originalFilename: 'stale-import.mp4',
    sourceFilePersisted: true,
    cleanupStatus: 'pending',
    allowedActions: [],
    errorCode: '',
    errorDetail: '',
    retryable: false,
    retryCount: 0,
    maxRetries: 3,
    nextRetryAt: null,
    lastAttemptAt: '2026-05-28T08:00:00Z',
    createdAt: '2026-05-28T08:00:00Z',
    updatedAt: '2026-05-28T08:00:00Z',
    ...overrides
  }
}

function buildVideoFile(overrides: Partial<FileItem> = {}): FileItem {
  return {
    id: 42,
    filename: 'stale-import.mp4',
    mediaType: 'video',
    anonymizationStatus: 'extracting_frames',
    anonymizationPhase: 'in_progress',
    aiPredictionStatus: 'prediction_pending' as const,
    annotationStatus: 'not_started',
    createdAt: '2026-05-28T08:00:00Z',
    metadataImported: false,
    uploadJob: buildUploadJob({
      id: 'failed-upload-job',
      status: 'error',
      allowedActions: ['safe_reimport', 'delete'],
      errorCode: 'processing_failed',
      errorDetail: 'Import processing failed.'
    }),
    ...overrides
  }
}

describe('anonymizationStore video reimport', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
  })

  it('posts an explicit priority request and refreshes the server projection', async () => {
    hoisted.post.mockResolvedValue({ status: 202 })
    hoisted.get.mockResolvedValue({ data: [] })
    const store = useAnonymizationStore()
    expect(await store.retryUploadJob('checkpoint-job', true)).toBe(true)
    expect(hoisted.post).toHaveBeenCalledWith(
      'api/anonymization/upload-jobs/checkpoint-job/retry/',
      { prioritize: true },
      silent
    )
    expect(hoisted.get).toHaveBeenCalled()
  })

  it('previews a single-video reset without refreshing and refreshes after applying', async () => {
    const store = useAnonymizationStore()
    hoisted.get.mockResolvedValue({ data: [] })
    for (const dryRun of [true, false]) {
      hoisted.post.mockResolvedValue({
        data: { dryRun, items: [{ ...repair, resetTo: 'import', status: 'repaired', missing: [] }] }
      })
      await store.repairVideoState(42, { dryRun })
      expect(hoisted.post).toHaveBeenLastCalledWith(
        'api/runtime/videos/42/repair/',
        {
          dry_run: dryRun,
          reset_to: 'import'
        },
        silent
      )
      if (dryRun) expect(hoisted.get).not.toHaveBeenCalled()
    }
    expect(hoisted.get).toHaveBeenCalledWith('api/anonymization/items/overview/', silent)
  })

  it.each([{ videoId: 43 }, { annotationsPreserved: false }, { resetTo: 'import' }])(
    'rejects mismatched repair evidence %o before follow-up',
    async (override) => {
      hoisted.post.mockResolvedValue({
        data: {
          dryRun: false,
          items: [
            { ...repair, status: 'reimport_required', missing: ['technical_metadata'], ...override }
          ]
        }
      })
      await expect(useAnonymizationStore().repairVideoState(42)).rejects.toThrow('Auftrag')
      expect(hoisted.post).toHaveBeenCalledTimes(1)
      expect(hoisted.get).not.toHaveBeenCalled()
    }
  )

  it('dismisses an import by UUID and refreshes the overview', async () => {
    hoisted.post.mockResolvedValue({ status: 204 })
    hoisted.get.mockResolvedValue({ data: [] })
    const store = useAnonymizationStore()
    store.overview = [buildVideoFile()]
    expect(await store.dismissUploadJob('db0a99ff-0129-4c13-b5c9-f584bf21d1b2')).toBe(true)
    expect(hoisted.post).toHaveBeenCalledWith(
      'api/anonymization/upload-jobs/db0a99ff-0129-4c13-b5c9-f584bf21d1b2/dismiss/'
    )
    expect(store.overview).toEqual([])
  })

  it('keeps the row and reports an error when dismissal fails', async () => {
    hoisted.post.mockRejectedValue(new Error('conflict'))
    const store = useAnonymizationStore()
    const row = buildVideoFile()
    store.overview = [row]
    expect(await store.dismissUploadJob('db0a99ff-0129-4c13-b5c9-f584bf21d1b2')).toBe(false)
    expect(store.overview).toEqual([row])
    expect(store.error).toContain('nicht aus der Übersicht entfernt')
    expect(hoisted.get).not.toHaveBeenCalled()
  })

  it('posts annotation-safe repair for a stale extracting-frames video', async () => {
    hoisted.post.mockResolvedValue({
      data: {
        dryRun: false,
        items: [{ ...repair, status: 'repaired', missing: [] }],
        summary: { repaired: 1, consistent: 0, reimport_required: 0 },
        annotationsPreserved: true
      }
    })
    hoisted.get.mockResolvedValue({ data: [] })

    const store = useAnonymizationStore()
    store.overview = [buildVideoFile()]
    await expect(store.reimportVideo(42)).resolves.toBe(true)

    expect(hoisted.post).toHaveBeenCalledWith(
      'api/runtime/videos/42/repair/',
      { dry_run: false },
      silent
    )
  })

  it('reports required re-import without changing annotation state', async () => {
    hoisted.post.mockResolvedValue({
      data: {
        dryRun: false,
        items: [{ ...repair, status: 'reimport_required', missing: ['source_media'] }],
        summary: { repaired: 0, consistent: 0, reimport_required: 1 },
        annotationsPreserved: true
      }
    })
    const store = useAnonymizationStore()
    const file = buildVideoFile({ annotationStatus: 'validated' })
    store.overview = [file]

    await expect(store.reimportVideo(42)).resolves.toBe(false)

    expect(file.anonymizationStatus).toBe('extracting_frames')
    expect(file.annotationStatus).toBe('validated')
    expect(store.error).toContain('muss neu importiert werden')
    expect(hoisted.post).toHaveBeenCalledWith(
      'api/runtime/videos/42/repair/',
      { dry_run: false },
      silent
    )
    expect(hoisted.post).toHaveBeenCalledTimes(1)
    expect(hoisted.get).not.toHaveBeenCalled()
  })

  it.each([['sensitive_metadata'], ['technical_metadata', 'sensitive_metadata']])(
    'resumes missing metadata through the existing import pipeline: %s',
    async (...missing) => {
      hoisted.post
        .mockResolvedValueOnce({
          data: {
            dryRun: false,
            items: [{ ...repair, status: 'reimport_required', missing }]
          }
        })
        .mockResolvedValueOnce({ status: 202 })
      hoisted.get.mockResolvedValue({ data: [] })
      const store = useAnonymizationStore()
      const file = buildVideoFile({ annotationStatus: 'validated' })
      store.overview = [file]
      const poll = vi.spyOn(store, 'startPolling').mockImplementation(() => undefined)

      expect(await store.reimportVideo(42)).toBe(true)
      expect(hoisted.post).toHaveBeenNthCalledWith(
        2,
        'api/media/videos/42/reimport/',
        {
          refresh_predictions: false
        },
        silent
      )
      expect(file.annotationStatus).toBe('validated')
      expect(store.error).toBeNull()
      expect(poll).toHaveBeenCalledWith(42, 'video')
    }
  )

  it('reports rejected metadata reimports without claiming success', async () => {
    hoisted.post
      .mockResolvedValueOnce({
        data: {
          dryRun: false,
          items: [{ ...repair, status: 'reimport_required', missing: ['sensitive_metadata'] }]
        }
      })
      .mockRejectedValueOnce(new Error('Raw source unavailable'))
    const store = useAnonymizationStore()
    store.overview = [buildVideoFile()]
    expect(await store.reimportVideo(42)).toBe(false)
    expect(store.error).toBeNull()
    expect(hoisted.get).not.toHaveBeenCalled()
  })

  it('does not report a blocked repair as a successful reimport', async () => {
    hoisted.post.mockResolvedValue({
      data: {
        dryRun: false,
        items: [{ ...repair, status: 'blocked', missing: ['active_transcode'] }]
      }
    })
    const store = useAnonymizationStore()
    store.overview = [buildVideoFile()]
    await expect(store.reimportVideo(42)).resolves.toBe(false)
    expect(store.error).toContain('kann derzeit nicht repariert werden')
    expect(hoisted.get).not.toHaveBeenCalled()
  })

  it('does not post reimport while the upload job is still active', async () => {
    const store = useAnonymizationStore()
    store.overview = [
      buildVideoFile({
        uploadJob: buildUploadJob({
          id: 'active-upload-job',
          status: 'processing'
        })
      })
    ]
    const startPolling = vi.spyOn(store, 'startPolling').mockImplementation(() => undefined)

    await expect(store.reimportVideo(42)).resolves.toBe(true)

    expect(hoisted.post).not.toHaveBeenCalled()
    expect(startPolling).toHaveBeenCalledWith(42, 'video')
  })

  it('repairs all video states through the annotation-safe endpoint', async () => {
    hoisted.post.mockResolvedValue({
      data: {
        dryRun: false,
        count: 1,
        summary: { repaired: 1, consistent: 0, reimport_required: 0 },
        items: [],
        annotationsPreserved: true
      }
    })
    hoisted.get.mockResolvedValue({ data: [] })

    const store = useAnonymizationStore()
    const result = await store.repairAllVideoStates()

    expect(hoisted.post).toHaveBeenCalledWith(
      'api/runtime/videos/repair/',
      { dry_run: false },
      silent
    )
    expect(result?.annotationsPreserved).toBe(true)
  })
  it.each(['replace_processed'] as const)(
    'posts a bounded %s repair batch using the API contract',
    async (option) => {
      hoisted.post.mockResolvedValue({ data: { annotationsPreserved: true } })
      hoisted.get.mockResolvedValue({ data: [] })
      const store = useAnonymizationStore()
      const idempotencyKey = 'f1f224a8-43d4-486e-b3ef-fbbed852be26'
      await store.repairAllVideoStates(false, { option, idempotencyKey, afterVideoId: 100 })
      expect(hoisted.post).toHaveBeenCalledWith(
        'api/runtime/videos/repair/',
        {
          dry_run: false,
          transcode: { option, idempotency_key: idempotencyKey },
          after_video_id: 100,
          batch_size: 100
        },
        silent
      )
    }
  )
})
