<template>
  <div class="d-flex flex-column gap-3">
    <div class="card shadow-sm">
      <div class="card-header d-flex justify-content-between align-items-center">
        <div>
          <h5 class="mb-0">Abgeschlossener Bericht</h5>
          <small class="text-muted">Bericht prüfen, als PDF öffnen oder herunterladen.</small>
        </div>
        <button
          class="btn btn-outline-secondary btn-sm"
          :disabled="loading"
          @click="loadLatestFinalizedState"
        >
          Aktualisieren
        </button>
      </div>
      <div class="card-body">
        <div
          v-if="errorMessage"
          class="alert alert-danger py-2"
        >
          {{ errorMessage }}
        </div>
        <div
          v-if="latestReport"
          class="alert alert-success py-2"
        >
          Der abgeschlossene Bericht wurde geladen.
        </div>

        <div
          v-if="loading"
          class="text-muted"
        >
          Lade Abschlussdaten …
        </div>
        <div
          v-else-if="!latestReport && !errorMessage"
          class="alert alert-info mb-0"
        >
          Für diese Patientenuntersuchung liegt noch kein abgeschlossener Bericht vor.
        </div>
        <template v-else-if="latestReport">
          <div class="row g-3 mb-3">
            <div class="col-md-3">
              <div class="small text-muted">Status</div>
              <div>
                <span
                  class="badge"
                  :class="statusClass"
                  >{{ reportStatusLabel(latestReport.status) }}</span
                >
              </div>
            </div>
            <div class="col-md-3">
              <div class="small text-muted">Version</div>
              <div>{{ reportVersionLabel(latestReport.version) }}</div>
            </div>
            <div class="col-md-3">
              <div class="small text-muted">Aktualisiert</div>
              <div>
                {{ formatGermanReportTimestamp(latestReport.updatedAt || latestReport.createdAt) }}
              </div>
            </div>
          </div>

          <div class="d-flex flex-wrap gap-2">
            <a
              v-if="pdfViewUrl"
              class="btn btn-outline-dark btn-sm"
              :href="pdfViewUrl"
              target="_blank"
              rel="noopener"
            >
              PDF öffnen
            </a>
            <a
              v-if="pdfDownloadUrl"
              class="btn btn-outline-primary btn-sm"
              :href="pdfDownloadUrl"
              target="_blank"
              rel="noopener"
            >
              PDF herunterladen
            </a>
            <a
              v-if="patientTimelineUrl"
              class="btn btn-outline-secondary btn-sm"
              :href="patientTimelineUrl"
              target="_blank"
              rel="noopener"
            >
              Patienten-Timeline
            </a>
          </div>

          <div
            v-if="!pdfViewUrl && !pdfDownloadUrl && !patientTimelineUrl"
            class="alert alert-warning mt-3 mb-0"
          >
            Es sind noch keine Artefakt-Links verfügbar.
          </div>
          <details
            class="mt-3 small text-muted"
            data-testid="finalized-technical-details"
          >
            <summary>Technische Angaben</summary>
            <div class="mt-2">Berichtsreferenz: {{ latestReport.id }}</div>
            <div>Untersuchungsreferenz: {{ patientExaminationId ?? 'nicht verfügbar' }}</div>
            <div>Dokumenttyp: {{ reportDocumentType || 'nicht verfügbar' }}</div>
          </details>
        </template>
      </div>
    </div>

    <div class="alert alert-secondary mb-0">
      Änderungen können über „Befunde“ im Reporting-Ablauf vorgenommen werden.
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch, onMounted } from 'vue'
import { useStudyVocabularyStore } from '@/stores/studyVocabularyStore'
import { useRoute } from 'vue-router'
import axiosInstance, { endoregApi } from '@/api/axiosInstance'
import { useReportingFlowStore } from '@/stores/reportingFlowStore'
import { endpoints } from '@/types/api/endpoints'
import { buildPdfStreamUrl } from '@/utils/mediaUrls'
import { reportingApiErrorMessage } from './reportingError'
import { parseReportListPayload, type ReportListRow } from './reportListPayload'
import {
  formatGermanReportTimestamp,
  reportStatusBadgeClass,
  reportStatusLabel,
  reportVersionLabel
} from './reportingPresentation'

type ReportDetailRow = {
  id: number
  status: string
  patientExaminationId: number
  documentType?: string | null
  document_type?: string | null
  persistedArtifacts?: {
    pdfViewUrl?: string | null
    pdfDownloadUrl?: string | null
    patientTimelineUrl?: string | null
    pdfId?: number | null
    documentType?: string | null
    document_type?: string | null
  } | null
  persistedPdfArtifactId?: number | null
}

