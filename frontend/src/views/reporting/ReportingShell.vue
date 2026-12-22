<template>
  <div class="reporting-shell container-fluid py-4">
    <a
      class="reporting-skip-link"
      href="#reporting-workspace"
      >Zum Arbeitsbereich springen</a
    >

    <ReportingHeader
      ref="reportHeader"
      :patient="patientHeaderLabel"
      :birth-date="patientBirthDateLabel"
      :examination="examinationTypeLabel"
      :save-state="draftSummaryLabel"
      :failed="['conflict', 'error'].includes(flow.draftPersistenceStatus)"
      :next="nextStage"
    />
    <section
      class="reporting-command-bar mb-3"
      aria-label="Reporting-Kontext"
    >
      <div class="reporting-command-main">
        <div
          class="context-case-select"
          :class="{ 'has-exam': activePatientExaminationId && !missingPersistedExamination }"
        >
          <ReportingContextSelection
            v-if="!missingPersistedExamination"
            :active-patient-examination-id="activePatientExaminationId"
            :selected-patient-id="flow.selectedPatientId"
            :selected-examination-id="flow.selectedExaminationId"
            :patients="patients"
            :examinations="examinations"
            :patients-loading="patientsLoading"
            :examinations-loading="examinationsLoading"
            :patient-examination-creation-loading="patientExaminationCreationLoading"
            :creation-blocked="!newExaminationTemplate"
            @select-patient="onPatientSelection"
            @select-examination="onExaminationSelection"
            @create="createPatientExaminationContext"
            @restart="startNewPatientExamination"
          >
            <template #template-selection>
              <ReportingTemplatePicker
                :examination="newExaminationName"
                :language="flow.selectedReportLanguage"
                :disabled="patientExaminationCreationLoading"
                :preferred-bundle-key="preferredTerminologyKey"
                @select="newExaminationTemplate = $event"
                @choose-package="rememberTerminologyBundle"
              />
            </template>
          </ReportingContextSelection>
          <ReportingExaminationRecovery
            v-else-if="activePatientExaminationId"
            :key="activePatientExaminationId"
            :patient-examination-id="activePatientExaminationId"
            :examinations="examinations"
            :loading="examinationsLoading"
            :saving="examinationRecoverySaving"
            :error="examinationRecoveryError"
            @assign="assignMissingExamination"
          />

          <div
            v-if="activePatientExaminationId && !templateOverwriteOpen"
            class="reporting-template-control"
            data-testid="report-template-control"
          >
            <label
              class="form-label form-label-sm mb-1"
              for="report-template-select"
            >
              Berichtsvorlage
              <span
                class="text-danger"
                aria-hidden="true"
                >*</span
              >
            </label>
            <select
              id="report-template-select"
              class="form-select"
              data-testid="report-template-select"
              :value="flow.selectedTemplateName ?? ''"
              :disabled="templateLoading || !availableTemplates.length"
              aria-label="Berichtsvorlage auswählen"
              required
              @change="
                onTemplateSelectionChange(
                  ($event.target as HTMLSelectElement).value,
                  $event.target as HTMLSelectElement
                )
              "
            >
              <option value="">
                {{
                  templateLoading
                    ? 'Vorlagen werden geladen...'
                    : availableTemplates.length
                      ? 'Bitte Vorlage wählen'
                      : 'Keine veröffentlichte Vorlage verfügbar'
                }}
              </option>
              <option
                v-for="template in availableTemplates"
                :key="template.name"
                :value="template.name"
              >
                {{ getReportTemplateDisplayName(template, flow.selectedReportLanguage)
                }}{{
                  template.identity?.knowledgeBaseVersion
                    ? ` · ${template.identity.knowledgeBaseVersion}`
                    : ''
                }}
              </option>
            </select>

            <small
              v-if="templateLoading || !availableTemplates.length"
              role="status"
              >{{
                templateLoading
                  ? 'Vorlagen werden geladen…'
                  : 'Für diese Untersuchung ist keine veröffentlichte Vorlage verfügbar.'
              }}</small
            >
          </div>

          <div
            v-if="activePatientExaminationId"
            :class="{ 'w-100': templateOverwriteOpen }"
          >
            <button
              class="btn btn-outline-warning"
              type="button"
              data-testid="report-template-overwrite"
              :disabled="templateOverwriteSaving"
              @click="templateOverwriteOpen = !templateOverwriteOpen"
            >
              {{ templateOverwriteOpen ? 'Abbrechen' : 'Berichtsvorlage ersetzen…' }}
            </button>
            <div
              v-if="templateOverwriteOpen"
              class="mt-3"
              data-testid="report-template-overwrite-panel"
            >
              <p>
                Vorlage und Terminologiebindung dieser Untersuchung ersetzen. Befunde, Medikation
                und Indikationen werden übernommen; Abschnittsnotizen und Berichtstext werden neu
                erstellt.
              </p>
              <ReportingTemplatePicker
                :key="activePatientExaminationId"
                :examination="newExaminationName"
                :language="flow.selectedReportLanguage"
                :disabled="templateOverwriteSaving"
                @select="overwriteTemplate = $event"
              />
              <button
                class="btn btn-warning mt-3"
                type="button"
                data-testid="confirm-template-overwrite"
                :disabled="!overwriteTemplate || templateOverwriteSaving"
                @click="overwriteReportTemplate"
              >
                {{
                  templateOverwriteSaving
                    ? 'Wird überschrieben…'
                    : 'Auswahl übernehmen und überschreiben'
                }}
              </button>
            </div>
          </div>
          <div
            v-if="!templateLoading && !availableTemplates.length && templateAvailability.length"
            class="small text-muted mt-2"
            data-testid="template-availability-hint"
            role="status"
          >
            <strong>{{ templateAvailabilityLead }}</strong>
            <ul class="mb-0 ps-3">
              <li
                v-for="item in templateAvailability"
                :key="item.template.name"
              >
                {{ getReportTemplateDisplayName(item.template, flow.selectedReportLanguage) }} –
                verfügbar für {{ templateAvailabilityExaminationLabel(item) }}
              </li>
            </ul>
            <RouterLink
              to="/berichtsvorlagen"
              data-testid="template-authoring-link"
              >Vorlage für diese Untersuchung unter „Berichtsvorlagen“ erstellen</RouterLink
            >
          </div>
          <div
            v-if="templateAvailabilityError"
            class="small text-danger mt-1"
            data-testid="template-availability-error"
            role="alert"
          >
            {{ templateAvailabilityError }}
          </div>

          <div
            v-if="contextErrors.length"
            class="alert alert-danger mt-2 w-100"
            role="alert"
          >
            <div
              v-for="message in contextErrors"
              :key="message"
            >
              {{ message }}
            </div>
            <button
              v-if="flow.draftConflict"
              class="btn btn-sm btn-outline-secondary"
              type="button"
              @click="reloadConflictedDraft"
            >
              Serverstand laden
            </button>
          </div>
          <details
            class="reporting-secondary-controls mt-3"
            data-testid="reporting-options"
          >
            <summary class="reporting-secondary-toggle">Berichtseinstellungen</summary>
            <div class="d-flex flex-column flex-lg-row flex-lg-wrap gap-2 mt-2">
              <div class="reporting-setting-field">
                <label
                  class="form-label form-label-sm mb-1"
                  for="reporting-report-language"
                  >Berichtssprache</label
                >
                <select
                  id="reporting-report-language"
                  class="form-select"
                  data-testid="report-language-select"
                  :value="flow.selectedReportLanguage"
                  :disabled="reportLanguagesLoading || !reportLanguageOptions.length"
                  aria-label="Berichtssprache auswählen"
                  @change="
                    flow.setReportLanguage(
                      ($event.target as HTMLSelectElement).value as ReportLanguageCode
                    )
                  "
                >
                  <option
                    v-for="language in reportLanguageOptions"
                    :key="language.code"
                    :value="language.code"
                  >
                    {{ language.label }}
                  </option>
                </select>
              </div>
              <div class="reporting-setting-field">
                <label
                  class="form-label form-label-sm mb-1"
                  for="reporting-report-verbosity"
                  >Berichtsumfang</label
                >
                <select
                  id="reporting-report-verbosity"
                  v-model="flow.selectedReportVerbosity"
                  class="form-select"
                  data-testid="report-verbosity-select"
                  :disabled="!templateReference"
                >
                  <option
                    v-for="level in reportVerbosityOptions"
                    :key="level"
                    :value="level"
                  >
                    {{ reportVerbosityLabels[level] }}
                  </option>
                </select>
                <small class="form-text"
                  >Alle dokumentierten Befunde bleiben enthalten. Geänderter Umfang gilt bei
                  erneuter Texterstellung.</small
                >
              </div>
            </div>
          </details>
          <details
            class="mt-2"
            data-testid="reporting-terminology-preference"
          >
            <summary>
              Terminologie für neue Untersuchungen · {{ preferredTerminologyLabel }}
            </summary>
            <div class="reporting-setting-field">
              <label
                class="form-label form-label-sm mb-1"
                for="reporting-terminology-bundle"
                >Terminologie für neue Untersuchungen</label
              >
              <select
                id="reporting-terminology-bundle"
                class="form-select"
                data-testid="terminology-bundle-select"
                :value="preferredTerminologyKey"
                aria-describedby="reporting-terminology-preference-help"
                @change="onTerminologyBundleSelect($event)"
              >
                <option
                  value=""
                  disabled
                >
                  Kein Standardpaket verfügbar
                </option>
                <option
                  v-if="preferredTerminologyKey && !preferredTerminologyBundle"
                  :value="preferredTerminologyKey"
                  disabled
                >
                  Gespeichertes Paket nicht verfügbar
                </option>
                <option
                  v-for="bundle in visibleTerminologyBundles"
                  :key="terminology.bundleKey(bundle)"
                  :value="terminology.bundleKey(bundle)"
                >
                  {{ bundle.moduleName }} · {{ bundle.version }}
                </option>
              </select>
              <small
                id="reporting-terminology-preference-help"
                class="form-text"
              >
                Ihre Auswahl wird in diesem Browser gespeichert und kann hier jederzeit geändert
                werden. Bei bestehenden Untersuchungen ändern Sie die Bindung über „Berichtsvorlage
                ersetzen…“.
              </small>
            </div>
          </details>
          <div class="d-flex flex-wrap gap-3 align-items-center mt-2">
            <RouterLink to="/berichtsverwaltung">Terminologie und Import verwalten</RouterLink>
            <button
              class="btn btn-outline-secondary"
              type="button"
              aria-controls="reporting-technical-inspector"
              :aria-expanded="isTechnicalInspectorOpen"
              @click="isTechnicalInspectorOpen = !isTechnicalInspectorOpen"
            >
              <i
                class="fas fa-sliders-h me-1"
                aria-hidden="true"
              ></i>
              {{
                isTechnicalInspectorOpen ? 'Technische Details ausblenden' : 'Technische Details'
              }}
            </button>
          </div>
          <div
            v-if="isTechnicalInspectorOpen"
            id="reporting-technical-inspector"
            class="small text-break"
          >
            Fallreferenz {{ caseIdLabel }} · Untersuchung {{ activePatientExaminationId }} · Bericht
            {{ flow.mediaPreload?.latestReport?.id }} · Video
            {{ flow.mediaPreload?.latestVideo?.id }} · {{ selectedTerminologyLabel }}
            <div v-if="recoveryDiagnostics">
              Entwurfsdiagnose
              <code data-testid="draft-diagnostics">{{ JSON.stringify(recoveryDiagnostics) }}</code>
            </div>
          </div>
        </div>
      </div>
      <div
        v-if="terminology.error || terminologyImportMessage"
        class="alert alert-warning py-2"
        role="alert"
      >
        <div>
          Terminologieregister konnte nicht geladen werden:
          {{ terminology.error || terminologyImportMessage }}
        </div>
        <div class="small mb-2">Befunderfassung und Medien bleiben weiterhin verfügbar.</div>
        <button
          class="btn btn-outline-secondary btn-sm"
          type="button"
          :disabled="terminology.loading"
          @click="retryTerminologyBundles"
        >
          Terminologieregister erneut laden
        </button>
      </div>
      <div
        v-else-if="!terminology.activeBundle"
        class="alert alert-info py-2 mt-2 mb-0"
        role="status"
        aria-live="polite"
      >
        Keine aktive Terminologie. Befunde und Medien bleiben verfügbar; Vorlagenprüfung,
        Finalisierung und vorlagenabhängiger Export werden nach Paketaktivierung ergänzt.
      </div>
    </section>
    <Teleport :to="reportAiTarget ?? 'body'" :disabled="!reportAiTarget">
      <div
        v-if="inBuilder && route.path === reportEditorStepTarget"
        class="d-flex gap-2 flex-wrap align-items-center"
      >
        <div
          v-if="llmReport.servers.value.length"
          class="flex-grow-1 report-model-picker"
        >
          <div class="reporting-setting-field">
            <label
              class="visually-hidden"
              for="llm-model-select"
            >
              KI-Modell
            </label>
            <select
              id="llm-model-select"
              class="form-select form-select-sm"
              data-testid="llm-model-select"
              :value="llmSelectionValue"
              :disabled="llmReport.busy.value"
              @change="onLlmModelChange"
            >
              <optgroup
                v-for="server in llmReport.servers.value"
                :key="server.id"
                :label="server.ready ? server.label : `${server.label} (nicht erreichbar)`"
              >
                <option
                  v-for="model in server.models"
                  :key="`${server.id}::${model}`"
                  :value="`${server.id}::${model}`"
                >
                  {{ model }}
                </option>
              </optgroup>
            </select>
          </div>
        </div>
        <button
          v-else
          type="button"
          class="btn btn-outline-secondary btn-sm mb-0"
          data-testid="load-llm-models"
          :disabled="llmReport.busy.value"
          @click="llmReport.loadModels"
        >
          KI-Modelle laden
        </button>
        <small v-if="llmReport.modelsError.value" role="status">
          {{ llmReport.modelsError.value }}
        </small>
        <button
          class="btn btn-outline-primary btn-sm mb-0"
          type="button"
          data-testid="generate-llm-report"
          :disabled="llmReport.busy.value || !llmReport.available.value"
          :aria-busy="llmReport.busy.value"
          @click="llmReport.generate"
        >
          <span
            v-if="llmReport.busy.value"
            class="spinner-border spinner-border-sm me-1"
            aria-hidden="true"
          ></span>
          {{
            llmReport.phase.value === 'checking'
              ? 'KI-Verfügbarkeit prüfen…'
              : llmReport.phase.value === 'graph'
                ? 'Untersuchungskontext laden…'
                : llmReport.phase.value === 'generating'
                  ? 'KI-Bericht erstellen…'
                  : 'KI-Bericht erstellen'
          }}
        </button>

        <small v-if="!llmReport.available.value">{{ llmReport.disabledReason.value }}</small>
      </div>
      <div
        v-if="llmReport.error.value"
        class="alert alert-danger py-2"
        role="alert"
        data-testid="llm-report-error"
      >
        {{ llmReport.error.value }}
      </div>
      <div
        v-if="llmReport.notice.value"
        class="alert alert-info py-2"
        role="status"
        data-testid="llm-report-notice"
      >
        {{ llmReport.notice.value }}
      </div>
    </Teleport>
    <div
      class="reporting-workspace-grid"
      :class="{ 'has-inspector': showInspector }"
    >
      <aside class="reporting-left-rail">
        <div
          v-if="supersededEvaluationNotice"
          class="alert alert-info py-2 mb-3"
          role="status"
          data-testid="superseded-evaluation-notice"
        >
          {{ supersededEvaluationNotice }}
        </div>

        <details
          :open="!inBuilder"
          class="card p-2 workflow-panel"
        >
          <summary>Fall und Arbeitsliste</summary>
          <nav
            class="nav flex-column gap-1"
            aria-label="Berichtsablauf"
          >
            <template
              v-for="item in caseLinks"
              :key="item.label"
            >
              <RouterLink
                v-if="!isStepDisabled(item)"
                :to="workflowTarget(item.to)"
                class="workflow-step-btn btn btn-sm text-start"
                :aria-current="isNavItemActive(item) ? 'page' : undefined"
                :class="
                  isNavItemActive(item) ? 'btn-dark is-active' : 'btn-outline-secondary is-inactive'
                "
              >
                <span class="workflow-step-copy">
                  <span>{{ item.label }}</span>
                  <span class="workflow-step-meta">{{ stepStatusLabel(item) }}</span>
                </span>
              </RouterLink>
              <div
                v-else
                class="workflow-step-btn btn btn-sm text-start is-disabled"
                aria-disabled="true"
              >
                <span class="workflow-step-copy">
                  <span>{{ item.label }}</span>
                  <span class="workflow-step-meta">{{ stepStatusLabel(item) }}</span>
                </span>
              </div>
            </template>
          </nav>
        </details>
        <p
          v-if="inBuilder && untranslatedFindings"
          class="small text-warning-emphasis"
          role="status"
          data-testid="missing-finding-labels"
        >
          Fehlende Befundbezeichnungen: {{ untranslatedFindings }}. Bitte prüfen Sie die
          angezeigten Fachcodes vor dem Abschluss im Terminologiepaket.
        </p>
        <FindingStatusRail
          v-if="inBuilder"
          :key="activePatientExaminationId ?? 0"
          v-model:query="findingStatusQuery"
          v-model:filter="findingStatusFilter"
          :rows="filteredFindingStatusRows"
          :total="findingStatusRows.length"
          :template-contents="templateContents"
          :finding-progress-summary="findingProgressSummary"
          :finding-add-message="findingAddMessage"
          :active-reference-finding-key="activeReferenceFindingKey"
          :validation-presentation="validationPresentation"
          :can-add-finding-from-rail="canAddFindingFromRail"
          :finding-status-target="findingStatusTarget"
          :select-reference-finding="selectReferenceFinding"
          :refocus-anchor="refocusAnchor"
          :suggestions="suggestions"
          :loading="loading"
          :error="error"
          :busy="busy"
          :selected-id="selectedEvidence?.id"
          @inspect="inspectSuggestion"
          @accept="decideSuggestion"
          @reject="decideSuggestion"
          @retry="reload"
          @add="addFindingFromRail"
          @clear="selectedSuggestionId = null"
        >
          <template #review>
            <div
              v-if="flow.lastTemplateValidation"
              class="border-bottom p-3 small"
              data-testid="coverage-review"
            >
              <div
                v-if="blockers.length"
                class="text-danger"
              >
                <strong>Vor dem Abschluss erforderlich</strong>
                <ul>
                  <li
                    v-for="message in blockers"
                    :key="message"
                  >
                    {{ message }}
                  </li>
                </ul>
              </div>
              <p
                v-if="!currentValidation"
                class="mb-0"
                role="status"
              >
                Prüfung passt nicht zum aktuellen Entwurf. Bitte erneut prüfen.
              </p>
              <p
                v-else-if="!currentValidation.conceptCoverage"
                class="mb-0"
              >
                Keine Angaben zur Abdeckung der Vorlage verfügbar.
              </p>
              <details v-else-if="reviewItems.length">
                <summary>Optionale Dokumentationshinweise ({{ reviewItems.length }})</summary>
                <p class="text-muted my-2">
                  Die Hinweise sind optional. Sie können weiterarbeiten und speichern.
                </p>
                <ul
                  class="list-unstyled mb-0 overflow-auto"
                  style="max-height: 18rem"
                >
                  <li
                    v-for="{ item, action } in reviewItems"
                    :key="item.conceptId"
                    class="mb-2 text-break"
                  >
                    <strong>{{ item.label }}</strong> · {{ action }}
                    <div
                      v-if="item.applicability.rule"
                      class="text-muted"
                    >
                      {{ item.applicability.rule }}
                    </div>
                    <div
                      v-for="citation in item.guidelineCitations"
                      :key="citation"
                    >
                      {{ citation }}
                    </div>
                    <details v-if="isTechnicalInspectorOpen">
                      <summary>Bezugsstellen</summary>
                      <code
                        v-for="(path, index) in item.evidencePaths?.length
                          ? item.evidencePaths
                          : [item.evidencePath]"
                        :key="index"
                        class="d-block"
                        >{{ path.join('.') }}</code
                      >
                    </details>
                  </li>
                </ul>
              </details>
              <p
                v-else
                class="mb-0"
              >
                Keine offenen Hinweise zur Vorlagenabdeckung.
              </p>
            </div>
          </template></FindingStatusRail
        >
      </aside>

      <main
        id="reporting-workspace"
        class="reporting-main-region"
        tabindex="-1"
        aria-label="Bericht bearbeiten"
        @focusin="followFindingFocus"
      >
        <section
          v-if="showReadOnlyRestoredDraft"
          class="card shadow-sm"
          aria-labelledby="read-only-report-draft-heading"
          data-testid="read-only-report-draft"
        >
          <div class="card-body">
            <h5 id="read-only-report-draft-heading">Gespeicherter Entwurf · Nur lesen</h5>
            <p role="status">
              Die gespeicherte Vorlagenidentität konnte nicht bestätigt werden. Wählen Sie eine
              veröffentlichte Vorlage, um den Entwurf weiterzubearbeiten.
            </p>
            <div
              v-if="flow.renderedReportText"
              class="reporting-saved-text text-break mb-3"
            >
              {{ flow.renderedReportText }}
            </div>
            <details
              v-if="Object.keys(readRecord(flow.templateSectionDrafts)).length"
              class="mb-3"
            >
              <summary>Gespeicherte Abschnittsnotizen</summary>
              <dl class="mt-2 text-break">
                <template
                  v-for="(section, name) in flow.templateSectionDrafts"
                  :key="name"
                >
                  <dt>{{ name }}</dt>
                  <dd class="reporting-saved-text">{{ section?.note }}</dd>
                </template>
              </dl>
            </details>
            <RouterLink
              :to="workflowTarget(finalizedStepTarget)"
              data-testid="read-only-finalized-link"
            >
              Abgeschlossenen Bericht ansehen
            </RouterLink>
          </div>
        </section>
        <RouterView v-else />
      </main>

      <KbInspector
        v-if="showInspector"
        :active-reference-finding="activeReferenceFinding?.label"
        :active-finding-description="activeFindingDescription"
        :tags="activeFindingCatalogDefinition?.tagAssignments"
        :active-reference-classifications="activeReferenceClassifications"
        :active-finding-instances="instanceDetails"
        :active-advice-rows="activeAdviceRows"
        :active-suggested-actions="activeSuggestedActions"
        :evidence="selectedEvidence"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import ReportingHeader from './ReportingHeader.vue'
