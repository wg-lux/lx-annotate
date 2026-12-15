import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import Timeline from '@/components/VideoExamination/Timeline.vue'

class ResizeObserverStub {
  static instances: ResizeObserverStub[] = []
  readonly disconnect = vi.fn()
  readonly observe = vi.fn()
  readonly callback: ResizeObserverCallback

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback
    ResizeObserverStub.instances.push(this)
  }
}

describe('Timeline lifecycle ownership', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    ResizeObserverStub.instances = []
    vi.stubGlobal('ResizeObserver', ResizeObserverStub)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  const props = {
    video: { duration: 120 },
    segments: [{
      id: 1,
      label: 'outside',
      startTime: 10,
      endTime: 20,
      avgConfidence: 1,
      labelID: 1,
      isDraft: false
    }]
  }

  it('does not retain render callbacks or create observers after immediate teardown', async () => {
    const wrapper = mount(Timeline, { props })
    wrapper.unmount()
    await nextTick()
    await flushPromises()

    expect(ResizeObserverStub.instances).toHaveLength(0)
  })

  it('replaces segment pointer handlers instead of accumulating them', async () => {
    const addPointer = vi.spyOn(HTMLElement.prototype, 'addEventListener')
    const removePointer = vi.spyOn(HTMLElement.prototype, 'removeEventListener')
    const wrapper = mount(Timeline, { props })
    await nextTick()

    const initialAdds = addPointer.mock.calls.filter(
      ([type]) => type.startsWith('pointer')
    ).length

    await wrapper.setProps({ segments: [{ ...props.segments[0], endTime: 30 }] })
    await nextTick()

    const removes = removePointer.mock.calls.filter(
      ([type]) => type.startsWith('pointer')
    ).length
    const adds = addPointer.mock.calls.filter(
      ([type]) => type.startsWith('pointer')
    ).length
    expect(removes).toBe(4)
    expect(adds).toBeGreaterThan(initialAdds)
    wrapper.unmount()
  })

  it('cancels the pending scroll snap timer on teardown', async () => {
    vi.useFakeTimers()
    const wrapper = mount(Timeline, { props })
    await nextTick()
    const timeline = wrapper.get<HTMLElement>('.timeline').element
    const scrollTo = vi.fn()
    Object.defineProperty(HTMLElement.prototype, 'scrollTo', {
      configurable: true,
      value: scrollTo
    })

    timeline.scrollTop = 23
    await wrapper.get<HTMLElement>('.timeline').trigger('scroll')
    wrapper.unmount()
    vi.advanceTimersByTime(120)

    expect(scrollTo).not.toHaveBeenCalled()
  })
})
