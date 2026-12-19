<template>
  <div class="d-flex flex-column gap-3">
    <section
      class="report-editor-toolbar"
      aria-label="Berichtseditor"
    >
      <div class="report-workspace-title">
        <div class="small text-uppercase text-muted fw-semibold tracking-label">Bericht</div>
        <h5 class="mb-2">Bericht schreiben</h5>
        <div class="report-editor-facts">
          <span class="report-editor-fact">{{ reportPatientLabel }}</span>
          <span
            class="report-editor-fact concept-label"
            data-concept-kind="examination"
            >{{ selectedExaminationDisplayName || 'Untersuchung fehlt' }}</span
          >
          <span
            class="report-editor-fact concept-label"
            data-concept-kind="report_template"
            >{{ selectedTemplateDisplayName }}</span
          >
        </div>
      </div>
      <div class="report-workspace-actions">
        <div
          class="report-status-pill"
          :class="reportStatusPresentation.className"
        >
          {{ reportStatusPresentation.label }}
        </div>
        <RouterLink
          class="btn btn-outline-secondary btn-sm"
          to="/reporting/case-setup"
        >
          Fall wechseln
        </RouterLink>
      </div>
    </section>

    <section class="report-workspace-surface">
      <div class="report-workspace-body">
        <div
          v-if="errorMessage"
          class="alert alert-danger py-2"
          :class="{ 'small mb-1': historicalReadOnlyReport }"
        >
          {{ errorMessage }}
        </div>
        <div
          v-if="successMessage && !documentationCompleted"
          class="alert alert-success py-2"
        >
          {{ successMessage }}
        </div>
        <div
          v-if="flow.draftPersistenceStatus === 'conflict'"
          class="alert alert-danger draft-revision-conflict"
          data-testid="draft-revision-conflict"
          role="alert"
        >
          <p class="mb-2">
            Der Entwurf wurde während Ihrer Bearbeitung von einer anderen Person geändert. Ihre
            lokalen Änderungen wurden nicht gespeichert und werden nicht automatisch überschrieben.
          </p>
          <button
            type="button"
            class="btn btn-sm btn-outline-danger"
            data-testid="discard-conflicted-draft"
            @click="confirmDiscardConflictedDraft"
          >
            Lokalen Entwurf verwerfen und Serverstand neu laden
          </button>
        </div>
        <HistoricalReportViewer
          v-if="historicalReadOnlyReport"
          :identity-label="historicalReportIdentityLabel"
          :rendered-text="historicalReadOnlyReport.renderedText || ''"
          @close="historicalReadOnlyReport = null"
        />

        <ReportReadinessSummary
          :completed-sections="sectionCompletionSummary.completedSections"
          :total-sections="sectionCompletionSummary.totalSections"
          :missing-required-count="missingRequiredCount"
          :word-count="reportWordCount"
        />

        <div class="report-editor-layout">
          <div class="report-editor-main">
            <MedicalBlock
              class="concept-panel"
              data-concept-kind="report_template"
              title="Bericht und Vorlage"
              :subtitle="selectedExaminationDisplayName || 'Untersuchung fehlt'"
              icon="ni ni-single-copy-04"
              icon-bg-class="bg-gradient-primary"
              :is-complete="!!selectedTemplateName"
              :is-active="true"
              :show-action="false"
              :loading="loading || templateLoading"
            >
              <template #default>
                <p class="small text-muted" data-concept-kind="terminology">
                  Terminologie · {{ selectedKbModule || 'Keine aktive Terminologie' }}
                </p>
                <div class="d-flex flex-wrap gap-2">
                  <button
                    class="btn btn-outline-secondary btn-sm"
                    :disabled="loading || templateLoading || !selectedExaminationName"
                    @click="refreshTemplatesForCurrentContext"
                  >
                    Vorlagen laden
                  </button>
                  <button
                    class="btn btn-outline-secondary btn-sm"
                    :disabled="loading"
                    @click="loadLatestReportForCurrentContext"
                  >
                    Letzten Bericht laden
                  </button>
                </div>
                <div
                  v-if="templateErrorMessage"
                  class="alert alert-danger py-2 mt-3 mb-0"
                >
                  {{ templateErrorMessage }}
                </div>
                <div
                  v-if="templateStatusMessage"
                  class="alert alert-success py-2 mt-3 mb-0"
                >
                  {{ templateStatusMessage }}
                </div>
                <div
                  v-if="catalogWarningMessage"
                  class="alert alert-warning py-2 mt-3 mb-0"
                >
                  {{ catalogWarningMessage }}
                </div>
              </template>
            </MedicalBlock>

            <div
              v-if="!sectionBlocks.length"
              class="alert alert-info"
            >
              Die erfassten Befunde bleiben verfügbar. Wählen Sie für Berichtstext,
              Vollständigkeitsprüfung und Abschluss eine kompatible veröffentlichte Vorlage aus.
            </div>
            <div
              v-else-if="!currentRuntimeDraft || !currentPayload"
              class="alert alert-warning"
            >
              Der Befundentwurf wird vorbereitet. Diese Ansicht aktualisiert sich automatisch.
            </div>

            <IndicationsEditor
              data-concept-kind="indication"
              class="mb-4 concept-panel"
              :rows="flow.indications"
              :indication-options="indicationOptionsForEditor"
              :disabled="loading"
              :options-loading="indicationOptionsLoading"
              :options-error="indicationOptionsError"
              @update-row="(idx, patch) => flow.updateIndicationRow(idx, patch)"
              @add-row="flow.addIndicationRow()"
              @remove-row="(idx) => flow.removeIndicationRow(idx)"
              @refresh-options="loadIndicationsForCurrentContext"
            />

            <ExaminationInterventions
              v-if="selectedExamination && patientExaminationDetail"
              :examination-id="selectedExamination.id"
              :disabled="loading"
              :finding-label="getFindingLabel"
            />

            <MedicalBlock
              v-for="section in sectionBlocks"
              :id="sectionAnchorId(section.name)"
              :key="section.name"
              :focus-requested="route.hash === `#${sectionAnchorId(section.name)}`"
              :title="section.title"
              :subtitle="section.subtitle"
              icon="ni ni-single-copy-04"
              icon-bg-class="bg-gradient-info"
              :is-complete="isSectionConfigured(section.name)"
              :is-active="section.position === 0"
              :show-action="false"
              :loading="loading"
            >
              <template #default>
                <div class="section-status-row mb-3">
                  <span
                    class="section-status-badge concept-label"
                    data-concept-kind="finding"
                    >{{ section.findings.length }} Befunde</span
                  >
                  <span class="section-status-badge"
                    >{{ section.requiredFindingsCount }} erforderlich</span
                  >
                  <span
                    class="section-status-badge concept-label"
                    data-concept-kind="classification"
                    >{{ section.requiredClassificationsCount }} Pflicht-Klassifikationen</span
                  >
                </div>
                <div
                  v-if="sectionMedicationField(section)"
                  class="mb-3 concept-label"
                  data-concept-kind="medication"
                  data-testid="section-patient-medications"
                >
                  <div class="fw-semibold small mb-1">
                    {{ sectionMedicationField(section)?.label || 'Aktuelle Medikation' }}
                  </div>
                  <div
                    v-if="patientMedicationsError"
                    class="alert alert-warning py-2 mb-0"
                    role="alert"
                  >
                    {{ patientMedicationsError }} Der Berichtstext enthält die Medikationsliste
                    nicht.
                    <button
                      class="btn btn-outline-secondary btn-sm ms-2"
                      type="button"
                      @click="loadPatientMedications"
                    >
                      Erneut laden
                    </button>
                  </div>
                  <div
                    v-else-if="patientMedicationsLoading"
                    class="small text-muted"
                  >
                    Medikationsliste wird geladen…
                  </div>
                  <div
                    v-else-if="activePatientMedications.length"
                    class="section-preview-box small"
                  >
                    <div
                      v-for="item in activePatientMedications"
                      :key="item.uuid"
                      class="mb-1"
                    >
                      {{ formatPatientMedication(item) }}
                    </div>
                  </div>
                  <div
                    v-else
                    class="small text-muted"
                  >
                    Keine aktive Medikation im Patientenverlauf dokumentiert.
                  </div>
                </div>
                <div class="mb-3">
                  <div class="fw-semibold small mb-1">Aktueller Inhalt</div>
                  <div
                    v-if="getSectionDraftFindings(section.name).length"
                    class="section-preview-box small"
                  >
                    <div
                      v-for="(finding, index) in getSectionDraftFindings(section.name)"
                      :key="finding.localId || index"
                      class="mb-1"
                    >
                      {{ formatRuntimeFindingSummary(finding) }}
                    </div>
                  </div>
                  <div
                    v-else
                    class="small text-muted"
                  >
                    Noch keine Befunde in diesem Abschnitt.
                  </div>
                </div>

                <div class="d-flex flex-wrap gap-3 mb-3 section-toggle-row">
                  <div class="form-check">
                    <input
                      class="form-check-input"
                      type="checkbox"
                      :checked="getSectionDraft(section.name).includePatientData"
                      :disabled="loading"
                      @change="
                        onSectionDraftToggle(
                          section.name,
                          'includePatientData',
                          ($event.target as HTMLInputElement).checked
                        )
                      "
                    />
                    <label class="form-check-label">Patientendaten einbeziehen</label>
                  </div>
                  <div class="form-check">
                    <input
                      class="form-check-input"
                      type="checkbox"
                      :checked="getSectionDraft(section.name).includeExaminationData"
                      :disabled="loading"
                      @change="
                        onSectionDraftToggle(
                          section.name,
                          'includeExaminationData',
                          ($event.target as HTMLInputElement).checked
                        )
                      "
                    />
                    <label class="form-check-label">Untersuchungsdaten einbeziehen</label>
                  </div>
                </div>

                <label class="form-label">Notiz</label>
                <textarea
                  class="form-control report-section-note"
                  rows="4"
                  placeholder="Text für diesen Abschnitt"
                  :disabled="loading"
                  :value="getSectionDraft(section.name).note"
                  @input="
                    onSectionDraftNote(section.name, ($event.target as HTMLTextAreaElement).value)
                  "
                />
              </template>
            </MedicalBlock>

            <div
              v-if="sectionCompletionSummary.totalSections"
              class="alert alert-info py-3"
            >
              <div class="fw-semibold mb-1">Vollständigkeitsübersicht</div>
              <div class="small mb-2">
                {{ sectionCompletionSummary.completedSections }} von
                {{ sectionCompletionSummary.totalSections }} Abschnitten vollständig ·
                {{ sectionCompletionSummary.totalMissingFindings }} fehlende Pflichtbefunde ·
                {{ sectionCompletionSummary.totalMissingClassifications }} fehlende
                Pflicht-Klassifikationen
              </div>
              <div
                v-if="!sectionCompletionSummary.incompleteSections.length"
                class="small text-success"
              >
                Keine fehlenden Pflichtbefunde oder Pflicht-Klassifikationen im aktuellen Entwurf.
              </div>
              <ul
                v-else
                class="small mb-0 ps-3"
              >
                <li
                  v-for="section in sectionCompletionSummary.incompleteSections"
                  :key="section.name"
                >
                  <strong>{{ section.title }}</strong>
                  <span v-if="section.missingFindings.length">
                    · Befunde fehlen: {{ section.missingFindings.join(', ') }}
                  </span>
                  <span v-if="section.missingClassifications.length">
                    · Klassifikationen fehlen:
                    {{ section.missingClassifications.join(', ') }}
                  </span>
                </li>
              </ul>
            </div>
          </div>

          <aside class="report-preview-panel">
            <div class="report-writing-panel">
              <div
                v-if="flow.reportAiModel"
                id="report-ai-review"
                class="alert alert-warning small p-1 mb-0"
                role="status"
              >
                <strong>KI-Entwurf · {{ flow.reportAiModel }}</strong>
                Bitte den gesamten Text vor der Freigabe fachlich prüfen.
              </div>
              <label
                class="form-label mb-0"
                for="report-rendered-text"
                >Berichtstext bearbeiten</label
              >
              <div ref="reportAiTarget" class="report-ai-actions" />
              <textarea
                id="report-rendered-text"
                :aria-describedby="flow.reportAiModel ? 'report-ai-review' : undefined"
                class="form-control report-text-editor"
                data-testid="report-text-editor"
                rows="14"
                :disabled="loading"
                :value="renderedReportPreview"
                @input="onRenderedReportInput(($event.target as HTMLTextAreaElement).value)"
              />
            </div>
            <div class="report-preview-card">
              <div class="report-preview-toolbar">
                <h6 class="mb-0">{{ selectedTemplateDisplayName }}</h6>
                <span class="report-status-pill compact" :class="canSave ? 'is-draft' : 'is-muted'">
                  {{ reportWordCount }} Wörter
                </span>
              </div>
              <div class="d-flex justify-content-between align-items-center gap-2 p-2">
                <small class="text-muted">
                  Änderungen werden als Berichtstext gespeichert. Abschnittsnotizen bleiben
                  separat editierbar.
                </small>
                <button
                  class="btn btn-outline-secondary btn-sm mb-0"
                  type="button"
                  :disabled="loading || !reportTextManuallyEdited"
                  @click="resetRenderedReportText"
                >
                  Aus Vorlage neu erzeugen
                </button>
              </div>
              <div class="report-preview-meta">
                <div class="report-preview-fact">
                  <span class="report-preview-label">Patient</span>
                  <strong class="report-preview-value">{{ reportPatientLabel }}</strong>
                </div>
                <div class="report-preview-fact">
                  <span class="report-preview-label">Untersuchung</span>
                  <strong class="report-preview-value">{{
                    selectedExaminationDisplayName || 'Nicht gewählt'
                  }}</strong>
                </div>
              </div>

              <details class="report-technical-details">
                <summary class="report-technical-toggle">Technische Berichtsdetails</summary>
                <div class="report-technical-fact">
                  <span>Berichtsreferenz</span>
                  <strong class="report-technical-value">{{
                    flow.activeReportId || 'Noch nicht vergeben'
                  }}</strong>
                </div>
              </details>

              <fieldset
                class="mb-3"
                :disabled="loading || !canSave"
              >
                <legend class="h6">Quelldokumente</legend>
                <button
                  v-if="sourceDocumentOptions === null"
                  type="button"
                  class="btn btn-outline-secondary btn-sm"
                  @click="loadSourceDocuments"
                >
                  Dokumente auswählen ({{ selectedSourceDocuments.length }})
                </button>
                <template v-else>
                  <span v-if="!sourceDocumentOptions.length && !selectedSourceDocuments.length">
                    Keine validierten Quelldokumente für diese Untersuchung vorhanden.
                  </span>
                  <label
                    v-for="id in sourceDocumentChoices"
                    :key="id"
                    class="form-check"
                  >
                    <input
                      v-model="selectedSourceDocuments"
                      class="form-check-input"
                      type="checkbox"
                      :value="id"
                      @change="sourceDocumentsChanged = true"
                    />
                    {{ sourceDocumentLabel(id) }}
                    <span v-if="!sourceDocumentOptions.includes(id)">
                      · nicht mehr freigegeben</span
                    >
                  </label>
                </template>
              </fieldset>

              <details class="report-preview-sheet">
                <summary>Vorschau</summary>
                <pre class="report-preview-text">{{ renderedReportPreview }}</pre>
              </details>

              <div class="report-preview-footer">
                <button
                  class="btn btn-outline-primary"
                  :disabled="loading || !canSave"
                  @click="saveReportSubmission('draft')"
                >
                  <span
                    v-if="loading && pendingSaveStatus === 'draft'"
                    class="spinner-border spinner-border-sm me-1"
                  />
                  Entwurf speichern
                </button>
                <button
                  class="btn btn-success"
                  :disabled="loading || !canSave"
                  @click="saveReportSubmission('final')"
                >
                  <span
                    v-if="loading && pendingSaveStatus === 'final'"
                    class="spinner-border spinner-border-sm me-1"
                  />
                  Final speichern
                </button>
              </div>
              <div
                v-if="documentationCompleted"
                class="alert alert-success mt-3 mb-0"
                data-testid="documentation-created"
                role="status"
                aria-live="polite"
              >
                <p class="mb-2">{{ successMessage }}</p>
                <RouterLink :to="`/reporting/${String(flow.patientExaminationId)}/finalized`">
                  Abgeschlossenen Bericht öffnen
                </RouterLink>
              </div>
            </div>
          </aside>
        </div>
      </div>
    </section>

    <div
      v-if="saveWarnings.length"
      class="card shadow-sm"
    >
      <div class="card-header">
        <h6 class="mb-0">Warnungen (advisory)</h6>
      </div>
      <div class="card-body">
        <ul class="mb-0">
          <li
            v-for="(warning, idx) in saveWarnings"
            :key="idx"
          >
            {{ warning }}
          </li>
        </ul>
      </div>
    </div>

    <ReportArtifactsPanel :artifacts="persistedArtifacts" />

    <details
      v-if="isDebug"
      class="card shadow-sm"
    >
      <summary class="card-header">
        <div class="d-flex justify-content-between align-items-center gap-2">
          <span class="fw-semibold">Technische Details</span>
          <small class="text-muted">Metadaten und Payload</small>
        </div>
      </summary>
      <div class="card-body d-flex flex-column gap-3">
        <div class="row g-3">
          <div class="col-md-4">
            <label class="form-label">Aktive Report-ID</label>
            <input
              class="form-control"
              :value="flow.activeReportId ?? ''"
              readonly
            />
          </div>
          <div class="col-md-4">
            <label class="form-label">Berichtsversion</label>
            <input
              class="form-control"
              :value="currentReportVersion ?? ''"
              readonly
            />
          </div>
          <div class="col-md-4">
            <label class="form-label">Letzter Speicherstatus</label>
            <input
              class="form-control"
              :value="lastSaveStatus ?? ''"
              readonly
            />
          </div>
        </div>
        <div class="small text-muted">
          Entwurf:
          {{
            currentRuntimeDraft?.hydratedFrom === 'session_storage' ||
            currentRuntimeDraft?.hydratedFrom === 'draft_api'
              ? 'wiederhergestellt'
              : currentRuntimeDraft
                ? 'initialisiert'
                : 'leer'
          }}
          · Persistenz: {{ flow.draftPersistenceStatus }}
          <span v-if="flow.lastPersistedDraftAt">
            · Gespeichert: {{ new Date(flow.lastPersistedDraftAt).toLocaleTimeString('de-DE') }}
          </span>
        </div>
        <div
          v-if="flow.draftPersistenceError"
          class="alert alert-warning py-2 mb-0"
        >
          {{ flow.draftPersistenceError }}
        </div>
        <div>
          <div class="small text-muted mb-1">Entwurfs-Befunde</div>
          <pre class="small mb-0 bg-light p-2 rounded">{{ runtimeFindingsPreview }}</pre>
        </div>
        <div>
          <div class="small text-muted mb-1">Indikationen</div>
          <pre class="small mb-0 bg-light p-2 rounded">{{ normalizedIndicationsPreview }}</pre>
        </div>
        <div>
          <div class="small text-muted mb-1">Abschnitts-Entwürfe</div>
          <pre class="small mb-0 bg-light p-2 rounded">{{ sectionDraftPreview }}</pre>
        </div>
      </div>
    </details>
  </div>
