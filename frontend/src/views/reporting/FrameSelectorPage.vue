<template>
  <div class="d-flex flex-column gap-3">
    <div class="card shadow-sm">
      <div class="card-header d-flex justify-content-between align-items-center">
        <div>
          <h5 class="mb-0">Bilder auswählen</h5>
          <small class="text-muted">
            Validierte Videosegmente prüfen und Bilder mit einem gespeicherten Befund verknüpfen
          </small>
        </div>
        <div class="d-flex gap-2">
          <button
            class="btn btn-outline-secondary btn-sm"
            :disabled="loading || !flow.patientExaminationId"
            @click="loadFrameSelectorState"
          >
            Aktualisieren
          </button>
        </div>
      </div>
      <div class="card-body">
        <div
          v-if="errorMessage"
          class="alert alert-danger py-2"
        >
          {{ errorMessage }}
        </div>
        <div
          v-if="successMessage"
          class="alert alert-success py-2"
        >
          {{ successMessage }}
        </div>
        <button
          v-if="hasSavedFrame && (flow.selectedReportFrames !== null || flow.preferredReportFrame)"
          type="button"
          class="btn btn-outline-primary btn-sm mb-3"
          @click="flow.setPreferredReportFrame(null, 'idle')"
        >
          Gespeicherte Segmentbilder für den PDF-Export verwenden
        </button>

        <LookupStatusPanel
          class="mb-3"
          :patient-examination-id="flow.patientExaminationId"
          :selected-examination-id="flow.selectedExaminationId"
          :lookup-token="flow.lookupToken"
        />

        <div
          v-if="!flow.patientExaminationId"
          class="alert alert-warning"
        >
          Bitte zuerst eine Untersuchung auswählen.
        </div>

        <template v-else>
          <div class="row g-3">
            <div class="col-lg-4">
              <div class="card border h-100">
                <div class="card-header bg-light">
                  <h6 class="mb-0">Segmente</h6>
                </div>
                <div class="card-body p-2">
                  <div class="mb-2 px-2 small text-muted">
                    {{ frameSelectorState?.count ?? 0 }} Segment(e)
                  </div>
                  <div class="list-group segment-list">
                    <button
                      v-for="segment in segments"
                      :key="segment.segmentId"
                      type="button"
                      class="list-group-item list-group-item-action text-start"
                      :class="{ active: selectedSegmentId === segment.segmentId }"
                      :disabled="loading"
                      @click="selectedSegmentId = segment.segmentId"
                    >
                      <div class="fw-semibold">
                        {{ segmentLabel(segment) }}
                      </div>
                      <div class="small opacity-75">
                        Video {{ segment.videoId }} · Bilder {{ segment.startFrameNumber }}–{{ segment.endFrameNumber - 1 }}
                      </div>
                      <div class="small opacity-75">
                        {{ segmentFrameLabel(segment) }}
                      </div>
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <div class="col-lg-8">
              <div
                v-if="selectedSegment"
                class="card border h-100"
              >
                <div class="card-header d-flex justify-content-between align-items-center bg-light">
                  <div>
                    <h6 class="mb-0">
                      {{ segmentLabel(selectedSegment) }}
                    </h6>
                    <small class="text-muted">
                      Video {{ selectedSegment.videoId }} · Bilder {{ selectedSegment.startFrameNumber }}-{{
                        selectedSegment.endFrameNumber - 1
                      }}
                    </small>
                  </div>
                  <span class="badge bg-secondary">
                    {{ segmentFrameLabel(selectedSegment) }}
                  </span>
                </div>
                <div class="card-body">
                  <div class="row g-3">
                    <div class="col-md-7">
                      <div class="frame-preview rounded border p-3">
                        <img
                          v-if="previewedFrame && framePreview.imageUrl.value"
                          :src="framePreview.imageUrl.value"
                          class="img-fluid"
                          :alt="`Videobild ${previewedFrame?.frameNumber ?? ''}`"
                        />
                        <p v-else-if="framePreview.loading.value" role="status">Bild wird geladen…</p>
                        <p v-else-if="framePreview.error.value" role="alert" class="text-danger">
                          {{ framePreview.error.value }}
                        </p>
                        <p v-else class="text-muted small">Kein abspielbares Bild in diesem Segment.</p>
                      </div>
                      <div class="mt-2 text-center">
                        <p v-if="previewedFrame" class="small mb-1" role="status">
                          Vorschau · Bild {{ previewedFrame.frameNumber }} ·
                          {{ previewedFrame.timestamp.toLocaleString('de-DE', { maximumFractionDigits: 3 }) }} s
                        </p>
                        <div class="d-flex flex-wrap justify-content-center gap-1" role="group" aria-label="Vorschau ohne Speichern">
                          <button
                            v-for="step in [-5, -1, 1, 5]"
                            :key="step"
                            type="button"
                            class="btn btn-outline-secondary btn-sm"
                            :disabled="loading || !previewedFrame || !inSegment(selectedSegment, previewedFrame.frameNumber + step)"
                            @click="previewedFrame && previewFrame(selectedSegment, previewedFrame.frameNumber + step)"
                          >
                            {{ step > 0 ? '+' : '' }}{{ step }} {{ Math.abs(step) === 1 ? 'Bild' : 'Bilder' }}
                          </button>
                        </div>
                        <div class="small text-muted">Blättern ändert den Bericht nicht.</div>
                      </div>
                    </div>

                    <div class="col-md-5">
                      <div class="mb-3">
                        <label class="form-label" for="report-frame-number">Bildnummer</label>
                        <div class="input-group">
                          <input
                            id="report-frame-number"
                            v-model.number="manualFrameNumber"
                            :disabled="loading"
                            class="form-control"
                            type="number"
                            :min="selectedSegment.startFrameNumber"
                            :max="selectedSegment.endFrameNumber - 1"
                          />
                          <button
                            class="btn btn-outline-primary"
                            :disabled="loading"
                            @click="setFrameManual"
                          >
                            Bild speichern
                          </button>
                        </div>
                        <button
                          type="button"
                          class="btn btn-link btn-sm"
                          :disabled="loading || !inSegment(selectedSegment, manualFrameNumber)"
                          @click="previewFrame(selectedSegment, manualFrameNumber)"
                        >
                          Vorschau anzeigen
                        </button>
                      </div>

                      <div class="mb-3">
                        <label class="form-label" for="segment-patient-finding">Befund</label>
                        <select
                          id="segment-patient-finding"
                          v-model="selectedPatientFindingId"
                          class="form-select"
                          :disabled="loading || !findingOptions.length"
                        >
                          <option :value="null">Befund auswählen</option>
                          <option
                            v-for="finding in findingOptions"
                            :key="finding.id"
                            :value="finding.id"
                          >
                            {{ finding.label }}
                          </option>
                        </select>
                        <p v-if="!findingOptions.length" class="small text-muted mt-1">
                          Speichern Sie zuerst einen Befund im Bericht.
                        </p>
                        <div class="small text-muted mt-1">
                          Aktuell:
                          <RouterLink
                            v-if="selectedSegment.attachedFinding && flow.patientExaminationId"
                            :to="`/reporting/${flow.patientExaminationId}/findings#patient-finding-${selectedSegment.attachedFinding.patientFindingId}`"
                          >
                            {{ attachedFindingLabel(selectedSegment) }}
                          </RouterLink>
                          <span v-else>kein Befund</span>
                        </div>
                        <button
                          type="button"
                          class="btn btn-primary mt-2"
                          :disabled="!canApplyFrame"
                          @click="applyFrameToFinding"
                        >
                          Bild mit Befund verknüpfen
                        </button>
                      </div>

                      <div class="d-grid gap-2">
                        <button
                          class="btn btn-outline-secondary"
                          :disabled="loading"
                          @click="patchSegmentAction('random')"
                        >
                          Zufallsbild speichern
                        </button>
                        <button
                          class="btn btn-outline-danger"
                          :disabled="loading"
                          @click="patchSegmentAction('clear')"
                        >
                          Auswahl löschen
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div
                v-else
                class="card border h-100"
              >
                <div v-if="!loading" class="card-body text-muted" role="status">
                  {{ segments.length ? 'Das angeforderte Video oder Segment ist nicht verfügbar. Bitte ein Segment auswählen.' : 'Keine validierten Segmente mit freigegebenem Video verfügbar.' }}
                </div>
              </div>
            </div>
          </div>
          <button
            v-if="hasMediaTarget && !showOtherMedia"
            type="button"
            class="btn btn-outline-secondary mt-3"
            @click="showOtherMedia = true"
          >
            Weitere Untersuchungsbilder anzeigen
          </button>
          <MediaContextPanel v-else />
        </template>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import MediaContextPanel from './MediaContextPanel.vue'
