import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import ElectricalActivationLane from '../ElectricalActivationLane.vue'

const get = vi.hoisted(() => vi.fn())
vi.mock('@/api/axiosInstance', () => ({
  default: { get }, r: (path: string) => path,
  silentRequestConfig: (config: object) => config
}))
const HASH = 'b'.repeat(64)
const SOURCE = 'a'.repeat(64)
function overview(videoId = 7) {
  return { videoId, generationContentHash: HASH, electricalMatchingEligible: true,
    measurements: [], maxActivationsPerRequest: 500,
    activationLogs: [{ id: 3, sourceSha256: SOURCE, sourceFormat: 'csv', sourceTimezone: 'Etc/GMT-1', activationCount: 2 }] }
}
function page() {
  return { videoId: 7, activationLogId: 3, sourceSha256: SOURCE, generationContentHash: HASH,
    timelineVersion: 'pts_v1', algorithm: 'activation_frame_coverage_v1', timingErrorSeconds: '0.001',
    range: { firstActivation: 0, activationCount: 2, totalActivationCount: 2, nextFirstActivation: null },
    activations: [
      { activationIndex: 0, status: 'mapped', firstFrame: 10, endFrameExclusive: 12, startSeconds: 1, endSeconds: 1.2,
        summary: { startedAt: '2026-01-01T00:00:00Z', durationS: '0.15', averagePowerW: '1.2500', energyJ: '0.18', modeLabel: 'mode-a', slotNumber: 1 } },
      { activationIndex: 1, status: 'outside_synchronization', firstFrame: null, endFrameExclusive: null, startSeconds: null, endSeconds: null, summary: null }
    ] }
}
const mountLane = () => mount(ElectricalActivationLane, { props: { videoId: 7, currentTime: 1.1 } })

