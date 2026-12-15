<template>
  <main class="container-fluid py-4">
    <h1>Annotationsdashboard</h1>
    <nav
      class="d-flex flex-wrap gap-3 mb-3"
      aria-label="Annotationsworkflows"
    >
      <RouterLink to="/video-untersuchung">Segmente annotieren</RouterLink>
      <RouterLink to="/frame-annotation">Frames beurteilen</RouterLink>
      <RouterLink to="/ai-dataset-settings">Datensätze verwalten</RouterLink>
      <RouterLink to="/studies">Studienkohorte öffnen</RouterLink>
      <RouterLink to="/administration">Hub verwalten</RouterLink>
    </nav>
    <button
      type="button"
      class="btn btn-outline-primary"
      data-test="refresh-operational-state"
      :disabled="loading"
      @click="refreshAll"
    >
      Status aktualisieren
    </button>
    <p class="my-3" role="status" data-test="audit-integrity">
      <strong>Audit-Protokoll</strong> ·
      <span v-if="audit === undefined">Status wird geladen…</span>
      <span v-else-if="audit === null" class="text-danger">Status nicht verfügbar</span>
      <template v-else>
        <span :class="audit.status === 'verified' ? 'text-success' : 'text-danger'">
          {{ auditLabels[audit.status] }}
        </span>
        <span v-if="audit.source === 'stale'"> (Prüfung veraltet)</span>
        <span v-else-if="audit.source === 'head_changed'"> (neue Einträge)</span>
        <time v-if="audit.checkedAt" :datetime="audit.checkedAt">
          · {{ new Date(audit.checkedAt).toLocaleString('de-DE') }}
        </time>
      </template>
    </p>
    <nav
      v-if="comparisons && comparisons.pages > 1"
      aria-label="Vergleichsseiten"
      class="d-flex gap-3"
    >
      <button
        :disabled="loading || page <= 1"
        @click="changePage(page - 1)"
      >
        Zurück
      </button>
      Seite {{ page }} von {{ comparisons.pages }}
      <button
        :disabled="loading || page >= comparisons.pages"
        @click="changePage(page + 1)"
      >
        Weiter
      </button>
    </nav>
    <AnalyticsFrame
      :key="selection.study?.id ?? 0"
      title="Annotationsdashboard"
      view="dashboard"
      :report="{
        datasets,
        cohort,
        hub,
        comparisons,
        selectedStudy: selection.study?.name,
        studyResult
      }"
    />
  </main>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch, type ShallowRef } from 'vue'
import AnalyticsFrame from '@/components/AnalyticsFrame.vue'
import axios, { r } from '@/api/axiosInstance'
import { fetchAiDatasetOptions } from '@/api/aiDatasetApi'
import { fetchStudyCohortPreview } from '@/api/studyApi'
import { useStudySelectionStore } from '@/stores/studySelectionStore'
import { fetchStudyStatistics } from '@/api/studyCohortApi'
import { fetchAdministrationOverview, fetchAuditIntegrity, type AuditIntegrity } from '@/api/administrationApi'
import type { components } from '@/types/generated/endoreg-api'

const selection = useStudySelectionStore()
const studyRefresh = ref(0)

const studyResult = shallowRef<ReturnType<typeof selection.recentSummary> | null>()
watch(
  [() => selection.study, studyRefresh],
  async ([study], _, onCleanup) => {
    studyResult.value = selection.recentSummary()
    if (!study || studyResult.value) return
    const controller = new AbortController()
    onCleanup(() => {
      controller.abort()
    })
    try {
      const result = await fetchStudyStatistics(study.id, controller.signal)
      if (!controller.signal.aborted) studyResult.value = selection.recordResult(result)
    } catch {
      if (!controller.signal.aborted) studyResult.value = null
    }
  },
  { immediate: true, flush: 'sync' }
)

// Undefined is loading, null is a rejected source, and an empty result is valid.
const datasets = shallowRef<Awaited<ReturnType<typeof fetchAiDatasetOptions>> | null>()
const cohort = shallowRef<Awaited<ReturnType<typeof fetchStudyCohortPreview>>['summary'] | null>()
const hub = shallowRef<
  Awaited<ReturnType<typeof fetchAdministrationOverview>>['hubHealth'] | null
>()
const comparisons = shallowRef<components['schemas']['ComparisonPage'] | null>()
const audit = shallowRef<AuditIntegrity | null>()
const loading = computed(() =>
  [datasets, cohort, hub, comparisons, audit].some((source) => source.value === undefined)
)
const page = ref(1)
const auditLabels = {
  verified: 'Integrität bestätigt',
  failed: 'Integritätsprüfung fehlgeschlagen',
  error: 'Prüffehler',
  unknown: 'Integrität unbestätigt'
}
const requests = new AbortController()
let auditTimer: number | undefined
async function refreshAudit() {
  window.clearTimeout(auditTimer)
  await load(audit, fetchAuditIntegrity(requests.signal))
  if (!requests.signal.aborted) auditTimer = window.setTimeout(() => { void refreshAudit() }, 60_000)
}
onBeforeUnmount(() => {
  window.clearTimeout(auditTimer)
  requests.abort()
})

async function readComparisons(target: number) {
  const { data } = await axios.get<components['schemas']['ComparisonPage']>(
    r('media/annotations/comparisons/'),
    { params: { page: target }, signal: requests.signal }
  )
  if (
    !Number.isSafeInteger(data.total) ||
    data.total < 0 ||
    !Array.isArray(data.results) ||
    data.results.some((video) => !Array.isArray(video.predictions))
  ) {
    throw new Error('Invalid comparison response')
  }
  return data
}

async function load<T>(source: ShallowRef<T | null | undefined>, request: Promise<T>) {
  source.value = undefined
  try {
    source.value = await request
  } catch {
    source.value = null
  }
}

async function changePage(target: number) {
  await load(comparisons, readComparisons(target))
  if (comparisons.value) page.value = comparisons.value.page
}

async function refresh() {
  await Promise.all([
    load(datasets, fetchAiDatasetOptions({ signal: requests.signal })),
    load(
      cohort,
      fetchStudyCohortPreview({ limit: 1 }, requests.signal).then((preview) => preview.summary)
    ),
    load(
      hub,
      fetchAdministrationOverview(requests.signal).then((overview) => overview.hubHealth)
    ),
    refreshAudit(),
    changePage(page.value)
  ])
}

async function refreshAll() {
  selection.clearResult()
  studyRefresh.value++
  await refresh()
}

onMounted(refresh)
</script>
