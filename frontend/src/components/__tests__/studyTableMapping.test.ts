import { describe, expect, it } from 'vitest'
import type { TableInspection, TableMappingVocabulary, TablePrefill } from '@/api/tableImportApi'
import {
  applyPrefill,
  classificationChoices,
  draftProblems,
  emptyDraft,
  findingChoices,
  genderSpellings,
  mappingDocument,
  matchValues,
  newFinding,
  terminologyOptions,
  terminologySpellings,
  valueColumns,
  type MappingDraft
} from '@/components/studyTableMapping'

const vocabulary: TableMappingVocabulary = {
  knowledgeBase: { knowledgeBaseModule: 'dgvs_reporting', knowledgeBaseVersion: '0.1.0' },
  examinations: [
    { name: 'colonoscopy', findings: ['colon_polyp'] },
    { name: 'gastroscopy', findings: ['barrett'] }
  ],
  findings: [
    { name: 'barrett', classifications: [] },
    { name: 'colon_polyp', classifications: ['polyp_paris'] }
  ],
  classifications: [{ name: 'polyp_paris', choices: ['paris_0_ip', 'paris_0_is'] }],
  genders: ['female', 'male']
}

function inspection(values: TableInspection['values']): TableInspection {
  return {
    sheets: [],
    sheetRequired: false,
    columns: ['id', 'first', 'last', 'dob', 'sex', 'date', 'finding', 'paris'],
    rowCount: 3,
    values,
    vocabulary,
    prefill: null
  }
}

function completeDraft(): MappingDraft {
  const draft = emptyDraft()
  draft.name = 'Koloskopie-Export'
  draft.identity.row_id.column = 'id'
  draft.identity.first_name.column = 'first'
  draft.identity.last_name.column = 'last'
  draft.identity.dob = { column: 'dob', dateFormat: '%d.%m.%Y', extractor: false }
  draft.identity.examination_date.column = 'date'
  draft.gender = { column: 'sex', values: { w: 'female', m: 'male' }, extractor: false }
  draft.examination.value = 'colonoscopy'
  const finding = newFinding([])
  finding.column = 'finding'
  finding.values = { Polyp: 'colon_polyp' }
  finding.classifications = [
    { classification: 'polyp_paris', column: 'paris', values: { '0-Is': 'paris_0_is' } }
  ]
  draft.findings = [finding]
  return draft
}

const READ = inspection([
  { column: 'sex', values: ['m', 'w'], truncated: false },
  { column: 'finding', values: ['Polyp'], truncated: false },
  { column: 'paris', values: ['0-Is'], truncated: false }
])

