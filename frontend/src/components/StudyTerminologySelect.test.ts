import { reactive } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import StudyMetadataEditor from './StudyMetadataEditor.vue'
import { emptyStudyMetadata } from '@/api/studyCohortApi'
import { useTerminologyStore } from '@/stores/terminologyStore'
import { fetchTerminologyBundles } from '@/api/terminologyApi'

vi.mock('@/api/terminologyApi', async (original) => ({
  ...(await original<typeof import('@/api/terminologyApi')>()),
  fetchTerminologyBundles: vi.fn()
}))
vi.mock('@/api/knowledgeBaseGraphApi', () => ({
  fetchKnowledgeBaseGraphSnapshot: vi.fn().mockRejectedValue(new Error('not under test'))
}))
const bundle = {
  moduleName: 'editor_package',
  version: '1.2.3',
  medicalField: null,
  isActive: true
}

describe('study terminology settings', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.mocked(fetchTerminologyBundles).mockReset()
  })

  function mountEditor(module = '', version = '') {
    const metadata = emptyStudyMetadata()
    metadata.terminologyRequirements = [{ module, version }]
    metadata.inclusionCriteria = [
      {
        name: 'Findings',
        description: '',
        concepts: [{ module, version, kind: 'finding', name: 'polyp' }]
      }
    ]
    return { metadata, wrapper: mount(StudyMetadataEditor, { props: { modelValue: reactive(metadata) } }) }
  }

  it('loads the central registry once and fills blank references with the editor package identity', async () => {
    vi.mocked(fetchTerminologyBundles).mockResolvedValue({
      revision: 'r1',
      active: bundle,
      bundles: [bundle]
    })
    const { metadata, wrapper } = mountEditor()
    await flushPromises()
    expect(fetchTerminologyBundles).toHaveBeenCalledTimes(1)
    expect(metadata.terminologyRequirements).toEqual([
      { module: 'editor_package', version: '1.2.3' }
    ])
    expect(metadata.inclusionCriteria[0].concepts[0]).toEqual({
      module: 'editor_package',
      version: '1.2.3',
      kind: 'finding',
      name: 'polyp'
    })
    expect(wrapper.text()).toContain('editor_package · 1.2.3')
    const nextBundle = { ...bundle, version: '2.0.0' }
    useTerminologyStore().bundles.push(nextBundle)
    useTerminologyStore().selectReportingBundle(nextBundle)
    await flushPromises()
    expect(metadata.terminologyRequirements[0].version).toBe('1.2.3')
  })

  it('defaults new study references to the registry rather than the reporting selection', async () => {
    const reportingBundle = { ...bundle, moduleName: 'reporting_only' }
    vi.mocked(fetchTerminologyBundles).mockResolvedValue({
      revision: 'r1',
      active: bundle,
      bundles: [bundle, reportingBundle]
    })
    const terminology = useTerminologyStore()
    await terminology.loadBundles()
    terminology.selectReportingBundle(reportingBundle)
    const { metadata } = mountEditor()
    await flushPromises()
    expect(metadata.terminologyRequirements[0]).toEqual({
      module: bundle.moduleName,
      version: bundle.version
    })
    expect(terminology.activeBundle?.moduleName).toBe('reporting_only')
  })

  it('preserves historical pins and allows explicit selection of a registered identity', async () => {
    vi.mocked(fetchTerminologyBundles).mockResolvedValue({
      revision: 'r1',
      active: bundle,
      bundles: [bundle]
    })
    const { metadata, wrapper } = mountEditor('historical', '0.9')
    await flushPromises()
    expect(wrapper.text()).toContain('historical · 0.9 (nicht registriert)')
    expect(metadata.terminologyRequirements[0].version).toBe('0.9')
    await wrapper.get('select').setValue('editor_package@@1.2.3')
    expect(metadata.terminologyRequirements[0]).toEqual({
      module: 'editor_package',
      version: '1.2.3'
    })
    expect(metadata.inclusionCriteria[0].concepts[0].version).toBe('0.9')
  })

  it('reuses the study package for new analysis references while retaining existing concept pins', async () => {
    const studyBundle = { ...bundle, version: '2.0', isActive: false }
    vi.mocked(fetchTerminologyBundles).mockResolvedValue({
      revision: 'r1',
      active: bundle,
      bundles: [bundle, studyBundle]
    })
    const { metadata, wrapper } = mountEditor(bundle.moduleName, bundle.version)
    await flushPromises()

    await wrapper.get('select').setValue('editor_package@@2.0')
    await wrapper.get('[data-test="add-analysis"]').trigger('click')

    expect(metadata.analysisDefinitions?.[0]).toMatchObject({ module: bundle.moduleName, version: '2.0' })
    expect(metadata.inclusionCriteria[0].concepts[0].version).toBe(bundle.version)
  })

  it('shows load errors and retries without inventing a version', async () => {
    vi.mocked(fetchTerminologyBundles).mockRejectedValueOnce(new Error('Registry unavailable'))
    const { metadata, wrapper } = mountEditor()
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toBe('Registry unavailable')
    expect(metadata.terminologyRequirements[0]).toEqual({ module: '', version: '' })
    vi.mocked(fetchTerminologyBundles).mockResolvedValue({
      revision: 'r1',
      active: null,
      bundles: []
    })
    await wrapper.getComponent({ name: 'StudyTerminologySelect' }).get('button').trigger('click')
    await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(metadata.terminologyRequirements[0].version).toBe('')
  })
})
