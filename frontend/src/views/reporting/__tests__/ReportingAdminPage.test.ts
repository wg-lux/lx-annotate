import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import { createAppRouter } from '@/router'
import { normalizeFindings } from '@/api/findings.contract'
import { findingsApi } from '@/api/findingsApi'
import TerminologyDownload from '@/components/Reporting/TerminologyDownload.vue'
import { useExaminationStore } from '@/stores/examinationStore'
import { useTerminologyStore } from '@/stores/terminologyStore'
import ReportingAdminPage from '../ReportingAdminPage.vue'

const flow = vi.hoisted(() => ({ hasUnpersistedDraftChanges: true, flushDraftAutosave: vi.fn() }))
vi.mock('@/stores/reportingFlowStore', () => ({ useReportingFlowStore: () => flow }))

const primary = { moduleName: 'coloreg', version: '1.0.0', medicalField: null, isActive: true }
const other = { ...primary, version: '2.0.0', isActive: false }

async function setupPage() {
  const terminology = useTerminologyStore()
  terminology.bundles = [primary, other]
  terminology.registryActiveBundle = primary
  terminology.registryRevision = 'r1'
  const examinations = useExaminationStore()
  examinations.exams = [{ id: 9, name: 'colonoscopy', nameDe: 'Koloskopie' }]
  const refresh = vi.spyOn(examinations, 'fetchExaminations').mockResolvedValue()
  const wrapper = mount(ReportingAdminPage, { global: { stubs: { RouterLink: RouterLinkStub } } })
  await flushPromises()
  async function pick(selector: string, files: File[]) {
    const input = wrapper.get(selector)
    Object.defineProperty(input.element, 'files', { value: files, configurable: true })
    await input.trigger('change')
    await flushPromises()
  }
  return { wrapper, terminology, refresh, pick }
}

describe('ReportingAdminPage', () => {
  it('resolves independently of the patient reporting shell', () => {
    const route = createAppRouter(createMemoryHistory()).resolve('/berichtsverwaltung')
    expect(route.matched.map((record) => record.path)).toEqual(['/berichtsverwaltung'])
  })

  it('offers PDF imports and saves dirty drafts before importing all folder files', async () => {
    const { wrapper, terminology, refresh, pick } = await setupPage()
    expect(wrapper.find('[data-test="report-import-button"]').exists()).toBe(true)
    const importFolders = vi
      .spyOn(terminology, 'importBundleFolders')
      .mockResolvedValue({ imported: [primary], failures: [] })
    const files = [new File([], 'config.yaml'), new File([], 'findings.yaml')]
    await pick('[webkitdirectory]', files)
    expect(flow.flushDraftAutosave.mock.invocationCallOrder[0]).toBeLessThan(
      importFolders.mock.invocationCallOrder[0]
    )
    expect(importFolders).toHaveBeenCalledWith(files)
    expect(refresh).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('1 Paket installiert')
  })

  it('blocks imports when saving fails', async () => {
    const { wrapper, terminology, pick } = await setupPage()
    const importFolders = vi.spyOn(terminology, 'importBundleFolders')
    flow.flushDraftAutosave.mockRejectedValueOnce(new Error('save unavailable'))
    await pick('[webkitdirectory]', [new File([], 'config.yaml')])
    expect(importFolders).not.toHaveBeenCalled()
    expect(wrapper.get('[role="alert"]').text()).toContain('save unavailable')
  })

  it('imports multiple archives and downloaded packages, and surfaces failed downloads', async () => {
    const { wrapper, terminology, pick, refresh } = await setupPage()
    const archives = vi
      .spyOn(terminology, 'importBundles')
      .mockResolvedValueOnce({ imported: [primary, other], failures: [] })
      .mockResolvedValueOnce({
        imported: [],
        failures: [{ sourceName: 'pkg.zip', message: 'Unauthorized' }]
      })
    const files = [new File([], 'first.zip'), new File([], 'second.zip')]
    await pick('[accept=".zip,application/zip"]', files)
    expect(archives).toHaveBeenCalledWith(files)
    expect(wrapper.text()).toContain('2 Pakete installiert')
    const downloaded = new File([], 'pkg.zip')
    wrapper.getComponent(TerminologyDownload).vm.$emit('downloaded', downloaded)
    await flushPromises()
    expect(archives).toHaveBeenLastCalledWith([downloaded])
    expect(wrapper.get('[role="alert"]').text()).toContain('pkg.zip: Unauthorized')
    expect(refresh).toHaveBeenCalledTimes(2)
  })

  it.each([
    [
      { response: { status: 409, data: { detail: 'Version already exists' } } },
      'Version already exists'
    ],
    [{ response: { status: 401, data: { detail: 'Unauthorized' } } }, 'Unauthorized'],
    [{ message: 'request timed out' }, 'request timed out']
  ] as const)('preserves active terminology on an import error (%s)', async (error, expected) => {
    const { wrapper, terminology, pick } = await setupPage()
    vi.spyOn(terminology, 'importBundles').mockRejectedValueOnce(error)
    await pick('[accept=".zip,application/zip"]', [new File([], 'first.zip')])
    expect(terminology.activeBundle).toEqual(primary)
    expect(wrapper.get('[role="alert"]').text()).toContain(expected)
  })

  it('ignores stale catalogs and applies human tags to the selected catalog finding only', async () => {
    const { wrapper, terminology } = await setupPage()
    let finishPrevious!: () => void
    const previous = new Promise<ReturnType<typeof normalizeFindings>>((resolve) => {
      finishPrevious = () => {
        resolve([])
      }
    })
    const catalog = vi
      .spyOn(findingsApi, 'getExaminationFindings')
      .mockReturnValueOnce(previous)
      .mockResolvedValueOnce(
        normalizeFindings([
          {
            id: 8,
            name: 'lesion',
            classifications: [],
            locationClassifications: [],
            morphologyClassifications: [],
            tagAssignments: [{ name: 'mucosal', source: 'system' }]
          }
        ])
      )
    const assign = vi
      .spyOn(findingsApi, 'assignTag')
      .mockRejectedValueOnce(new Error('Forbidden'))
      .mockResolvedValue({ name: 'flat', source: 'human' })
    await wrapper.get('#tag-examination').setValue('9')
    await wrapper.get('select').setValue('coloreg@@2.0.0')
    await flushPromises()
    finishPrevious()
    await flushPromises()
    expect(catalog).toHaveBeenLastCalledWith(9, { moduleName: 'coloreg', moduleVersion: '2.0.0' })
    expect(terminology.activeBundle).toEqual(primary)
    await wrapper.get('#tag-finding').setValue('8')
    expect(wrapper.get('#catalog-tag-suggestions option').attributes('value')).toBe('mucosal')
    const input = wrapper.get('#finding-definition-tag')
    await input.setValue(' flat ')
    const form = wrapper.get('fieldset form')
    await form.trigger('submit')
    await flushPromises()
    expect(assign).toHaveBeenCalledWith(8, 'flat')
    expect(form.get('[role="alert"]').text()).toContain('Berechtigung')
    expect(form.text()).not.toContain('flat (manuell)')
    await form.trigger('submit')
    await flushPromises()
    expect(form.get('[aria-label="Befund-Tags"]').text()).toContain('flat (manuell)')
    expect(form.find('[role="alert"]').exists()).toBe(false)
  })
})
