import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent, inject, h } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import ReportTemplateAuthoringPage from '../ReportTemplateAuthoringPage.vue'
import {
  reportTemplateLifecycleContextKey,
  type ReportTemplateLifecycleContext
} from '../reportTemplateLifecycleContext'
import { fetchTerminologyBundles } from '@/api/terminologyApi'
import { useTerminologyStore } from '@/stores/terminologyStore'

vi.mock('@/api/terminologyApi', async (original) => ({
  ...(await original<typeof import('@/api/terminologyApi')>()),
  fetchTerminologyBundles: vi.fn()
}))

const captured: { context: ReportTemplateLifecycleContext | null } = { context: null }
vi.mock('../ReportTemplateBuilderPage.vue', () => ({
  default: defineComponent({
    setup() {
      captured.context = inject(reportTemplateLifecycleContextKey, null)
      return () => h('div', { 'data-testid': 'template-builder' })
    }
  })
}))

const registry = { moduleName: 'coloreg', version: '1.0.0', medicalField: null, isActive: true }
const other = { ...registry, version: '2.0.0', isActive: false }

describe('ReportTemplateAuthoringPage', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    captured.context = null
    vi.mocked(fetchTerminologyBundles).mockResolvedValue({
      revision: 'r1',
      active: registry,
      bundles: [registry, other]
    })
  })

  it('pins its own terminology version without changing the reporting selection', async () => {
    const wrapper = mount(ReportTemplateAuthoringPage)
    await flushPromises()

    const context = captured.context
    if (!context) throw new Error('Expected the template lifecycle context to be provided.')
    expect(wrapper.find('[data-testid="template-builder"]').exists()).toBe(true)
    expect(context.activeModuleName.value).toBe('coloreg')
    expect(context.activeModuleVersion.value).toBe('1.0.0')
    expect(context.activeExaminationName.value).toBe('')

    await wrapper.get('select').setValue('coloreg@@2.0.0')
    expect(context.activeModuleVersion.value).toBe('2.0.0')
    expect(useTerminologyStore().activeBundle?.version).toBe('1.0.0')
  })
})