describe('ElectricalActivationLane', () => {
  beforeEach(() => { get.mockReset() })

  it('renders per-activation decimals unchanged and seeks verified PTS only', async () => {
    get.mockResolvedValueOnce({ data: overview() }).mockResolvedValueOnce({ data: page() })
    const wrapper = mountLane()
    await flushPromises()
    const row = wrapper.get('[data-test="activation-summary"]')
    expect(row.text()).toContain('1.2500')
    expect(row.text()).toContain('0.18')
    expect(row.classes()).toContain('table-active')
    expect(wrapper.get('[data-test="activation-unmapped"]').text()).toContain('1 Aktivierungen')
    await row.get('button').trigger('click')
    expect(wrapper.emitted('seek')).toEqual([[1]])
    expect(get).toHaveBeenLastCalledWith('media/videos/7/electrical-activations/3/', expect.objectContaining({
      params: { generation_content_hash: HASH, first_activation: 0, activation_count: 100 }
    }))
    wrapper.unmount()
  })

  it('reports a backend without activation support explicitly', async () => {
    get.mockResolvedValueOnce({ data: { videoId: 7, measurements: [] } })
    const wrapper = mountLane()
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('noch nicht')
    expect(get).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it.each(['generation', 'source', 'pagination', 'nan', 'unmapped_summary', 'order'])('rejects inconsistent %s data', async fault => {
    const response = page()
    switch (fault) {
      case 'generation': response.generationContentHash = 'c'.repeat(64); break
      case 'source': response.sourceSha256 = 'c'.repeat(64); break
      case 'pagination': response.range.activationCount = 1; break
      case 'nan': response.timingErrorSeconds = 'NaN'; break
      case 'unmapped_summary': response.activations[1].summary = response.activations[0].summary; break
      case 'order': response.activations[0].activationIndex = 2; break
    }
    get.mockResolvedValueOnce({ data: overview() }).mockResolvedValueOnce({ data: response })
    const wrapper = mountLane()
    await flushPromises()
    expect(wrapper.findAll('[data-test="activation-summary"]')).toHaveLength(0)
    expect(wrapper.get('[role="alert"]').text()).toContain('Keine verifizierte')
    wrapper.unmount()
  })

  it('discards stale page results after switching videos', async () => {
    let resolvePage: ((value: unknown) => void) | undefined
    get.mockResolvedValueOnce({ data: overview() })
      .mockImplementationOnce(() => new Promise(resolve => { resolvePage = resolve }))
      .mockResolvedValueOnce({ data: { ...overview(8), activationLogs: [] } })
    const wrapper = mountLane()
    await flushPromises()
    await wrapper.setProps({ videoId: 8 })
    await flushPromises()
    resolvePage?.({ data: page() })
    await flushPromises()
    expect(wrapper.text()).toContain('Keine Aktivierungsdatei')
    expect(wrapper.findAll('[data-test="activation-summary"]')).toHaveLength(0)
    wrapper.unmount()
  })

  it('does not request summaries for unverified provenance', async () => {
    get.mockResolvedValueOnce({ data: { ...overview(), electricalMatchingEligible: false, ineligibilityReason: 'Anker fehlen' } })
    const wrapper = mountLane()
    await flushPromises()
    expect(wrapper.text()).toContain('Anker fehlen')
    expect(get).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })
})

describe('Activation statistics', () => {
  beforeEach(() => { get.mockReset() })
  it.each(['confirmed','conflict','no_overlap'])('checks recording evidence %s',async recordingDateMatch=>{
    get.mockResolvedValueOnce({data:overview()}).mockResolvedValueOnce({data:{...page(),recordingDateMatch}})
    const wrapper=mountLane()
    await flushPromises()
    await wrapper.get('[data-test="statistics-toggle"]').trigger('click')
    await flushPromises()
    if(recordingDateMatch==='confirmed'){
      expect(wrapper.text()).toContain('1 von 2')
      await wrapper.get('.tabs button:nth-child(2)').trigger('click')
      const seek=wrapper.findAll('button').find(b=>b.text()==='Zum Videozeitpunkt')
      await seek?.trigger('click')
      expect(wrapper.emitted('seek')).toEqual([[1]])
    }else{
      expect(wrapper.find('svg').exists()).toBe(false)
      expect(wrapper.text()).toContain('Zuordnung prüfen')
    }
    wrapper.unmount()
  })

  it('reports all unmapped activations without charting zeroes', async () => {
    const data = page()
    data.activations[0] = { ...data.activations[1], activationIndex: 0 }
    get.mockResolvedValueOnce({ data: overview() }).mockResolvedValueOnce({ data })
    const wrapper = mountLane()
    await flushPromises()
    await wrapper.get('[data-test="statistics-toggle"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('0 von 2')
    expect(wrapper.find('svg').exists()).toBe(false)
    wrapper.unmount()
  })

  it.each(['complete','different timing','switch'])('collects pages atomically on demand for %s',async scenario=>{
    const info=overview()
    info.activationLogs[0].activationCount=101
    const initial=page()
    const first={...initial,range:{firstActivation:0,activationCount:100,totalActivationCount:101,nextFirstActivation:100},
      activations:Array.from({length:100},(_,activationIndex)=>({...initial.activations[0],activationIndex}))}
    const last={...initial,range:{firstActivation:100,activationCount:1,totalActivationCount:101,nextFirstActivation:null},
      timingErrorSeconds:scenario==='different timing'?'0.002':'0.001',activations:[{...initial.activations[1],activationIndex:100}]}
    let finish: ((value:unknown)=>void)|undefined
    get.mockResolvedValueOnce({data:info}).mockResolvedValueOnce({data:first})
      .mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve}))
      .mockResolvedValueOnce({data:{...overview(8),activationLogs:[]}})
    const wrapper=mountLane()
    await flushPromises()
    expect(get).toHaveBeenCalledTimes(2)
    await wrapper.get('[data-test="statistics-toggle"]').trigger('click')
    await flushPromises()
    expect(get).toHaveBeenCalledTimes(3)
    expect(wrapper.find('svg').exists()).toBe(false)
    if(scenario==='switch')await wrapper.setProps({videoId:8})
    finish?.({data:last})
    await flushPromises()
    expect(wrapper.find('svg').exists()).toBe(scenario==='complete')
    if(scenario==='complete')expect(wrapper.text()).toContain('100 von 101')
    wrapper.unmount()
  })
})