</template>

<script setup lang="ts">
import { useStudyVocabularyStore } from '@/stores/studyVocabularyStore'
import { reportAiTargetKey } from './reportBuilderContext'
import { computed, inject, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { validate as isUuid } from 'uuid'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import axiosInstance, { dtypesApi, r } from '@/api/axiosInstance'
import { findingsApi } from '@/api/findingsApi'
import { requireReportArtifactUrl } from '@/api/reportExportApi'
import {
  getFindingCatalogLocalizedName,
  mergeFindingClassifications,
  type Finding
} from '@/api/findings.contract'
import { describeReportTemplateTitle, getReportTemplateDisplayName } from '@/api/reportTemplatesApi'
import { fetchExaminationReportingContext } from '@/api/knowledgeBaseGraphApi'
import MedicalBlock from '@/components/AssistedReporting/MedicalBlock.vue'
import ExaminationInterventions from '@/components/Reporting/ExaminationInterventions.vue'
import IndicationsEditor from '@/components/Reporting/IndicationsEditor.vue'
import { patientService, type PatientMedicationLedgerRecord } from '@/api/patientService'
import ReportArtifactsPanel from '@/components/Reporting/ReportArtifactsPanel.vue'
import HistoricalReportViewer from '@/components/Reporting/HistoricalReportViewer.vue'
import ReportReadinessSummary from '@/components/Reporting/ReportReadinessSummary.vue'
import { useDebug } from '@/composables/useDebug'
import { useReportTemplates } from '@/composables/reporting/useReportTemplates'
import { useExaminationStore } from '@/stores/examinationStore'
import { isVerifiedRuntimeDraftForBundle, useReportingFlowStore } from '@/stores/reportingFlowStore'
import { useTerminologyStore } from '@/stores/terminologyStore'
import { endpoints } from '@/types/api/endpoints'
import type {
  ReportSubmissionStatus,
  SaveReportSubmissionRequest,
  SaveReportSubmissionResponse
} from '@/types/api/reportSubmission'
import { formatDateOnly } from '@/components/AssistedReporting/reportSubmissionUtils'
import { usePatientStore } from '@/stores/patientStore'
import type {
  ReportTemplatePayload,
  ReportTemplateRuntimePatientFindingInput,
  ReportVerbosity,
  ReportTemplateSectionDraft
} from '@/types/reportTemplate'
import { type CoreConceptBase, type CoreConceptCollection } from '@/types/coreConcepts'
import { reportingApiError, reportingApiErrorMessage } from './reportingError'
import { descriptorLabelsForSections } from './reportingValidationPresentation'
import { sectionAnchorId } from './reportingFindingReference'
import { normalizeKnowledgeKey } from './reportingShellPresentation'
import {
  requireResolvedReportingExamination,
  resolveReportingExamination
} from './reportingExaminationResolution'
import {
  normalizeReportingIndicationOptions,
  type ReportingIndicationChoiceOption,
  type ReportingIndicationOption
} from './reportingIndicationContract'
import { examinationInterventions } from '@/views/reporting/reportingInterventionContract'
import { isInterventionList } from './reportingRuntimeContract'
import { useReportingKnowledgeBase } from './useReportingKnowledgeBase'

type PatientExaminationReportListItem = {
  patientExaminationId: number
  patientInterventions?: string[]
  id: number
  status: string
  version: number
  sourceDocumentIds: number[]
  templateName?: string
  updatedAt?: string
  renderedText?: string
  knowledgeBaseModule?: string
  knowledgeBaseVersion?: string
  templateVersion?: string
  templateHash?: string
}

type EditorContext = {
  generation: number
  patientExaminationId: number
  selectedExaminationId: number | null
  bundleKey: string
}

const reportAiTarget = inject(reportAiTargetKey, ref<HTMLElement | null>(null))
const flow = useReportingFlowStore()
const terminology = useTerminologyStore()
const patientStore = usePatientStore()
const examinationStore = useExaminationStore()
const route = useRoute()
const router = useRouter()
const { isDebug } = useDebug()

const loading = ref(false)
const errorMessage = ref<string | null>(null)
const successMessage = ref<string | null>(null)
const documentationCompleted = ref(false)
const saveWarnings = ref<string[]>([])
const lastSaveStatus = ref<ReportSubmissionStatus | null>(null)
const pendingSaveStatus = ref<ReportSubmissionStatus | null>(null)
const reportRevision = ref<{ id: number; version: number } | null>(null)
const currentReportVersion = computed(() =>
  reportRevision.value?.id === flow.activeReportId ? reportRevision.value.version : null
)
const selectedSourceDocuments = ref<number[]>([])
const sourceDocumentsChanged = ref(false)
const sourceDocumentOptions = ref<number[] | null>(null)
const sourceDocumentChoices = computed(() => [
  ...new Set([...(sourceDocumentOptions.value ?? []), ...selectedSourceDocuments.value])
])

function sourceDocumentLabel(id: number): string {
  const document = flow.mediaPreload?.availableMedia?.find(
    (item) =>
      item.patientExaminationId === flow.patientExaminationId &&
      ((item.mediaType === 'pdf' && item.id === id) || item.rawPdfId === id)
  )
  const type = vocabulary.label('document_type', document?.documentType, flow.selectedReportLanguage)
  return `${type || 'PDF'} · Dokument ${String(id)}`
}

function parseSourceDocumentIds(value: unknown): number[] {
  if (!isUnknownArray(value) || !value.every(isPositiveReportInteger)) {
    throw new TypeError('Ungültige Quelldokumente für diese Untersuchung.')
  }
  return value
}

async function loadSourceDocuments() {
  const context = captureEditorContext()
  if (!context) return
  try {
    const { data } = await axiosInstance.get<unknown>(
      r(endpoints.report.reportSourceDocuments(context.patientExaminationId))
    )
    if (isEditorContextCurrent(context)) sourceDocumentOptions.value = parseSourceDocumentIds(data)
  } catch (error: unknown) {
    if (isEditorContextCurrent(context)) {
      errorMessage.value = reportingApiErrorMessage(
        error,
        'Quelldokumente konnten nicht geladen werden.'
      )
    }
  }
}
const persistedArtifacts = ref<SaveReportSubmissionResponse['persistedArtifacts']>(null)
const historicalReadOnlyReport = ref<PatientExaminationReportListItem | null>(null)
const historicalReportIdentityLabel = computed(() => {
  const report = historicalReadOnlyReport.value
  const templateName = report?.templateName || 'unbekannt'
  const moduleName = report?.knowledgeBaseModule || 'Modul unbekannt'
  const moduleVersion = report?.knowledgeBaseVersion || 'Version unbekannt'
  const templateVersion = report?.templateVersion || 'unbekannt'
  return `Vorlage ${templateName} · ${moduleName}@${moduleVersion} · Vorlagenversion ${templateVersion}`
})
const reportStatusPresentation = computed(() => {
  if (lastSaveStatus.value === 'final') {
    return { label: 'Final', className: 'is-final' }
  }
  return { label: flow.activeReportId ? 'Entwurf' : 'Neuer Bericht', className: 'is-draft' }
})

const reportTextManuallyEdited = computed(() => flow.reportTextMode === 'manual')
const findingCatalog = ref<Finding[]>([])
const findingCatalogError = ref<string | null>(null)
const coreConcepts = ref<CoreConceptCollection | null>(null)
const coreConceptsError = ref<string | null>(null)
const indicationOptions = ref<ReportingIndicationOption[]>([])
const indicationOptionsLoading = ref(false)
const indicationOptionsError = ref<string | null>(null)
// Shallow: the ledger's recursive dosage JSON type must not be deeply unwrapped.
const patientMedications = shallowRef<PatientMedicationLedgerRecord[]>([])
const patientMedicationsLoading = ref(false)
const patientMedicationsError = ref<string | null>(null)
let patientMedicationsGeneration = 0
const patientExaminationDetail = ref<Record<string, unknown> | null>(null)
const { getCatalogContext } = useReportingKnowledgeBase(patientExaminationDetail)

const {
  moduleName: selectedKbModule,
  selectedTemplateName,
  selectedTemplate,
  templateOptions,
  sectionBlocks,
  loading: templateLoading,
  errorMessage: templateErrorMessage,
  applyTemplateOptions,
  setModuleName,
  setRequestContext
} = useReportTemplates({
  initialModuleName: terminology.activeBundle ? terminology.activeModuleName : '',
  initialModuleVersion: terminology.activeBundle?.version || '',
  // The reporting shell owns the template for the whole reporting process.
  templateName: () => flow.selectedTemplateName,
  language: computed(() => flow.selectedReportLanguage)
})

const selectedExaminationResolution = computed(() =>
  resolveReportingExamination({
    catalog: examinationStore.examinationsDropdown,
    selectedExaminationId: flow.selectedExaminationId,
    examinationName: flow.currentRuntimeDraft?.payload.examination
  })
)
const selectedExamination = computed(() =>
  selectedExaminationResolution.value.status === 'resolved'
    ? selectedExaminationResolution.value.examination
    : null
)
const resolvedSelectedExaminationId = computed(
  () => selectedExamination.value?.id ?? flow.selectedExaminationId
)
const selectedExaminationName = computed(() => selectedExamination.value?.name || null)
const selectedExaminationDisplayName = computed(
  () =>
    localizedConceptLabel(coreConcepts.value?.examination, selectedExaminationName.value || '') ||
    selectedExamination.value?.displayName ||
    selectedExaminationName.value
)
const catalogWarningMessage = computed(
  () =>
    findingCatalogError.value || findingCatalogLocalizationWarning.value || coreConceptsError.value
)

const selectedPatient = computed(() =>
  flow.selectedPatientId ? patientStore.getPatientById(flow.selectedPatientId) : null
)
const selectedTemplateDisplayName = computed(() => {
  if (!selectedTemplateName.value) {
    return 'Ohne Berichtsvorlage'
  }
  return selectedTemplate.value
    ? getReportTemplateDisplayName(selectedTemplate.value, flow.selectedReportLanguage)
    : describeReportTemplateTitle(selectedTemplateName.value)
})

const templateStatusMessage = ref<string | null>(null)
let editorContextGeneration = 0
let reportSaveGeneration = 0

function captureEditorContext(): EditorContext | null {
  if (!flow.patientExaminationId) {
    return null
  }
  return {
    generation: editorContextGeneration,
    patientExaminationId: flow.patientExaminationId,
    selectedExaminationId: resolvedSelectedExaminationId.value,
    bundleKey: terminology.activeBundleKey
  }
}

function isEditorContextCurrent(context?: EditorContext): boolean {
  return (
    !context ||
    (context.generation === editorContextGeneration &&
      context.patientExaminationId === flow.patientExaminationId &&
      context.selectedExaminationId === resolvedSelectedExaminationId.value &&
      context.bundleKey === terminology.activeBundleKey)
  )
}

function isReportSaveOperationCurrent(context: EditorContext, generation: number): boolean {
  return generation === reportSaveGeneration && isEditorContextCurrent(context)
}

function requireReportSubmissionStatus(value: string): ReportSubmissionStatus {
  if (value === 'draft' || value === 'final') {
    return value
  }
  throw new Error(`Unbekannter Berichtstatus: ${value || '(leer)'}`)
}

function isPositiveReportInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

const invalidReportSaveResponse = () =>
  new TypeError('Die Speicherbestätigung des Berichts ist ungültig.')

function hasValidReportIdentity(
  report: Record<string, unknown>,
  request: SaveReportSubmissionRequest
): boolean {
  return (
    isPositiveReportInteger(report.id) &&
    isPositiveReportInteger(report.version) &&
    report.patientExaminationId === request.patientExaminationId &&
    report.status === request.status
  )
}

function hasValidRequestedReport(
  report: Record<string, unknown>,
  request: SaveReportSubmissionRequest
): boolean {
  const snakeCaseExaminationId = report.patient_examination_id
  const reportIdMatches = request.reportId === undefined || report.id === request.reportId
  const versionMatches =
    request.expectedVersion === undefined || report.version === request.expectedVersion + 1
  return (
    (snakeCaseExaminationId === undefined ||
      snakeCaseExaminationId === request.patientExaminationId) &&
    reportIdMatches &&
    versionMatches
  )
}

function hasValidReportMetadata(
  value: Record<string, unknown>,
  report: Record<string, unknown>,
  request: SaveReportSubmissionRequest
): boolean {
  const creationMatches =
    value.created === false || (report.version === 1 && request.reportId === undefined)
  return (
    typeof value.created === 'boolean' &&
    creationMatches &&
    isUnknownArray(value.warnings) &&
    value.warnings.every((warning) => typeof warning === 'string') &&
    (value.historyContext === null || isRecord(value.historyContext))
  )
}

function assertReportSaveResponse(
  value: unknown,
  request: SaveReportSubmissionRequest
): asserts value is SaveReportSubmissionResponse {
  if (!isRecord(value) || !isRecord(value.report)) {
    throw invalidReportSaveResponse()
  }
  const report = value.report
  if (
    !hasValidReportIdentity(report, request) ||
    !hasValidRequestedReport(report, request) ||
    !hasValidReportMetadata(value, report, request)
  ) {
    throw invalidReportSaveResponse()
  }

  assertReportSaveArtifacts(value)
}

function assertReportSaveArtifacts(value: Record<string, unknown>) {
  assertOptionalPositiveFields(value, ['persistedReportArtifactId', 'persistedPdfArtifactId'])
  const artifacts = value.persistedArtifacts
  if (artifacts === null) {
    return
  }
  if (!isRecord(artifacts)) {
    throw invalidReportSaveResponse()
  }
  assertOptionalPositiveFields(artifacts, ['fullReportId', 'pdfId'])
  assertOptionalArtifactUrls(artifacts)
}

function assertOptionalPositiveFields(value: Record<string, unknown>, fields: string[]) {
  for (const field of fields) {
    const entry = value[field]
    if (entry !== undefined && entry !== null && !isPositiveReportInteger(entry)) {
      throw invalidReportSaveResponse()
    }
  }
}

function assertOptionalArtifactUrls(artifacts: Record<string, unknown>) {
  for (const field of ['pdfViewUrl', 'pdfDownloadUrl', 'patientTimelineUrl']) {
    const entry = artifacts[field]
    if (entry !== undefined && entry !== null && typeof entry !== 'string') {
      throw invalidReportSaveResponse()
    }
    requireReportArtifactUrl(entry)
  }
}

function refreshTemplatesForCurrentContext() {
  const context = captureEditorContext()
  if (context) {
    void refreshTemplatesForExamination(context)
  }
}

function loadLatestReportForCurrentContext() {
  const context = captureEditorContext()
  if (context) {
    void loadLatestReportMeta(context)
  }
}

function loadIndicationsForCurrentContext() {
  const context = captureEditorContext()
  if (context) {
    void loadIndicationCatalog(context)
  }
}

const currentRuntimeDraft = computed(() => flow.currentRuntimeDraft)
const currentPayload = computed(() => currentRuntimeDraft.value?.payload || null)
const selectedInterventions = computed(() => examinationInterventions(currentPayload.value).names)
const findingsByName = computed(
  () => new Map(findingCatalog.value.map((finding) => [finding.name, finding]))
)

function draftMatchesTemplateRevision(template: ReportTemplatePayload): boolean {
  const identity = template.identity
  const draft = currentRuntimeDraft.value?.templateIdentity
  return Boolean(
    draft &&
    identity.moduleName === selectedKbModule.value &&
    identity.moduleName === draft.moduleName &&
    identity.knowledgeBaseVersion === draft.knowledgeBaseVersion &&
    identity.templateVersion &&
    identity.templateVersion === draft.templateVersion &&
    identity.templateHash === draft.templateHash
  )
}

const draftMatchesSelectedTemplate = computed(() => {
  const draft = currentRuntimeDraft.value
  const template = selectedTemplate.value
  return Boolean(
    draft && template &&
    isVerifiedRuntimeDraftForBundle(draft, terminology.activeBundle, flow.patientExaminationId) &&
    draft.persistencePolicy !== 'blocked_until_verified' &&
    draft.moduleName === selectedKbModule.value &&
    draft.templateName === template.name &&
    draft.templateName === flow.selectedTemplateName &&
    draftMatchesTemplateRevision(template)
  )
})
const canSave = computed(
  () =>
    !!flow.patientExaminationId &&
    !!selectedTemplateName.value &&
    (flow.activeReportId === null || currentReportVersion.value !== null) &&
    draftMatchesSelectedTemplate.value &&
    flow.draftPersistenceStatus !== 'conflict'
)
const renderedReportPreview = computed(() =>
  reportTextManuallyEdited.value ? flow.renderedReportText : buildGeneratedReportText()
)
const reportWordCount = computed(() => {
  const words = renderedReportPreview.value
    .replace(/[#*-]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  return words.length
})
const vocabulary = useStudyVocabularyStore()
const patientGenderLabel = computed(() =>
  vocabulary.label('gender', selectedPatient.value?.gender, flow.selectedReportLanguage)
)
const reportPatientLabel = computed(() => {
  const patient = selectedPatient.value
  if (!patient) {
    return 'Nicht gewählt'
  }
  const name = [patient.firstName, patient.lastName].filter(Boolean).join(' ').trim()
  const details = [patientGenderLabel.value, formatDateOnly(patient.dob)].filter(Boolean)
  return [name || 'Patient ausgewählt', ...details].join(' · ')
})

const normalizedIndications = computed<SaveReportSubmissionRequest['indications']>(() =>
  flow.indications
    .filter((indication) => indication.examinationIndicationId != null)
    .map((indication) => ({
      examinationIndicationId: indication.examinationIndicationId as number,
      indicationChoiceId: indication.indicationChoiceId ?? undefined
    }))
)

const normalizedIndicationsPreview = computed(() =>
  JSON.stringify(normalizedIndications.value, null, 2)
)

function upsertIndicationOption(
  optionsById: Map<number, ReportingIndicationOption>,
  option: ReportingIndicationOption
) {
  const existing = optionsById.get(option.id)
  if (!existing) {
    optionsById.set(option.id, {
      id: option.id,
      label: option.label || 'Bezeichnung nicht verfügbar',
      choices: option.choices.slice()
    })
    return
  }
  existing.label = existing.label || option.label || 'Bezeichnung nicht verfügbar'
  const choiceById = new Map<number, ReportingIndicationChoiceOption>(
    existing.choices.map((choice) => [choice.id, choice])
  )
  for (const choice of option.choices) {
    choiceById.set(choice.id, {
      id: choice.id,
      label: choice.label || 'Bezeichnung nicht verfügbar'
    })
  }
  existing.choices = Array.from(choiceById.values())
}

function includeStoredIndication(
  optionsById: Map<number, ReportingIndicationOption>,
  indicationId: number,
  choiceId?: number | null
) {
  if (!optionsById.has(indicationId)) {
    upsertIndicationOption(optionsById, {
      id: indicationId,
      label: 'Gespeicherte Indikation nicht mehr verfügbar',
      choices: []
    })
  }
  const option = optionsById.get(indicationId)
  if (choiceId == null || !option || option.choices.some((choice) => choice.id === choiceId)) {
    return
  }
  option.choices = [
    { id: choiceId, label: 'Gespeicherte Auswahl nicht mehr verfügbar' },
    ...option.choices
  ]
}

function sortIndicationOptions(
  optionsById: Map<number, ReportingIndicationOption>
): ReportingIndicationOption[] {
  return Array.from(optionsById.values())
    .map((option) => ({
      ...option,
      choices: option.choices
        .slice()
        .sort((a, b) => a.label.localeCompare(b.label, 'de', { numeric: true }))
    }))
    .sort((a, b) => a.label.localeCompare(b.label, 'de', { numeric: true }))
}

const indicationOptionsForEditor = computed<ReportingIndicationOption[]>(() => {
  const optionsById = new Map<number, ReportingIndicationOption>()

  for (const option of indicationOptions.value) {
    upsertIndicationOption(optionsById, {
      id: option.id,
      label: option.label,
      choices: option.choices.slice()
    })
  }

  for (const indication of flow.indications) {
    const indicationId = indication.examinationIndicationId
    if (indicationId == null) {
      continue
    }
    includeStoredIndication(optionsById, indicationId, indication.indicationChoiceId)
  }

  return sortIndicationOptions(optionsById)
})

const sectionDraftPreview = computed(() => JSON.stringify(flow.templateSectionDrafts, null, 2))
const runtimeFindingsPreview = computed(() =>
  JSON.stringify(currentPayload.value?.patientFindings || [], null, 2)
)

type ReportSectionBlock = (typeof sectionBlocks)['value'][number]

function getMissingRequiredFindings(
  section: ReportSectionBlock,
  sectionFindings: ReportTemplateRuntimePatientFindingInput[]
): string[] {
  const presentFindingNames = new Set(sectionFindings.map((finding) => finding.finding))
  return section.findings
    .filter((definition) => definition.required && !presentFindingNames.has(definition.finding))
    .map((definition) => getFindingLabel(definition.finding))
}

function getMissingRequiredClassifications(
  section: ReportSectionBlock,
  sectionFindings: ReportTemplateRuntimePatientFindingInput[]
): string[] {
  const missing = new Set<string>()
  for (const definition of section.findings) {
    const matchingFindings = sectionFindings.filter(
      (finding) => finding.finding === definition.finding
    )
    if (!matchingFindings.length) {
      continue
    }
    for (const classification of definition.classifications.filter((entry) => entry.required)) {
      const isPresent = matchingFindings.some((finding) =>
        finding.classificationChoices.some(
          (choice) => choice.classification === classification.classification
        )
      )
      if (!isPresent) {
        missing.add(
          `${getFindingLabel(definition.finding)}: ${getClassificationLabel(
            definition.finding,
            classification.classification
          )}`
        )
      }
    }
  }
  return Array.from(missing)
}

function buildSectionCompletion(section: ReportSectionBlock) {
  const sectionFindings = getSectionDraftFindings(section.name)
  const missingFindings = getMissingRequiredFindings(section, sectionFindings)
  const missingClassifications = getMissingRequiredClassifications(section, sectionFindings)
  return {
    name: section.name,
    title: section.title,
    missingFindings,
    missingClassifications,
    isComplete: !missingFindings.length && !missingClassifications.length
  }
}

const sectionCompletionSummary = computed(() => {
  const sections = sectionBlocks.value.map(buildSectionCompletion)

  return {
    totalSections: sections.length,
    completedSections: sections.filter((section) => section.isComplete).length,
    totalMissingFindings: sections.reduce(
      (sum, section) => sum + section.missingFindings.length,
      0
    ),
    totalMissingClassifications: sections.reduce(
      (sum, section) => sum + section.missingClassifications.length,
      0
    ),
    incompleteSections: sections.filter((section) => !section.isComplete)
  }
})

const missingRequiredCount = computed(
  () =>
    sectionCompletionSummary.value.totalMissingFindings +
    sectionCompletionSummary.value.totalMissingClassifications
)

// Template selection is owned by the reporting shell; this page only follows it.
watch(selectedTemplateName, (templateName, previousTemplateName) => {
  if (templateName && previousTemplateName && templateName !== previousTemplateName) {
    flow.clearTemplateSectionDrafts()
    resetRenderedReportText()
  }
})

watch(
  () => flow.selectedKbModule,
  (moduleName) => {
    if (moduleName === selectedKbModule.value) {
      return
    }
    setModuleName(
      moduleName,
      flow.currentRuntimeDraft?.payload.knowledgeBaseVersion ||
        terminology.activeBundle?.version ||
        ''
    )
    void refreshTemplatesForExamination()
  }
)

watch(
  () => terminology.activeBundleKey,
  async () => {
    setModuleName(
      terminology.activeBundle ? terminology.activeModuleName : '',
      terminology.activeBundle?.version || '',
      terminology.activeBundleKey
    )
    if (terminology.activeBundle) {
      await refreshTemplatesForExamination()
    }
  }
)

/** lx_dtypes `medications` section field: the patient's medication list. */
const MEDICATIONS_FIELD_KEY = 'medications'

function sectionMedicationField(section: ReportSectionBlock) {
  return section.sectionKind === 'medications'
    ? section.fields.find((field) => field.key === MEDICATIONS_FIELD_KEY)
    : undefined
}

const templateListsPatientMedications = computed(() =>
  sectionBlocks.value.some(sectionMedicationField)
)

const activePatientMedications = computed(() =>
  patientMedications.value.filter((item) => item.active)
)

function formatPatientMedication(item: PatientMedicationLedgerRecord): string {
  const dosage =
    item.dosage === null
      ? ''
      : typeof item.dosage === 'object'
        ? JSON.stringify(item.dosage)
        : String(item.dosage)
  const dose = [dosage, item.unit || ''].filter(Boolean).join(' ')
  const details = [dose, item.intakeTimes.join(', ')].filter(Boolean).join(' · ')
  const indication = item.medicationIndication ? ` (${item.medicationIndication})` : ''
  return `${item.medication}${details ? `: ${details}` : ''}${indication}`
}

async function loadPatientMedications(): Promise<void> {
  const generation = ++patientMedicationsGeneration
  const patientId = flow.selectedPatientId
  patientMedications.value = []
  patientMedicationsError.value = null
  patientMedicationsLoading.value = false
  if (!patientId || !templateListsPatientMedications.value) {
    return
  }
  patientMedicationsLoading.value = true
  try {
    const ledger = await patientService.getMedicalLedger(patientId)
    if (generation === patientMedicationsGeneration) {
      patientMedications.value = ledger.medications
    }
  } catch (error: unknown) {
    if (generation === patientMedicationsGeneration) {
      patientMedicationsError.value = reportingApiErrorMessage(
        error,
        'Die Medikationsliste des Patienten konnte nicht geladen werden.'
      )
    }
  } finally {
    if (generation === patientMedicationsGeneration) {
      patientMedicationsLoading.value = false
    }
  }
}

watch([() => flow.selectedPatientId, templateListsPatientMedications], loadPatientMedications, {
  immediate: true
})

watch(selectedKbModule, () => {
  void refreshTemplatesForExamination()
})

function normalizePositiveId(value: unknown): number | null {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) {
    return null
  }
  const integerId = Math.trunc(parsed)
  return integerId > 0 ? integerId : null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value)
}

function readRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {}
}

