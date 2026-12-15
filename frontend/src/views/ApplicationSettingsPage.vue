<template>
  <div class="settings-page container-fluid py-4 px-3 px-lg-4">
    <section class="settings-hero">
      <div>
        <p class="settings-eyebrow">Konfiguration</p>
        <h1 class="settings-title">Anwendungseinstellungen</h1>
        <p class="settings-intro">
          Legen Sie die Standardwerte fest, die neue Fälle für Zentrum, Prozessor und
          Berichtsvorlage übernehmen.
        </p>
      </div>
      <div class="settings-status">
        <span
          class="status-chip"
          :class="{ 'status-chip-busy': loading || saving }"
        >
          {{ settingsStatusLabel }}
        </span>
        <p
          v-if="updatedAtLabel"
          class="status-updated"
        >
          Zuletzt aktualisiert: {{ updatedAtLabel }}
        </p>
      </div>
    </section>

    <section class="settings-card mb-3">
      <h2 class="card-header-row__title">Mein Annotationsprofil</h2>
      <form
        class="settings-form"
        @submit.prevent="persistProfession"
      >
        <label class="settings-field">
          <span class="settings-field__label">Berufsgruppe (Selbstauskunft)</span>
          <select
            v-model="profession"
            class="form-select"
            data-test="my-profession"
            :disabled="profileBusy || !profileLoaded"
          >
            <option :value="null">Keine Angabe</option>
            <option
              v-for="(label, code) in annotationProfessionLabels"
              :key="code"
              :value="code"
            >
              {{ label }}
            </option>
          </select>
        </label>
        <fieldset :disabled="profileBusy || !profileLoaded">
          <legend class="settings-field__label">Akademische Grade und Titel (Selbstauskunft)</legend>
          <label
            v-for="(label, code) in annotationAcademicTitleLabels"
            :key="code"
            class="me-3"
          >
            <input
              v-model="academicTitles"
              type="checkbox"
              :value="code"
              :data-test="`my-title-${code}`"
            />
            {{ label }}
          </label>
        </fieldset>
        <p v-if="profileError" role="alert" class="text-danger">{{ profileError }}</p>
        <button
          v-if="!profileLoaded && !profileBusy"
          type="button"
          class="btn btn-outline-secondary"
          @click="loadProfession"
        >
          Profil erneut laden
        </button>
        <button
          v-else
          type="submit"
          data-test="save-my-profession"
          class="btn btn-primary"
          :disabled="profileBusy || !profileLoaded || !profileChanged"
        >
          Mein Profil speichern
        </button>
      </form>
    </section>

    <div class="settings-layout">
      <section class="settings-card">
        <div class="card-header-row">
          <div>
            <h2 class="card-header-row__title">Standardauswahl</h2>
            <p class="card-header-row__description">
              Diese Werte werden als Ausgangspunkt für die Arbeitsabläufe verwendet.
            </p>
          </div>
          <button
            type="button"
            class="btn btn-outline-secondary btn-sm"
            :disabled="loading || saving"
            @click="loadSettings"
          >
            Neu laden
          </button>
        </div>

        <div
          v-if="loading"
          class="loading-state"
        >
          <div class="skeleton-line"></div>
          <div class="skeleton-line skeleton-line-short"></div>
          <div class="skeleton-line"></div>
        </div>

        <div v-else>
          <div
            v-if="errorMessage"
            class="alert alert-warning mb-4"
            role="alert"
          >
            {{ errorMessage }}
          </div>

          <form
            class="settings-form"
            @submit.prevent="saveSettings"
          >
            <label class="settings-field">
              <span class="settings-field__label">Zentrum</span>
              <select
                v-model="form.centerId"
                class="form-select"
                data-test="center-select"
                :disabled="saving"
              >
                <option :value="EMPTY_OPTION">Kein Standardzentrum</option>
                <option
                  v-for="center in dropdowns.centers"
                  :key="center.id"
                  :value="String(center.id)"
                >
                  {{ center.name }}
                </option>
              </select>
            </label>

            <label class="settings-field">
              <span class="settings-field__label">Prozessor</span>
              <select
                v-model="form.processorId"
                class="form-select"
                data-test="processor-select"
                :disabled="saving"
              >
                <option :value="EMPTY_OPTION">Kein Standardprozessor</option>
                <option
                  v-for="processor in dropdowns.processors"
                  :key="processor.id"
                  :value="String(processor.id)"
                >
                  {{ processor.name }}
                </option>
              </select>
            </label>

            <label class="settings-field">
              <span class="settings-field__label">Standard-Annotator</span>
              <select
                v-model="form.annotatorName"
                class="form-select"
                data-test="annotator-select"
                :disabled="saving"
              >
                <option :value="EMPTY_OPTION">Kein Standard-Annotator</option>
                <option
                  v-for="annotator in dropdowns.annotators"
                  :key="annotator.value"
                  :value="annotator.value"
                >
                  {{ annotator.label }}
                </option>
              </select>
            </label>

            <label class="settings-field">
              <span class="settings-field__label">Berichtsvorlage</span>
              <select
                v-model="form.reportTemplateName"
                class="form-select"
                data-test="report-template-select"
                :disabled="saving"
              >
                <option :value="EMPTY_OPTION">Keine Standardvorlage</option>
                <option
                  v-for="templateOption in dropdowns.reportTemplates"
                  :key="templateOption.value"
                  :value="templateOption.value"
                >
                  {{ templateOption.label }}
                </option>
              </select>
            </label>

            <label class="settings-field">
              <span class="settings-field__label">Primärer Label-Datensatz</span>
              <select
                v-model="form.aiDatasetId"
                class="form-select"
                data-test="ai-dataset-select"
                :disabled="saving"
                @change="applySelectedAiDataset"
              >
                <option :value="EMPTY_OPTION">Kein primärer Label-Datensatz</option>
                <option
                  v-for="datasetOption in primaryAnnotationDatasetOptions"
                  :key="`${datasetOption.id}-${datasetOption.datasetType}`"
                  :value="String(datasetOption.id)"
                >
                  {{ datasetOption.label }} · ID {{ datasetOption.id }}
                </option>
              </select>
              <small
                v-if="selectedAiDatasetDuplicateWarning"
                class="text-warning mt-1"
              >
                {{ selectedAiDatasetDuplicateWarning }}
              </small>
              <small class="text-muted mt-1">
                Labels und Datensatz-Zugehörigkeit steuern die Frame-Annotation. Frames werden bei
                Bedarf aus dem geschützten Video dekodiert.
              </small>
              <small
                v-if="currentSettings?.primaryAnnotationDatasetError"
                class="text-danger mt-1"
                data-test="primary-dataset-error"
              >
                {{ currentSettings.primaryAnnotationDatasetError }}
              </small>
            </label>

            <label class="settings-field">
              <span class="settings-field__label">Annotations-Datensatztyp</span>
              <select
                v-model="form.aiDatasetType"
                class="form-select"
                data-test="ai-dataset-type-select"
                :disabled="saving || Boolean(form.aiDatasetId)"
              >
                <option :value="EMPTY_OPTION">Kein Standardtyp</option>
                <option value="image">Image</option>
              </select>
            </label>

            <div class="actions-row">
              <button
                type="button"
                class="btn btn-light"
                data-test="save-settings"
                :disabled="saving || loading || !isDirty"
                @click="saveSettings"
              >
                Einstellungen speichern
              </button>
              <button
                type="button"
                class="btn btn-outline-secondary"
                :disabled="saving || loading || !isDirty"
                @click="resetForm"
              >
                Änderungen verwerfen
              </button>
            </div>
          </form>
        </div>
      </section>
      <aside class="settings-card settings-card-contrast">
        <h2 class="settings-card-contrast__title">Aktive Auswahl</h2>
        <p class="summary-intro">
          Vorschau der Werte, die mit dem nächsten Speichern aktiv werden.
        </p>

        <dl class="settings-summary">
          <div class="settings-summary__item">
            <dt class="settings-summary__term">Zentrum</dt>
            <dd
              class="settings-summary__value"
              data-test="summary-center"
            >
              {{ selectedCenterLabel }}
            </dd>
          </div>
          <div class="settings-summary__item">
            <dt class="settings-summary__term">Prozessor</dt>
            <dd
              class="settings-summary__value"
              data-test="summary-processor"
            >
              {{ selectedProcessorLabel }}
            </dd>
          </div>
          <div class="settings-summary__item">
            <dt class="settings-summary__term">Annotator</dt>
            <dd
              class="settings-summary__value"
              data-test="summary-annotator"
            >
              {{ selectedAnnotatorLabel }}
            </dd>
          </div>
          <div class="settings-summary__item">
            <dt class="settings-summary__term">Berichtsvorlage</dt>
            <dd
              class="settings-summary__value"
              data-test="summary-report-template"
            >
              {{ selectedReportTemplateLabel }}
            </dd>
          </div>
          <div class="settings-summary__item">
            <dt class="settings-summary__term">Primärer Label-Datensatz</dt>
            <dd
              class="settings-summary__value"
              data-test="summary-ai-dataset"
            >
              {{ selectedAiDatasetLabel }}
            </dd>
          </div>
          <div class="settings-summary__item">
            <dt class="settings-summary__term">Annotations-Datensatztyp</dt>
            <dd
              class="settings-summary__value"
              data-test="summary-ai-dataset-type"
            >
              {{ selectedAiDatasetTypeLabel }}
            </dd>
          </div>
          <div class="settings-summary__item">
            <dt class="settings-summary__term">Fachbereich</dt>
            <dd
              class="settings-summary__value"
              data-test="summary-medical-field"
            >
              {{ terminology.medicalFieldLabel }}
            </dd>
          </div>
          <div class="settings-summary__item">
            <dt class="settings-summary__term">Terminologie</dt>
            <dd
              class="settings-summary__value"
              data-test="summary-terminology"
            >
              {{ registryActiveBundleLabel }}
            </dd>
          </div>
        </dl>

        <div class="summary-note">
          <strong class="summary-note__value">Hinweis</strong>
          <p class="summary-note__description">
            Bereits angelegte Fälle behalten ihre eigene Konfiguration. Die Änderung wirkt auf
            nachfolgende Arbeitsvorgänge.
          </p>
        </div>
      </aside>

      <aside
        id="terminologie"
        class="settings-card"
      >
        <div class="card-header-row">
          <div>
            <h2 class="card-header-row__title">Terminologie</h2>
            <p class="card-header-row__description">
              Aktiviert ein veröffentlichtes Terminologiepaket für Befunde, Berichtsvorlagen und
              Untersuchungsfilter.
            </p>
            <RouterLink to="/paketkanaele">Anleitung für externe Paketkanäle</RouterLink>
          </div>
          <button
            type="button"
            class="btn btn-outline-secondary btn-sm"
            data-test="reload-terminology-bundles"
            :disabled="terminology.loading || terminology.selecting"
            @click="loadTerminologyBundles"
          >
            Pakete neu laden
          </button>
        </div>

        <div
          class="terminology-import-panel mb-3"
          data-test="terminology-import-panel"
        >
          <input
            ref="terminologyFolderInput"
            class="visually-hidden"
            type="file"
            webkitdirectory
            directory
            multiple
            data-test="terminology-folder-input"
            @change="importTerminologyFolder"
          />
          <input
            ref="terminologyZipInput"
            class="visually-hidden"
            type="file"
            accept=".zip,application/zip"
            multiple
            data-test="terminology-zip-input"
            @change="importTerminologyZip"
          />
          <div>
            <strong>Terminologie bereitstellen</strong>
            <p class="mb-0 terminology-import-panel__description">
              Wählen Sie einen Paketordner, einen Ordner mit mehreren Paketverzeichnissen oder
              mehrere von lx-terminology-editor veröffentlichte ZIP-Pakete. Der ZIP-Dialog kann auch
              Dateien aus eingebundenem Cloud-Speicher öffnen. Pakete werden einzeln geprüft und
              nacheinander installiert; das zuletzt erfolgreiche Paket wird aktiviert. Annotationen
              bleiben auch ohne aktives Paket verfügbar.
            </p>
          </div>
          <div class="d-flex flex-wrap gap-2">
            <button
              type="button"
              class="btn btn-outline-primary mb-0"
              data-test="import-terminology-folder"
              :disabled="terminology.importing"
              @click="terminologyFolderInput?.click()"
            >
              Paketverzeichnis(se) auswählen
            </button>
            <button
              type="button"
              class="btn btn-outline-primary mb-0"
              data-test="import-terminology-zip"
              :disabled="terminology.importing"
              @click="terminologyZipInput?.click()"
            >
              {{ terminologyImportLabel }}
            </button>
          </div>
        </div>

        <label class="settings-field">
          <span class="settings-field__label">Fachbereich</span>
          <select
            :value="terminology.selectedMedicalField"
            class="form-select"
            data-test="medical-field-select"
            :disabled="terminology.selecting"
            @change="setMedicalField(($event.target as HTMLSelectElement).value)"
          >
            <option
              v-for="option in terminology.medicalFieldOptions"
              :key="option.value"
              :value="option.value"
            >
              {{ option.label }}
            </option>
          </select>
        </label>

        <label class="settings-field mt-3">
          <span class="settings-field__label">Terminologiepaket</span>
          <select
            v-model="selectedTerminologyKey"
            class="form-select"
            data-test="terminology-bundle-select"
            :disabled="
              terminology.loading || terminology.selecting || !terminology.filteredBundles.length
            "
          >
            <option value="">
              {{ terminologyOptionLabel }}
            </option>
            <option
              v-for="bundle in terminology.filteredBundles"
              :key="terminology.bundleKey(bundle)"
              :value="terminology.bundleKey(bundle)"
            >
              {{ bundle.moduleName }} · {{ bundle.version }}{{ bundle.isActive ? ' · aktiv' : '' }}
            </option>
          </select>
        </label>

        <div class="backup-summary terminology-summary">
          <div class="backup-stat">
            <span class="backup-stat__label">Aktiv</span>
            <strong class="backup-stat__value">{{ registryActiveBundleLabel }}</strong>
          </div>
          <div class="backup-stat">
            <span class="backup-stat__label">Governance</span>
            <strong class="backup-stat__value">{{ terminologyRegistryLabel }}</strong>
          </div>
        </div>

        <div
          v-if="terminologyStatusMessage"
          class="alert alert-info mb-0"
          role="alert"
        >
          {{ terminologyStatusMessage }}
          <RouterLink
            v-if="terminology.error === migrationRequired"
            class="d-block mt-2"
            to="/studies/migration"
          >
            Konflikte prüfen und Daten zuordnen
          </RouterLink>
        </div>

        <button
          type="button"
          class="btn btn-primary mt-3"
          data-test="activate-terminology-bundle"
          :disabled="!canActivateTerminology"
          @click="activateTerminologyBundle"
        >
          {{ terminologyLoadLabel }}
        </button>
        <button
          type="button"
          class="btn btn-outline-secondary mt-3 ms-2"
          data-test="export-terminology-fhir"
          :disabled="exportingTerminologyFhir || !selectedTerminologyKey"
          title="CodeSystems und ValueSets der gewählten Version als FHIR-R4-Bundle"
          @click="exportTerminologyFhir"
        >
          {{ exportingTerminologyFhir ? 'FHIR-Export läuft…' : 'Als FHIR exportieren' }}
        </button>
      </aside>

      <aside class="settings-card">
        <div class="card-header-row">
          <div>
            <h2 class="card-header-row__title">Video-Dimensionen</h2>
            <p class="card-header-row__description">
              Prüft anonymisierte Videos gegen die Rohvideo-Dimensionen und repariert Abweichungen
              über den geschützten Storage-Pfad.
            </p>
          </div>
        </div>

        <label class="settings-field">
          <span class="settings-field__label">Maximale Videos</span>
          <input
            v-model="videoDimensionBackfillLimit"
            type="number"
            min="1"
            class="form-control"
            data-test="video-dimension-backfill-limit"
            :disabled="videoDimensionBackfillInProgress"
            placeholder="Alle Videos"
          />
        </label>

        <label class="form-check mt-3">
          <input
            v-model="videoDimensionBackfillDryRun"
            type="checkbox"
            class="form-check-input"
            data-test="video-dimension-backfill-dry-run"
            :disabled="videoDimensionBackfillInProgress"
          />
          <span class="form-check-label">Nur prüfen, nicht reparieren</span>
        </label>

        <div
          v-if="videoDimensionBackfillMessage"
          class="alert alert-info mt-3 mb-0"
          role="alert"
        >
          {{ videoDimensionBackfillMessage }}
        </div>

        <button
          type="button"
          class="btn btn-warning mt-3"
          data-test="run-video-dimension-backfill"
          :disabled="videoDimensionBackfillInProgress"
          @click="runVideoDimensionBackfill"
        >
          {{ dimensionBackfillLabel }}
        </button>
      </aside>

      <aside class="settings-card">
        <div class="card-header-row">
          <div>
            <h2 class="card-header-row__title">KI-Datensatzexport</h2>
            <p class="card-header-row__description">
              Exportiert den aktuell ausgewählten Datensatz als standardisierte JSON-Datei in den
              geschützten Export-Ordner.
            </p>
          </div>
        </div>

        <div class="backup-summary">
          <div class="backup-stat">
            <span class="backup-stat__label">Datensatz</span>
            <strong class="backup-stat__value">{{ selectedAiDatasetLabel }}</strong>
          </div>
          <div class="backup-stat">
            <span class="backup-stat__label">Typ</span>
            <strong class="backup-stat__value">{{ selectedAiDatasetTypeLabel }}</strong>
          </div>
        </div>

        <div class="export-controls">
          <label class="settings-field">
            <span class="settings-field__label">Exportumfang</span>
            <select
              v-model="aiDatasetExportScope"
              class="form-select"
              data-test="ai-dataset-export-scope"
              :disabled="aiDatasetExportInProgress"
            >
              <option value="center">Ausgewähltes Zentrum</option>
              <option value="all">Alle Zentren</option>
            </select>
          </label>
          <label
            v-if="aiDatasetExportScope === 'center'"
            class="settings-field"
          >
            <span class="settings-field__label">Zentrum</span>
            <select
              v-model="aiDatasetExportCenterKey"
              class="form-select"
              data-test="ai-dataset-export-center"
              :disabled="aiDatasetExportInProgress"
            >
              <option value="">Standardzentrum verwenden</option>
              <option
                v-for="center in dropdowns.centers"
                :key="center.id"
                :value="center.centerKey || ''"
              >
                {{ center.name }}
              </option>
            </select>
          </label>
        </div>

        <div
          v-if="aiDatasetExportMessage"
          class="alert alert-info mb-0"
          role="alert"
        >
          {{ aiDatasetExportMessage }}
        </div>

        <dl
          v-if="aiDatasetExportResult"
          class="export-result"
          data-test="ai-dataset-export-result"
        >
          <div class="export-result__item">
            <dt class="export-result__term">SHA-256</dt>
            <dd class="export-result__value">
              {{ aiDatasetExportResult.sha256 || 'Nicht verfügbar' }}
            </dd>
          </div>
          <div class="export-result__item">
            <dt class="export-result__term">Größe</dt>
            <dd class="export-result__value">{{ formatBytes(aiDatasetExportResult.byteSize) }}</dd>
          </div>
          <div class="export-result__item">
            <dt class="export-result__term">Annotationen</dt>
            <dd class="export-result__value">
              {{
                (aiDatasetExportResult.summary.imageAnnotationCount ?? 0) +
                (aiDatasetExportResult.summary.videoAnnotationCount ?? 0)
              }}
            </dd>
          </div>
        </dl>

        <button
          type="button"
          class="btn btn-primary mt-3"
          data-test="run-ai-dataset-export"
          :disabled="aiDatasetExportInProgress || !selectedAiDatasetOption"
          @click="runAiDatasetExport"
        >
          {{ datasetExportLabel }}
        </button>
        <a
          v-if="aiDatasetExportResult?.downloadUrl"
          class="btn btn-outline-primary mt-3 ms-2"
          data-test="download-ai-dataset-export"
          :href="aiDatasetExportResult.downloadUrl"
        >
          Export herunterladen
        </a>
      </aside>

      <aside class="settings-card">
        <div class="card-header-row">
          <div>
            <h2 class="card-header-row__title">Backup & Datenintegrität</h2>
            <p class="card-header-row__description">
              Ein Backup auf ein eingebundenes Laufwerk wird nur freigeschaltet, wenn alle
              benötigten Datenpfade vorhanden sind.
            </p>
          </div>
          <span
            class="backup-chip"
            :class="{ 'backup-chip-ready': backupReady, 'backup-chip-blocked': !backupReady }"
          >
            {{ backupStatusLabel }}
          </span>
        </div>

        <div class="backup-summary">
          <div class="backup-stat">
            <span class="backup-stat__label">Verfügbare Pfade</span>
            <strong class="backup-stat__value"
              >{{ backupAvailablePaths }} / {{ backupRequiredPaths }}</strong
            >
          </div>
          <div class="backup-stat">
            <span class="backup-stat__label">Quelle</span>
            <strong class="backup-stat__value">{{ backupSourceRoots.length }}</strong>
          </div>
        </div>

        <div class="backup-roots">
          <div
            v-for="root in backupSourceRoots"
            :key="root.path"
            class="backup-root"
          >
            <div class="backup-root-header">
              <strong class="backup-root-header__value">{{ root.label }}</strong>
              <span class="backup-root-count">{{ root.fileCount }} Dateien</span>
            </div>
            <code class="backup-root__path">{{ root.path }}</code>
          </div>
        </div>

        <div
          v-if="backupMissingPaths.length"
          class="alert alert-warning mt-3 mb-0"
          role="alert"
        >
          Fehlende Pfade: {{ backupMissingPaths.join(', ') }}
        </div>

        <form
          class="backup-form"
          @submit.prevent="runBackup"
        >
          <label class="settings-field">
            <span class="settings-field__label">Backup-Zielpfad</span>
            <input
              v-model="backupTargetPath"
              type="text"
              class="form-control"
              data-test="backup-target-path"
              :disabled="backupInProgress"
              placeholder="/mnt/external-drive"
            />
          </label>

          <div
            v-if="backupMessage"
            class="alert alert-info mb-0"
            role="alert"
          >
            {{ backupMessage }}
          </div>

          <button
            type="button"
            class="btn btn-dark"
            data-test="run-backup"
            :disabled="backupInProgress || !backupReady || !backupTargetPath.trim()"
            @click="runBackup"
          >
            {{ backupActionLabel }}
          </button>
        </form>
      </aside>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  annotationProfessionLabels,
  annotationAcademicTitleLabels,
  type AnnotationAcademicTitle,
  type AnnotatorProfile,
  fetchAnnotatorProfile,
  saveAnnotatorProfile,
  type AnnotationProfession,
  fetchApplicationSettings,
  fetchApplicationSettingsDropdowns,
  fetchApplicationVideoDimensionBackfillRun,
  triggerApplicationBackup,
  triggerApplicationAiDatasetExport,
  triggerApplicationVideoDimensionBackfill,
  updateApplicationSettings,
  type ApplicationBackupResult,
  type ApplicationAiDatasetExportResult,
  type ApplicationVideoDimensionBackfillRun,
  type ApplicationSettingsDropdowns,
  type ApplicationSettingsRecord,
  type ApplicationSettingsUpdatePayload,
  type ApplicationAiDatasetExportPayload
} from '@/api/applicationSettingsApi'
import { isAxiosError } from 'axios'
import { fetchTerminologyFhirBundle } from '@/api/fhirExportApi'
import { saveDownload } from '@/utils/saveDownload'
import { terminologyBatchImportMessage, useTerminologyStore } from '@/stores/terminologyStore'
import { useToastStore } from '@/stores/toastStore'
import { computed, onMounted, reactive, ref } from 'vue'
import {
  applicationSettingsChanged,
  applicationSettingsFormValues
} from '@/utils/applicationSettingsForm'
import { createRuntimeLogger } from '@/utils/runtimeLogger'

