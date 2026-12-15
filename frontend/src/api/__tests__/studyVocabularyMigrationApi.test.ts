import { describe, expect, it, vi } from 'vitest'
import {
  correctEntry, fetchClinicalReviews, fetchMigrationPreviews, fetchStudyReviews, resolveMigration,
  type MigrationDecision, type MigrationPreview
} from '@/api/studyVocabularyMigrationApi'

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))
vi.mock('@/api/axiosInstance', () => ({
  default: api, r: (path: string) => path, silentRequestConfig: () => ({ suppressErrorToast: true })
}))

const row = { group: 'finding', value: 'old', de: 'Alt', en: 'Old', reason: 'removed',
  studyCount: 2, clinicalCount: 1, crossStudyCount: 1, canApply: true,
  targets: [{ value: 'new', de: 'Neu', en: 'New' }] }
const preview: MigrationPreview = {
  id: -4, cohortId: null, cohortName: 'Katalog', sourceNodeKey: 'catalogue',
  revision: '1', digest: 'candidate', snapshotDigest: 'snapshot', conflicts: [row],
  datasets: [{ id: 8, name: '' }]
}
const map: MigrationDecision = { group: 'finding', value: 'old', action: 'map', target: 'new' }
const reject: MigrationDecision = { group: 'finding', value: 'old', action: 'reject' }
const url = 'media/studies/vocabulary/conflicts/'

describe('migration boundary', () => {
  it('uses the exact preview and snapshot digests for a global decision', async () => {
    api.get.mockResolvedValue({ data: [preview] })
    api.post.mockResolvedValue({ data: { status: 'applied' } })
    const [item] = await fetchMigrationPreviews()
    expect(api.get).toHaveBeenCalledWith(url, expect.anything())
    await resolveMigration(item, [map], 'per_study')
    expect(api.post).toHaveBeenCalledWith(url, {
      id: -4, digest: 'candidate', snapshot_digest: 'snapshot', decisions: [map], dataset_mode: 'per_study'
    }, expect.anything())
    await resolveMigration(item, [reject], 'replace')
    expect(api.post).toHaveBeenLastCalledWith(url, {
      id: -4, digest: 'candidate', snapshot_digest: 'snapshot', decisions: [reject]
    }, expect.anything())
  })

  it('rejects invalid counts, incomplete choices and unauthorized or stale targets', async () => {
    api.get.mockResolvedValue({ data: [{ ...preview, conflicts: [{ ...row, studyCount: -1 }] }] })
    await expect(fetchMigrationPreviews()).rejects.toThrow()
    await expect(resolveMigration(preview, [map])).rejects.toThrow()
    await expect(resolveMigration(preview, [])).rejects.toThrow()
    await expect(resolveMigration(preview, [{ ...map, target: 'invalid' }], 'in_place')).rejects.toThrow()
    const denied = { ...preview, conflicts: [{ ...row, canApply: false }] }
    await expect(resolveMigration(denied, [map], 'replace')).rejects.toThrow()
    const mixed = { ...preview, conflicts: [row, { ...row, value: 'second' }] }
    await expect(resolveMigration(mixed, [map, { ...reject, value: 'second' }], 'in_place')).rejects.toThrow()
    expect(api.post).not.toHaveBeenCalled()
  })

  it.each(['entries', 'terminology/entries'] as const)('sends reviewed entries to their own %s queue', async queue => {
    const item = { ...row, id: 8, kind: 'cohort', cohortName: 'Studie', entryUuid: 'capture', needsReedit: true }
    api.get.mockResolvedValue({ data: { entries: [item, { ...item, needsReedit: false }] } })
    const rows = await fetchStudyReviews(queue)
    expect(rows).toHaveLength(1)
    expect(rows[0].reference).toBe('Kohortendefinition')
    await correctEntry(rows[0], 'new')
    expect(api.post).toHaveBeenCalledWith(`media/studies/vocabulary/${queue}/`,
      { id: 8, target: 'new' }, expect.anything())
  })

  it('keeps clinical identifiers local to the preview and forbids unapproved edits', async () => {
    const item = { id: 3, cohortName: '', kind: 'histology', objectId: 55, group: 'document_type',
      value: 'report', targets: [{ value: 'report_final', label: 'Finaler Bericht' }] }
    api.get.mockResolvedValue({ data: [{ ...item, canApply: false }, { ...item, id: 4, canApply: true }] })
    const [locked, editable] = await fetchClinicalReviews()
    expect(locked.reference).toBe('Histologiebefund #55')
    await expect(correctEntry(locked, 'report_final')).rejects.toThrow()
    await expect(correctEntry(editable, 'unknown')).rejects.toThrow()
    expect(api.post).not.toHaveBeenCalled()
    await correctEntry(editable, 'report_final')
    expect(api.post).toHaveBeenCalledWith('media/studies/vocabulary/clinical/',
      { id: 4, target: 'report_final' }, expect.anything())
  })
})
