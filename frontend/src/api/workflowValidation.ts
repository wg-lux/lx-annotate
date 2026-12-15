import { instantiateRustWasm } from '@/utils/instantiateRustWasm'
import encodedWasm from 'virtual:media-workflow-wasm'
import { workflowTokens, type WorkflowToken } from './mediaWorkflowTokens'

type TokenWords = [number, number, number, number, number, number, number, number]

interface WorkflowWasm {
  is_workflow_token(field: number, length: number, ...words: TokenWords): number
  is_workflow_number(value: number): number
}

const tokenFields = Object.keys(workflowTokens)
let workflowWasm: WorkflowWasm | undefined

function validator(): WorkflowWasm {
  workflowWasm ??= instantiateRustWasm(encodedWasm) as unknown as WorkflowWasm
  return workflowWasm
}

// Pack four ASCII code units in a little-endian word. The high bit flags non-ASCII input,
// and bitwise conversion zero-pads positions past the end of the string.
function tokenWord(value: string, offset: number): number {
  const first = value.charCodeAt(offset) | 0
  const second = value.charCodeAt(offset + 1) | 0
  const third = value.charCodeAt(offset + 2) | 0
  const fourth = value.charCodeAt(offset + 3) | 0
  if ((first | second | third | fourth) > 0x7f) return -1
  return first | (second << 8) | (third << 16) | (fourth << 24)
}

function matchesWorkflowToken(field: number, value: string): boolean {
  const length = value.length
  const word0 = tokenWord(value, 0)
  const word1 = length > 4 ? tokenWord(value, 4) : 0
  const word2 = length > 8 ? tokenWord(value, 8) : 0
  const word3 = length > 12 ? tokenWord(value, 12) : 0
  const word4 = length > 16 ? tokenWord(value, 16) : 0
  const word5 = length > 20 ? tokenWord(value, 20) : 0
  const word6 = length > 24 ? tokenWord(value, 24) : 0
  const word7 = length > 28 ? tokenWord(value, 28) : 0
  if ((word0 | word1 | word2 | word3 | word4 | word5 | word6 | word7) < 0) return false
  return validator().is_workflow_token(
    field, length, word0, word1, word2, word3, word4, word5, word6, word7
  ) !== 0
}

export function isWorkflowToken<Field extends keyof typeof workflowTokens>(
  field: Field,
  value: unknown
): value is WorkflowToken<Field> {
  return typeof value === 'string' &&
    value.length <= 32 &&
    matchesWorkflowToken(tokenFields.indexOf(field), value)
}

export function isWorkflowNumber(value: unknown): value is number {
  return typeof value === 'number' && validator().is_workflow_number(value) !== 0
}