const logger = createRuntimeLogger('application-settings')

interface ApplicationSettingsErrorPayload {
  detail?: string
  errors?: {
    dryRun?: string
    dry_run?: string
    limit?: string
    targetPath?: string
    aiDatasetName?: string
    aiDatasetType?: string
    aiDatasetId?: string
  }
}

function applicationSettingsErrorPayload(error: unknown): ApplicationSettingsErrorPayload {
  return isAxiosError<ApplicationSettingsErrorPayload>(error) ? error.response?.data || {} : {}
}

const EMPTY_OPTION = ''
const VIDEO_DIMENSION_BACKFILL_POLL_INTERVAL_MS = 1000
const VIDEO_DIMENSION_BACKFILL_MAX_POLLS = 120

const toast = useToastStore()
const terminology = useTerminologyStore()

const loading = ref(true)
const saving = ref(false)
const errorMessage = ref('')
const currentSettings = ref<ApplicationSettingsRecord | null>(null)
const backupInProgress = ref(false)
const backupTargetPath = ref('')
const backupResult = ref<ApplicationBackupResult | null>(null)
const backupError = ref('')
const aiDatasetExportInProgress = ref(false)
const aiDatasetExportResult = ref<ApplicationAiDatasetExportResult | null>(null)
const aiDatasetExportError = ref('')
const aiDatasetExportScope = ref<'center' | 'all'>('center')
const aiDatasetExportCenterKey = ref('')
const videoDimensionBackfillInProgress = ref(false)
const videoDimensionBackfillDryRun = ref(true)
const videoDimensionBackfillLimit = ref<string | number>('')
const videoDimensionBackfillRun = ref<ApplicationVideoDimensionBackfillRun | null>(null)
const videoDimensionBackfillError = ref('')
const pendingTerminologyKey = ref('')
const exportingTerminologyFhir = ref(false)
const terminologyLoadError = ref('')
const migrationRequired = 'Terminology selection requires local migration review.'
const terminologyFolderInput = ref<HTMLInputElement | null>(null)
const terminologyZipInput = ref<HTMLInputElement | null>(null)

