import { beforeEach, describe, expect, it, vi } from 'vitest'

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))
vi.mock('@/api/axiosInstance', () => ({
  default: http,
  r: (path: string) => `/endoreg-api/${path}`
}))

import {
  approve_study_text_suggestion,
  load_study_text_suggestions,
  run_study_text_extraction,
  study_text_error_message
} from '@/api/studyTextExtractionApi'

const row = {
  report: 4, examination: 9, finding: 'polyp', title: 'Kolonpolyp', presence: 'present',
  evidence: ['Polyp'], classifications: [{ classification: 'paris', choice: 'ip', title: 'gestielt', evidence: ['gestielt'] }],
  instance: 'fe9b02e0-421a-547b-9363-c3304b2c87e1', approved: false
}

describe('study text extraction api', () => {
  beforeEach(() => vi.clearAllMocks())

  it('posts to the cohort route and validates the summary', async () => {
    http.post.mockResolvedValue({ data: {
      definitionSha256: 'a'.repeat(64), candidateReportCount: 1, extractedReportCount: 1,
      unchangedReportCount: 0, overLimitReportCount: 0
    } })
    await expect(run_study_text_extraction(5)).resolves.toMatchObject({ extractedReportCount: 1 })
    expect(http.post).toHaveBeenCalledWith('/endoreg-api/media/studies/cohorts/5/text-extraction/')
    http.post.mockResolvedValue({ data: { definitionSha256: 'x', candidateReportCount: 1 } })
    await expect(run_study_text_extraction(5)).rejects.toThrow()
    await expect(run_study_text_extraction(0)).rejects.toThrow()
  })

  it('rejects malformed suggestions instead of coercing them', async () => {
    http.get.mockResolvedValue({ data: [row] })
    await expect(load_study_text_suggestions(5)).resolves.toEqual([row])
    for (const broken of [
      { ...row, presence: 'maybe' },
      { ...row, instance: 'not-a-uuid' },
      { ...row, evidence: [1] },
      { ...row, report: '4' }
    ]) {
      http.get.mockResolvedValue({ data: [broken] })
      await expect(load_study_text_suggestions(5)).rejects.toThrow()
    }
  })

  it('sends only report, instance and selected choices', async () => {
    http.post.mockResolvedValue({ data: {} })
    await approve_study_text_suggestion(5, { ...row, presence: 'present' }, row.classifications)
    expect(http.post).toHaveBeenCalledWith(
      '/endoreg-api/media/studies/cohorts/5/text-extraction/approve/',
      { report: 4, instance: row.instance, classifications: [{ classification: 'paris', choice: 'ip' }] }
    )
  })

  it('surfaces server detail strings only', () => {
    expect(study_text_error_message({ response: { data: { detail: 'Save first.' } } })).toBe('Save first.')
    expect(study_text_error_message({ response: { data: { detail: { a: 1 } } } })).toBe(
      'Die Textauswertung ist fehlgeschlagen.'
    )
  })
})
