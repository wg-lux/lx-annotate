import { useStudyVocabularyStore } from '@/stores/studyVocabularyStore'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import StudyTableMappingAssistant from '@/components/StudyTableMappingAssistant.vue'
import type { TableInspection } from '@/api/tableImportApi'

const api = vi.hoisted(() => ({
  inspect_table: vi.fn(),
  save_table_mapping: vi.fn()
}))
vi.mock('@/api/tableImportApi', () => api)

const columns: TableInspection = {
  sheets: [],
  sheetRequired: false,
  columns: ['id', 'first', 'last', 'dob', 'sex', 'date', 'finding'],
  rowCount: 2,
  values: [],
  prefill: null,
  vocabulary: {
    knowledgeBase: { knowledgeBaseModule: 'dgvs_reporting', knowledgeBaseVersion: '0.1.0' },
    examinations: [{ name: 'colonoscopy', findings: ['colon_polyp'] }],
    findings: [{ name: 'colon_polyp', classifications: [] }],
    classifications: [],
    genders: ['female', 'male'],
    terms: [
      { kind: 'Examination', name: 'colonoscopy', label: 'Koloskopie', aliases: ['Kolo'] },
      { kind: 'Finding', name: 'colon_polyp', label: 'Darmpolyp', aliases: ['Polyp'] }
    ]
  }
}

const file = new File(['id;first\n1;Erika'], 'export.csv', { type: 'text/csv' })

async function select(wrapper: VueWrapper, selector: string, value: string): Promise<void> {
  await wrapper.get(selector).setValue(value)
}