const dropdowns = reactive<ApplicationSettingsDropdowns>({
  centers: [],
  processors: [],
  annotators: [],
  reportTemplates: [],
  aiDatasets: []
})

const form = reactive({
  centerId: EMPTY_OPTION,
  processorId: EMPTY_OPTION,
  annotatorName: EMPTY_OPTION,
  reportTemplateName: EMPTY_OPTION,
  aiDatasetId: EMPTY_OPTION,
  aiDatasetName: EMPTY_OPTION,
  aiDatasetType: EMPTY_OPTION
})

const settingsStatusLabel = computed(() =>
  loading.value ? 'Lade Einstellungen' : saving.value ? 'Speichere Änderungen' : 'Bereit'
)
const terminologyImportLabel = computed(() =>
  terminology.importing ? 'Pakete werden importiert…' : 'ZIPs lokal/Cloud auswählen'
)
const terminologyOptionLabel = computed(() =>
  terminology.loading
    ? 'Terminologiepakete werden geladen...'
    : terminology.filteredBundles.length
      ? 'Terminologiepaket wählen'
      : 'Keine Pakete im Register'
)
const terminologyRegistryLabel = computed(() =>
  terminology.registryActiveBundle ? 'Verifiziertes Register' : 'Nicht bereit'
)
const registryActiveBundleLabel = computed(() => {
  const bundle = terminology.registryActiveBundle
  return bundle ? `${bundle.moduleName} · ${bundle.version}` : 'Keine aktive Terminologie'
})
const registryActiveBundleKey = computed(() => {
  const bundle = terminology.registryActiveBundle
  return bundle ? terminology.bundleKey(bundle) : ''
})
const selectedTerminologyKey = computed({
  get: () =>
    terminology.findBundleByKey(pendingTerminologyKey.value)
      ? pendingTerminologyKey.value
      : registryActiveBundleKey.value,
  set: (key: string) => {
    pendingTerminologyKey.value = key
  }
})
const canActivateTerminology = computed(() =>
  !terminology.loading &&
  !terminology.selecting &&
  !terminology.importing &&
  Boolean(selectedTerminologyKey.value) &&
  selectedTerminologyKey.value !== registryActiveBundleKey.value
)
const terminologyLoadLabel = computed(() =>
  terminology.selecting ? 'Terminologie wird geladen…' : 'Terminologie laden'
)
const dimensionBackfillLabel = computed(() =>
  videoDimensionBackfillInProgress.value
    ? 'Dimensionen werden geprüft…'
    : 'Video-Dimensionsprüfung starten'
)
const datasetExportLabel = computed(() =>
  aiDatasetExportInProgress.value ? 'Export läuft…' : 'KI-Datensatz exportieren'
)
const backupStatusLabel = computed(() =>
  backupReady.value ? 'Backup bereit' : 'Pfadprüfung fehlgeschlagen'
)
const backupActionLabel = computed(() =>
  backupInProgress.value ? 'Backup läuft…' : 'Backup auf Laufwerk starten'
)

