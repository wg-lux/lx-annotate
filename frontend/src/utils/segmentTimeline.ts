import encodedWasm from 'virtual:segment-timeline-wasm'
import { instantiateRustWasm } from './instantiateRustWasm'

interface TimelineWasm {
  is_presentation_timestamp(value: number): number
  is_safe_integer(value: number): number
  validate_frame_boundary(frameNumber: number, timestamp: number): number
  validate_segment_range(start: number, end: number, duration: number, hasDuration: number): number
  is_following_frame(previousNumber: number, previousTime: number, frameNumber: number, time: number): number
  frame_offset_target(frameNumber: number, offset: number): number
}

let timelineWasm: TimelineWasm | undefined

function timing(): TimelineWasm {
  if (!timelineWasm) {
    timelineWasm = instantiateRustWasm(encodedWasm) as unknown as TimelineWasm
  }
  return timelineWasm
}

// The WebAssembly ABI coerces arguments. Reject other JavaScript types before calling it.
function wasmNumber(value: unknown): number {
  return typeof value === 'number' ? value : Number.NaN
}

export type FrameStepDirection = -1 | 1

export interface VideoFrameBoundary {
  frameNumber: number
  timestamp: number
}

export interface VideoFrameNeighborhood {
  videoId: number
  requestedTimestamp: number
  timelineVersion: 'pts_v1' | 'legacy_cfr_v1'
  timestampMapping: 'ffprobe_pts' | 'rational_cfr'
  current: VideoFrameBoundary
  previous: VideoFrameBoundary | null
  next: VideoFrameBoundary | null
  frames: VideoFrameBoundary[]
}

export interface SegmentTimestampRange {
  startTime: number
  endTime: number
}

export interface SegmentTimestampPayload {
  start_time: number
  end_time: number
}

/** Validate a presentation timestamp without coercing absent values to zero. */
export function requirePresentationTimestamp(value: unknown): number {
  if (typeof value !== 'number' || timing().is_presentation_timestamp(value) === 0) {
    throw new RangeError('Presentation timestamp must be finite and non-negative')
  }
  return value
}

export function requireFrameOffset(offset: unknown): number {
  if (typeof offset !== 'number' || timing().is_safe_integer(offset) === 0) {
    throw new RangeError('Frame offset must be a safe integer')
  }
  return offset
}

/**
 * Validate media timestamps without deriving or snapping them through FPS.
 * The backend owns the PTS-to-frame mapping and returns canonical boundaries.
 */
export function requireSegmentTimestampRange(
  start: unknown,
  end: unknown,
  mediaDuration?: unknown
): SegmentTimestampRange {
  const startTime = wasmNumber(start)
  const endTime = wasmNumber(end)
  const result = timing().validate_segment_range(
    startTime,
    endTime,
    wasmNumber(mediaDuration),
    Number(mediaDuration !== undefined)
  )
  switch (result) {
    case 0:
      return { startTime, endTime }
    case 1:
      throw new RangeError('Segment timestamps must be finite')
    case 2:
      throw new RangeError('Segment timestamps must define a positive range')
    case 3:
      throw new RangeError('Media duration must be finite and positive')
    case 4:
      throw new RangeError('Segment timestamps exceed the media duration')
    default:
      throw new Error('Unsupported WebAssembly segment validation result')
  }
}

export function buildSegmentTimestampPayload(
  startTime: number,
  endTime: number,
  mediaDuration?: number
): SegmentTimestampPayload {
  const range = requireSegmentTimestampRange(startTime, endTime, mediaDuration)
  return {
    start_time: range.startTime,
    end_time: range.endTime
  }
}

function frameBoundaryLabel(field: string | number): string {
  return typeof field === 'number' ? `Window ${String(field)}` : field
}

function requireFrameBoundary(value: unknown, field: string | number): VideoFrameBoundary {
  if (!value || typeof value !== 'object') {
    throw new TypeError(`${frameBoundaryLabel(field)} frame boundary is missing`)
  }
  const record = value as Record<string, unknown>
  const frameNumber = wasmNumber(record.frameNumber)
  const timestamp = wasmNumber(record.timestamp)
  switch (timing().validate_frame_boundary(frameNumber, timestamp)) {
    case 0:
      return { frameNumber, timestamp }
    case 1:
      throw new RangeError('Presentation timestamp must be finite and non-negative')
    case 2:
      throw new TypeError(`${frameBoundaryLabel(field)} frame number is invalid`)
    default:
      throw new Error('Unsupported WebAssembly frame boundary validation result')
  }
}

