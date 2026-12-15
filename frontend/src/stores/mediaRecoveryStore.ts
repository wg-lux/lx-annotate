import { isAxiosError } from 'axios'
import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import {
  mediaRecoveryApi,
  type RecoveryDecision,
  type RecoveryRun,
  type RecoveryRunSummary
} from '@/api/mediaRecoveryApi'
import { useAuthKcStore } from '@/stores/auth_kc'

export const useMediaRecoveryStore = defineStore('mediaRecovery', () => {
  const auth = useAuthKcStore()
  const runs = ref<RecoveryRunSummary[]>([])
  const run = ref<RecoveryRun | null>(null)
  const selectedId = ref<string | null>(null)
  const pending = ref(false)
  const error = ref('')
  let generation = 0

  const canWrite = computed(() =>
    auth.roles.some((role) => role === 'maintenance:write' || role === 'admin')
  )
  const canRead = computed(() => canWrite.value || auth.roles.includes('maintenance:read'))

  watch([() => auth.user?.username, canRead], () => {
    ++generation
    runs.value = []
    run.value = null
    selectedId.value = null
    error.value = ''
  })

  function showError(reason: unknown): void {
    const status = isAxiosError(reason) ? reason.response?.status : undefined
    switch (status) {
      case 403:
        error.value = 'Für diese Aktion fehlt die Wartungsberechtigung.'
        return
      case 409:
        error.value =
          'Der Plan oder sein Zustand hat sich geändert. Prüfen Sie den aktuellen Stand.'
        return
      default:
        error.value = 'Die Anfrage zur Medienwiederherstellung ist fehlgeschlagen.'
    }
  }

  async function loadRun(id: string): Promise<void> {
    const request = ++generation
    const detail = await mediaRecoveryApi.getRun(id)
    if (request === generation && selectedId.value === id) run.value = detail
  }

  async function selectRun(id: string): Promise<void> {
    if (!canRead.value || pending.value) return
    selectedId.value = id
    run.value = null
    try {
      await loadRun(id)
    } catch (reason) {
      showError(reason)
    }
  }

  async function refresh(): Promise<void> {
    if (!canRead.value || pending.value) return
    const request = generation
    const summaries = await mediaRecoveryApi.listRuns()
    if (request !== generation) return
    runs.value = summaries
    if (selectedId.value) await loadRun(selectedId.value)
  }

  async function mutate(action: () => Promise<void>): Promise<void> {
    if (!canWrite.value || pending.value) return
    ++generation
    pending.value = true
    error.value = ''
    try {
      await action()
    } catch (reason) {
      showError(reason)
    } finally {
      pending.value = false
    }
    try {
      await refresh()
    } catch (reason) {
      if (!error.value) showError(reason)
    }
  }

  async function start(videoIds: readonly number[]): Promise<void> {
    await mutate(async () => {
      const request = generation
      const created = await mediaRecoveryApi.startRun(videoIds)
      if (request !== generation) return
      selectedId.value = created.id
      run.value = null
    })
  }

  async function apply(target: RecoveryRun, decisions: RecoveryDecision[]): Promise<void> {
    if (
      target.status !== 'awaiting_decision' ||
      !target.planDigest ||
      target.id !== run.value?.id ||
      target.stateVersion !== run.value.stateVersion
    )
      return
    const digest = target.planDigest
    await mutate(async () => {
      const request = generation
      const revision = decisions.length
        ? await mediaRecoveryApi.saveDecisions(target.id, target.stateVersion, decisions)
        : target
      if (request !== generation) return
      if (
        revision.id !== target.id ||
        revision.status !== 'awaiting_decision' ||
        revision.planDigest !== digest
      ) {
        error.value = 'Der Plan hat sich geändert. Prüfen Sie den aktuellen Stand.'
        return
      }
      await mediaRecoveryApi.applyRun(target.id, digest, revision.stateVersion)
    })
  }

  async function cancel(id: string): Promise<void> {
    await mutate(() => mediaRecoveryApi.cancelRun(id))
  }

  return {
    runs,
    run,
    pending,
    error,
    canRead,
    canWrite,
    showError,
    selectRun,
    refresh,
    start,
    apply,
    cancel
  }
})
