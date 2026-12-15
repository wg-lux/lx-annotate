import type {
  ElectricalChannelDescriptor,
  ElectricalFrameWindow,
  ElectricalFrameWindowStatus,
  ElectrosurgicalQuantity,
  ElectrosurgicalUnit
} from '@/api/electricalMeasurementsApi'

/** Per-viewer opt-in; the lane is off unless this browser stored `true`. */
export const ELECTRICAL_LANE_STORAGE_KEY = 'lxAnnotate.electricalLane.v1'

/** Reading `localStorage` itself can throw when site data is blocked. */
function browserStorage(): Storage | undefined {
  return typeof globalThis.localStorage === 'undefined' ? undefined : globalThis.localStorage
}

export function loadElectricalLaneEnabled(storage?: Storage | null): boolean {
  try {
    const target = storage === undefined ? browserStorage() : storage
    return target?.getItem(ELECTRICAL_LANE_STORAGE_KEY) === 'true'
  } catch {
    return false
  }
}

/** Returns false when the browser refuses storage; the toggle still applies for this page. */
export function saveElectricalLaneEnabled(enabled: boolean, storage?: Storage | null): boolean {
  try {
    const target = storage === undefined ? browserStorage() : storage
    if (!target) return false
    target.setItem(ELECTRICAL_LANE_STORAGE_KEY, enabled ? 'true' : 'false')
    return true
  } catch {
    return false
  }
}

/** UCUM unit codes rendered as their customary symbols. */
export function unitSymbol(unit: ElectrosurgicalUnit): string {
  switch (unit) {
    case 'Ohm':
      return 'Ω'
    case '1':
      return ''
    case 'V':
    case 'A':
    case 'W':
    case 'J':
      return unit
  }
}

const QUANTITY_LABELS: Readonly<Record<ElectrosurgicalQuantity, string>> = {
  voltage_peak: 'Spitzenspannung',
  voltage_rms: 'Effektivspannung',
  current_rms: 'Effektivstrom',
  power: 'Leistung',
  impedance: 'Impedanz',
  energy: 'Energie (kumuliert)',
  activation: 'HF-Aktivierung (Anteil)'
}

export function channelLabel(channel: ElectricalChannelDescriptor): string {
  const symbol = unitSymbol(channel.unit)
  const quantity = QUANTITY_LABELS[channel.quantity]
  return symbol ? `${quantity} [${symbol}] · ${channel.channelId}` : `${quantity} · ${channel.channelId}`
}

export const FRAME_STATUS_LABELS: Readonly<Record<ElectricalFrameWindowStatus, string>> = {
  complete: 'Vollständig',
  sample_gap: 'Messlücke',
  outside_synchronization: 'Außerhalb der Synchronisation',
  outside_electrical_recording: 'Außerhalb der elektrischen Aufzeichnung',
  insufficient_samples: 'Zu wenige Messwerte',
  unbounded_interval: 'Offenes Frame-Ende'
}

/**
 * Conservative default: power if the series has it, otherwise the first channel.
 * Clinical default channels are not approved yet; viewers can choose any channel.
 */
export function defaultChannelId(channels: ElectricalChannelDescriptor[]): string | null {
  return channels.find((channel) => channel.quantity === 'power')?.channelId ?? channels.at(0)?.channelId ?? null
}

export interface ElectricalTrackPoint {
  time: number
  mean: number
  minimum: number
  maximum: number
}

export interface ElectricalTrackGap {
  start: number
  end: number
  status: Exclude<ElectricalFrameWindowStatus, 'complete'>
  frameCount: number
}

export interface ElectricalTracks {
  /** Each run is drawn as its own line; nothing connects separate runs. */
  runs: ElectricalTrackPoint[][]
  gaps: ElectricalTrackGap[]
  valueMin: number | null
  valueMax: number | null
}

function appendGap(gaps: ElectricalTrackGap[], gap: ElectricalTrackGap): void {
  const last = gaps.at(-1)
  if (last && last.status === gap.status && last.end === gap.start) {
    last.end = gap.end
    last.frameCount += gap.frameCount
  } else {
    gaps.push(gap)
  }
}

function gapEnd(frame: ElectricalFrameWindow, next: ElectricalFrameWindow | undefined, duration: number): number {
  return next && next.outputFrameIndex === frame.outputFrameIndex + 1
    ? next.presentationTimeSeconds
    : Math.max(frame.presentationTimeSeconds, duration)
}

/**
 * Split aligned frames into contiguous complete runs and explicit gap intervals.
 * A run breaks at every non-complete frame and at every missing frame index, so
 * no line is ever drawn across a gap. Times are the backend's PTS seconds.
 */
export function buildElectricalTracks(
  frames: readonly ElectricalFrameWindow[],
  channelId: string,
  duration: number
): ElectricalTracks {
  const ordered = [...frames].sort((a, b) => a.outputFrameIndex - b.outputFrameIndex)
  const runs: ElectricalTrackPoint[][] = []
  const gaps: ElectricalTrackGap[] = []
  let run: ElectricalTrackPoint[] = []
  let valueMin: number | null = null
  let valueMax: number | null = null
  const closeRun = (): void => {
    if (run.length) runs.push(run)
    run = []
  }
  ordered.forEach((frame, index) => {
    const previous = index > 0 ? ordered[index - 1] : undefined
    if (previous && frame.outputFrameIndex !== previous.outputFrameIndex + 1) closeRun()
    if (frame.status !== 'complete') {
      closeRun()
      const end = gapEnd(frame, ordered.at(index + 1), duration)
      appendGap(gaps, { start: frame.presentationTimeSeconds, end, status: frame.status, frameCount: 1 })
      return
    }
    const statistics = frame.channels.find((channel) => channel.channelId === channelId)
    if (!statistics) {
      closeRun()
      return
    }
    run.push({
      time: frame.presentationTimeSeconds,
      mean: statistics.mean,
      minimum: statistics.minimum,
      maximum: statistics.maximum
    })
    valueMin = valueMin === null ? statistics.minimum : Math.min(valueMin, statistics.minimum)
    valueMax = valueMax === null ? statistics.maximum : Math.max(valueMax, statistics.maximum)
  })
  closeRun()
  return { runs, gaps, valueMin, valueMax }
}

export function gapStatusCounts(
  gaps: readonly ElectricalTrackGap[]
): Partial<Record<ElectricalTrackGap['status'], number>> {
  const counts: Partial<Record<ElectricalTrackGap['status'], number>> = {}
  for (const gap of gaps) counts[gap.status] = (counts[gap.status] ?? 0) + gap.frameCount
  return counts
}
