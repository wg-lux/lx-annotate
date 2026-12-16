import { flushPromises, shallowMount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import camelcaseKeys from 'camelcase-keys'
import { useVideoStore } from '@/stores/videoStore'
import { usePatientStore } from '@/stores/patientStore'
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

const JOB_START = '/endoreg-api/media/videos/export-annotated/jobs/start/'

function queuedJob(outputDir: string) {
  return { id: 'job-1', status: 'queued', outputDir, result: null, error: '' }
}

function listResponse(row: object, segments: unknown[] | null = []) {
  api.get.mockImplementation((url: string) => {
    if (url.endsWith('/segments/')) return Promise.resolve({ data: segments })
    return Promise.resolve({ data: url.endsWith('/media/videos/') ? [row] : [] })
  })
}

describe('per-video export path boundary', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(usePatientStore(), 'fetchPatients').mockResolvedValue(undefined)
    listResponse(videoRow)
    vi.spyOn(useAnonymizationStore(), 'fetchOverview').mockResolvedValue([])
    vi.stubEnv('VITE_EXPORT_OUTPUT_DIR', '/srv/private/exports')
    vi.stubEnv('VITE_STORAGE_DIR', '/srv/private/storage')
  })
  afterEach(() => vi.unstubAllEnvs())

  it('blocks unavailable timelines and retries without treating failure as zero segments', async () => {
    listResponse({ ...videoRow, segments: null, timeline_error: 'unavailable' }, null)
    const wrapper = shallowMount(ExportAnnotations)
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('Segmente konnten nicht geladen werden')
    expect(wrapper.get('button.btn-success').attributes('disabled')).toBeDefined()
    api.get.mockResolvedValueOnce({ data: [] })
    await wrapper.get('[role="alert"] button').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Keine Segmente vorhanden.')
    expect(wrapper.get('button.btn-success').attributes('disabled')).toBeUndefined()
    wrapper.unmount()
  })

  it('keeps saved exclusions until the operator explicitly selects segments', async () => {
    listResponse({
      ...videoRow,
      segments: [{ id: 11, labelName: 'outside', startTime: 1, endTime: 2, exportSegment: false }]
    })
    const update = vi.spyOn(useVideoStore(), 'setSegmentExportFlag').mockResolvedValue(true)
    const wrapper = shallowMount(ExportAnnotations)
    await flushPromises()
    expect(update).not.toHaveBeenCalled()
    await wrapper.get('#export-all-video').setValue(true)
    expect(update).toHaveBeenCalledWith(11, true)
    wrapper.unmount()
  })

  it.each(['success', 'failure'])('ignores a delayed export %s after changing videos', async (outcome) => {
    let finish!: () => void
    const pending = new Promise<void>((resolve) => { finish = resolve })
    api.post.mockImplementationOnce(async () => {
      await pending
      if (outcome === 'failure') throw new Error('Rejected')
      return { data: queuedJob('video_7_annotated') }
    })
    const wrapper = shallowMount(ExportAnnotations, { props: { videoId: 7 } })
    await flushPromises()
    await wrapper.get('button.btn-success').trigger('click')
    expect(api.post).toHaveBeenCalledOnce()
    await wrapper.setProps({ videoId: 8 })
    finish()
    await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.get('button.btn-success').attributes('disabled')).toBeUndefined()
    wrapper.unmount()
  })

  it('uses the same filename and patient context as the anonymization overview', async () => {
    usePatientStore().patients = [
      { id: 42, firstName: 'Established', lastName: 'Pseudonym', isRealPerson: false }
    ]
    useAnonymizationStore().overview = [
      {
        id: 7,
        filename: 'video-7',
        mediaType: 'video',
        anonymizationStatus: 'validated',
        anonymizationPhase: 'validated',
        aiPredictionStatus: null,
        annotationStatus: 'validated',
        createdAt: '',
        pseudoPatientId: 42,
        pseudoExaminationId: 61
      },
      {
        id: 8,
        filename: 'report-8',
        mediaType: 'pdf',
        anonymizationStatus: 'validated',
        anonymizationPhase: 'validated',
        aiPredictionStatus: null,
        annotationStatus: '',
        createdAt: '',
        pseudoPatientId: 42,
        pseudoExaminationId: 61
      }
    ]
    listResponse({ ...videoRow, original_file_name: 'different-source-name.mp4' })
    const wrapper = shallowMount(ExportAnnotations, { props: { videoId: 7 } })
    await flushPromises()
    const context = wrapper.get('[data-test="selected-patient-context"]').text()
    expect(context).toContain('video-7')
    expect(context).toContain('Established Pseudonym')
    expect(context).toContain('Patienten-ID: 42')
    expect(context).toContain('Untersuchung #61')
    expect(context).toContain('Weitere geladene Medien dieses Patienten: 0 Videos, 1 Befunde')
    expect(wrapper.text()).not.toContain('different-source-name.mp4')
    wrapper.unmount()
  })

  it.each(['csv', 'json'])('starts an export job with the run folder for %s', async (format) => {
    api.post.mockResolvedValue({ data: queuedJob('video_7_annotated') })
    const wrapper = shallowMount(ExportAnnotations, { props: { videoId: 7 } })
    await flushPromises()
    await wrapper.get('select.form-select-sm').setValue(format)
    await wrapper.get('button.btn-success').trigger('click')
    await flushPromises()
    expect(api.post).toHaveBeenCalledWith(
      JOB_START,
      expect.objectContaining({
        output_dir: 'video_7_annotated',
        output_path: `annotations.${format}`,
        output_format: format,
        export_profile: 'pts_dataset_v1',
        video_id: 7,
        center_key: 'center-a',
        use_export_flags: true,
        only_validated: true,
        transcode_frames: true
      })
    )
    expect(api.post.mock.calls[0]?.[1]).not.toHaveProperty('segment_ids')
    expect(wrapper.get('[role="alert"]').text()).toContain('wurde gestartet')
    wrapper.unmount()
  })

  it('submits a user-chosen single-segment folder name', async () => {
    api.post.mockResolvedValue({ data: queuedJob('studie_a-run_1') })
    const wrapper = shallowMount(ExportAnnotations, { props: { videoId: 7 } })
    await flushPromises()
    const folderInput = wrapper.get('[data-test="export-output-dir"]')
    expect((folderInput.element as HTMLInputElement).value).toBe('video_7_annotated')
    await folderInput.setValue('  studie_a-run_1  ')
    await wrapper.get('button.btn-success').trigger('click')
    await flushPromises()
    expect(api.post).toHaveBeenCalledWith(
      JOB_START,
      expect.objectContaining({ output_dir: 'studie_a-run_1', output_path: 'annotations.csv' })
    )
    wrapper.unmount()
  })

  it('restores the per-video default folder', async () => {
    const wrapper = shallowMount(ExportAnnotations, { props: { videoId: 7 } })
    await flushPromises()
    const folderInput = wrapper.get('[data-test="export-output-dir"]')
    await folderInput.setValue('custom_run')
    await wrapper.get('[data-test="export-output-dir-reset"]').trigger('click')
    expect((folderInput.element as HTMLInputElement).value).toBe('video_7_annotated')
    wrapper.unmount()
  })

  it.each([
    '',
    '   ',
    '/srv/private/exports',
    '../escape',
    'studie_a/run_1',
    'a//b',
    './a',
    'a\\b',
    '.locks',
    '_hidden',
    'a b',
    'ä',
    'a'.repeat(129)
  ])(
    'blocks unsafe folder %j before dispatch',
    async (folder) => {
      const wrapper = shallowMount(ExportAnnotations, { props: { videoId: 7 } })
      await flushPromises()
      await wrapper.get('[data-test="export-output-dir"]').setValue(folder)
      await wrapper.get('button.btn-success').trigger('click')
      await flushPromises()
      expect(api.post).not.toHaveBeenCalled()
      expect(wrapper.get('[role="alert"]').text()).toContain('Ausgabe-Verzeichnis')
      wrapper.unmount()
    }
  )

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
      api.post.mockResolvedValue({ data: queuedJob('video_7_annotated') })
      const wrapper = shallowMount(ExportAnnotations, { props: { videoId: 7 } })
      await flushPromises()
      expect(useVideoStore().videoList.videos[0]?.centerKey).toBe('center-a')
      await wrapper.get('button.btn-success').trigger('click')
      await flushPromises()
      expect(api.post).toHaveBeenCalledWith(
        JOB_START,
        expect.objectContaining({ center_key: 'center-a', all_centers: false })
      )
      expect(api.post.mock.calls[0]?.[1]).not.toHaveProperty('centerKey')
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
