import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import StudyTableImport from '../StudyTableImport.vue'

const api = vi.hoisted(() => ({ list: vi.fn(), read: vi.fn(), run: vi.fn() }))
vi.mock('@/api/tableImportApi', () => ({
  list_table_mappings: api.list,
  read_table_mapping: api.read,
  import_study_table: api.run,
  save_table_mapping: vi.fn()
}))

async function form() {
  const wrapper = mount(StudyTableImport, {
    props: { cohort: 7 },
    global: { stubs: { StudyTableMappingAssistant: true } }
  })
  await flushPromises()
  await wrapper.get('#table-mapping').setValue('mapping')
  await wrapper.get('#table-center').setValue('1')
  const input = wrapper.get('#table-upload')
  Object.defineProperty(input.element, 'files', { value: [new File(['id'], 'study.csv')] })
  await input.trigger('change')
  await flushPromises()
  return wrapper
}

describe('study table import prerequisites and cohort warnings', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    api.list.mockResolvedValue({
      template: '',
      packages: [{ knowledgeBaseModule: 'dgvs_reporting', knowledgeBaseVersion: '0.1.0' }],
      mappings: [{ id: 'mapping', name: 'Mapping' }],
      centers: [{ id: 1, name: 'Center' }]
    })
    api.read.mockResolvedValue('mapping yaml')
  })

  it('shows the actionable backend prerequisite and keeps import disabled', async () => {
    api.run.mockRejectedValue({
      isAxiosError: true,
      response: {
        data: {
          detail: 'Install coloreg@0.3.0 with import_clinical_reference_data.',
          code: 'clinical_reference_package_required'
        }
      }
    })
    const wrapper = await form()
    await wrapper.get('[data-test="validate-table"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Install coloreg@0.3.0 with import_clinical_reference_data.')
    expect(wrapper.get('[data-test="import-table"]').attributes('disabled')).toBeDefined()
  })

  it('shows cohort mismatch warnings on validation and clears them for another cohort', async () => {
    api.run.mockResolvedValue({
      rows: 1,
      created: 1,
      replayed: 0,
      videos: 0,
      reports: 0,
      eligibleExaminations: 0,
      warnings: ['No examinations match coloreg@0.3.0.']
    })
    const wrapper = await form()
    await wrapper.get('[data-test="validate-table"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('.alert-warning').text()).toContain('No examinations match coloreg@0.3.0.')
    expect(wrapper.get('[data-test="import-table"]').attributes('disabled')).toBeUndefined()
    await wrapper.setProps({ cohort: 8 })
    expect(wrapper.find('.alert-warning').exists()).toBe(false)
  })
})