import FindingStatusRail from './FindingStatusRail.vue'
import KbInspector from './KbInspector.vue'
import { provideFindingRecommendations } from './useFindingRecommendations'
import type { FindingRecommendation } from '@/api/findingRecommendations'
import { patient_display_name } from '@/utils/patientIdentity'
import ReportingContextSelection from '@/components/Reporting/ReportingContextSelection.vue'
import ReportingExaminationRecovery from '@/components/Reporting/ReportingExaminationRecovery.vue'
import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import axiosInstance, { r } from '@/api/axiosInstance'
import { getCoreConceptLocalizedName, type CoreConceptCollection } from '@/types/coreConcepts'
import { findingsApi } from '@/api/findingsApi'
import {
  fetchExaminationReportingContext,
  fetchKnowledgeBaseGraphSnapshot
} from '@/api/knowledgeBaseGraphApi'
import { fetchPatientExaminationDraft } from '@/api/reportDraftApi'
import type { ReportDraftResponse } from '@/api/reportDraftApi'
import {
  createCaseWithExamination,
  examinationCreationIdentity,
  fetchPatientCases,
  type PatientCase
} from '@/api/casesApi'
import {
  fetchReportingLanguages,
  type ReportLanguageCode,
  type ReportLanguageOption
} from '@/api/reportingLanguagesApi'
import { reportVerbosityLabels, type ReportVerbosity } from '@/types/reportTemplate'
import { useLlmReportGeneration } from '@/composables/reporting/useLlmReportGeneration'
import {
  buildReportTemplateRuntimePayload,
  getReportTemplateDisplayName,
  getReportTemplateSectionDisplayName
} from '@/api/reportTemplatesApi'
import {
  getFindingCatalogLocalizedName,
  mergeFindingClassifications,
  type Finding
} from '@/api/findings.contract'
import type {
  InterventionValidatorExecution,
  ReportConceptCoverageIdentity,
  ReportConceptCoverageItem,
  ReportTemplateFinding,
  ReportTemplatePayload,
  ReportTemplateIdentity,
  ReportTemplateRuntimePatientFindingInput,
  ReportTemplateRuntimePayload,
  RuntimeValidationIssue,
  UnitValidatorExecution
} from '@/types/reportTemplate'
import { endpoints } from '@/types/api/endpoints'
import {
  isVerifiedRuntimeDraftForBundle,
  useReportingFlowStore,
  type ReportingRuntimeDraft
} from '@/stores/reportingFlowStore'
import { isInterventionList, parsePersistedRuntimePayload } from './reportingRuntimeContract'
import { useTerminologyStore } from '@/stores/terminologyStore'
import ReportingTemplatePicker from '@/components/Reporting/ReportingTemplatePicker.vue'
import type { TerminologyReportTemplateChoice } from '@/api/terminologyApi'
import { usePatientStore } from '@/stores/patientStore'
import { useExaminationStore } from '@/stores/examinationStore'
import { usePatientExaminationStore } from '@/stores/patientExaminationStore'
import type { PatientExamination } from '@/stores/patientExaminationStore'
import { fetchPatientTimeline, fetchPatientTimelineLatest } from '@/api/reportingTimelineApi'
import { reportingApiError, reportingApiErrorMessage } from './reportingError'
import {
  ReportingKnowledgeBaseMismatchError,
  readReportingKnowledgeBaseIdentity,
  type ReportingKnowledgeBaseIdentity
} from './reportingKnowledgeBaseContext'
import { createRuntimeLogger, type SafeLogContext } from '@/utils/runtimeLogger'
import {
  reportTemplateLifecycleContextKey,
  type ReportTemplateLifecycleChange
} from './reportTemplateLifecycleContext'
import { normalizeReportingIndicationSelections } from './reportingIndicationContract'
import { requireResolvedReportingExamination } from './reportingExaminationResolution'
import { useReportingKnowledgeBase } from './useReportingKnowledgeBase'
import { reportTemplateSelectionContextKey } from './reportTemplateSelectionContext'
import { reportAiTargetKey, reportBuilderContextKey } from './reportBuilderContext'
import {
  SupersededReportingDagError,
  commitReportingDagAtomically,
  createImmutableReportingDag,
  executeReportingDag,
  type ReportingDagInputs
} from './reportingResolutionGraph'

import {
  groupValidationMessages,
  descriptorLabelsForSections,
  filterFindingStatuses,
  type FindingStatusFilter
} from './reportingValidationPresentation'

import {
  type FindingStatusRow,
  type KbAdviceRow,
  classificationReferences,
  findingAnchorId,
  sectionAnchorId,
  indexFindingInstances,
  missingRequiredClassifications
} from './reportingFindingReference'

const logger = createRuntimeLogger('reporting-shell')
import {
  extractPatientId,
  extractStringList,
  findingStatusIconClass,
  findingStatusLabel,
  formatDateLabel,
  formatKnowledgeName,
  normalizeKnowledgeKey as normalizeKey,
  normalizePatientExaminationOption,
  toPositiveInteger,
  type FindingStatus,
  type PatientExaminationOption
} from './reportingShellPresentation'

const route = useRoute()
const router = useRouter()
const flow = useReportingFlowStore()
const terminology = useTerminologyStore()
const rememberedTerminologyKey = ref('')
const terminologyPreferenceStorageKey = computed(() =>
  flow.authSubject ? `reportingTerminology.v1.${flow.authSubject}` : ''
)
watch(
  terminologyPreferenceStorageKey,
  (key) => {
    rememberedTerminologyKey.value = ''
    try {
      if (key) rememberedTerminologyKey.value = localStorage.getItem(key) ?? ''
    } catch {
      // The selection can still be made for the current view.
    }
  },
  { immediate: true, flush: 'sync' }
)
const newExaminationTemplate = ref<TerminologyReportTemplateChoice | null>(null)
// The template chosen when creating an examination in the top menu is binding for that
// examination until its first runtime draft is committed; it must never be dropped silently.
let creationTemplateBinding: { patientExaminationId: number; templateName: string } | null = null
const overwriteTemplate = ref<TerminologyReportTemplateChoice | null>(null)
const templateOverwriteOpen = ref(false)
const templateOverwriteSaving = ref(false)
const patientStore = usePatientStore()
const examinationStore = useExaminationStore()
const initialExaminations = examinationStore.fetchExaminations()
const patientExaminationStore = usePatientExaminationStore()
const newExaminationName = computed(
  () =>
    examinationStore.examinations.find((entry) => entry.id === flow.selectedExaminationId)?.name ||
    ''
)
const isTechnicalInspectorOpen = ref(false)
watch(templateOverwriteOpen, () => {
  overwriteTemplate.value = null
})
const findingStatusQuery = ref('')
const findingStatusFilter = ref<FindingStatusFilter>('open')
const terminologyLoadPromise = ref<Promise<void> | null>(null)
const terminologyImportMessage = ref('')
const reportLanguageOptions = ref<ReportLanguageOption[]>([])
const reportLanguagesLoading = ref(false)
const reportLanguagesError = ref<string | null>(null)
type TemplateAvailabilityItem = {
  template: ReportTemplatePayload
  examinationName: string
  examinationNameDe?: string
  examinationNameEn?: string
}

const patientWideExaminationOptions = ref<PatientExaminationOption[]>([])
const patientExaminationOptions = computed(() => {
  const activeCase = selectedPatientCase.value
  return activeCase && activeCase.patient === flow.selectedPatientId
    ? caseExaminationOptions(activeCase)
    : patientWideExaminationOptions.value
})
const patientExaminationOptionsError = ref<string | null>(null)
const caseOptions = ref<PatientCase[]>([])
const caseOptionsError = ref<string | null>(null)
const examinationWithoutCaseId = ref<number | null>(null)
const patientExaminationCreationLoading = ref(false)
const patientExaminationCreationError = ref<string | null>(null)
const draftBootstrapInFlight = ref<{ patientExaminationId: number; promise: Promise<void> } | null>(
  null
)
const draftBootstrapError = ref<string | null>(null)
const supersededEvaluationNotice = ref<string | null>(null)
const patientExaminationDetail = ref<Record<string, unknown> | null>(null)
const examinationRecoverySaving = ref(false)
const examinationRecoveryError = ref<string | null>(null)
const missingPersistedExamination = computed(() => {
  const detail = patientExaminationDetail.value
  return Boolean(
    detail &&
    patientExaminationIdentityLoadedId.value === activePatientExaminationId.value &&
    !extractExaminationName(detail) &&
    extractExaminationId(detail) === null
  )
})
const patientExaminationIdentityLoadedId = ref<number | null>(null)
const availableTemplates = ref<ReportTemplatePayload[]>([])
const templateLoading = ref(false)
const templateSelectionError = ref<string | null>(null)
const templateAvailability = ref<TemplateAvailabilityItem[]>([])
const templateAvailabilityError = ref<string | null>(null)
const selectedReferenceFindingKey = ref<string | null>(null)
const selectedSuggestionId = ref<string | null>(null)
const findingCatalog = ref<Finding[]>([])
let draftBootstrapGeneration = 0
let patientOptionsRequestGeneration = 0
let caseOptionsRequestGeneration = 0
let mediaPreloadRequestGeneration = 0
let routeContextWatchGeneration = 0

const patients = computed(() => patientStore.patientsWithDisplayName)
const examinations = computed(() => examinationStore.examinationsDropdown)
const patientsLoading = computed(() => patientStore.loading)
const examinationsLoading = computed(() => examinationStore.loading)

const { pinnedIdentity } = useReportingKnowledgeBase(patientExaminationDetail)

type DraftBootstrapContext = {
  readonly detail?: Record<string, unknown>
  readonly generation: number
  readonly patientExaminationId: number
  readonly bundleKey: string
  readonly moduleName: string
  readonly moduleVersion: string
  readonly pinnedIdentity: ReportingKnowledgeBaseIdentity | null
}

type BootstrapDagContext = Readonly<{
  evaluation: DraftBootstrapContext
  selectedTemplateName: string | null
  allowMissingTemplate: boolean
}>

type BootstrapTemplateResult = Readonly<{
  templates: readonly ReportTemplatePayload[]
  availability: readonly TemplateAvailabilityItem[]
  availabilityError: string | null
  concepts: CoreConceptCollection | null
}>

type BootstrapFindingResult = Readonly<{
  rows: readonly Finding[]
  byId: ReadonlyMap<number, Finding>
}>

type BootstrapDraftResult = Readonly<{
  detail: Record<string, unknown>
  templates: BootstrapTemplateResult
  findings: BootstrapFindingResult
  selectedTemplate: ReportTemplatePayload | null
  payload: ReportTemplateRuntimePayload | null
}>

class SupersededReportingContextError extends Error {}

const routePatientExaminationId = computed<number | null>(() => {
  const raw = route.params.patient_examination_id || readRecord(route.query).patient_examination_id
  return toPositiveInteger(raw)
})
const routePatientId = computed<number | null>(() => {
  const query = readRecord(route.query)
  const rawPatientId = query.patient_id
  const value = isUnknownArray(rawPatientId) ? rawPatientId[0] : rawPatientId
  return toPositiveInteger(value)
})
const activePatientExaminationId = computed(
  () => routePatientExaminationId.value ?? flow.patientExaminationId
)
watch([activePatientExaminationId, () => flow.authSubject], () => {
  flow.setPreferredReportFrame(null, 'idle')
  selectedReferenceFindingKey.value = null
  selectedSuggestionId.value = null
})
const findingsStepTarget = computed(() =>
  activePatientExaminationId.value
    ? `/reporting/${String(activePatientExaminationId.value)}/findings`
    : '/reporting'
)
const reportEditorStepTarget = computed(() =>
  activePatientExaminationId.value
    ? `/reporting/${String(activePatientExaminationId.value)}/report-editor`
    : '/reporting'
)
const frameSelectorStepTarget = computed(() =>
  activePatientExaminationId.value
    ? `/reporting/${String(activePatientExaminationId.value)}/frame-selector`
    : '/reporting'
)
const reportExportStepTarget = computed(() =>
  activePatientExaminationId.value
    ? `/reporting/${String(activePatientExaminationId.value)}/report-export`
    : '/reporting'
)
const finalizedStepTarget = computed(() =>
  activePatientExaminationId.value
    ? `/reporting/${String(activePatientExaminationId.value)}/finalized`
    : '/reporting'
)
watch(
  routePatientId,
  async (patientId) => {
    if (patientId && patientId !== flow.selectedPatientId) {
      if (!(await flushDraftBeforeContextSwitch(null))) {
        return
      }
      draftBootstrapGeneration += 1
      draftBootstrapInFlight.value = null
      flow.setPatientExaminationContext({
        patientExaminationId: null,
        selectedPatientId: patientId,
        selectedExaminationId: null
      })
      flow.setCaseContext({ caseId: null })
    }
  },
  { immediate: true }
)

type WorkflowItem = {
  label: string
  to: string
  requiresCase?: boolean
  requiresPatientExamination?: boolean
  requiresVerifiedTemplate?: boolean
  /** Marks the item active for every route below this prefix (the report builder). */
  activePrefix?: string
}

const reportBuilderPrefix = computed(() =>
  activePatientExaminationId.value
    ? `/reporting/${String(activePatientExaminationId.value)}/`
    : null
)

// Stages of the guided report builder for one patient examination.
const builderStageItems = computed<WorkflowItem[]>(() => [
  {
    label: 'Befunde',
    to: findingsStepTarget.value,
    requiresPatientExamination: true
  },
  {
    label: 'Bericht schreiben',
    to: reportEditorStepTarget.value,
    requiresPatientExamination: true,
    requiresVerifiedTemplate: true
  },
  {
    label: 'Bilder auswählen',
    to: frameSelectorStepTarget.value,
    requiresPatientExamination: true
  },
  {
    label: 'Export',
    to: reportExportStepTarget.value,
    requiresPatientExamination: true,
    requiresVerifiedTemplate: true
  },
  {
    label: 'Abschluss',
    to: finalizedStepTarget.value,
    requiresPatientExamination: true
  }
])

const navItems = computed<WorkflowItem[]>(() => [
  { label: 'Arbeitsliste', to: '/reporting', requiresPatientExamination: false },
  { label: 'Fallanlage', to: '/reporting/case-setup', requiresPatientExamination: false },
  {
    label: 'Medikation und Laborwerte',
    to: '/reporting/medication',
    requiresCase: true,
    requiresPatientExamination: false
  },
  {
    label: 'Bericht aufbauen',
    to: findingsStepTarget.value,
    requiresPatientExamination: true,
    ...(reportBuilderPrefix.value ? { activePrefix: reportBuilderPrefix.value } : {})
  },
  {
    label: 'Untersuchungsfassungen',
    to: '/reporting/examination-records',
    requiresCase: true,
    requiresPatientExamination: false
  }
])

