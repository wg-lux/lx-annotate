import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useVideoStore } from '@/stores/videoStore'
import {
  buildSegmentTimestampPayload,
  getFrameOffsetBoundary,
  getAdjacentFrameTimestamp,
  parseVideoFrameNeighborhood,
  requireFrameOffset,
  requireSegmentTimestampRange
} from '@/utils/segmentTimeline'

const VIDEO_ID = 17
const SEGMENT_ID = 91
const REQUESTED_START_SECONDS = 0.041
const REQUESTED_END_SECONDS = 0.109
const CANONICAL_START_SECONDS = 0.043
const CANONICAL_END_SECONDS = 0.112
const UPDATED_START_SECONDS = 0.057
const UPDATED_END_SECONDS = 0.131
const CANONICAL_UPDATED_START_SECONDS = 0.059
const CANONICAL_UPDATED_END_SECONDS = 0.137
const PREVIOUS_FRAME_SECONDS = 0.04
const CURRENT_FRAME_SECONDS = 0.11
const NEXT_FRAME_SECONDS = 0.16
const FOLLOWING_FRAME_SECONDS = 0.24
const REQUESTED_FRAME_SECONDS = 0.12

const axiosMocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn()
}))

vi.mock('@/api/axiosInstance', () => ({
  default: axiosMocks,
  r: (path: string) => path,
  a: (path: string) => path
}))

const axiosGet = axiosMocks.get
const axiosPost = axiosMocks.post