const updatedAtLabel = computed(() => {
  if (!currentSettings.value?.updatedAt) {
    return null
  }

  return new Intl.DateTimeFormat('de-DE', {
    dateStyle: 'medium',
    timeStyle: 'short'
  }).format(new Date(currentSettings.value.updatedAt))
})

const selectedCenterLabel = computed(() => {
  const match = dropdowns.centers.find((option) => String(option.id) === form.centerId)
  return match?.name ?? 'Kein Standardzentrum'
})

const selectedProcessorLabel = computed(() => {
  const match = dropdowns.processors.find((option) => String(option.id) === form.processorId)
  return match?.name ?? 'Kein Standardprozessor'
})

const selectedAnnotatorLabel = computed(() => {
  const match = dropdowns.annotators.find((option) => option.value === form.annotatorName)
  return match?.label ?? 'Kein Standard-Annotator'
})

const selectedReportTemplateLabel = computed(() => {
  const match = dropdowns.reportTemplates.find((option) => option.value === form.reportTemplateName)
  return match?.label ?? 'Keine Standardvorlage'
})

const selectedAiDatasetOption = computed(
  () => dropdowns.aiDatasets.find((option) => String(option.id) === form.aiDatasetId) ?? null
)

const primaryAnnotationDatasetOptions = computed(() =>
  dropdowns.aiDatasets.filter(
    (dataset) =>
      dataset.isActive &&
      dataset.datasetType === 'image' &&
      (dataset.aiModelType === 'image_multilabel_classification' ||
        dataset.aiModelType === 'phi_region_detector')
  )
)

