import { isAxiosError } from 'axios'
import axiosInstance, { r, silentRequestConfig } from '@/api/axiosInstance'
import { endpoints, type Id } from '@/types/api/endpoints'
import { isWorkflowNumber, isWorkflowToken } from './workflowValidation'
import { workflowTokens, type WorkflowToken } from './mediaWorkflowTokens'

export const PRIVACY_STAGES = workflowTokens.privacy
export const ANNOTATION_STAGES = workflowTokens.annotation
export const RELEASE_STAGES = workflowTokens.release
export const WORKFLOW_EVENTS = workflowTokens.allowedEvents

export type WorkflowKind = WorkflowToken<'kind'>
export type PrivacyStage = WorkflowToken<'privacy'>
export type AnnotationStage = WorkflowToken<'annotation'>
export type ReleaseStage = WorkflowToken<'release'>
export type WorkflowEvent = WorkflowToken<'allowedEvents'>

export interface WorkflowItem {
  kind: WorkflowKind
  recordId: number
  version: number
  source: WorkflowToken<'source'>
  privacy: PrivacyStage
  annotation: AnnotationStage
  release: ReleaseStage
  // Read-only information: the API does not yet say which events a person may trigger.
  allowedEvents: WorkflowEvent[]
}

export class WorkflowContractError extends Error {}

/** The item's persisted facts are inconsistent (HTTP 409); no state is shown. */
export class WorkflowInvariantError extends Error {
  constructor(readonly violations: string[]) {
    super('Workflow facts are inconsistent')
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function token<Field extends keyof typeof workflowTokens>(
  value: unknown,
  field: Field
): WorkflowToken<Field> {
  if (!isWorkflowToken(field, value)) {
    throw new WorkflowContractError(`Unknown workflow token for ${field}`)
  }
  return value
}

function count(value: unknown, field: string): number {
  if (!isWorkflowNumber(value)) {
    throw new WorkflowContractError(`Invalid workflow number for ${field}`)
  }
  return value
}

export function parseWorkflowItem(data: unknown): WorkflowItem {
  if (!isRecord(data) || !Array.isArray(data.allowedEvents)) {
    throw new WorkflowContractError('Workflow item response is malformed')
  }
  return {
    kind: token(data.kind, 'kind'),
    recordId: count(data.recordId, 'recordId'),
    version: count(data.version, 'version'),
    source: token(data.source, 'source'),
    privacy: token(data.privacy, 'privacy'),
    annotation: token(data.annotation, 'annotation'),
    release: token(data.release, 'release'),
    allowedEvents: data.allowedEvents.map((event: unknown) =>
      token(event, 'allowedEvents')
    )
  }
}

export function parseWorkflowViolations(data: unknown): string[] {
  if (!isRecord(data) || !Array.isArray(data.violations)) {
    throw new WorkflowContractError('Workflow conflict response is malformed')
  }
  return data.violations.map((violation: unknown) => {
    if (typeof violation !== 'string') {
      throw new WorkflowContractError('Workflow violation is malformed')
    }
    return violation
  })
}

export async function fetchWorkflowItem(
  kind: WorkflowKind,
  id: Id,
  signal?: AbortSignal
): Promise<WorkflowItem> {
  const path =
    kind === 'video' ? endpoints.mediaWorkflow.video(id) : endpoints.mediaWorkflow.report(id)
  try {
    const { data } = await axiosInstance.get<unknown>(
      r(path),
      silentRequestConfig({ signal, timeout: 15000 })
    )
    return parseWorkflowItem(data)
  } catch (error) {
    if (isAxiosError(error) && error.response?.status === 409) {
      throw new WorkflowInvariantError(parseWorkflowViolations(error.response.data))
    }
    throw error
  }
}