import { getFindingDisplayName, type PatientFindingRow } from '@/api/findings.contract'
import { findingsApi } from '@/api/findingsApi'
import { useAuthenticatedFramePreview } from '@/composables/useAuthenticatedFramePreview'
import type { ReportFrameSelection } from '@/utils/frameStreams'
import axiosInstance, { r } from '@/api/axiosInstance'
import { useFindingSelectors } from '@/composables/reporting/useFindingSelectors'
import LookupStatusPanel from '@/components/Reporting/LookupStatusPanel.vue'
import { useReportingFlowStore } from '@/stores/reportingFlowStore'
import { useVideoStore } from '@/stores/videoStore'
import { reportingApiErrorMessage } from './reportingError'
import { toPositiveInteger } from './reportingShellPresentation'
import { useReportingKnowledgeBase } from './useReportingKnowledgeBase'
import { endpoints } from '@/types/api/endpoints'
import type { SegmentFrameSelectorResponse } from '@/types/api/openapi'

type SegmentFrameItem = SegmentFrameSelectorResponse['results'][number]

type SegmentFrameSelectorPatch = {
  patientExaminationId: number
  reportId?: number | null
  segmentId: number
  action?: 'set' | 'clear' | 'random'
  frameNumber?: number | null
  patientFindingId?: number
}

