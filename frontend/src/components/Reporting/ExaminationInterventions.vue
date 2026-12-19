<template>
  <div class="mb-3">
    <IndicationsEditor
      v-if="withIndications"
      class="mb-3"
      :rows="flow.indications"
      :indication-options="indications"
      :options-loading="loading"
      :options-error="indicationError"
      @update-row="
        (index, patch) => {
          flow.updateIndicationRow(index, patch)
          emit('change')
        }
      "
      @add-row="flow.addIndicationRow()"
      @remove-row="
        (index) => {
          flow.removeIndicationRow(index)
          emit('change')
        }
      "
      @refresh-options="revision++"
    />
    <section
      class="concept-panel"
      data-concept-kind="intervention"
    >
      <h6>Durchgeführte Interventionen</h6>
      <p class="small text-muted">Unabhängig von einem Befund erfassen.</p>
      <div
        v-if="error"
        class="alert alert-warning"
        role="alert"
      >
        {{ error }}
        <button
          class="btn btn-sm btn-outline-secondary"
          type="button"
          @click="revision++"
        >
          Erneut laden
        </button>
      </div>
      <div
        v-for="name in names"
        :key="name"
        class="mb-2"
      >
        <label>
          <input
            type="checkbox"
            class="me-2"
            :value="name"
            :checked="selected.includes(name)"
            :disabled="disabled || loading || !flow.currentRuntimeDraft || interventions.linked.has(name)"
            @change="toggle(name, ($event.target as HTMLInputElement).checked)"
          />
          {{ label(name) }}
          <small v-if="interventions.linked.has(name)" class="text-muted">
            · Am Befund erfasst
          </small>
          <small
            v-if="linked.has(name)"
            class="text-muted"
          >
            · Passend zur Indikation</small
          >
        </label>
        <div
          v-if="selected.includes(name) && options.get(name)?.findings.length"
          class="small ms-3"
        >
          Passende Befunde
          <template
            v-for="finding in options.get(name)?.findings"
            :key="finding"
          >
            <slot
              name="finding"
              :finding="finding"
              :intervention="name"
            >
              · {{ findingLabel(finding) }}</slot
            >
          </template>
        </div>
      </div>
      <p
        v-if="loading"
        role="status"
      >
        Interventionen werden geladen…
      </p>
      <p
        v-else-if="!names.length && !error"
        class="text-muted"
      >
        Keine Interventionen für diese Untersuchung hinterlegt.
      </p>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import axiosInstance, { dtypesApi } from '@/api/axiosInstance'
import { useTerminologyStore } from '@/stores/terminologyStore'
import { useReportingFlowStore } from '@/stores/reportingFlowStore'
import { useReportingKnowledgeBase } from '@/views/reporting/useReportingKnowledgeBase'
import { examinationInterventions } from '@/views/reporting/reportingInterventionContract'
import { isInterventionList, isRecord } from '@/views/reporting/reportingRuntimeContract'
import {
  normalizeReportingIndicationOptions,
  type ReportingIndicationOption
} from '@/views/reporting/reportingIndicationContract'
import { reportingApiErrorMessage } from '@/views/reporting/reportingError'
import IndicationsEditor from './IndicationsEditor.vue'

const props = defineProps<{
  examinationId: number
  findingLabel: (name: string) => string
  withIndications?: boolean
  disabled?: boolean
}>()
const emit = defineEmits<{ change: [] }>()
const flow = useReportingFlowStore()
const terminology = useTerminologyStore()
const { getCatalogContext } = useReportingKnowledgeBase()
const revision = ref(0)
const loading = ref(false)
const error = ref('')
const indicationError = ref('')
const indications = ref<ReportingIndicationOption[]>([])
type Option = { findings: string[]; causedFindings?: string[]; nameDe?: string; nameEn?: string }
const options = shallowRef(new Map<string, Option>())
const interventions = computed(() => examinationInterventions(flow.currentRuntimeDraft?.payload))
const selected = computed(() => interventions.value.names ?? [])
const linked = computed(() => {
  const ids = new Set(flow.indications.map((row) => row.examinationIndicationId))
  return new Set(
    indications.value.filter((row) => ids.has(row.id)).flatMap((row) => row.interventionNames ?? [])
  )
})
const names = computed(() => [...new Set([...options.value.keys(), ...selected.value])])

defineExpose({
  causedFindings: (name: string) => options.value.get(name)?.causedFindings ?? []
})

function label(name: string) {
  const item = options.value.get(name)
  return (flow.selectedReportLanguage === 'en' ? item?.nameEn : item?.nameDe) || name
}

function toggle(name: string, checked: boolean) {
  const next = new Set(flow.currentRuntimeDraft?.payload.patientInterventions)
  if (checked) next.add(name)
  else next.delete(name)
  flow.setPatientInterventions([...next])
  emit('change')
}

function parseOption(row: unknown): Option & { name: string } {
  if (
    !isRecord(row) ||
    typeof row.name !== 'string' ||
    !row.name.trim() ||
    !isInterventionList(row.findings) ||
    (row.causedFindings !== undefined && !isInterventionList(row.causedFindings))
  ) {
    throw new TypeError('Ungültiger Interventionseintrag.')
  }
  return {
    name: row.name,
    findings: row.findings,
    causedFindings: row.causedFindings,
    nameDe: typeof row.nameDe === 'string' ? row.nameDe : undefined,
    nameEn: typeof row.nameEn === 'string' ? row.nameEn : undefined
  }
}

function parseOptions(data: unknown) {
  if (!Array.isArray(data)) throw new TypeError('Ungültiger Interventionskatalog.')
  const result = new Map<string, Option>()
  for (const row of data as unknown[]) {
    const option = parseOption(row)
    if (result.has(option.name)) throw new TypeError('Doppelter Interventionseintrag.')
    result.set(option.name, option)
  }
  return result
}

watch(
  [
    () => props.examinationId,
    () => terminology.activeBundleKey,
    () => flow.patientExaminationId,
    () => flow.currentRuntimeDraft?.payload.knowledgeBaseModule,
    () => flow.currentRuntimeDraft?.payload.knowledgeBaseVersion,
    revision
  ],
  async ([examId], _, onCleanup) => {
    const controller = new AbortController()
    onCleanup(() => {
      controller.abort()
    })
    options.value = new Map()
    indications.value = []
    indicationError.value = ''
    error.value = ''
    loading.value = true
    try {
      const kb = getCatalogContext()
      if (!kb) throw new Error('Keine aktive Terminologie verfügbar.')
      const params = {
        module_name: kb.moduleName,
        module_version: kb.moduleVersion,
        patient_examination_id: kb.patientExaminationId
      }
      const load = (kind: string) =>
        axiosInstance.get<unknown>(dtypesApi(`examinations/${String(examId)}/${kind}/`), {
          params,
          signal: controller.signal
        })
      const [interventions, reasons] = await Promise.allSettled([
        load('interventions'),
        props.withIndications ? load('indications') : undefined
      ])
      if (controller.signal.aborted) return
      if (reasons.status === 'rejected')
        indicationError.value = 'Indikationen konnten nicht geladen werden.'
      else if (reasons.value)
        indications.value = normalizeReportingIndicationOptions([reasons.value.data])
      if (interventions.status === 'rejected') throw interventions.reason
      options.value = parseOptions(interventions.value.data)
    } catch (cause) {
      if (!controller.signal.aborted)
        error.value = reportingApiErrorMessage(
          cause,
          'Interventionen konnten nicht geladen werden.'
        )
    } finally {
      if (!controller.signal.aborted) loading.value = false
    }
  },
  { immediate: true }
)
</script>
