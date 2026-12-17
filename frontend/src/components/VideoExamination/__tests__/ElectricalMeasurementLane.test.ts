import { flushPromises, mount } from '@vue/test-utils'
import { AxiosError, AxiosHeaders } from 'axios'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import ElectricalMeasurementLane from '../ElectricalMeasurementLane.vue'

const get = vi.hoisted(() => vi.fn())
vi.mock('@/api/axiosInstance', () => ({
  default: { get },
  r: (path: string) => path,
  silentRequestConfig: (config: object = {}) => ({ ...config, suppressErrorToast: true })
}))

const HASH = 'b'.repeat(64)

function overview(overrides: Record<string, unknown> = {}) {
  return {
    videoId: 7,
    generationContentHash: HASH,
    timelineVersion: 'pts_v1',
    algorithm: 'electrical_frame_window_v1',
    electricalMatchingEligible: true,
    ineligibilityCode: null,
    ineligibilityReason: null,
    totalFrameCount: 5,
    maxFramesPerRequest: 3,
    measurements: [
      {
        id: 11,
        sourceSha256: 'e'.repeat(64),
        parserId: 'test_parser',
        parserVersion: '1',
        sampleCount: 20,
        importedAt: '2026-11-20T00:00:00Z',
        channels: [
          { channelId: 'u', quantity: 'voltage_rms', unit: 'V' },
          { channelId: 'p', quantity: 'power', unit: 'W' }
        ]
      }
    ],
    ...overrides
  }
}

function frame(index: number, status: string) {
  return {
    outputFrameIndex: index,
    presentationTimestamp: index * 1000,
    presentationTimeSeconds: index,
    status,
    channels: status === 'complete'
      ? [{ channelId: 'p', quantity: 'power', unit: 'W', mean: index, minimum: index, maximum: index + 1 }]
      : []
  }
}

function page(first: number, statuses: string[], next: number | null) {
  return {
    data: {
      videoId: 7,
      measurementId: 11,
      timelineVersion: 'pts_v1',
      alignment: { algorithm: 'electrical_frame_window_v1', generationContentHash: HASH, measurementSourceSha256: 'e'.repeat(64), status: 'incomplete' },
      range: { firstFrame: first, frameCount: statuses.length, totalFrameCount: 5, nextFirstFrame: next },
      frames: statuses.map((status, offset) => frame(first + offset, status))
    }
  }
}

function mountLane(currentTime = 0) {
  return mount(ElectricalMeasurementLane, { props: { videoId: 7, duration: 10, currentTime } })
}

