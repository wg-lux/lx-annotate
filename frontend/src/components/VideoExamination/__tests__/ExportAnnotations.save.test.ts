import { flushPromises, shallowMount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAnonymizationStore } from '@/stores/anonymizationStore'
import ExportAnnotations from '../ExportAnnotations.vue'

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))
vi.mock('@/api/axiosInstance', () => ({
  default: api,
  r: (path: string) => `/endoreg-api/${path}`,
  silentRequestConfig: () => ({ suppressErrorToast: true })
}))

const JOBS = '/endoreg-api/media/videos/export-annotated/jobs/'
const JOB_ID = '6f1c1c1e-0000-4000-8000-000000000001'

const videoRow = {
  id: 7,
  original_file_name: 'video-7',
  status: 'completed',
  center_key: 'center-a',
  center_name: 'Center A',
  processor_name: 'processor',
  segment_annotations_validated: true,
  segments: []
}

const runFiles = {
  annotations: 'id,label\n1,polyp\n',
  frame: 'JPEGDATA'
}

const listing = {
  jobId: JOB_ID,
  outputDir: 'video_7_annotated',
  files: [
    { path: 'annotations.csv', size: runFiles.annotations.length },
    { path: 'video_7/frames/frame_1.jpg', size: runFiles.frame.length }
  ]
}

function job(status: string, extra: object = {}) {
  return {
    id: JOB_ID,
    status,
    outputDir: 'video_7_annotated',
    result:
      status === 'completed'
        ? {
            outputPath: 'video_7_annotated/annotations.csv',
            rowCount: 1,
            exportedVideoCount: 0,
            exportedFrameCount: 1,
            videoOutputDir: null,
            frameOutputDir: 'video_7_annotated/video_7/frames'
          }
        : null,
    error: '',
    ...extra
  }
}

// In-memory stand-in for the File System Access API handles.
class FakeFile {
  content: Blob | null = null
  createWritable() {
    let pending: Blob | null = null
    return Promise.resolve({
      write: (blob: Blob) => {
        pending = blob
        return Promise.resolve()
      },
      close: () => {
        this.content = pending
        return Promise.resolve()
      },
      abort: () => Promise.resolve()
    })
  }
}

// jsdom's Blob has no text(), so committed content is read through FileReader.
function blobText(blob: Blob | null | undefined): Promise<string> {
  if (!blob) return Promise.reject(new Error('Expected a committed file'))
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      resolve(reader.result as string)
    }
    reader.onerror = () => {
      reject(reader.error ?? new Error('Could not read the committed file'))
    }
    reader.readAsText(blob)
  })
}

class FakeDir {
  entries = new Map<string, FakeDir | FakeFile>()
  getDirectoryHandle(name: string, options?: { create?: boolean }) {
    const existing = this.entries.get(name)
    if (existing instanceof FakeDir) return Promise.resolve(existing)
    if (!options?.create) return Promise.reject(new DOMException('missing', 'NotFoundError'))
    const created = new FakeDir()
    this.entries.set(name, created)
    return Promise.resolve(created)
  }
  getFileHandle(name: string, options?: { create?: boolean }) {
    const existing = this.entries.get(name)
    if (existing instanceof FakeFile) return Promise.resolve(existing)
    if (!options?.create) return Promise.reject(new DOMException('missing', 'NotFoundError'))
    const created = new FakeFile()
    this.entries.set(name, created)
    return Promise.resolve(created)
  }
  removeEntry(name: string) {
    this.entries.delete(name)
    return Promise.resolve()
  }
  read(path: string): Blob | null | undefined {
    const [head = '', ...rest] = path.split('/')
    const node = this.entries.get(head)
    if (rest.length === 0) return node instanceof FakeFile ? node.content : undefined
    return node instanceof FakeDir ? node.read(rest.join('/')) : undefined
  }
}

