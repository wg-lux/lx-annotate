import axiosInstance, { r, silentRequestConfig } from '@/api/axiosInstance'
import { endpoints } from '@/types/api/endpoints'

export type DatasetMode = 'per_study' | 'in_place' | 'replace'
export interface MigrationTarget {
  value: string
  de: string
  en: string
}
export interface VocabularyConflict extends MigrationTarget {
  group: string
  reason: string
  studyCount: number
  clinicalCount: number
  crossStudyCount: number
  canApply: boolean
  targets: MigrationTarget[]
}
export interface MigrationPreview {
  id: number
  cohortId: number | null
  cohortName: string
  sourceNodeKey: string
  revision: string
  digest: string
  snapshotDigest: string
  datasets?: { id: number; name: string }[]
  conflicts: VocabularyConflict[]
}
export interface MigrationDecision {
  group: string
  value: string
  action: 'map' | 'reedit' | 'reject'
  target?: string
}

interface Entry {
  id: number
  cohortName: string
  group: string
  value: string
}
interface StudyEntry extends Entry {
  kind?: 'cohort' | 'entry'
  entryUuid: string
  needsReedit: boolean
  targets: MigrationTarget[]
}
interface ClinicalEntry extends Entry {
  kind: keyof typeof clinicalNames
  objectId: number
  canApply: boolean
  targets: { value: string; label: string }[]
}
export interface ReviewEntry extends Entry {
  queue: 'entries' | 'terminology/entries' | 'clinical'
  reference: string
  canApply: boolean
  targets: ClinicalEntry['targets']
}

const url = (resource: 'conflicts' | ReviewEntry['queue']) =>
  r(`${endpoints.study.vocabulary}${resource}/`)

function ensure(condition: unknown): asserts condition {
  if (!condition) throw new TypeError('Invalid study migration data')
}

function text(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function validateTargets(rows: MigrationTarget[]): void {
  ensure(Array.isArray(rows))
  for (const row of rows) ensure(text(row.value) && text(row.de) && text(row.en))
  ensure(new Set(rows.map(row => row.value)).size === rows.length)
}

function validateConflict(row: VocabularyConflict): void {
  ensure(text(row.group) && text(row.reason) && typeof row.canApply === 'boolean')
  validateTargets([row])
  validateTargets(row.targets)
  for (const count of [row.studyCount, row.clinicalCount, row.crossStudyCount]) {
    ensure(Number.isSafeInteger(count) && count >= 0)
  }
}

export async function fetchMigrationPreviews(): Promise<MigrationPreview[]> {
  const { data } = await axiosInstance.get<MigrationPreview[]>(url('conflicts'), silentRequestConfig())
  ensure(Array.isArray(data))
  for (const item of data) {
    ensure(Number.isSafeInteger(item.id) && item.id !== 0)
    ensure(text(item.digest) && text(item.snapshotDigest) && text(item.sourceNodeKey))
    ensure(text(item.cohortName) && text(item.revision))
    ensure(Array.isArray(item.conflicts) && item.conflicts.length)
    if (item.datasets !== undefined) {
      ensure(Array.isArray(item.datasets))
      for (const dataset of item.datasets) ensure(Number.isSafeInteger(dataset.id) && typeof dataset.name === 'string')
    }
    item.conflicts.forEach(validateConflict)
  }
  return data
}

function validateDecision(row: VocabularyConflict, decision: MigrationDecision): void {
  ensure(row.group === decision.group && row.value === decision.value)
  if (decision.action === 'map') {
    ensure(row.canApply && row.targets.some(option => option.value === decision.target))
  } else {
    ensure(decision.target === undefined)
    ensure(['reject', 'reedit'].includes(decision.action))
    ensure(decision.action === 'reject' || row.canApply)
  }
}

export async function resolveMigration(
  preview: MigrationPreview, decisions: MigrationDecision[], mode?: DatasetMode
): Promise<'applied' | 'rejected'> {
  ensure(preview.conflicts.length > 0 && decisions.length === preview.conflicts.length)
  preview.conflicts.forEach((row, i) => { validateDecision(row, decisions[i]) })
  const changes = decisions.some(row => row.action !== 'reject')
  if (preview.id < 0 && changes) ensure(decisions.every(row => row.action !== 'reject'))
  if (changes) ensure(mode === 'per_study' || mode === 'in_place' || mode === 'replace')
  const { data } = await axiosInstance.post<{status: string}>(url('conflicts'), {
    id: preview.id,
    digest: preview.digest,
    snapshot_digest: preview.snapshotDigest,
    decisions,
    ...(changes ? { dataset_mode: mode } : {})
  }, silentRequestConfig())
  ensure(data.status === 'applied' || data.status === 'rejected')
  return data.status
}

const clinicalNames = {
  patient: 'Patient',
  sensitive_meta: 'Patientenmetadaten',
  pdf: 'PDF',
  histology: 'Histologiebefund',
  report: 'Bericht'
}

function validateEntry(row: Entry): void {
  ensure(Number.isSafeInteger(row.id) && row.id > 0)
  ensure(text(row.group) && text(row.value) && typeof row.cohortName === 'string')
}

export async function fetchStudyReviews(queue: 'entries' | 'terminology/entries'): Promise<ReviewEntry[]> {
  const { data } = await axiosInstance.get<{ entries: StudyEntry[] }>(url(queue), silentRequestConfig())
  ensure(Array.isArray(data.entries))
  return data.entries.filter(row => row.needsReedit).map(row => {
    validateEntry(row)
    validateTargets(row.targets)
    ensure(text(row.entryUuid))
    return {
      ...row, queue, canApply: true,
      reference: row.kind === 'cohort' ? 'Kohortendefinition' : `Eintrag ${row.entryUuid}`,
      targets: row.targets.map(({ value, de }) => ({ value, label: de }))
    }
  })
}

export async function fetchClinicalReviews(): Promise<ReviewEntry[]> {
  const { data } = await axiosInstance.get<ClinicalEntry[]>(url('clinical'), silentRequestConfig())
  ensure(Array.isArray(data))
  return data.map(row => {
    validateEntry(row)
    ensure(Object.keys(clinicalNames).includes(row.kind) && Number.isSafeInteger(row.objectId))
    ensure(typeof row.canApply === 'boolean' && Array.isArray(row.targets))
    for (const option of row.targets) ensure(text(option.value) && text(option.label))
    return { ...row, queue: 'clinical', reference: `${clinicalNames[row.kind]} #${String(row.objectId)}` }
  })
}

export async function correctEntry(row: ReviewEntry, target: string): Promise<void> {
  ensure(row.canApply && row.targets.some(choice => choice.value === target))
  await axiosInstance.post(url(row.queue), { id: row.id, target }, silentRequestConfig())
}
