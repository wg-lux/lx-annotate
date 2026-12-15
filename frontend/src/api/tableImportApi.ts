import axios, { r } from '@/api/axiosInstance'

export interface TableMappingOption {
  id: string
  name: string
}

export interface TableImportOptions {
  template: string
  packages: TableMappingVocabulary['knowledgeBase'][]
  mappings: TableMappingOption[]
  centers: { id: number; name: string }[]
}

export interface TableImportResult {
  warnings: string[]
  eligibleExaminations: number
  rows: number
  created: number
  replayed: number
  videos: number
  reports: number
}

const mapping_path = 'media/studies/table-mappings/'

export async function list_table_mappings(
  cohortId?: number | null,
  knowledgeBase?: TableMappingVocabulary['knowledgeBase']
): Promise<TableImportOptions> {
  return (
    await axios.get<TableImportOptions>(r(mapping_path), {
      params: {
        cohort_id: cohortId ?? undefined,
        module: knowledgeBase?.knowledgeBaseModule,
        version: knowledgeBase?.knowledgeBaseVersion
      }
    })
  ).data
}

export async function save_table_mapping(yaml: string): Promise<TableMappingOption> {
  return (await axios.post<TableMappingOption>(r(mapping_path), { yaml })).data
}

export async function read_table_mapping(id: string): Promise<string> {
  return (await axios.get<{ yaml: string }>(r(`${mapping_path}${id}/`))).data.yaml
}

export type TableEncoding = 'utf-8-sig' | 'utf-8' | 'cp1252'

export interface TableSourceSettings {
  delimiter: string
  encoding: TableEncoding
  sheet: string | null
  headerRow: number
}

export interface TableColumnValues {
  column: string
  values: string[]
  truncated: boolean
}

export interface TableVocabularyTerm {
  kind: 'Examination' | 'Finding' | 'Classification' | 'ClassificationChoice'
  name: string
  label: string
  aliases: string[]
}

export interface TableMappingVocabulary {
  knowledgeBase: { knowledgeBaseModule: string; knowledgeBaseVersion: string }
  examinations: { name: string; findings: string[] }[]
  findings: { name: string; classifications: string[] }[]
  classifications: { name: string; choices: string[] }[]
  genders: string[]
  terms?: TableVocabularyTerm[]
}

export type PrefillField =
  | 'row_id'
  | 'first_name'
  | 'last_name'
  | 'dob'
  | 'gender'
  | 'examination_date'
  | 'examination'
  | 'finding'

export interface FieldSuggestion {
  field: PrefillField
  column: string
  extractor: 'spacy_patient' | null
  output: 'first_name' | 'last_name' | 'dob' | null
  dateFormat: string | null
}

/** Column suggestions only; the backend never returns sampled cells. */
export interface TablePrefill {
  fields: FieldSuggestion[]
  genderSpellings: { spelling: string; identifier: string }[]
  patientLineColumn: string | null
  patientLineDetection: 'found' | 'not_found' | 'not_needed' | 'unavailable'
}

export interface TableInspection {
  sheets: string[]
  sheetRequired: boolean
  columns: string[]
  rowCount: number
  values: TableColumnValues[]
  vocabulary: TableMappingVocabulary
  prefill: TablePrefill | null
}

/**
 * Reads headers and, for the named columns only, distinct cell values. The
 * backend keeps nothing; values are needed to map them to KB identifiers.
 */
export async function inspect_table(
  file: File,
  source: TableSourceSettings,
  valueColumns: string[] = [],
  prefill = false,
  context?: { cohortId?: number | null; knowledgeBase?: TableMappingVocabulary['knowledgeBase'] }
): Promise<TableInspection> {
  const form = new FormData()
  form.append('file', file)
  // FormData skips case conversion, so the options use the backend's names.
  form.append(
    'options',
    JSON.stringify({
      source: {
        delimiter: source.delimiter,
        encoding: source.encoding,
        sheet: source.sheet,
        header_row: source.headerRow
      },
      value_columns: valueColumns,
      cohort_id: context?.cohortId ?? undefined,
      knowledge_base: context?.knowledgeBase
        ? {
            knowledge_base_module: context.knowledgeBase.knowledgeBaseModule,
            knowledge_base_version: context.knowledgeBase.knowledgeBaseVersion
          }
        : undefined,
      prefill
    })
  )
  return (await axios.post<TableInspection>(r(`${mapping_path}inspect/`), form)).data
}

export async function import_study_table(
  cohort_id: number,
  mapping_id: string,
  center_id: number,
  file: File,
  mode: 'validate' | 'import',
  knowledgeBase: TableMappingVocabulary['knowledgeBase']
): Promise<TableImportResult> {
  const form = new FormData()
  form.append('mapping_id', mapping_id)
  form.append('module', knowledgeBase.knowledgeBaseModule)
  form.append('version', knowledgeBase.knowledgeBaseVersion)
  form.append('center_id', String(center_id))
  form.append('mode', mode)
  form.append('file', file)
  return (
    await axios.post<TableImportResult>(
      r(`media/studies/cohorts/${String(cohort_id)}/table-import/`),
      form
    )
  ).data
}
