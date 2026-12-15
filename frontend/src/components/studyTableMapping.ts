import type {
  TableColumnValues,
  TableInspection,
  TableMappingVocabulary,
  TableVocabularyTerm,
  TablePrefill,
  TableSourceSettings
} from '@/api/tableImportApi'

/**
 * Builds a TableMapping document from column assignments and value maps. The
 * backend validates and stores it; this module only keeps the draft complete
 * and maps table spellings ("w", "Polyp") to knowledge-base identifiers.
 */
export type IdentityField = 'row_id' | 'first_name' | 'last_name' | 'dob' | 'examination_date'

export const IDENTITY_FIELDS: readonly IdentityField[] = [
  'row_id',
  'first_name',
  'last_name',
  'dob',
  'examination_date'
]

export const FIELD_LABELS: Record<IdentityField | 'gender' | 'examination', string> = {
  row_id: 'Zeilen-ID (eindeutig je Untersuchung)',
  first_name: 'Vorname',
  last_name: 'Nachname',
  dob: 'Geburtsdatum',
  examination_date: 'Untersuchungsdatum',
  gender: 'Geschlecht',
  examination: 'Untersuchung'
}

export const DATE_FIELDS: ReadonlySet<IdentityField> = new Set(['dob', 'examination_date'])

/** Fields the registered spacy_patient extractor can read from a free-text patient line. */
export const PATIENT_LINE_FIELDS: ReadonlySet<IdentityField> = new Set([
  'first_name',
  'last_name',
  'dob'
])
export const PATIENT_EXTRACTOR = 'spacy_patient'

export interface IdentityAssignment {
  column: string
  dateFormat: string
  /** Read the value through spacy_patient instead of using the cell as is. */
  extractor: boolean
}

/** Table spelling → KB identifier; '' marks a value the user has not mapped yet. */
export type ValueMap = Record<string, string>

export interface MappedColumn {
  column: string
  values: ValueMap
}

export interface SourceOrConstant extends MappedColumn {
  mode: 'column' | 'constant'
  value: string
}

export interface ClassificationDraft extends MappedColumn {
  classification: string
}

export interface FindingDraft extends SourceOrConstant {
  key: string
  classifications: ClassificationDraft[]
}

export interface MappingDraft {
  name: string
  identity: Record<IdentityField, IdentityAssignment>
  /** extractor: the gender lx-anonymizer guesses from the first name. */
  gender: MappedColumn & { extractor: boolean }
  examination: SourceOrConstant
  findings: FindingDraft[]
}

export function emptyDraft(): MappingDraft {
  return {
    name: '',
    identity: {
      row_id: { column: '', dateFormat: '', extractor: false },
      first_name: { column: '', dateFormat: '', extractor: false },
      last_name: { column: '', dateFormat: '', extractor: false },
      dob: { column: '', dateFormat: '', extractor: false },
      examination_date: { column: '', dateFormat: '', extractor: false }
    },
    gender: { column: '', values: {}, extractor: false },
    examination: { mode: 'constant', value: '', column: '', values: {} },
    findings: []
  }
}

export function newFinding(existing: readonly FindingDraft[]): FindingDraft {
  const keys = new Set(existing.map((item) => item.key))
  let number = existing.length + 1
  while (keys.has(`finding_${String(number)}`)) number += 1
  return {
    key: `finding_${String(number)}`,
    mode: 'column',
    value: '',
    column: '',
    values: {},
    classifications: []
  }
}

/** Every mapped column whose cells must be translated into KB identifiers. */
function valueTargets(draft: MappingDraft): MappedColumn[] {
  // Extracted genders are already identifiers; there are no cell spellings to map.
  const targets: MappedColumn[] = draft.gender.extractor ? [] : [draft.gender]
  if (draft.examination.mode === 'column') targets.push(draft.examination)
  for (const finding of draft.findings) {
    if (finding.mode === 'column') targets.push(finding)
    targets.push(...finding.classifications)
  }
  return targets.filter((target) => target.column)
}

export function valueColumns(draft: MappingDraft): string[] {
  return [...new Set(valueTargets(draft).map((target) => target.column))]
}

/** Identifiers a table value may map to, narrowed by the chosen examination. */
export function examinationChoices(vocabulary: TableMappingVocabulary): string[] {
  return vocabulary.examinations.map((item) => item.name)
}