const stages = computed(() =>
  builderStageItems.value.map((item) => ({
    label: item.label,
    path: item.to,
    target: workflowTarget(item.to),
    disabled: isStepDisabled(item),
    status: stepStatusLabel(item)
  }))
)
const reportAiTarget = ref<HTMLElement | null>(null)
provide(reportAiTargetKey, reportAiTarget)

// Patient context wraps at narrow widths. Keep the editor below its sticky header.
const reportHeader = ref<{ $el: HTMLElement } | null>(null)
watch(reportAiTarget, (target, _, onCleanup) => {
  const header = reportHeader.value?.$el
  const panel = target?.closest<HTMLElement>('.report-preview-panel')
  if (!header || !panel || typeof ResizeObserver === 'undefined') return
  const observer = new ResizeObserver(() => {
    panel.style.setProperty('--report-header-height', `${String(header.offsetHeight)}px`)
  })
  observer.observe(header)
  onCleanup(() => {
    observer.disconnect()
  })
})
provide(reportBuilderContextKey, { stages, technicalDetails: isTechnicalInspectorOpen })
const stageIndex = computed(() => stages.value.findIndex((stage) => stage.path === route.path))
const inBuilder = computed(() => stageIndex.value >= 0 && !!activePatientExaminationId.value)
const caseLinks = computed(() =>
  navItems.value.filter((item) => !inBuilder.value || !item.activePrefix)
)
const nextStage = computed(() =>
  activePatientExaminationId.value ? stages.value[stageIndex.value + 1] : undefined
)
const activeKbModule = computed(() =>
  terminology.activeBundle ? terminology.activeModuleName : ''
)
const activeKbVersion = computed(() => terminology.activeBundle?.version || '')

const templateReference = computed(
  () =>
    availableTemplates.value.find(
      (template) =>
        template.name === flow.selectedTemplateName &&
        template.identity.moduleName === activeKbModule.value &&
        template.identity.knowledgeBaseVersion === activeKbVersion.value
    ) ?? null
)

const selectedPatientExaminationOption = computed(
  () =>
    patientExaminationOptions.value.find(
      (entry) => entry.id === activePatientExaminationId.value
    ) ||
    patientExaminationOptions.value.find((entry) => entry.id === flow.patientExaminationId) ||
    null
)

const activeExaminationName = computed(() => {
  const detail = patientExaminationDetail.value
  if (detail) return extractExaminationName(detail)
  const name = selectedPatientExaminationOption.value?.examinationName
  return name && name !== 'Untersuchung'
    ? name
    : flow.currentRuntimeDraft?.payload.examination || ''
})

provide(reportTemplateLifecycleContextKey, {
  activeModuleName: activeKbModule,
  activeModuleVersion: activeKbVersion,
  activeExaminationName,
  notifyLifecycleChanged: refreshPublishedTemplatesAfterLifecycleChange
})

provide(reportTemplateSelectionContextKey, {
  selectTemplate: onTemplateSelectionChange
})

const activeBundleIdentityKey = computed(() => {
  const bundle = terminology.activeBundle
  return bundle ? `${bundle.moduleName}@@${bundle.version}` : ''
})
const hasVerifiedTemplateContext = computed(
  () =>
    activePatientExaminationId.value !== null &&
    isVerifiedRuntimeDraftForBundle(
      flow.currentRuntimeDraft,
      terminology.activeBundle,
      activePatientExaminationId.value
    )
)
const readOnlyRestoredDraftId = ref<number | null>(null)
const readOnlyRestoredDraft = computed(() => {
  const draft = flow.currentRuntimeDraft
  return Boolean(
    draft &&
    draft.patientExaminationId === activePatientExaminationId.value &&
    draft.patientExaminationId === readOnlyRestoredDraftId.value &&
    draft.persistencePolicy === 'blocked_until_verified'
  )
})
const showReadOnlyRestoredDraft = computed(
  () =>
    readOnlyRestoredDraft.value &&
    reportBuilderPrefix.value !== null &&
    route.path.startsWith(reportBuilderPrefix.value) &&
    route.path !== finalizedStepTarget.value
)
let lastReconciledBundleIdentity: string | null = null

function isBootstrapContextCurrent(context: DraftBootstrapContext): boolean {
  return (
    context.generation === draftBootstrapGeneration &&
    context.patientExaminationId === activePatientExaminationId.value &&
    context.moduleName === (terminology.activeBundle?.moduleName ?? '') &&
    context.moduleVersion === (terminology.activeBundle?.version ?? '')
  )
}

function assertBootstrapContextCurrent(context?: DraftBootstrapContext): void {
  if (context && !isBootstrapContextCurrent(context)) {
    throw new SupersededReportingContextError('Reporting context changed during loading.')
  }
}

function formatEvaluationIdentity(identity: ReportingKnowledgeBaseIdentity | null): string | null {
  return identity ? `${identity.moduleName}@${identity.moduleVersion}` : null
}

function evaluationLogContext(
  context: DraftBootstrapContext,
  responseIdentity: ReportingKnowledgeBaseIdentity | null = null,
  extra: SafeLogContext = {}
): SafeLogContext {
  return {
    evaluationId: `reporting-${String(context.patientExaminationId)}-${String(context.generation)}`,
    patientExaminationId: context.patientExaminationId,
    pinnedIdentity: formatEvaluationIdentity(context.pinnedIdentity),
    requestedIdentity:
      context.moduleName && context.moduleVersion
        ? `${context.moduleName}@${context.moduleVersion}`
        : null,
    responseIdentity: formatEvaluationIdentity(responseIdentity),
    registryRevision: terminology.registryRevision ?? null,
    ...extra
  }
}

function reportSupersededEvaluation(
  context: DraftBootstrapContext,
  supersessionReason: string
): void {
  supersededEvaluationNotice.value =
    'Eine veraltete Reporting-Anfrage wurde verworfen; der aktuelle Untersuchungskontext bleibt unverändert.'
  logger.warn(
    'evaluation-superseded',
    evaluationLogContext(context, null, {
      reasonCode: 'superseded',
      supersessionReason
    })
  )
}

const templateAvailabilityLead = computed(() =>
  activeExaminationName.value
    ? 'Für die gewählte Untersuchung ist keine Vorlage verfügbar. Verfügbare Vorlagen:'
    : 'Der Patientenuntersuchung ist keine Untersuchung zugeordnet. Verfügbare Vorlagen:'
)

function templateAvailabilityExaminationLabel(item: TemplateAvailabilityItem): string {
  if (flow.selectedReportLanguage === 'en') {
    return item.examinationNameEn || item.examinationNameDe || item.examinationName
  }
  return item.examinationNameDe || item.examinationNameEn || item.examinationName
}

const selectedTerminologyLabel = computed(() => {
  const field = terminology.medicalFieldLabel
  const bundle = terminology.activeBundle
    ? terminology.activeBundleLabel
    : 'Keine aktive Terminologie'
  return `${field} · ${bundle}`
})

const visibleTerminologyBundles = computed(() => terminology.bundles)
const preferredTerminologyKey = computed(() => {
  const registryDefault = terminology.registryActiveBundle
  return (
    rememberedTerminologyKey.value ||
    (registryDefault ? terminology.bundleKey(registryDefault) : '')
  )
})
const preferredTerminologyBundle = computed(() =>
  visibleTerminologyBundles.value.find(
    (bundle) => terminology.bundleKey(bundle) === preferredTerminologyKey.value
  )
)
const preferredTerminologyLabel = computed(() => {
  const bundle = preferredTerminologyBundle.value
  if (bundle) return `${bundle.moduleName} · ${bundle.version}`
  if (terminology.loading) return 'wird geladen'
  return preferredTerminologyKey.value
    ? 'gespeichertes Paket nicht verfügbar'
    : 'kein Standardpaket gewählt'
})

async function loadReportingLanguages() {
  reportLanguagesLoading.value = true
  reportLanguagesError.value = null
  try {
    const response = await fetchReportingLanguages()
    reportLanguageOptions.value = response.languages
    if (!response.languages.some((option) => option.code === flow.selectedReportLanguage)) {
      flow.setReportLanguage(response.defaultLanguage)
    }
  } catch (error) {
    reportLanguageOptions.value = []
    reportLanguagesError.value = reportingApiErrorMessage(
      error,
      'Berichtssprachen konnten nicht geladen werden.'
    )
  } finally {
    reportLanguagesLoading.value = false
  }
}

const currentPayload = computed(() => flow.currentRuntimeDraft?.payload || null)

const reportVerbosityOptions = computed<ReportVerbosity[]>(
  () => templateReference.value?.verbosityOptions ?? ['standard']
)
watch(
  () => [flow.selectedTemplateName, reportVerbosityOptions.value] as const,
  () => {
    const options = reportVerbosityOptions.value
    flow.selectedReportVerbosity = options.includes('standard')
      ? 'standard'
      : (options[0] ?? 'standard')
  },
  { immediate: true }
)

function hasUsableLlmDraftContext(
  draft: ReportingRuntimeDraft,
  identity: ReportTemplateIdentity,
  patientExaminationId: number
): boolean {
  const matchesDraft =
    draft.verificationStatus === 'verified' &&
    draft.patientExaminationId === patientExaminationId &&
    draft.templateName === flow.selectedTemplateName
  const matchesKnowledgeBase =
    Boolean(identity.moduleName) &&
    Boolean(identity.knowledgeBaseVersion) &&
    identity.moduleName === activeKbModule.value &&
    identity.knowledgeBaseVersion === activeKbVersion.value
  return matchesDraft && matchesKnowledgeBase
}

function getLlmReportContext() {
  const draft = flow.currentRuntimeDraft
  const identity = flow.selectedTemplateIdentity
  const patientExaminationId = activePatientExaminationId.value
  const templateName = flow.selectedTemplateName
  if (!draft || !identity || !patientExaminationId || !templateName) {
    return null
  }
  const moduleName = identity.moduleName
  const moduleVersion = identity.knowledgeBaseVersion
  if (!moduleName || !moduleVersion) {
    return null
  }
  if (!hasUsableLlmDraftContext(draft, identity, patientExaminationId)) {
    return null
  }
  if (!llmGenerationIsReady(draft, identity)) {
    return null
  }
  return {
    patientExaminationId,
    moduleName,
    moduleVersion,
    examinationName: draft.payload.examination,
    templateName,
    templateIdentity: identity,
    language: flow.selectedReportLanguage,
    verbosity: flow.selectedReportVerbosity,
    documentedFindings: draft.payload.patientFindings,
    sectionNotes: Object.entries(flow.templateSectionDrafts).flatMap(([name, section]) =>
      section ? [{ name, note: section.note }] : []
    ),
    existingText: flow.renderedReportText
  }
}

function llmGenerationIsReady(
  draft: ReportingRuntimeDraft,
  identity: ReportTemplateIdentity
): boolean {
  const templateIsPublished = identity.lifecycleStatus === 'published'
  const hasRequiredContent = Boolean(draft.payload.examination)
  const generationIsAvailable = flow.draftPersistenceStatus !== 'conflict'
  return templateIsPublished && hasRequiredContent && generationIsAvailable
}

const llmReport = useLlmReportGeneration({
  getContext: getLlmReportContext,
  applyText: (text, patientExaminationId, model) => {
    flow.setRenderedReportText(text, 'manual', model)
    void router.push(`/reporting/${String(patientExaminationId)}/report-editor`)
  },
  confirmReplace: () =>
    window.confirm('Vorhandenen Berichtstext durch einen neuen KI-Entwurf ersetzen?')
})

const llmSelectionValue = computed(() => {
  const chosen = llmReport.selection.value
  return chosen ? `${chosen.server}::${chosen.model}` : ''
})

function onLlmModelChange(event: Event) {
  const value = (event.target as HTMLSelectElement).value
  const separator = value.indexOf('::')
  if (separator > 0) {
    llmReport.select(value.slice(0, separator), value.slice(separator + 2))
  }
}

const caseIdLabel = computed(() => flow.caseId || 'Noch nicht gewählt')

const selectedPatientCase = computed(
  () => caseOptions.value.find((patientCase) => patientCase.caseId === flow.caseId) || null
)

const selected_patient_identity = computed(() => {
  const patient_id = flow.selectedPatientId
  if (
    !patient_id ||
    (routePatientExaminationId.value &&
      routePatientExaminationId.value !== flow.patientExaminationId)
  )
    return null
  const patient = patientStore.getPatientById(patient_id)
  if (patient) return patient
  const timeline_patient = flow.mediaPreload?.patient
  if (timeline_patient?.id === patient_id) return timeline_patient
  return { id: patient_id, dob: null }
})

const patientHeaderLabel = computed(() =>
  selected_patient_identity.value
    ? patient_display_name(selected_patient_identity.value)
    : 'Nicht gewählt'
)

const patientBirthDateLabel = computed(
  () => formatDateLabel(selected_patient_identity.value?.dob) || 'Nicht verfügbar'
)

const examinationTypeLabel = computed(
  () =>
    reportingConcepts.value?.examination.find((entry) => entry.name === activeExaminationName.value)
      ?.nameDe ||
    stringField(patientExaminationDetail.value, 'examinationNameDe', 'examination_name_de') ||
    activeExaminationName.value ||
    selectedPatientExaminationOption.value?.examinationDisplayName ||
    'Nicht gewählt'
)

// The findings page guards in-flight requests. Invalidate retained results on
// other workflow pages too, without reacting to autosave revision changes.
watch(
  [
    currentPayload,
    () => flow.indications,
    activePatientExaminationId,
    () => flow.selectedTemplateName
  ],
  () => {
    if (flow.lastTemplateValidation) flow.setLastTemplateValidation(null)
  },
  { deep: true }
)

function matchesCoverageIdentity(
  identity: ReportConceptCoverageIdentity,
  template: ReportTemplateIdentity,
  draft: ReportingRuntimeDraft
): boolean {
  return (
    identity.moduleName === activeKbModule.value &&
    identity.moduleVersion === activeKbVersion.value &&
    identity.templateVersion === template.templateVersion &&
    identity.templateVersion === draft.templateIdentity?.templateVersion &&
    template.templateHash === draft.templateIdentity.templateHash
  )
}

const currentValidation = computed(() => {
  const result = flow.lastTemplateValidation
  const draft = flow.currentRuntimeDraft
  const template = templateReference.value
  if (
    !result ||
    !hasVerifiedTemplateContext.value ||
    !template ||
    result.templateName !== template.name ||
    draft?.templateName !== template.name
  )
    return null
  const identity = result.conceptCoverage?.identity
  if (identity && !matchesCoverageIdentity(identity, template.identity, draft)) return null
  return result
})

function reviewAction(item: ReportConceptCoverageItem): string | null {
  const status = item.applicability.status
  if (status === 'not_applicable') return null
  if (status === 'unknown') return 'Anwendbarkeit prüfen'
  if (item.validationStatus === 'present') return null
  if (status === 'conditional') return 'Anwendbarkeit prüfen'
  if (item.validationStatus === 'missing') return 'Angabe ergänzen'
  if (item.validationStatus === 'invalid') return 'Angabe prüfen'
  return 'Nachweis klären'
}

const reviewItems = computed(() =>
  (currentValidation.value?.conceptCoverage?.concepts ?? []).flatMap((item) => {
    const action = reviewAction(item)
    return action ? [{ item, action }] : []
  })
)

const validationPresentation = computed(() => {
  const result = currentValidation.value
  if (!result) return { label: 'ungeprüft', pillClass: 'is-idle' }
  if (!result.ok) return { label: 'Abschluss blockiert', pillClass: 'is-error' }
  if (reviewItems.value.length) return { label: 'Optionale Hinweise', pillClass: 'is-idle' }
  return { label: 'Regeln erfüllt', pillClass: 'is-ready' }
})

const templateSectionsForReference = computed(() =>
  (templateReference.value?.reportSections || [])
    .slice()
    .sort((left, right) => (left.position || 0) - (right.position || 0))
)

const descriptorLabelsByName = computed(() =>
  descriptorLabelsForSections(templateSectionsForReference.value)
)

function getDescriptorLabel(name: string): string {
  return descriptorLabelsByName.value.get(normalizeKey(name)) || formatKnowledgeName(name)
}

const reportingConcepts = ref<CoreConceptCollection | null>(null)

const catalogFindingsByName = computed(
  () => new Map(findingCatalog.value.map((finding) => [normalizeKey(finding.name), finding]))
)

const validationIssueMessagesByFinding = computed(() =>
  groupValidationMessages(currentValidation.value, getValidationLabel)
)

const findingInstancesByName = computed(() =>
  indexFindingInstances(currentPayload.value?.patientFindings ?? [])
)

const findingStatusRows = computed<FindingStatusRow[]>(() => {
  const rows = templateSectionsForReference.value.flatMap((section) =>
    section.findings.map((templateFinding) =>
      buildFindingStatusRow({
        findingName: templateFinding.finding,
        sectionKey: normalizeKey(section.name),
        sectionTitle: getReportTemplateSectionDisplayName(section, flow.selectedReportLanguage),
        required: templateFinding.required,
        templateFinding
      })
    )
  )

  if (rows.length) {
    return rows
  }

  // Without a template, mirror the capture page: catalog findings stay addable and
  // draft findings outside the catalog remain visible.
  const catalogRows = findingCatalog.value.map((finding) =>
    buildFindingStatusRow({
      findingName: finding.name,
      sectionKey: 'annotation_catalog',
      sectionTitle: 'Befundkatalog',
      required: false,
      templateFinding: null
    })
  )
  const catalogKeys = new Set(catalogRows.map((row) => row.normalizedKey))
  const draftRows = [
    ...new Set((currentPayload.value?.patientFindings || []).map((finding) => finding.finding))
  ]
    .filter((findingName) => !catalogKeys.has(normalizeKey(findingName)))
    .map((findingName) =>
      buildFindingStatusRow({
        findingName,
        sectionKey: 'runtime_draft',
        sectionTitle: 'Lokaler Entwurf',
        required: false,
        templateFinding: null
      })
    )
  return [...catalogRows, ...draftRows]
})

const filteredFindingStatusRows = computed(() =>
  // A typed search looks across every status so not-yet-documented findings can be added.
  filterFindingStatuses(
    findingStatusRows.value,
    findingStatusQuery.value.trim() ? 'all' : findingStatusFilter.value,
    findingStatusQuery.value
  )
)