function readListPayload(value: unknown): unknown[] {
  if (isUnknownArray(value)) {
    return value
  }
  const results = readRecord(value).results
  if (isUnknownArray(results)) {
    return results
  }
  throw new TypeError('Reporting list response must contain an array.')
}

function requireReportListItem(value: unknown, patientExaminationId: number): PatientExaminationReportListItem {
  const reportRecord = readRecord(value)
  const reportId = reportRecord.id
  const version = reportRecord.version
  if (
    reportRecord.patientExaminationId !== patientExaminationId ||
    !isPositiveReportInteger(reportId) ||
    !isPositiveReportInteger(version) ||
    (reportRecord.status !== 'draft' && reportRecord.status !== 'final')
  ) {
    throw new Error('Die Berichtsliste enthält einen ungültigen Eintrag.')
  }
  const report: PatientExaminationReportListItem = {
    patientExaminationId,
    id: reportId,
    version,
    status: reportRecord.status,
    sourceDocumentIds: parseSourceDocumentIds(reportRecord.sourceDocumentIds ?? [])
  }
  const names = readRecord(reportRecord.dtypesRecord).patientInterventions
  if (names !== undefined) {
    if (!isInterventionList(names)) throw new TypeError('Ungültige Interventionen im Bericht.')
    report.patientInterventions = names
  }
  copyOptionalStringFields(reportRecord, report, [
    'templateName',
    'updatedAt',
    'renderedText',
    'knowledgeBaseModule',
    'knowledgeBaseVersion',
    'templateVersion',
    'templateHash'
  ])
  return report
}

