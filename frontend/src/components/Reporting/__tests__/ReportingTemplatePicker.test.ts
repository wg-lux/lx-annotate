import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import ReportingTemplatePicker from '../ReportingTemplatePicker.vue'
import type { TerminologyReportTemplateBundle } from '@/api/terminologyApi'

const { fetchCatalog } = vi.hoisted(() => ({ fetchCatalog: vi.fn() }))
vi.mock('@/api/terminologyApi', () => ({ fetchTerminologyReportTemplates: fetchCatalog }))

function bundle(version: string, templateName = 'colonoscopy'): TerminologyReportTemplateBundle {
  return {
    moduleName: 'reporting',
    version,
    medicalField: 'gastroenterology',
    isActive: false,
    error: null,
    templates: [
      {
        name: templateName,
        version: '1',
        examination: 'colonoscopy',
        nameDe: 'Koloskopie',
        nameEn: 'Colonoscopy'
      }
    ]
  }
}

describe('report template discovery', () => {
  beforeEach(() => vi.clearAllMocks())

  it('guides selection without silently binding a single available version', async () => {
    fetchCatalog.mockResolvedValue({ revision: '1', bundles: [bundle('1')] })
    const wrapper = mount(ReportingTemplatePicker, {
      props: { examination: '', language: 'de', disabled: false }
    })
    const templates = wrapper.get('#new-examination-template')
    const versions = wrapper.get<HTMLSelectElement>('#new-examination-terminology')
    expect(templates.text()).toContain('Zuerst Untersuchung wählen')
    expect(fetchCatalog).not.toHaveBeenCalled()
    await wrapper.setProps({ examination: 'colonoscopy' })
    await flushPromises()
    expect(versions.element.disabled).toBe(true)
    expect(versions.text()).toContain('Zuerst Vorlage wählen')
    await templates.setValue('colonoscopy')
    expect(versions.element.disabled).toBe(false)
    expect(versions.element.value).toBe('')
    expect(wrapper.get('[role="status"]').text()).toContain('Wählen Sie jetzt')
    expect(wrapper.emitted('select')?.at(-1)).toEqual([null])
    await versions.setValue('reporting@@1')
    expect(wrapper.get('[role="status"]').text()).toContain('Befunde und Regeln')
    expect(wrapper.emitted('select')?.at(-1)?.[0]).toMatchObject({ version: '1' })
  })

  it('chooses a template first and shows every package version shipping it', async () => {
    fetchCatalog.mockResolvedValue({
      revision: '1',
      bundles: [
        bundle('1'),
        bundle('2'),
        {
          ...bundle('3'),
          moduleName: 'concepts',
          templates: []
        }
      ]
    })
    const wrapper = mount(ReportingTemplatePicker, {
      props: { examination: 'colonoscopy', language: 'de', disabled: false }
    })
    await flushPromises()
    expect(fetchCatalog).toHaveBeenCalledWith('colonoscopy')
    expect(wrapper.get('#new-examination-template').findAll('option')).toHaveLength(2)
    await wrapper.get('#new-examination-template').setValue('colonoscopy')
    const versions = wrapper.get('#new-examination-terminology')
    expect(versions.text()).toContain('reporting · 1')
    expect(versions.text()).toContain('reporting · 2')
    expect(versions.text()).not.toContain('concepts')
    await versions.setValue('reporting@@2')
    expect(wrapper.emitted('select')?.at(-1)).toEqual([
      {
        moduleName: 'reporting',
        version: '2',
        template: bundle('2').templates[0]
      }
    ])
    await wrapper.setProps({ examination: 'gastroscopy' })
    expect(wrapper.emitted('select')?.at(-1)).toEqual([null])
  })

  it('keeps usable templates selectable and exposes failed package identities', async () => {
    fetchCatalog.mockResolvedValue({
      revision: '1',
      bundles: [
        bundle('1'),
        {
          ...bundle('2'),
          templates: [],
          error: 'Package could not be loaded.'
        }
      ]
    })
    const wrapper = mount(ReportingTemplatePicker, {
      props: { examination: 'colonoscopy', language: 'en', disabled: false }
    })
    await flushPromises()
    expect(
      wrapper.get('[role="alert"]').element.parentElement?.textContent?.replace(/\s+/g, ' ').trim()
    ).toContain('reporting · 2: Package could not be loaded.')
    expect(wrapper.get('#new-examination-template').text()).toContain('Colonoscopy')
    expect(wrapper.get('#new-examination-template').attributes('disabled')).toBeUndefined()
  })

  it('preselects a compatible saved package and lets the user change its version', async () => {
    fetchCatalog.mockResolvedValue({
      revision: '1',
      bundles: [bundle('1'), bundle('2'), bundle('3', 'different_template')]
    })
    const wrapper = mount(ReportingTemplatePicker, {
      props: {
        examination: 'colonoscopy',
        language: 'de',
        disabled: false,
        preferredBundleKey: 'reporting@@2'
      }
    })
    await flushPromises()
    const templates = wrapper.get('#new-examination-template')
    const versions = wrapper.get<HTMLSelectElement>('#new-examination-terminology')
    await templates.setValue('colonoscopy')
    expect(versions.element.value).toBe('reporting@@2')
    expect(wrapper.emitted('select')?.at(-1)?.[0]).toMatchObject({ version: '2' })
    expect(wrapper.emitted('choose-package')).toBeUndefined()
    await versions.setValue('reporting@@1')
    expect(wrapper.emitted('select')?.at(-1)?.[0]).toMatchObject({ version: '1' })
    expect(wrapper.emitted('choose-package')).toEqual([['reporting@@1']])
    await templates.setValue('different_template')
    expect(versions.element.value).toBe('')
    expect(wrapper.emitted('select')?.at(-1)).toEqual([null])
  })

  it('rejects stale responses after the selected examination changes', async () => {
    let finish: ((value: unknown) => void) | undefined
    fetchCatalog.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    fetchCatalog.mockResolvedValueOnce({ revision: '2', bundles: [] })
    const wrapper = mount(ReportingTemplatePicker, {
      props: { examination: 'colonoscopy', language: 'de', disabled: false }
    })
    await wrapper.setProps({ examination: 'gastroscopy' })
    await flushPromises()
    finish?.({ revision: '1', bundles: [bundle('1')] })
    await flushPromises()
    expect(wrapper.get('#new-examination-template').findAll('option')).toHaveLength(1)
  })
})