const templateContents = computed(() => {
  if (!activePatientExaminationId.value) return []
  const query = normalizeKey(findingStatusQuery.value)
  const matches = new Set(filteredFindingStatusRows.value.map((row) => row.sectionKey))
  return templateSectionsForReference.value.flatMap((section, index) => {
    const title = getReportTemplateSectionDisplayName(section, flow.selectedReportLanguage)
    const terms = [
      title,
      section.name,
      ...section.fields.flatMap((field) => [field.key, field.label || ''])
    ]
    if (
      query &&
      !matches.has(normalizeKey(section.name)) &&
      !terms.some((term) => normalizeKey(term).includes(query))
    )
      return []
    const editor = route.path === reportEditorStepTarget.value || !section.findings.length
    if (editor && !hasVerifiedTemplateContext.value) return []
    return [
      {
        title,
        number: index + 1,
        count: section.findings.length,
        hash: `#${sectionAnchorId(section.name)}`,
        path: editor ? reportEditorStepTarget.value : findingsStepTarget.value
      }
    ]
  })
})

const findingAddMessage = ref<{ ok: boolean; text: string } | null>(null)

function canAddFindingFromRail(row: FindingStatusRow): boolean {
  if (!currentPayload.value || !activePatientExaminationId.value || readOnlyRestoredDraft.value) {
    return false
  }
  if (row.templateFinding) {
    return row.templateFinding.multipleAllowed || row.instanceCount === 0
  }
  return catalogFindingsByName.value.has(row.normalizedKey)
}

async function addFindingFromRail(
  row: FindingStatusRow,
  requestedId?: string
): Promise<string | undefined> {
  if (!canAddFindingFromRail(row)) return
  const localId = flow.addFinding({
    findingName: row.findingName,
    ...(requestedId ? { localId: requestedId } : {})
  })
  if (!localId) {
    findingAddMessage.value = {
      ok: false,
      text: `„${row.label}“ konnte dem Bericht nicht hinzugefügt werden.`
    }
    return
  }
  flow.noteFindingAdded(catalogFindingsByName.value.get(row.normalizedKey)?.id ?? 0)
  selectedReferenceFindingKey.value = row.normalizedKey
  findingAddMessage.value = { ok: true, text: `„${row.label}“ hinzugefügt.` }
  await router.push(findingStatusTarget(row))
  await nextTick()
  document.getElementById(row.anchorId)?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  return localId
}

watch([findingStatusQuery, findingStatusFilter], () => {
  findingAddMessage.value = null
})

watch([activePatientExaminationId, () => flow.selectedTemplateName], () => {
  findingStatusQuery.value = ''
  findingAddMessage.value = null
})

const findingProgressSummary = computed(() => {
  // Catalog rows are choices, not obligations; only template rows define completeness.
  const rows = templateSectionsForReference.value.length
    ? findingStatusRows.value
    : findingStatusRows.value.filter((row) => row.instanceCount > 0)
  if (!rows.length) {
    return 'Keine Befunde'
  }
  const complete = rows.filter((row) => row.status === 'complete').length
  const open = rows.filter((row) => row.status === 'warning' || row.status === 'missing').length
  return open
    ? `${String(complete)}/${String(rows.length)} vollständig · ${String(open)} offen`
    : `${String(complete)}/${String(rows.length)} vollständig`
})

const routeReferenceFindingKey = computed(() =>
  typeof route.hash === 'string' ? route.hash.match(/^#finding-(.+)$/)?.[1] : undefined
)

const activeReferenceFindingKey = computed(
  () =>
    [selectedReferenceFindingKey.value, routeReferenceFindingKey.value]
      .filter((key): key is string => Boolean(key))
      .map((key) => findingStatusRows.value.find((row) => row.normalizedKey === normalizeKey(key)))
      .find(Boolean)?.normalizedKey ||
    findingStatusRows.value.find((row) => row.status === 'warning' || row.status === 'missing')
      ?.normalizedKey ||
    findingStatusRows.value[0]?.normalizedKey ||
    null
)

const activeReferenceFinding = computed(
  () =>
    findingStatusRows.value.find((row) => row.normalizedKey === activeReferenceFindingKey.value) ??
    null
)

const activeFindingInstances = computed(() =>
  activeReferenceFinding.value
    ? (findingInstancesByName.value.get(activeReferenceFinding.value.normalizedKey) ?? [])
    : []
)

const activeFindingCatalogDefinition = computed(() =>
  activeReferenceFinding.value
    ? (catalogFindingsByName.value.get(activeReferenceFinding.value.normalizedKey) ?? null)
    : null
)

const activeFindingDescription = computed(
  () => activeFindingCatalogDefinition.value?.description.trim() || 'Keine Beschreibung verfügbar.'
)

const activeReferenceClassifications = computed(() =>
  activeReferenceFinding.value
    ? classificationReferences(
        activeReferenceFinding.value.templateFinding,
        activeFindingCatalogDefinition.value,
        descriptorLabelsByName.value
      )
    : []
)

const activeAdviceRows = computed<KbAdviceRow[]>(() => {
  const active = activeReferenceFinding.value
  if (!active) {
    return []
  }
  return [...interventionAdviceRows(active.findingName), ...unitAdviceRows(active.findingName)]
})

const activeSuggestedActions = computed(() => {
  const active = activeReferenceFinding.value
  if (!active) {
    return []
  }
  const suggestions = [
    ...collectValidatorSuggestions(interventionValidatorsForFinding(active.findingName)),
    ...collectValidatorSuggestions(unitValidatorsForFinding(active.findingName)),
    ...collectIssueSuggestions(currentValidation.value?.issues || [])
  ]
  return Array.from(new Set(suggestions))
})

function rememberTerminologyBundle(key: string) {
  rememberedTerminologyKey.value = key
  try {
    if (terminologyPreferenceStorageKey.value) {
      localStorage.setItem(terminologyPreferenceStorageKey.value, key)
    }
  } catch {
    // The current view keeps its reactive preference.
  }
}

function onTerminologyBundleSelect(event: Event) {
  const select = event.target as HTMLSelectElement
  const bundleKey = select.value
  if (terminology.findBundleByKey(bundleKey)) {
    rememberTerminologyBundle(bundleKey)
  } else {
    select.value = preferredTerminologyKey.value
  }
}

async function retryTerminologyBundles() {
  terminologyImportMessage.value = ''
  try {
    await terminology.loadBundles()
    lastReconciledBundleIdentity = null
    await reconcileActiveTerminology()
  } catch (error: unknown) {
    terminologyImportMessage.value = reportingApiErrorMessage(
      error,
      'Terminologieregister konnte nicht geladen werden.'
    )
  }
}

function readRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {}
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value)
}

function readListPayload(value: unknown): unknown[] {
  if (isUnknownArray(value)) {
    return value
  }
  const results = readRecord(value).results
  if (isUnknownArray(results)) {
    return results
  }
  throw new TypeError('Patient examination list response must contain an array.')
}

function getValidationLabel(name: string): string {
  const entries = findingCatalog.value.flatMap((finding) => [
    finding,
    ...mergeFindingClassifications(finding)
  ])
  const entry = entries.find((candidate) => candidate.name === name)
  for (const kind of ['finding', 'classification', 'intervention', 'unit'] as const) {
    const concept = reportingConcepts.value?.[kind].find((candidate) => candidate.name === name)
    if (concept) return getCoreConceptLocalizedName(concept, 'de', name, entry)
  }
  return entry ? getFindingCatalogLocalizedName(entry, 'de') : formatKnowledgeName(name)
}

function getFindingLabel(findingName: string): string {
  const finding = catalogFindingsByName.value.get(normalizeKey(findingName))
  return getCoreConceptLocalizedName(
    reportingConcepts.value?.finding.find((entry) => entry.name === findingName),
    'de',
    formatKnowledgeName(findingName),
    finding
  )
}

function getClassificationLabel(findingName: string, classificationName: string): string {
  const finding = catalogFindingsByName.value.get(normalizeKey(findingName))
  const classification = mergeFindingClassifications(finding).find(
    (entry) => normalizeKey(entry.name) === normalizeKey(classificationName)
  )
  return getCoreConceptLocalizedName(
    reportingConcepts.value?.classification.find((entry) => entry.name === classificationName),
    'de',
    formatKnowledgeName(classificationName),
    classification
  )
}

function instancesForFinding(findingName: string): ReportTemplateRuntimePatientFindingInput[] {
  return findingInstancesByName.value.get(normalizeKey(findingName)) ?? []
}

function findingTagNames(key: string): string[] {
  return catalogFindingsByName.value.get(key)?.tagAssignments?.map((tag) => tag.name) ?? []
}

function buildFindingStatusRow(params: {
  findingName: string
  sectionKey: string
  sectionTitle: string
  required: boolean
  templateFinding: ReportTemplateFinding | null
}): FindingStatusRow {
  const normalizedKey = normalizeKey(params.findingName)
  const instances = instancesForFinding(params.findingName)
  const validationMessages = validationIssueMessagesByFinding.value.get(normalizedKey) || []
  const missingClassifications = missingRequiredClassifications(
    params.templateFinding,
    instances
  ).map((classification) => getClassificationLabel(params.findingName, classification))
  const messages = Array.from(
    new Set([
      ...validationMessages,
      ...(params.required && !instances.length
        ? ['Dieser Befund ist in der Vorlage erforderlich.']
        : []),
      ...(missingClassifications.length
        ? [`Erforderliche Klassifikationen fehlen: ${missingClassifications.join(', ')}.`]
        : [])
    ])
  )

  let status: FindingStatus = 'empty'
  if (params.required && !instances.length) {
    status = 'missing'
  } else if (validationMessages.length || missingClassifications.length) {
    status = 'warning'
  } else if (instances.length) {
    status = 'complete'
  }

  return {
    key: `${params.sectionKey}:${normalizedKey}`,
    normalizedKey,
    tags: findingTagNames(normalizedKey),
    findingName: params.findingName,
    label: getFindingLabel(params.findingName),
    sectionKey: params.sectionKey,
    sectionTitle: params.sectionTitle,
    anchorId: findingAnchorId(params.findingName),
    required: params.required,
    instanceCount: instances.length,
    status,
    statusLabel: findingStatusLabel(status, params.required),
    iconClass: findingStatusIconClass(status),
    messages,
    templateFinding: params.templateFinding
  }
}

// Vue Router does not navigate a second time to the same fragment.
function refocusAnchor(hash: string) {
  if (route.hash === hash) document.getElementById(hash.slice(1))?.focus()
}

function followFindingFocus(event: FocusEvent) {
  if (!(event.target instanceof HTMLElement)) return
  const key = event.target.closest<HTMLElement>('[data-finding-key]')?.dataset.findingKey
  if (key) setReferenceFinding(key)
}

function setReferenceFinding(key: string) {
  if (selectedReferenceFindingKey.value !== key) selectedSuggestionId.value = null
  selectedReferenceFindingKey.value = key
}

function selectReferenceFinding(row: FindingStatusRow) {
  setReferenceFinding(row.normalizedKey)
  refocusAnchor(`#${row.anchorId}`)
}

function findingStatusTarget(row: FindingStatusRow) {
  const patientExaminationId = activePatientExaminationId.value
  if (!patientExaminationId) {
    return { path: route.path, hash: `#${row.anchorId}` }
  }
  return {
    path: `/reporting/${String(patientExaminationId)}/findings`,
    hash: `#${row.anchorId}`
  }
}

function validatorsForFinding<T extends { finding: string }>(
  validators: T[] | undefined,
  findingName: string
): T[] {
  const key = normalizeKey(findingName)
  return (validators || []).filter((validator) => normalizeKey(validator.finding) === key)
}

function interventionValidatorsForFinding(findingName: string): InterventionValidatorExecution[] {
  return validatorsForFinding(currentValidation.value?.interventionValidators, findingName)
}

function unitValidatorsForFinding(findingName: string): UnitValidatorExecution[] {
  return validatorsForFinding(currentValidation.value?.unitValidators, findingName)
}

function interventionAdviceRows(findingName: string): KbAdviceRow[] {
  return interventionValidatorsForFinding(findingName).map((validator) => ({
    key: `intervention:${validator.name}`,
    kind: 'Intervention',
    title: getValidationLabel(validator.intervention),
    detail: validator.ok ? 'Regel erfüllt' : 'Diese Intervention ist erforderlich.',
    ok: validator.ok,
    messages: validator.issues.map((issue) => issue.message)
  }))
}

function unitAdviceRows(findingName: string): KbAdviceRow[] {
  return unitValidatorsForFinding(findingName).map((validator) => ({
    key: `unit:${validator.name}`,
    kind: 'Einheit',
    title: getValidationLabel(validator.unit),
    detail: validator.ok
      ? `${getClassificationLabel(findingName, validator.classification)} verwendet die erwartete Einheit.`
      : `${getClassificationLabel(findingName, validator.classification)} erwartet "${getValidationLabel(validator.unit)}".`,
    ok: validator.ok,
    messages: validator.issues.map((issue) => issue.message)
  }))
}

function collectIssueSuggestions(issues: RuntimeValidationIssue[]): string[] {
  return issues.flatMap((issue) => [
    ...extractStringList(issue.details?.suggestedActions),
    ...extractStringList(issue.details?.suggested_actions),
    ...extractStringList(issue.details?.recommendations)
  ])
}

function collectValidatorSuggestions(
  validators: Array<{ hint: Record<string, unknown>; issues: RuntimeValidationIssue[] }>
): string[] {
  return validators.flatMap((validator) => [
    ...extractStringList(validator.hint.suggestedActions),
    ...extractStringList(validator.hint.suggested_actions),
    ...extractStringList(validator.hint.suggestions),
    ...extractStringList(validator.hint.recommendations),
    ...collectIssueSuggestions(validator.issues)
  ])
}

function formatDescriptorValue(value: unknown): string {
  if (typeof value === 'boolean') {
    return value ? 'Ja' : 'Nein'
  }
  if (typeof value === 'string' || typeof value === 'number') {
    return String(value)
  }
  return '[Ungültiger Deskriptorwert]'
}

function formatRuntimeFindingInstance(instance: ReportTemplateRuntimePatientFindingInput): string {
  if (!instance.classificationChoices.length) {
    return 'Keine Klassifikation gesetzt'
  }
  const finding = catalogFindingsByName.value.get(normalizeKey(instance.finding))
  const classifications = mergeFindingClassifications(finding)
  return instance.classificationChoices
    .map((choice) => {
      const classification = classifications.find(
        (entry) => normalizeKey(entry.name) === normalizeKey(choice.classification)
      )
      const catalogChoice = classification?.choices.find(
        (entry) => normalizeKey(entry.name) === normalizeKey(choice.classificationChoice)
      )
      const descriptors = choice.descriptors
        .map(
          (descriptor) =>
            `${getDescriptorLabel(descriptor.classificationChoiceDescriptor)}: ${formatDescriptorValue(descriptor.descriptorValue)}`
        )
        .join(', ')
      const choiceLabel = getCoreConceptLocalizedName(
        reportingConcepts.value?.classificationChoice.find(
          (entry) => entry.name === choice.classificationChoice
        ),
        'de',
        formatKnowledgeName(choice.classificationChoice),
        catalogChoice
      )
      const base = `${getClassificationLabel(instance.finding, choice.classification)} = ${choiceLabel}`
      return descriptors ? `${base} (${descriptors})` : base
    })
    .join(' · ')
}

function clearInactiveTerminologySelection() {
  if (terminology.activeBundle) {
    return
  }
  markCurrentDraftUnverified()
  flow.setTemplateSelection({
    moduleName: '',
    templateName: null,
    templateIdentity: null
  })
}

function markCurrentDraftUnverified() {
  const draft = flow.currentRuntimeDraft
  if (!draft) {
    return
  }
  const activeBundle = terminology.activeBundle
  const draftVersion = draftKnowledgeBaseVersion(draft)
  if (!activeBundle && !draft.moduleName && !draftVersion && !draft.templateName) return
  const matchesActiveBundle = draftMatchesTerminologyBundle(draft, draftVersion, activeBundle)
  if (matchesActiveBundle && draft.verificationStatus === 'verified') {
    return
  }
  const alreadyBlocked =
    draft.verificationStatus === 'unverified' &&
    draft.persistencePolicy === 'blocked_until_verified'
  if (alreadyBlocked) {
    return
  }
  flow.setRuntimeDraft({
    ...draft,
    verificationStatus: 'unverified',
    persistencePolicy: 'blocked_until_verified'
  })
}

function draftKnowledgeBaseVersion(draft: ReportingRuntimeDraft): string | null {
  return draft.templateIdentity?.knowledgeBaseVersion || draft.payload.knowledgeBaseVersion || null
}

function draftMatchesTerminologyBundle(
  draft: ReportingRuntimeDraft,
  draftVersion: string | null,
  activeBundle: typeof terminology.activeBundle
): boolean {
  if (!activeBundle) {
    return false
  }
  return draft.moduleName === activeBundle.moduleName && draftVersion === activeBundle.version
}

function clearTerminologyDerivedViewState() {
  findingCatalog.value = []
  reportingConcepts.value = null
  availableTemplates.value = []
  templateLoading.value = false
  templateSelectionError.value = null
  templateAvailability.value = []
  templateAvailabilityError.value = null
  draftBootstrapError.value = null
  selectedReferenceFindingKey.value = null
}

async function reconcileActiveTerminology() {
  const bundleIdentity = activeBundleIdentityKey.value
  if (lastReconciledBundleIdentity === bundleIdentity) {
    return
  }
  if (
    flow.hasUnpersistedDraftChanges &&
    flow.currentRuntimeDraft?.persistencePolicy !== 'blocked_until_verified'
  ) {
    try {
      await flow.flushDraftAutosave()
    } catch (error: unknown) {
      draftBootstrapError.value = `Der aktuelle Entwurf konnte vor dem Terminologiewechsel nicht gespeichert werden. ${reportingApiErrorMessage(error, 'Bitte erneut versuchen.')}`
      return
    }
  }
  draftBootstrapGeneration += 1
  draftBootstrapInFlight.value = null
  markCurrentDraftUnverified()
  clearTerminologyDerivedViewState()

  if (!terminology.activeBundle) {
    clearInactiveTerminologySelection()
    lastReconciledBundleIdentity = bundleIdentity
    return
  }

  flow.setTemplateSelection({
    moduleName: terminology.activeBundle.moduleName,
    templateIdentity: null
  })
  const patientExaminationId = activePatientExaminationId.value
  if (patientExaminationId) {
    await hydrateDraftForRoutePatientExamination(patientExaminationId)
  }
  if (!draftBootstrapError.value && bundleIdentity === activeBundleIdentityKey.value) {
    lastReconciledBundleIdentity = bundleIdentity
  }
}