describe('study table mapping assistant', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    const groups = {
      delimiter: [';', '|'],
      encoding: ['utf-8-sig'],
      mapping_source: ['constant', 'column'],
      date_format: ['%d.%m.%Y'],
      gender: ['female', 'male', 'unavailable']
    }
    useStudyVocabularyStore().groups = Object.entries(groups).map(([group, values]) => ({
      group,
      options: values.map(value => ({
        value, de: value === 'male' ? 'Männlich' : value, en: value, selectable: true, aliases: []
      }))
    }))
    api.save_table_mapping.mockResolvedValue({ id: 'new-mapping', name: 'Export' })
  })

  it('requires reselection after a CSV setting becomes unavailable', async () => {
    const vocabulary = useStudyVocabularyStore()
    const wrapper = mount(StudyTableMappingAssistant, { props: { file } })
    await select(wrapper, '#mapping-delimiter', '|')
    const delimiter = vocabulary.groups.find(row => row.group === 'delimiter')
    if (!delimiter) throw new Error('Missing delimiter vocabulary')
    delimiter.options = delimiter.options.filter(option => option.value !== '|')
    await flushPromises()
    expect(wrapper.get('[data-test="read-columns"]').attributes('disabled')).toBeDefined()
    await select(wrapper, '#mapping-delimiter', ';')
    expect(wrapper.get('[data-test="read-columns"]').attributes('disabled')).toBeUndefined()
  })

  it('asks for a table before reading columns', () => {
    const wrapper = mount(StudyTableMappingAssistant, { props: { file: null } })
    expect(wrapper.find('[data-test="read-columns"]').exists()).toBe(false)
  })

  it('maps columns and table values to identifiers and saves the mapping', async () => {
    api.inspect_table.mockResolvedValueOnce(columns).mockResolvedValueOnce({
      ...columns,
      values: [
        { column: 'sex', values: ['m', 'w'], truncated: false },
        { column: 'finding', values: ['Polyp'], truncated: false }
      ]
    })
    const wrapper = mount(StudyTableMappingAssistant, { props: { file } })
    await wrapper.get('[data-test="read-columns"]').trigger('click')
    await flushPromises()
    expect(api.inspect_table).toHaveBeenLastCalledWith(
      file,
      { delimiter: ';', encoding: 'utf-8-sig', sheet: null, headerRow: 1 },
      [],
      true,
      { cohortId: undefined, knowledgeBase: undefined }
    )

    await wrapper.get('#mapping-name').setValue('Export')
    for (const [field, column] of [
      ['row_id', 'id'],
      ['first_name', 'first'],
      ['last_name', 'last'],
      ['dob', 'dob'],
      ['examination_date', 'date'],
      ['gender', 'sex']
    ]) {
      await select(wrapper, `#mapping-${field}`, column)
    }
    await select(wrapper, '#mapping-dob-format', '%d.%m.%Y')
    await select(wrapper, '#mapping-examination', 'colonoscopy')
    expect(wrapper.get('#mapping-examination').text()).toContain('Koloskopie (colonoscopy)')
    await wrapper.get('[data-test="add-finding"]').trigger('click')
    await select(wrapper, '[data-test="mapping-finding-column-0"]', 'finding')
    const save = wrapper.get('[data-test="save-assisted-mapping"]')
    expect(save.attributes('disabled')).toBeDefined()

    await wrapper.get('[data-test="read-values"]').trigger('click')
    await flushPromises()
    expect(api.inspect_table).toHaveBeenLastCalledWith(
      file,
      expect.anything(),
      ['sex', 'finding'],
      false,
      { cohortId: undefined, knowledgeBase: undefined }
    )
    const genderMap = wrapper.get('[data-test="value-map-gender"]').findAll('select')
    expect(genderMap[0].get('option[value="male"]').text()).toBe('Männlich')
    expect(genderMap[0].find('option[value="unavailable"]').exists()).toBe(false)
    // Neither "m" nor "w" is spelled like an identifier, so both start unmapped.
    expect(genderMap.map((item) => (item.element as HTMLSelectElement).value)).toEqual(['', ''])
    await genderMap[0].setValue('male')
    await genderMap[1].setValue('female')
    const finding = wrapper
      .get('[data-test="value-map-finding-0"]')
      .get<HTMLSelectElement>('select')
    expect(finding.text()).toContain('Darmpolyp (colon_polyp)')
    expect(finding.element.value).toBe('colon_polyp')
    expect(wrapper.find('[data-test="mapping-problems"]').exists()).toBe(false)

    await save.trigger('click')
    await flushPromises()
    const document = JSON.parse(api.save_table_mapping.mock.calls[0][0] as string) as Record<
      string,
      unknown
    >
    expect(document).toMatchObject({
      name: 'Export',
      dob: { columns: ['dob'], date_format: '%d.%m.%Y' },
      gender: { columns: ['sex'], values: { m: 'male', w: 'female' } },
      examination: { value: 'colonoscopy' },
      findings: {
        finding_1: {
          finding: { columns: ['finding'], values: { Polyp: 'colon_polyp' }, required: false }
        }
      }
    })
    expect(wrapper.emitted('saved')).toEqual([['new-mapping']])
    const edits = wrapper.emitted('edited')?.length ?? 0
    await select(wrapper, '#mapping-first_name', 'last')
    expect(wrapper.emitted('edited')).toHaveLength(edits + 1)
    await wrapper.setProps({ file: new File(['other'], 'other.csv') })
    expect(wrapper.emitted('edited')).toHaveLength(edits + 1)
  })

  it('discards an inspection from a previously selected file or package', async () => {
    let finish: ((result: TableInspection) => void) | undefined
    api.inspect_table
      .mockImplementationOnce(
        () =>
          new Promise<TableInspection>((resolve) => {
            finish = resolve
          })
      )
      .mockResolvedValueOnce(columns)
    const wrapper = mount(StudyTableMappingAssistant, { props: { file } })
    await wrapper.get('[data-test="read-columns"]').trigger('click')
    await wrapper.setProps({ file: new File(['other'], 'other.csv') })
    finish?.(columns)
    await flushPromises()
    expect(wrapper.find('#mapping-name').exists()).toBe(false)
    await wrapper.get('[data-test="read-columns"]').trigger('click')
    await flushPromises()
    await wrapper.get('#mapping-name').setValue('Old mapping')
    await select(wrapper, '#mapping-row_id', 'id')
    await wrapper.setProps({
      knowledgeBase: { knowledgeBaseModule: 'other', knowledgeBaseVersion: '1.0' }
    })
    expect(wrapper.find('#mapping-name').exists()).toBe(false)
    api.inspect_table.mockResolvedValueOnce(columns)
    await wrapper.get('[data-test="read-columns"]').trigger('click')
    await flushPromises()
    expect(wrapper.get<HTMLInputElement>('#mapping-name').element.value).toBe('')
    expect(wrapper.get<HTMLSelectElement>('#mapping-row_id').element.value).toBe('')
  })

  it('offers sheets for workbooks and forgets columns when settings change', async () => {
    api.inspect_table
      .mockResolvedValueOnce({
        ...columns,
        sheets: ['Notes', 'Export'],
        sheetRequired: true,
        columns: []
      })
      .mockResolvedValueOnce({ ...columns, sheets: ['Notes', 'Export'] })
    const workbook = new File(['x'], 'export.xlsx')
    const wrapper = mount(StudyTableMappingAssistant, { props: { file: workbook } })
    await wrapper.get('[data-test="read-columns"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('mehrere Arbeitsblätter')
    expect(wrapper.find('#mapping-delimiter').exists()).toBe(false)

    await select(wrapper, '#mapping-sheet', 'Export')
    await wrapper.get('[data-test="read-columns"]').trigger('click')
    await flushPromises()
    expect(api.inspect_table).toHaveBeenLastCalledWith(
      workbook,
      expect.objectContaining({ sheet: 'Export' }),
      [],
      true,
      { cohortId: undefined, knowledgeBase: undefined }
    )
    expect(wrapper.find('#mapping-name').exists()).toBe(true)

    await wrapper.get('#mapping-header-row').setValue(2)
    expect(wrapper.find('#mapping-name').exists()).toBe(false)
  })

  it('shows backend diagnostics without table values', async () => {
    api.inspect_table.mockRejectedValueOnce(
      Object.assign(new Error('bad'), {
        isAxiosError: true,
        response: { data: { detail: 'Row 1, field header: empty_or_duplicate_header' } }
      })
    )
    const wrapper = mount(StudyTableMappingAssistant, { props: { file } })
    await wrapper.get('[data-test="read-columns"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toBe(
      'Row 1, field header: empty_or_duplicate_header'
    )
  })

  it('prefills columns, the spaCy patient line and default gender spellings', async () => {
    const prefilled: TableInspection = {
      ...columns,
      columns: ['Fall', 'Patientenzeile', 'Datum', 'Geschlecht'],
      prefill: {
        fields: [
          { field: 'row_id', column: 'Fall', extractor: null, output: null, dateFormat: null },
          ...(['first_name', 'last_name', 'dob'] as const).map((field) => ({
            field,
            column: 'Patientenzeile',
            extractor: 'spacy_patient' as const,
            output: field,
            dateFormat: null
          })),
          {
            field: 'examination_date',
            column: 'Datum',
            extractor: null,
            output: null,
            dateFormat: '%d.%m.%Y'
          },
          { field: 'gender', column: 'Geschlecht', extractor: null, output: null, dateFormat: null }
        ],
        genderSpellings: [
          { spelling: 'w', identifier: 'female' },
          { spelling: 'm', identifier: 'male' }
        ],
        patientLineColumn: 'Patientenzeile',
        patientLineDetection: 'found'
      }
    }
    api.inspect_table.mockResolvedValueOnce(prefilled).mockResolvedValueOnce({
      ...prefilled,
      prefill: null,
      values: [{ column: 'Geschlecht', values: ['m', 'w'], truncated: false }]
    })
    const wrapper = mount(StudyTableMappingAssistant, { props: { file } })
    await wrapper.get('[data-test="read-columns"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-test="mapping-prefill"]').text()).toContain(
      'Patientenzeile per spaCy erkannt („Patientenzeile“)'
    )
    expect((wrapper.get('#mapping-first_name').element as HTMLSelectElement).value).toBe(
      'Patientenzeile'
    )
    expect((wrapper.get('#mapping-dob-spacy').element as HTMLInputElement).checked).toBe(true)
    // Extracted birth dates are ISO, so no format selector is offered.
    expect(wrapper.find('#mapping-dob-format').exists()).toBe(false)
    expect(
      (wrapper.get('#mapping-examination_date-format').element as HTMLSelectElement).value
    ).toBe('%d.%m.%Y')
    expect((wrapper.get('#mapping-gender-spacy').element as HTMLInputElement).checked).toBe(false)

    await wrapper.get('#mapping-name').setValue('Patientenzeilen')
    await select(wrapper, '#mapping-examination', 'colonoscopy')
    await wrapper.get('[data-test="read-values"]').trigger('click')
    await flushPromises()
    expect(api.inspect_table).toHaveBeenLastCalledWith(
      file,
      expect.anything(),
      ['Geschlecht'],
      false,
      { cohortId: undefined, knowledgeBase: undefined }
    )
    const genderMap = wrapper.get('[data-test="value-map-gender"]').findAll('select')
    expect(genderMap.map((item) => (item.element as HTMLSelectElement).value)).toEqual([
      'male',
      'female'
    ])

    await wrapper.get('[data-test="save-assisted-mapping"]').trigger('click')
    await flushPromises()
    const document = JSON.parse(api.save_table_mapping.mock.calls[0][0] as string) as Record<
      string,
      unknown
    >
    expect(document).toMatchObject({
      row_id: { columns: ['Fall'] },
      first_name: { columns: ['Patientenzeile'], extractor: 'spacy_patient', output: 'first_name' },
      dob: { columns: ['Patientenzeile'], extractor: 'spacy_patient', output: 'dob' },
      examination_date: { columns: ['Datum'], date_format: '%d.%m.%Y' },
      gender: { columns: ['Geschlecht'], values: { m: 'male', w: 'female' } }
    })
  })
})
