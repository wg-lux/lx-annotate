import axiosInstance, { r, silentRequestConfig } from '@/api/axiosInstance'

/**
 * Read-only electrosurgical (HF generator) measurement endpoints of endoreg-db.
 * Frames are aligned by lx_dtypes `electrical_frame_window_v1` on the published
 * generation's presentation timestamps; the frontend never derives timing from
 * nominal frames per second and never fills gaps.
 */

export type ElectrosurgicalQuantity =
  | 'voltage_peak'
  | 'voltage_rms'
  | 'current_rms'
  | 'power'
  | 'impedance'
  | 'energy'
  | 'activation'

export type ElectrosurgicalUnit = 'V' | 'A' | 'W' | 'Ohm' | 'J' | '1'

export type ElectricalFrameWindowStatus =
  | 'complete'
  | 'outside_synchronization'
  | 'outside_electrical_recording'
  | 'sample_gap'
  | 'insufficient_samples'
  | 'unbounded_interval'

export interface ElectricalChannelDescriptor {
  channelId: string
  quantity: ElectrosurgicalQuantity
  unit: ElectrosurgicalUnit
}

export interface ElectricalMeasurementSummary {
  id: number
  sourceSha256: string
  parserId: string
  parserVersion: string
  sampleCount: number
  channels: ElectricalChannelDescriptor[]
  importedAt: string
}

export interface ElectricalMeasurementsOverview {
  videoId: number
  generationContentHash: string | null
  timelineVersion: 'pts_v1'
  algorithm: 'electrical_frame_window_v1'
  electricalMatchingEligible: boolean
  ineligibilityCode: string | null
  ineligibilityReason: string | null
  totalFrameCount: number | null
  maxFramesPerRequest: number
  measurements: ElectricalMeasurementSummary[]
}

export interface ElectricalChannelStatistics {
  channelId: string
  quantity: ElectrosurgicalQuantity
  unit: ElectrosurgicalUnit
  mean: number
  minimum: number
  maximum: number
}

export interface ElectricalFrameWindow {
  outputFrameIndex: number
  presentationTimestamp: number
  presentationTimeSeconds: number
  status: ElectricalFrameWindowStatus
  channels: ElectricalChannelStatistics[]
}

export interface ElectricalAlignmentIdentity {
  algorithm: 'electrical_frame_window_v1'
  generationContentHash: string
  measurementSourceSha256: string
  status: 'complete' | 'incomplete'
}

export interface ElectricalAlignedFramesPage {
  videoId: number
  measurementId: number
  timelineVersion: 'pts_v1'
  alignment: ElectricalAlignmentIdentity
  range: {
    firstFrame: number
    frameCount: number
    totalFrameCount: number
    nextFirstFrame: number | null
  }
  frames: ElectricalFrameWindow[]
}

export interface ElectricalFramesRequest {
  videoId: number
  measurementId: number
  generationContentHash: string
  measurementSourceSha256: string
  firstFrame: number
  frameCount: number
  totalFrameCount: number
  channel: ElectricalChannelDescriptor
}

// Response types name the supported protocol; the server's values are still checked at runtime.
export function isSupportedElectricalProtocol(timelineVersion: string, algorithm: string): boolean {
  return timelineVersion === 'pts_v1' && algorithm === 'electrical_frame_window_v1'
}

const FRAME_STATUSES: ReadonlySet<string> = new Set<ElectricalFrameWindowStatus>([
  'complete',
  'outside_synchronization',
  'outside_electrical_recording',
  'sample_gap',
  'insufficient_samples',
  'unbounded_interval'
])

function requireFrame(frame: ElectricalFrameWindow, channel: ElectricalChannelDescriptor): void {
  if (
    !Number.isSafeInteger(frame.outputFrameIndex) ||
    !Number.isFinite(frame.presentationTimeSeconds) ||
    !FRAME_STATUSES.has(frame.status) ||
    !Array.isArray(frame.channels) ||
    (frame.status === 'complete') !== frame.channels.length > 0
  ) {
    throw new TypeError('Electrical frame window response is inconsistent')
  }
  frame.channels.forEach((statistics) => { requireStatistics(statistics, channel) })
}

function requireStatistics(statistics: ElectricalChannelStatistics, channel: ElectricalChannelDescriptor): void {
  if (
    statistics.channelId !== channel.channelId ||
    statistics.quantity !== channel.quantity || statistics.unit !== channel.unit ||
    ![statistics.mean, statistics.minimum, statistics.maximum].every(Number.isFinite) ||
    statistics.minimum > statistics.mean || statistics.mean > statistics.maximum
  ) throw new TypeError('Electrical channel statistics are inconsistent')
}

export async function fetchElectricalMeasurements(
  videoId: number,
  signal?: AbortSignal
): Promise<ElectricalMeasurementsOverview> {
  const { data } = await axiosInstance.get<ElectricalMeasurementsOverview>(
    r(`media/videos/${String(videoId)}/electrical-measurements/`),
    silentRequestConfig({ signal })
  )
  if (data.videoId !== videoId || !Array.isArray(data.measurements)) {
    throw new TypeError('Unexpected electrical measurement response')
  }
  return data
}

function requirePageRange(page: ElectricalAlignedFramesPage, request: ElectricalFramesRequest): void {
  const range = page.range
  const count = Math.min(request.frameCount, range.totalFrameCount - request.firstFrame)
  const end = request.firstFrame + count
  if (
    range.totalFrameCount !== request.totalFrameCount || count <= 0 ||
    range.frameCount !== count || page.frames.length !== count ||
    range.nextFirstFrame !== (end < range.totalFrameCount ? end : null)
  ) throw new TypeError('Electrical frame pagination is inconsistent')
}

/** Query parameters are sent as snake_case; axiosInstance only converts bodies. */
export async function fetchElectricalAlignedFrames(
  request: ElectricalFramesRequest,
  signal?: AbortSignal
): Promise<ElectricalAlignedFramesPage> {
  const { data } = await axiosInstance.get<ElectricalAlignedFramesPage>(
    r(
      `media/videos/${String(request.videoId)}/electrical-measurements/${String(request.measurementId)}/frames/`
    ),
    silentRequestConfig({
      signal,
      params: {
        generation_content_hash: request.generationContentHash,
        first_frame: request.firstFrame,
        frame_count: request.frameCount,
        channel_id: request.channel.channelId
      }
    })
  )
  if (
    !isSupportedElectricalProtocol(data.timelineVersion, data.alignment.algorithm) ||
    data.alignment.measurementSourceSha256 !== request.measurementSourceSha256 ||
    data.videoId !== request.videoId ||
    data.measurementId !== request.measurementId ||
    data.alignment.generationContentHash !== request.generationContentHash ||
    data.range.firstFrame !== request.firstFrame
  ) {
    throw new TypeError('Electrical alignment belongs to another video, series or generation')
  }
  requirePageRange(data, request)
  data.frames.forEach((frame, index) => {
    requireFrame(frame, request.channel)
    if (frame.outputFrameIndex !== request.firstFrame + index) {
      throw new TypeError('Electrical frames are not consecutive')
    }
  })
  return data
}
