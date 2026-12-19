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
    selectionMode: true,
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

  it('requests undo without recreating an unconfirmed deletion or editing a locked track', async () => {
    const wrapper = mount(Timeline, { props: { ...props, activeSegmentId: 1 } })
    try {
      await flushPromises()
      const undo = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true }))
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete' }))
      expect(wrapper.emitted('segment-delete')).toHaveLength(1)
      undo()
      expect(wrapper.emitted('segment-create')).toBeUndefined()
      expect(wrapper.emitted('undo-delete')).toHaveLength(1)
      await wrapper.setProps({ selectionMode: false })
      undo()
      expect(wrapper.emitted('undo-delete')).toHaveLength(1)
    } finally {
      wrapper.unmount()
    }
  })

  it('does not retain render callbacks or create observers after immediate teardown', async () => {
    const wrapper = mount(Timeline, { props })
    wrapper.unmount()
    await nextTick()
    await flushPromises()

    expect(ResizeObserverStub.instances).toHaveLength(0)
  })

  it('retains pointer handlers through edits and removes them when the segment leaves', async () => {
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
    expect(initialAdds).toBeGreaterThanOrEqual(4)
    expect(removes).toBe(0)
    expect(adds).toBe(initialAdds)
    await wrapper.setProps({ segments: [] })
    expect(removePointer.mock.calls.filter(([type]) => type.startsWith('pointer'))).toHaveLength(4)
    wrapper.unmount()
  })

  it('commits only completed gestures after a same-ID update', async () => {
    const wrapper = mount(Timeline, { props })
    const segment = wrapper.get<HTMLElement>('.segment')
    const el = segment.element
    el.setPointerCapture = vi.fn()
    el.releasePointerCapture = vi.fn()
    Object.defineProperty(wrapper.get('.timeline').element, 'offsetWidth', { value: 120 })
    Object.defineProperties(el, { offsetLeft: { value: 10 }, offsetWidth: { value: 20 } })
    await wrapper.setProps({ segments: [{ ...props.segments[0], endTime: 30 }] })
    const initial = el.style.left
    await segment.trigger('pointerdown', { clientX: 10 })
    await segment.trigger('pointermove', { clientX: 20 })
    await segment.trigger('pointercancel')
    expect(el.style.left).toBe(initial)
    await segment.trigger('pointerdown', { clientX: 10 })
    await segment.trigger('pointerup', { clientX: 10 })
    expect(wrapper.emitted('segment-resize')).toBeUndefined()

    await segment.trigger('pointerdown', { clientX: 10 })
    await segment.trigger('pointerup', { clientX: 25 })
    await segment.get('.end-handle').trigger('pointerdown', { clientX: 30 })
    await segment.trigger('pointerup', { clientX: 45 })
    await segment.get('.start-handle').trigger('pointerdown', { clientX: 10 })
    await segment.trigger('pointerup', { clientX: -50 })
    await segment.get('.end-handle').trigger('pointerdown', { clientX: 30 })
    await segment.trigger('pointerup', { clientX: 200 })
    await wrapper.setProps({ selectionMode: false })
    await segment.trigger('pointerdown', { clientX: 10 })
    await segment.trigger('pointerup', { clientX: 20 })
    expect(wrapper.emitted('segment-resize')).toEqual([
      [1, 25, 45, 'drag', true],
      [1, 10, 45, 'end', true],
      [1, 0, 30, 'start', true],
      [1, 10, 120, 'end', true]
    ])
    wrapper.unmount()
  })

  it('allows the next click when a dragged segment disappears', async () => {
    const wrapper = mount(Timeline, { props })
    const segment = wrapper.get<HTMLElement>('.segment')
    segment.element.setPointerCapture = vi.fn()
    Object.defineProperty(wrapper.get('.timeline').element, 'offsetWidth', { value: 120 })
    await segment.trigger('pointerdown', { clientX: 10 })
    await segment.trigger('pointermove', { clientX: 20 })
    await wrapper.setProps({ segments: [{ ...props.segments[0], id: 2 }] })
    await wrapper.get('.start-handle').trigger('click')
    expect(wrapper.emitted('segment-select')).toEqual([[2]])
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