describe('segment timeline contract', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('preserves irregular media timestamps without FPS snapping', () => {
    expect(requireSegmentTimestampRange(REQUESTED_START_SECONDS, REQUESTED_END_SECONDS, 2)).toEqual(
      {
        startTime: REQUESTED_START_SECONDS,
        endTime: REQUESTED_END_SECONDS
      }
    )
    expect(buildSegmentTimestampPayload(REQUESTED_START_SECONDS, REQUESTED_END_SECONDS, 2)).toEqual(
      {
        start_time: REQUESTED_START_SECONDS,
        end_time: REQUESTED_END_SECONDS
      }
    )
  })

  it('fails closed for invalid timestamp ranges', () => {
    expect(() => requireSegmentTimestampRange(Number.NaN, 1)).toThrow(RangeError)
    expect(() => requireSegmentTimestampRange(1, 1)).toThrow(RangeError)
    expect(() => requireSegmentTimestampRange(1, 3, 2)).toThrow(RangeError)
  })

  it('preserves numeric validation at the WebAssembly boundary', () => {
    expect(requireSegmentTimestampRange(0, 1)).toEqual({ startTime: 0, endTime: 1 })
    expect(requireSegmentTimestampRange(0, 1, 1)).toEqual({ startTime: 0, endTime: 1 })
    for (const duration of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, null, '1']) {
      expect(() => requireSegmentTimestampRange(0, 1, duration)).toThrow(
        'Media duration must be finite and positive'
      )
    }
    expect(() => requireSegmentTimestampRange('0', 1)).toThrow(
      'Segment timestamps must be finite'
    )
    expect(() => requireFrameOffset('1')).toThrow('Frame offset must be a safe integer')

    const last = { frameNumber: Number.MAX_SAFE_INTEGER, timestamp: 12.75 }
    const neighborhood = { current: last, frames: [last] }
    expect(getFrameOffsetBoundary(neighborhood, 0)).toBe(last)
    expect(() => getFrameOffsetBoundary(neighborhood, 1)).toThrow(
      'Destination frame number exceeds the safe integer range'
    )
  })

  it('rejects invalid ordinals even when the offset would make their sum valid', () => {
    const first = { frameNumber: 0, timestamp: 0.125 }
    const neighborhood = { current: first, frames: [first] }
    for (const [frameNumber, offset] of [
      [-1, 1],
      [Number.MAX_SAFE_INTEGER + 1, -1],
      [0.5, 1]
    ]) {
      expect(() =>
        getFrameOffsetBoundary({ ...neighborhood, current: { ...first, frameNumber } }, offset)
      ).toThrow('Destination frame number exceeds the safe integer range')
    }
    expect(getFrameOffsetBoundary(neighborhood, -Number.MAX_SAFE_INTEGER)).toBeNull()
  })

  it('validates the final safe ordinal and rejects holes in the frame window', () => {
    const last = { frameNumber: Number.MAX_SAFE_INTEGER, timestamp: 12.75 }
    const neighborhood = {
      videoId: VIDEO_ID,
      requestedTimestamp: last.timestamp,
      timelineVersion: 'pts_v1',
      timestampMapping: 'ffprobe_pts',
      previous: null,
      current: last,
      next: null,
      frames: [last]
    }
    expect(parseVideoFrameNeighborhood(neighborhood)).toEqual(neighborhood)
    const sparseFrames = Array<unknown>(2)
    sparseFrames[1] = last
    expect(() =>
      parseVideoFrameNeighborhood({ ...neighborhood, frames: sparseFrames })
    ).toThrow('Window 0 frame boundary is missing')
  })

  it('rejects duplicate or nonconsecutive ordinals and nonincreasing timestamps', () => {
    const current = { frameNumber: 1, timestamp: CURRENT_FRAME_SECONDS }
    for (const next of [
      { frameNumber: 1, timestamp: NEXT_FRAME_SECONDS },
      { frameNumber: 3, timestamp: NEXT_FRAME_SECONDS },
      { frameNumber: 2, timestamp: CURRENT_FRAME_SECONDS },
      { frameNumber: 2, timestamp: PREVIOUS_FRAME_SECONDS }
    ]) {
      expect(() =>
        parseVideoFrameNeighborhood({
          videoId: VIDEO_ID,
          requestedTimestamp: REQUESTED_FRAME_SECONDS,
          timelineVersion: 'pts_v1',
          timestampMapping: 'ffprobe_pts',
          previous: null,
          current,
          next,
          frames: [current, next]
        })
      ).toThrow('Frame neighborhood window is inconsistent')
    }
  })

  it('uses only validated backend PTS for adjacent-frame navigation', () => {
    const neighborhood = parseVideoFrameNeighborhood({
      videoId: VIDEO_ID,
      requestedTimestamp: REQUESTED_FRAME_SECONDS,
      timelineVersion: 'pts_v1',
      timestampMapping: 'ffprobe_pts',
      previous: { frameNumber: 1, timestamp: PREVIOUS_FRAME_SECONDS },
      current: { frameNumber: 2, timestamp: CURRENT_FRAME_SECONDS },
      next: { frameNumber: 3, timestamp: NEXT_FRAME_SECONDS },
      frames: [
        { frameNumber: 0, timestamp: 0 },
        { frameNumber: 1, timestamp: PREVIOUS_FRAME_SECONDS },
        { frameNumber: 2, timestamp: CURRENT_FRAME_SECONDS },
        { frameNumber: 3, timestamp: NEXT_FRAME_SECONDS },
        { frameNumber: 4, timestamp: FOLLOWING_FRAME_SECONDS }
      ]
    })

    expect(getAdjacentFrameTimestamp(neighborhood, -1)).toBe(PREVIOUS_FRAME_SECONDS)
    expect(getAdjacentFrameTimestamp(neighborhood, 1)).toBe(NEXT_FRAME_SECONDS)
    expect(getFrameOffsetBoundary(neighborhood, 2)).toEqual({
      frameNumber: 4,
      timestamp: FOLLOWING_FRAME_SECONDS
    })
    expect(getFrameOffsetBoundary(neighborhood, -2)).toEqual({ frameNumber: 0, timestamp: 0 })
    expect(getFrameOffsetBoundary(neighborhood, 0)).toEqual(neighborhood.current)
    expect(getFrameOffsetBoundary(neighborhood, 3)).toBeNull()
    expect(getFrameOffsetBoundary(neighborhood, -3)).toBeNull()
    expect(() => getFrameOffsetBoundary(neighborhood, 0.5)).toThrow(RangeError)
    expect(() => getFrameOffsetBoundary(neighborhood, Number.POSITIVE_INFINITY)).toThrow(RangeError)
    expect(() =>
      parseVideoFrameNeighborhood({
        ...neighborhood,
        next: { frameNumber: 3, timestamp: 0.1 }
      })
    ).toThrow(TypeError)
    expect(() => parseVideoFrameNeighborhood({ ...neighborhood, next: null })).toThrow(TypeError)
    expect(() =>
      parseVideoFrameNeighborhood({
        ...neighborhood,
        next: { frameNumber: 3, timestamp: 0.17 }
      })
    ).toThrow(TypeError)
    for (const invalid of [null, '', '0.12', Number.NaN, Number.POSITIVE_INFINITY, -1]) {
      expect(() =>
        parseVideoFrameNeighborhood({ ...neighborhood, requestedTimestamp: invalid })
      ).toThrow(RangeError)
      expect(() =>
        parseVideoFrameNeighborhood({
          ...neighborhood,
          current: { frameNumber: 2, timestamp: invalid }
        })
      ).toThrow(RangeError)
    }
    for (const invalid of [null, '2', -1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() =>
        parseVideoFrameNeighborhood({
          ...neighborhood,
          current: { frameNumber: invalid, timestamp: CURRENT_FRAME_SECONDS }
        })
      ).toThrow(TypeError)
    }
  })

  it('requests the canonical frame neighborhood without an FPS fallback', async () => {
    const store = useVideoStore()
    axiosGet.mockResolvedValueOnce({
      data: {
        videoId: VIDEO_ID,
        requestedTimestamp: REQUESTED_FRAME_SECONDS,
        timelineVersion: 'pts_v1',
        timestampMapping: 'ffprobe_pts',
        previous: { frameNumber: 1, timestamp: PREVIOUS_FRAME_SECONDS },
        current: { frameNumber: 2, timestamp: CURRENT_FRAME_SECONDS },
        next: { frameNumber: 3, timestamp: NEXT_FRAME_SECONDS },
        frames: [
          { frameNumber: 0, timestamp: 0 },
          { frameNumber: 1, timestamp: PREVIOUS_FRAME_SECONDS },
          { frameNumber: 2, timestamp: CURRENT_FRAME_SECONDS },
          { frameNumber: 3, timestamp: NEXT_FRAME_SECONDS },
          { frameNumber: 4, timestamp: FOLLOWING_FRAME_SECONDS }
        ]
      }
    })

    axiosGet.mockResolvedValueOnce({
      data: {
        videoId: VIDEO_ID,
        requestedTimestamp: NEXT_FRAME_SECONDS,
        timelineVersion: 'pts_v1',
        timestampMapping: 'ffprobe_pts',
        previous: { frameNumber: 2, timestamp: CURRENT_FRAME_SECONDS },
        current: { frameNumber: 3, timestamp: NEXT_FRAME_SECONDS },
        next: { frameNumber: 4, timestamp: FOLLOWING_FRAME_SECONDS },
        frames: [
          { frameNumber: 2, timestamp: CURRENT_FRAME_SECONDS },
          { frameNumber: 3, timestamp: NEXT_FRAME_SECONDS },
          { frameNumber: 4, timestamp: FOLLOWING_FRAME_SECONDS }
        ]
      }
    })

    await expect(
      store.resolveAdjacentFrameTimestamp(VIDEO_ID, REQUESTED_FRAME_SECONDS, 1)
    ).resolves.toBe(NEXT_FRAME_SECONDS)
    await expect(
      store.resolveAdjacentFrameTimestamp(VIDEO_ID, NEXT_FRAME_SECONDS, 1)
    ).resolves.toBe(FOLLOWING_FRAME_SECONDS)
    expect(axiosGet).toHaveBeenCalledWith('media/videos/17/timeline/frame-neighborhood/', {
      params: { timestamp: REQUESTED_FRAME_SECONDS, radius: 12 },
      suppressErrorToast: true
    })
    expect(axiosGet).toHaveBeenCalledTimes(2)
  })

  it('refetches repeated steps after a same-video generation changes', async () => {
    const store = useVideoStore()
    const response = (currentIndex: number, lastTimestamp: number) => {
      const frames = [
        { frameNumber: 0, timestamp: CURRENT_FRAME_SECONDS },
        { frameNumber: 1, timestamp: NEXT_FRAME_SECONDS },
        { frameNumber: 2, timestamp: lastTimestamp }
      ]
      return {
        data: {
          videoId: VIDEO_ID,
          requestedTimestamp: frames[currentIndex].timestamp,
          timelineVersion: 'pts_v1',
          timestampMapping: 'ffprobe_pts',
          previous: frames[currentIndex - 1] ?? null,
          current: frames[currentIndex],
          next: frames[currentIndex + 1],
          frames
        }
      }
    }
    axiosGet.mockResolvedValueOnce(response(0, FOLLOWING_FRAME_SECONDS))
    axiosGet.mockResolvedValueOnce(response(1, 0.35))

    await expect(
      store.resolveAdjacentFrameTimestamp(VIDEO_ID, CURRENT_FRAME_SECONDS, 1)
    ).resolves.toBe(NEXT_FRAME_SECONDS)
    await expect(
      store.resolveAdjacentFrameTimestamp(VIDEO_ID, NEXT_FRAME_SECONDS, 1)
    ).resolves.toBe(0.35)
    expect(axiosGet).toHaveBeenCalledTimes(2)
  })

  it('rejects invalid frame offsets before making a request', async () => {
    const store = useVideoStore()
    for (const offset of [0.5, Number.NaN, Number.POSITIVE_INFINITY, 51, -51]) {
      await expect(
        store.resolveFrameOffsetTimestamp(VIDEO_ID, CURRENT_FRAME_SECONDS, offset)
      ).rejects.toThrow(RangeError)
    }
    expect(axiosGet).not.toHaveBeenCalled()
  })

  it('skips multiple frames using the requested backend window and exact timestamp', async () => {
    const store = useVideoStore()
    const frames = Array.from({ length: 14 }, (_, frameNumber) => ({
      frameNumber,
      timestamp: 2 + frameNumber * frameNumber / 100
    }))
    axiosGet.mockResolvedValueOnce({
      data: {
        videoId: VIDEO_ID,
        requestedTimestamp: 2,
        timelineVersion: 'pts_v1',
        timestampMapping: 'ffprobe_pts',
        previous: null,
        current: frames[0],
        next: frames[1],
        frames
      }
    })

    await expect(store.resolveFrameOffsetTimestamp(VIDEO_ID, 2, 13)).resolves.toBe(3.69)
    expect(axiosGet).toHaveBeenCalledWith('media/videos/17/timeline/frame-neighborhood/', {
      params: { timestamp: 2, radius: 13 },
      suppressErrorToast: true
    })
  })

  it('sends timestamps and adopts canonical PTS-derived boundaries from the backend', async () => {
    const store = useVideoStore()
    store.setVideo({
      id: VIDEO_ID,
      isAnnotated: false,
      errorMessage: '',
      segments: [],
      videoUrl: '',
      status: 'available',
      assignedUser: null,
      duration: 2,
      fps: 29.97,
      frameCount: 60
    })

    axiosGet.mockResolvedValueOnce({
      data: [{ id: 4, name: 'polyp', color: '#ff0000' }]
    })
    await store.fetchLabels()

    axiosPost.mockResolvedValueOnce({
      data: {
        created: [
          {
            clientId: -1,
            segment: {
              id: SEGMENT_ID,
              videoId: VIDEO_ID,
              labelId: 4,
              labelName: 'polyp',
              startTime: CANONICAL_START_SECONDS,
              endTime: CANONICAL_END_SECONDS,
              startFrameNumber: 1,
              endFrameNumber: 3
            }
          }
        ],
        updated: [],
        deleted: []
      }
    })

    const created = await store.createSegment(
      VIDEO_ID,
      'polyp',
      REQUESTED_START_SECONDS,
      REQUESTED_END_SECONDS
    )
    const payload = axiosPost.mock.calls[0][1] as {
      creates: Array<Record<string, unknown>>
    }

    expect(payload).toMatchObject({
      defer_annotation_sync: true,
      creates: [
        {
          label_id: 4,
          start_time: REQUESTED_START_SECONDS,
          end_time: REQUESTED_END_SECONDS,
          export_segment: false
        }
      ]
    })
    expect(payload.creates[0]).not.toHaveProperty('start_frame_number')
    expect(payload.creates[0]).not.toHaveProperty('end_frame_number')
    expect(created).toMatchObject({
      id: SEGMENT_ID,
      startTime: CANONICAL_START_SECONDS,
      endTime: CANONICAL_END_SECONDS,
      startFrameNumber: 1,
      endFrameNumber: 3
    })

    axiosPost.mockResolvedValueOnce({
      data: {
        created: [],
        updated: [
          {
            id: SEGMENT_ID,
            videoId: VIDEO_ID,
            labelId: 4,
            labelName: 'polyp',
            startTime: CANONICAL_UPDATED_START_SECONDS,
            endTime: CANONICAL_UPDATED_END_SECONDS,
            startFrameNumber: 2,
            endFrameNumber: 4
          }
        ],
        deleted: []
      }
    })

    const updated = await store.updateSegmentAPI(SEGMENT_ID, {
      startTime: UPDATED_START_SECONDS,
      endTime: UPDATED_END_SECONDS,
      start_frame_number: 999,
      end_frame_number: 1000
    })
    const updatePayload = axiosPost.mock.calls[1][1] as {
      updates: Array<Record<string, unknown>>
    }

    expect(updated).toBe(true)
    expect(updatePayload.updates[0]).toMatchObject({
      id: SEGMENT_ID,
      start_time: UPDATED_START_SECONDS,
      end_time: UPDATED_END_SECONDS
    })
    expect(updatePayload.updates[0]).not.toHaveProperty('start_frame_number')
    expect(updatePayload.updates[0]).not.toHaveProperty('end_frame_number')
    expect(store.segmentsByLabel.polyp[0]).toMatchObject({
      startTime: CANONICAL_UPDATED_START_SECONDS,
      endTime: CANONICAL_UPDATED_END_SECONDS,
      startFrameNumber: 2,
      endFrameNumber: 4
    })
  })
})