function copyOptionalStringFields(
  source: Record<string, unknown>,
  target: object,
  fields: string[]
) {
  for (const field of fields) {
    const value = source[field]
    if (typeof value === 'string') {
      Object.assign(target, { [field]: value })
    }
  }
}

function historicalReportMatchesTemplate(
  report: PatientExaminationReportListItem,
  template: ReportTemplatePayload
): boolean {
  const identity = template.identity
  return (
    !!report.knowledgeBaseModule &&
    !!report.knowledgeBaseVersion &&
    !!report.templateVersion &&
    !!report.templateHash &&
    report.knowledgeBaseModule === identity.moduleName &&
    report.knowledgeBaseVersion === identity.knowledgeBaseVersion &&
    report.templateVersion === identity.templateVersion &&
    report.templateHash === identity.templateHash
  )
}

async function loadReportRenderedText(report: PatientExaminationReportListItem): Promise<string> {
  const response = await axiosInstance.get<unknown>(
    r(endpoints.report.patientExaminationReportById(report.id))
  )
  const detail = requireReportListItem(response.data, report.patientExaminationId)
  const identityFields = [
    'id', 'version', 'status', 'templateName', 'knowledgeBaseModule',
    'knowledgeBaseVersion', 'templateVersion', 'templateHash'
  ] as const
  if (
    typeof detail.renderedText !== 'string' ||
    identityFields.some((field) => detail[field] !== report[field])
  ) {
    throw new Error('Die Berichtsdetails stimmen nicht mit der Berichtsliste überein. Bitte neu laden.')
  }
  return detail.renderedText
}