function ensureTerminologyBundlesLoaded(): Promise<void> {
  if (terminology.activeBundle || terminology.bundles.length || terminology.error) {
    clearInactiveTerminologySelection()
    return Promise.resolve()
  }
  if (terminologyLoadPromise.value) {
    return terminologyLoadPromise.value
  }

  const task = terminology
    .loadBundles()
    .then(() => {
      clearInactiveTerminologySelection()
    })
    .catch((error: unknown) => {
      logger.error('terminology-load-failed', error)
    })
    .finally(() => {
      terminologyLoadPromise.value = null
    })
  terminologyLoadPromise.value = task
  return task
}

function assertPatientExaminationKnowledgeBaseCompatibility(
  detail: Record<string, unknown>,
  context: DraftBootstrapContext
): void {
  if (!context.moduleName || !context.moduleVersion) {
    return
  }
  const pinned = readReportingKnowledgeBaseIdentity(detail) || context.pinnedIdentity
  if (
    pinned &&
    (pinned.moduleName !== context.moduleName || pinned.moduleVersion !== context.moduleVersion)
  ) {
    logger.warn(
      'evaluation-identity-mismatch',
      evaluationLogContext(
        { ...context, pinnedIdentity: pinned },
        readReportingKnowledgeBaseIdentity(detail),
        { reasonCode: 'knowledge-base-identity-mismatch' }
      )
    )
    throw new ReportingKnowledgeBaseMismatchError({
      patientExaminationId: context.patientExaminationId,
      pinnedIdentity: pinned,
      activeBundle: {
        moduleName: context.moduleName,
        version: context.moduleVersion
      }
    })
  }
}

function resolvePatientKey(raw: Record<string, unknown>): string {
  const patientId = extractPatientId(raw)
  if (!patientId)
    throw new Error('Die Patientenuntersuchung enthält keine gültige Patientenzuordnung.')
  return `patient_${String(patientId)}`
}

function examinationInterventions(detail: Record<string, unknown>) {
  const names = detail.patientInterventions ?? detail.patient_interventions
  if (names === undefined) return {}
  if (!isInterventionList(names)) throw new Error('Ungültige Interventionen der Untersuchung.')
  return names.length ? { patientInterventions: names } : {}
}

function extractExaminers(detail: Record<string, unknown>): string[] {
  const examiners = detail.examiners
  if (examiners === undefined) return [] // Older detail responses omit this field.
  if (
    !Array.isArray(examiners) ||
    !examiners.every((entry): entry is string => typeof entry === 'string')
  ) {
    throw new Error('Die Untersucherangaben der Patientenuntersuchung sind ungültig.')
  }
  return examiners
}

function extractExaminationName(raw: Record<string, unknown>): string {
  return stringField(raw, 'examination', 'examinationName', 'examination_name') ?? ''
}

function extractExaminationId(raw: Record<string, unknown>): number | null {
  return toPositiveInteger(raw.examinationId ?? raw.examination_id)
}

function extractDraftDate(raw: Record<string, unknown>): string | null {
  const value =
    (typeof raw.date_start === 'string' && raw.date_start) ||
    (typeof raw.dateStart === 'string' && raw.dateStart) ||
    (typeof raw.date === 'string' && raw.date) ||
    null
  if (!value) {
    return null
  }
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? value : parsed.toISOString()
}

function stringField(record: Record<string, unknown> | null, ...keys: string[]): string | null {
  for (const key of keys) {
    const value = record?.[key]
    if (typeof value === 'string' && value.trim()) {
      return value.trim()
    }
  }
  return null
}

function caseExaminationOptions(patientCase: PatientCase): PatientExaminationOption[] {
  return patientCase.patientExaminations
    .map(normalizePatientExaminationOption)
    .filter((option): option is PatientExaminationOption => option !== null)
}

function activateCase(patientCase: PatientCase): void {
  flow.setCaseContext({ caseId: patientCase.caseId, selectedPatientId: patientCase.patient })
  mergeCaseOptions([patientCase])
}

function mergeCaseOptions(rows: PatientCase[]): void {
  const byCaseId = new Map(caseOptions.value.map((row) => [row.caseId, row]))
  for (const row of rows) {
    byCaseId.set(row.caseId, row)
  }
  caseOptions.value = [...byCaseId.values()].sort((left, right) =>
    right.admissionDate.localeCompare(left.admissionDate)
  )
}

async function fetchCaseOptions(patientId: number): Promise<void> {
  const requestGeneration = ++caseOptionsRequestGeneration
  caseOptionsError.value = null
  try {
    const rows = await fetchPatientCases({ patientId })
    if (
      requestGeneration !== caseOptionsRequestGeneration ||
      patientId !== flow.selectedPatientId
    ) {
      return
    }
    caseOptions.value = rows
    const requestedCaseId = readRecord(route.query).case_id
    const activeCase = rows.find(
      (row) => row.caseId === (requestedCaseId === undefined ? flow.caseId : requestedCaseId)
    )
    if (activeCase) {
      activateCase(activeCase)
    } else if (requestedCaseId !== undefined) {
      flow.setCaseContext({ caseId: null })
      caseOptionsError.value = 'Der angeforderte Fall gehört nicht zu diesem Patienten.'
    }
  } catch (error: unknown) {
    if (requestGeneration !== caseOptionsRequestGeneration) {
      return
    }
    caseOptions.value = []
    caseOptionsError.value = reportingApiErrorMessage(error, 'Fälle konnten nicht geladen werden.')
  }
}

function setUnresolvedCaseContext(
  patientExaminationId: number,
  matches: PatientCase[],
  requestedCaseId: unknown
): void {
  flow.setCaseContext({ caseId: null })
  if (matches.length === 0 && requestedCaseId === undefined) {
    examinationWithoutCaseId.value = patientExaminationId
  }
  caseOptionsError.value = matches.length
    ? 'Fallzuordnung nicht eindeutig. Bitte einen passenden Fall ausdrücklich wählen.'
    : 'Diese Patientenuntersuchung ist keinem persistierten Fall zugeordnet.'
}

async function ensureCaseForPatientExamination(patientExaminationId: number): Promise<void> {
  const requestGeneration = ++caseOptionsRequestGeneration
  examinationWithoutCaseId.value = null
  try {
    const rows = await fetchPatientCases({ patientExaminationId })
    if (
      requestGeneration !== caseOptionsRequestGeneration ||
      patientExaminationId !== activePatientExaminationId.value
    ) {
      return
    }
    mergeCaseOptions(rows)
    const matches = rows.filter((row) =>
      row.patientExaminations.some((examination) => examination.id === patientExaminationId)
    )
    const requestedCaseId = readRecord(route.query).case_id
    const patientCase =
      requestedCaseId === undefined
        ? (matches.find((row) => row.caseId === flow.caseId) ??
          (matches.length === 1 ? matches[0] : undefined))
        : matches.find((row) => row.caseId === requestedCaseId)
    if (!patientCase) {
      setUnresolvedCaseContext(patientExaminationId, matches, requestedCaseId)
      return
    }
    caseOptionsError.value = null
    activateCase(patientCase)
  } catch (error: unknown) {
    if (requestGeneration !== caseOptionsRequestGeneration) {
      return
    }
    flow.setCaseContext({ caseId: null })
    caseOptionsError.value = reportingApiErrorMessage(
      error,
      'Die Fallzuordnung konnte nicht geladen werden.'
    )
  }
}

function upsertPatientExaminationOption(option: PatientExaminationOption) {
  const next = patientWideExaminationOptions.value.slice()
  const index = next.findIndex((entry) => entry.id === option.id)
  if (index >= 0) {
    next[index] = option
  } else {
    next.unshift(option)
  }
  patientWideExaminationOptions.value = next
}

async function fetchPatientExaminationOptions(patientId: number) {
  const requestGeneration = ++patientOptionsRequestGeneration
  patientExaminationOptionsError.value = null
  try {
    const rows: unknown[] = []
    const isCurrent = () =>
      requestGeneration === patientOptionsRequestGeneration && patientId === flow.selectedPatientId
    let hasMore: boolean
    do {
      const response = await axiosInstance.get<unknown>(
        r(endpoints.examination.patientExaminationList),
        {
          params: { patient_id: patientId, ...(rows.length ? { offset: rows.length } : {}) }
        }
      )
      if (!isCurrent()) return
      const page = readListPayload(response.data)
      const pagination = readRecord(response.data)
      hasMore = (pagination.hasMore ?? pagination.has_more) === true
      if (hasMore && !page.length)
        throw new Error('Die Untersuchungsliste enthält eine leere Folgeseite.')
      rows.push(...page)
    } while (hasMore)
    patientWideExaminationOptions.value = rows
      .map(normalizePatientExaminationOption)
      .filter((option): option is PatientExaminationOption => option !== null)
  } catch (error: unknown) {
    if (requestGeneration !== patientOptionsRequestGeneration) {
      return
    }
    patientWideExaminationOptions.value = []
    patientExaminationOptionsError.value = reportingApiErrorMessage(
      error,
      'Patientenuntersuchungen konnten nicht geladen werden.'
    )
  }
}

async function flushDraftBeforeContextSwitch(
  nextPatientExaminationId: number | null
): Promise<boolean> {
  if (flow.patientExaminationId === nextPatientExaminationId || !flow.hasUnpersistedDraftChanges) {
    return true
  }
  try {
    await flow.flushDraftAutosave()
    return true
  } catch (error: unknown) {
    const detail = reportingApiErrorMessage(error, 'unbekannter Speicherfehler')
    draftBootstrapError.value = `Der aktuelle Entwurf konnte nicht gespeichert werden. Die Untersuchung wurde nicht gewechselt. ${detail}`
    return false
  }
}

async function onPatientSelection(rawValue: string): Promise<void> {
  const patientId = toPositiveInteger(rawValue)
  if (patientId === flow.selectedPatientId) {
    return
  }
  if (!(await flushDraftBeforeContextSwitch(null))) {
    return
  }
  flow.resetForPatientSwitch()
  flow.setCaseSelection({ selectedPatientId: patientId })
  patientExaminationCreationError.value = null
}

function onExaminationSelection(rawValue: string): void {
  flow.setCaseSelection({ selectedExaminationId: toPositiveInteger(rawValue) })
  patientExaminationCreationError.value = null
}

function examinationRecoveryContext(examinationId: number) {
  const patientExaminationId = activePatientExaminationId.value
  const examination = examinations.value.find((entry) => entry.id === examinationId)
  if (
    !patientExaminationId ||
    !examination ||
    !missingPersistedExamination.value ||
    examinationRecoverySaving.value
  ) {
    return null
  }
  return { patientExaminationId, examination }
}

function hasAssignedExamination(detail: Record<string, unknown>): boolean {
  return Boolean(extractExaminationName(detail)) || extractExaminationId(detail) !== null
}

function applyRecoveredExamination(
  patientExaminationId: number,
  examinationId: number,
  examinationName: string,
  detail: Record<string, unknown>
): void {
  patientExaminationDetail.value = detail
  patientExaminationIdentityLoadedId.value = patientExaminationId
  const option = normalizePatientExaminationOption(detail)
  if (option) upsertPatientExaminationOption(option)
  flow.setCaseSelection({ selectedExaminationId: examinationId })
  const draft = flow.currentRuntimeDraft
  if (draft?.patientExaminationId === patientExaminationId && !draft.payload.examination) {
    flow.setRuntimeDraft({
      ...draft,
      payload: { ...draft.payload, examination: examinationName },
      verificationStatus: 'unverified'
    })
  }
}

async function assignMissingExamination(examinationId: number): Promise<void> {
  const context = examinationRecoveryContext(examinationId)
  if (!context) return
  const { patientExaminationId, examination } = context
  examinationRecoverySaving.value = true
  examinationRecoveryError.value = null
  const isCurrent = () => activePatientExaminationId.value === patientExaminationId
  const endpoint = r(endpoints.examination.patientExaminationDetail(patientExaminationId))
  try {
    await draftBootstrapInFlight.value?.promise
    if (!isCurrent()) return
    // Re-read before assigning so a resolved examination is never deliberately replaced.
    const latest = await axiosInstance.get<Record<string, unknown>>(endpoint)
    if (!isCurrent()) return
    if (hasAssignedExamination(latest.data)) {
      throw new Error(
        'Die Untersuchung wurde inzwischen zugeordnet. Bitte laden Sie die Ansicht neu.'
      )
    }
    const response = await axiosInstance.patch<Record<string, unknown>>(endpoint, {
      examination: examination.name
    })
    if (!isCurrent()) return
    if (extractExaminationName(response.data) !== examination.name) {
      throw new Error(
        'Die gespeicherte Untersuchungszuordnung konnte nicht bestätigt werden. Bitte laden Sie die Ansicht neu.'
      )
    }
    applyRecoveredExamination(patientExaminationId, examinationId, examination.name, response.data)
    // Reuse normal hydration and template compatibility checks; retain existing draft content.
    await hydrateDraftForRoutePatientExamination(patientExaminationId)
  } catch (error: unknown) {
    if (isCurrent()) {
      examinationRecoveryError.value = reportingApiErrorMessage(
        error,
        'Die Untersuchung konnte nicht zugeordnet werden.'
      )
    }
  } finally {
    examinationRecoverySaving.value = false
  }
}

async function startNewPatientExamination(): Promise<void> {
  if (!(await flushDraftBeforeContextSwitch(null))) {
    return
  }
  const selectedPatientId = flow.selectedPatientId
  const selectedExaminationId = flow.selectedExaminationId
  flow.resetForPatientSwitch()
  // Keep the previous context as editable defaults for a new study.
  flow.setCaseSelection({ selectedPatientId, selectedExaminationId })
  patientExaminationCreationError.value = null
  await router.push('/reporting')
}

async function createPatientExaminationContext(): Promise<void> {
  if (!flow.selectedPatientId || !flow.selectedExaminationId) {
    patientExaminationCreationError.value = 'Bitte wählen Sie zuerst Patient und Untersuchung aus.'
    return
  }

  const selectedPatient = patientStore.getPatientById(flow.selectedPatientId)
  const selectedExamination = examinations.value.find(
    (entry) => entry.id === flow.selectedExaminationId
  )
  if (!selectedPatient || !selectedExamination) {
    patientExaminationCreationError.value =
      'Patient oder Untersuchung konnte nicht eindeutig aufgelöst werden.'
    return
  }

  patientExaminationCreationLoading.value = true
  patientExaminationCreationError.value = null
  try {
    const choice = newExaminationTemplate.value
    if (!choice || choice.template.examination !== selectedExamination.name) {
      throw new Error('Bitte eine Berichtsvorlage mit Terminologiepaket und Version auswählen.')
    }
    if (`${choice.moduleName}@@${choice.version}` !== activeBundleIdentityKey.value) {
      terminology.selectReportingBundle(choice)
      await reconcileActiveTerminology()
    }
    flow.setTemplateSelection({
      moduleName: choice.moduleName,
      templateName: choice.template.name,
      templateIdentity: null
    })
    const now = new Date()
    const result = await createCaseWithExamination({
      admissionDate: now.toISOString(),
      patientExamination: {
        patient: flow.selectedPatientId,
        examination: selectedExamination.name,
        dateStart: now.toISOString().split('T')[0],
        ...examinationCreationIdentity(choice)
      }
    })
    const patientExamination = result.patientExamination as PatientExamination
    creationTemplateBinding = {
      patientExaminationId: patientExamination.id,
      templateName: choice.template.name
    }
    patientExaminationStore.addPatientExamination(patientExamination)
    patientExaminationStore.setCurrentPatientExaminationId(patientExamination.id)
    mergeCaseOptions([result.case])
    activateCase(result.case)
    flow.setPatientExaminationContext({
      patientExaminationId: patientExamination.id,
      selectedPatientId: flow.selectedPatientId,
      selectedExaminationId: flow.selectedExaminationId,
      preserveTemplateSelection: true
    })
    await router.push(`/reporting/${String(patientExamination.id)}/findings`)
  } catch (error: unknown) {
    patientExaminationCreationError.value = reportingApiErrorMessage(
      error,
      'Die Patientenuntersuchung konnte nicht angelegt werden.'
    )
  } finally {
    patientExaminationCreationLoading.value = false
  }
}

function draftHasRuntimeContent(): boolean {
  const payload = flow.currentRuntimeDraft?.payload
  return [
    payload?.patientFindings.length,
    payload?.patientInterventions?.length,
    flow.hasUnpersistedDraftChanges,
    flow.indications.some((row) => row.examinationIndicationId !== null),
    flow.renderedReportText,
    Object.keys(readRecord(flow.templateSectionDrafts)).length,
    flow.activeReportId,
    flow.findingsRevision > 0
  ].some(Boolean)
}

function restoreTemplateSelect(select: HTMLSelectElement | undefined, name: string | null): void {
  if (select) {
    select.value = name || ''
  }
}

function confirmTemplateSelectionChange(select: HTMLSelectElement | undefined): boolean {
  if (!draftHasRuntimeContent()) {
    return true
  }
  const confirmed = window.confirm(
    'Vorlage wirklich wechseln? Befunde, Medikation und Indikationen bleiben erhalten. Abschnittsnotizen und Berichtstext werden ersetzt.'
  )
  if (!confirmed) {
    restoreTemplateSelect(select, flow.selectedTemplateName)
  }
  return confirmed
}

function createDraftBootstrapContext(patientExaminationId: number): DraftBootstrapContext {
  const bundle = terminology.activeBundle
  return Object.freeze({
    generation: draftBootstrapGeneration,
    patientExaminationId,
    bundleKey: bundle ? terminology.bundleKey(bundle) : '',
    moduleName: bundle?.moduleName ?? '',
    moduleVersion: bundle?.version ?? '',
    pinnedIdentity: flow.patientExaminationId === patientExaminationId ? pinnedIdentity.value : null
  })
}

