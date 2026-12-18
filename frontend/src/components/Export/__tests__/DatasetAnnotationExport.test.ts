import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import { createAppRouter } from '@/router'
import { useAuthKcStore } from '@/stores/auth_kc'
import Export from '@/views/Export.vue'
import type {
  FrameAnnotationExportJob,
  FrameAnnotationExportJobList
} from '@/api/frameAnnotationExportJobsApi'

const hoisted = vi.hoisted(() => ({
  fetchFrameAnnotationExportJobs: vi.fn(),
  validateFrameAnnotationExport: vi.fn(),
  startFrameAnnotationExport: vi.fn(),
  saveDownload: vi.fn()
}))

vi.mock('@/api/frameAnnotationExportJobsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/frameAnnotationExportJobsApi')>()),
  fetchFrameAnnotationExportJobs: hoisted.fetchFrameAnnotationExportJobs,
  validateFrameAnnotationExport: hoisted.validateFrameAnnotationExport,
  startFrameAnnotationExport: hoisted.startFrameAnnotationExport
}))
vi.mock('@/utils/saveDownload', () => ({ saveDownload: hoisted.saveDownload }))

import DatasetAnnotationExport from '@/components/Export/DatasetAnnotationExport.vue'
import { parseFrameAnnotationExportYaml } from '@/api/frameAnnotationExportJobsApi'

function job(overrides: Partial<FrameAnnotationExportJob> = {}): FrameAnnotationExportJob {
  return {
    id: 'job-1',
    status: 'queued',
    centerKey: 'center-a',
    allCenters: false,
    outputDir: 'run_001',
    result: null,
    error: '',
    requestedBy: 'reviewer',
    createdAt: '2026-10-28T10:00:00Z',
    startedAt: null,
    finishedAt: null,
    ...overrides
  }
}

function list(overrides: Partial<FrameAnnotationExportJobList> = {}): FrameAnnotationExportJobList {
  return {
    results: [],
    centerOptions: [{ centerKey: 'center-a', name: 'Center A' }],
    allCentersAllowed: false,
    ...overrides
  }
}

function readBlob(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      resolve(typeof reader.result === 'string' ? reader.result : '')
    }
    reader.onerror = () => {
      reject(reader.error ?? new Error('read failed'))
    }
    reader.readAsText(blob)
  })
}

function delayRefresh() {
  let finishRefresh!: (value: FrameAnnotationExportJobList) => void
  hoisted.fetchFrameAnnotationExportJobs.mockReturnValueOnce(
    new Promise<FrameAnnotationExportJobList>((resolve) => {
      finishRefresh = resolve
    })
  )
  return finishRefresh
}

async function mountPanel() {
  const wrapper = mount(DatasetAnnotationExport)
  await flushPromises()
  return wrapper
}

async function fillForm(wrapper: Awaited<ReturnType<typeof mountPanel>>) {
  await wrapper.get('[data-test="dataset-export-run"]').setValue('run_001')
  await wrapper.get('[data-test="dataset-export-scope"]').setValue('center-a')
}

