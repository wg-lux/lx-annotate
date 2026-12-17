import { computed, ref } from 'vue'

import {
  extractFindingId,
  getFindingDisplayName,
  type Finding,
  type PatientFindingRow
} from '@/api/findings.contract'
import { findingsApi, type FindingsCatalogContext } from '@/api/findingsApi'
import { usePatientFindingStore } from '@/stores/patientFindingStore'
import { createRuntimeLogger } from '@/utils/runtimeLogger'

const logger = createRuntimeLogger('finding-selectors')

type PatientFindingLike = Partial<PatientFindingRow> & {
  patientExamination?: number
  patient_examination?: number
  isActive?: boolean
  is_active?: boolean
}

const isActivePatientFinding = (row: PatientFindingLike): boolean =>
  row.isActive !== false && row.is_active !== false

const getPatientExaminationIdFromRow = (row: PatientFindingLike): number | null => {
  const candidate = row.patientExamination ?? row.patient_examination
  return typeof candidate === 'number' && Number.isFinite(candidate) ? candidate : null
}

export function useFindingSelectors() {
  const patientFindingStore = usePatientFindingStore()
  const findings = ref<Finding[]>([])
  const catalogFindings = computed<readonly Finding[]>(() => findings.value)
  const findingsById = computed(() => new Map(findings.value.map((row) => [row.id, row])))
  const catalogLoading = ref(false)
  const loading = computed(() => catalogLoading.value || patientFindingStore.loading)
  const attachedIds = new Map<number, number[]>()
  let loadedKey: string | null = null
  let generation = 0
  const current = (request: number) => request === generation

  const ensureCatalogLoaded = async (
    examinationId: number | null | undefined,
    context?: FindingsCatalogContext
  ): Promise<readonly Finding[]> => {
    const key = examinationId ? findingCatalogContextKey(examinationId, context) : null
    if (key && key === loadedKey) return findings.value

    const request = ++generation
    loadedKey = null
    findings.value = []
    catalogLoading.value = Boolean(examinationId)
    if (!examinationId) return []
    try {
      const rows = await findingsApi.getExaminationFindings(examinationId, context)
      if (!current(request)) return []
      findings.value = rows
      loadedKey = key
      return rows
    } catch (error: unknown) {
      if (!current(request)) return []
      logger.error('catalog-load-failed', error)
      throw error
    } finally {
      if (current(request)) catalogLoading.value = false
    }
  }

  const ensurePatientFindingsLoaded = async (
    patientExaminationId: number | null | undefined
  ): Promise<readonly PatientFindingLike[]> => {
    if (!patientExaminationId) {
      return []
    }
    await patientFindingStore.fetchPatientFindings(patientExaminationId)
    return patientFindingStore.patientFindings as PatientFindingLike[]
  }

  const getFindingById = (findingId: number): Finding | undefined =>
    findingsById.value.get(findingId)

  const getFindingNameById = (findingId: number, fallbackName?: string): string => {
    if (fallbackName) {
      return fallbackName
    }
    return getFindingDisplayName(
      getFindingById(findingId) ?? { id: findingId, name: `Befund ${String(findingId)}` }
    )
  }

  const getAttachedFindingIds = (patientExaminationId: number | null | undefined): number[] => {
    if (!patientExaminationId) {
      return []
    }

    const rows = (patientFindingStore.patientFindings as PatientFindingLike[]).filter(
      (row) =>
        isActivePatientFinding(row) && getPatientExaminationIdFromRow(row) === patientExaminationId
    )

    const ids = rows
      .map((row) => extractFindingId(row.finding))
      .filter((findingId): findingId is number => findingId !== null)

    if (ids.length > 0) {
      attachedIds.set(patientExaminationId, Array.from(new Set(ids)))
      return ids
    }

    return attachedIds.get(patientExaminationId) ?? []
  }

  const isFindingAttached = (
    patientExaminationId: number | null | undefined,
    findingId: number
  ): boolean => getAttachedFindingIds(patientExaminationId).includes(findingId)

  return {
    catalogFindings,
    loading,
    ensureCatalogLoaded,
    ensurePatientFindingsLoaded,
    getFindingById,
    getFindingNameById,
    getAttachedFindingIds,
    isFindingAttached
  }
}

function findingCatalogContextKey(examinationId: number, context?: FindingsCatalogContext): string {
  if (!context) {
    return String(examinationId)
  }
  return [
    examinationId,
    context.moduleName,
    context.moduleVersion,
    context.patientExaminationId ?? ''
  ].join('@@')
}