async function appendIndicationPayload(
  payloads: unknown[],
  errors: string[],
  errorKey: string,
  request: () => Promise<{ data: unknown }>
) {
  try {
    const response = await request()
    payloads.push(response.data)
  } catch {
    errors.push(errorKey)
  }
}

async function appendSelectedExaminationListPayload(
  payloads: unknown[],
  errors: string[],
  selectedExaminationId: number
) {
  if (normalizeReportingIndicationOptions(payloads).length) {
    return
  }
  try {
    const listRes = await axiosInstance.get<unknown>(dtypesApi('examinations/'))
    const selectedRow = readListPayload(listRes.data).find(
      (entry) => normalizePositiveId(readRecord(entry).id) === selectedExaminationId
    )
    if (selectedRow) {
      payloads.push(selectedRow)
    }
  } catch {
    errors.push('examination-list')
  }
}

function applyLoadedIndicationOptions(
  context: EditorContext | undefined,
  payloads: unknown[],
  errors: string[]
) {
  if (!isEditorContextCurrent(context)) {
    return
  }
  indicationOptions.value = normalizeReportingIndicationOptions(payloads)
    .map((option) => ({
      ...option,
      choices: option.choices
        .slice()
        .sort((a, b) => a.label.localeCompare(b.label, 'de', { numeric: true }))
    }))
    .sort((a, b) => a.label.localeCompare(b.label, 'de', { numeric: true }))
  if (!indicationOptions.value.length && errors.length) {
    indicationOptionsError.value =
      'Die Indikationen konnten nicht geladen werden. Bitte versuchen Sie es erneut.'
  }
  indicationOptionsLoading.value = false
}

async function loadIndicationCatalog(context?: EditorContext) {
  const patientExaminationId = context?.patientExaminationId ?? flow.patientExaminationId
  const selectedExaminationId = context?.selectedExaminationId ?? flow.selectedExaminationId

  if (!patientExaminationId && !selectedExaminationId) {
    indicationOptions.value = []
    indicationOptionsError.value = null
    indicationOptionsLoading.value = false
    return
  }

  indicationOptionsLoading.value = true
  indicationOptionsError.value = null

  const indicationPayloads: unknown[] = []
  const loadErrors: string[] = []

  if (patientExaminationId) {
    await appendIndicationPayload(indicationPayloads, loadErrors, 'patient-examination', () =>
      axiosInstance.get(r(endpoints.examination.patientExaminationDetail(patientExaminationId)))
    )
  }

  if (selectedExaminationId) {
    await appendIndicationPayload(indicationPayloads, loadErrors, 'indication-catalog', () => {
      const catalogContext = getCatalogContext()
      return axiosInstance.get<unknown>(
        dtypesApi(`examinations/${String(selectedExaminationId)}/indications/`),
        {
          params: {
            module_name: catalogContext?.moduleName,
            module_version: catalogContext?.moduleVersion,
            patient_examination_id: patientExaminationId || undefined
          }
        }
      )
    })
    await appendIndicationPayload(indicationPayloads, loadErrors, 'examination-detail', () =>
      axiosInstance.get(dtypesApi(`examinations/${String(selectedExaminationId)}/`))
    )
    await appendSelectedExaminationListPayload(
      indicationPayloads,
      loadErrors,
      selectedExaminationId
    )
  }

  applyLoadedIndicationOptions(context, indicationPayloads, loadErrors)
}

function clearMessages() {
  errorMessage.value = null
  successMessage.value = null
  documentationCompleted.value = false
}

function clearReportPresentation() {
  clearMessages()
  historicalReadOnlyReport.value = null
  reportRevision.value = null
  lastSaveStatus.value = null
  saveWarnings.value = []
  persistedArtifacts.value = null
}

function confirmDiscardConflictedDraft() {
  if (flow.draftPersistenceStatus !== 'conflict') {
    return
  }
  const accepted = window.confirm(
    'Lokale, nicht gespeicherte Änderungen werden verworfen. Der aktuelle Serverstand wird danach neu geladen. Fortfahren?'
  )
  if (!accepted) {
    return
  }
  if (!flow.discardConflictedLocalDraft()) {
    return
  }
  router.go(0)
}

function getSectionDraft(sectionName: string): ReportTemplateSectionDraft {
  return (
    flow.templateSectionDrafts[sectionName] ?? {
      note: '',
      includePatientData: false,
      includeExaminationData: false
    }
  )
}

function onSectionDraftNote(sectionName: string, note: string) {
  flow.setTemplateSectionDraft(sectionName, { note })
}

function onRenderedReportInput(value: string) {
  flow.setRenderedReportText(value, 'manual', flow.reportAiModel)
}

function resetRenderedReportText() {
  flow.setRenderedReportText('', 'generated')
}

function onSectionDraftToggle(
  sectionName: string,
  key: 'includePatientData' | 'includeExaminationData',
  value: boolean
) {
  flow.setTemplateSectionDraft(sectionName, { [key]: value })
}

function isSectionConfigured(sectionName: string): boolean {
  const draft = getSectionDraft(sectionName)
  return !!draft.note.trim() || draft.includePatientData || draft.includeExaminationData
}

function buildPatientDataPayload(): SaveReportSubmissionRequest['patientData'] {
  const patient = selectedPatient.value
  if (!patient) {
    return {}
  }
  return {
    patientBirthDate: formatDateOnly(patient.dob),
    patientGender: patient.gender || null,
    firstName: patient.firstName || null,
    lastName: patient.lastName || null,
    center:
      'center' in patient && typeof patient.center === 'string' ? patient.center || null : null
  }
}

function buildPatientContextText(): string {
  const patient = selectedPatient.value
  if (!patient) {
    return ''
  }
  const parts = [
    patient.firstName || null,
    patient.lastName || null,
    patientGenderLabel.value,
    formatDateOnly(patient.dob)
  ].filter(Boolean)
  return parts.length ? `Patient: ${parts.join(' · ')}` : ''
}

function buildExaminationContextText(): string {
  const examinationName = selectedExaminationName.value
  if (!examinationName) {
    return ''
  }
  const label = localizedConceptLabel(coreConcepts.value?.examination, examinationName)
  const heading = flow.selectedReportLanguage === 'de' ? 'Untersuchung' : 'Examination'
  return `${heading}: ${label || selectedExaminationDisplayName.value || ''}`
}

function localizedConceptLabel(
  concepts: CoreConceptBase[] | undefined,
  conceptName: string
): string | null {
  const concept = concepts?.find((entry) => entry.name === conceptName)
  if (!concept) {
    return null
  }
  return (flow.selectedReportLanguage === 'de' ? concept.nameDe : concept.nameEn) || null
}

function getFindingDefinition(findingName: string): Finding | null {
  return findingsByName.value.get(findingName) || null
}

function getFindingLabel(findingName: string): string {
  const localized = localizedConceptLabel(coreConcepts.value?.finding, findingName)
  if (localized) {
    return localized
  }
  const definition = getFindingDefinition(findingName)
  return definition
    ? getFindingCatalogLocalizedName(definition, flow.selectedReportLanguage)
    : findingName
}

function getClassificationLabel(findingName: string, classificationName: string): string {
  const localized = localizedConceptLabel(coreConcepts.value?.classification, classificationName)
  if (localized) {
    return localized
  }
  const definition = getFindingDefinition(findingName)
  const classification = mergeFindingClassifications(definition).find(
    (entry) => entry.name === classificationName
  )
  return classification
    ? getFindingCatalogLocalizedName(classification, flow.selectedReportLanguage)
    : classificationName
}

function getClassificationChoiceLabel(
  findingName: string,
  classificationName: string,
  choiceName: string
): string {
  const localized = localizedConceptLabel(coreConcepts.value?.classificationChoice, choiceName)
  if (localized) {
    return localized
  }
  const definition = getFindingDefinition(findingName)
  const classification = mergeFindingClassifications(definition).find(
    (entry) => entry.name === classificationName
  )
  const choice = classification?.choices.find((entry) => entry.name === choiceName)
  return choice ? getFindingCatalogLocalizedName(choice, flow.selectedReportLanguage) : choiceName
}

function hasLocalizedCatalogLabel(
  concepts: CoreConceptBase[] | undefined,
  name: string,
  catalogLabel: string | undefined
): boolean {
  if (catalogLabel) {
    return true
  }
  const concept = concepts?.find((entry) => entry.name === name)
  return Boolean(
    concept && (flow.selectedReportLanguage === 'de' ? concept.nameDe : concept.nameEn)
  )
}

function countMissingClassificationLabels(finding: Finding): number {
  const language = flow.selectedReportLanguage
  let missing = 0
  for (const classification of mergeFindingClassifications(finding)) {
    if (
      !hasLocalizedCatalogLabel(
        coreConcepts.value?.classification,
        classification.name,
        language === 'de' ? classification.nameDe : classification.nameEn
      )
    ) {
      missing += 1
    }
    for (const choice of classification.choices) {
      if (
        !hasLocalizedCatalogLabel(
          coreConcepts.value?.classificationChoice,
          choice.name,
          language === 'de' ? choice.nameDe : choice.nameEn
        )
      ) {
        missing += 1
      }
    }
  }
  return missing
}