function routeGets(options: { jobStatuses: object[]; fileBody?: (path: string) => string }) {
  const statuses = [...options.jobStatuses]
  api.get.mockImplementation((url: string) => {
    if (url.endsWith('/media/videos/')) return Promise.resolve({ data: [videoRow] })
    if (url === `${JOBS}${JOB_ID}/`) {
      return Promise.resolve({ data: statuses.length > 1 ? statuses.shift() : statuses[0] })
    }
    if (url === `${JOBS}${JOB_ID}/files/`) return Promise.resolve({ data: listing })
    const filePrefix = `${JOBS}${JOB_ID}/files/`
    if (url.startsWith(filePrefix)) {
      const path = decodeURIComponent(url.slice(filePrefix.length))
      const body =
        options.fileBody?.(path) ??
        (path === 'annotations.csv' ? runFiles.annotations : runFiles.frame)
      return Promise.resolve({ data: new Blob([body]) })
    }
    return Promise.resolve({ data: [] })
  })
}

async function mountAndRunJob(statuses: object[], fileBody?: (path: string) => string) {
  routeGets({ jobStatuses: statuses, fileBody })
  api.post.mockResolvedValue({ data: job('queued') })
  const wrapper = shallowMount(ExportAnnotations, { props: { videoId: 7 } })
  await flushPromises()
  await wrapper.get('button.btn-success').trigger('click')
  await flushPromises()
  for (let tick = 0; tick < statuses.length; tick += 1) {
    await vi.advanceTimersByTimeAsync(2000)
    await flushPromises()
  }
  return wrapper
}