export function findingChoices(draft: MappingDraft, vocabulary: TableMappingVocabulary): string[] {
  if (draft.examination.mode === 'constant' && draft.examination.value) {
    const examination = vocabulary.examinations.find(
      (item) => item.name === draft.examination.value
    )
    if (examination) return examination.findings
  }
  return vocabulary.findings.map((item) => item.name)
}

/** Classifications are named by the finding; a column-mapped finding allows the union. */
export function classificationChoices(
  finding: FindingDraft,
  vocabulary: TableMappingVocabulary
): string[] {
  const names =
    finding.mode === 'constant'
      ? [finding.value]
      : Object.values(finding.values).filter((name) => name)
  const allowed = new Set(
    vocabulary.findings
      .filter((item) => names.includes(item.name))
      .flatMap((item) => item.classifications)
  )
  return [...allowed].sort()
}

export function choiceOptions(
  classification: string,
  vocabulary: TableMappingVocabulary
): string[] {
  return vocabulary.classifications.find((item) => item.name === classification)?.choices ?? []
}

export function terminologyOptions(
  vocabulary: TableMappingVocabulary,
  kind: TableVocabularyTerm['kind'],
  identifiers: readonly string[]
): TableVocabularyTerm[] {
  const terms = new Map(
    vocabulary.terms?.filter((term) => term.kind === kind).map((term) => [term.name, term])
  )
  return identifiers.map((name) => terms.get(name) ?? { kind, name, label: name, aliases: [] })
}

function fold(value: string): string {
  return value.normalize('NFC').trim().toLocaleLowerCase('de')
}

/** An alias shared by several eligible terms must be resolved by the user. */
export function terminologySpellings(terms: readonly TableVocabularyTerm[]): ValueMap {
  const spellings = new Map<string, string | null>()
  for (const term of terms) {
    for (const alias of [term.label, ...term.aliases]) {
      const key = fold(alias)
      const previous = spellings.get(key)
      spellings.set(key, previous === undefined || previous === term.name ? term.name : null)
    }
  }
  return Object.fromEntries(
    [...spellings].filter((pair): pair is [string, string] => pair[1] !== null)
  )
}

/**
 * Keeps existing choices, then matches each inspected value to an identifier
 * with the same spelling ignoring case; anything else stays unmapped.
 */
export function matchValues(
  values: readonly string[],
  identifiers: readonly string[],
  previous: ValueMap = {},
  spellings: ValueMap = {}
): ValueMap {
  const byFold = new Map<string, string | null>()
  for (const identifier of identifiers) {
    const folded = fold(identifier)
    byFold.set(folded, byFold.has(folded) ? null : identifier)
  }
  const known = (identifier: string | undefined): string | undefined =>
    identifier && identifiers.includes(identifier) ? identifier : undefined
  return Object.fromEntries(
    values.map((value) => {
      const folded = fold(value)
      const assigned = Object.prototype.hasOwnProperty.call(previous, value) ? previous[value] : undefined
      return [
        value,
        assigned === ''
          ? ''
          : (known(assigned) ??
            known(value) ??
            byFold.get(folded) ??
            (byFold.has(folded) ? '' : (known(spellings[folded]) ?? '')))
      ]
    })
  )
}

/** Default table spellings ("w", "weiblich") by lower-case spelling. */
export function genderSpellings(prefill: TablePrefill | null): ValueMap {
  return Object.fromEntries(
    (prefill?.genderSpellings ?? []).map((item) => [fold(item.spelling), item.identifier])
  )
}

type Suggestion = TablePrefill['fields'][number]

/** Each returns false when the user already set the field. */
const PREFILL: Record<
  'gender' | 'examination' | 'finding',
  (draft: MappingDraft, column: string) => boolean
> = {
  gender: (draft, column) => {
    if (draft.gender.column) return false
    draft.gender.column = column
    return true
  },
  examination: (draft, column) => {
    if (draft.examination.value || draft.examination.column) return false
    Object.assign(draft.examination, { mode: 'column', column, values: {} })
    return true
  },
  finding: (draft, column) => {
    if (draft.findings.length) return false
    draft.findings.push({ ...newFinding([]), column })
    return true
  }
}

function prefillIdentity(
  draft: MappingDraft,
  field: IdentityField,
  suggestion: Suggestion
): boolean {
  if (draft.identity[field].column) return false
  draft.identity[field] = {
    column: suggestion.column,
    dateFormat: suggestion.dateFormat ?? '',
    extractor: suggestion.extractor === PATIENT_EXTRACTOR
  }
  return true
}