function countMissingCatalogLabels(): number {
  const language = flow.selectedReportLanguage
  return findingCatalog.value.reduce((missing, finding) => {
    const findingLabelMissing = hasLocalizedCatalogLabel(
      coreConcepts.value?.finding,
      finding.name,
      language === 'de' ? finding.nameDe : finding.nameEn
    )
      ? 0
      : 1
    return missing + findingLabelMissing + countMissingClassificationLabels(finding)
  }, 0)
}

const findingCatalogLocalizationWarning = computed(() => {
  const language = flow.selectedReportLanguage
  const missing = countMissingCatalogLabels()
  if (!missing) {
    return null
  }
  const languageLabel = language === 'de' ? 'deutsche' : 'englische'
  return `Für ${String(missing)} Katalogeinträge fehlen ${languageLabel} Bezeichnungen. Andere verfügbare Bezeichnungen werden bevorzugt.`
})

function getDescriptorLabel(descriptorName: string): string {
  const localized = localizedConceptLabel(
    coreConcepts.value?.classificationChoiceDescriptor,
    descriptorName
  )
  if (localized) {
    return localized
  }
  return (
    descriptorLabelsForSections(
      selectedTemplate.value?.reportSections ?? [],
      flow.selectedReportLanguage
    ).get(normalizeKnowledgeKey(descriptorName)) || descriptorName.replace(/_/g, ' ')
  )
}

function formatDescriptorValue(descriptorName: string, value: unknown): string {
  const descriptor = coreConcepts.value?.classificationChoiceDescriptor.find(
    (entry) => entry.name === descriptorName
  )
  const unit = descriptor?.unit
    ? coreConcepts.value?.unit.find((entry) => entry.name === descriptor.unit)
    : null
  const abbreviation = unit?.abbreviation?.trim() || ''
  const label = getDescriptorLabel(descriptorName)
  const suffix =
    abbreviation && !label.toLocaleLowerCase('de').includes(abbreviation.toLocaleLowerCase('de'))
      ? ` ${abbreviation}`
      : ''
  return `${label}: ${String(value)}${suffix}`
}

function formatRuntimeFindingSummary(
  finding: ReportTemplateRuntimePatientFindingInput,
  verbosity: ReportVerbosity = 'standard'
): string {
  const classifications = finding.classificationChoices
    .map((choice) => {
      const descriptorText = choice.descriptors.length
        ? ` (${choice.descriptors
            .map((descriptor) =>
              formatDescriptorValue(
                descriptor.classificationChoiceDescriptor,
                descriptor.descriptorValue
              )
            )
            .join(', ')})`
        : ''
      return `${getClassificationLabel(finding.finding, choice.classification)}: ${getClassificationChoiceLabel(
        finding.finding,
        choice.classification,
        choice.classificationChoice
      )}${descriptorText}`
    })
    .concat(
      (finding.interventions || []).map(
        ({ intervention: name }) =>
          `Intervention: ${localizedConceptLabel(coreConcepts.value?.intervention, name) || name}`
      )
    )
    .join(verbosity === 'detailed' ? '\n  - ' : verbosity === 'short' ? '; ' : ' · ')

  const findingLabel = getFindingLabel(finding.finding)
  if (!classifications) {
    return findingLabel
  }
  return verbosity === 'detailed'
    ? `${findingLabel}:\n  - ${classifications}`
    : `${findingLabel}: ${classifications}`
}

function getSectionDraftFindings(sectionName: string): ReportTemplateRuntimePatientFindingInput[] {
  const section = sectionBlocks.value.find((entry) => entry.name === sectionName)
  const payload = currentPayload.value
  if (!section || !payload) {
    return []
  }
  const allowedFindings = new Set(section.findings.map((finding) => finding.finding))
  return payload.patientFindings.filter((finding) => allowedFindings.has(finding.finding))
}

async function ensurePatientsLoaded() {
  if (!patientStore.patients.length) {
    await patientStore.fetchPatients()
  }
}

async function ensureExaminationsLoaded() {
  if (!examinationStore.exams.length) {
    await examinationStore.fetchExaminations()
  }
}

function applyFindingCatalog(context: EditorContext | undefined, findings: Finding[]) {
  if (isEditorContextCurrent(context)) {
    findingCatalog.value = findings
  }
}

function applyFindingCatalogError(context: EditorContext | undefined, error: unknown) {
  if (!isEditorContextCurrent(context)) {
    return
  }
  findingCatalog.value = []
  const status = reportingApiError(error).response?.status
  findingCatalogError.value =
    status === 401 || status === 403
      ? 'Der Zugriff auf den Befundkatalog wurde abgelehnt. Bitte Anmeldung und Berechtigungen prüfen.'
      : reportingApiErrorMessage(error, 'Der Befundkatalog konnte nicht geladen werden.')
}

async function loadFindingCatalog(context?: EditorContext) {
  if (isEditorContextCurrent(context)) {
    findingCatalogError.value = null
  }
  const examinationId = context?.selectedExaminationId ?? flow.selectedExaminationId
  if (!examinationId) {
    applyFindingCatalog(context, [])
    return
  }
  const catalogContext = getCatalogContext()

  try {
    const findings = await findingsApi.getExaminationFindings(examinationId, catalogContext)
    applyFindingCatalog(context, findings)
  } catch (error: unknown) {
    applyFindingCatalogError(context, error)
  }
}

function clearUnavailableTemplateContext(context: EditorContext | undefined) {
  if (!isEditorContextCurrent(context)) {
    return
  }
  coreConcepts.value = null
  applyTemplateOptions([])
  templateStatusMessage.value =
    'Vorlagen werden angeboten, sobald eine Terminologie aktiviert wurde.'
}

function applyReportingProjection(
  context: EditorContext | undefined,
  examName: string,
  projection: Awaited<ReturnType<typeof fetchExaminationReportingContext>>
) {
  if (!isEditorContextCurrent(context)) {
    return
  }
  coreConcepts.value = projection.concepts
  applyTemplateOptions(projection.reportTemplates)
  const examLabel = selectedExaminationDisplayName.value || examName
  templateStatusMessage.value = projection.reportTemplates.length
    ? `${String(projection.reportTemplates.length)} Vorlage(n) für "${examLabel}" geladen.`
    : `Keine Vorlagen für "${examLabel}" gefunden.`
}

function applyReportingProjectionError(context: EditorContext | undefined, error: unknown) {
  if (!isEditorContextCurrent(context)) {
    return
  }
  coreConcepts.value = null
  applyTemplateOptions([])
  coreConceptsError.value = reportingApiErrorMessage(
    error,
    'Der versionierte Reporting-Kontext konnte nicht geladen werden.'
  )
}

async function refreshTemplatesForExamination(context?: EditorContext) {
  if (isEditorContextCurrent(context)) {
    templateStatusMessage.value = null
    coreConceptsError.value = null
  }
  const bundle = terminology.activeBundle
  if (!bundle || !selectedKbModule.value) {
    clearUnavailableTemplateContext(context)
    return
  }
  const examName = selectedExaminationName.value
  if (!examName) {
    return
  }
  const reportingContext = getCatalogContext()
  if (!reportingContext) {
    return
  }
  try {
    const projection = await fetchExaminationReportingContext(
      reportingContext.moduleName,
      reportingContext.moduleVersion,
      examName
    )
    applyReportingProjection(context, examName, projection)
  } catch (error: unknown) {
    applyReportingProjectionError(context, error)
  }
}

async function loadPatientExaminationKnowledgeBaseIdentity(context: EditorContext): Promise<void> {
  const response = await axiosInstance.get(
    r(endpoints.examination.patientExaminationDetail(context.patientExaminationId))
  )
  if (!isEditorContextCurrent(context)) {
    return
  }
  patientExaminationDetail.value = readRecord(response.data)
  getCatalogContext()
}

function buildDraftFindingsPayload(): SaveReportSubmissionRequest['findings'] {
  const payload = currentPayload.value
  if (!payload) {
    return []
  }
  const definitions = sectionBlocks.value.flatMap((section) => section.findings)
  return payload.patientFindings.map((finding) => ({
    ...(finding.patientFindingId ? { patientFindingId: finding.patientFindingId } : {}),
    ...(finding.localId && isUuid(finding.localId) ? { instanceId: finding.localId } : {}),
    finding: finding.finding,
    classifications: finding.classificationChoices.map((choice) => {
      const descriptors =
        definitions
          .filter((definition) => definition.finding === finding.finding)
          .flatMap((definition) => definition.classifications)
          .find((classification) => classification.classification === choice.classification)
          ?.input?.choices.find((definition) => definition.name === choice.classificationChoice)
          ?.descriptors.filter((descriptor) => descriptor.type === 'numeric') ?? []
      const numericalDescriptors = Object.fromEntries(
        descriptors.map(({ name, numericMin, numericMax }) => {
          const value =
            choice.descriptors.find(
              (descriptor) => descriptor.classificationChoiceDescriptor === name
            )?.descriptorValue ?? null
          if (
            numericMin === null ||
            numericMax === null ||
            (value !== null && (typeof value !== 'number' || !Number.isFinite(value)))
          ) {
            throw new Error(`Ungültige numerische Angabe für ${getDescriptorLabel(name)}.`)
          }
          return [
            name,
            { min: numericMin, max: numericMax, mean: numericMin / 2 + numericMax / 2, value }
          ]
        })
      )
      return {
        classification: choice.classification,
        classificationChoice: choice.classificationChoice,
        ...(descriptors.length ? { numericalDescriptors } : {})
      }
    }),
    interventions: (finding.interventions || []).map(
      ({ intervention, state, date, timeStart, timeEnd }) => ({
        intervention,
        state,
        date,
        timeStart,
        timeEnd
      })
    )
  }))
}

function buildEditorPayload(): Record<string, unknown> {
  return {
    source: 'reporting_route_report_editor',
    routePatientExaminationId: route.params.patient_examination_id,
    indications: normalizedIndications.value,
    template: {
      moduleName: selectedKbModule.value,
      templateName: selectedTemplateName.value,
      sections: sectionBlocks.value.map((section) => ({
        name: section.name,
        title: section.title,
        subtitle: section.subtitle,
        draft: getSectionDraft(section.name),
        findings: getSectionDraftFindings(section.name)
      }))
    },
    runtimeDraftPayload: currentPayload.value,
    reportLanguage: flow.selectedReportLanguage,
    reportTextMode: reportTextManuallyEdited.value ? 'manual' : 'generated',
    savedAt: new Date().toISOString()
  }
}

function appendOptionalSectionContext(lines: string[], draft: ReportTemplateSectionDraft) {
  if (draft.includePatientData) {
    const patientText = buildPatientContextText()
    if (patientText) {
      lines.push(patientText)
    }
  }
  if (draft.includeExaminationData) {
    const examinationText = buildExaminationContextText()
    if (examinationText) {
      lines.push(examinationText)
    }
  }
}

function appendSectionFindingSummaries(lines: string[], sectionName: string) {
  const findings = getSectionDraftFindings(sectionName)
  if (!findings.length) {
    return
  }
  const summaries = findings.map((finding) =>
    formatRuntimeFindingSummary(finding, flow.selectedReportVerbosity)
  )
  if (flow.selectedReportVerbosity === 'short') {
    lines.push(summaries.join('; '))
    return
  }
  lines.push(...summaries.map((summary) => `- ${summary}`))
}

function buildGeneratedSection(section: ReportSectionBlock): string[] {
  const draft = getSectionDraft(section.name)
  const lines: string[] = []
  appendOptionalSectionContext(lines, draft)
  appendSectionIndications(lines, section)
  appendSectionPatientMedications(lines, section)
  const note = draft.note.trim()
  if (note) {
    lines.push(note)
  }
  appendSectionFindingSummaries(lines, section.name)
  return lines
}

