import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import VideoBackfillRepairPanel from '../VideoBackfillRepairPanel.vue'

const mocks = vi.hoisted(() => ({
  repairVideoState: vi.fn(),
  resumeVideoMetadataImport: vi.fn(),
  checkProcessedPlaylist: vi.fn()
}))
vi.mock('@/stores/anonymizationStore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/stores/anonymizationStore')>()),
  useAnonymizationStore: () => mocks
}))
vi.mock('@/composables/useAuthenticatedVideoStream', () => ({
  checkProcessedPlaylist: mocks.checkProcessedPlaylist
}))

const render = () =>
  mount(VideoBackfillRepairPanel, { props: { videoId: 3, allowImport: true, playback: true } })

describe('VideoBackfillRepairPanel', () => {
  beforeEach(() => vi.resetAllMocks())

  it('requires a successful preview before applying to the same video', async () => {
    mocks.repairVideoState.mockResolvedValue({ status: 'repaired' })
    const wrapper = render()
    expect(wrapper.find('.btn-warning').exists()).toBe(false)
    await wrapper.get('.btn-outline-warning').trigger('click')
    await flushPromises()
    expect(mocks.repairVideoState).toHaveBeenLastCalledWith(3, { dryRun: true })
    await wrapper.get('.btn-warning').trigger('click')
    await flushPromises()
    expect(mocks.repairVideoState).toHaveBeenLastCalledWith(3, { dryRun: false })
    expect(wrapper.text()).toContain('Starten')
    expect(wrapper.find('.btn-warning').exists()).toBe(false)
  })

  it.each([
    ['blocked', 'source_media', 'Originalquelle'],
    ['blocked', 'stored_state_drift', 'widersprechen'],
    ['consistent', '', 'bereits']
  ])('keeps reset unavailable for %s %s', async (status, reason, hint) => {
    mocks.repairVideoState.mockResolvedValue({ status, missing: [reason] })
    const wrapper = render()
    await wrapper.get('.btn-outline-warning').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain(hint)
    expect(wrapper.find('.btn-warning').exists()).toBe(false)
  })

  it('keeps metadata import separate from state repair and reset', async () => {
    mocks.repairVideoState.mockResolvedValue({
      status: 'reimport_required',
      missing: ['technical_metadata']
    })
    const wrapper = render()
    await wrapper.get('.btn-outline-primary').trigger('click')
    await flushPromises()
    expect(mocks.repairVideoState).toHaveBeenCalledWith(3, undefined)
    expect(mocks.resumeVideoMetadataImport).not.toHaveBeenCalled()
    mocks.checkProcessedPlaylist.mockResolvedValue('ready')
    await wrapper.findAll('.btn-outline-primary')[1].trigger('click')
    await flushPromises()
    mocks.resumeVideoMetadataImport
      .mockResolvedValueOnce(false)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(true)
    for (let attempt = 0; attempt < 3; attempt++) {
      await wrapper.get('.btn-primary').trigger('click')
      await flushPromises()
    }
    expect(wrapper.find('.btn-primary').exists()).toBe(false)
    expect(mocks.resumeVideoMetadataImport).toHaveBeenCalledWith(3, ['technical_metadata'])
  })

  it('explains a denied repair once without showing server details', async () => {
    mocks.repairVideoState.mockRejectedValue({
      isAxiosError: true,
      response: { status: 403, data: 'private' }
    })
    const wrapper = render()
    await wrapper.get('.btn-outline-primary').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('Berechtigung')
    expect(wrapper.text()).not.toContain('private')
    expect(wrapper.find('.btn-warning').exists()).toBe(false)
  })

  it('offers only playback when state repair is unavailable', async () => {
    const wrapper = render()
    await wrapper.setProps({ allowImport: false })
    expect(wrapper.find('details').exists()).toBe(false)
    expect(wrapper.findAll('.btn-outline-primary')).toHaveLength(1)
    expect(wrapper.text()).not.toContain('Zustand prüfen')
  })

  it('requests playback preparation without resetting the record', async () => {
    mocks.checkProcessedPlaylist.mockResolvedValue('preparing')
    const wrapper = render()
    await wrapper.findAll('.btn-outline-primary')[1].trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('wird vorbereitet')
    expect(wrapper.emitted('refresh')).toHaveLength(1)
    expect(mocks.repairVideoState).not.toHaveBeenCalled()
  })
})
