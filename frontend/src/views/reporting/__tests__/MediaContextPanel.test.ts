import { flushPromises, mount } from '@vue/test-utils'
import { ref, unref } from 'vue'
import { reportBuilderContextKey } from '../reportBuilderContext'
import { describe, expect, it } from 'vitest'
import type { TimelineLatestPayload } from '@/api/reportingTimelineApi'
import {
  hoisted,
  mountedShells,
  requireDefined,
  useReportingShellHarness
} from './reportingShellHarness'
import MediaContextPanel from '../MediaContextPanel.vue'

function history(videoId: number, frameNumber: number): TimelineLatestPayload {
  return {
    patient: { id: 42, firstName: null, lastName: null, dob: null, isRealPerson: false },
    latestReport: null,
    latestVideo: {
      id: videoId,
      patientExaminationId: 314,
      mediaType: 'video',
      streamOptions: [
        { type: 'raw', url: '/timeline/video/raw' },
        { type: 'processed', url: '/timeline/video/processed' }
      ]
    },
    latestFrames: [
      {
        videoId,
        frameNumber,
        category: null,
        segmentId: null,
        segmentLabel: null,
        selectionSource: null,
        streamUrl: '/timeline/frame'
      }
    ]
  }
}

function mountPanel() {
  const technicalDetails = ref(false)
  const wrapper = mount(MediaContextPanel, {
    global: { provide: { [reportBuilderContextKey]: { technicalDetails } } }
  })
  mountedShells.push(wrapper)
  const click = async (label: string) => {
    await requireDefined(
      wrapper.findAll('button').find((item) => item.text().includes(label)),
      label
    ).trigger('click')
    await flushPromises()
  }
  return { wrapper, click, technicalDetails }
}

describe('MediaContextPanel', () => {
  useReportingShellHarness()

  it('starts authenticated playback on demand and keeps stream types and IDs behind technical details', async () => {
    const flow = hoisted.flowRef.current
    flow.setMediaPreload(history(999, 1))
    const { wrapper, click, technicalDetails } = mountPanel()
    await flushPromises()
    expect(wrapper.get('video').attributes('src')).toBeUndefined()
    expect(wrapper.text()).not.toContain('999')
    expect(wrapper.text()).not.toContain('raw')
    const options = hoisted.useAuthenticatedVideoStream.mock.calls[0][0]
    expect(options.videoId.value).toBe(999)
    expect(unref(options.artifactKind)).toBe('processed')
    expect(options.enabled?.value).toBe(false)
    await click('Video abspielen')
    expect(options.enabled?.value).toBe(true)
    technicalDetails.value = true
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain('999')
    await click('raw')
    expect(unref(options.artifactKind)).toBe('raw')
    flow.setMediaPreload(history(101, 2))
    await flushPromises()
    expect(options.videoId.value).toBe(101)
    expect(unref(options.artifactKind)).toBe('processed')
    expect(options.enabled?.value).toBe(false)
  })

  it('refreshes decoded previews without selecting an image until clicked and prevents duplicates', async () => {
    const flow = hoisted.flowRef.current
    flow.setMediaPreload(history(100, 1))
    const { wrapper, click } = mountPanel()
    await flushPromises()
    const preview = 'img[alt="Vorschau des ausgewählten Videobildes"]'
    expect(wrapper.get(preview).attributes('src')).toMatch(/^blob:/)
    flow.setMediaPreload(history(101, 2))
    await flushPromises()
    expect(wrapper.get(preview).attributes('src')).toMatch(/^blob:/)
    expect(
      hoisted.axiosApi.get.mock.calls.some(([url]) =>
        url.includes('/videos/101/frames/2/decoded-stream/')
      )
    ).toBe(true)
    expect(flow.preferredReportFrame).toBeNull()
    await click('#2')
    const selected = { videoId: 101, frameNumber: 2, timestamp: 0.08 }
    expect(flow.preferredReportFrame).toEqual(selected)
    expect(flow.reportFrameSelectionStatus).toBe('ready')
    expect(flow.selectedReportFrames).toBeNull()
    await click('Zum Bericht hinzufügen')
    expect(flow.selectedReportFrames).toEqual([selected])
    expect(wrapper.get('[data-test="add-report-frame"]').attributes('disabled')).toBeDefined()
    await click('Entfernen')
    expect(flow.selectedReportFrames).toEqual([])
    expect(wrapper.text()).toContain('0 / 24 Bilder ausgewählt')
  })

  it('filters candidates while retaining explicitly added frames', async () => {
    const { wrapper, click } = mountPanel()
    const first = { videoId: 100, frameNumber: 0, timestamp: 0 }
    const second = { videoId: 100, frameNumber: 5, timestamp: 0.2 }
    const labels = ['polyp', 'normal']
    hoisted.axiosApi.get.mockResolvedValueOnce({
      data: { frames: [{ ...first, labels: ['polyp'] }], labels, nextOffset: null }
    })
    await click('Bilder durchsuchen')
    await click('#0')
    await click('Zum Bericht hinzufügen')
    hoisted.axiosApi.get.mockResolvedValueOnce({
      data: { frames: [{ ...second, labels: ['normal'] }], labels, nextOffset: null }
    })
    await wrapper.get('#report-frame-label').setValue('normal')
    await flushPromises()
    expect(hoisted.axiosApi.get).toHaveBeenCalledWith(
      '/patient-examination-reports/frame-candidates',
      { params: { patient_examination_id: 314, label: 'normal', offset: 0 } }
    )
    await click('#5')
    await click('Zum Bericht hinzufügen')
    expect(hoisted.flowRef.current.selectedReportFrames).toEqual([first, second])
    await wrapper.get('button[aria-label="Bild 0 entfernen"]').trigger('click')
    expect(hoisted.flowRef.current.selectedReportFrames).toEqual([second])
  })

  it('invalidates an in-flight export selection when leaving the image stage', async () => {
    const flow = hoisted.flowRef.current
    flow.setMediaPreload(history(100, 1))
    const { wrapper } = mountPanel()
    await flushPromises()
    const get = requireDefined(hoisted.axiosApi.get.getMockImplementation(), 'decoded preview')
    let resolve!: (value: unknown) => void
    hoisted.axiosApi.get.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done
      })
    )
    await requireDefined(
      wrapper.findAll('button').find((item) => item.text().includes('#1')),
      'first frame'
    ).trigger('click')
    expect(flow.reportFrameSelectionStatus).toBe('loading')
    wrapper.unmount()
    resolve(await get('/videos/100/frames/1/decoded-stream/'))
    await flushPromises()
    expect(flow.preferredReportFrame).toBeNull()
    expect(flow.reportFrameSelectionStatus).toBe('error')
  })

  it('discards late candidates after the examination changes', async () => {
    const { wrapper } = mountPanel()
    let resolve!: (value: unknown) => void
    hoisted.axiosApi.get.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done
      })
    )
    await wrapper.get('button').trigger('click')
    hoisted.flowRef.current.patientExaminationId = 315
    resolve({
      data: {
        frames: [{ videoId: 100, frameNumber: 66, timestamp: 0, labels: ['polyp'] }],
        labels: ['polyp'],
        nextOffset: null
      }
    })
    await flushPromises()
    expect(wrapper.text()).not.toContain('polyp')
    expect(wrapper.text()).not.toContain('#66')
  })
})