async function onTemplateSelectionChange(name: string, select?: HTMLSelectElement) {
  const previousName = flow.selectedTemplateName
  const previousIdentity = flow.selectedTemplateIdentity
  if (!name || name === previousName) {
    return
  }
  const selected = availableTemplates.value.find((template) => template.name === name) || null
  if (!selected) {
    templateSelectionError.value =
      'Die ausgewählte Vorlage ist nicht mehr veröffentlicht oder nicht verfügbar.'
    restoreTemplateSelect(select, previousName)
    return
  }
  if (!flow.patientExaminationId || !activePatientExaminationId.value) {
    templateSelectionError.value = 'Bitte wählen Sie zuerst eine Patientenuntersuchung.'
    restoreTemplateSelect(select, previousName)
    return
  }

  if (!confirmTemplateSelectionChange(select)) {
    return
  }

  templateSelectionError.value = null
  const originContext = createDraftBootstrapContext(flow.patientExaminationId)
  try {
    await applyTemplateSelectionChange(selected, originContext)
  } catch (error: unknown) {
    if (error instanceof SupersededReportingContextError) {
      return
    }
    flow.setTemplateSelection({
      moduleName: activeKbModule.value,
      templateName: previousName,
      templateIdentity: previousIdentity
    })
    templateSelectionError.value = reportingApiErrorMessage(
      error,
      'Die neue Berichtsvorlage konnte nicht vorbereitet werden; der bisherige Entwurf bleibt erhalten.'
    )
    restoreTemplateSelect(select, previousName)
  }
}

async function resolveOverwriteTemplate(
  choice: TerminologyReportTemplateChoice,
  origin: DraftBootstrapContext
): Promise<ReportTemplatePayload> {
  const projection = await fetchExaminationReportingContext(
    choice.moduleName,
    choice.version,
    choice.template.examination
  )
  assertBootstrapContextCurrent(origin)
  const selected = projection.reportTemplates.find((entry) => entry.name === choice.template.name)
  if (!selected) throw new Error('Die ausgewählte Vorlage ist nicht mehr veröffentlicht.')
  return selected
}

async function resolveOverwriteRevisionAndContext(
  origin: DraftBootstrapContext,
  selected: ReportTemplatePayload
): Promise<ReportDraftResponse> {
  const patientExaminationId = origin.patientExaminationId
  const persisted = await fetchPatientExaminationDraft(patientExaminationId)
  assertBootstrapContextCurrent(origin)
  const revision = flow.currentRuntimeDraft?.revision ?? persisted.revision
  if (revision !== persisted.revision) {
    throw new Error('Der Entwurf wurde inzwischen geändert. Bitte den aktuellen Entwurf neu laden.')
  }
  const endpoint = r(endpoints.examination.patientExaminationDetail(patientExaminationId))
  const latest = readRecord((await axiosInstance.get(endpoint)).data)
  assertBootstrapContextCurrent(origin)
  if (
    extractPatientId(latest) !== flow.selectedPatientId ||
    extractExaminationName(latest) !== selected.examination
  ) {
    throw new Error('Die Vorlage gehört nicht zur aktuellen Untersuchung.')
  }
  return persisted
}

function readOverwriteClinicalDraft(persisted: ReportDraftResponse) {
  const existing = flow.currentRuntimeDraft
  if (existing) return { payload: existing.payload, indications: flow.indications }
  const payload = parsePersistedRuntimePayload(persisted.draft.payload)
  if (persisted.draft.payload && !payload) {
    throw new Error('Der gespeicherte Befundentwurf ist ungültig und kann nicht übernommen werden.')
  }
  return {
    payload: payload || undefined,
    indications: persisted.draft.indications || flow.indications
  }
}

function applyOverwriteBinding(
  data: unknown,
  choice: TerminologyReportTemplateChoice,
  patientExaminationId: number
): ReportingKnowledgeBaseIdentity {
  const detail = readRecord(data)
  const identity = readReportingKnowledgeBaseIdentity(detail)
  if (identity?.moduleName !== choice.moduleName || identity.moduleVersion !== choice.version) {
    throw new Error('Die gespeicherte Terminologiebindung konnte nicht bestätigt werden.')
  }
  patientExaminationDetail.value = detail
  patientExaminationIdentityLoadedId.value = patientExaminationId
  terminology.selectReportingBundle({ moduleName: choice.moduleName, version: choice.version })
  return identity
}

function preserveClinicalDraft(
  payload: ReportTemplateRuntimePayload | undefined,
  indications: typeof flow.indications,
  revision = flow.currentRuntimeDraft?.revision
): void {
  const draft = flow.currentRuntimeDraft
  if (!draft) return
  flow.setRuntimeDraft({
    ...draft,
    revision,
    payload: {
      ...(payload || draft.payload),
      knowledgeBaseModule: draft.moduleName,
      knowledgeBaseVersion: draft.templateIdentity?.knowledgeBaseVersion
    }
  })
  if (payload) flow.setIndications(indications)
}

function reportTemplateOverwriteError(
  error: unknown,
  patientExaminationId: number,
  bindingUpdated: boolean
): void {
  if (patientExaminationId === activePatientExaminationId.value) {
    templateSelectionError.value =
      (bindingUpdated
        ? 'Die Terminologiebindung wurde geändert. Die Berichtsvorbereitung muss erneut abgeschlossen werden. '
        : '') +
      reportingApiErrorMessage(error, 'Die Berichtsvorlage konnte nicht überschrieben werden.')
    if (bindingUpdated) markCurrentDraftUnverified()
  }
}

async function overwriteReportTemplate(): Promise<void> {
  const choice = overwriteTemplate.value
  const patientExaminationId = activePatientExaminationId.value
  if (!choice || !patientExaminationId || templateOverwriteSaving.value) return
  if (
    !window.confirm(
      'Vorlage und Terminologiebindung wirklich überschreiben? Befunde, Medikation und Indikationen bleiben erhalten. Abschnittsnotizen und Berichtstext werden ersetzt.'
    )
  )
    return
  templateOverwriteSaving.value = true
  templateSelectionError.value = null
  let bindingUpdated = false
  const origin = createDraftBootstrapContext(patientExaminationId)
  try {
    await draftBootstrapInFlight.value?.promise
    assertBootstrapContextCurrent(origin)
    await flow.flushDraftAutosave()
    assertBootstrapContextCurrent(origin)
    const selected = await resolveOverwriteTemplate(choice, origin)
    const persisted = await resolveOverwriteRevisionAndContext(origin, selected)
    const { payload: previousPayload, indications: previousIndications } =
      readOverwriteClinicalDraft(persisted)
    const endpoint = r(endpoints.examination.patientExaminationDetail(patientExaminationId))
    const response = await axiosInstance.patch(endpoint, {
      knowledge_base_module: choice.moduleName,
      knowledge_base_version: choice.version
    })
    bindingUpdated = true
    assertBootstrapContextCurrent(origin)
    const identity = applyOverwriteBinding(response.data, choice, patientExaminationId)
    const context = Object.freeze({
      ...createDraftBootstrapContext(patientExaminationId),
      generation: ++draftBootstrapGeneration,
      pinnedIdentity: identity
    })
    flow.setTemplateSelection({
      moduleName: choice.moduleName,
      templateName: selected.name,
      templateIdentity: selected.identity
    })
    await bootstrapRuntimeDraft(
      patientExaminationId,
      findPatientExaminationOption(patientExaminationId),
      context,
      false
    )
    assertBootstrapContextCurrent(context)
    preserveClinicalDraft(previousPayload, previousIndications, persisted.revision)
    resetTemplateDraftPresentation()
    draftBootstrapError.value = null
    lastReconciledBundleIdentity = activeBundleIdentityKey.value
    await flow.flushDraftAutosave()
    templateOverwriteOpen.value = false
  } catch (error: unknown) {
    reportTemplateOverwriteError(error, patientExaminationId, bindingUpdated)
  } finally {
    templateOverwriteSaving.value = false
  }
}

async function applyTemplateSelectionChange(
  selected: ReportTemplatePayload,
  originContext: DraftBootstrapContext
): Promise<void> {
  if (draftHasRuntimeContent()) {
    await flow.flushDraftAutosave()
  }
  assertBootstrapContextCurrent(originContext)
  const previousPayload = flow.currentRuntimeDraft?.payload
  const previousIndications = flow.indications
  const option =
    patientExaminationOptions.value.find(
      (entry) => entry.id === originContext.patientExaminationId
    ) || null
  const attemptedContext = Object.freeze({
    ...originContext,
    generation: ++draftBootstrapGeneration
  })
  flow.setTemplateSelection({
    moduleName: selected.identity.moduleName || originContext.moduleName,
    templateName: selected.name,
    templateIdentity: selected.identity
  })
  try {
    await bootstrapRuntimeDraft(originContext.patientExaminationId, option, attemptedContext, false)
  } catch (error: unknown) {
    if (!isBootstrapContextCurrent(attemptedContext)) {
      throw new SupersededReportingContextError()
    }
    throw error
  }
  preserveClinicalDraft(previousPayload, previousIndications)
  resetTemplateDraftPresentation()
}

function resetTemplateDraftPresentation(): void {
  flow.clearTemplateSectionDrafts()
  flow.setRenderedReportText('', 'generated')
  flow.setActiveReportId(null)
  flow.setLastTemplateValidation(null)
}

async function fetchReportingDetail(patientExaminationId: number): Promise<Record<string, unknown>> {
  const response = await axiosInstance.get(
    r(endpoints.examination.patientExaminationDetail(patientExaminationId))
  )
  const detail = readRecord(response.data)
  const examinationName = extractExaminationName(detail)
  const rawId = detail.examinationId ?? detail.examination_id
  // An unassigned record stays editable through the examination recovery form.
  if (!examinationName && rawId == null) return detail
  const id = extractExaminationId(detail)
  if (rawId != null && !id) throw new Error('Die gespeicherte Untersuchungs-ID ist ungültig.')
  await initialExaminations
  if (examinationStore.error) throw new Error(examinationStore.error)
  const examination = requireResolvedReportingExamination({
    catalog: examinations.value,
    selectedExaminationId: examinationName ? id : null,
    examinationName
  })
  return { ...detail, examination: examination.name, examinationId: examination.id }
}

async function readBootstrapDetail(
  evaluation: DraftBootstrapContext
): Promise<Record<string, unknown>> {
  const detail = evaluation.detail ?? (await fetchReportingDetail(evaluation.patientExaminationId))
  assertBootstrapContextCurrent(evaluation)
  assertPatientExaminationKnowledgeBaseCompatibility(detail, evaluation)
  return detail
}

async function resolveBootstrapTemplates(
  context: BootstrapDagContext,
  inputs: ReportingDagInputs
): Promise<BootstrapTemplateResult> {
  const detail = inputs.get('detail') as Record<string, unknown>
  return loadExaminationTemplates(detail, context.evaluation)
}

async function loadExaminationTemplates(
  detail: Record<string, unknown>,
  { moduleName, moduleVersion }: DraftBootstrapContext
): Promise<BootstrapTemplateResult> {
  const examinationName = extractExaminationName(detail)
  const projection = examinationName
    ? await fetchExaminationReportingContext(moduleName, moduleVersion, examinationName)
    : null
  const templates = projection?.reportTemplates ?? []
  const concepts = projection?.concepts ?? null
  if (!examinationName || templates.length) {
    return Object.freeze({
      templates: Object.freeze([...templates]),
      availability: Object.freeze([]),
      availabilityError: null,
      concepts
    })
  }

  try {
    const snapshot = await fetchKnowledgeBaseGraphSnapshot(moduleName, moduleVersion)
    const examinationByName = new Map(
      snapshot.concepts.examination.map((examination) => [examination.name, examination])
    )
    const availability = snapshot.reportTemplates.map((template) => {
      const examination = examinationByName.get(template.examination)
      return Object.freeze({
        template,
        examinationName: template.examination,
        examinationNameDe: examination?.nameDe,
        examinationNameEn: examination?.nameEn
      })
    })
    return Object.freeze({
      templates: Object.freeze([]),
      availability: Object.freeze(availability),
      availabilityError: null,
      concepts
    })
  } catch (error: unknown) {
    return Object.freeze({
      templates: Object.freeze([]),
      availability: Object.freeze([]),
      concepts,
      availabilityError: reportingApiErrorMessage(
        error,
        'Die Untersuchungszuordnung der verfügbaren Vorlagen konnte nicht geladen werden.'
      )
    })
  }
}

async function resolveBootstrapFindings(
  context: BootstrapDagContext,
  inputs: ReportingDagInputs
): Promise<BootstrapFindingResult> {
  const detail = inputs.get('detail') as Record<string, unknown>
  const rows = await loadScopedFindings(detail, context.evaluation)
  const normalizedRows = Object.freeze(Array.isArray(rows) ? [...rows] : [])
  return Object.freeze({
    rows: normalizedRows,
    byId: new Map(normalizedRows.map((finding) => [finding.id, finding]))
  })
}

async function resolveBootstrapDraft(
  context: BootstrapDagContext,
  inputs: ReportingDagInputs
): Promise<BootstrapDraftResult> {
  const detail = inputs.get('detail') as Record<string, unknown>
  const templates = inputs.get('templates') as BootstrapTemplateResult
  const findings = inputs.get('findings') as BootstrapFindingResult
  const selectedTemplate =
    (context.selectedTemplateName &&
      templates.templates.find((template) => template.name === context.selectedTemplateName)) ||
    (!context.selectedTemplateName ? templates.templates[0] : null) ||
    null
  if (!selectedTemplate) {
    if (!context.allowMissingTemplate) {
      throw new Error('Bitte wählen Sie eine veröffentlichte Berichtsvorlage aus.')
    }
    return Object.freeze({ detail, templates, findings, selectedTemplate: null, payload: null })
  }

  const payload = await buildReportTemplateRuntimePayload({
    moduleName: context.evaluation.moduleName,
    patientExaminationId: context.evaluation.patientExaminationId,
    patient: resolvePatientKey(detail),
    examiners: extractExaminers(detail),
    examination: selectedTemplate.examination || extractExaminationName(detail),
    knowledgeBaseVersion: context.evaluation.moduleVersion,
    getFindingById: (findingId) => findings.byId.get(findingId)
  })
  return Object.freeze({ detail, templates, findings, selectedTemplate, payload })
}

const bootstrapResolutionGraph = createImmutableReportingDag<BootstrapDagContext>([
  { id: 'detail', dependencies: [], run: ({ evaluation }) => readBootstrapDetail(evaluation) },
  { id: 'templates', dependencies: ['detail'], run: resolveBootstrapTemplates },
  { id: 'findings', dependencies: ['detail'], run: resolveBootstrapFindings },
  {
    id: 'draft',
    dependencies: ['detail', 'templates', 'findings'],
    run: resolveBootstrapDraft
  }
])

async function refreshPublishedTemplatesAfterLifecycleChange(
  change: ReportTemplateLifecycleChange
): Promise<void> {
  if (!lifecycleChangeMatchesActiveBundle(change)) {
    return
  }

  const examinationName = extractExaminationName(patientExaminationDetail.value || {})
  if (!examinationName || change.examination !== examinationName) {
    return
  }

  const expectedBundleKey = activeBundleIdentityKey.value
  templateLoading.value = true
  try {
    const projection = await fetchExaminationReportingContext(
      change.moduleName,
      change.moduleVersion,
      examinationName
    )
    const templates = projection.reportTemplates
    if (!lifecycleRefreshIsCurrent(change, examinationName, expectedBundleKey)) {
      return
    }
    reportingConcepts.value = projection.concepts
    availableTemplates.value = templates
    applyLifecycleTemplateStatus(change)
  } catch (error: unknown) {
    templateSelectionError.value = reportingApiErrorMessage(
      error,
      'Die veröffentlichten Berichtsvorlagen konnten nach der Statusänderung nicht aktualisiert werden.'
    )
  } finally {
    if (expectedBundleKey === activeBundleIdentityKey.value) {
      templateLoading.value = false
    }
  }
}

function lifecycleChangeMatchesActiveBundle(change: ReportTemplateLifecycleChange): boolean {
  return (
    change.moduleName === activeKbModule.value && change.moduleVersion === activeKbVersion.value
  )
}

function lifecycleRefreshIsCurrent(
  change: ReportTemplateLifecycleChange,
  examinationName: string,
  expectedBundleKey: string
): boolean {
  const matchesBundle =
    lifecycleChangeMatchesActiveBundle(change) &&
    expectedBundleKey === activeBundleIdentityKey.value
  const currentExamination = extractExaminationName(patientExaminationDetail.value || {})
  return matchesBundle && examinationName === currentExamination
}

function applyLifecycleTemplateStatus(change: ReportTemplateLifecycleChange): void {
  if (change.lifecycleStatus === 'published') {
    templateSelectionError.value = null
    return
  }
  if (flow.selectedTemplateName === change.templateName) {
    templateSelectionError.value =
      'Die aktuell verwendete Berichtsvorlage wurde entveröffentlicht. Der bestehende Entwurf bleibt erhalten, kann aber erst nach Auswahl einer veröffentlichten Vorlage weitergeführt werden.'
  }
}

async function bootstrapRuntimeDraft(
  patientExaminationId: number,
  option: PatientExaminationOption | null,
  context: DraftBootstrapContext,
  allowMissingTemplate = true
) {
  if (!context.moduleName || !context.moduleVersion) {
    logger.warn(
      'evaluation-registry-unavailable',
      evaluationLogContext(context, null, { reasonCode: 'missing-active-registry' })
    )
    throw new Error(
      'Keine verifizierte aktive Knowledge Base ist im Terminologieregister ausgewählt.'
    )
  }
  templateLoading.value = true
  const graphContext: BootstrapDagContext = Object.freeze({
    evaluation: context,
    selectedTemplateName: flow.selectedTemplateName,
    allowMissingTemplate
  })
  try {
    const outputs = await executeReportingDag({
      graph: bootstrapResolutionGraph,
      context: graphContext,
      isCurrent: () => isBootstrapContextCurrent(context)
    })
    const result = outputs.get('draft') as BootstrapDraftResult
    commitReportingDagAtomically({
      isCurrent: () => isBootstrapContextCurrent(context),
      result,
      commit: (resolved) => {
        const detailPatientId = extractPatientId(resolved.detail)
        const detailExaminationId = extractExaminationId(resolved.detail)
        patientExaminationDetail.value = resolved.detail
        patientExaminationIdentityLoadedId.value = patientExaminationId
        reportingConcepts.value = resolved.templates.concepts
        availableTemplates.value = [...resolved.templates.templates]
        templateAvailability.value = [...resolved.templates.availability]
        templateAvailabilityError.value = resolved.templates.availabilityError
        findingCatalog.value = [...resolved.findings.rows]
        flow.setCaseSelection({
          selectedPatientId: detailPatientId ?? option?.patientId ?? flow.selectedPatientId,
          selectedExaminationId: detailExaminationId
        })
        flow.setIndications(normalizeReportingIndicationSelections(resolved.detail))
        if (!resolved.selectedTemplate || !resolved.payload) {
          logger.info(
            'evaluation-annotation-only',
            evaluationLogContext(context, readReportingKnowledgeBaseIdentity(resolved.detail), {
              reasonCode: 'no-published-template'
            })
          )
          setAnnotationOnlyRuntimeDraft(patientExaminationId, resolved.detail, context)
          return
        }
        const selectedTemplateIdentity = resolved.selectedTemplate.identity
        flow.setTemplateSelection({
          moduleName: context.moduleName,
          templateName: resolved.selectedTemplate.name,
          templateIdentity: selectedTemplateIdentity
        })
        flow.setRuntimeDraft({
          draftId: `draft_${String(patientExaminationId)}`,
          patientExaminationId,
          moduleName: context.moduleName,
          templateName: resolved.selectedTemplate.name,
          templateIdentity: selectedTemplateIdentity,
          payload: {
            ...resolved.payload,
            ...examinationInterventions(resolved.detail),
            ...(extractDraftDate(resolved.detail)
              ? { date: extractDraftDate(resolved.detail) }
              : {})
          },
          hydratedFrom: 'backend_context',
          verificationStatus: 'verified',
          persistencePolicy: 'persistable',
          updatedAt: new Date().toISOString()
        })
        logger.info(
          'evaluation-committed',
          evaluationLogContext(context, readReportingKnowledgeBaseIdentity(resolved.detail), {
            reasonCode: 'committed'
          })
        )
      }
    })
  } finally {
    if (isBootstrapContextCurrent(context)) {
      templateLoading.value = false
    }
  }
}