const route = useRoute()
const framePreview = useAuthenticatedFramePreview()
const flow = useReportingFlowStore()
const videoStore = useVideoStore()
const { catalogFindings, ensureCatalogLoaded } = useFindingSelectors()
const { getCatalogContext } = useReportingKnowledgeBase()

const loading = ref(false)
const errorMessage = ref<string | null>(null)
const successMessage = ref<string | null>(null)

const frameSelectorState = ref<SegmentFrameSelectorResponse | null>(null)
const selectedSegmentId = ref<number | null>(null)
const manualFrameNumber = ref<number | null>(null)
const selectedPatientFindingId = ref<number | null>(null)
const patientFindings = ref<PatientFindingRow[]>([])
const previewedFrame = ref<ReportFrameSelection | null>(null)
let operationGeneration = 0

const requestedFindingId = computed(() => toPositiveInteger(route.query.finding))
const hasMediaTarget = computed(() => 'video' in route.query || 'segment' in route.query)
const showOtherMedia = ref(false)
const findingOptions = computed(() =>
  patientFindings.value.map((finding) => {
    const typeId = typeof finding.finding === 'number' ? finding.finding : finding.finding.id
    const definition = catalogFindings.value.find((item) => item.id === typeId)
    const name = definition ? getFindingDisplayName(definition) : 'Befund'
    return { id: finding.id, label: `${name} · #${String(finding.id)}` }
  })
)
const segments = computed<SegmentFrameItem[]>(() => frameSelectorState.value?.results || [])
const hasSavedFrame = computed(() =>
  segments.value.some((segment) => segment.selectionMeta.selectionSource)
)
const selectedSegment = computed<SegmentFrameItem | null>(
  () => segments.value.find((segment) => segment.segmentId === selectedSegmentId.value) || null
)

function selectRequestedSegment() {
  const videoId = toPositiveInteger(route.query.video)
  const segmentId = toPositiveInteger(route.query.segment)
  const match = hasMediaTarget.value
    ? segments.value.find((item) => item.videoId === videoId &&
        (!('segment' in route.query) || item.segmentId === segmentId))
    : segments.value.at(0)
  selectedSegmentId.value = match?.segmentId ?? null
}

watch([() => route.query.video, () => route.query.segment], () => {
  showOtherMedia.value = false
  clearMessages()
  selectRequestedSegment()
})

function segmentLabel(segment: SegmentFrameItem): string {
  if (segment.labelNameDe) return segment.labelNameDe
  return segment.labelName
    ? videoStore.getTranslationForLabel(segment.labelName)
    : `Segment ${String(segment.segmentId)}`
}