/**
 * Applies suggestions to fields the user has not set and returns the labels
 * of the fields that were filled.
 */
export function applyPrefill(draft: MappingDraft, prefill: TablePrefill | null): string[] {
  return (prefill?.fields ?? []).flatMap((suggestion) => {
    const field = suggestion.field
    const applied =
      field === 'gender' || field === 'examination' || field === 'finding'
        ? PREFILL[field](draft, suggestion.column)
        : prefillIdentity(draft, field, suggestion)
    if (!applied) return []
    return [field === 'finding' ? 'Befund' : FIELD_LABELS[field]]
  })
}

export function inspectedValues(
  inspection: TableInspection | null,
  column: string
): TableColumnValues | undefined {
  return inspection?.values.find((item) => item.column === column)
}

export interface DraftProblems {
  errors: string[]
  warnings: string[]
}

function mappedColumnProblems(
  label: string,
  target: MappedColumn,
  inspection: TableInspection | null,
  problems: DraftProblems,
  allowed?: readonly string[]
): void {
  const read = inspectedValues(inspection, target.column)
  if (!read) {
    problems.errors.push(`${label}: Werte der Spalte „${target.column}“ einlesen.`)
    return
  }
  const unmapped = read.values.filter(
    (value) => !Object.prototype.hasOwnProperty.call(target.values, value) || !target.values[value]
  )
  if (unmapped.length) {
    problems.errors.push(
      `${label}: ${String(unmapped.length)} Wert(e) noch keinem Begriff zugeordnet.`
    )
  }
  if (allowed && Object.values(target.values).some((name) => name && !allowed.includes(name))) {
    problems.errors.push(`${label}: Zuordnung enthält einen nicht zulässigen Begriff.`)
  }
  if (read.truncated) {
    problems.warnings.push(
      `${label}: Spalte „${target.column}“ hat mehr oder längere Werte als angezeigt; nicht zugeordnete Werte lassen die Prüfung fehlschlagen.`
    )
  }
}

function columnProblems(
  label: string,
  target: MappedColumn,
  inspection: TableInspection | null,
  problems: DraftProblems,
  allowed?: readonly string[]
): void {
  if (!target.column || (inspection && !inspection.columns.includes(target.column))) {
    problems.errors.push(`${label}: Spalte wählen.`)
  } else mappedColumnProblems(label, target, inspection, problems, allowed)
}

function isAllowed(name: string, allowed?: readonly string[]): boolean {
  return Boolean(name) && (allowed === undefined || allowed.includes(name))
}

/** Constant sources need an identifier; column sources need mapped values. */
function sourceProblems(
  label: string,
  target: SourceOrConstant,
  inspection: TableInspection | null,
  problems: DraftProblems,
  allowed?: readonly string[]
): void {
  if (target.mode === 'column') columnProblems(label, target, inspection, problems, allowed)
  else if (!isAllowed(target.value, allowed)) {
    problems.errors.push(`${label}: Zulässigen Begriff wählen.`)
  }
}

function findingProblems(
  finding: FindingDraft,
  keys: Set<string>,
  inspection: TableInspection | null,
  problems: DraftProblems,
  allowed?: readonly string[]
): void {
  const label = `Befund ${finding.key}`
  const key = finding.key.trim()
  if (!key || keys.has(key)) {
    problems.errors.push(`${label}: eindeutigen Gruppennamen vergeben.`)
  }
  keys.add(key)
  sourceProblems(label, finding, inspection, problems, allowed)
  const vocabulary = inspection?.vocabulary
  const eligible = vocabulary && classificationChoices(finding, vocabulary)
  const classifications = new Set<string>()
  for (const item of finding.classifications) {
    const itemLabel = `${label}, Klassifikation ${item.classification || 'ohne Namen'}`
    if (!isAllowed(item.classification, eligible) || classifications.has(item.classification)) {
      problems.errors.push(`${itemLabel}: eindeutige Klassifikation wählen.`)
    }
    classifications.add(item.classification)
    columnProblems(
      itemLabel,
      item,
      inspection,
      problems,
      vocabulary && choiceOptions(item.classification, vocabulary)
    )
  }
}