function requireTimelineVersion(value: unknown): VideoFrameNeighborhood['timelineVersion'] {
  if (value !== 'pts_v1' && value !== 'legacy_cfr_v1') {
    throw new TypeError('Frame neighborhood timeline version is unsupported')
  }
  return value
}

function requireTimestampMapping(value: unknown): VideoFrameNeighborhood['timestampMapping'] {
  if (value !== 'ffprobe_pts' && value !== 'rational_cfr') {
    throw new TypeError('Frame neighborhood timestamp mapping is unsupported')
  }
  return value
}

function requireFrameWindow(value: unknown): VideoFrameBoundary[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new TypeError('Frame neighborhood window is missing')
  }
  const window: unknown[] = value
  const frames: VideoFrameBoundary[] = []
  for (let index = 0; index < window.length; index += 1) {
    frames.push(requireFrameBoundary(window[index], index))
  }
  for (let index = 1; index < frames.length; index += 1) {
    const previous = frames[index - 1]
    const current = frames[index]
    const followsPrevious = timing().is_following_frame(
      previous.frameNumber,
      previous.timestamp,
      current.frameNumber,
      current.timestamp
    )
    if (followsPrevious === 0) {
      throw new TypeError('Frame neighborhood window is inconsistent')
    }
  }
  return frames
}

function requireAdjacentBoundary(
  adjacent: VideoFrameBoundary | null,
  expected: VideoFrameBoundary | undefined,
  label: 'Previous' | 'Next'
): void {
  if (
    adjacent?.frameNumber !== expected?.frameNumber ||
    adjacent?.timestamp !== expected?.timestamp
  ) {
    throw new TypeError(`${label} frame boundary is inconsistent`)
  }
}

/** Validate the backend-owned PTS neighborhood before using it for navigation. */
export function parseVideoFrameNeighborhood(value: unknown): VideoFrameNeighborhood {
  if (!value || typeof value !== 'object') {
    throw new TypeError('Frame neighborhood response is invalid')
  }
  const record = value as Record<string, unknown>
  const videoId = record.videoId
  const requestedTimestamp = requirePresentationTimestamp(record.requestedTimestamp)
  if (typeof videoId !== 'number' || timing().is_safe_integer(videoId) === 0 || videoId <= 0) {
    throw new TypeError('Frame neighborhood video ID is invalid')
  }
  const timelineVersion = requireTimelineVersion(record.timelineVersion)
  const timestampMapping = requireTimestampMapping(record.timestampMapping)
  const current = requireFrameBoundary(record.current, 'Current')
  const previous =
    record.previous == null ? null : requireFrameBoundary(record.previous, 'Previous')
  const next = record.next == null ? null : requireFrameBoundary(record.next, 'Next')
  const frames = requireFrameWindow(record.frames)
  const currentIndex = frames.findIndex((frame) => frame.frameNumber === current.frameNumber)
  if (frames[currentIndex]?.timestamp !== current.timestamp) {
    throw new TypeError('Current frame is not part of the neighborhood window')
  }
  requireAdjacentBoundary(previous, frames[currentIndex - 1], 'Previous')
  requireAdjacentBoundary(next, frames[currentIndex + 1], 'Next')

  return {
    videoId,
    requestedTimestamp,
    timelineVersion,
    timestampMapping,
    current,
    previous,
    next,
    frames
  }
}

/** Select by ordinal offset, then return the backend's unchanged timestamp. */
export function getFrameOffsetBoundary(
  neighborhood: Pick<VideoFrameNeighborhood, 'current' | 'frames'>,
  offset: unknown
): VideoFrameBoundary | null {
  const targetFrameNumber = timing().frame_offset_target(
    wasmNumber(neighborhood.current.frameNumber),
    wasmNumber(offset)
  )
  if (Number.isNaN(targetFrameNumber)) {
    requireFrameOffset(offset)
    throw new RangeError('Destination frame number exceeds the safe integer range')
  }
  if (targetFrameNumber < 0) {
    return null
  }
  return neighborhood.frames.find((frame) => frame.frameNumber === targetFrameNumber) ?? null
}

export function getAdjacentFrameBoundary(
  neighborhood: VideoFrameNeighborhood,
  direction: FrameStepDirection
): VideoFrameBoundary | null {
  return getFrameOffsetBoundary(neighborhood, direction)
}

export function getAdjacentFrameTimestamp(
  neighborhood: VideoFrameNeighborhood,
  direction: FrameStepDirection
): number | null {
  return getAdjacentFrameBoundary(neighborhood, direction)?.timestamp ?? null
}