const selectedAiDatasetLabel = computed(() => {
  if (selectedAiDatasetOption.value) {
    return `${selectedAiDatasetOption.value.label} (ID ${String(selectedAiDatasetOption.value.id)})`
  }
  return form.aiDatasetName || 'Kein KI-Datensatz'
})

const selectedAiDatasetTypeLabel = computed(() => {
  const datasetType = selectedAiDatasetOption.value?.datasetType || form.aiDatasetType
  if (datasetType === 'image') {
    return 'Image'
  }
  if (datasetType === 'video') {
    return 'Video'
  }
  return 'Nicht gesetzt'
})

const selectedAiDatasetDuplicateWarning = computed(() => {
  const selected = selectedAiDatasetOption.value
  if (!selected || selected.nameCount <= 1) {
    return ''
  }
  return 'Mehrere Datensätze haben diesen Namen. Der Export verwendet deshalb die eindeutige ID.'
})

const selectedDefaultCenter = computed(
  () => dropdowns.centers.find((option) => String(option.id) === form.centerId) ?? null
)

const backupReady = computed(() => currentSettings.value?.backupStatus.ready ?? false)
const backupMissingPaths = computed(() => currentSettings.value?.backupStatus.missingPaths ?? [])
const backupSourceRoots = computed(() => currentSettings.value?.backupStatus.sourceRoots ?? [])
const backupRequiredPaths = computed(
  () => currentSettings.value?.backupStatus.requiredPathCount ?? 0
)
const backupAvailablePaths = computed(
  () => currentSettings.value?.backupStatus.availablePathCount ?? 0
)
const backupMessage = computed(() => {
  if (backupError.value) {
    return backupError.value
  }
  if (backupResult.value) {
    return `Backup erstellt: ${backupResult.value.targetRoot}`
  }
  return ''
})

const aiDatasetExportMessage = computed(() => {
  if (aiDatasetExportError.value) {
    return aiDatasetExportError.value
  }
  if (aiDatasetExportResult.value) {
    return `Datensatz exportiert: ${aiDatasetExportResult.value.outputPath}`
  }
  return ''
})

const videoDimensionBackfillMessage = computed(() => {
  if (videoDimensionBackfillError.value) {
    return videoDimensionBackfillError.value
  }
  const run = videoDimensionBackfillRun.value
  if (!run) {
    return ''
  }
  if (run.error) {
    return run.error
  }
  if (!run.result) {
    return `Lauf gestartet: ${run.status}`
  }

  const repaired = run.result.summary.repaired ?? 0
  const wouldRepair = run.result.summary.would_repair ?? run.result.summary.wouldRepair ?? 0
  return `Lauf ${run.status}: ${String(run.result.count)} Videos geprüft, ${String(repaired)} repariert, ${String(wouldRepair)} würden repariert.`
})

const terminologyStatusMessage = computed(() => {
  if (terminologyLoadError.value) {
    return terminologyLoadError.value
  }
  if (terminology.error === migrationRequired) {
    return 'Die neue Terminologie steht im Konflikt mit vorhandenen Daten. Prüfen Sie die Migration und aktivieren Sie das Paket anschließend erneut.'
  }
  if (terminology.error) {
    return terminology.error
  }
  if (terminology.lastSelectionCounts) {
    const total = Object.values(terminology.lastSelectionCounts).reduce(
      (sum, count) => sum + (count || 0),
      0
    )
    return `Terminologie aktiviert: ${String(total)} Einträge geladen.`
  }
  if (!terminology.registryActiveBundle) {
    return 'Noch kein Terminologiepaket aktiv. Annotationen können unabhängig davon fortgesetzt werden.'
  }
  return ''
})

const isDirty = computed(() => applicationSettingsChanged(currentSettings.value, form))

type AiDatasetOption = ApplicationSettingsDropdowns['aiDatasets'][number]

function findDatasetById(settings: ApplicationSettingsRecord): AiDatasetOption | null {
  if (settings.aiDatasetId === null) return null
  return dropdowns.aiDatasets.find((dataset) => dataset.id === settings.aiDatasetId) ?? null
}

