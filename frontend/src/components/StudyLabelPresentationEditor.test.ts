import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import StudyLabelPresentationEditor from './StudyLabelPresentationEditor.vue'
import { fetchAnnotationLabelCatalog } from '@/api/annotationLabelsApi'
import type { StudyLabelPresentation } from '@/api/studyCohortApi'

vi.mock('@/api/annotationLabelsApi', () => ({ fetchAnnotationLabelCatalog: vi.fn() }))

describe('study label presentation settings', () => {
  beforeEach(() => {
    vi.mocked(fetchAnnotationLabelCatalog)
      .mockReset()
      .mockResolvedValue({
        studyCohortId: null,
        locked: false,
        scopes: [],
        labels: [
          { id: 1, name: 'low_quality', displayName: 'Low quality', color: '#123456' },
          { id: 2, name: 'polyp', displayName: null, color: null }
        ]
      })
  })

  it('leaves legacy metadata and catalog unloaded until configuration is enabled', async () => {
    const wrapper = mount(StudyLabelPresentationEditor)
    await flushPromises()
    expect(fetchAnnotationLabelCatalog).not.toHaveBeenCalled()
    await wrapper.get('button').trigger('click')
    expect(wrapper.emitted('update:modelValue')?.[0]).toEqual([
      { locked: false, labels: [], scopes: [] }
    ])
  })

  it('edits presentation without changing canonical identity, orders labels, and removes scope references', async () => {
    const config: StudyLabelPresentation = {
      locked: true,
      labels: [{ name: 'low_quality', displayName: 'Low quality', color: '#123456' }],
      scopes: [{ name: 'expert', displayName: 'Expert', labels: ['low_quality'] }]
    }
    const wrapper = mount(StudyLabelPresentationEditor, { props: { modelValue: config } })
    await flushPromises()
    await wrapper.get('[data-label="low_quality"] input').setValue('Bildqualität')
    expect(config.labels[0]).toMatchObject({ name: 'low_quality', displayName: 'Bildqualität' })
    await wrapper.get('[data-testid="label-to-add"]').setValue('polyp')
    const add = wrapper.findAll('button').find((button) => button.text() === 'Hinzufügen')
    if (!add) throw new Error('Missing label add button')
    await add.trigger('click')
    expect(config.labels.map((label) => label.name)).toEqual(['low_quality', 'polyp'])
    await wrapper.get('[aria-label="polyp nach oben"]').trigger('click')
    expect(config.labels.map((label) => label.name)).toEqual(['polyp', 'low_quality'])
    const remove = wrapper
      .get('[data-label="low_quality"]')
      .findAll('button')
      .find((button) => button.text() === 'Label entfernen')
    if (!remove) throw new Error('Missing label remove button')
    await remove.trigger('click')
    expect(config.labels.map((label) => label.name)).toEqual(['polyp'])
    expect(config.scopes[0].labels).toEqual([])
    expect(wrapper.find('[data-label="polyp"] input').attributes('disabled')).toBeUndefined()
  })

  it('explains an empty whitelist and retains configuration when reloading fails', async () => {
    vi.mocked(fetchAnnotationLabelCatalog).mockRejectedValue(new Error('Unavailable'))
    const config: StudyLabelPresentation = { locked: true, labels: [], scopes: [] }
    const wrapper = mount(StudyLabelPresentationEditor, { props: { modelValue: config } })
    await flushPromises()
    expect(wrapper.get('[role="status"]').text()).toContain('Liste ist leer')
    expect(wrapper.get('[role="alert"]').text()).toContain('konnte nicht geladen')
    expect(config).toEqual({ locked: true, labels: [], scopes: [] })
  })
})
