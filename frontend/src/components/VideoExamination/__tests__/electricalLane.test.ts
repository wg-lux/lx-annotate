import { describe, expect, it } from 'vitest'
import type { ElectricalFrameWindow } from '@/api/electricalMeasurementsApi'
import {
  ELECTRICAL_LANE_STORAGE_KEY,
  buildElectricalTracks,
  defaultChannelId,
  loadElectricalLaneEnabled,
  saveElectricalLaneEnabled,
  unitSymbol
} from '../electricalLane'

function memoryStorage(initial: Record<string, string> = {}): Storage {
  const values = new Map(Object.entries(initial))
  return {
    get length() {
      return values.size
    },
    clear: () => { values.clear() },
    getItem: (key: string) => values.get(key) ?? null,
    key: (index: number) => [...values.keys()][index] ?? null,
    removeItem: (key: string) => values.delete(key),
    setItem: (key: string, value: string) => values.set(key, value)
  }
}

const throwingStorage = {
  getItem: () => {
    throw new Error('blocked')
  },
  setItem: () => {
    throw new Error('blocked')
  }
} as unknown as Storage

function frame(index: number, status: ElectricalFrameWindow['status'], mean = index): ElectricalFrameWindow {
  return {
    outputFrameIndex: index,
    presentationTimestamp: index * 40,
    presentationTimeSeconds: index * 0.04,
    status,
    channels:
      status === 'complete'
        ? [{ channelId: 'power', quantity: 'power', unit: 'W', mean, minimum: mean - 1, maximum: mean + 1 }]
        : []
  }
}

describe('electrical lane preference', () => {
  it('is off by default and persists explicit choices', () => {
    const storage = memoryStorage()
    expect(loadElectricalLaneEnabled(storage)).toBe(false)
    expect(saveElectricalLaneEnabled(true, storage)).toBe(true)
    expect(storage.getItem(ELECTRICAL_LANE_STORAGE_KEY)).toBe('true')
    expect(loadElectricalLaneEnabled(storage)).toBe(true)
  })

  it('falls back to off when browser storage is unavailable', () => {
    expect(loadElectricalLaneEnabled(throwingStorage)).toBe(false)
    expect(saveElectricalLaneEnabled(true, throwingStorage)).toBe(false)
    expect(loadElectricalLaneEnabled(null)).toBe(false)
    expect(saveElectricalLaneEnabled(true, null)).toBe(false)
  })
})

describe('electrical tracks', () => {
  it('never bridges gaps or missing frame indices', () => {
    const tracks = buildElectricalTracks(
      [frame(0, 'complete'), frame(1, 'complete'), frame(2, 'sample_gap'), frame(3, 'sample_gap'),
        frame(4, 'complete'), frame(5, 'complete'), frame(7, 'complete'), frame(8, 'unbounded_interval')],
      'power',
      0.4
    )
    expect(tracks.runs.map((run) => run.map((point) => point.mean))).toEqual([[0, 1], [4, 5], [7]])
    expect(tracks.gaps).toEqual([
      { start: 0.08, end: 0.16, status: 'sample_gap', frameCount: 2 },
      { start: 0.32, end: 0.4, status: 'unbounded_interval', frameCount: 1 }
    ])
    expect([tracks.valueMin, tracks.valueMax]).toEqual([-1, 8])
  })

  it('reports no values when nothing is complete', () => {
    const tracks = buildElectricalTracks([frame(0, 'outside_synchronization')], 'power', 1)
    expect(tracks.runs).toEqual([])
    expect(tracks.valueMin).toBeNull()
  })

  it('uses UCUM symbols and a conservative default channel', () => {
    expect(['W', 'V', 'A', 'Ohm', 'J', '1'].map((unit) => unitSymbol(unit as 'W'))).toEqual([
      'W', 'V', 'A', 'Ω', 'J', ''
    ])
    expect(defaultChannelId([
      { channelId: 'u', quantity: 'voltage_rms', unit: 'V' },
      { channelId: 'p', quantity: 'power', unit: 'W' }
    ])).toBe('p')
    expect(defaultChannelId([])).toBeNull()
  })
})