describe('DatasetAnnotationExport AAA contract', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    hoisted.fetchFrameAnnotationExportJobs.mockResolvedValue(list())
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('offers only the centers the backend allows', async () => {
    const wrapper = await mountPanel()

    const options = wrapper.findAll('[data-test="dataset-export-scope"] option')

    expect(options.map((option) => option.text())).toEqual(['Bitte wählen', 'Center A'])
    expect(wrapper.find('[data-test="dataset-export-all-centers"]').exists()).toBe(false)
  })

  it('offers all centers to administrators', async () => {
    hoisted.fetchFrameAnnotationExportJobs.mockResolvedValue(list({ allCentersAllowed: true }))

    const wrapper = await mountPanel()

    expect(wrapper.find('[data-test="dataset-export-all-centers"]').exists()).toBe(true)
  })

  it('validates the snake_case contract for the selected center', async () => {
    hoisted.validateFrameAnnotationExport.mockResolvedValue({
      outputDir: 'run_001',
      centerKey: 'center-a',
      allCenters: false
    })
    const wrapper = await mountPanel()
    await fillForm(wrapper)

    await wrapper.get('[data-test="dataset-export-validate"]').trigger('click')
    await flushPromises()

    expect(hoisted.validateFrameAnnotationExport).toHaveBeenCalledWith(
      expect.objectContaining({
        output_dir: 'run_001',
        center_key: 'center-a',
        all_centers: false,
        export_profile: 'pts_dataset_v1'
      })
    )
    expect(wrapper.get('[data-test="dataset-export-message"]').text()).toContain(
      'Konfiguration gültig'
    )
  })

  it('shows backend validation errors', async () => {
    hoisted.validateFrameAnnotationExport.mockRejectedValue({
      response: { data: { errors: ['output_dir must be one name'] } }
    })
    const wrapper = await mountPanel()

    await wrapper.get('[data-test="dataset-export-validate"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-test="dataset-export-message"]').text()).toBe(
      'output_dir must be one name'
    )
  })

  it('starts a job and polls until it completes', async () => {
    vi.useFakeTimers()
    hoisted.startFrameAnnotationExport.mockResolvedValue(job())
    const wrapper = await mountPanel()
    await fillForm(wrapper)
    hoisted.fetchFrameAnnotationExportJobs.mockResolvedValue(
      list({
        results: [
          job({
            status: 'completed',
            result: {
              outputPath: 'run_001/annotations.csv',
              rowCount: 12,
              exportedVideoCount: 0,
              exportedFrameCount: 12,
              videoOutputDir: null,
              frameOutputDir: 'run_001/frames'
            }
          })
        ]
      })
    )

    await wrapper.get('[data-test="dataset-export-form"]').trigger('submit')
    await flushPromises()
    expect(wrapper.get('[data-test="dataset-export-job-job-1"]').text()).toContain('Wartet')

    await vi.advanceTimersByTimeAsync(5000)
    await flushPromises()

    const row = wrapper.get('[data-test="dataset-export-job-job-1"]').text()
    expect(row).toContain('Fertig')
    expect(row).toContain('12 Zeilen, 12 Frames → run_001/annotations.csv')
    expect(hoisted.fetchFrameAnnotationExportJobs).toHaveBeenCalledTimes(2)
  })

  it('keeps polling a new job when a pre-submission status response arrives late', async () => {
    vi.useFakeTimers()
    hoisted.fetchFrameAnnotationExportJobs.mockResolvedValueOnce(list({ results: [job()] }))
    const wrapper = await mountPanel()
    await fillForm(wrapper)
    const finishRefresh = delayRefresh()
    await vi.advanceTimersByTimeAsync(5000)
    hoisted.startFrameAnnotationExport.mockResolvedValueOnce(job({ id: 'job-2' }))
    await wrapper.get('[data-test="dataset-export-form"]').trigger('submit')
    await flushPromises()
    finishRefresh(list({ results: [job({ status: 'completed' })] }))
    await flushPromises()
    const selector = '[data-test="dataset-export-job-job-2"]'
    expect(wrapper.get(selector).text()).toContain('Wartet')
    hoisted.fetchFrameAnnotationExportJobs.mockResolvedValueOnce(
      list({ results: [job({ id: 'job-2', status: 'completed' })] })
    )
    await vi.advanceTimersByTimeAsync(5000)
    expect(wrapper.get(selector).text()).toContain('Fertig')
    wrapper.unmount()
  })

  it('serializes slow status requests and stops requesting after a terminal status', async () => {
    vi.useFakeTimers()
    hoisted.fetchFrameAnnotationExportJobs.mockResolvedValue(list({ results: [job()] }))
    const wrapper = await mountPanel()
    const finishRefresh = delayRefresh()
    await vi.advanceTimersByTimeAsync(15000)
    expect(hoisted.fetchFrameAnnotationExportJobs).toHaveBeenCalledTimes(2)
    finishRefresh(list({ results: [job({ status: 'completed' })] }))
    await flushPromises()
    await vi.advanceTimersByTimeAsync(15000)
    expect(hoisted.fetchFrameAnnotationExportJobs).toHaveBeenCalledTimes(2)
    expect(wrapper.get('[data-test="dataset-export-job-job-1"]').text()).toContain('Fertig')
    wrapper.unmount()
  })

  it('shows refresh failure and retries through the owned polling lifecycle', async () => {
    vi.useFakeTimers()
    hoisted.fetchFrameAnnotationExportJobs.mockResolvedValue(list({ results: [job()] }))
    const wrapper = await mountPanel()
    hoisted.fetchFrameAnnotationExportJobs.mockRejectedValueOnce(
      new Error('Status nicht verfügbar')
    )
    await vi.advanceTimersByTimeAsync(5000)
    expect(wrapper.get('[data-test="dataset-export-message"]').text()).toContain(
      'Status nicht verfügbar'
    )
    await vi.advanceTimersByTimeAsync(5000)
    expect(hoisted.fetchFrameAnnotationExportJobs).toHaveBeenCalledTimes(3)
    wrapper.unmount()
  })

  it('retries an initial failure and restores center selection without remounting', async () => {
    vi.useFakeTimers()
    hoisted.fetchFrameAnnotationExportJobs.mockRejectedValueOnce(
      new Error('Status nicht verfügbar')
    )
    const wrapper = await mountPanel()
    expect(wrapper.get('[data-test="dataset-export-message"]').text()).toContain(
      'Status nicht verfügbar'
    )
    expect(wrapper.findAll('[data-test="dataset-export-scope"] option')).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(5000)
    await flushPromises()

    expect(hoisted.fetchFrameAnnotationExportJobs).toHaveBeenCalledTimes(2)
    expect(wrapper.findAll('[data-test="dataset-export-scope"] option').map((option) => option.text()))
      .toEqual(['Bitte wählen', 'Center A'])
    await fillForm(wrapper)
    hoisted.startFrameAnnotationExport.mockResolvedValue(job())
    await wrapper.get('[data-test="dataset-export-form"]').trigger('submit')
    await flushPromises()
    expect(wrapper.get('[data-test="dataset-export-job-job-1"]').text()).toContain('Wartet')
    wrapper.unmount()
  })

  it('imports a selected YAML file into the actual form before validation', async () => {
    const wrapper = await mountPanel()
    const content =
      'output_dir: imported_run\ncenter_key: center-a\noutput_format: json\noutput_path: annotations.json\n'
    const file = new File([content], 'run.yml')
    Object.defineProperty(file, 'text', { value: () => Promise.resolve(content) })
    const input = wrapper.get<HTMLInputElement>('[data-test="dataset-export-yaml-import"]')
    Object.defineProperty(input.element, 'files', { value: [file] })
    await input.trigger('change')
    await flushPromises()
    expect(wrapper.get<HTMLInputElement>('[data-test="dataset-export-run"]').element.value).toBe(
      'imported_run'
    )
    expect(wrapper.get<HTMLSelectElement>('[data-test="dataset-export-scope"]').element.value).toBe(
      'center-a'
    )
    hoisted.validateFrameAnnotationExport.mockResolvedValue({
      outputDir: 'imported_run',
      centerKey: 'center-a',
      allCenters: false
    })
    await wrapper.get('[data-test="dataset-export-validate"]').trigger('click')
    await flushPromises()
    expect(hoisted.validateFrameAnnotationExport).toHaveBeenCalledWith(
      expect.objectContaining({
        output_dir: 'imported_run',
        center_key: 'center-a',
        output_format: 'json',
        output_path: 'annotations.json'
      })
    )
    wrapper.unmount()
  })

  it('stops dataset polling when the export tab is changed', async () => {
    vi.useFakeTimers()
    hoisted.fetchFrameAnnotationExportJobs.mockResolvedValue(list({ results: [job()] }))
    const auth = useAuthKcStore()
    auth.user = { username: 'reviewer', roles: ['endoregdb_user'] }
    auth.roles = ['endoregdb_user']
    auth.loaded = true
    const router = createAppRouter(createMemoryHistory())
    await router.push('/export?mode=dataset')
    await router.isReady()
    const wrapper = mount(Export, {
      global: {
        plugins: [router],
        stubs: {
          CaseStudyExcelExport: true,
          StudyCohortExcelExport: true,
          StudyLedgerExchange: true,
          ExportAnnotations: true
        }
      }
    })
    await flushPromises()
    expect(wrapper.find('[data-test="dataset-export-form"]').exists()).toBe(true)
    await vi.advanceTimersByTimeAsync(5000)
    expect(hoisted.fetchFrameAnnotationExportJobs).toHaveBeenCalledTimes(2)
    await wrapper.get('[data-test="case-export-tab"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="dataset-export-form"]').exists()).toBe(false)
    await vi.advanceTimersByTimeAsync(10000)
    expect(hoisted.fetchFrameAnnotationExportJobs).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('downloads the current form as YAML that parses back to the same config', async () => {
    const wrapper = await mountPanel()
    await fillForm(wrapper)

    await wrapper.get('[data-test="dataset-export-yaml-download"]').trigger('click')

    const [blob, filename] = hoisted.saveDownload.mock.calls[0] as [Blob, string]
    expect(filename).toBe('run_001.yml')
    const parsed = parseFrameAnnotationExportYaml(await readBlob(blob))
    expect(parsed.output_dir).toBe('run_001')
    expect(parsed.center_key).toBe('center-a')
  })
})

describe('parseFrameAnnotationExportYaml', () => {
  it.each([
    ['unknown_key: true\n', 'Unbekanntes Feld'],
    ['load_base_data: true\n', 'load_base_data'],
    ['only_validated: "yes please"\n', 'Ungültiger Wert für only_validated'],
    ['- not a mapping\n', 'Zuordnung']
  ])('rejects %j', (text, expected) => {
    expect(() => parseFrameAnnotationExportYaml(text)).toThrow(expected)
  })

  it('keeps imported values and defaults the rest', () => {
    const config = parseFrameAnnotationExportYaml(
      'output_dir: run_002\nall_centers: true\nlimit: 50\nsegment_ids: [1, 2]\n'
    )

    expect(config).toMatchObject({
      output_dir: 'run_002',
      all_centers: true,
      limit: 50,
      segment_ids: [1, 2],
      export_profile: 'pts_dataset_v1'
    })
  })
})
