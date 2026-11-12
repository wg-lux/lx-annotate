import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import BrowserUploadPanel from '../BrowserUploadPanel.vue'
import { uploadFiles } from '@/api/upload'
vi.mock('@/api/upload', () => ({ uploadFiles: vi.fn() }))
const upload = vi.mocked(uploadFiles)
async function prepare(files: File[]) {
  const wrapper = mount(BrowserUploadPanel, {
    global: { stubs: { RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } }
  })
  await wrapper.get('#upload-center').setValue(' center-a ')
  const input = wrapper.get('#upload-files')
  Object.defineProperty(input.element, 'files', { value: files })
  await input.trigger('change')
  return wrapper
}
describe('browser intake', () => {
  beforeEach(() => {
    upload.mockReset()
    upload.mockResolvedValue({ uploadId: 'job', statusUrl: '/status/' })
  })
  it('submits raw media with center scope and refreshes after acceptance', async () => {
    const files = [new File(['video'], 'video.mp4'), new File(['pdf'], 'report.pdf')]
    const wrapper = await prepare(files)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(upload).toHaveBeenNthCalledWith(1, [files[0]], {
      centerKey: 'center-a',
      sourceSystem: 'lx-annotate-browser'
    })
    expect(upload).toHaveBeenNthCalledWith(2, [files[1]], {
      centerKey: 'center-a',
      sourceSystem: 'lx-annotate-browser'
    })
    expect(wrapper.emitted('accepted')).toHaveLength(2)
    expect(wrapper.get('a').attributes('href')).toBe('/studies')
    expect(wrapper.get('button').attributes('disabled')).toBeDefined()
  })
  it('retries rejected files without resubmitting accepted files', async () => {
    const files = [new File(['a'], 'a.pdf'), new File(['b'], 'b.mp4')]
    upload.mockRejectedValueOnce(new Error('Forbidden'))
    const wrapper = await prepare(files)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.text()).toContain('Upload fehlgeschlagen')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(upload).toHaveBeenCalledTimes(3)
    expect(upload.mock.calls[2]?.[0]).toEqual([files[0]])
  })
  it.each(['empty', 'large', 'unsupported'])('rejects %s files before sending', async (kind) => {
    const file = new File(kind === 'empty' ? [] : ['x'], kind === 'unsupported' ? 'x.exe' : 'x.mp4')
    if (kind === 'large') Object.defineProperty(file, 'size', { value: 1024 ** 3 + 1 })
    const wrapper = await prepare([file])
    await wrapper.get('form').trigger('submit')
    expect(upload).not.toHaveBeenCalled()
    expect(wrapper.get('[role="alert"]').text()).toContain('1 GiB')
  })
  it('prevents duplicate submissions while pending', async () => {
    let finish: (() => void) | undefined
    upload.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = () => {
            resolve({ uploadId: 'job', statusUrl: '/status/' })
          }
        })
    )
    const wrapper = await prepare([new File(['x'], 'x.pdf')])
    await wrapper.get('form').trigger('submit')
    await wrapper.get('form').trigger('submit')
    expect(upload).toHaveBeenCalledTimes(1)
    finish?.()
    await flushPromises()
  })
})
