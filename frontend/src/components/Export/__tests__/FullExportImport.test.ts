import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import FullExportImport from '../FullExportImport.vue'
import type { FullExportImportSession } from '@/api/fullExportImportApi'

const api = vi.hoisted(() => ({
  create: vi.fn(),
  upload: vi.fn(),
  verify: vi.fn(),
  apply: vi.fn(),
  fetch: vi.fn(),
  discard: vi.fn()
}))
vi.mock('@/api/fullExportImportApi', () => ({
  createFullExportImport: api.create,
  uploadFullExportArchive: api.upload,
  verifyFullExportImport: api.verify,
  applyFullExportImport: api.apply,
  fetchFullExportImport: api.fetch,
  discardFullExportImport: api.discard
}))

const counts = { videos: 2, annotations: 7, segments: 3, reusedVideos: 0 }

function session(overrides: Partial<FullExportImportSession> = {}): FullExportImportSession {
  return {
    id: 'session',
    state: 'uploading',
    centerKey: 'restore',
    fileName: 'study.zip',
    sizeBytes: 4,
    chunkBytes: 32,
    chunkCount: 1,
    receivedChunks: [],
    verification: null,
    result: null,
    error: '',
    ...overrides
  }
}

async function dropArchive(wrapper: ReturnType<typeof mount>, file: File) {
  await wrapper.get('#full-export-center').setValue('restore')
  await wrapper
    .get('#full-export-archive-drop')
    .trigger('drop', { dataTransfer: { files: [file], items: [] } })
}

describe('FullExportImport', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    api.create.mockResolvedValue(session())
    api.upload.mockResolvedValue(session({ receivedChunks: [0] }))
    api.verify.mockResolvedValue(session({ state: 'verifying', receivedChunks: [0] }))
    api.fetch.mockResolvedValue(session({ state: 'verified', verification: counts }))
    api.apply.mockResolvedValue(session({ state: 'applying', verification: counts }))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('uploads a dropped ZIP, verifies it and imports only after confirmation', async () => {
    const wrapper = mount(FullExportImport)
    const file = new File(['PK\x03\x04'], 'study.zip')
    await dropArchive(wrapper, file)
    await wrapper.get('[data-test="full-export-upload"]').trigger('click')
    await flushPromises()
    expect(api.create).toHaveBeenCalledWith('restore', file)
    expect(api.upload).toHaveBeenCalledWith(session(), file, expect.any(Function))
    expect(api.verify).toHaveBeenCalledWith('session')
    expect(wrapper.text()).toContain('Export wird geprüft')

    await vi.advanceTimersByTimeAsync(2000)
    await flushPromises()
    expect(wrapper.get('[data-test="full-export-verification"]').text()).toContain(
      '2 Videos, 7 Annotationen, 3 Segmente'
    )
    expect(wrapper.get('[data-test="full-export-apply"]').attributes('disabled')).toBeDefined()
    await wrapper.get('#full-export-confirm').setValue(true)
    await wrapper.get('[data-test="full-export-apply"]').trigger('click')
    await flushPromises()
    expect(api.apply).toHaveBeenCalledWith('session')

    api.fetch.mockResolvedValue(session({ state: 'applied', verification: counts, result: counts }))
    await vi.advanceTimersByTimeAsync(2000)
    await flushPromises()
    expect(wrapper.text()).toContain('Import abgeschlossen: 2 Videos')
  })

  it('reports a failed verification and offers to discard the staged export', async () => {
    api.fetch.mockResolvedValue(
      session({ state: 'failed', error: 'Processed video hash differs from manifest' })
    )
    const wrapper = mount(FullExportImport)
    await dropArchive(wrapper, new File(['PK\x03\x04'], 'study.zip'))
    await wrapper.get('[data-test="full-export-upload"]').trigger('click')
    await flushPromises()
    await vi.advanceTimersByTimeAsync(2000)
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain(
      'Prüfung fehlgeschlagen: Processed video hash differs from manifest'
    )
    expect(wrapper.find('[data-test="full-export-apply"]').exists()).toBe(false)
    await wrapper.get('[data-test="full-export-discard"]').trigger('click')
    await flushPromises()
    expect(api.discard).toHaveBeenCalledWith('session')
    expect(wrapper.find('[data-test="full-export-upload"]').exists()).toBe(true)
  })

  it('resumes an interrupted upload with the same session', async () => {
    api.upload.mockRejectedValueOnce(new Error('network'))
    const wrapper = mount(FullExportImport)
    const file = new File(['PK\x03\x04'], 'study.zip')
    await dropArchive(wrapper, file)
    await wrapper.get('[data-test="full-export-upload"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('Upload unterbrochen')
    const resume = wrapper.get('[data-test="full-export-upload"]')
    expect(resume.text()).toBe('Upload fortsetzen')
    await resume.trigger('click')
    await flushPromises()
    expect(api.create).toHaveBeenCalledTimes(1)
    expect(api.upload).toHaveBeenCalledTimes(2)
    expect(api.verify).toHaveBeenCalledWith('session')
  })
})