function findDatasetByLegacyIdentity(settings: ApplicationSettingsRecord): AiDatasetOption | null {
  const datasetName = settings.aiDatasetName ?? EMPTY_OPTION
  const datasetType = settings.aiDatasetType ?? EMPTY_OPTION
  return (
    dropdowns.aiDatasets.find(
      (dataset) => dataset.value === datasetName && dataset.datasetType === datasetType
    ) ?? null
  )
}

function resolveConfiguredDataset(settings: ApplicationSettingsRecord): AiDatasetOption | null {
  const exactDataset = findDatasetById(settings) ?? findDatasetByLegacyIdentity(settings)
  return exactDataset
}

function applyConfiguredDataset(
  settings: ApplicationSettingsRecord,
  dataset: AiDatasetOption | null
) {
  form.aiDatasetId = dataset ? String(dataset.id) : EMPTY_OPTION
  form.aiDatasetName = dataset?.value ?? settings.aiDatasetName ?? EMPTY_OPTION
  form.aiDatasetType = dataset?.datasetType ?? settings.aiDatasetType ?? EMPTY_OPTION
}

function applySettings(settings: ApplicationSettingsRecord) {
  currentSettings.value = settings
  Object.assign(form, applicationSettingsFormValues(settings))
  applyConfiguredDataset(settings, resolveConfiguredDataset(settings))
  const selectedCenterKey = selectedDefaultCenter.value?.centerKey ?? EMPTY_OPTION
  aiDatasetExportCenterKey.value = settings.centerKey ?? selectedCenterKey
}

function resetForm() {
  if (!currentSettings.value) {
    return
  }
  applySettings(currentSettings.value)
}

function applySelectedAiDataset() {
  const selected = selectedAiDatasetOption.value
  form.aiDatasetName = selected?.value ?? EMPTY_OPTION
  form.aiDatasetType = selected?.datasetType ?? EMPTY_OPTION
  aiDatasetExportResult.value = null
  aiDatasetExportError.value = ''
}

const profession = ref<AnnotationProfession | null>(null)
const academicTitles = ref<AnnotationAcademicTitle[]>([])
const savedProfile = ref<AnnotatorProfile | null>(null)
const profileChanged = computed(() => {
  const saved = savedProfile.value
  return (
    saved &&
    (saved.profession !== profession.value ||
      saved.academicTitles.length !== academicTitles.value.length ||
      saved.academicTitles.some((title) => !academicTitles.value.includes(title)))
  )
})

function applyPersonalProfile(profile: AnnotatorProfile) {
  savedProfile.value = profile
  profession.value = profile.profession
  academicTitles.value = [...profile.academicTitles]
}
const profileBusy = ref(true)
const profileLoaded = ref(false)
const profileError = ref('')

async function loadProfession() {
  profileBusy.value = true
  profileError.value = ''
  try {
    applyPersonalProfile(await fetchAnnotatorProfile())
    profileLoaded.value = true
  } catch {
    profileError.value = 'Ihr Annotationsprofil konnte nicht geladen werden.'
  } finally {
    profileBusy.value = false
  }
}

async function persistProfession() {
  profileBusy.value = true
  profileError.value = ''
  try {
    const updated = await saveAnnotatorProfile({
      profession: profession.value,
      academicTitles: academicTitles.value
    })
    applyPersonalProfile(updated)
    toast.success({ text: 'Ihr Annotationsprofil wurde gespeichert.' })
  } catch {
    profileError.value = 'Ihr Annotationsprofil konnte nicht gespeichert werden.'
  } finally {
    profileBusy.value = false
  }
}

async function loadSettings() {
  loading.value = true
  errorMessage.value = ''

  try {
    const [settings, nextDropdowns] = await Promise.all([
      fetchApplicationSettings(),
      fetchApplicationSettingsDropdowns()
    ])

    dropdowns.centers = nextDropdowns.centers
    dropdowns.processors = nextDropdowns.processors
    dropdowns.annotators = nextDropdowns.annotators
    dropdowns.reportTemplates = nextDropdowns.reportTemplates
    dropdowns.aiDatasets = nextDropdowns.aiDatasets
    applySettings(settings)
    backupResult.value = null
    backupError.value = ''
    aiDatasetExportResult.value = null
    aiDatasetExportError.value = ''
    videoDimensionBackfillError.value = ''
  } catch (error) {
    logger.error('settings-load-failed', error)
    errorMessage.value =
      'Die Anwendungseinstellungen konnten nicht geladen werden. Bitte erneut versuchen.'
  } finally {
    loading.value = false
  }
}

async function loadTerminologyBundles() {
  terminologyLoadError.value = ''
  try {
    await terminology.loadBundles()
  } catch (error) {
    logger.error('terminology-load-failed', error)
    terminologyLoadError.value =
      'Terminologiepakete konnten nicht geladen werden. Bitte erneut versuchen.'
  }
}

function setMedicalField(value: string) {
  if (value === 'gastroenterology') {
    terminology.setMedicalField(value)
  }
}

async function exportTerminologyFhir() {
  const bundle = terminology.findBundleByKey(selectedTerminologyKey.value)
  if (!bundle) {
    return
  }
  exportingTerminologyFhir.value = true
  try {
    const download = await fetchTerminologyFhirBundle(bundle.moduleName, bundle.version)
    saveDownload(download.blob, download.filename)
    toast.success({ text: 'FHIR-Terminologie wurde heruntergeladen.' })
  } catch (error) {
    logger.error('terminology-fhir-export-failed', error)
    toast.error({
      text: 'Die Terminologie konnte nicht als FHIR exportiert werden.'
    })
  } finally {
    exportingTerminologyFhir.value = false
  }
}

async function activateTerminologyBundle() {
  if (!canActivateTerminology.value) return
  const bundle = terminology.findBundleByKey(selectedTerminologyKey.value)
  if (!bundle) {
    return
  }

  terminologyLoadError.value = ''
  try {
    await terminology.selectBundle(bundle)
    pendingTerminologyKey.value = ''
    toast.success({ text: 'Terminologiepaket als Standard aktiviert.' })
  } catch (error) {
    logger.error('terminology-activation-failed', error)
  }
}

async function importTerminologyFolder(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files || [])
  if (!files.length) {
    return
  }

  try {
    const result = await terminology.importBundleFolders(files)
    const message = { text: terminologyBatchImportMessage(result) }
    if (result.failures.length) {
      toast.warning(message)
    } else {
      toast.success(message)
    }
  } catch (error) {
    logger.error('terminology-folder-import-failed', error)
  } finally {
    input.value = ''
  }
}

async function importTerminologyZip(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files || [])
  if (!files.length) {
    return
  }

  try {
    const result = await terminology.importBundles(files)
    const message = { text: terminologyBatchImportMessage(result) }
    if (result.failures.length) {
      toast.warning(message)
    } else {
      toast.success(message)
    }
  } catch (error) {
    logger.error('terminology-archive-import-failed', error)
  } finally {
    input.value = ''
  }
}

