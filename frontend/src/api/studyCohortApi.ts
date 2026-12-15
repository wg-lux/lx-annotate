import type { AnnotationProfession } from '@/api/applicationSettingsApi'
import axiosInstance, { r, silentRequestConfig } from '@/api/axiosInstance'
import { endpoints } from '@/types/api/endpoints'
import { buildStudyCohortPreviewQuery } from '@/api/studyApi'
import type { StudyCohortCenterOption, StudyCohortPreviewFilters, StudyCohortPreviewResponse } from '@/api/studyApi'

export interface StudyConceptReference {
  module: string
  version: string
  kind: 'examination' | 'finding'
  name: string
}

/** Mirrors lx_dtypes StudyAnalysisDefinition; evaluation remains server-owned. */
export interface StudyPredicate {
  role: 'index' | 'polyp' | 'previous_follow_up' | 'follow_up'
  classification: string
  descriptor?: string | null
  operator: 'eq' | 'ne' | 'ge' | 'gt' | 'le' | 'lt' | 'in' | 'present'
  value?: string | number | boolean | string[] | null
}
export interface StudyRule {
  mode: 'all' | 'any'
  predicates: StudyPredicate[]
}
export interface StudyNumericVariable {
  name: string
  role: StudyPredicate['role']
  classification: string
  descriptor: string
}
export interface StudyInference {
  name: string
  method: 'welch_t_test' | 'paired_t_test' | 'linear_regression'
  outcome: string
  predictors: string[]
  pairedVariable: string | null
  groups: string[]
  alpha: number
  missing: 'error' | 'complete_case'
}
export interface StudyInferenceResult {
  name: string
  method: StudyInference['method']
  alpha: number
  observations: number
  missingObservations: number
  degreesOfFreedom: number
  rSquared: number | null
  groupCounts: { group: string; count: number }[]
  estimates: {
    term: string
    estimate: number
    standardError: number
    statistic: number
    pValue: number
    confidenceLow: number
    confidenceHigh: number
  }[]
}
export type StudyPlotState = 'positive' | 'negative' | 'missing' | 'conflicting' | 'ineligible' | 'eligibility_unknown'
export interface StudyPlotLabel {
  name: string
  source: 'endpoint' | 'image_annotation' | 'video_annotation'
  reference: string
}
export interface StudyPlotResult {
  labels: StudyPlotLabel[]
  variables: string[]
  points: { group: string; values: { name: string; value: number | null }[]; labels: { name: string; state: StudyPlotState }[] }[]
  total: number
  omitted: number
  independent: boolean
  confidence: number
  rates: { group: string; label: string; positive: number; negative: number; unknown: number; rate: number | null; low: number | null; high: number | null }[]
}
export interface StudyCategorical {
  name: string
  method: 'fisher_exact' | 'chi_square' | 'diagnostic_accuracy'
  endpoint: string
  reference: string | null
  groups: string[]
  design: 'cohort' | 'case_control' | null
  alpha: number
  missing: 'error' | 'complete_case'
}
export interface StudyCategoricalResult {
  name: string
  method: StudyCategorical['method']
  endpoint: string
  reference: string | null
  design: StudyCategorical['design']
  alpha: number
  observations: number
  excluded: number
  rows: string[]
  columns: string[]
  table: number[][]
  statistic: number | null
  p: number | null
  df: number | null
  estimates: { term: string; value: number | null; low: number | null; high: number | null; interval: 'conditional_exact' | 'katz_log' | 'wilson'; note: string }[]
}
export interface StudyAnalysisDefinition {
  categorical?: StudyCategorical[]
  plots?: { labels: StudyPlotLabel[]; limit?: number } | null
  variables?: StudyNumericVariable[]
  inference?: StudyInference[]
  schemaVersion: '1'
  name: string
  module: string
  version: string
  unitFinding: string
  status: 'draft' | 'ready'
  unresolvedRequirements: string[]
  inclusion: StudyRule | null
  groups: { name: string; rule: StudyRule }[]
  endpoints: {
    name: string
    positive: StudyRule
    negative: StudyRule
    eligible?: StudyRule | null
  }[]
}

/**
 * Study-owned spaCy matcher rules. The UI only passes them through; the server
 * restores upper-case pattern keys after the snake/camel case conversion.
 */
export interface StudyFindingTextRule {
  module: string
  version: string
  finding: string
  presence: 'present' | 'absent' | 'uncertain'
  pattern: Record<string, unknown>[]
}
export interface StudyClassificationTextRule {
  module: string
  version: string
  finding: string
  classification: string
  choice: string
  pattern: Record<string, unknown>[]
}

export interface StudyLabelAppearance {
  name: string
  displayName: string | null
  color: string | null
}

export interface StudyLabelScope {
  name: string
  displayName: string
  labels: string[]
}

export interface StudyLabelPresentation {
  locked: boolean
  labels: StudyLabelAppearance[]
  scopes: StudyLabelScope[]
}

