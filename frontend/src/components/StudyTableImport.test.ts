import axiosInstance from '@/api/axiosInstance'
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import StudyTableImport from './StudyTableImport.vue'
import StudyTableMappingAssistant from './StudyTableMappingAssistant.vue'

const knowledgeBase = { knowledgeBaseModule: 'dgvs_reporting', knowledgeBaseVersion: '0.1.0' }

const api = vi.hoisted(() => ({
  list_table_mappings: vi.fn(),
  save_table_mapping: vi.fn(),
  read_table_mapping: vi.fn(),
  import_study_table: vi.fn(),
  inspect_table: vi.fn()
}))
vi.mock('@/api/tableImportApi', () => api)

describe('study table import', () => {
  const fetchVocabulary = vi.fn()
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(axiosInstance, 'get').mockImplementation(fetchVocabulary)
    fetchVocabulary.mockResolvedValue({
      data: [{
        group: 'encoding',
        options: [{ value: 'utf-8-sig', de: 'UTF-8', en: 'UTF-8', selectable: true, aliases: [] }]
      }]
    })
    api.list_table_mappings.mockResolvedValue({
      packages: [knowledgeBase],
      template: 'name: Neue Zuordnung',
      mappings: [{ id: 'mapping-id', name: 'My mapping' }],
      centers: [{ id: 3, name: 'Center' }]
    })
    api.read_table_mapping.mockResolvedValue('name: My mapping')
    api.import_study_table.mockResolvedValue({
      rows: 1,
      created: 1,
      replayed: 0,
      videos: 0,
      reports: 0,
      warnings: [],
      eligibleExaminations: 1
    })
  })

  it('requires a saved cohort', async () => {
    const wrapper = mount(StudyTableImport, { props: { cohort: null } })
    await flushPromises()
    expect(wrapper.text()).toContain('gespeicherte Kohorte')
    expect(wrapper.find('#table-upload').exists()).toBe(false)
  })

  it.each(['csv', 'xlsx', 'xls'])(
    'validates %s before import and invalidates validation after a selection change',
    async (extension) => {
      const wrapper = mount(StudyTableImport, { props: { cohort: 9 } })
      await flushPromises()
      expect(fetchVocabulary).toHaveBeenCalledWith(
        expect.stringContaining('vocabulary'), { params: { cohort_id: 9 } }
      )
      await wrapper.get('#table-mapping').setValue('mapping-id')
      await wrapper.get('#table-center').setValue('3')
      const file = new File(['id,first\n1,Erika'], `table.${extension}`)
      const upload = wrapper.get('#table-upload')
      Object.defineProperty(upload.element, 'files', { value: [file] })
      await upload.trigger('change')
      const buttons = wrapper.findAll('button')
      const validate = buttons.find((button) => button.text() === 'Tabelle prüfen')
      const commit = buttons.find((button) => button.text() === 'In Kohorte importieren')
      if (!validate || !commit) throw new Error('Import actions missing')
      expect(commit.attributes('disabled')).toBeDefined()
      await validate.trigger('click')
      await flushPromises()
      expect(api.import_study_table).toHaveBeenLastCalledWith(
        9,
        'mapping-id',
        3,
        file,
        'validate',
        knowledgeBase
      )
      expect(commit.attributes('disabled')).toBeUndefined()
      await commit.trigger('click')
      await flushPromises()
      expect(api.import_study_table).toHaveBeenLastCalledWith(
        9,
        'mapping-id',
        3,
        file,
        'import',
        knowledgeBase
      )
      expect(wrapper.emitted('imported')).toHaveLength(1)
      await validate.trigger('click')
      await flushPromises()
      expect(wrapper.text()).toContain('1 Untersuchung erfüllt')
      await wrapper.setProps({ cohort: 10 })
      expect(commit.attributes('disabled')).toBeDefined()
    }
  )

  it.each(['header', 'yaml', 'upload'])('invalidates a checked mapping on %s edits', async (edit) => {
    const wrapper = mount(StudyTableImport, { props: { cohort: 9 } })
    await flushPromises()
    await wrapper.get('#table-mapping').setValue('mapping-id')
    await wrapper.get('#table-center').setValue('3')
    const upload = wrapper.get('#table-upload')
    Object.defineProperty(upload.element, 'files', { value: [new File(['test'], 'study.xlsx')] })
    await upload.trigger('change')
    const validate = wrapper.get('[data-test="validate-table"]')
    const commit = wrapper.get('[data-test="import-table"]')
    await validate.trigger('click')
    await flushPromises()
    expect(commit.attributes('disabled')).toBeUndefined()
    if (edit === 'header') await wrapper.get('#mapping-header-row').setValue(2)
    if (edit === 'yaml') await wrapper.get('#mapping-yaml').setValue('name: Edited mapping')
    if (edit === 'upload') {
      const input = wrapper.get('#mapping-upload')
      Object.defineProperty(input.element, 'files', {
        value: [{ size: 20, text: () => Promise.resolve('name: Edited mapping') }]
      })
      await input.trigger('change')
      await flushPromises()
      expect((wrapper.get('#mapping-yaml').element as HTMLTextAreaElement).value).toBe('name: Edited mapping')
    }
    expect(commit.attributes('disabled')).toBeDefined()
    expect(validate.attributes('disabled')).toBeDefined()
  })

  it('clears the selected mapping when changing package versions', async () => {
    const next = { ...knowledgeBase, knowledgeBaseVersion: '0.2.0' }
    api.list_table_mappings.mockImplementation((_cohort, selected?: typeof knowledgeBase) => ({
      packages: [knowledgeBase, next],
      template: '',
      mappings: selected ? [{ id: selected.knowledgeBaseVersion, name: 'Mapping' }] : [],
      centers: [{ id: 3, name: 'Center' }]
    }))
    const wrapper = mount(StudyTableImport, { props: { cohort: 9 } })
    await flushPromises()
    await wrapper.get('#table-package').setValue('dgvs_reporting@0.1.0')
    await flushPromises()
    await wrapper.get('#table-mapping').setValue('0.1.0')
    await wrapper.get('#table-package').setValue('dgvs_reporting@0.2.0')
    await flushPromises()
    expect(api.list_table_mappings).toHaveBeenLastCalledWith(9, next)
    expect((wrapper.get('#table-mapping').element as HTMLSelectElement).value).toBe('')
    expect(wrapper.find('#table-mapping option[value="0.1.0"]').exists()).toBe(false)
    expect(wrapper.find('#table-mapping option[value="0.2.0"]').exists()).toBe(true)
    expect(wrapper.get('[data-test="validate-table"]').attributes('disabled')).toBeDefined()
  })

  it('creates a reusable YAML mapping through the API', async () => {
    api.save_table_mapping.mockResolvedValue({ id: 'mapping-id', name: 'My mapping' })
    const wrapper = mount(StudyTableImport, { props: { cohort: 9 } })
    await flushPromises()
    await wrapper.get('#mapping-yaml').setValue('name: My mapping')
    const save = wrapper.findAll('button').find((button) => button.text() === 'Zuordnung speichern')
    if (!save) throw new Error('Save action missing')
    await save.trigger('click')
    await flushPromises()
    expect(api.save_table_mapping).toHaveBeenCalledWith('name: My mapping')
    expect((wrapper.get('#table-mapping').element as HTMLSelectElement).value).toBe('mapping-id')
  })

  it('starts a new mapping from the server template', async () => {
    const wrapper = mount(StudyTableImport, { props: { cohort: 9 } })
    await flushPromises()
    const button = wrapper
      .findAll('button')
      .find((item) => item.text() === 'Neue Zuordnung aus Vorlage')
    if (!button) throw new Error('Template action missing')
    await button.trigger('click')
    await flushPromises()
    expect((wrapper.get('#mapping-yaml').element as HTMLTextAreaElement).value).toBe(
      'name: Neue Zuordnung'
    )
    expect((wrapper.get('#table-mapping').element as HTMLSelectElement).value).toBe('')
  })

  it('imports patient rows with a mapping saved by the assistant', async () => {
    const wrapper = mount(StudyTableImport, { props: { cohort: 9 } })
    await flushPromises()
    await wrapper.get('#table-center').setValue('3')
    const file = new File(['id;first\n1;Erika'], 'export.csv', { type: 'text/csv' })
    const upload = wrapper.get('#table-upload')
    Object.defineProperty(upload.element, 'files', { value: [file] })
    await upload.trigger('change')
    expect(wrapper.getComponent(StudyTableMappingAssistant).props('file')).toBe(file)

    api.list_table_mappings.mockResolvedValue({
      packages: [knowledgeBase],
      template: 'name: Neue Zuordnung',
      mappings: [{ id: 'assisted-id', name: 'Assistant export' }],
      centers: [{ id: 3, name: 'Center' }]
    })
    wrapper.getComponent(StudyTableMappingAssistant).vm.$emit('saved', 'assisted-id')
    await flushPromises()
    expect((wrapper.get('#table-mapping').element as HTMLSelectElement).value).toBe('assisted-id')
    expect(api.read_table_mapping).toHaveBeenLastCalledWith('assisted-id')

    const buttons = wrapper.findAll('button')
    const validate = buttons.find((button) => button.text() === 'Tabelle prüfen')
    const commit = buttons.find((button) => button.text() === 'In Kohorte importieren')
    if (!validate || !commit) throw new Error('Import actions missing')
    await validate.trigger('click')
    await flushPromises()
    await commit.trigger('click')
    await flushPromises()
    expect(api.import_study_table).toHaveBeenLastCalledWith(
      9,
      'assisted-id',
      3,
      file,
      'import',
      knowledgeBase
    )
    expect(wrapper.emitted('imported')).toHaveLength(1)
  })
})