async function saveSettings() {
  saving.value = true
  applySelectedAiDataset()

  try {
    const updated = await updateApplicationSettings(applicationSettingsUpdatePayload())

    applySettings(updated)
    toast.success({ text: 'Anwendungseinstellungen gespeichert.' })
  } catch (error) {
    const payload = applicationSettingsErrorPayload(error)
    errorMessage.value = applicationSettingsSaveError(payload)
    logger.error('settings-save-failed', error)
  } finally {
    saving.value = false
  }
}

function applicationSettingsUpdatePayload(): ApplicationSettingsUpdatePayload {
  return {
    centerId: form.centerId ? Number(form.centerId) : null,
    processorId: form.processorId ? Number(form.processorId) : null,
    annotatorName: form.annotatorName || null,
    reportTemplateName: form.reportTemplateName || null,
    aiDatasetId: form.aiDatasetId ? Number(form.aiDatasetId) : null,
    aiDatasetName: form.aiDatasetName || null,
    aiDatasetType: form.aiDatasetType || null
  }
}

function applicationSettingsSaveError(payload: ApplicationSettingsErrorPayload): string {
  return (
    payload.errors?.aiDatasetId ||
    payload.errors?.aiDatasetName ||
    payload.errors?.aiDatasetType ||
    payload.detail ||
    'Anwendungseinstellungen konnten nicht gespeichert werden.'
  )
}

async function runVideoDimensionBackfill() {
  videoDimensionBackfillInProgress.value = true
  videoDimensionBackfillError.value = ''
  videoDimensionBackfillRun.value = null

  const limit = String(videoDimensionBackfillLimit.value).trim()

  try {
    const result = await triggerApplicationVideoDimensionBackfill({
      dryRun: videoDimensionBackfillDryRun.value,
      limit: limit ? Number(limit) : null
    })
    videoDimensionBackfillRun.value = result
    videoDimensionBackfillRun.value = await pollVideoDimensionBackfillRun(result)
    toast.success({ text: 'Video-Dimensionsprüfung gestartet.' })
  } catch (error: unknown) {
    const payload = applicationSettingsErrorPayload(error)
    videoDimensionBackfillError.value =
      payload.errors?.dryRun ||
      payload.errors?.dry_run ||
      payload.errors?.limit ||
      payload.detail ||
      'Video-Dimensionsprüfung konnte nicht gestartet werden.'
    logger.error('video-dimension-backfill-failed', error)
  } finally {
    videoDimensionBackfillInProgress.value = false
  }
}

async function pollVideoDimensionBackfillRun(
  initialRun: ApplicationVideoDimensionBackfillRun
): Promise<ApplicationVideoDimensionBackfillRun> {
  let run = initialRun

  for (let attempt = 0; attempt < VIDEO_DIMENSION_BACKFILL_MAX_POLLS; attempt += 1) {
    if (run.status !== 'queued' && run.status !== 'running') {
      return run
    }

    await new Promise((resolve) =>
      window.setTimeout(resolve, VIDEO_DIMENSION_BACKFILL_POLL_INTERVAL_MS)
    )
    run = await fetchApplicationVideoDimensionBackfillRun(run.runId)
    videoDimensionBackfillRun.value = run
  }

  throw new Error('Video-Dimensionsprüfung läuft länger als erwartet.')
}

async function runBackup() {
  backupInProgress.value = true
  backupError.value = ''
  backupResult.value = null

  try {
    const result = await triggerApplicationBackup({
      targetPath: backupTargetPath.value.trim()
    })
    await loadSettings()
    backupResult.value = result
    toast.success({ text: 'Backup erfolgreich erstellt.' })
  } catch (error: unknown) {
    const payload = applicationSettingsErrorPayload(error)
    backupError.value =
      payload.detail || payload.errors?.targetPath || 'Backup konnte nicht gestartet werden.'
    logger.error('backup-start-failed', error)
  } finally {
    backupInProgress.value = false
  }
}

async function runAiDatasetExport() {
  const selected = selectedAiDatasetOption.value
  if (!selected) {
    return
  }

  aiDatasetExportInProgress.value = true
  aiDatasetExportError.value = ''
  aiDatasetExportResult.value = null

  try {
    const result = await triggerApplicationAiDatasetExport(aiDatasetExportPayload(selected.id))
    aiDatasetExportResult.value = result
    toast.success({ text: 'KI-Datensatz erfolgreich exportiert.' })
  } catch (error: unknown) {
    const payload = applicationSettingsErrorPayload(error)
    aiDatasetExportError.value = aiDatasetExportFailureMessage(payload)
    logger.error('dataset-export-failed', error)
  } finally {
    aiDatasetExportInProgress.value = false
  }
}

function selectedAiDatasetExportCenterKey(): string | null {
  if (aiDatasetExportScope.value !== 'center') return null
  return aiDatasetExportCenterKey.value || currentSettings.value?.centerKey || null
}

function aiDatasetExportPayload(datasetId: number): ApplicationAiDatasetExportPayload {
  return {
    datasetId,
    onlyValidated: true,
    allCenters: aiDatasetExportScope.value === 'all',
    centerKey: selectedAiDatasetExportCenterKey()
  }
}

function aiDatasetExportFailureMessage(payload: ApplicationSettingsErrorPayload): string {
  return (
    payload.errors?.aiDatasetName ||
    payload.errors?.aiDatasetType ||
    payload.detail ||
    'KI-Datensatz konnte nicht exportiert werden.'
  )
}

function formatBytes(value: number): string {
  if (!Number.isFinite(value) || value <= 0) {
    return '0 B'
  }
  const units = ['B', 'KB', 'MB', 'GB']
  let amount = value
  let unitIndex = 0
  while (amount >= 1024 && unitIndex < units.length - 1) {
    amount /= 1024
    unitIndex += 1
  }
  return `${amount.toFixed(unitIndex === 0 ? 0 : 1)} ${units[unitIndex]}`
}

onMounted(async () => {
  await Promise.all([loadProfession(), loadSettings(), loadTerminologyBundles()])
})
</script>

