import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import ImportPage from '../ImportPage.vue'
import BrowserUploadPanel from '@/components/Anonymizer/BrowserUploadPanel.vue'

const api = vi.hoisted(() => ({
  upload: vi.fn(),
  cohorts: vi.fn(),
  ledger: vi.fn(),
  mappings: vi.fn(),
  readMapping: vi.fn(),
  table: vi.fn()
}))
vi.mock('@/api/upload', () => ({ uploadFiles: api.upload }))
vi.mock('@/api/fullExportImportApi', () => ({
  createFullExportImport: vi.fn(),
  uploadFullExportArchive: vi.fn(),
  verifyFullExportImport: vi.fn(),
  applyFullExportImport: vi.fn(),
  fetchFullExportImport: vi.fn(),
  discardFullExportImport: vi.fn()
}))
vi.mock('@/api/studyCohortApi', () => ({ fetchStudyCohorts: api.cohorts }))
vi.mock('@/api/studyExportApi', () => ({
  importStudyLedgerWorkbook: api.ledger,
  fetchStoredStudyOptions: vi.fn(),
  fetchStudyLedgerWorkbook: vi.fn(),
  sendStudyLedgerToHub: vi.fn(),
  acceptStudyHubTransfer: vi.fn()
}))
vi.mock('@/api/tableImportApi', () => ({
  list_table_mappings: api.mappings,
  read_table_mapping: api.readMapping,
  import_study_table: api.table,
  save_table_mapping: vi.fn()
}))
const knowledgeBase = { knowledgeBaseModule: 'package', knowledgeBaseVersion: '1.0.0' }

const tableResult = {
  rows: 1,
  created: 1,
  replayed: 0,
  videos: 0,
  reports: 0,
  eligibleExaminations: 1,
  warnings: []
}

async function renderPage() {
  const wrapper = mount(ImportPage, {
    global: { stubs: { RouterLink: true, StudyTableMappingAssistant: true } }
  })
  await flushPromises()
  return wrapper
}

function folderDrop(files: File[]) {
  const batches = files.map((file) => [
    {
      isFile: true,
      file: (resolve: (file: File) => void) => {
        resolve(file)
      }
    }
  ])
  return {
    files: [],
    items: [
      {
        kind: 'file',
        getAsFile: () => null,
        webkitGetAsEntry: () => ({
          isDirectory: true,
          createReader: () => ({
            readEntries: (resolve: (entries: unknown[]) => void) => {
              resolve(batches.shift() ?? [])
            }
          })
        })
      }
    ]
  }
}

describe('Import page', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    api.cohorts.mockResolvedValue([{ id: 17, name: 'Saved cohort' }])
    api.upload.mockResolvedValue({ uploadId: 'job', statusUrl: '/status/' })
    api.ledger.mockResolvedValue(3)
    api.readMapping.mockResolvedValue('name: Mapping')
    api.mappings.mockResolvedValue({
      template: '',
      packages: [knowledgeBase],
      mappings: [{ id: 'mapping', name: 'Mapping' }],
      centers: [{ id: 2, name: 'Center' }]
    })
    api.table.mockResolvedValue(tableResult)
  })

  it('reads each batch of a dropped folder and waits for submission', async () => {
    const wrapper = await renderPage()
    const files = [new File(['video'], 'recording.mp4'), new File(['report'], 'report.pdf')]
    await wrapper.get('#upload-files-drop').trigger('drop', { dataTransfer: folderDrop(files) })
    await flushPromises()
    expect(wrapper.get('#upload-files-drop').text()).toContain('2 Dateien ausgewählt')
    expect(api.upload).not.toHaveBeenCalled()
    await wrapper.get('#upload-center').setValue('center-a')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(api.upload).toHaveBeenCalledTimes(2)
    expect(api.upload).toHaveBeenLastCalledWith([files[1]], {
      centerKey: 'center-a',
      sourceSystem: 'lx-annotate-browser'
    })
  })

  it('shows the regular anonymization upload separately from each LX export entry point', async () => {
    const wrapper = await renderPage()
    const rawUpload = wrapper.getComponent(BrowserUploadPanel)
    expect(rawUpload.get('h2').text()).toBe('Rohvideos zur Anonymisierung')
    expect(rawUpload.find('#upload-files-drop').exists()).toBe(true)
    const exports = wrapper.get('section[aria-labelledby="lx-export-import"]')
    expect(exports.text()).toContain('Export → Studienledger (.xlsx)')
    expect(exports.find('#study-ledger-workbook-drop').exists()).toBe(true)
    expect(exports.get('#full-export-import').text()).toBe('Vollexport mit Videos und Annotationen')
    expect(exports.find('#full-export-archive-drop').exists()).toBe(true)
    expect(exports.text()).not.toContain('lx-annotate-manage')
  })

  it('directs Full Export folders to the Full Export drop zone without submitting their videos', async () => {
    const wrapper = await renderPage()
    const files = [new File(['video'], 'processed.mp4'), new File(['{}'], 'export_manifest.json')]
    await wrapper.get('#upload-files-drop').trigger('drop', { dataTransfer: folderDrop(files) })
    await flushPromises()
    expect(wrapper.get('form [role="alert"]').text()).toContain(
      'Vollexport mit Videos und Annotationen'
    )
    expect(api.upload).not.toHaveBeenCalled()
  })

  it('imports a dropped LX workbook and refreshes the cohorts', async () => {
    const wrapper = await renderPage()
    const file = new File(['workbook'], 'study-ledger.xlsx')
    await wrapper
      .get('#study-ledger-workbook-drop')
      .trigger('drop', { dataTransfer: { files: [file], items: [] } })
    await wrapper.get('section[aria-label="Studienexport"] button').trigger('click')
    await flushPromises()
    expect(api.ledger).toHaveBeenCalledWith(file)
    expect(api.cohorts).toHaveBeenCalledTimes(2)
  })

  it('requires a cohort and validates the dropped table before import', async () => {
    const wrapper = await renderPage()
    expect(wrapper.find('#table-upload-drop').exists()).toBe(false)
    await wrapper.get('#import-cohort').setValue('17')
    await flushPromises()
    await wrapper.get('#table-mapping').setValue('mapping')
    await wrapper.get('#table-center').setValue('2')
    const file = new File(['table'], 'observations.xlsx')
    await wrapper
      .get('#table-upload-drop')
      .trigger('drop', { dataTransfer: { files: [file], items: [] } })
    expect(wrapper.get('[data-test="import-table"]').attributes('disabled')).toBeDefined()
    await wrapper.get('[data-test="validate-table"]').trigger('click')
    await flushPromises()
    expect(api.table).toHaveBeenLastCalledWith(17, 'mapping', 2, file, 'validate', knowledgeBase)
    let finish!: () => void
    api.table.mockReturnValueOnce(
      new Promise<typeof tableResult>((resolve) => {
        finish = () => { resolve(tableResult); }
      })
    )
    await wrapper.get('[data-test="import-table"]').trigger('click')
    const cohort = wrapper.get<HTMLSelectElement>('#import-cohort')
    expect(cohort.element.disabled).toBe(true)
    finish()
    await flushPromises()
    expect(cohort.element.disabled).toBe(false)
    expect(wrapper.text()).toContain('Import abgeschlossen.')
    expect(api.table).toHaveBeenLastCalledWith(17, 'mapping', 2, file, 'import', knowledgeBase)
  })
})
