import axiosInstance, { endoregApi, silentRequestConfig } from '@/api/axiosInstance'
import { endpoints } from '@/types/api/endpoints'
import { media_file_name } from '@/utils/patientIdentity'

export type RecoveryRunStatus =
  | 'planning_queued'
  | 'planning'
  | 'awaiting_decision'
  | 'apply_queued'
  | 'applying'
  | 'completed'
  | 'completed_with_blocks'
  | 'failed'
  | 'cancelled'

export type RecoveryItemStatus =
  'planned' | 'decided' | 'applying' | 'applied' | 'deferred' | 'blocked' | 'drifted' | 'failed'

export type RecoveryAction =
  | 'none_required'
  | 'blocked'
  | 'quarantine'
  | 'route_to_generation_cleanup'
  | 'keep_and_retain'
  | 'offer_identity_preserving_revalidation'
  | 'delete_record'
  | 'queue_reprocessing_from_raw'
  | 'mark_lost'
  | 'repair_integrity'

export interface RecoveryItem {
  id: string
  videoId: number
  finding: string
  options: { action: RecoveryAction; consequences: string[] }[]
  evidence: { inventoryId?: number | null; blocker?: string | null }
  status: RecoveryItemStatus
  decision: RecoveryAction | null
}

export interface RecoveryRunSummary {
  id: string
  status: RecoveryRunStatus
  stateVersion: number
  planDigest: string | null
  createdAt: string
  updatedAt: string
}

export interface RecoveryRun extends RecoveryRunSummary {
  items: RecoveryItem[]
}

export interface RecoveryDecision {
  item_id: string
  action: RecoveryAction
}

export interface RecoveryQuarantineItem {
  id: string
  videoId: number | null
  finding: 'inventory_orphan_transient'
  sizeBytes: number
  quarantinedAt: string
  actorId: number | null
}

export interface RecoveryQuarantinePage {
  items: RecoveryQuarantineItem[]
  totalCount: number | null
}

export interface RecoveryPurgeResult {
  purgedIds: string[]
  blocked: { itemId: string; code: 'file_changed' | 'not_found' | 'storage_unavailable' }[]
}

const paths = endpoints.mediaRecovery
const quiet = silentRequestConfig()

export const mediaRecoveryApi = {
  async listRuns(): Promise<RecoveryRunSummary[]> {
    const response = await axiosInstance.get<{ runs: RecoveryRunSummary[] }>(
      endoregApi(paths.runs),
      quiet
    )
    return response.data.runs
  },
  async getRun(id: string): Promise<RecoveryRun> {
    const response = await axiosInstance.get<RecoveryRun>(endoregApi(paths.run(id)), quiet)
    return response.data
  },
  async startRun(videoIds: readonly number[]): Promise<RecoveryRunSummary> {
    const response = await axiosInstance.post<RecoveryRunSummary>(
      endoregApi(paths.runs),
      videoIds.length ? { video_ids: videoIds } : { all_centers_in_scope: true },
      quiet
    )
    return response.data
  },
  async saveDecisions(
    id: string,
    stateVersion: number,
    decisions: RecoveryDecision[]
  ): Promise<RecoveryRunSummary> {
    const response = await axiosInstance.post<RecoveryRunSummary>(
      endoregApi(paths.decisions(id)),
      { decisions, state_version: stateVersion },
      quiet
    )
    return response.data
  },
  async applyRun(id: string, planDigest: string, stateVersion: number): Promise<void> {
    await axiosInstance.post(
      endoregApi(paths.apply(id)),
      { plan_digest: planDigest, state_version: stateVersion },
      quiet
    )
  },
  async cancelRun(id: string): Promise<void> {
    await axiosInstance.post(endoregApi(paths.cancel(id)), {}, quiet)
  },
  async localVideoDeletionLabel(
    videoId: number,
    fallback?: string,
    signal?: AbortSignal
  ): Promise<string> {
    try {
      const { data } = await axiosInstance.get<{ originalFilename: string | null }>(
        endoregApi(paths.displayLabel(videoId)),
        silentRequestConfig({ timeout: 5000, signal })
      )
      if (data.originalFilename) return media_file_name(data.originalFilename, 'video', videoId)
    } catch {
      // The authorized name is optional. The ordinary video label remains visible.
    }
    return media_file_name(fallback, 'video', videoId)
  },
  async dismissNotice(videoId: number, kind?: 'raw_reimport'): Promise<void> {
    await axiosInstance.post(endoregApi(paths.dismissNotice(videoId)), kind ? { kind } : {}, quiet)
  },
  async listQuarantine(offset: number, signal: AbortSignal): Promise<RecoveryQuarantinePage> {
    const response = await axiosInstance.get<RecoveryQuarantinePage>(
      endoregApi(paths.quarantine),
      silentRequestConfig({ params: { limit: 50, offset }, signal })
    )
    return response.data
  },
  async purgeQuarantine(ids: string[]): Promise<RecoveryPurgeResult> {
    const response = await axiosInstance.post<RecoveryPurgeResult>(
      endoregApi(paths.purgeQuarantine),
      { entry_ids: ids },
      quiet
    )
    return response.data
  }
}