describe('study table mapping draft', () => {
  it('matches identical spellings, keeps valid choices and leaves the rest unmapped', () => {
    expect(matchValues(['Female', 'm', 'x'], ['female', 'male'], { m: 'male', x: 'gone' })).toEqual(
      {
        Female: 'female',
        m: 'male',
        x: ''
      }
    )
  })

  it('uses eligible exact aliases and leaves ambiguous aliases for review', () => {
    const terms = terminologyOptions(
      {
        ...vocabulary,
        terms: [
          { kind: 'Finding', name: 'colon_polyp', label: 'Darmpolyp', aliases: ['Polyp'] },
          { kind: 'Finding', name: 'other_polyp', label: 'Polyp', aliases: [] },
          { kind: 'ClassificationChoice', name: 'unrelated', label: 'Darmpolyp', aliases: [] }
        ]
      },
      'Finding',
      ['colon_polyp', 'other_polyp']
    )
    const spellings = terminologySpellings(terms)
    expect(
      matchValues(
        [' Darmpolyp ', 'Polyp', 'colon_polyp'],
        ['colon_polyp', 'other_polyp'],
        {},
        spellings
      )
    ).toEqual({
      ' Darmpolyp ': 'colon_polyp',
      Polyp: '',
      colon_polyp: 'colon_polyp'
    })
    expect(matchValues(['Darmpolyp'], ['colon_polyp'], { Darmpolyp: '' }, spellings)).toEqual({
      Darmpolyp: ''
    })
  })

  it('blocks terms left behind by a change of examination or classification', () => {
    const draft = completeDraft()
    draft.examination.value = 'gastroscopy'
    draft.findings[0].classifications[0].values = { '0-Is': 'unrelated_choice' }
    const { errors } = draftProblems(draft, READ)
    expect(errors).toContain('Befund finding_1: Zuordnung enthält einen nicht zulässigen Begriff.')
    expect(errors).toContain(
      'Befund finding_1, Klassifikation polyp_paris: Zuordnung enthält einen nicht zulässigen Begriff.'
    )
  })

  it('narrows findings to the examination and classifications to the mapped findings', () => {
    const draft = completeDraft()
    expect(findingChoices(draft, vocabulary)).toEqual(['colon_polyp'])
    draft.examination = { mode: 'column', column: 'exam', value: '', values: {} }
    expect(findingChoices(draft, vocabulary)).toEqual(['barrett', 'colon_polyp'])
    expect(classificationChoices(draft.findings[0], vocabulary)).toEqual(['polyp_paris'])
  })

  it('requests distinct values only for terminology columns', () => {
    expect(valueColumns(completeDraft())).toEqual(['sex', 'finding', 'paris'])
  })

  it('reports missing columns, unread values and unmapped values', () => {
    const draft = completeDraft()
    expect(draftProblems(draft, READ)).toEqual({ errors: [], warnings: [] })

    draft.identity.row_id.column = ''
    draft.gender.values = { w: 'female', m: '' }
    const problems = draftProblems(
      draft,
      inspection([
        { column: 'sex', values: ['m', 'w'], truncated: true },
        { column: 'finding', values: ['Polyp'], truncated: false }
      ])
    )
    expect(problems.errors).toEqual([
      'Zeilen-ID (eindeutig je Untersuchung): Spalte wählen.',
      'Geschlecht: 1 Wert(e) noch keinem Begriff zugeordnet.',
      'Befund finding_1, Klassifikation polyp_paris: Werte der Spalte „paris“ einlesen.'
    ])
    expect(problems.warnings).toHaveLength(1)
  })

  it('builds a TableMapping document in the backend schema', () => {
    const draft = completeDraft()
    draft.findings[0].classifications[0].values = { paris_0_is: 'paris_0_is' }
    const document = mappingDocument(
      draft,
      { delimiter: ';', encoding: 'utf-8-sig', sheet: null, headerRow: 1 },
      vocabulary,
      '0b4f6f0e-5b8c-4c5e-8f3d-2d8d4a6f9a11'
    )
    expect(document).toEqual({
      schema_version: '1.0',
      mapping_id: '0b4f6f0e-5b8c-4c5e-8f3d-2d8d4a6f9a11',
      name: 'Koloskopie-Export',
      knowledge_base: { knowledge_base_module: 'dgvs_reporting', knowledge_base_version: '0.1.0' },
      source: { delimiter: ';', encoding: 'utf-8-sig', header_row: 1 },
      row_id: { columns: ['id'] },
      first_name: { columns: ['first'] },
      last_name: { columns: ['last'] },
      dob: { columns: ['dob'], date_format: '%d.%m.%Y' },
      examination_date: { columns: ['date'] },
      gender: { columns: ['sex'], values: { w: 'female', m: 'male' } },
      examination: { value: 'colonoscopy' },
      findings: {
        finding_1: {
          finding: { columns: ['finding'], values: { Polyp: 'colon_polyp' }, required: false },
          // Cells already spelled as identifiers need no value map.
          classifications: { polyp_paris: { choice: { columns: ['paris'], required: false } } }
        }
      }
    })
  })

  it('uses default spellings after existing choices and identical identifiers', () => {
    const prefill: TablePrefill = {
      fields: [],
      genderSpellings: [
        { spelling: 'W', identifier: 'female' },
        { spelling: 'm', identifier: 'male' },
        { spelling: 'd', identifier: 'diverse' }
      ],
      patientLineColumn: null,
      patientLineDetection: 'not_needed'
    }
    const spellings = genderSpellings(prefill)
    expect(matchValues(['w', 'M', 'd', 'Female'], ['female', 'male'], {}, spellings)).toEqual({
      w: 'female',
      // Spellings match case-insensitively.
      M: 'male',
      // "diverse" is not a gender of this host, so it stays unmapped.
      d: '',
      Female: 'female'
    })
    expect(matchValues(['m'], ['female', 'male'], {}, spellings)).toEqual({ m: 'male' })
  })

  it('prefills only fields the user left empty', () => {
    const draft = emptyDraft()
    draft.identity.row_id.column = 'own id'
    const applied = applyPrefill(draft, {
      fields: [
        { field: 'row_id', column: 'Fall', extractor: null, output: null, dateFormat: null },
        {
          field: 'first_name',
          column: 'Patientenzeile',
          extractor: 'spacy_patient',
          output: 'first_name',
          dateFormat: null
        },
        {
          field: 'examination_date',
          column: 'Datum',
          extractor: null,
          output: null,
          dateFormat: '%d.%m.%Y'
        },
        { field: 'gender', column: 'Geschlecht', extractor: null, output: null, dateFormat: null },
        { field: 'finding', column: 'Befund', extractor: null, output: null, dateFormat: null }
      ],
      genderSpellings: [],
      patientLineColumn: 'Patientenzeile',
      patientLineDetection: 'found'
    })
    expect(applied).toEqual(['Vorname', 'Untersuchungsdatum', 'Geschlecht', 'Befund'])
    expect(draft.identity.row_id.column).toBe('own id')
    expect(draft.identity.first_name).toEqual({
      column: 'Patientenzeile',
      dateFormat: '',
      extractor: true
    })
    expect(draft.identity.examination_date.dateFormat).toBe('%d.%m.%Y')
    expect(draft.findings.map((item) => item.column)).toEqual(['Befund'])
  })

  it('writes spacy_patient extraction without date formats or value maps', () => {
    const draft = completeDraft()
    for (const field of ['first_name', 'last_name', 'dob'] as const) {
      draft.identity[field] = { column: 'line', dateFormat: '%d.%m.%Y', extractor: true }
    }
    draft.gender = { column: 'line', values: { w: 'female' }, extractor: true }
    const document = mappingDocument(
      draft,
      { delimiter: ';', encoding: 'utf-8-sig', sheet: null, headerRow: 1 },
      vocabulary,
      '0b4f6f0e-5b8c-4c5e-8f3d-2d8d4a6f9a11'
    )
    expect(document).toMatchObject({
      first_name: { columns: ['line'], extractor: 'spacy_patient', output: 'first_name' },
      last_name: { columns: ['line'], extractor: 'spacy_patient', output: 'last_name' },
      dob: { columns: ['line'], extractor: 'spacy_patient', output: 'dob' },
      gender: { columns: ['line'], extractor: 'spacy_patient', output: 'gender' }
    })
    expect(document.dob).not.toHaveProperty('date_format')
    expect(valueColumns(draft)).toEqual(['finding', 'paris'])
    expect(draftProblems(draft, READ).warnings).toEqual([
      'Geschlecht: wird aus dem Vornamen geschätzt, nicht aus der Tabelle gelesen; bitte prüfen.'
    ])
  })
})