<style scoped>
.settings-page {
  min-height: calc(100vh - 4rem);
  background:
    radial-gradient(circle at top right, rgba(229, 243, 255, 0.9), transparent 38%),
    linear-gradient(180deg, #f4f8fc 0%, #eef3f8 100%);
}

.settings-hero {
  display: flex;
  justify-content: space-between;
  gap: 1.5rem;
  margin-bottom: 1.5rem;
  padding: 1.5rem 1.75rem;
  border-radius: 1.25rem;
  background: linear-gradient(135deg, rgba(14, 54, 88, 0.96), rgba(27, 111, 163, 0.92)), #12344d;
  color: #f5fbff;
  box-shadow: 0 24px 48px rgba(17, 34, 51, 0.16);
}

.settings-eyebrow {
  margin: 0 0 0.45rem;
  font-size: 0.78rem;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: rgba(233, 245, 255, 0.76);
}

.settings-title {
  margin: 0;
  font-size: clamp(1.7rem, 2vw, 2.3rem);
  font-weight: 700;
  color: #fff;
}

.settings-intro {
  max-width: 42rem;
  margin: 0.75rem 0 0;
  color: rgba(245, 251, 255, 0.84);
  line-height: 1.6;
}

.settings-status {
  min-width: 14rem;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 0.75rem;
}

.status-chip {
  display: inline-flex;
  align-items: center;
  padding: 0.45rem 0.8rem;
  border-radius: 999px;
  background: rgba(201, 241, 214, 0.16);
  border: 1px solid rgba(210, 247, 221, 0.28);
  color: #dcfce7;
  font-size: 0.8rem;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.status-chip-busy {
  background: rgba(255, 231, 181, 0.16);
  border-color: rgba(255, 231, 181, 0.28);
  color: #fff2cf;
}

.status-updated {
  margin: 0;
  font-size: 0.9rem;
  color: rgba(245, 251, 255, 0.78);
  text-align: right;
}

.settings-card {
  height: auto;
  padding: 1.5rem;
  border: 1px solid rgba(15, 45, 69, 0.08);
  border-radius: 1.15rem;
  background: rgba(255, 255, 255, 0.92);
  box-shadow: 0 18px 34px rgba(30, 41, 59, 0.08);
  backdrop-filter: blur(12px);
}

.settings-layout {
  display: grid;
  gap: 1.25rem;
  max-width: 78rem;
  margin: 0 auto;
}

.settings-card-contrast {
  background: linear-gradient(180deg, rgba(250, 252, 255, 0.96), rgba(239, 247, 255, 0.96)), #fff;
}

.card-header-row {
  display: flex;
  justify-content: space-between;
  gap: 1rem;
  align-items: flex-start;
  margin-bottom: 1.25rem;
}

.card-header-row .card-header-row__title,
.settings-card-contrast .settings-card-contrast__title {
  margin: 0;
  font-size: 1.2rem;
  font-weight: 700;
  color: #16324a;
}

.card-header-row .card-header-row__description,
.summary-intro {
  margin: 0.4rem 0 0;
  color: #5b7083;
  line-height: 1.55;
}

.settings-form {
  display: grid;
  gap: 1rem;
}

.settings-field {
  display: grid;
  gap: 0.5rem;
  color: #16324a;
  font-weight: 600;
}

.settings-field .settings-field__label {
  font-size: 0.92rem;
}

.form-select {
  min-height: 3rem;
  border-radius: 0.9rem;
  border: 1px solid rgba(22, 50, 74, 0.16);
  box-shadow: none;
}

.form-select:focus {
  border-color: rgba(23, 111, 163, 0.5);
  box-shadow: 0 0 0 0.2rem rgba(23, 111, 163, 0.12);
}

.actions-row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.75rem;
  margin-top: 0.5rem;
}

.loading-state {
  display: grid;
  gap: 0.8rem;
}

.skeleton-line {
  height: 1rem;
  border-radius: 999px;
  background: linear-gradient(
    90deg,
    rgba(214, 225, 235, 0.6),
    rgba(232, 239, 244, 0.95),
    rgba(214, 225, 235, 0.6)
  );
  background-size: 200% 100%;
  animation: shimmer 1.3s linear infinite;
}

.skeleton-line-short {
  width: 65%;
}

.settings-summary {
  display: grid;
  gap: 1rem;
  margin: 1.25rem 0 0;
}

.settings-summary .settings-summary__item {
  padding: 0.95rem 1rem;
  border-radius: 0.95rem;
  background: rgba(255, 255, 255, 0.88);
  border: 1px solid rgba(18, 52, 77, 0.08);
}

.settings-summary .settings-summary__term {
  margin: 0 0 0.3rem;
  font-size: 0.76rem;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: #688095;
}

.settings-summary .settings-summary__value {
  margin: 0;
  font-size: 1rem;
  font-weight: 700;
  color: #16324a;
}

.summary-note {
  margin-top: 1.25rem;
  padding: 1rem 1.05rem;
  border-radius: 1rem;
  background: rgba(17, 78, 121, 0.08);
  color: #214661;
}

.summary-note .summary-note__value {
  display: block;
  margin-bottom: 0.35rem;
  font-size: 0.92rem;
}

.summary-note .summary-note__description {
  margin: 0;
  line-height: 1.55;
}

.backup-chip {
  display: inline-flex;
  align-items: center;
  padding: 0.4rem 0.75rem;
  border-radius: 999px;
  font-size: 0.78rem;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.backup-chip-ready {
  background: rgba(38, 164, 103, 0.12);
  color: #16643e;
}

.backup-chip-blocked {
  background: rgba(212, 91, 69, 0.12);
  color: #9e2b1f;
}

.backup-summary {
  display: grid;
  grid-template-columns: 1fr;
  gap: 0.75rem;
  margin-bottom: 1rem;
}

.export-controls {
  display: grid;
  gap: 1rem;
  margin-bottom: 1rem;
}

.export-result {
  display: grid;
  gap: 0.75rem;
  margin: 1rem 0 0;
}

.export-result .export-result__item {
  display: grid;
  gap: 0.2rem;
}

.export-result .export-result__term {
  color: #607488;
  font-size: 0.78rem;
  font-weight: 700;
  text-transform: uppercase;
}

.export-result .export-result__value {
  margin: 0;
  overflow-wrap: anywhere;
}

.terminology-summary {
  grid-template-columns: 1fr;
  margin-top: 1rem;
}

.terminology-import-panel {
  display: grid;
  gap: 0.85rem;
  padding: 1rem;
  border: 1px solid rgba(17, 78, 121, 0.16);
  border-radius: 0.95rem;
  background: rgba(229, 243, 255, 0.45);
}

.terminology-import-panel .terminology-import-panel__description {
  color: #607488;
  line-height: 1.5;
}

.backup-stat,
.backup-root {
  padding: 0.95rem 1rem;
  border-radius: 0.95rem;
  background: rgba(247, 250, 252, 0.95);
  border: 1px solid rgba(18, 52, 77, 0.08);
}

.backup-stat .backup-stat__label,
.backup-root-count {
  display: block;
  font-size: 0.78rem;
  color: #688095;
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

.backup-stat .backup-stat__value,
.backup-root-header .backup-root-header__value {
  color: #16324a;
}

.backup-roots {
  display: grid;
  gap: 0.75rem;
}

.backup-root-header {
  display: flex;
  justify-content: space-between;
  gap: 1rem;
  margin-bottom: 0.35rem;
}

.backup-root .backup-root__path {
  display: block;
  white-space: normal;
  word-break: break-all;
  color: #23435b;
}

.backup-form {
  display: grid;
  gap: 1rem;
  margin-top: 1rem;
}

@keyframes shimmer {
  0% {
    background-position: 200% 0;
  }
  100% {
    background-position: -200% 0;
  }
}

@media (max-width: 991.98px) {
  .settings-hero {
    flex-direction: column;
  }

  .settings-status {
    align-items: flex-start;
    min-width: 0;
  }

  .status-updated {
    text-align: left;
  }
}
</style>
