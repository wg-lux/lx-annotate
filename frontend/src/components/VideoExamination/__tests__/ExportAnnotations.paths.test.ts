import { flushPromises, shallowMount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import camelcaseKeys from 'camelcase-keys'
import { useVideoStore } from '@/stores/videoStore'
import { useAnonymizationStore } from '@/stores/anonymizationStore'
import ExportAnnotations from '../ExportAnnotations.vue'

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))
vi.mock('@/api/axiosInstance', () => ({
  default: api,
  r: (path: string) => `/endoreg-api/${path}`,
  silentRequestConfig: () => ({ suppressErrorToast: true })
}))

const videoRow = {
  id: 7,
  original_file_name: 'video-7',
  status: 'completed',
  assigned_user: null,
  anonymized: true,
  center_key: 'center-a',
  center_name: 'Center A',
  processor_name: 'processor',
  segment_annotations_validated: true,
  segments: []
}

function listResponse(row: object) {
  api.get.mockImplementation((url: string) =>
    Promise.resolve({ data: url.endsWith('/media/videos/') ? [row] : [] })
  )
}

describe('per-video export path boundary', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    listResponse(videoRow)
    vi.spyOn(useAnonymizationStore(), 'fetchOverview').mockResolvedValue([])
    vi.stubEnv('VITE_EXPORT_OUTPUT_DIR', '/srv/private/exports')
    vi.stubEnv('VITE_STORAGE_DIR', '/srv/private/storage')
  })
  afterEach(() => vi.unstubAllEnvs())

  it.each(['csv', 'json'])('submits a relative protected-root directory for %s', async (format) => {
    api.post.mockResolvedValue({
      data: {
        rowCount: 2,
        exportedFrameCount: 1,
        outputPath: `video_7_annotated/annotations.${format}`
      }
    })
    const wrapper = shallowMount(ExportAnnotations, { props: { videoId: 7 } })
    await flushPromises()
    await wrapper.get('select.form-select-sm').setValue(format)
    await wrapper.get('button.btn-success').trigger('click')
    await flushPromises()
    expect(api.post).toHaveBeenCalledWith(
      '/endoreg-api/media/videos/export-annotated/',
      expect.objectContaining({
        outputDir: 'video_7_annotated',
        outputPath: `annotations.${format}`,
        videoId: 7,
        centerKey: 'center-a'
      })
    )
    expect(wrapper.get('[role="alert"]').text()).toContain('Export abgeschlossen')
    wrapper.unmount()
  })

  it('shows backend rejection and permits a corrected retry', async () => {
    api.post.mockRejectedValue({ response: { data: { error: 'Exportfreigabe fehlt.' } } })
    const wrapper = shallowMount(ExportAnnotations, { props: { videoId: 7 } })
    await flushPromises()
    await wrapper.get('button.btn-success').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('Exportfreigabe fehlt.')
    expect(wrapper.get('button.btn-success').attributes('disabled')).toBeUndefined()
    wrapper.unmount()
  })
  it.each([false, true])(
    'preserves explicit center scope through list normalization (converted=%s)',
    async (converted) => {
      listResponse(converted ? camelcaseKeys(videoRow, { deep: true }) : videoRow)
      api.post.mockResolvedValue({
        data: { rowCount: 0, exportedFrameCount: 0, outputPath: 'annotations.csv' }
      })
      const wrapper = shallowMount(ExportAnnotations, { props: { videoId: 7 } })
      await flushPromises()
      expect(useVideoStore().videoList.videos[0]?.centerKey).toBe('center-a')
      await wrapper.get('button.btn-success').trigger('click')
      await flushPromises()
      expect(api.post).toHaveBeenCalledWith(
        '/endoreg-api/media/videos/export-annotated/',
        expect.objectContaining({ centerKey: 'center-a' })
      )
      expect(api.post.mock.calls[0]?.[1]).not.toHaveProperty('allCenters')
      wrapper.unmount()
    }
  )

  it('blocks a missing center before dispatch without expanding scope', async () => {
    listResponse({ ...videoRow, center_key: '' })
    const wrapper = shallowMount(ExportAnnotations, { props: { videoId: 7 } })
    await flushPromises()
    await wrapper.get('button.btn-success').trigger('click')
    await flushPromises()
    expect(api.post).not.toHaveBeenCalled()
    expect(wrapper.get('[role="alert"]').text()).toContain('Zentrum des Videos')
    wrapper.unmount()
  })
})
