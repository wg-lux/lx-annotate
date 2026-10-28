import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import { createAppRouter } from '@/router'
import { useAuthKcStore } from '@/stores/auth_kc'
import Export from '@/views/Export.vue'

const stubs = {
  CaseStudyExcelExport: { template: '<div data-test="cases-panel" />' },
  StudyCohortExcelExport: { template: '<div data-test="cohort-panel" />' },
  ExportAnnotations: { template: '<div data-test="segments-panel" />' },
  StudyLedgerExchange: { template: '<div data-test="ledger-panel" />' },
  DatasetAnnotationExport: { template: '<div data-test="dataset-panel" />' }
}

async function openExport(path: string) {
  const auth = useAuthKcStore()
  auth.user = { username: 'reviewer', roles: ['endoregdb_user'] }
  auth.roles = ['endoregdb_user']
  auth.loaded = true
  const router = createAppRouter(createMemoryHistory())
  await router.push(path)
  await router.isReady()
  const wrapper = mount(Export, { global: { plugins: [router], stubs } })
  return { wrapper, router }
}

describe('Export page navigation', () => {
  it.each([
    ['/export', 'cases'],
    ['/export?mode=cases', 'cases'],
    ['/export?mode=cohort', 'cohort'],
    ['/export?mode=segments', 'segments'],
    ['/export?mode=ledger', 'ledger'],
    ['/export?mode=dataset', 'dataset'],
    ['/export?mode=unknown', 'cases'],
    ['/export?mode=cohort&mode=ledger', 'cases']
  ])('opens %s directly in the %s mode', async (path, mode) => {
    const { wrapper, router } = await openExport(path)
    expect(router.currentRoute.value.name).toBe('Export')
    expect(wrapper.find(`[data-test="${mode}-panel"]`).exists()).toBe(true)
    expect(wrapper.findAll('[aria-selected="true"]')).toHaveLength(1)
    wrapper.unmount()
  })

  it.each([
    ['case', 'cases'],
    ['cohort', 'cohort'],
    ['segment', 'segments'],
    ['ledger', 'ledger'],
    ['dataset', 'dataset']
  ])('preserves the selected %s tab across reloads', async (tab, mode) => {
    const { wrapper, router } = await openExport('/export?mode=cohort&source=study#review')
    await wrapper.get(`[data-test="${tab}-export-tab"]`).trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ mode, source: 'study' })
    expect(router.currentRoute.value.hash).toBe('#review')
    expect(wrapper.find(`[data-test="${mode}-panel"]`).exists()).toBe(true)
    const { wrapper: reloaded } = await openExport(router.currentRoute.value.fullPath)
    expect(reloaded.find(`[data-test="${mode}-panel"]`).exists()).toBe(true)
    wrapper.unmount()
    reloaded.unmount()
  })

  it('follows same-route study links and browser back and forward', async () => {
    const { wrapper, router } = await openExport('/export?mode=cases')
    await router.push('/export?mode=cohort')
    await flushPromises()
    expect(wrapper.find('[data-test="cohort-panel"]').exists()).toBe(true)
    await router.push('/export?mode=ledger')
    await flushPromises()
    expect(wrapper.find('[data-test="ledger-panel"]').exists()).toBe(true)
    await router.push('/export?mode=dataset')
    await flushPromises()
    expect(wrapper.find('[data-test="dataset-panel"]').exists()).toBe(true)
    router.back()
    await flushPromises()
    expect(wrapper.find('[data-test="ledger-panel"]').exists()).toBe(true)
    router.forward()
    await flushPromises()
    expect(wrapper.find('[data-test="dataset-panel"]').exists()).toBe(true)
    wrapper.unmount()
  })
})