describe('ElectricalMeasurementLane', () => {
  beforeEach(() => {
    get.mockReset()
  })

  it('shows loading, then the explicit empty state without a curve', async () => {
    get.mockResolvedValueOnce({ data: overview({ measurements: [] }) })
    const wrapper = mountLane()
    expect(wrapper.find('[data-test="electrical-loading"]').exists()).toBe(true)
    await flushPromises()
    expect(wrapper.get('[data-test="electrical-empty"]').text()).toBe(
      'Keine elektrischen Messdaten für dieses Video'
    )
    expect(wrapper.find('[data-test="electrical-plot"]').exists()).toBe(false)
    expect(get).toHaveBeenCalledTimes(1)
  })

  it('explains ineligible provenance and requests no frames', async () => {
    get.mockResolvedValueOnce({
      data: overview({ electricalMatchingEligible: false, ineligibilityCode: 'provenance_unresolved', totalFrameCount: null })
    })
    const wrapper = mountLane()
    await flushPromises()
    expect(wrapper.get('[data-test="electrical-ineligible"]').text()).toContain('ungeklärt')
    expect(wrapper.find('[data-test="electrical-plot"]').exists()).toBe(false)
    expect(get).toHaveBeenCalledTimes(1)
  })

  it('shows documented backend refusals as errors', async () => {
    get.mockResolvedValueOnce({ data: overview() }).mockRejectedValueOnce(
      new AxiosError('conflict', '409', undefined, undefined, {
        status: 409, statusText: 'Conflict', headers: {}, config: { headers: new AxiosHeaders() },
        data: { code: 'stale_generation', error: 'stale' }
      })
    )
    const wrapper = mountLane()
    await flushPromises()
    expect(wrapper.get('[data-test="electrical-error"]').text()).toContain('Videogeneration hat sich geändert')
    expect(wrapper.find('[data-test="electrical-plot"]').exists()).toBe(false)
  })

  it('keeps a page-ending gap provisional until the next timestamp arrives', async () => {
    let finish!: (value: ReturnType<typeof page>) => void
    get.mockResolvedValueOnce({ data: overview() })
      .mockResolvedValueOnce(page(0, ['complete', 'complete', 'sample_gap'], 3))
      .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    const wrapper = mountLane()
    await flushPromises()
    expect(wrapper.get('[data-test="electrical-progress"]').text()).toContain('3 / 5')
    expect(wrapper.find('[data-test="electrical-plot"]').exists()).toBe(false)
    finish(page(3, ['complete', 'complete'], null))
    await flushPromises()
    expect(wrapper.get('[data-test="electrical-gap"]').attributes('width')).toBe('100')
  })

  it('pages through bounded ranges and renders gaps without bridging lines', async () => {
    get
      .mockResolvedValueOnce({ data: overview() })
      .mockResolvedValueOnce(page(0, ['complete', 'complete', 'sample_gap'], 3))
      .mockResolvedValueOnce(page(3, ['complete', 'complete'], null))
    const wrapper = mountLane()
    await flushPromises()
    expect(get).toHaveBeenCalledTimes(3)
    expect(get).toHaveBeenNthCalledWith(2, expect.stringContaining("/11/frames/"), expect.objectContaining({ params: {
      generation_content_hash: HASH, first_frame: 0, frame_count: 3, channel_id: 'p'
    } }))
    expect(get).toHaveBeenNthCalledWith(3, expect.any(String), expect.objectContaining({
      params: { generation_content_hash: HASH, first_frame: 3, frame_count: 3, channel_id: 'p' }
    }))
    const lines = wrapper.findAll('[data-test="electrical-line"]')
    expect(lines).toHaveLength(2)
    expect(lines[0].attributes('points')?.split(' ')).toHaveLength(2)
    const gap = wrapper.get('[data-test="electrical-gap"]')
    expect(gap.attributes('data-status')).toBe('sample_gap')
    expect(Number(gap.attributes('x'))).toBe(200)
    expect(Number(gap.attributes('width'))).toBe(100)
    expect(wrapper.get('[data-test="electrical-gap-summary"]').text()).toContain('Messlücke: 1 Frames')
    expect(wrapper.text()).toContain('W')
  })

  it.each(['pagination', 'generation', 'measurement', 'channel', 'nonfinite', 'frame order', 'unit', 'algorithm', 'total'])(
    'rejects inconsistent %s without retaining plotted data', async (kind) => {
      const response = page(0, ['complete', 'complete', 'complete'], 3)
      if (kind === 'unit') response.data.frames[0].channels[0].unit = 'V'
      if (kind === 'algorithm') response.data.alignment.algorithm = 'unknown'
      if (kind === 'total') response.data.range.totalFrameCount = 6
      if (kind === 'pagination') response.data.range.nextFirstFrame = 0
      if (kind === 'generation') response.data.alignment.generationContentHash = 'c'.repeat(64)
      if (kind === 'measurement') response.data.alignment.measurementSourceSha256 = 'c'.repeat(64)
      if (kind === 'channel') response.data.frames[0].channels[0].channelId = 'wrong'
      if (kind === 'nonfinite') response.data.frames[0].channels[0].mean = NaN
      if (kind === 'frame order') response.data.frames[0].outputFrameIndex = 2
      get.mockResolvedValueOnce({ data: overview() }).mockResolvedValueOnce(response)
      const wrapper = mountLane()
      await flushPromises()
      expect(wrapper.find('[data-test="electrical-error"]').exists()).toBe(true)
      expect(wrapper.find('[data-test="electrical-plot"]').exists()).toBe(false)
      expect(get).toHaveBeenCalledTimes(2)
    }
  )

  it('clears a prior error when another channel loads successfully', async () => {
    get.mockResolvedValueOnce({ data: overview() }).mockRejectedValueOnce(new Error('failed'))
    const wrapper = mountLane()
    await flushPromises()
    const first = page(0, ['complete', 'complete', 'complete'], 3)
    const last = page(3, ['complete', 'complete'], null)
    for (const response of [first, last]) {
      for (const item of response.data.frames) {
        Object.assign(item.channels[0], { channelId: 'u', quantity: 'voltage_rms', unit: 'V' })
      }
    }
    get.mockResolvedValueOnce(first).mockResolvedValueOnce(last)
    await wrapper.get('[data-test="electrical-channel-select"]').setValue('u')
    await flushPromises()
    expect(wrapper.find('[data-test="electrical-error"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="electrical-plot"]').exists()).toBe(true)
  })

  it('discards a delayed overview after navigating away and back to the same video', async () => {
    let resolveOld!: (value: { data: ReturnType<typeof overview> }) => void
    get.mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve }))
    const wrapper = mountLane()
    get.mockResolvedValueOnce({ data: overview({ videoId: 8, measurements: [] }) })
    await wrapper.setProps({ videoId: 8 })
    await flushPromises()
    get.mockResolvedValueOnce({ data: overview({ measurements: [] }) })
    await wrapper.setProps({ videoId: 7 })
    await flushPromises()
    resolveOld({ data: overview() })
    await flushPromises()
    expect(wrapper.find('[data-test="electrical-empty"]').exists()).toBe(true)
    expect(get).toHaveBeenCalledTimes(3)
  })

  it('discards delayed frames after unmounting', async () => {
    let resolveFrames!: (value: ReturnType<typeof page>) => void
    get.mockResolvedValueOnce({ data: overview() })
      .mockImplementationOnce(() => new Promise((resolve) => { resolveFrames = resolve }))
    const wrapper = mountLane()
    await flushPromises()
    wrapper.unmount()
    resolveFrames(page(0, ['complete', 'complete', 'complete'], 3))
    await flushPromises()
    expect(get).toHaveBeenCalledTimes(2)
  })

  it('follows playback with its cursor and emits seeks', async () => {
    get.mockResolvedValueOnce({ data: overview() }).mockResolvedValueOnce(page(0, ['complete', 'complete', 'complete'], 3)).mockResolvedValueOnce(page(3, ['complete', 'complete'], null))
    const wrapper = mountLane(2.5)
    await flushPromises()
    const cursor = wrapper.get('[data-test="electrical-cursor"]')
    expect(cursor.attributes('x1')).toBe('250')
    await wrapper.setProps({ currentTime: 7.5 })
    expect(wrapper.get('[data-test="electrical-cursor"]').attributes('x1')).toBe('750')
    const svg = wrapper.get('[data-test="electrical-plot"]')
    vi.spyOn(svg.element, 'getBoundingClientRect').mockReturnValue({
      left: 0, width: 200, top: 0, height: 60, right: 200, bottom: 60, x: 0, y: 0, toJSON: () => ({})
    })
    await svg.trigger('click', { clientX: 50 })
    expect(wrapper.emitted('seek')?.[0]).toEqual([2.5])
  })
})