function draftResponseTimestamp(response: ReportDraftResponse): string | null {
  return response.updatedAt ?? response.updated_at ?? null
}

function readServerRuntimeDraft(
  patientExaminationId: number,
  context: DraftBootstrapContext,
  response: ReportDraftResponse
): ReportingRuntimeDraft | null {
  assertBootstrapContextCurrent(context)
  const draft = response.draft
  const payload = parsePersistedRuntimePayload(draft.payload)
  if (!payload) {
    if (response.revision > 0)
      throw new Error('Der gespeicherte Entwurf enthält keine gültigen Befunddaten.')
    return null
  }
  const draftModuleName =
    [
      stringField(draft, 'moduleName', 'module_name'),
      draft.templateIdentity?.moduleName,
      payload.knowledgeBaseModule
    ].find(Boolean) ?? ''
  flow.setTemplateSelection({
    moduleName: context.moduleName,
    templateName: null,
    templateIdentity: null
  })
  return {
    draftId: `draft_${String(patientExaminationId)}`,
    patientExaminationId,
    moduleName: draftModuleName,
    templateName: stringField(draft, 'templateName', 'template_name'),
    templateIdentity: draft.templateIdentity ?? null,
    payload,
    revision: response.revision,
    hydratedFrom: 'draft_api',
    verificationStatus: 'unverified',
    persistencePolicy: 'blocked_until_verified',
    updatedAt: draftResponseTimestamp(response) ?? new Date().toISOString()
  }
}

function restoredDraftMatchesContext(
  detail: Record<string, unknown>,
  draft: ReportingRuntimeDraft,
  context: DraftBootstrapContext
): boolean {
  if (draft.patientExaminationId !== context.patientExaminationId) {
    return false
  }
  if (draft.payload.patient !== resolvePatientKey(detail)) {
    return false
  }

  const examinationName = extractExaminationName(detail)
  const draftExamination = draft.payload.examination.trim().toLowerCase()
  if (
    draftExamination &&
    examinationName &&
    draftExamination !== examinationName.trim().toLowerCase()
  ) {
    return false
  }
  return true
}

function optionalValueMatches(value: string | null | undefined, expected: string | null): boolean {
  return !value || value === expected
}

function restoredDraftMatchesTemplateRevision(
  identity: ReportTemplateIdentity | null | undefined,
  selectedIdentity: ReportTemplateIdentity,
  context: DraftBootstrapContext
): boolean {
  return Boolean(
    identity &&
    selectedIdentity.moduleName === context.moduleName &&
    identity.moduleName === selectedIdentity.moduleName &&
    selectedIdentity.knowledgeBaseVersion === context.moduleVersion &&
    identity.knowledgeBaseVersion === selectedIdentity.knowledgeBaseVersion &&
    selectedIdentity.templateVersion &&
    identity.templateVersion === selectedIdentity.templateVersion &&
    identity.templateHash === selectedIdentity.templateHash
  )
}

async function validateRestoredDraftTemplate(
  detail: Record<string, unknown>,
  draft: ReportingRuntimeDraft,
  context: DraftBootstrapContext
) {
  if (!context.moduleName || !context.moduleVersion) {
    throw new Error('Der Entwurf kann ohne sein Terminologiepaket nicht geprüft werden.')
  }
  const result = await loadExaminationTemplates(detail, context)
  assertBootstrapContextCurrent(context)
  const templates = [...result.templates]
  reportingConcepts.value = result.concepts
  templateAvailability.value = [...result.availability]
  templateAvailabilityError.value = result.availabilityError
  availableTemplates.value = templates
  if (!draft.templateName && draftMatchesBinding(draft, context)) {
    flow.setTemplateSelection({
      moduleName: context.moduleName,
      templateName: null,
      templateIdentity: null
    })
    flow.setRuntimeDraft({
      ...draft,
      verificationStatus: 'unverified',
      persistencePolicy: 'persistable'
    })
    return true
  }
  const matchingTemplate = templates.find((template) => template.name === draft.templateName)
  if (
    !matchingTemplate ||
    !draftMatchesBinding(draft, context) ||
    !restoredDraftMatchesTemplateRevision(
      draft.templateIdentity,
      matchingTemplate.identity,
      context
    )
  ) {
    flow.setTemplateSelection({ templateName: null, templateIdentity: null })
    flow.setRuntimeDraft({
      ...draft,
      verificationStatus: 'unverified',
      persistencePolicy: 'blocked_until_verified'
    })
    return false
  }
  flow.setRuntimeDraft({
    ...draft,
    moduleName: context.moduleName,
    templateName: matchingTemplate.name,
    templateIdentity: matchingTemplate.identity,
    verificationStatus: 'verified',
    persistencePolicy: 'persistable'
  })
  flow.setTemplateSelection({
    moduleName: matchingTemplate.identity.moduleName || context.moduleName,
    templateName: matchingTemplate.name,
    templateIdentity: matchingTemplate.identity
  })
  return true
}

async function loadPatientExaminationDraftContext(
  context: DraftBootstrapContext
): Promise<Record<string, unknown>> {
  const detail = await readBootstrapDetail(context)
  const rows = await loadScopedFindings(detail, context)
  assertBootstrapContextCurrent(context)
  flow.setCaseSelection({
    selectedPatientId: extractPatientId(detail) ?? flow.selectedPatientId,
    selectedExaminationId: extractExaminationId(detail)
  })
  findingCatalog.value = rows
  return detail
}

async function loadScopedFindings(detail: Record<string, unknown>, context: DraftBootstrapContext) {
  assertBootstrapContextCurrent(context)
  const examinationId = extractExaminationId(detail)
  return examinationId && context.moduleName && context.moduleVersion
    ? findingsApi.getExaminationFindings(examinationId, {
        moduleName: context.moduleName,
        moduleVersion: context.moduleVersion,
        patientExaminationId: context.patientExaminationId
      })
    : []
}

function setAnnotationOnlyRuntimeDraft(
  patientExaminationId: number,
  detail: Record<string, unknown>,
  context: DraftBootstrapContext
) {
  flow.setTemplateSelection({
    moduleName: context.moduleName,
    templateName: null,
    templateIdentity: null
  })
  flow.setRuntimeDraft({
    draftId: `draft_${String(patientExaminationId)}`,
    patientExaminationId,
    moduleName: context.moduleName,
    templateName: null,
    templateIdentity: null,
    payload: {
      patient: resolvePatientKey(detail),
      examiners: extractExaminers(detail),
      examination: extractExaminationName(detail),
      knowledgeBaseModule: context.moduleName || null,
      knowledgeBaseVersion: context.moduleVersion || null,
      patientFindings: [],
      ...examinationInterventions(detail),
      ...(extractDraftDate(detail) ? { date: extractDraftDate(detail) } : {})
    },
    hydratedFrom: 'backend_context',
    verificationStatus: 'unverified',
    persistencePolicy: 'persistable',
    updatedAt: new Date().toISOString()
  })
  flow.markDraftPersistenceHydrated(null)
}

async function ensureRuntimeDraft(patientExaminationId: number, context: DraftBootstrapContext) {
  const existingDraft = flow.runtimeDraftsByPatientExaminationId[String(patientExaminationId)]
  const dirty =
    flow.recoveryExaminationId === patientExaminationId || flow.hasUnpersistedDraftChanges
  if (existingDraft) {
    if (dirty) flow.recoveryExaminationId = patientExaminationId
    flow.setRuntimeDraft({
      ...existingDraft,
      verificationStatus: 'unverified',
      persistencePolicy: 'blocked_until_verified'
    })
  }
  const response = await fetchPatientExaminationDraft(patientExaminationId)
  assertBootstrapContextCurrent(context)
  if (existingDraft && shouldRestoreLocalDraft(existingDraft, dirty, response, context)) {
    await activateRestoredDraft(existingDraft, context)
    if (!dirty) flow.markDraftPersistenceHydrated(null, response.revision)
    return
  }
  if (existingDraft) {
    flow.setTemplateSelection({ templateName: null, templateIdentity: null })
    resetTemplateDraftPresentation()
    flow.clearRuntimeDraft(patientExaminationId)
  }
  const savedDraft = readServerRuntimeDraft(patientExaminationId, context, response)
  if (savedDraft) {
    await activateRestoredDraft(savedDraft, context, response)
    return
  }
  await createInitialRuntimeDraft(patientExaminationId, context)
}

function draftMatchesBinding(
  draft: ReportingRuntimeDraft,
  binding: ReportingKnowledgeBaseIdentity
): boolean {
  return (
    draft.moduleName === binding.moduleName &&
    draftKnowledgeBaseVersion(draft) === binding.moduleVersion &&
    optionalValueMatches(draft.payload.knowledgeBaseVersion, binding.moduleVersion) &&
    optionalValueMatches(draft.payload.knowledgeBaseModule, binding.moduleName) &&
    optionalValueMatches(draft.templateIdentity?.moduleName, binding.moduleName)
  )
}

function shouldRestoreLocalDraft(
  draft: ReportingRuntimeDraft,
  dirty: boolean,
  server: ReportDraftResponse,
  context: DraftBootstrapContext
): boolean {
  const revision = draft.revision ?? 0
  const binding = readReportingKnowledgeBaseIdentity(context.detail)
  const bindingMatches = !binding || draftMatchesBinding(draft, binding)
  if (dirty && (revision !== server.revision || !bindingMatches)) {
    throw flow.markDraftRevisionConflict({
      patientExaminationId: context.patientExaminationId,
      expectedRevision: revision,
      currentRevision: server.revision,
      updatedAt: draftResponseTimestamp(server)
    })
  }
  if (dirty) return true
  if (server.draft.payload != null || server.revision !== 0 || revision !== 0) return false
  return bindingMatches
}

async function createInitialRuntimeDraft(
  patientExaminationId: number,
  context: DraftBootstrapContext
) {
  const option =
    patientExaminationOptions.value.find((entry) => entry.id === patientExaminationId) || null
  const boundTemplateName = creationTemplateNameFor(patientExaminationId)
  if (!context.moduleName) {
    if (boundTemplateName) {
      throw new Error(
        'Die beim Anlegen gewählte Berichtsvorlage kann ohne aktives Terminologiepaket nicht geladen werden.'
      )
    }
    const detail = await loadPatientExaminationDraftContext(context)
    flow.setIndications(normalizeReportingIndicationSelections(detail))
    setAnnotationOnlyRuntimeDraft(patientExaminationId, detail, context)
    return
  }
  if (boundTemplateName) {
    await bootstrapCreatedExaminationDraft(patientExaminationId, option, context, boundTemplateName)
  } else {
    await bootstrapRuntimeDraft(patientExaminationId, option, context)
    flow.markDraftPersistenceHydrated(null)
  }
}

function creationTemplateNameFor(patientExaminationId: number): string | null {
  return creationTemplateBinding?.patientExaminationId === patientExaminationId
    ? creationTemplateBinding.templateName
    : null
}

async function bootstrapCreatedExaminationDraft(
  patientExaminationId: number,
  option: PatientExaminationOption | null,
  context: DraftBootstrapContext,
  templateName: string
): Promise<void> {
  if (flow.selectedTemplateName !== templateName) {
    flow.setTemplateSelection({ templateName, templateIdentity: null })
  }
  await bootstrapRuntimeDraft(patientExaminationId, option, context, false)
  assertBootstrapContextCurrent(context)
  creationTemplateBinding = null
  // The case endpoint stores the package, but only the draft records the chosen template.
  await flow.flushDraftAutosave()
}

async function activateRestoredDraft(
  draft: ReportingRuntimeDraft,
  context: DraftBootstrapContext,
  server?: ReportDraftResponse
): Promise<void> {
  const detail = await loadPatientExaminationDraftContext(context)
  // Older clients used this examination-scoped key when patient_data was overlooked.
  if (
    draft.patientExaminationId === context.patientExaminationId &&
    draft.payload.patient === `patient_examination_${String(context.patientExaminationId)}`
  ) {
    draft = {
      ...draft,
      payload: {
        ...draft.payload,
        patient: resolvePatientKey(detail)
      }
    }
  }
  if (!restoredDraftMatchesContext(detail, draft, context)) {
    throw new Error('Der gespeicherte Entwurf gehört nicht zur aktuellen Patientenuntersuchung.')
  }
  let compatible = true
  if (!context.moduleName && !draft.moduleName && !draft.templateName) {
    flow.setRuntimeDraft({
      ...draft,
      verificationStatus: 'unverified',
      persistencePolicy: 'persistable'
    })
  } else {
    compatible = await validateRestoredDraftTemplate(detail, draft, context)
  }
  assertBootstrapContextCurrent(context)
  if (server) {
    if (!server.draft.indications)
      flow.setIndications(normalizeReportingIndicationSelections(detail))
    flow.applyBackendDraftDocument(server.draft)
    flow.markDraftPersistenceHydrated(draftResponseTimestamp(server), server.revision)
  }
  readOnlyRestoredDraftId.value = compatible ? null : context.patientExaminationId
}

async function hydrateDraftForRoutePatientExamination(patientExaminationId: number) {
  if (patientExaminationId !== activePatientExaminationId.value) {
    return
  }
  if (draftBootstrapInFlight.value?.patientExaminationId === patientExaminationId) {
    return draftBootstrapInFlight.value.promise
  }

  reconcilePatientExaminationContext(
    patientExaminationId,
    findPatientExaminationOption(patientExaminationId)
  )
  const generation = ++draftBootstrapGeneration
  const task = runDraftHydration(patientExaminationId, generation)

  draftBootstrapInFlight.value = { patientExaminationId, promise: task }
  await task
}

function findPatientExaminationOption(
  patientExaminationId: number
): PatientExaminationOption | null {
  return patientExaminationOptions.value.find((entry) => entry.id === patientExaminationId) || null
}

function reconcilePatientExaminationContext(
  patientExaminationId: number,
  option: PatientExaminationOption | null
): void {
  const selectedPatientId = option?.patientId ?? flow.selectedPatientId
  const selectedExaminationId = option?.examinationId ?? flow.selectedExaminationId
  const contextChanged =
    flow.patientExaminationId !== patientExaminationId ||
    selectedPatientId !== flow.selectedPatientId ||
    selectedExaminationId !== flow.selectedExaminationId
  if (!contextChanged) {
    return
  }
  flow.setPatientExaminationContext({
    patientExaminationId,
    selectedPatientId,
    selectedExaminationId
  })
}

async function reloadConflictedDraft() {
  const id = activePatientExaminationId.value
  if (
    id &&
    window.confirm('Lokale Änderungen verwerfen und den Serverstand laden?') &&
    flow.discardConflictedLocalDraft()
  ) {
    await hydrateDraftForRoutePatientExamination(id)
  }
}

function reportDraftHydrationError(
  error: unknown,
  context: DraftBootstrapContext | null,
  generation: number
): void {
  if (
    error instanceof SupersededReportingContextError ||
    error instanceof SupersededReportingDagError
  ) {
    if (context) {
      const reason =
        error instanceof SupersededReportingDagError
          ? 'dag-context-changed'
          : 'reporting-context-changed'
      reportSupersededEvaluation(context, reason)
    }
    return
  }
  if (generation !== draftBootstrapGeneration) {
    if (context) {
      reportSupersededEvaluation(context, 'failure-after-context-change')
    }
    return
  }
  if (context) {
    logger.error(
      'evaluation-failed',
      error,
      evaluationLogContext(context, null, { reasonCode: 'bootstrap-failed' })
    )
  }
  draftBootstrapError.value = reportingApiErrorMessage(
    error,
    'Der lokale Reporting-Entwurf konnte nicht initialisiert werden.'
  )
}

async function runDraftHydration(patientExaminationId: number, generation: number): Promise<void> {
  draftBootstrapError.value = null
  supersededEvaluationNotice.value = null
  let context: DraftBootstrapContext | null = null
  try {
    await ensureTerminologyBundlesLoaded()
    if (generation !== draftBootstrapGeneration) return
    context = { ...createDraftBootstrapContext(patientExaminationId), generation }
    const detail = await selectPersistedExaminationBundle(patientExaminationId, generation)
    context = { ...createDraftBootstrapContext(patientExaminationId), detail, generation }
    if (generation !== draftBootstrapGeneration) {
      reportSupersededEvaluation(context, 'terminology-load-completed-after-context-change')
      return
    }
    assertBootstrapContextCurrent(context)
    await ensureRuntimeDraft(patientExaminationId, context)
  } catch (error: unknown) {
    reportDraftHydrationError(error, context, generation)
  } finally {
    if (generation === draftBootstrapGeneration) {
      draftBootstrapInFlight.value = null
    }
  }
}

async function selectPersistedExaminationBundle(
  patientExaminationId: number,
  generation: number
): Promise<Record<string, unknown>> {
  const detail = await fetchReportingDetail(patientExaminationId)
  if (
    generation !== draftBootstrapGeneration ||
    patientExaminationId !== activePatientExaminationId.value
  )
    throw new SupersededReportingContextError()
  const option = normalizePatientExaminationOption(detail)
  if (option && option.patientId === flow.selectedPatientId) upsertPatientExaminationOption(option)
  patientExaminationDetail.value = detail
  patientExaminationIdentityLoadedId.value = patientExaminationId
  const identity = readReportingKnowledgeBaseIdentity(detail)
  if (
    identity &&
    `${identity.moduleName}@@${identity.moduleVersion}` !== activeBundleIdentityKey.value
  ) {
    terminology.selectReportingBundle({
      moduleName: identity.moduleName,
      version: identity.moduleVersion
    })
    // This hydration already owns the newly selected examination binding.
    lastReconciledBundleIdentity = terminology.bundleKey({
      moduleName: identity.moduleName,
      version: identity.moduleVersion
    })
  }
  return detail
}

