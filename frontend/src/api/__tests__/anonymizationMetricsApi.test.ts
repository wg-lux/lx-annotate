import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  buildAnonymizationMetricsQueryParams,
  fetchAnonymizationMetrics,
  sanitizeAnonymizationMetricsResponse
} from '@/api/anonymizationMetricsApi'

const hoisted = vi.hoisted(() => ({
  get: vi.fn()
}))

vi.mock('@/api/axiosInstance', () => ({
  default: {
    get: hoisted.get
  },
  r: (path: string) => `api/${path}`
}))

describe('anonymizationMetricsApi', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('converts frontend filter names to backend snake_case query params', () => {
    expect(
      buildAnonymizationMetricsQueryParams({
        dateFrom: '2026-04-19',
        dateTo: '2026-05-19',
        mediaType: 'video',
        centerId: 7,
        documentType: 'report_final',
        sourceSystem: 'watcher'
      })
    ).toEqual({
      date_from: '2026-04-19',
      date_to: '2026-05-19',
      media_type: 'video',
      center_id: 7,
      document_type: 'report_final',
      source_system: 'watcher'
    })
  })

  it('omits empty filters and all-media from query params', () => {
    expect(
      buildAnonymizationMetricsQueryParams({
        dateFrom: '',
        mediaType: 'all',
        centerId: '',
        documentType: undefined,
        sourceSystem: undefined
      })
    ).toEqual({})
  })

  it('fetches metrics through the endoreg API endpoint and stores only whitelisted aggregates', async () => {
    hoisted.get.mockResolvedValue({
      data: {
        schema_version: '1',
        filters: {
          date_from: '2026-04-19',
          date_to: '2026-05-19'
        },
        workflow: {
          pending_validation: 3,
          validated: 9,
          failed_lost: 1,
          median_time_to_validation_seconds: 7200,
          totals_by_anonymization_status: {
            done_processing_anonymization: 3,
            validated: 9
          },
          totals_by_validation_status: {
            pending: 3,
            validated: 9
          }
        },
        field_quality: [
          {
            field_name: 'patient_first_name',
            support: 8,
            changed_rate: 0.25,
            exact_match_rate: 0.75,
            mean_similarity: 0.9,
            missing_after_validation_count: 0,
            raw_text: 'Max Mustermann'
          }
        ],
        phi_regions: {
          proposal_count: 12,
          human_annotation_count: 10,
          matched_count: 8,
          precision: null,
          recall: null
        },
        raw_text: 'Max Mustermann',
        source_path: '/raw/study.pdf'
      }
    })

    const result = await fetchAnonymizationMetrics({
      dateFrom: '2026-04-19',
      dateTo: '2026-05-19',
      mediaType: 'pdf'
    })

    expect(hoisted.get).toHaveBeenCalledWith('api/media/anonymization/metrics/', {
      params: {
        date_from: '2026-04-19',
        date_to: '2026-05-19',
        media_type: 'pdf'
      }
    })
    expect(result.workflow.pendingValidation).toBe(3)
    expect(result.fieldQuality[0]).toEqual({
      fieldName: 'patient_first_name',
      support: 8,
      changedRate: 0.25,
      exactMatchRate: 0.75,
      meanSimilarity: 0.9,
      missingAfterValidationCount: 0
    })
    expect(result).not.toHaveProperty('rawText')
    expect(result.fieldQuality[0]).not.toHaveProperty('rawText')
  })

  it('keeps missing, null and empty counts distinguishable from a measured zero', () => {
    const result = sanitizeAnonymizationMetricsResponse({
      workflow: {
        pending_validation: null,
        validated: '',
        failed_lost: 0,
        totals_by_anonymization_status: { validated: null, failed: 0 }
      },
      field_quality: [{ field_name: 'patient_first_name', support: '' }],
      phi_regions: { proposal_count: null, matched_count: 0 }
    })

    expect(result.workflow.pendingValidation).toBeNull()
    expect(result.workflow.validated).toBeNull()
    expect(result.workflow.failedLost).toBe(0)
    expect(result.workflow.totalsByAnonymizationStatus).toEqual({ failed: 0 })
    expect(result.workflow.totalsByValidationStatus).toEqual({})
    expect(result.fieldQuality[0]?.support).toBeNull()
    expect(result.fieldQuality[0]?.missingAfterValidationCount).toBeNull()
    expect(result.phiRegions.proposalCount).toBeNull()
    expect(result.phiRegions.humanAnnotationCount).toBeNull()
    expect(result.phiRegions.matchedCount).toBe(0)
  })

  it('reads the backend snake_case pending validation count', () => {
    const result = sanitizeAnonymizationMetricsResponse({
      workflow: { pending_validation_count: 4 }
    })

    expect(result.workflow.pendingValidation).toBe(4)
  })

  it('does not stringify malformed object values into metric identifiers or schema versions', () => {
    const result = sanitizeAnonymizationMetricsResponse({
      schema_version: { unexpected: true },
      filters: { media_type: 'unsupported-media' },
      field_quality: [{ field_name: { unexpected: true } }]
    })

    expect(result.schemaVersion).toBe('1')
    expect(result.filters.mediaType).toBeUndefined()
    expect(result.fieldQuality[0]?.fieldName).toBe('unknown')
    expect(JSON.stringify(result)).not.toContain('[object Object]')
  })
})
