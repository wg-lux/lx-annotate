import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  detail: vi.fn(),
  start: vi.fn(),
  saveToDirectory: vi.fn(),
  downloadArchive: vi.fn(),
  picker: vi.fn()
}))

vi.mock('@/api/frameAnnotationExportJobsApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/frameAnnotationExportJobsApi')>()
  return {
    ...actual,
    fetchFrameAnnotationExportJobs: mocks.list,
    fetchFrameAnnotationExportJob: mocks.detail,
    startFrameAnnotationExport: mocks.start
  }
})
vi.mock('@/components/VideoExamination/annotationExportSave', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/components/VideoExamination/annotationExportSave')>()
  return {
    ...actual,
    getDirectoryPicker: () => mocks.picker,
    saveExportRunToDirectory: mocks.saveToDirectory,
    downloadExportRunArchive: mocks.downloadArchive
  }
})

import VideoFullExport from '../VideoFullExport.vue'

const job = (status: string, extra: Record<string, unknown> = {}) => ({
  id: '00000000-0000-4000-8000-000000000001',
  status,
  centerKey: 'gc',
  allCenters: false,
  outputDir: 'vollexport_run',
  result: null,
  error: '',
  requestedBy: 'annotator',
  createdAt: '2026-11-26T10:00:00Z',
  startedAt: null,
  finishedAt: null,
  ...extra
})

describe('full video export', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    mocks.list.mockResolvedValue({
      results: [],
      centerOptions: [{ centerKey: 'gc', name: 'Gastro Center' }],
      allCentersAllowed: false
    })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('starts one job for every video with all segments and processed videos', async () => {
    mocks.start.mockResolvedValue(job('queued'))
    const wrapper = mount(VideoFullExport)
    await flushPromises()
    expect(wrapper.find('[data-test="full-export-all-centers"]').exists()).toBe(false)
    await wrapper.get('[data-test="full-export-output-dir"]').setValue('vollexport_run')
    await wrapper.get('[data-test="full-export-start"]').trigger('click')
    await flushPromises()

    expect(mocks.start).toHaveBeenCalledTimes(1)
    expect(mocks.start.mock.calls[0][0]).toMatchObject({
      output_dir: 'vollexport_run',
      export_profile: 'pts_dataset_v1',
      center_key: 'gc',
      all_centers: false,
      video_id: null,
      segment_ids: null,
      use_export_flags: false,
      only_validated: true,
      export_videos: true,
      export_frames: false,
      transcode_frames: false
    })
    expect(wrapper.get('[data-test="full-export-start"]').attributes('disabled')).toBeDefined()
  })

  it('offers the all-centers scope only to administrators and selects it by default', async () => {
    mocks.list.mockResolvedValue({ results: [], centerOptions: [], allCentersAllowed: true })
    mocks.start.mockResolvedValue(job('queued', { centerKey: null, allCenters: true }))
    const wrapper = mount(VideoFullExport)
    await flushPromises()
    await wrapper.get('[data-test="full-export-start"]').trigger('click')
    await flushPromises()
    expect(mocks.start.mock.calls[0][0]).toMatchObject({ center_key: null, all_centers: true })
  })

  it('polls the job and saves the completed run into the chosen folder', async () => {
    mocks.start.mockResolvedValue(job('running'))
    mocks.detail.mockResolvedValue(
      job('completed', {
        result: {
          outputPath: 'vollexport_run/annotations.csv',
          rowCount: 12,
          exportedVideoCount: 3,
          exportedFrameCount: 0,
          videoOutputDir: 'vollexport_run/videos',
          frameOutputDir: null
        }
      })
    )
    mocks.saveToDirectory.mockResolvedValue({
      outputDir: 'vollexport_run',
      fileCount: 5,
      totalBytes: 1024
    })
    const wrapper = mount(VideoFullExport)
    await flushPromises()
    await wrapper.get('[data-test="full-export-start"]').trigger('click')
    await flushPromises()
    await vi.advanceTimersByTimeAsync(3000)
    await flushPromises()

    expect(wrapper.get('[data-test="full-export-message"]').text()).toContain('3 Videos')
    await wrapper.get('[data-test="full-export-save"]').trigger('click')
    await flushPromises()
    expect(mocks.saveToDirectory).toHaveBeenCalledWith(
      expect.objectContaining({ jobId: job('completed').id, picker: mocks.picker })
    )
    expect(wrapper.get('[data-test="full-export-message"]').text()).toContain(
      'Ordner „vollexport_run“ gespeichert'
    )
  })

  it('reports backend rejection without offering a save action', async () => {
    mocks.start.mockRejectedValue({
      response: { data: { errors: ['center_key is outside your center scope.'] } }
    })
    const wrapper = mount(VideoFullExport)
    await flushPromises()
    await wrapper.get('[data-test="full-export-start"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-test="full-export-message"]').text()).toContain(
      'outside your center scope'
    )
    expect(wrapper.find('[data-test="full-export-save"]').exists()).toBe(false)
  })

  it('reports a failed job', async () => {
    mocks.start.mockResolvedValue(job('queued'))
    mocks.detail.mockResolvedValue(job('failed', { error: 'Video 4 has no processed-artifact identity' }))
    const wrapper = mount(VideoFullExport)
    await flushPromises()
    await wrapper.get('[data-test="full-export-start"]').trigger('click')
    await flushPromises()
    await vi.advanceTimersByTimeAsync(3000)
    await flushPromises()
    expect(wrapper.get('[data-test="full-export-message"]').text()).toContain(
      'Vollexport fehlgeschlagen: Video 4 has no processed-artifact identity'
    )
    expect(wrapper.find('[data-test="full-export-save"]').exists()).toBe(false)
  })
})
