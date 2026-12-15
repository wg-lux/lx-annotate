import { describe, expect, it } from 'vitest'

import { workflowTokens } from '../mediaWorkflowTokens'
import { isWorkflowNumber, isWorkflowToken } from '../workflowValidation'

describe('workflow validation adapter', () => {
  it('accepts every token from the matching shared vocabulary field', () => {
    for (const field of Object.keys(workflowTokens) as Array<keyof typeof workflowTokens>) {
      for (const token of workflowTokens[field]) {
        expect(isWorkflowToken(field, token)).toBe(true)
      }
    }
  })

  it('rejects untrusted values without coercion', () => {
    const untrustedValues: unknown[] = [
      null,
      undefined,
      1,
      true,
      {},
      ['validated'],
      () => 'validated'
    ]

    for (const value of untrustedValues) {
      expect(isWorkflowToken('privacy', value)).toBe(false)
    }
  })

  it('requires exact ASCII tokens from the selected field', () => {
    expect(isWorkflowToken('privacy', 'not_available')).toBe(false)
    expect(isWorkflowToken('privacy', 'validated')).toBe(true)
    expect(isWorkflowToken('privacy', 'validatéd')).toBe(false)
    expect(isWorkflowToken('privacy', 'validat\u{165}d')).toBe(false)
    expect(isWorkflowToken('privacy', 'validated\0')).toBe(false)
  })

  it('accepts tokens at the length limit and rejects overlong values', () => {
    expect(isWorkflowToken('privacy', '12345678901234567890123456789012')).toBe(false)
    expect(isWorkflowToken('privacy', '123456789012345678901234567890123')).toBe(false)
    expect(isWorkflowToken('privacy', 'validated'.padEnd(32, 'x'))).toBe(false)
    expect(isWorkflowToken('privacy', 'validated'.padEnd(33, 'x'))).toBe(false)
  })

  it.each([null, undefined, '0', 0.5, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects malformed workflow number %s',
    (value) => {
      expect(isWorkflowNumber(value)).toBe(false)
    }
  )

  it.each([0, -0, 1, Number.MAX_SAFE_INTEGER])(
    'accepts finite non-negative integer workflow number %s',
    (value) => {
      expect(isWorkflowNumber(value)).toBe(true)
    }
  )
})