function attachedFindingLabel(segment: SegmentFrameItem): string {
  const attached = segment.attachedFinding
  if (!attached) return 'kein Befund'
  const catalogFinding = catalogFindings.value.find((finding) => finding.id === attached.findingId)
  if (attached.findingNameDe) return attached.findingNameDe
  if (catalogFinding) return getFindingDisplayName(catalogFinding)
  return attached.findingName || `Befund ${String(attached.patientFindingId)}`
}

function clearMessages() {
  errorMessage.value = null
  successMessage.value = null
}

function selectorUrl(): string | null {
  if (!flow.patientExaminationId) {
    return null
  }
  return r(
    endpoints.report.segmentFrameSelector(
      flow.patientExaminationId,
      flow.activeReportId ?? undefined
    )
  )
}

function segmentFrameLabel(segment: SegmentFrameItem): string {
  const frame = segment.selectedFrameNumber
  if (frame === null) return 'Kein Bild verfügbar'
  const label = segment.selectionMeta.selectionSource ? 'Gespeichert' : 'Vorschlag'
  return `${label}: ${String(frame)}`
}

function applySelectorState(state: SegmentFrameSelectorResponse, examinationId: number) {
  if (state.patientExaminationId !== examinationId) {
    throw new Error('Die Videosegmente gehören zu einer anderen Untersuchung.')
  }
  if (flow.activeReportId && state.reportId && state.reportId !== flow.activeReportId) {
    throw new Error('Die Videosegmente gehören zu einem anderen Bericht.')
  }
  frameSelectorState.value = state
  if (state.reportId) flow.setActiveReportId(state.reportId)
  if (!selectedSegment.value) selectRequestedSegment()
}

async function loadFrameSelectorState() {
  const examinationId = flow.patientExaminationId
  const requestUrl = selectorUrl()
  if (!examinationId || !requestUrl) return

  const generation = ++operationGeneration
  loading.value = true
  clearMessages()
  try {
    const catalogContext = getCatalogContext()
    const [response, rows] = await Promise.all([
      axiosInstance.get<SegmentFrameSelectorResponse>(requestUrl),
      findingsApi.listPatientFindings(examinationId),
      ensureCatalogLoaded(flow.selectedExaminationId, catalogContext)
    ])
    if (generation !== operationGeneration) return
    patientFindings.value = rows.filter(
      (finding) => finding.isActive && finding.patientExamination === examinationId
    )
    applySelectorState(response.data, examinationId)
  } catch (error: unknown) {
    if (generation === operationGeneration) {
      errorMessage.value = reportingApiErrorMessage(error, 'Videosegmente und Befunde konnten nicht geladen werden.')
    }
  } finally {
    if (generation === operationGeneration) loading.value = false
  }
}

type FrameSelection = Pick<SegmentFrameSelectorPatch, 'action' | 'frameNumber' | 'patientFindingId'>

function verifyAttachment(results: SegmentFrameItem[], segment: SegmentFrameItem, selection: FrameSelection) {
  if (selection.patientFindingId === undefined) return
  const saved = results.find((item) =>
    item.segmentId === segment.segmentId && item.videoId === segment.videoId
  )
  if (!saved || saved.selectedFrameNumber !== selection.frameNumber ||
      (saved.attachedFinding?.patientFindingId !== selection.patientFindingId &&
       !saved.attachedFindings?.some((finding) => finding.patientFindingId === selection.patientFindingId))) {
    throw new Error('Verknüpfung nicht bestätigt. Bitte Segment und Befund erneut prüfen.')
  }
}

async function patchSelection(selection: FrameSelection, message: string) {
  const examinationId = flow.patientExaminationId
  const segment = selectedSegment.value
  if (!examinationId || !segment || loading.value) return

  const generation = ++operationGeneration
  loading.value = true
  clearMessages()
  try {
    const response = await axiosInstance.patch<SegmentFrameSelectorResponse>(
      r(endpoints.report.segmentFrameSelectorBase),
      {
        patientExaminationId: examinationId,
        ...(flow.activeReportId ? { reportId: flow.activeReportId } : {}),
        segmentId: segment.segmentId,
        ...selection
      } satisfies SegmentFrameSelectorPatch
    )
    if (generation !== operationGeneration) return
    applySelectorState(response.data, examinationId)
    verifyAttachment(response.data.results, segment, selection)
    successMessage.value = message
  } catch (error: unknown) {
    if (generation === operationGeneration) {
      errorMessage.value = reportingApiErrorMessage(error, 'Fehler beim Aktualisieren des Videosegments.')
    }
  } finally {
    if (generation === operationGeneration) loading.value = false
  }
}