/** Canonical lx_dtypes section field key that places examination indications. */
const INDICATION_FIELD_KEY = 'indication'

function sectionIndicationField(section: ReportSectionBlock) {
  return section.fields.find((field) => field.key === INDICATION_FIELD_KEY)
}

function appendSectionIndications(lines: string[], section: ReportSectionBlock) {
  const field = sectionIndicationField(section)
  if (!field) {
    return
  }
  const indicationLines = buildIndicationLines()
  if (!indicationLines.length) {
    return
  }
  const fallbackLabel = flow.selectedReportLanguage === 'en' ? 'Indication' : 'Indikation'
  lines.push(`${field.label?.trim() || fallbackLabel}:\n${indicationLines.join('\n')}`)
}

function appendSectionPatientMedications(lines: string[], section: ReportSectionBlock) {
  const field = sectionMedicationField(section)
  if (!field || !activePatientMedications.value.length) {
    return
  }
  const fallbackLabel =
    flow.selectedReportLanguage === 'en' ? 'Current medications' : 'Aktuelle Medikation'
  const entries = activePatientMedications.value.map((item) => `- ${formatPatientMedication(item)}`)
  lines.push(`${field.label?.trim() || fallbackLabel}:\n${entries.join('\n')}`)
}

function buildIndicationLines(): string[] {
  return flow.indications.flatMap((row) => {
    const option = indicationOptionsForEditor.value.find(
      (item) => item.id === row.examinationIndicationId
    )
    if (!option) return []
    const choice = option.choices.find((item) => item.id === row.indicationChoiceId)
    return [`- ${option.label}${choice ? `: ${choice.label}` : ''}`]
  })
}

function buildAdditionalFindings(): ReportTemplateRuntimePatientFindingInput[] {
  const assignedFindings = new Set(
    sectionBlocks.value.flatMap((section) => section.findings.map((item) => item.finding))
  )
  return (currentPayload.value?.patientFindings || []).filter(
    (item) => !assignedFindings.has(item.finding)
  )
}

function buildGeneratedReportSections() {
  // A template that declares the indication field owns its placement; the
  // standalone section only covers templates without that field.
  const templatePlacesIndications = sectionBlocks.value.some(sectionIndicationField)
  return [
    {
      title: flow.selectedReportLanguage === 'en' ? 'Indications' : 'Indikationen',
      lines: templatePlacesIndications ? [] : buildIndicationLines(),
      showEmpty: false
    },
    {
      title: flow.selectedReportLanguage === 'en' ? 'Interventions' : 'Interventionen',
      lines: (selectedInterventions.value ?? []).map(
        (name) => `- ${localizedConceptLabel(coreConcepts.value?.intervention, name) || name}`
      ),
      showEmpty: false
    },
    ...sectionBlocks.value.map((section) => ({
      title: section.title,
      lines: buildGeneratedSection(section),
      showEmpty: true
    })),
    {
      title: flow.selectedReportLanguage === 'en' ? 'Additional findings' : 'Weitere Befunde',
      lines: buildAdditionalFindings().map(
        (item) => `- ${formatRuntimeFindingSummary(item, flow.selectedReportVerbosity)}`
      ),
      showEmpty: false
    }
  ]
}

function buildGeneratedReportText(): string {
  const sections = buildGeneratedReportSections()
  const preview = flow.mediaPreload?.latestReport
  const fallbackAnonymizedText =
    preview?.patientExaminationId === flow.patientExaminationId
      ? preview.anonymizedText?.trim() || ''
      : ''
  if (!sections.some((section) => section.lines.length) && fallbackAnonymizedText) {
    return fallbackAnonymizedText
  }
  return [
    `# ${selectedTemplateDisplayName.value}`,
    ...sections
      .filter((section) => section.showEmpty || section.lines.length)
      .flatMap((section) => [
        `## ${section.title}`,
        ...(section.lines.length ? [section.lines.join('\n')] : [])
      ])
  ].join('\n\n')
}

function clearActiveReportForEmptyHistory() {
  selectedSourceDocuments.value = []
  sourceDocumentsChanged.value = false
  flow.setActiveReportId(null)
  successMessage.value =
    'Kein bestehender Bericht gefunden. Das nächste Speichern erstellt einen neuen Bericht.'
}

function resolveHistoricalTemplate(report: PatientExaminationReportListItem) {
  if (!report.templateName) {
    return null
  }
  return (
    (selectedTemplate.value?.name === report.templateName ? selectedTemplate.value : null) ||
    templateOptions.value.find((template) => template.name === report.templateName) ||
    null
  )
}

function requireHistoricalTemplate(report: PatientExaminationReportListItem) {
  const historicalTemplate = resolveHistoricalTemplate(report)
  if (!report.templateName || !historicalTemplate) {
    historicalReadOnlyReport.value = report
    throw new Error(
      `Die im historischen Bericht referenzierte Vorlage "${report.templateName || 'unbekannt'}" ist in der aktiven Terminologieversion nicht verfügbar. Der Bericht wurde nicht aktiviert.`
    )
  }
  if (!historicalReportMatchesTemplate(report, historicalTemplate)) {
    historicalReadOnlyReport.value = report
    throw new Error(
      `Die Vorlagenidentität des historischen Berichts stimmt nicht mit der aktuell veröffentlichten Vorlage "${report.templateName}" überein. Der Bericht wurde nicht aktiviert.`
    )
  }
  if (report.templateName !== flow.selectedTemplateName) {
    historicalReadOnlyReport.value = report
    throw new Error(
      `Der gespeicherte Bericht verwendet die Vorlage "${report.templateName}". Bitte diese Vorlage oben wählen, um ihn zu bearbeiten.`
    )
  }
  if (!draftMatchesSelectedTemplate.value) {
    historicalReadOnlyReport.value = report
    throw new Error('Der Bericht passt nicht zum aktiven Entwurf und wurde nicht aktiviert.')
  }
}

function applyLoadedReport(report: PatientExaminationReportListItem, renderedText?: string) {
  if (report.patientInterventions && currentPayload.value?.patientInterventions === undefined) {
    flow.setPatientInterventions(report.patientInterventions)
  }
  selectedSourceDocuments.value = report.sourceDocumentIds
  sourceDocumentsChanged.value = false
  flow.setActiveReportId(report.id)
  reportRevision.value = { id: report.id, version: report.version }
  if (typeof renderedText === 'string') {
    flow.setRenderedReportText(renderedText, 'manual')
  }
  successMessage.value = renderedText === undefined
    ? 'Der aktuelle Berichtstext wurde beibehalten.'
    : `Der Bericht wurde geladen (Version ${String(report.version)}).`
}

async function applyLatestReportResponse(
  responseData: unknown,
  context: EditorContext,
  restoredId: number | null,
  canReplaceText: () => boolean
): Promise<void> {
  if (!isEditorContextCurrent(context)) {
    return
  }
  const items = readListPayload(responseData)
  const index = restoredId === null ? 0 : items.findIndex((row) => readRecord(row).id === restoredId)
  if (index < 0 || !items.length) {
    if (flow.activeReportId !== null) {
      throw new Error('Der verknüpfte Bericht wurde nicht gefunden. Bitte die Berichtsliste prüfen.')
    }
    clearActiveReportForEmptyHistory()
    return
  }
  const report = requireReportListItem(items[index], context.patientExaminationId)
  const renderedText = report.renderedText ?? (await loadReportRenderedText(report))
  if (!isEditorContextCurrent(context)) return
  requireHistoricalTemplate({ ...report, renderedText })
  applyLoadedReport(report, canReplaceText() ? renderedText : undefined)
}

async function loadLatestReportMeta(context: EditorContext, initial = false) {
  const restoredId = initial ? flow.activeReportId : null
  const priorText = flow.renderedReportText
  const priorModel = flow.reportAiModel
  const priorMode = flow.reportTextMode
  const canReplaceText = () =>
    !(initial && priorMode === 'manual') &&
    priorMode === flow.reportTextMode &&
    priorText === flow.renderedReportText &&
    priorModel === flow.reportAiModel
  const { patientExaminationId } = context
  loading.value = true
  clearReportPresentation()
  try {
    const response = await axiosInstance.get<unknown>(
      r(endpoints.report.patientExaminationReportsByPatientExamination(patientExaminationId)),
      { params: { only_mine: true } }
    )
    await applyLatestReportResponse(response.data, context, restoredId, canReplaceText)
  } catch (e: unknown) {
    if (!isEditorContextCurrent(context)) {
      return
    }
    errorMessage.value = reportingApiErrorMessage(e, 'Fehler beim Laden bestehender Berichte.')
  } finally {
    if (isEditorContextCurrent(context)) {
      loading.value = false
    }
  }
}

function resolveSaveSubmissionContext(): (EditorContext & { templateName: string }) | null {
  const context = captureEditorContext()
  if (!context) {
    errorMessage.value = 'Keine Patientenuntersuchung ausgewählt.'
    return null
  }
  const templateName = selectedTemplateName.value
  if (!canSave.value || !templateName) {
    errorMessage.value =
      'Speichern ist erst mit einer verifizierten, zur aktiven Terminologie passenden Vorlage möglich.'
    return null
  }
  return { ...context, templateName }
}

function buildSaveTemplateIdentity() {
  const activeBundle = terminology.activeBundle
  const templateIdentity = currentRuntimeDraft.value?.templateIdentity
  return {
    knowledgeBaseModule: activeBundle ? activeBundle.moduleName : '',
    knowledgeBaseVersion: activeBundle ? activeBundle.version : '',
    templateVersion: templateIdentity?.templateVersion || '',
    templateHash: templateIdentity?.templateHash || ''
  }
}

function buildSaveSubmissionPayload(
  status: ReportSubmissionStatus,
  context: EditorContext & { templateName: string },
  findings: SaveReportSubmissionRequest['findings']
): SaveReportSubmissionRequest {
  const payload: SaveReportSubmissionRequest = {
    patientExaminationId: context.patientExaminationId,
    templateName: context.templateName,
    ...buildSaveTemplateIdentity(),
    status,
    editorPayload: buildEditorPayload(),
    renderedText: renderedReportPreview.value,
    patientData: buildPatientDataPayload(),
    indications: normalizedIndications.value,
    patientInterventions: selectedInterventions.value,
    findings,
    ...(sourceDocumentsChanged.value
      ? { sourceDocumentIds: [...selectedSourceDocuments.value] }
      : {})
  }
  if (flow.activeReportId) {
    payload.reportId = flow.activeReportId
  }
  if (currentReportVersion.value) {
    payload.expectedVersion = currentReportVersion.value
  }
  return payload
}

function applySaveResponse(data: SaveReportSubmissionResponse) {
  flow.setActiveReportId(data.report.id)
  reportRevision.value = { id: data.report.id, version: data.report.version }
  sourceDocumentsChanged.value = false
  lastSaveStatus.value = requireReportSubmissionStatus(data.report.status)
  saveWarnings.value = data.warnings
  persistedArtifacts.value = data.persistedArtifacts || null
  documentationCompleted.value = data.report.status === 'final'
  successMessage.value = documentationCompleted.value
    ? `Die Dokumentation wurde erfolgreich abgeschlossen und der Bericht final gespeichert (Version ${String(data.report.version)}).`
    : data.created
      ? `Der Bericht wurde erstellt (Version ${String(data.report.version)}).`
      : `Der Bericht wurde aktualisiert (Version ${String(data.report.version)}).`
}

function applySaveError(error: unknown) {
  const versionConflict = reportingApiError(error).response?.data?.expectedVersion
  errorMessage.value =
    typeof versionConflict === 'string'
      ? `Versionskonflikt: ${versionConflict}`
      : reportingApiErrorMessage(error, 'Fehler beim Speichern des Berichts.')
}