export interface StudyMetadata {
  vocabulary?: Record<string, {
    value: string
    de?: string
    en?: string
    aliases?: string[]
    selectable?: boolean
  }[]>
  preferredReportProfession?: AnnotationProfession | null
  labelPresentation?: StudyLabelPresentation | null
  analysisDefinitions?: StudyAnalysisDefinition[]
  textExtraction?: StudyFindingTextRule[]
  classificationTextExtraction?: StudyClassificationTextRule[]
  participatingCenters: { centerKey: string; name: string }[]
  ageGroups: { name: string; minimumAge: number; maximumAge: number | null }[]
  terminologyRequirements: { module: string; version: string }[]
  inclusionCriteria: { name: string; description: string; concepts: StudyConceptReference[] }[]
}

export function emptyStudyMetadata(): StudyMetadata {
  return {
    participatingCenters: [],
    ageGroups: [],
    terminologyRequirements: [],
    inclusionCriteria: []
  }
}

function metadataPayload(metadata: StudyMetadata) {
  return {
    ...(metadata.vocabulary ? { vocabulary: metadata.vocabulary } : {}),
    ...(metadata.preferredReportProfession ? { preferred_report_profession: metadata.preferredReportProfession } : {}),
    ...(metadata.labelPresentation !== undefined
      ? {
          label_presentation:
            metadata.labelPresentation === null
              ? null
              : {
                  locked: metadata.labelPresentation.locked,
                  labels: metadata.labelPresentation.labels.map((label) => ({
                    name: label.name,
                    display_name: label.displayName,
                    color: label.color
                  })),
                  scopes: metadata.labelPresentation.scopes.map((scope) => ({
                    name: scope.name,
                    display_name: scope.displayName,
                    labels: scope.labels
                  }))
                }
        }
      : {}),
    ...(metadata.analysisDefinitions ? { analysis_definitions: metadata.analysisDefinitions } : {}),
    // Saving from the page must not silently drop rules authored in the study YAML.
    ...(metadata.textExtraction ? { text_extraction: metadata.textExtraction } : {}),
    ...(metadata.classificationTextExtraction
      ? { classification_text_extraction: metadata.classificationTextExtraction }
      : {}),
    participating_centers: metadata.participatingCenters.map((center) => ({
      center_key: center.centerKey,
      name: center.name
    })),
    age_groups: metadata.ageGroups.map((group) => ({
      name: group.name,
      minimum_age: group.minimumAge,
      maximum_age: group.maximumAge
    })),
    terminology_requirements: metadata.terminologyRequirements,
    inclusion_criteria: metadata.inclusionCriteria
  }
}

export interface SavedStudyCohort {
  id: number
  vocabularyManaged?: boolean
  name: string
  hypothesis: string
  filters: StudyCohortPreviewFilters
  datasetIds: number[]
  updatedAt: string
  studyMetadata?: StudyMetadata
  importedExaminationCount?: number
}

export interface StudyCohortDefinition {
  name: string
  hypothesis: string
  filters: StudyCohortPreviewFilters
  datasetIds: number[]
  studyMetadata?: StudyMetadata
}

const path = 'media/studies/cohorts/'
const publicationPath = `${endpoints.study.vocabulary}publication/`

export interface VocabularyTarget {
  id: number
  name: string
}

const publicationStatuses = ['applied', 'pending', 'review', 'rejected', 'failed', 'unreachable'] as const
export interface VocabularyPublication {
  digest: string
  results: (VocabularyTarget & { status: typeof publicationStatuses[number] })[]
}

function validId(id: unknown): id is number {
  return typeof id === 'number' && Number.isSafeInteger(id) && id > 0
}

function validTargets(rows: unknown): rows is VocabularyTarget[] {
  return Array.isArray(rows) && rows.every((row: unknown) =>
    !!row && typeof row === 'object' && 'id' in row && validId(row.id) &&
    'name' in row && typeof row.name === 'string' && !!row.name.trim()
  ) && new Set(rows.map((row: VocabularyTarget) => row.id)).size === rows.length
}

export async function fetchVocabularyTargets(): Promise<VocabularyTarget[]> {
  const { data } = await axiosInstance.get<{ targets: unknown } | null>(
    r(publicationPath), silentRequestConfig({ timeout: 15_000 })
  )
  if (!validTargets(data?.targets)) throw new TypeError('Invalid vocabulary publication targets')
  return data.targets
}

function validReceipt(data: VocabularyPublication | null, targets?: readonly number[]): data is VocabularyPublication {
  if (typeof data?.digest !== 'string' || !data.digest.trim() || !validTargets(data.results)) return false
  if (!data.results.every(row => publicationStatuses.includes(row.status))) return false
  return targets === undefined || (
    data.results.length === targets.length && data.results.every(row => targets.includes(row.id))
  )
}