function patchSegmentAction(action: 'random' | 'clear') {
  return patchSelection({ action }, 'Segment aktualisiert.')
}

function setFrameManual() {
  const segment = selectedSegment.value
  const frameNumber = manualFrameNumber.value
  if (!segment || !inSegment(segment, frameNumber)) {
    errorMessage.value = 'Bitte eine gültige Bildnummer innerhalb des Segments eingeben.'
    return
  }
  return patchSelection({ action: 'set', frameNumber }, 'Bild manuell gesetzt.')
}

const canApplyFrame = computed(() =>
  !loading.value && previewedFrame.value !== null &&
  previewedFrame.value.frameNumber === manualFrameNumber.value &&
  findingOptions.value.some((finding) => finding.id === selectedPatientFindingId.value)
)

function applyFrameToFinding() {
  const frame = previewedFrame.value
  const patientFindingId = selectedPatientFindingId.value
  if (canApplyFrame.value && frame && patientFindingId !== null) {
    return patchSelection(
      { action: 'set', frameNumber: frame.frameNumber, patientFindingId },
      'Videobild und Segment wurden mit dem Befund verknüpft.'
    )
  }
}

watch([selectedSegmentId, requestedFindingId, findingOptions], ([, requested, options]) => {
  const preferredId = requested ?? selectedSegment.value?.attachedFinding?.patientFindingId ?? null
  selectedPatientFindingId.value = options.some((finding) => finding.id === preferredId) ? preferredId : null
})

function inSegment(segment: SegmentFrameItem, frame: number | null): frame is number {
  return frame !== null && Number.isSafeInteger(frame) && frame >= 0 &&
    frame >= segment.startFrameNumber && frame < segment.endFrameNumber
}

async function previewFrame(segment: SegmentFrameItem, frame: number | null) {
  if (!inSegment(segment, frame)) return
  clearMessages()
  previewedFrame.value = null
  manualFrameNumber.value = frame
  const identity = await framePreview.load(segment.videoId, frame)
  if (selectedSegment.value !== segment || !identity) return
  if (identity.videoId !== segment.videoId || identity.frameNumber !== frame) {
    framePreview.clear()
    errorMessage.value = 'Die Vorschau stimmt nicht mit dem angeforderten Bild überein.'
    return
  }
  previewedFrame.value = identity
}

watch(selectedSegment, (segment) => {
  previewedFrame.value = null
  framePreview.clear()
  manualFrameNumber.value = segment?.selectedFrameNumber ?? segment?.startFrameNumber ?? null
  if (!segment?.selectedFrame) return
  if (segment.selectedFrame.frameNumber !== segment.selectedFrameNumber ||
      !inSegment(segment, segment.selectedFrameNumber)) {
    errorMessage.value = 'Das angeforderte Bild gehört nicht zur Segmentauswahl.'
    return
  }
  void previewFrame(segment, segment.selectedFrameNumber)
}, { flush: 'sync' })

watch(
  [() => flow.patientExaminationId, () => flow.activeReportId, () => flow.authSubject],
  ([examination, report, user], [previousExamination, , previousUser]) => {
    // The selector can assign a report on first load. Only external changes require a reload.
    if (examination === previousExamination && user === previousUser &&
        report && report === frameSelectorState.value?.reportId) return
    showOtherMedia.value = false
    operationGeneration += 1
    loading.value = false
    clearMessages()
    frameSelectorState.value = null
    selectedSegmentId.value = null
    patientFindings.value = []
    void loadFrameSelectorState()
  },
  { immediate: true, flush: 'sync' }
)

onBeforeUnmount(() => { operationGeneration += 1 })
</script>

<style scoped>
.segment-list {
  max-height: 60vh;
  overflow: auto;
}

.frame-preview {
  min-height: 220px;
  background: linear-gradient(180deg, rgba(248, 249, 250, 1) 0%, rgba(233, 236, 239, 1) 100%);
}
</style>