function isCurrentMediaPreloadRequest(
  requestGeneration: number,
  patientId: number,
  patientExaminationId: number | null,
  caseId: string | null
): boolean {
  const current = mediaPreloadContext.value
  return (
    requestGeneration === mediaPreloadRequestGeneration &&
    current !== null &&
    caseId === current.caseId &&
    patientId === current.patientId &&
    patientExaminationId === current.patientExaminationId
  )
}

function applyMediaPreload(payload: Awaited<ReturnType<typeof fetchPatientTimelineLatest>>): void {
  flow.setMediaPreload(payload)
}

function mediaPreloadErrorMessage(error: unknown): string {
  const status = reportingApiError(error).response?.status as number | undefined
  const statusMessages: Partial<Record<number, string>> = {
    400: 'Ungültige patient_examination_id (400). Bitte Routing-Kontext prüfen.',
    403: 'Zugriff auf Timeline verweigert (403). Berechtigungen prüfen.',
    404: 'Patient wurde nicht gefunden (404). Bitte Fall-Setup prüfen.'
  }
  return (
    (status ? statusMessages[status] : undefined) ||
    `Fehler beim Laden der Medien: ${reportingApiErrorMessage(error, 'unbekannt') || 'unbekannt'}`
  )
}

function hasVerifiedExaminationWithoutCase(
  patientId: number,
  patientExaminationId: number | null
): boolean {
  return Boolean(
    patientExaminationId &&
    examinationWithoutCaseId.value === patientExaminationId &&
    patientExaminationIdentityLoadedId.value === patientExaminationId &&
    readRecord(route.query).case_id === undefined &&
    patientExaminationDetail.value &&
    extractPatientId(patientExaminationDetail.value) === patientId
  )
}

const mediaPreloadContext = computed(() => {
  const patientCase = selectedPatientCase.value
  const patientExaminationId = activePatientExaminationId.value
  const patientId = flow.selectedPatientId
  if (!patientId) return null
  if (patientCase) {
    if (
      patientCase.patient !== patientId ||
      (patientExaminationId &&
        !patientCase.patientExaminations.some(
          (examination) => examination.id === patientExaminationId
        ))
    )
      return null
    return { patientId, patientExaminationId, caseId: patientCase.caseId }
  }
  // A verified examination owns its report even before a clinical Case is assigned.
  if (!hasVerifiedExaminationWithoutCase(patientId, patientExaminationId)) return null
  return { patientId, patientExaminationId, caseId: null }
})

async function refreshMediaPreload() {
  const context = mediaPreloadContext.value
  if (!context) {
    mediaPreloadRequestGeneration += 1
    flow.clearMediaPreload()
    return
  }
  const { patientId, patientExaminationId, caseId } = context
  const requestGeneration = ++mediaPreloadRequestGeneration
  flow.setMediaPreloadLoading()
  try {
    const [payload, timeline] = await Promise.all([
      fetchPatientTimelineLatest({
        patientId,
        ...(caseId === null ? { patientExaminationId } : {})
      }),
      caseId === null
        ? fetchPatientTimeline(patientId, patientExaminationId)
        : fetchPatientTimeline(patientId)
    ])
    if (!isCurrentMediaPreloadRequest(requestGeneration, patientId, patientExaminationId, caseId)) {
      return
    }
    if (
      caseId === null &&
      [payload.latestReport, payload.latestVideo, ...timeline.results].some(
        (item) => item && item.patientExaminationId !== patientExaminationId
      )
    ) {
      throw new Error('Die Medien gehören nicht zur angeforderten Patientenuntersuchung.')
    }
    applyMediaPreload({ ...payload, availableMedia: timeline.results })
  } catch (error: unknown) {
    if (!isCurrentMediaPreloadRequest(requestGeneration, patientId, patientExaminationId, caseId)) {
      return
    }
    flow.setMediaPreloadError(mediaPreloadErrorMessage(error))
  }
}

function isActive(path: string): boolean {
  return route.path === path
}

function isNavItemActive(item: WorkflowItem): boolean {
  return item.activePrefix ? route.path.startsWith(item.activePrefix) : isActive(item.to)
}

function workflowTarget(path: string) {
  const returnTo = readRecord(route.query).returnTo
  return {
    path,
    query: {
      ...(flow.selectedPatientId ? { patient_id: String(flow.selectedPatientId) } : {}),
      ...(activePatientExaminationId.value
        ? { patient_examination_id: String(activePatientExaminationId.value) }
        : {}),
      ...(flow.caseId ? { case_id: flow.caseId } : {}),
      ...(typeof returnTo === 'string' ? { returnTo } : {})
    }
  }
}

function isStepDisabled(item: WorkflowItem) {
  return Boolean(
    (item.requiresCase && (!flow.caseId || !flow.selectedPatientId)) ||
    (item.requiresPatientExamination && !flow.patientExaminationId) ||
    (item.requiresVerifiedTemplate && !hasVerifiedTemplateContext.value)
  )
}

function stepStatusLabel(item: WorkflowItem) {
  if (isStepDisabled({ ...item, requiresVerifiedTemplate: false })) {
    return 'Fall wählen'
  }
  if (item.requiresVerifiedTemplate && !hasVerifiedTemplateContext.value) {
    if (templateLoading.value || draftBootstrapInFlight.value) return 'Vorlage wird geprüft…'
    return 'Verifizierte Vorlage erforderlich'
  }
  if (isNavItemActive(item)) return 'Aktuell'
  if (item.label === 'Befunde' && !terminology.activeBundle) {
    return 'Ohne Terminologie verfügbar'
  }
  if (item.requiresPatientExamination) {
    return 'Bereit'
  }
  return 'Verfügbar'
}

watch(
  activePatientExaminationId,
  () => {
    readOnlyRestoredDraftId.value = null
    templateOverwriteOpen.value = false
    overwriteTemplate.value = null
    isTechnicalInspectorOpen.value = false
    clearTerminologyDerivedViewState()
    patientExaminationDetail.value = null
    patientExaminationIdentityLoadedId.value = null
  },
  { flush: 'sync' }
)

watch(
  () => flow.selectedPatientId,
  () => {
    patientWideExaminationOptions.value = []
    patientOptionsRequestGeneration += 1
  },
  { flush: 'sync' }
)

watch(
  [() => flow.selectedPatientId, activePatientExaminationId, () => readRecord(route.query).case_id],
  async ([patientId, patientExaminationId]) => {
    const watchGeneration = ++routeContextWatchGeneration
    const isCurrent = () =>
      watchGeneration === routeContextWatchGeneration &&
      patientExaminationId === activePatientExaminationId.value
    if (patientId) {
      await fetchPatientExaminationOptions(patientId)
      if (!isCurrent()) {
        return
      }
      await fetchCaseOptions(patientId)
      if (!isCurrent()) {
        return
      }
    } else {
      patientWideExaminationOptions.value = []
      patientExaminationOptionsError.value = null
      caseOptions.value = []
      caseOptionsError.value = null
      patientExaminationDetail.value = null
      patientExaminationIdentityLoadedId.value = null
      findingCatalog.value = []
    }

    if (patientExaminationId) {
      await ensureCaseForPatientExamination(patientExaminationId)
      if (!isCurrent()) {
        return
      }
      await hydrateDraftForRoutePatientExamination(patientExaminationId)
    }
  },
  { immediate: true }
)

watch(
  activeBundleIdentityKey,
  async (nextKey, previousKey) => {
    if (nextKey === previousKey) {
      return
    }
    if (terminology.importing || templateOverwriteSaving.value) {
      return
    }
    await reconcileActiveTerminology()
  },
  { immediate: true }
)

watch(templateReference, () => {
  selectedReferenceFindingKey.value = null
})

watch(
  [
    () => mediaPreloadContext.value?.patientId,
    () => mediaPreloadContext.value?.patientExaminationId,
    () => mediaPreloadContext.value?.caseId
  ],
  async () => {
    await refreshMediaPreload()
  },
  { immediate: true }
)

onMounted(() => {
  void ensureTerminologyBundlesLoaded()
  void loadReportingLanguages()
  void patientStore.fetchPatients()
})
onBeforeUnmount(() => {
  routeContextWatchGeneration += 1
  patientOptionsRequestGeneration += 1
  caseOptionsRequestGeneration += 1
  draftBootstrapGeneration += 1
  mediaPreloadRequestGeneration += 1
  flow.clearMediaPreload()
})

watch(
  () => flow.hasUnpersistedDraftChanges,
  (dirty, _, onCleanup) => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
    }
    window.addEventListener('beforeunload', warn)
    onCleanup(() => {
      window.removeEventListener('beforeunload', warn)
    })
  },
  { immediate: true, flush: 'sync' }
)

const draftSummaryLabel = computed(() => {
  if (
    !flow.currentRuntimeDraft ||
    flow.currentRuntimeDraft.patientExaminationId !== activePatientExaminationId.value
  )
    return 'Kein Entwurf'
  if (flow.draftPersistenceStatus === 'conflict') return 'Speicherkonflikt'
  if (flow.draftPersistenceStatus === 'error') return 'Speichern fehlgeschlagen'
  if (flow.draftPersistenceStatus === 'saving') return 'Wird gespeichert…'
  if (flow.hasUnpersistedDraftChanges) return 'Ungespeicherte Änderungen'
  return flow.draftPersistenceStatus === 'saved'
    ? 'Gespeichert'
    : 'Entwurf · noch nicht gespeichert'
})
const untranslatedFindings = computed(() =>
  findingStatusRows.value.filter(
    (row) => row.label === row.findingName && catalogFindingsByName.value.has(row.normalizedKey)
  ).length
)

const recoveryDiagnostics = computed(() => {
  const draft = flow.currentRuntimeDraft
  if (!draft || draft.patientExaminationId !== activePatientExaminationId.value) return null
  const conflict = flow.draftConflict?.patientExaminationId === draft.patientExaminationId
    ? flow.draftConflict
    : null
  return {
    status: flow.draftPersistenceStatus,
    localRevision: conflict?.expectedRevision ?? draft.revision ?? 0,
    conflictingRevision: conflict?.currentRevision ?? null,
    activeTerminology: terminology.activeBundleKey,
    readOnly: showReadOnlyRestoredDraft.value,
    superseded: Boolean(supersededEvaluationNotice.value),
    untranslatedFindings: untranslatedFindings.value
  }
})

const contextErrors = computed(() => [
  ...new Set(
    [
      patientExaminationOptionsError.value,
      caseOptionsError.value,
      patientExaminationCreationError.value,
      templateSelectionError.value,
      draftBootstrapError.value,
      reportLanguagesError.value,
      flow.mediaPreloadError,
      flow.draftPersistenceError
    ].filter((message): message is string => !!message)
  )
])
const blockers = computed(() => {
  const result = currentValidation.value
  if (!result || result.ok) return []
  const validators = [
    ...result.examinationValidators,
    ...result.findingsValidators,
    ...result.classificationValidators,
    ...result.interventionValidators,
    ...result.unitValidators
  ]
  const messages = [...result.issues, ...validators.flatMap((v) => v.issues)]
    .filter((i) => i.level === 'error')
    .map((i) => i.message)
  return messages.length ? [...new Set(messages)] : ['Pflichtangaben in der Vorlage prüfen.']
})
const instanceDetails = computed(() =>
  activeFindingInstances.value.map((instance) => ({
    key: instance.localId || instance.finding,
    text: formatRuntimeFindingInstance(instance)
  }))
)
const showInspector = computed(
  () =>
    inBuilder.value &&
    !!activeReferenceFinding.value &&
    (route.path === findingsStepTarget.value || !!selectedEvidence.value)
)
const { candidates, loading, error, busy, reload, accept, reject } = provideFindingRecommendations(
  () =>
    inBuilder.value &&
    hasVerifiedTemplateContext.value &&
    activePatientExaminationId.value === flow.patientExaminationId
)
const suggestions = computed(() =>
  candidates.value.flatMap((candidate) => {
    const row = findingStatusRows.value.find(
      (item) => item.findingName === candidate.finding && item.templateFinding
    )
    return row ? [{ candidate, row }] : []
  })
)
const selectedEvidence = computed(
  () =>
    suggestions.value.find(({ candidate }) => candidate.id === selectedSuggestionId.value)
      ?.candidate ?? null
)
function inspectSuggestion(candidate: FindingRecommendation, row: FindingStatusRow) {
  selectedReferenceFindingKey.value = row.normalizedKey
  selectedSuggestionId.value = candidate.id
}
async function decideSuggestion(candidate: FindingRecommendation, row?: FindingStatusRow) {
  if (busy.value || (row && !canAddFindingFromRail(row))) return
  const selected = selectedSuggestionId.value
  const index = suggestions.value.findIndex((item) => item.candidate.id === candidate.id)
  if (index < 0) return
  // When deciding the last suggestion, move back one or clear the selection.
  const next = suggestions.value.at(index + 1) ?? suggestions.value.at(-2)
  const confirmed = row
    ? await accept(candidate, (localId) => addFindingFromRail(row, localId))
    : await reject(candidate)
  if (!confirmed || selected !== selectedSuggestionId.value) return
  if (next) inspectSuggestion(next.candidate, next.row)
  else selectedSuggestionId.value = null
}
</script>
<style scoped>
.reporting-shell {
  position: relative;
  isolation: isolate;
}

.reporting-saved-text {
  white-space: pre-wrap;
}

.reporting-skip-link {
  position: absolute;
  top: 0.5rem;
  left: 0.5rem;
  z-index: 10;
  padding: 0.75rem 1rem;
  color: #fff;
  background: #172234;
  border-radius: 6px;
  clip-path: inset(50%);
  white-space: nowrap;
}

.reporting-skip-link:focus {
  clip-path: none;
}

.report-model-picker {
  flex-basis: 9rem;
  min-width: 0;
}

.reporting-setting-field {
  width: 100%;
  min-width: 0;
}

.reporting-shell .row > [class*='col-'] {
  min-width: 0;
}

.reporting-workspace-grid {
  display: grid;
  grid-template-columns: minmax(15rem, 18rem) minmax(0, 1fr);
  gap: 1rem;
  align-items: start;
}

.reporting-workspace-grid.has-inspector {
  grid-template-columns: minmax(15rem, 18rem) minmax(0, 1fr) minmax(17rem, 22rem);
}

.reporting-left-rail,
.reporting-right-rail,
.reporting-main-region {
  min-width: 0;
}

.reporting-left-rail {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.reporting-right-rail {
  position: sticky;
  top: 6rem;
}

.reporting-shell .card,
.reporting-command-bar {
  border: 1px solid #d9e0ea;
  border-radius: 8px;
  box-shadow: 0 8px 18px rgba(20, 31, 48, 0.06);
  overflow: hidden;
}

.reporting-command-bar {
  padding: 1rem;
  background: #fff;
}

.reporting-command-main {
  min-width: 0;
}

.context-case-select.has-exam {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.75rem;
}
.reporting-template-control {
  flex: 1 1 18rem;
  min-width: 0;
}
.has-exam details[open] {
  flex-basis: 100%;
}

.reporting-template-control .form-text {
  display: block;
  margin-top: 0.35rem;
}

.reporting-secondary-controls {
  padding-block: 0.25rem;
}

.reporting-secondary-controls .reporting-secondary-toggle {
  width: fit-content;
  color: #526174;
  cursor: pointer;
  font-size: 0.82rem;
  font-weight: 600;
}

.context-case-select {
  width: 100%;
}

.context-case-select .form-select {
  min-width: min(100%, 20rem);
}

.context-case-select .btn {
  flex: 0 0 auto;
  white-space: nowrap;
}

.reporting-shell .card-header {
  background: #fff;
  color: #172234;
  border-bottom: 1px solid #d9e0ea;
}

.reporting-shell .card-body {
  background: #fff;
  color: #1f2a37;
}

.reporting-shell .text-muted {
  color: #4b5565 !important;
}

.reporting-shell .workflow-step-btn {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 0.75rem;
  white-space: normal;
  text-decoration: none;
  font-weight: 600;
  line-height: 1.3;
  border-width: 1px;
  border-style: solid;
}

.workflow-step-copy {
  display: flex;
  min-width: 0;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 0.15rem;
}

.reporting-shell .workflow-step-btn.is-inactive {
  color: #1f2a37 !important;
  background-color: #fff;
  border-color: #d4dbe7;
}

.reporting-shell .workflow-step-btn.is-inactive:hover,
.reporting-shell .workflow-step-btn.is-inactive:focus-visible {
  color: #111827 !important;
  background-color: #eef4fb;
  border-color: #b9c7da;
}

.reporting-shell .workflow-step-btn.is-active {
  color: #fff !important;
  background-color: #172234 !important;
  border-color: #172234 !important;
  box-shadow: 0 6px 14px rgba(16, 24, 40, 0.2);
}

.reporting-shell .workflow-step-btn.is-disabled {
  color: #7b8796 !important;
  background-color: #f4f6f9 !important;
  border-color: #d6dce7 !important;
  cursor: not-allowed;
}

.workflow-step-meta {
  font-size: 0.7rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  opacity: 0.82;
}

.reporting-shell .workflow-step-btn:focus-visible {
  outline: 2px solid #8bb7f0;
  outline-offset: 1px;
}

@media (min-width: 992px) {
  .reporting-setting-field {
    flex: 1 1 16rem;
    width: auto;
  }
}

@media (max-width: 1199.98px) {
  .reporting-workspace-grid {
    grid-template-columns: minmax(14rem, 17rem) minmax(0, 1fr);
  }

  .reporting-workspace-grid.has-inspector {
    grid-template-columns: minmax(14rem, 17rem) minmax(0, 1fr);
  }

  .reporting-right-rail {
    grid-column: 1 / -1;
    position: static;
  }
}

@media (max-width: 991.98px) {
  .reporting-shell {
    padding-inline: 0.5rem;
  }

  .reporting-workspace-grid,
  .reporting-workspace-grid.has-inspector {
    grid-template-columns: 1fr;
  }

  .reporting-right-rail,
  .workflow-panel {
    position: static;
  }
}

@media (max-width: 575.98px) {
  .context-case-select .btn {
    width: 100%;
  }
}
</style>
