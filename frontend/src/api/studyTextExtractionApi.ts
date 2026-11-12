import axios, { r } from '@/api/axiosInstance'

/** Cohort-scoped report text extraction; the server decides scope and provenance. */
export interface StudyTextExtractionSummary {
  definitionSha256: string
  candidateReportCount: number
  extractedReportCount: number
  unchangedReportCount: number
  overLimitReportCount: number
}

export interface StudyClassificationSuggestion {
  classification: string
  choice: string
  title: string
  evidence: string[]
}

export interface StudyFindingSuggestion {
  report: number
  examination: number
  finding: string
  title: string
  presence: 'present' | 'absent' | 'uncertain'
  evidence: string[]
  classifications: StudyClassificationSuggestion[]
  instance: string
  approved: boolean
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Ungültige Antwort der Textauswertung.')
  }
  return value as Record<string, unknown>
}

function count(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new Error('Ungültige Anzahl in der Textauswertung.')
  }
  return value
}

function positive_id(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new Error('Ungültige ID in der Textauswertung.')
  }
  return value
}

function text(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Ungültige Bezeichnung.')
  return value
}

function snippets(value: unknown): string[] {
  if (!Array.isArray(value) || !value.every((item: unknown) => typeof item === 'string')) {
    throw new Error('Ungültige Textbelege.')
  }
  return value as string[]
}

function presence(value: unknown): StudyFindingSuggestion['presence'] {
  if (value === 'present' || value === 'absent' || value === 'uncertain') return value
  throw new Error('Ungültiger Befundstatus.')
}

function path(cohort_id: number, suffix = ''): string {
  return r(`media/studies/cohorts/${String(positive_id(cohort_id))}/text-extraction/${suffix}`)
}

export async function run_study_text_extraction(
  cohort_id: number
): Promise<StudyTextExtractionSummary> {
  const response = await axios.post<unknown>(path(cohort_id))
  const data = record(response.data)
  if (typeof data.definitionSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(data.definitionSha256)) {
    throw new Error('Ungültige Definitionskennung der Textauswertung.')
  }
  return {
    definitionSha256: data.definitionSha256,
    candidateReportCount: count(data.candidateReportCount),
    extractedReportCount: count(data.extractedReportCount),
    unchangedReportCount: count(data.unchangedReportCount),
    overLimitReportCount: count(data.overLimitReportCount)
  }
}

export async function load_study_text_suggestions(
  cohort_id: number
): Promise<StudyFindingSuggestion[]> {
  const response = await axios.get<unknown>(path(cohort_id, 'suggestions/'))
  if (!Array.isArray(response.data)) throw new Error('Ungültige Befundvorschläge.')
  return (response.data as unknown[]).map((entry): StudyFindingSuggestion => {
    const row = record(entry)
    if (typeof row.instance !== 'string' || !UUID.test(row.instance)) {
      throw new Error('Ungültige Vorschlagskennung.')
    }
    if (typeof row.approved !== 'boolean' || !Array.isArray(row.classifications)) {
      throw new Error('Ungültiger Befundvorschlag.')
    }
    return {
      report: positive_id(row.report),
      examination: positive_id(row.examination),
      finding: text(row.finding),
      title: text(row.title),
      presence: presence(row.presence),
      evidence: snippets(row.evidence),
      classifications: (row.classifications as unknown[]).map((item) => {
        const choice = record(item)
        return {
          classification: text(choice.classification),
          choice: text(choice.choice),
          title: text(choice.title),
          evidence: snippets(choice.evidence)
        }
      }),
      instance: row.instance,
      approved: row.approved
    }
  })
}

export async function approve_study_text_suggestion(
  cohort_id: number,
  suggestion: StudyFindingSuggestion,
  selected: StudyClassificationSuggestion[]
): Promise<void> {
  await axios.post<unknown>(path(cohort_id, 'approve/'), {
    report: suggestion.report,
    instance: suggestion.instance,
    classifications: selected.map((item) => ({
      classification: item.classification,
      choice: item.choice
    }))
  })
}

/** Server messages are authored English/German text; never echo raw payloads. */
export function study_text_error_message(error: unknown): string {
  const response = (error as { response?: { data?: unknown } } | null)?.response
  const detail = (response?.data as { detail?: unknown } | undefined)?.detail
  if (typeof detail === 'string' && detail.trim()) return detail
  return 'Die Textauswertung ist fehlgeschlagen.'
}
