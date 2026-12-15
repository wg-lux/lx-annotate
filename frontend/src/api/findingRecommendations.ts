import axios, { r, silentRequestConfig } from '@/api/axiosInstance'

type Span = { start: number; end: number; evidence: string }
export type FindingRecommendation = Span & {
  id: string
  finding: string
  source: 'section_note' | 'imported_report' | 'llm'
  sourceDocument: string
  modelId: string
  modelVersion: string
  confidence: number | null
  classifications: (Span & { classification: string; choice: string })[]
}

export type RecommendationContext = {
  patientExaminationId: number
  revision: number
  knowledgeBaseModule: string
  knowledgeBaseVersion: string
  templateName: string
}

type Accepted = { localId: string; candidate: FindingRecommendation }
export type Feedback =
  | { action: 'reject' }
  | { action: 'accept'; localId: string }
  | { action: 'accept' | 'edit'; localId: string; classification: string; choice: string }

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim()
}

function validSpan(value: Record<string, unknown>): boolean {
  const { start, end, evidence } = value
  // Python offsets count Unicode code points, not UTF-16 code units.
  return (
    typeof start === 'number' &&
    Number.isSafeInteger(start) &&
    start >= 0 &&
    typeof end === 'number' &&
    Number.isSafeInteger(end) &&
    end > start &&
    text(evidence) &&
    Array.from(evidence).length === end - start
  )
}

function validProvenance(value: Record<string, unknown>) {
  const { source, confidence } = value
  return (
    [value.sourceDocument, value.modelId, value.modelVersion].every(text) &&
    (source === 'section_note' || source === 'imported_report' || source === 'llm') &&
    (confidence === null || (typeof confidence === 'number' && confidence >= 0 && confidence <= 1))
  )
}

function validCandidate(value: unknown): value is FindingRecommendation {
  if (!record(value) || !validSpan(value)) return false
  const { id, classifications } = value
  return (
    text(id) &&
    /^[a-f0-9]{64}$/.test(id) &&
    text(value.finding) &&
    validProvenance(value) &&
    Array.isArray(classifications) &&
    classifications.every(
      (item: unknown) =>
        record(item) && validSpan(item) && text(item.classification) && text(item.choice)
    )
  )
}

function url(id: number) {
  return r(`patient-examinations/${String(id)}/finding-recommendations/`)
}

export async function fetchRecommendations(context: RecommendationContext) {
  const { data } = await axios.get<unknown>(
    url(context.patientExaminationId),
    silentRequestConfig()
  )
  if (
    !record(data) ||
    Object.entries(context).some(([key, value]) => data[key] !== value) ||
    !Array.isArray(data.candidates) ||
    !data.candidates.every(validCandidate) ||
    !Array.isArray(data.accepted) ||
    !data.accepted.every(
      (entry: unknown): entry is Accepted =>
        record(entry) && text(entry.localId) && validCandidate(entry.candidate)
    )
  ) {
    throw new Error('Befundvorschläge passen nicht zum gespeicherten Entwurf.')
  }
  const candidates = data.candidates
  const accepted = data.accepted
  if (
    new Set([...candidates.map((item) => item.id), ...accepted.map((item) => item.candidate.id)])
      .size !==
      candidates.length + accepted.length ||
    new Set(accepted.map((item) => item.localId)).size !== accepted.length
  ) {
    throw new Error('Mehrdeutige Befundvorschläge.')
  }
  return { candidates, accepted }
}

export async function recordFeedback(
  context: RecommendationContext,
  suggestionId: string,
  feedback: Feedback
) {
  const { data } = await axios.post<unknown>(url(context.patientExaminationId), {
    revision: context.revision,
    suggestionId,
    ...feedback
  })
  if (!record(data) || data.recorded !== true) throw new Error('Rückmeldung nicht bestätigt.')
}