describe('per-video export job and local save', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    vi.spyOn(useAnonymizationStore(), 'fetchOverview').mockResolvedValue([])
  })
  afterEach(() => {
    vi.useRealTimers()
    Reflect.deleteProperty(window, 'showDirectoryPicker')
  })

  it('resumes a late export only on its original video', async () => {
    routeGets({ jobStatuses: [job('completed')] })
    let finish!: () => void
    api.post.mockReturnValueOnce(new Promise((resolve) => {
      finish = () => {
        resolve({ data: job('queued') })
      }
    }))
    const wrapper = shallowMount(ExportAnnotations, { props: { videoId: 7 } })
    await flushPromises()
    await wrapper.get('button.btn-success').trigger('click')
    await wrapper.setProps({ videoId: 8 })
    finish()
    await vi.advanceTimersByTimeAsync(2000)
    expect(api.get).not.toHaveBeenCalledWith(`${JOBS}${JOB_ID}/`)
    await wrapper.setProps({ videoId: 7 })
    await vi.advanceTimersByTimeAsync(2000)
    expect(wrapper.find('[data-test="export-save"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('polls the started job until completed and then offers saving', async () => {
    const wrapper = await mountAndRunJob([job('running'), job('completed')])
    expect(api.post).toHaveBeenCalledWith(`${JOBS}start/`, expect.any(Object))
    expect(api.get).toHaveBeenCalledWith(`${JOBS}${JOB_ID}/`)
    expect(wrapper.get('[role="alert"]').text()).toContain('Export abgeschlossen: 1 Annotationen')
    expect(wrapper.get('[data-test="export-save"]').text()).toBe('Als ZIP herunterladen')
    wrapper.unmount()
  })

  it.each([
    ['failed', 'Export fehlgeschlagen: Segmente nicht finalisiert'],
    ['lost', 'Export abgebrochen (Status „lost“): Segmente nicht finalisiert']
  ])('reports a %s job with its error and no save button', async (status, text) => {
    const wrapper = await mountAndRunJob([job(status, { error: 'Segmente nicht finalisiert' })])
    expect(wrapper.get('[role="alert"]').text()).toBe(text)
    expect(wrapper.find('[data-test="export-save"]').exists()).toBe(false)
    expect(wrapper.get('button.btn-success').attributes('disabled')).toBeUndefined()
    wrapper.unmount()
  })

  it('writes nested run files into a new folder at the picked destination', async () => {
    const destination = new FakeDir()
    const picker = vi.fn().mockResolvedValue(destination)
    Reflect.set(window, 'showDirectoryPicker', picker)
    const wrapper = await mountAndRunJob([job('completed')])
    const save = wrapper.get('[data-test="export-save"]')
    expect(save.text()).toBe('In Ordner speichern …')
    await save.trigger('click')
    await flushPromises()

    expect(picker).toHaveBeenCalledWith({ mode: 'readwrite' })
    expect(api.get).toHaveBeenCalledWith(
      `${JOBS}${JOB_ID}/files/video_7/frames/frame_1.jpg`,
      { responseType: 'blob' }
    )
    expect(await blobText(destination.read('video_7_annotated/annotations.csv'))).toBe(
      runFiles.annotations
    )
    expect(await blobText(destination.read('video_7_annotated/video_7/frames/frame_1.jpg'))).toBe(
      runFiles.frame
    )
    expect(wrapper.get('[data-test="export-save-progress"]').text()).toContain('2 / 2 Dateien')
    expect(wrapper.get('[role="alert"]').text()).toContain('Ordner „video_7_annotated“ gespeichert')
    wrapper.unmount()
  })

  it('removes the created folder when a file arrives truncated', async () => {
    const destination = new FakeDir()
    Reflect.set(window, 'showDirectoryPicker', vi.fn().mockResolvedValue(destination))
    const wrapper = await mountAndRunJob([job('completed')], (path) =>
      path === 'annotations.csv' ? runFiles.annotations : 'JPEG'
    )
    await wrapper.get('[data-test="export-save"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain(
      'video_7/frames/frame_1.jpg wurde unvollständig übertragen'
    )
    expect(destination.entries.has('video_7_annotated')).toBe(false)
    wrapper.unmount()
  })

  it('refuses to merge into an existing folder of the same name', async () => {
    const destination = new FakeDir()
    destination.entries.set('video_7_annotated', new FakeDir())
    Reflect.set(window, 'showDirectoryPicker', vi.fn().mockResolvedValue(destination))
    const wrapper = await mountAndRunJob([job('completed')])
    await wrapper.get('[data-test="export-save"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('existiert bereits ein Ordner')
    expect(api.get).not.toHaveBeenCalledWith(expect.stringContaining('/files/annotations.csv'), {
      responseType: 'blob'
    })
    wrapper.unmount()
  })

  it('treats a cancelled picker as no-op', async () => {
    Reflect.set(
      window,
      'showDirectoryPicker',
      vi.fn().mockRejectedValue(new DOMException('cancelled', 'AbortError'))
    )
    const wrapper = await mountAndRunJob([job('completed')])
    await wrapper.get('[data-test="export-save"]').trigger('click')
    await flushPromises()
    expect(api.get).not.toHaveBeenCalledWith(`${JOBS}${JOB_ID}/files/`)
    expect(wrapper.get('[role="alert"]').text()).toContain('Export abgeschlossen')
    wrapper.unmount()
  })

  it('falls back to the ZIP archive when no folder picker exists', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const wrapper = await mountAndRunJob([job('completed')])
    await wrapper.get('[data-test="export-save"]').trigger('click')
    await flushPromises()
    expect(api.get).toHaveBeenCalledWith(`${JOBS}${JOB_ID}/files/`)
    const link = click.mock.contexts[0] as HTMLAnchorElement
    expect(link.getAttribute('href')).toBe(`${JOBS}${JOB_ID}/archive.zip`)
    expect(link.download).toBe('video_7_annotated.zip')
    expect(wrapper.get('[role="alert"]').text()).toContain('video_7_annotated.zip')
    click.mockRestore()
    wrapper.unmount()
  })

  it('shows the backend refusal instead of starting a ZIP download', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const wrapper = await mountAndRunJob([job('completed')])
    api.get.mockRejectedValueOnce({
      response: { data: { error: 'A newer export job reuses this output_dir.' } }
    })
    await wrapper.get('[data-test="export-save"]').trigger('click')
    await flushPromises()
    expect(click).not.toHaveBeenCalled()
    expect(wrapper.get('[role="alert"]').text()).toBe('A newer export job reuses this output_dir.')
    click.mockRestore()
    wrapper.unmount()
  })
})