const flow = useReportingFlowStore()
const vocabulary = useStudyVocabularyStore()
onMounted(() => { void vocabulary.load() })
const route = useRoute()

const loading = ref(false)
const errorMessage = ref<string | null>(null)

const latestReport = ref<ReportListRow | null>(null)
const latestReportDetail = ref<ReportDetailRow | null>(null)

const patientExaminationId = computed<number | null>(() => {
  const param = Number(route.params.patient_examination_id)
  if (Number.isFinite(param) && param > 0) {
    return param
  }
  return flow.patientExaminationId
})

const statusClass = computed(() => reportStatusBadgeClass(latestReport.value?.status))

const persistedArtifacts = computed(() => latestReportDetail.value?.persistedArtifacts || null)

function firstNonBlankString(values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) {
      return value
    }
  }
  return null
}

const reportDocumentType = computed<string | null>(() => {
  const type = firstNonBlankString([
    persistedArtifacts.value?.documentType,
    persistedArtifacts.value?.document_type,
    latestReportDetail.value?.documentType,
    latestReportDetail.value?.document_type
  ])
  return vocabulary.label('document_type', type, flow.selectedReportLanguage)
})

const fallbackPdfId = computed<number | null>(() => {
  if (typeof persistedArtifacts.value?.pdfId === 'number') {
    return persistedArtifacts.value.pdfId
  }
  if (typeof latestReportDetail.value?.persistedPdfArtifactId === 'number') {
    return latestReportDetail.value.persistedPdfArtifactId
  }
  return null
})

const pdfViewUrl = computed(() => {
  if (persistedArtifacts.value?.pdfViewUrl) {
    return persistedArtifacts.value.pdfViewUrl
  }
  if (fallbackPdfId.value) {
    return buildPdfStreamUrl(fallbackPdfId.value, 'raw')
  }
  return null
})

const pdfDownloadUrl = computed(() => {
  if (persistedArtifacts.value?.pdfDownloadUrl) {
    return persistedArtifacts.value.pdfDownloadUrl
  }
  if (fallbackPdfId.value) {
    return buildPdfStreamUrl(fallbackPdfId.value, 'raw', { download: 1 })
  }
  return null
})

function withPatientExaminationFilter(url: string): string {
  if (!patientExaminationId.value) {
    return url
  }
  if (url.includes('patient_examination_id=')) {
    return url
  }
  const separator = url.includes('?') ? '&' : '?'
  return `${url}${separator}patient_examination_id=${String(patientExaminationId.value)}`
}

const patientTimelineUrl = computed(() => {
  if (persistedArtifacts.value?.patientTimelineUrl) {
    return withPatientExaminationFilter(persistedArtifacts.value.patientTimelineUrl)
  }
  if (flow.selectedPatientId) {
    return withPatientExaminationFilter(
      endoregApi(endpoints.media.patientTimeline(flow.selectedPatientId))
    )
  }
  return null
})

function matchesFinalReport(
  detail: ReportDetailRow | null,
  reportId: number,
  examinationId: number
): detail is ReportDetailRow {
  return (
    detail?.id === reportId &&
    detail.patientExaminationId === examinationId &&
    detail.status === 'final'
  )
}

let loadGeneration = 0

async function loadLatestFinalizedState() {
  const generation = ++loadGeneration
  const examinationId = patientExaminationId.value
  latestReport.value = null
  latestReportDetail.value = null
  loading.value = Boolean(examinationId)
  if (!examinationId) {
    errorMessage.value = 'Keine Patientenuntersuchung ausgewählt.'
    return
  }

  errorMessage.value = null
  try {
    const listRes = await axiosInstance.get<unknown>(
      endoregApi(endpoints.report.patientExaminationReportsByPatientExamination(examinationId)),
      { params: { status: 'final' } }
    )
    if (generation !== loadGeneration) return
    const report = parseReportListPayload(listRes.data).find((row) => row.status === 'final')
    if (!report) return

    const { data } = await axiosInstance.get<ReportDetailRow | null>(
      endoregApi(endpoints.report.patientExaminationReportById(report.id))
    )
    if (generation !== loadGeneration) return
    if (!matchesFinalReport(data, report.id, examinationId)) {
      throw new Error(
        'Der abgeschlossene Bericht konnte für diese Patientenuntersuchung nicht bestätigt werden.'
      )
    }
    latestReport.value = report
    latestReportDetail.value = data
  } catch (e: unknown) {
    if (generation === loadGeneration) {
      errorMessage.value = reportingApiErrorMessage(e, 'Fehler beim Laden der Finalisierungsdaten.')
    }
  } finally {
    if (generation === loadGeneration) loading.value = false
  }
}

watch(patientExaminationId, loadLatestFinalizedState, { immediate: true })
</script>