async function saveReportSubmission(status: ReportSubmissionStatus) {
  const context = resolveSaveSubmissionContext()
  if (!context) {
    return
  }
  const operationGeneration = ++reportSaveGeneration

  pendingSaveStatus.value = status
  loading.value = true
  clearMessages()
  flow.setSavingFinalReport(status === 'final')

  try {
    await ensurePatientsLoaded()
    if (!isReportSaveOperationCurrent(context, operationGeneration)) {
      return
    }
    const findings = buildDraftFindingsPayload()

    const payload = buildSaveSubmissionPayload(status, context, findings)

    const response = await axiosInstance.post<unknown>(
      r(endpoints.report.saveReportSubmission),
      payload
    )
    if (!isReportSaveOperationCurrent(context, operationGeneration)) {
      return
    }
    const data = response.data
    assertReportSaveResponse(data, payload)

    applySaveResponse(data)
  } catch (e: unknown) {
    if (!isReportSaveOperationCurrent(context, operationGeneration)) {
      return
    }
    applySaveError(e)
  } finally {
    if (operationGeneration === reportSaveGeneration) {
      flow.setSavingFinalReport(false)
      loading.value = false
      pendingSaveStatus.value = null
    }
  }
}

let initializedContextKey: string | null = null
let initializationInFlightKey: string | null = null

type EditorInitialization = {
  generation: number
  patientExaminationId: number
  bundleKey: string
  contextKey: string
}

function resolveEditorInitialization(): EditorInitialization | null {
  if (!flow.patientExaminationId) {
    errorMessage.value = 'Bitte zuerst das Fall-Setup abschließen.'
    return null
  }
  if (!flow.currentRuntimeDraft) {
    errorMessage.value =
      'Der Befundentwurf wird vorbereitet. Diese Ansicht aktualisiert sich automatisch.'
    return null
  }
  const generation = editorContextGeneration
  const patientExaminationId = flow.patientExaminationId
  const bundleKey = terminology.activeBundleKey
  const contextKey = `${String(patientExaminationId)}:${flow.currentRuntimeDraft.payload.examination}:${bundleKey}`
  if (initializedContextKey === contextKey || initializationInFlightKey === contextKey) {
    return null
  }
  return { generation, patientExaminationId, bundleKey, contextKey }
}

function isInitializationCurrent(initialization: EditorInitialization): boolean {
  return (
    initialization.generation === editorContextGeneration &&
    initialization.patientExaminationId === flow.patientExaminationId &&
    initialization.bundleKey === terminology.activeBundleKey
  )
}

async function loadEditorContextDependencies(): Promise<EditorContext | undefined> {
  requireResolvedReportingExamination({
    catalog: examinationStore.examinationsDropdown,
    selectedExaminationId: flow.selectedExaminationId,
    examinationName: flow.currentRuntimeDraft?.payload.examination
  })
  const context = captureEditorContext() || undefined
  if (!context) {
    return undefined
  }
  await loadPatientExaminationKnowledgeBaseIdentity(context)
  if (!isEditorContextCurrent(context)) {
    return context
  }
  await Promise.all([loadFindingCatalog(context), refreshTemplatesForExamination(context)])
  if (!isEditorContextCurrent(context)) {
    return context
  }
  await loadIndicationCatalog(context)
  if (!isEditorContextCurrent(context)) {
    return context
  }
  await loadLatestReportMeta(context, true)
  return context
}

async function initializeEditorContext() {
  const initialization = resolveEditorInitialization()
  if (!initialization) {
    return
  }
  const { contextKey } = initialization
  initializationInFlightKey = contextKey
  errorMessage.value = null
  let context: EditorContext | undefined
  try {
    await Promise.all([ensurePatientsLoaded(), ensureExaminationsLoaded()])
    if (!isInitializationCurrent(initialization)) {
      return
    }
    context = await loadEditorContextDependencies()
    if (context && isEditorContextCurrent(context)) {
      initializedContextKey = contextKey
    }
  } catch (error: unknown) {
    if (!isEditorContextCurrent(context)) {
      return
    }
    errorMessage.value = reportingApiErrorMessage(
      error,
      'Der Berichtseditor konnte nicht vollständig vorbereitet werden. Bitte erneut versuchen.'
    )
  } finally {
    if (initializationInFlightKey === contextKey) {
      initializationInFlightKey = null
    }
  }
}

watch(
  [
    () => flow.patientExaminationId,
    () => flow.selectedExaminationId,
    resolvedSelectedExaminationId,
    () => Boolean(flow.currentRuntimeDraft),
    () => terminology.activeBundleKey
  ],
  () => {
    editorContextGeneration += 1
    reportSaveGeneration += 1
    sourceDocumentsChanged.value = false
    selectedSourceDocuments.value = []
    sourceDocumentOptions.value = null
    flow.setSavingFinalReport(false)
    loading.value = false
    pendingSaveStatus.value = null
    clearReportPresentation()
    patientExaminationDetail.value = null
    initializedContextKey = null
    setRequestContext(
      `${terminology.activeBundleKey}:${String(flow.patientExaminationId || '')}:${String(flow.selectedExaminationId || '')}`
    )
    void initializeEditorContext()
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  editorContextGeneration += 1
  reportSaveGeneration += 1
  if (pendingSaveStatus.value === 'final') {
    flow.setSavingFinalReport(false)
  }
})

onMounted(async () => {
  void vocabulary.load()
  await initializeEditorContext()
})
</script>

<style scoped>
.report-workspace-surface {
  border: 1px solid #d9e0ea;
  border-radius: 8px;
  box-shadow: 0 8px 18px rgba(20, 31, 48, 0.06);
  background: #fff;
}

.report-workspace-body {
  padding: 1rem;
}

.report-editor-toolbar {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1rem;
  padding: 1rem;
  border: 1px solid #d9e0ea;
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 8px 18px rgba(20, 31, 48, 0.06);
}

.tracking-label {
  letter-spacing: 0.08em;
}

.report-workspace-title {
  min-width: 0;
}

.report-editor-facts {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.report-editor-facts .report-editor-fact {
  max-width: min(100%, 22rem);
  padding: 0.25rem 0.55rem;
  border: 1px solid #d9e0ea;
  border-radius: 999px;
  color: #334155;
  background: #f8fafc;
  font-size: 0.8rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.report-workspace-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 0.75rem;
  flex-wrap: wrap;
}

.report-editor-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(21rem, 46%);
  gap: 1.25rem;
  align-items: start;
}

.report-editor-main {
  min-width: 0;
}

.section-status-row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.section-status-row .section-status-badge {
  padding: 0.25rem 0.55rem;
  border: 1px solid #d9e0ea;
  border-radius: 999px;
  color: #334155;
  background: #f8fafc;
  font-size: 0.78rem;
  font-weight: 700;
}

.section-preview-box {
  padding: 0.75rem;
  border: 1px solid #d9e0ea;
  border-radius: 8px;
  background: #f8fafc;
}

.report-writing-panel {
  flex: none;
  max-height: calc(100dvh - var(--editor-top) - 7rem);
  overflow-y: auto;
  background: #fff;
  border: 1px solid #d9e0ea;
  border-radius: 8px;
  padding: 0.75rem;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 0.5rem;
}

.report-section-note,
.report-text-editor {
  field-sizing: fixed;
  resize: none;
  overflow-y: auto;
  scrollbar-gutter: stable;
  line-height: 1.55;
  height: calc(4lh + 1rem);
}

.report-text-editor {
  height: min(calc(14lh + 1rem), 42dvh);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}

.section-toggle-row {
  padding: 0.75rem;
  border: 1px solid #d9e0ea;
  border-radius: 8px;
  background: #fff;
}

.report-preview-panel {
  position: sticky;
  --editor-top: calc(var(--report-header-height, 0px) + 0.5rem);
  top: var(--editor-top);
  display: flex;
  flex-direction: column;
  max-height: calc(100dvh - var(--editor-top) - 0.5rem);
  gap: 0.5rem;
}

.report-preview-card {
  border: 1px solid #e3e7ee;
  border-radius: 8px;
  background: #f7f9fc;
  box-shadow: 0 10px 24px rgba(20, 35, 60, 0.08);
  overflow-y: auto;
}

.report-preview-toolbar {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1rem;
  padding: 1rem 1rem 0.75rem;
  background: #fff;
  border-bottom: 1px solid #e9ecef;
}

.report-status-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 2rem;
  padding: 0.35rem 0.75rem;
  border-radius: 999px;
  font-size: 0.75rem;
  font-weight: 700;
  border: 1px solid transparent;
  white-space: nowrap;
}

.report-status-pill.compact {
  min-height: 1.75rem;
}

.report-status-pill.is-draft {
  color: #664d03;
  background: #fff3cd;
  border-color: #ffecb5;
}

.report-status-pill.is-final {
  color: #0f5132;
  background: #d1e7dd;
  border-color: #badbcc;
}

.report-status-pill.is-muted {
  color: #495057;
  background: #e9ecef;
  border-color: #dee2e6;
}

.report-preview-meta {
  display: grid;
  grid-template-columns: 1fr;
  gap: 0.5rem;
  padding: 0.875rem 1rem;
  border-bottom: 1px solid #e9ecef;
}

.report-preview-meta .report-preview-fact {
  display: flex;
  justify-content: space-between;
  gap: 1rem;
  font-size: 0.8rem;
}

.report-preview-meta .report-preview-label {
  color: #6c757d;
}

.report-preview-meta .report-preview-value {
  min-width: 0;
  text-align: right;
  color: #212529;
}

.report-technical-details {
  padding: 0 1rem 0.875rem;
  border-bottom: 1px solid #e9ecef;
  color: #6c757d;
  font-size: 0.8rem;
}

.report-technical-details .report-technical-toggle {
  width: fit-content;
  cursor: pointer;
}

.report-technical-details .report-technical-fact {
  display: flex;
  justify-content: space-between;
  gap: 1rem;
  margin-top: 0.5rem;
}

.report-technical-details .report-technical-value {
  color: #212529;
}

.report-preview-sheet {
  max-height: min(68vh, 780px);
  overflow: auto;
  margin: 1rem;
  padding: 0.5rem;
  background: #fff;
  border: 1px solid #e3e7ee;
  border-radius: 6px;
}

.report-preview-sheet .report-preview-text {
  margin: 0;
  white-space: pre-wrap;
  word-break: break-word;
  color: #1f2933;
  font-family: Georgia, 'Times New Roman', serif;
  font-size: 0.95rem;
  line-height: 1.65;
}

.report-preview-footer {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0.75rem;
  padding: 0 1rem 1rem;
}

.report-preview-footer .btn {
  margin-bottom: 0;
}

@media (max-width: 1199.98px) {
  .report-editor-layout {
    grid-template-columns: 1fr;
  }

  .report-preview-panel {
    display: contents;
  }

  .report-writing-panel {
    order: -2;
    position: sticky;
    top: var(--editor-top);
    z-index: 2;
    max-height: min(52dvh, calc(100dvh - var(--editor-top) - 6rem));
    padding: 0.5rem;
  }

  .report-text-editor {
    height: min(calc(8lh + 1rem), 24dvh);
  }

  .report-preview-card {
    order: -1;
  }
}

@media (max-width: 575.98px) {
  .report-editor-toolbar,
  .report-workspace-actions,
  .report-preview-toolbar {
    flex-direction: column;
    align-items: stretch;
  }

  .report-editor-facts .report-editor-fact {
    max-width: 100%;
    white-space: normal;
  }

  .report-preview-footer {
    grid-template-columns: 1fr;
  }
}
</style>