export async function publishVocabulary(
  cohortId: number, targetIds?: readonly number[]
): Promise<VocabularyPublication> {
  if (!validId(cohortId) || (targetIds !== undefined && (
    !targetIds.length || !targetIds.every(validId) || new Set(targetIds).size !== targetIds.length
  ))) throw new TypeError('Invalid vocabulary publication selection')
  const { data } = await axiosInstance.post<VocabularyPublication | null>(
    r(publicationPath),
    { cohort_id: cohortId, ...(targetIds === undefined ? {} : { target_ids: targetIds }) },
    silentRequestConfig()
  )
  if (!validReceipt(data, targetIds)) {
    throw new TypeError('Invalid vocabulary publication result')
  }
  return data
}

export async function fetchStudyDefinition(id: number): Promise<Blob> {
  const { data } = await axiosInstance.get<Blob>(r(`${path}${String(id)}/definition/`), {
    responseType: 'blob',
    headers: { Accept: 'application/json' }
  })
  return data
}
const datasetPath = (id: number | string) =>
  `settings/application/ai_datasets/${String(id)}/study_cohorts/`

export async function fetchStudyCenters(): Promise<StudyCohortCenterOption[]> {
  return (await axiosInstance.get<StudyCohortCenterOption[]>(r(`${path}centers/`))).data
}

export async function fetchStudyCohorts(): Promise<SavedStudyCohort[]> {
  const { data } = await axiosInstance.get<SavedStudyCohort[]>(r(path))
  return data
}

function payload(definition: StudyCohortDefinition) {
  return {
    name: definition.name,
    hypothesis: definition.hypothesis,
    dataset_ids: definition.datasetIds,
    filters: buildStudyCohortPreviewQuery(definition.filters),
    ...(definition.studyMetadata
      ? { study_metadata: metadataPayload(definition.studyMetadata) }
      : {})
  }
}

export async function saveStudyCohort(
  definition: StudyCohortDefinition,
  id?: number
): Promise<SavedStudyCohort> {
  const response =
    id === undefined
      ? await axiosInstance.post<SavedStudyCohort>(r(path), payload(definition))
      : await axiosInstance.put<SavedStudyCohort>(r(`${path}${String(id)}/`), payload(definition))
  return response.data
}

export async function previewStudyCohort(
  definition: StudyCohortDefinition,
  signal?: AbortSignal,
  cohort_id?: number
): Promise<StudyCohortPreviewResponse> {
  const { data } = await axiosInstance.post<StudyCohortPreviewResponse>(
    r(`${path}preview/`),
    { ...payload(definition), ...(cohort_id === undefined ? {} : { cohort_id }) },
    { signal }
  )
  return data
}

export async function linkDatasetStudyCohort(
  datasetId: number | string,
  cohortId: number,
  linked: boolean
): Promise<SavedStudyCohort> {
  const { data } = await axiosInstance.post<SavedStudyCohort>(r(datasetPath(datasetId)), {
    cohort_id: cohortId,
    linked
  })
  return data
}

export interface StudyDatasetStatistics {
  categorical?: StudyCategoricalResult[]
  plots?: StudyPlotResult | null
  inference?: StudyInferenceResult[]
  schemaVersion: '1'
  analysisName: string
  packageMismatchRecordCount: number
  analysisDigest: string
  module: string
  version: string
  method: 'descriptive_binary_rates'
  totalRecords: number
  totalUnits: number
  includedUnits: number
  excludedUnits: number
  inclusionUnknown: number
  unassignedUnits: number
  ambiguousUnits: number
  endpoints: {
    group: string
    endpoint: string
    numerator: number
    denominator: number
    negative: number
    missing: number
    ineligible: number
    eligibilityUnknown: number
    conflicting: number
    rate: number | null
  }[]
}
export interface StudyStatisticsResponse {
  datasetVideoCount: number
  missingExaminationVideoCount: number
  conflictingPatientVideoCount: number
  datasetExaminationCount: number
  evaluatedExaminationCount: number
  missingRecordCount: number
  analyses: StudyDatasetStatistics[]
  skippedAnalyses: { analysisName: string; reason: 'draft'; unresolvedRequirements: string[] }[]
}
export async function fetchStudyStatistics(
  id: number,
  signal?: AbortSignal
): Promise<StudyStatisticsResponse> {
  const { data } = await axiosInstance.post<StudyStatisticsResponse>(
    r(`${path}${String(id)}/statistics/`),
    {},
    { signal }
  )
  return data
}

export interface StudyCaptureCoverage {
  studyUuid: string | null
  reportSources: number | null
  examinations: number
  coveredExaminations: number
  missingCollections: number
}
export async function studyCaptureCoverage(cohortId: number, capture = false): Promise<StudyCaptureCoverage> {
  const url = r(`media/studies/cohorts/${String(cohortId)}/capture/`)
  return capture ? (await axiosInstance.post<StudyCaptureCoverage>(url, {})).data : (await axiosInstance.get<StudyCaptureCoverage>(url)).data
}