function identityProblems(
  draft: MappingDraft,
  inspection: TableInspection | null,
  problems: DraftProblems
): void {
  const hasColumn = (column: string) =>
    Boolean(column) && (!inspection || inspection.columns.includes(column))
  for (const field of IDENTITY_FIELDS) {
    if (!hasColumn(draft.identity[field].column))
      problems.errors.push(`${FIELD_LABELS[field]}: Spalte wählen.`)
  }
  if (draft.gender.extractor) {
    if (!hasColumn(draft.gender.column))
      problems.errors.push(`${FIELD_LABELS.gender}: Spalte wählen.`)
    problems.warnings.push(
      `${FIELD_LABELS.gender}: wird aus dem Vornamen geschätzt, nicht aus der Tabelle gelesen; bitte prüfen.`
    )
  } else {
    columnProblems(
      FIELD_LABELS.gender,
      draft.gender,
      inspection,
      problems,
      inspection?.vocabulary.genders
    )
  }
}

export function draftProblems(
  draft: MappingDraft,
  inspection: TableInspection | null
): DraftProblems {
  const problems: DraftProblems = { errors: [], warnings: [] }
  const vocabulary = inspection?.vocabulary
  if (!draft.name.trim()) problems.errors.push('Namen für die Zuordnung vergeben.')
  identityProblems(draft, inspection, problems)
  sourceProblems(
    FIELD_LABELS.examination,
    draft.examination,
    inspection,
    problems,
    vocabulary && examinationChoices(vocabulary)
  )
  const keys = new Set<string>()
  const allowed = vocabulary && findingChoices(draft, vocabulary)
  for (const finding of draft.findings)
    findingProblems(finding, keys, inspection, problems, allowed)
  return problems
}

type ColumnDocument = {
  columns?: string[]
  value?: string
  values?: ValueMap
  date_format?: string
  extractor?: string
  output?: string
  required?: boolean
}

function column(name: string, extra: Omit<ColumnDocument, 'columns'> = {}): ColumnDocument {
  return { columns: [name], ...extra }
}

/** Identity maps are omitted, so cells already spelled as identifiers pass unchanged. */
function valuesOf(target: MappedColumn): Pick<ColumnDocument, 'values'> {
  const identity = Object.entries(target.values).every(
    ([value, identifier]) => value === identifier
  )
  return identity ? {} : { values: { ...target.values } }
}

function sourceOrConstant(target: SourceOrConstant, optional: boolean): ColumnDocument {
  if (target.mode === 'constant') return { value: target.value }
  return column(target.column, { ...valuesOf(target), ...(optional ? { required: false } : {}) })
}

/** The document the mapping endpoint stores; JSON is valid YAML for it. */
export function mappingDocument(
  draft: MappingDraft,
  source: TableSourceSettings,
  vocabulary: TableMappingVocabulary,
  mappingId: string
): Record<string, unknown> {
  const identity = Object.fromEntries(
    IDENTITY_FIELDS.map((field) => {
      const assigned = draft.identity[field]
      if (assigned.extractor && PATIENT_LINE_FIELDS.has(field)) {
        // The extractor yields ISO dates, so no date format applies.
        return [field, column(assigned.column, { extractor: PATIENT_EXTRACTOR, output: field })]
      }
      return [
        field,
        column(
          assigned.column,
          DATE_FIELDS.has(field) && assigned.dateFormat ? { date_format: assigned.dateFormat } : {}
        )
      ]
    })
  )
  return {
    schema_version: '1.0',
    mapping_id: mappingId,
    name: draft.name.trim(),
    knowledge_base: {
      knowledge_base_module: vocabulary.knowledgeBase.knowledgeBaseModule,
      knowledge_base_version: vocabulary.knowledgeBase.knowledgeBaseVersion
    },
    source: {
      delimiter: source.delimiter,
      encoding: source.encoding,
      ...(source.sheet ? { sheet: source.sheet } : {}),
      header_row: source.headerRow
    },
    ...identity,
    gender: draft.gender.extractor
      ? column(draft.gender.column, { extractor: PATIENT_EXTRACTOR, output: 'gender' })
      : column(draft.gender.column, valuesOf(draft.gender)),
    examination: sourceOrConstant(draft.examination, false),
    findings: Object.fromEntries(
      draft.findings.map((finding) => [
        finding.key.trim(),
        {
          finding: sourceOrConstant(finding, true),
          classifications: Object.fromEntries(
            finding.classifications.map((item) => [
              item.classification,
              { choice: column(item.column, { ...valuesOf(item), required: false }) }
            ])
          )
        }
      ])
    )
  }
}
