import { describe, expect, it } from 'vitest'
import {
  parseWorkflowItem,
  parseWorkflowViolations,
  WorkflowContractError
} from '../mediaWorkflowApi'
import { workflowTokens } from '../mediaWorkflowTokens'
import { isWorkflowToken } from '../workflowValidation'

const item = {
  kind: 'video',
  recordId: 1,
  version: 3,
  source: 'stored',
  privacy: 'awaiting_validation',
  annotation: 'not_available',
  release: 'not_released',
  allowedEvents: ['anonymization_validated', 'correction_requested']
}

describe('mediaWorkflowApi contract parsing', () => {
  it('accepts a well-formed item', () => {
    const parsed = parseWorkflowItem(item)
    expect(parsed.privacy).toBe('awaiting_validation')
    expect(parsed.allowedEvents).toHaveLength(2)
  })

  it('rejects unknown tokens instead of displaying them', () => {
    expect(() => parseWorkflowItem({ ...item, privacy: 'mystery' })).toThrow(WorkflowContractError)
    expect(() => parseWorkflowItem({ ...item, allowedEvents: ['unknown_event'] })).toThrow(
      WorkflowContractError
    )
    expect(() => parseWorkflowItem({ ...item, source: 'guessed' })).toThrow(WorkflowContractError)
  })

  it('rejects malformed payloads and versions', () => {
    expect(() => parseWorkflowItem({ ...item, version: -1 })).toThrow(WorkflowContractError)
    expect(() => parseWorkflowItem(null)).toThrow(WorkflowContractError)
  })

  it('accepts each token from the shared vocabulary in its own field', () => {
    for (const field of Object.keys(workflowTokens) as Array<keyof typeof workflowTokens>) {
      for (const token of workflowTokens[field]) {
        expect(isWorkflowToken(field, token)).toBe(true)
      }
    }
  })

  it('requires an exact token from the matching field', () => {
    expect(isWorkflowToken('privacy', 'not_available')).toBe(false)
    expect(isWorkflowToken('anonymizationPhase', 'done_processing_anonymization')).toBe(false)
    expect(isWorkflowToken('aiPredictionStatus', null)).toBe(false)
    expect(isWorkflowToken('privacy', 'validat\u{165}d')).toBe(false)
    expect(isWorkflowToken('privacy', 'validatéd')).toBe(false)
    expect(isWorkflowToken('privacy', 'validated\0')).toBe(false)
    expect(isWorkflowToken('privacy', '123456789012345678901234567890123')).toBe(false)
    expect(isWorkflowToken('privacy', 'validated')).toBe(true)
  })

  it.each([null, '3', 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects malformed workflow numbers (%s)',
    (value) => {
      expect(() => parseWorkflowItem({ ...item, recordId: value })).toThrow(WorkflowContractError)
      expect(() => parseWorkflowItem({ ...item, version: value })).toThrow(WorkflowContractError)
    }
  )

  it('parses 409 violation lists strictly', () => {
    expect(parseWorkflowViolations({ violations: ['released_before_raw_purge'] })).toEqual([
      'released_before_raw_purge'
    ])
    expect(() => parseWorkflowViolations({ violations: [1] })).toThrow(WorkflowContractError)
  })
})
