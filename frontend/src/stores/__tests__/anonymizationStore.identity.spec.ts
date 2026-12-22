import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useAnonymizationStore, type FileItem } from '../anonymizationStore'
import { withServerPhase } from '@/test-fixtures/anonymizationPhase'

const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))
vi.mock('@/api/axiosInstance', () => ({
  default: { get, post },
  r: (path: string) => `/api/${path}`,
  silentRequestConfig: () => ({ suppressErrorToast: true })
}))

function row(mediaType: 'video' | 'pdf'): FileItem {
  return {
    id: 15,
    mediaType,
    filename: `source.${mediaType}`,
    createdAt: '',
    anonymizationStatus: 'processing_anonymization',
    anonymizationPhase: 'in_progress',
    aiPredictionStatus: mediaType === 'video' ? 'prediction_pending' : null,
    annotationStatus: 'not_started'
  }
}

describe('typed anonymization polling and retry', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.useFakeTimers()
    localStorage.clear()
  })
  afterEach(() => {
    useAnonymizationStore().stopAllPolling()
    vi.useRealTimers()
  })

  it('rejects ambiguous or absent validation targets before requesting metadata', async () => {
    const store = useAnonymizationStore()
    store.overview = [row('video'), row('pdf')]
    expect(await store.fetchNext(15)).toBeNull()
    store.overview = [row('pdf')]
    expect(await store.setCurrentForValidation(15, 'video')).toBeNull()
    store.overview = [{ ...row('pdf'), quarantined: true }, { ...row('video'), importOnly: true }]
    expect(await store.setCurrentForValidation(15, 'pdf')).toBeNull()
    expect(await store.setCurrentForValidation(15, 'video')).toBeNull()
    store.overview = [row('pdf'), row('pdf'), {
      ...row('video'),
      importCheckpoint: { stage: 'artifact_prepared', completedAt: '', canResume: true }
    }]
    expect(await store.setCurrentForValidation(15, 'pdf')).toBeNull()
    expect(await store.setCurrentForValidation(15, 'video')).toBeNull()
    expect(get).not.toHaveBeenCalled()
    expect(store.current).toBeNull()
  })

  it('ignores unmanaged ID collisions and preserves the distinct video metadata ID', async () => {
    const store = useAnonymizationStore()
    store.overview = [{ ...row('pdf'), quarantined: true }, { ...row('video'), importOnly: true }, row('video')]
    get.mockResolvedValueOnce({ data: { id: 21 } })
    expect(await store.fetchNext(15)).toEqual({ id: 21 })
    expect(get).toHaveBeenCalledWith('/api/media/videos/15/sensitive-metadata/')
    expect(store.current?.id).toBe(21)
  })

  it.each(['success', 'failure'])(
    'ignores a late validation %s after changing media',
    async (outcome) => {
      const store = useAnonymizationStore()
      store.overview = [row('video'), row('pdf')]
      get
        .mockImplementationOnce(async () => {
          await new Promise((resolve) => setTimeout(resolve, 10))
          if (outcome === 'failure') throw new Error('Request failed')
          return { data: { id: 21 } }
        })
        .mockResolvedValueOnce({ data: { id: 22 } })
      const first = store.setCurrentForValidation(15, 'video')
      await store.setCurrentForValidation(15, 'pdf')
      expect(get).toHaveBeenLastCalledWith('/api/media/pdfs/15/sensitive-metadata/')
      await vi.advanceTimersByTimeAsync(10)
      expect(await first).toBeNull()
      expect(store.current?.id).toBe(22)
      expect(store.error).toBeNull()
    }
  )

  it('clears prior metadata when the next video response is malformed', async () => {
    const store = useAnonymizationStore()
    store.overview = [row('pdf'), row('video')]
    get.mockResolvedValueOnce({ data: { id: 21 } }).mockResolvedValueOnce({ data: {} })
    await store.setCurrentForValidation(15, 'pdf')
    expect(store.current?.id).toBe(21)
    expect(await store.setCurrentForValidation(15, 'video')).toBeNull()
    expect(store.current).toBeNull()
    expect(store.error).toBeTruthy()
  })

  it('keeps a restarted poll active when a previous run returns a terminal status', async () => {
    const store = useAnonymizationStore()
    store.overview = [row('video')]
    get.mockImplementationOnce(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10000))
      return { data: withServerPhase({ anonymizationStatus: 'validated' } as const) }
    })
    store.startPolling(15, 'video')
    await vi.advanceTimersByTimeAsync(21000)
    expect(get).toHaveBeenCalledOnce()
    store.stopPolling(15, 'video')
    store.startPolling(15, 'video')
    await vi.advanceTimersByTimeAsync(10000)
    expect(store.overview[0].anonymizationPhase).toBe('in_progress')
    expect(store.isPolling).toBe(true)
  })

  it('polls colliding identifiers independently and updates only the requested type', async () => {
    const store = useAnonymizationStore()
    store.overview = [row('video'), row('pdf')]
    get.mockImplementation((_url: string, config: { params: { kind: string } }) =>
      Promise.resolve({
        data: withServerPhase({
          anonymizationStatus:
            config.params.kind === 'report' ? 'validated' : 'processing_anonymization'
        } as const)
      })
    )
    store.startPolling(15, 'pdf')
    store.startPolling(15, 'video')
    expect(Object.keys(store.pollingHandles).sort()).toEqual(['pdf:15', 'video:15'])
    await vi.advanceTimersByTimeAsync(22000)
    expect(store.overview[0].anonymizationStatus).toBe('processing_anonymization')
    expect(store.overview[1].anonymizationStatus).toBe('validated')
    expect(Object.keys(store.pollingHandles)).toEqual(['video:15'])
    expect(get).toHaveBeenCalledWith('/api/anonymization/15/status/', {
      params: { kind: 'report' }
    })
    expect(get).toHaveBeenCalledWith('/api/anonymization/15/status/', { params: { kind: 'video' } })
  })

  it('stops only the vanished typed identity on overview refresh', async () => {
    const store = useAnonymizationStore()
    store.overview = [row('video'), row('pdf')]
    store.startPolling(15, 'pdf')
    store.startPolling(15, 'video')
    get.mockImplementation((url: string) =>
      Promise.resolve({ data: url.includes('quarantine') ? { files: [] } : [row('video')] })
    )
    await store.fetchOverview()
    expect(Object.keys(store.pollingHandles)).toEqual(['video:15'])
    expect(store.isPolling).toBe(true)
  })

  it.each([
    ['validated', 'processing_anonymization', true],
    ['processing_anonymization', 'validated', false]
  ] as const)(
    'tracks a queued video independently from a PDF with the same ID (%s, %s)',
    async (pdfStatus, videoStatus, queued) => {
      const store = useAnonymizationStore()
      store.reimportQueuedIds = [15]
      get.mockImplementation((url: string) =>
        Promise.resolve({
          data: url.includes('quarantine')
            ? { files: [] }
            : [
                withServerPhase({ ...row('pdf'), anonymizationStatus: pdfStatus }),
                withServerPhase({ ...row('video'), anonymizationStatus: videoStatus })
              ]
        })
      )
      await store.fetchOverview()
      expect(store.isVideoReimportQueued(15)).toBe(queued)
    }
  )

  it('retries failed video processing through the existing guarded reimport endpoint', async () => {
    const store = useAnonymizationStore()
    store.overview = [row('pdf'), { ...row('video'), anonymizationStatus: 'failed' }]
    post.mockResolvedValue({ data: { status: 'queued' } })
    get.mockImplementation((url: string) =>
      Promise.resolve({
        data: url.includes('quarantine') ? { files: [] } : [row('pdf'), row('video')]
      })
    )
    const first = store.reimportVideo(15)
    expect(await store.requestVideoReimport(15)).toBe(false)
    expect(await first).toBe(true)
    expect(post).toHaveBeenCalledTimes(1)
    expect(store.pendingVideoReimports.size).toBe(0)
    expect(post).toHaveBeenCalledWith(
      '/api/media/videos/15/reimport/',
      {
        refresh_predictions: false
      },
      { suppressErrorToast: true }
    )
    expect(Object.keys(store.pollingHandles)).toEqual(['video:15'])
  })

  it.each(['Video is marked lost by media integrity', 'Raw video source is missing'])(
    'preserves a rejected retry without changing annotation state: %s',
    async (detail) => {
      const store = useAnonymizationStore()
      store.overview = [
        { ...row('video'), anonymizationStatus: 'failed', annotationStatus: 'validated' }
      ]
      post.mockRejectedValue(new Error(detail))
      expect(await store.reimportVideo(15)).toBe(false)
      expect(store.pendingVideoReimports.size).toBe(0)
      expect(store.overview[0].anonymizationStatus).toBe('failed')
      expect(store.overview[0].annotationStatus).toBe('validated')
      expect(store.error).toBeNull()
      expect(store.pollingHandles).toEqual({})
      expect(get).not.toHaveBeenCalled()
    }
  )
})
