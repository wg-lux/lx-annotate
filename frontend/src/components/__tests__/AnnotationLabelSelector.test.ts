import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import AnnotationLabelSelector from '../AnnotationLabelSelector.vue'
import type { AnnotationLabelCatalog } from '@/api/annotationLabelsApi'

const mocks = vi.hoisted(() => ({ catalog: vi.fn(), studies: vi.fn() }))
vi.mock('@/api/annotationLabelsApi', () => ({ fetchAnnotationLabelCatalog: mocks.catalog }))
vi.mock('@/api/studyCohortApi', () => ({ fetchStudyCohorts: mocks.studies }))
const catalog: AnnotationLabelCatalog = {
  studyCohortId: null,
  locked: false,
  labels: [],
  scopes: []
}

describe('optional study label selector', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    localStorage.clear()
    mocks.catalog.mockResolvedValue(catalog)
    mocks.studies.mockResolvedValue([{ id: 7, name: 'Study' }])
  })

  it('restores the requested catalog and scope on return, scoped to the signed-in user', async () => {
    const studyCatalog = {
      ...catalog,
      studyCohortId: 7,
      scopes: [{ name: 'expert', displayName: 'Expert', labels: [] }]
    }
    mocks.catalog.mockResolvedValue(studyCatalog)
    const props = { catalog: null, scope: '', rememberFor: 'user-one' }
    const first = mount(AnnotationLabelSelector, { props })
    await flushPromises()
    await first.get('[data-test="label-study"]').setValue('7')
    await flushPromises()
    await first.setProps({ catalog: studyCatalog })
    await first.get('[data-test="label-scope"]').setValue('expert')
    first.unmount()

    const second = mount(AnnotationLabelSelector, { props })
    await flushPromises()
    expect(mocks.catalog).toHaveBeenLastCalledWith(7)
    expect(second.emitted('catalog')).toEqual([[studyCatalog]])
    expect(second.emitted('update:scope')).toEqual([['expert']])
    expect(second.emitted('context-blocked')).toEqual([[true], [false]])

    await second.setProps({ rememberFor: 'user-two' })
    await flushPromises()
    expect(second.emitted('catalog')?.at(-1)).toEqual([null])
    expect(mocks.catalog).toHaveBeenCalledTimes(2)
  })

  it('keeps edits blocked when restoring the saved catalog fails until the study is cleared', async () => {
    localStorage.setItem('videoAnnotationLabels.v1.user-one', JSON.stringify({ studyId: 7, scope: '' }))
    mocks.catalog.mockRejectedValue(new Error('Forbidden'))
    const wrapper = mount(AnnotationLabelSelector, {
      props: { catalog: null, scope: '', rememberFor: 'user-one' }
    })
    await flushPromises()
    expect(wrapper.emitted('context-blocked')).toEqual([[true]])
    expect(wrapper.get('[role="alert"]').text()).toContain('Gespeicherte Studienlabels')
    await wrapper.get('[data-test="label-study"]').setValue('')
    expect(wrapper.emitted('context-blocked')).toEqual([[true], [false]])
    expect(localStorage.getItem('videoAnnotationLabels.v1.user-one')).toBeNull()
  })

  it('keeps unscoped annotation independent from catalog requests when the study list fails', async () => {
    mocks.studies.mockRejectedValue(new Error('Forbidden'))
    const wrapper = mount(AnnotationLabelSelector, { props: { catalog: null, scope: '' } })
    await flushPromises()
    expect(wrapper.emitted('catalog')).toBeUndefined()
    expect(mocks.catalog).not.toHaveBeenCalled()
    expect(wrapper.get('[role="alert"]').text()).toContain('ohne Studie bleibt möglich')
  })

  it('keeps prior context on failure and can clear a selected study without a working backend', async () => {
    const selected = { ...catalog, studyCohortId: 7, locked: true }
    const wrapper = mount(AnnotationLabelSelector, { props: { catalog: selected, scope: '' } })
    await flushPromises()
    mocks.catalog.mockRejectedValue(new Error('Offline'))
    await wrapper.get('[data-test="reload-label-catalog"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('bisherige Auswahl bleibt aktiv')
    const calls = mocks.catalog.mock.calls.length
    await wrapper.get('[data-test="label-study"]').setValue('')
    expect(wrapper.emitted('catalog')?.at(-1)).toEqual([null])
    expect(mocks.catalog).toHaveBeenCalledTimes(calls)
  })

  it('ignores late reload responses after the user clears the study', async () => {
    let resolve!: (value: AnnotationLabelCatalog) => void
    mocks.catalog.mockReturnValue(
      new Promise<AnnotationLabelCatalog>((done) => {
        resolve = done
      })
    )
    const wrapper = mount(AnnotationLabelSelector, {
      props: { catalog: { ...catalog, studyCohortId: 7 }, scope: '' }
    })
    await flushPromises()
    await wrapper.get('[data-test="reload-label-catalog"]').trigger('click')
    const select = wrapper.get<HTMLSelectElement>('[data-test="label-study"]')
    expect(select.element.disabled).toBe(false)
    await select.setValue('')
    resolve(catalog)
    await flushPromises()
    expect(wrapper.emitted('catalog')).toEqual([[null]])
  })

  it('keeps the current expertise scope when discarding hidden edits is declined', async () => {
    const wrapper = mount(AnnotationLabelSelector, {
      props: {
        catalog: { ...catalog, scopes: [{ name: 'expert', displayName: 'Expert', labels: [] }] },
        scope: '', beforeScopeChange: () => false
      }
    })
    await flushPromises()
    await wrapper.get('[data-test="label-scope"]').setValue('expert')
    expect(wrapper.emitted('update:scope')).toBeUndefined()
  })

  it('does not change context when abandoning a draft is declined', async () => {
    const wrapper = mount(AnnotationLabelSelector, {
      props: { catalog: null, scope: '', beforeChange: () => false }
    })
    await flushPromises()
    await wrapper.get('[data-test="label-study"]').setValue('7')
    expect(mocks.catalog).not.toHaveBeenCalled()
  })
})
