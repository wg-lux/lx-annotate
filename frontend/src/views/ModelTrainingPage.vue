<template>
  <div class="training-page container-fluid py-4 px-3 px-lg-4">
    <section class="training-hero">
      <div>
        <p class="training-eyebrow">Künstliche Intelligenz</p>
        <h1 class="training-title">Modelltraining</h1>
        <p class="training-intro">
          Bildklassifikation oder Erkennung personenbezogener Daten trainieren und gespeicherte
          Läufe auswerten.
        </p>
      </div>
      <div
        class="training-status-chip"
        role="status"
        :class="statusChipClass"
      >
        {{ statusChipLabel }}
      </div>
    </section>

    <details class="training-card cluster-job mb-4">
      <summary>Freigegebenes Clustertraining mit LX-AI</summary>
      <p class="status-intro">
        Geben Sie die Freigabe für Ihren Standort ein. LuxNix bestimmt den lokalen oder entfernten
        Server, die Trainingsdaten und die Rechenleistung.
      </p>
      <form
        class="cluster-job-form"
        @submit.prevent="requestJob('status')"
      >
        <label>
          Zentrums-ID
          <input
            v-model="jobCenter"
            class="form-control"
            inputmode="numeric"
            pattern="[1-9][0-9]*"
            required
            :disabled="jobBusy"
            data-test="job-center"
          />
        </label>
        <label>
          Freigabe-UUID
          <input
            v-model.trim="jobId"
            class="form-control font-monospace"
            autocomplete="off"
            spellcheck="false"
            required
            minlength="36"
            maxlength="36"
            :disabled="jobBusy"
            data-test="job-id"
          />
        </label>
        <button
          type="submit"
          class="btn btn-outline-secondary"
          :disabled="jobBusy"
          data-test="job-status"
        >
          Status prüfen
        </button>
        <button
          type="button"
          class="btn btn-primary"
          :disabled="jobState !== 'ready'"
          data-test="job-deploy"
          @click="requestJob('deploy')"
        >
          Auftrag starten
        </button>
      </form>
      <p
        class="cluster-job-result"
        :class="{
          'text-danger': jobState === 'failed' || jobState === 'unavailable',
          'text-success': jobState === 'succeeded' || jobState === 'ready'
        }"
        role="status"
        data-test="job-result"
      >
        {{ jobLabels[jobState] }}
      </p>
    </details>

    <div class="row g-4 align-items-start">
      <div class="col-12">
        <TrainingRounds
          class="training-card"
          :runs="recentRuns"
          :current-id="currentRun?.runId"
          @inspect="selectRun"
        />
      </div>
      <div class="col-12 col-xl-7">
        <section class="training-card">
          <div class="card-header-row">
            <div>
              <h2 class="card-header-row__title">Neuer Trainingslauf</h2>
              <p class="card-header-row__description">Trainingsziel und Parameter auswählen.</p>
            </div>
            <button
              type="button"
              class="btn btn-outline-secondary btn-sm"
              :disabled="loading || submitting"
              @click="loadPage"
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

          <form
            v-else
            class="training-form"
            data-test="training-form"
            @submit.prevent="startTraining"
          >
            <div
              class="training-target-control"
              role="group"
              aria-label="Trainingsziel"
            >
              <button
                v-for="option in trainingTargetOptions"
                :key="option.value"
                type="button"
                class="training-target-button"
                :class="{ 'training-target-button-active': form.trainingTarget === option.value }"
                :disabled="runPolling"
                :aria-pressed="form.trainingTarget === option.value"
                @click="setTrainingTarget(option.value)"
              >
                <span>{{ option.label }}</span>
              </button>
            </div>

            <div
              v-if="errorMessage"
              class="alert alert-warning mb-3"
              role="alert"
            >
              {{ errorMessage }}
            </div>

            <template v-if="form.trainingTarget === 'image_multilabel'">
              <label class="training-field">
                <span>KI-Datensatz</span>
                <select
                  v-model="form.datasetId"
                  class="form-select"
                  data-test="training-dataset-select"
                  :disabled="runPolling"
                >
                  <option value="">Datensatz auswählen</option>
                  <option
                    v-for="dataset in trainingDatasetOptions"
                    :key="dataset.id"
                    :value="String(dataset.id)"
                  >
                    {{ dataset.label }} (ID: {{ dataset.id }})
                  </option>
                </select>
                <small class="text-muted mt-1">
                  Training nutzt die Annotationen, die am AI Dataset hängen. Segment-Labels werden
                  zur Laufzeit in bestehende Frames expandiert und nicht als Frame-Annotationen
                  gespeichert.
                </small>
              </label>

              <div class="training-field">
                <span>Annotationsquelle</span>
                <div
                  class="annotation-source-control"
                  role="group"
                  aria-label="Annotationsquelle"
                >
                  <button
                    v-for="option in annotationSourceOptions"
                    :key="option.value"
                    type="button"
                    class="annotation-source-button"
                    :class="{
                      'annotation-source-button-active': form.annotationSourceScope === option.value
                    }"
                    :data-test="`annotation-source-${option.value}`"
                    :disabled="runPolling"
                    :aria-pressed="form.annotationSourceScope === option.value"
                    @click="form.annotationSourceScope = option.value"
                  >
                    {{ option.label }}
                  </button>
                </div>
              </div>

              <div
                v-if="form.datasetId"
                class="dataset-summary-band"
                data-test="training-dataset-summary"
              >
                <div class="dataset-summary-heading">
                  <span>{{ selectedDataset?.label ?? 'AI Dataset' }}</span>
                  <span v-if="datasetSummaryLoading">Lade Datensatz...</span>
                  <span v-else-if="datasetSummaryReady"
                    >{{ effectiveTrainingFrameCount }} Frames in der Auswahl</span
                  >
                </div>
                <div
                  v-if="datasetSummaryError"
                  class="dataset-summary-error"
                  role="alert"
                >
                  {{ datasetSummaryError }}
                </div>
                <div
                  v-else-if="datasetSummary"
                  class="dataset-summary-grid"
                >
                  <div class="dataset-summary-grid__item">
                    <span class="dataset-summary-grid__label">Frame-Annotationen</span>
                    <strong class="dataset-summary-grid__value">{{
                      datasetSummary.summary.imageAnnotationCount
                    }}</strong>
                  </div>
                  <div class="dataset-summary-grid__item">
                    <span class="dataset-summary-grid__label">Segment-Annotationen</span>
                    <strong class="dataset-summary-grid__value">{{
                      datasetSummary.summary.videoAnnotationCount
                    }}</strong>
                  </div>
                  <div class="dataset-summary-grid__item">
                    <span class="dataset-summary-grid__label">Direkt annotiert</span>
                    <strong class="dataset-summary-grid__value">{{
                      datasetSummary.summary.annotationFrameCount
                    }}</strong>
                  </div>
                  <div class="dataset-summary-grid__item">
                    <span class="dataset-summary-grid__label">Segment-Frames</span>
                    <strong class="dataset-summary-grid__value">{{
                      datasetSummary.summary.segmentFrameCount
                    }}</strong>
                  </div>
                  <div class="dataset-summary-grid__item">
                    <span class="dataset-summary-grid__label">Zusammengeführt</span>
                    <strong class="dataset-summary-grid__value">{{
                      datasetSummary.summary.mergedFrameCount
                    }}</strong>
                  </div>
                  <div class="dataset-summary-grid__item">
                    <span class="dataset-summary-grid__label">Videos</span>
                    <strong class="dataset-summary-grid__value">{{
                      datasetSummary.summary.videoCount
                    }}</strong>
                  </div>
                  <div class="dataset-summary-grid__item">
                    <span class="dataset-summary-grid__label">Labels</span>
                    <strong class="dataset-summary-grid__value">{{
                      datasetSummary.summary.labelCount
                    }}</strong>
                  </div>
                </div>
                <div
                  v-if="datasetSummaryReady"
                  class="small mb-2"
                >
                  Die Auswahl kann unbestätigte Vorhersagen enthalten. Der Server prüft die Eignung
                  erst beim Start.
                </div>
                <div
                  v-if="selectedScopeHasNoFrames"
                  class="dataset-summary-error"
                  role="alert"
                >
                  Der ausgewählte Annotationsquelle enthält keine trainierbaren Frames.
                </div>
              </div>

              <label class="training-field">
                <span>Basismodell</span>
                <select
                  v-model="form.backboneName"
                  class="form-select"
                  data-test="training-backbone-select"
                  :disabled="runPolling"
                >
                  <option
                    v-for="option in backboneOptions"
                    :key="option.value"
                    :value="option.value"
                  >
                    {{ option.label }}
                  </option>
                </select>
                <small class="text-muted mt-1">{{ selectedBackboneDescription }}</small>
              </label>

              <label class="training-field">
                <span>Merkmalsextraktion</span>
                <select
                  v-model="form.featureMode"
                  class="form-select"
                  data-test="training-feature-mode-select"
                  :disabled="runPolling"
                >
                  <option
                    v-for="option in featureModeOptions"
                    :key="option.value"
                    :value="option.value"
                  >
                    {{ option.label }}
                  </option>
                </select>
                <small class="text-muted mt-1">{{ selectedFeatureModeDescription }}</small>
              </label>

              <div class="training-grid">
                <label class="training-field">
                  <span>Epochen</span>
                  <input
                    v-model.number="form.epochs"
                    type="number"
                    required
                    min="1"
                    class="form-control"
                    data-test="training-epochs-input"
                    :disabled="runPolling"
                  />
                </label>

                <label class="training-field">
                  <span>Batchgröße</span>
                  <input
                    v-model.number="form.batchSize"
                    type="number"
                    required
                    min="1"
                    class="form-control"
                    data-test="training-batch-size-input"
                    :disabled="runPolling"
                  />
                </label>

                <label class="training-field">
                  <span>Version des Labelsets</span>
                  <input
                    v-model.number="form.labelsetVersion"
                    type="number"
                    required
                    min="1"
                    class="form-control"
                    data-test="training-labelset-version-input"
                    :disabled="runPolling"
                  />
                </label>
              </div>

              <label class="training-field">
                <span>Checkpoint des Basismodells</span>
                <input
                  v-model="form.backboneCheckpoint"
                  type="text"
                  class="form-control"
                  data-test="training-backbone-checkpoint-input"
                  :disabled="runPolling"
                  placeholder="/absolute/path/to/checkpoint.pth"
                />
                <small class="text-muted mt-1">
                  Optional. Nur für Basismodelle mit Checkpoint-Unterstützung.
                </small>
              </label>

              <div class="form-check training-checkbox">
                <input
                  id="treat-unlabeled-as-negative"
                  v-model="form.treatUnlabeledAsNegative"
                  aria-describedby="label-policy"
                  class="form-check-input"
                  type="checkbox"
                  :disabled="runPolling"
                />
                <label
                  class="form-check-label"
                  for="treat-unlabeled-as-negative"
                >
                  Fehlende Labels als negativ werten
                </label>
                <p
                  id="label-policy"
                  role="status"
                  class="mb-0 small"
                  :class="{ 'text-danger': form.treatUnlabeledAsNegative }"
                >
                  {{
                    form.treatUnlabeledAsNegative
                      ? 'Achtung: Auch ungeprüfte Befunde zählen als negativ. Das kann das Training verzerren.'
                      : 'Fehlende Labels werden beim Training ignoriert.'
                  }}
                </p>
              </div>
            </template>

            <template v-else>
              <label class="training-field">
                <span>YOLO Dataset YAML</span>
                <input
                  v-model="form.datasetYaml"
                  type="text"
                  class="form-control"
                  data-test="phi-dataset-yaml-input"
                  :disabled="runPolling"
                  placeholder="/absolute/path/to/dataset.yaml"
                />
              </label>

              <label class="training-field">
                <span>Basismodell</span>
                <select
                  v-model="form.baseModel"
                  class="form-select"
                  data-test="phi-base-model-select"
                  :disabled="runPolling"
                >
                  <option
                    v-for="option in phiBaseModelOptions"
                    :key="option.value"
                    :value="option.value"
                  >
                    {{ option.label }}
                  </option>
                </select>
                <small class="text-muted mt-1">{{ selectedPhiBaseModelDescription }}</small>
              </label>

              <div class="training-grid">
                <label class="training-field">
                  <span>Epochen</span>
                  <input
                    v-model.number="form.epochs"
                    type="number"
                    required
                    min="1"
                    class="form-control"
                    data-test="phi-epochs-input"
                    :disabled="runPolling"
                  />
                </label>

                <label class="training-field">
                  <span>Batchgröße</span>
                  <input
                    v-model.number="form.batchSize"
                    type="number"
                    required
                    min="1"
                    class="form-control"
                    data-test="phi-batch-size-input"
                    :disabled="runPolling"
                  />
                </label>

                <label class="training-field">
                  <span>Eingabegröße</span>
                  <input
                    v-model.number="form.inputSize"
                    type="number"
                    min="32"
                    step="32"
                    class="form-control"
                    data-test="phi-input-size-input"
                    :disabled="runPolling"
                  />
                </label>
              </div>

              <div class="training-grid">
                <label class="training-field">
                  <span>Gerät</span>
                  <input
                    v-model="form.device"
                    type="text"
                    class="form-control"
                    data-test="phi-device-input"
                    :disabled="runPolling"
                    placeholder="auto"
                  />
                </label>

                <label class="training-field">
                  <span>Arbeitsprozesse</span>
                  <input
                    v-model.number="form.workers"
                    type="number"
                    min="0"
                    class="form-control"
                    data-test="phi-workers-input"
                    :disabled="runPolling"
                  />
                </label>

                <label class="training-field">
                  <span>Patience</span>
                  <input
                    v-model.number="form.patience"
                    type="number"
                    min="0"
                    class="form-control"
                    data-test="phi-patience-input"
                    :disabled="runPolling"
                  />
                </label>
              </div>

              <div class="training-grid">
                <label class="training-field">
                  <span>Konfidenz</span>
                  <input
                    v-model.number="form.confidenceThreshold"
                    type="number"
                    min="0"
                    max="1"
                    step="0.01"
                    class="form-control"
                    data-test="phi-confidence-input"
                    :disabled="runPolling"
                  />
                </label>

                <label class="training-field">
                  <span>NMS Threshold</span>
                  <input
                    v-model.number="form.nmsThreshold"
                    type="number"
                    min="0"
                    max="1"
                    step="0.01"
                    class="form-control"
                    data-test="phi-nms-input"
                    :disabled="runPolling"
                  />
                </label>

                <label class="training-field">
                  <span>Klassen-IDs</span>
                  <input
                    v-model="form.classIds"
                    type="text"
                    class="form-control"
                    data-test="phi-class-ids-input"
                    :disabled="runPolling"
                    placeholder="0,1"
                  />
                </label>
              </div>

              <label class="training-field">
                <span>Ausgabeverzeichnis</span>
                <input
                  v-model="form.outputDir"
                  type="text"
                  class="form-control"
                  data-test="phi-output-dir-input"
                  :disabled="runPolling"
                  placeholder="/absolute/path/to/runs"
                />
              </label>

              <label class="training-field">
                <span>Laufname</span>
                <input
                  v-model="form.runName"
                  type="text"
                  class="form-control"
                  data-test="phi-run-name-input"
                  :disabled="runPolling"
                  placeholder="phi-detector-v1"
                />
              </label>

              <div class="form-check training-checkbox">
                <input
                  id="phi-export-onnx"
                  v-model="form.exportOnnx"
                  class="form-check-input"
                  type="checkbox"
                  data-test="phi-export-onnx-checkbox"
                  :disabled="runPolling"
                />
                <label
                  class="form-check-label"
                  for="phi-export-onnx"
                >
                  ONNX für lx-anonymizer exportieren
                </label>
              </div>
            </template>

            <div class="actions-row">
              <button
                type="submit"
                class="btn btn-primary"
                data-test="start-training-run"
                :disabled="runPolling || !canStartTraining"
              >
                {{ startTrainingLabel }}
              </button>
            </div>
          </form>

          <div
            v-if="recentRuns.length"
            class="recent-runs"
            data-test="training-runs-list"
          >
            <div class="recent-runs-header">
              <h3 class="recent-runs-header__title">Letzte Trainingsläufe</h3>
              <span class="recent-runs-header__label">{{ recentRuns.length }} gespeichert</span>
            </div>
            <div class="recent-runs-table">
              <button
                v-for="run in recentRuns"
                :key="run.runId"
                type="button"
                class="recent-run-row"
                :class="{ 'recent-run-row-active': currentRun?.runId === run.runId }"
                :aria-pressed="currentRun?.runId === run.runId"
                @click="selectRun(run)"
              >
                <span class="recent-run-row__label">{{ runDatasetLabel(run) }}</span>
                <span class="recent-run-row__label">{{ runStatusLabel(run.status) }}</span>
                <span class="recent-run-row__label">{{ formatTimestamp(run.createdAt) }}</span>
              </button>
            </div>
          </div>
        </section>
      </div>

      <div class="col-12 col-xl-5">
        <div
          v-if="monitoringError"
          class="alert alert-warning"
          role="alert"
        >
          {{ monitoringError }}
        </div>
        <TrainingEvaluation
          v-if="
            currentRun?.status === 'completed' &&
            currentRun.trainingTarget !== 'phi_region_detector'
          "
          :key="currentRun.runId"
          :result="currentRun.result"
          :dataset="runDatasetLabel(currentRun)"
          :epochs="currentRun.epochs"
          :run-id="currentRun.runId"
        />
        <aside class="training-card training-card-contrast">
          <h2 class="training-card-contrast__title">Ausgewählter Lauf</h2>
          <p class="status-intro">Gespeicherte Angaben zum Trainingslauf</p>

          <dl
            v-if="currentRun"
            class="training-summary"
          >
            <div class="training-summary__item">
              <dt class="training-summary__term">Lauf-ID</dt>
              <dd class="training-summary__value">{{ currentRun.runId }}</dd>
            </div>
            <div class="training-summary__item">
              <dt class="training-summary__term">Trainingsziel</dt>
              <dd class="training-summary__value">
                {{ trainingTargetLabel(currentRun.trainingTarget) }}
              </dd>
            </div>
            <div class="training-summary__item">
              <dt class="training-summary__term">Status</dt>
              <dd class="training-summary__value">{{ runStatusLabel(currentRun.status) }}</dd>
            </div>
            <div class="training-summary__item">
              <dt class="training-summary__term">Datensatz</dt>
              <dd class="training-summary__value">{{ runDatasetLabel(currentRun) }}</dd>
            </div>
            <div
              v-if="currentRun.trainingTarget !== 'phi_region_detector'"
              class="training-summary__item"
            >
              <dt class="training-summary__term">Annotationsquelle</dt>
              <dd class="training-summary__value">
                {{
                  currentRun.annotationSourceScope
                    ? annotationSourceLabel(currentRun.annotationSourceScope)
                    : 'Nicht dokumentiert'
                }}
              </dd>
            </div>
            <div
              v-if="currentRun.trainingTarget !== 'phi_region_detector'"
              class="training-summary__item"
            >
              <dt class="training-summary__term">Fehlende Labels</dt>
              <dd class="training-summary__value">
                {{
                  currentRun.treatUnlabeledAsNegative === true
                    ? 'Als negativ gewertet'
                    : currentRun.treatUnlabeledAsNegative === false
                      ? 'Ignoriert'
                      : 'Nicht dokumentiert'
                }}
              </dd>
            </div>
            <div class="training-summary__item">
              <dt class="training-summary__term">Backbone</dt>
              <dd class="training-summary__value">{{ currentRun.backboneName }}</dd>
            </div>
            <div class="training-summary__item">
              <dt class="training-summary__term">Merkmalsextraktion</dt>
              <dd class="training-summary__value">{{ currentRun.featureMode }}</dd>
            </div>
            <div class="training-summary__item">
              <dt class="training-summary__term">Erstellt</dt>
              <dd class="training-summary__value">{{ formatTimestamp(currentRun.createdAt) }}</dd>
            </div>
            <div
              v-if="currentRun.finishedAt"
              class="training-summary__item"
            >
              <dt class="training-summary__term">Beendet</dt>
              <dd class="training-summary__value">{{ formatTimestamp(currentRun.finishedAt) }}</dd>
            </div>
            <div
              v-if="currentRun.result?.modelPath"
              class="training-summary__item"
            >
              <dt class="training-summary__term">Modellpfad</dt>
              <dd class="training-summary__value">{{ currentRun.result.modelPath }}</dd>
            </div>
            <div
              v-if="currentRun.result?.metaPath"
              class="training-summary__item"
            >
              <dt class="training-summary__term">Metadatenpfad</dt>
              <dd class="training-summary__value">{{ currentRun.result.metaPath }}</dd>
            </div>
            <div
              v-for="[label, path] in artifactEntries"
              :key="label"
              class="training-summary__item"
            >
              <dt class="training-summary__term">{{ artifactLabel(label) }}</dt>
              <dd class="training-summary__value">{{ path }}</dd>
            </div>
          </dl>
          <p
            v-else
            class="mb-0"
          >
            Noch kein Training gestartet.
          </p>

          <div
            v-if="runErrorMessage"
            class="alert alert-danger mt-3 mb-0"
            role="alert"
          >
            {{ runErrorMessage }}
          </div>
        </aside>

        <aside class="training-card mt-4">
          <div class="card-header-row">
            <div>
              <h2 class="card-header-row__title">Protokoll</h2>
              <p class="card-header-row__description">Ausgabe des ausgewählten Laufs.</p>
            </div>
          </div>
          <details class="training-log-details">
            <summary class="training-log-details__disclosure">Ausgabe anzeigen</summary>
            <pre
              class="training-log"
              data-test="training-run-log"
              >{{ runOutputLog }}</pre>
          </details>
        </aside>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  fetchAiDatasetFrameBucketDistribution,
  type AiDatasetFrameBucketDistribution
} from '@/api/aiDatasetApi'
import {
  createModelTrainingRun,
  requestTrainingJob,
  type JobAction,
  type JobState,
  fetchModelTrainingOptions,
  fetchModelTrainingRun,
  fetchModelTrainingRuns,
  type AnnotationSourceScope,
  type PhiRegionDetectorTrainingDefaults,
  type ModelTrainingDatasetOption,
  type ModelTrainingOption,
  type ModelTrainingOptionsResponse,
  type ModelTrainingRunPayload,
  type ModelTrainingRunRecord
} from '@/api/modelTrainingApi'
import { useToastStore } from '@/stores/toastStore'
import TrainingRounds from '@/components/TrainingRounds.vue'
import TrainingEvaluation from '@/components/TrainingEvaluation.vue'
import { usePolling } from '@/composables/usePolling'
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { createRuntimeLogger } from '@/utils/runtimeLogger'

type JobDisplayState = JobState | 'idle' | 'checking' | 'submitting' | 'unavailable'
const jobLabels: Record<JobDisplayState, string> = {
  idle: 'Prüfen Sie vor dem Start die Freigabe.',
  checking: 'Freigabe wird geprüft …',
  submitting: 'Auftrag wird übermittelt …',
  unavailable: 'Status unbekannt. Prüfen Sie die Freigabe und den Status vor einem erneuten Start.',
  ready: 'Freigabe bestätigt. Sie können das Training starten.',
  pending: 'Auftrag eingeplant. Die Ressourcen werden bereitgestellt.',
  running: 'Training läuft.',
  succeeded: 'Training abgeschlossen.',
  failed: 'Training fehlgeschlagen. Bitte wenden Sie sich an den Betrieb.'
}
const jobCenter = ref('')
const jobId = ref('')
const jobState = ref<JobDisplayState>('idle')
const jobBusy = computed(() => jobState.value === 'checking' || jobState.value === 'submitting')

watch(
  [jobCenter, jobId],
  () => {
    jobState.value = 'idle'
  },
  { flush: 'sync' }
)

async function requestJob(action: JobAction) {
  if (jobBusy.value || (action === 'deploy' && jobState.value !== 'ready')) return
  const center = jobCenter.value
  const id = jobId.value
  jobState.value = action === 'deploy' ? 'submitting' : 'checking'
  try {
    const state = await requestTrainingJob(Number(center), id, action)
    if (center === jobCenter.value && id === jobId.value) jobState.value = state
  } catch {
    if (center === jobCenter.value && id === jobId.value) jobState.value = 'unavailable'
  }
}

const toast = useToastStore()
const logger = createRuntimeLogger('model-training')

const loading = ref(true)
const submitting = ref(false)
const monitoringError = ref('')
const optionsReady = ref(false)
let generation = 0
const errorMessage = ref('')
const runErrorMessage = ref('')
const currentRun = ref<ModelTrainingRunRecord | null>(null)
const recentRuns = ref<ModelTrainingRunRecord[]>([])
const trainingTargetOptions = ref<ModelTrainingOption[]>([])
const datasetOptions = ref<ModelTrainingDatasetOption[]>([])
const backboneOptions = ref<ModelTrainingOption[]>([])
const featureModeOptions = ref<ModelTrainingOption[]>([])
const phiBaseModelOptions = ref<ModelTrainingOption[]>([])
const imageDefaults = ref<ModelTrainingOptionsResponse['defaults'] | null>(null)
const phiDefaults = ref<PhiRegionDetectorTrainingDefaults | null>(null)
const runPolling = computed(() => submitting.value || recentRuns.value.some(isRunActive))
const datasetSummary = ref<AiDatasetFrameBucketDistribution | null>(null)
const datasetSummaryLoading = ref(false)
const datasetSummaryError = ref('')
let datasetSummaryRequestId = 0

const annotationSourceOptions: Array<{
  value: AnnotationSourceScope
  label: string
}> = [
  { value: 'all', label: 'Alle' },
  { value: 'frame_only', label: 'Nur Frames' },
  { value: 'segment_only', label: 'Nur Segmente' }
]

function defaultAnnotationSourceScope(): AnnotationSourceScope {
  return 'all'
}

const form = reactive({
  trainingTarget: 'image_multilabel',
  annotationSourceScope: defaultAnnotationSourceScope(),
  datasetId: '',
  datasetYaml: '',
  outputDir: '',
  baseModel: 'yolov8n.pt',
  runName: '',
  backboneName: 'gastro_rn50',
  featureMode: 'freeze_backbone',
  epochs: 10,
  batchSize: 32,
  inputSize: 640,
  device: 'auto',
  workers: 4,
  patience: 25,
  exportOnnx: true,
  confidenceThreshold: 0.35,
  nmsThreshold: 0.45,
  classIds: '',
  labelsetVersion: 2,
  backboneCheckpoint: '',
  treatUnlabeledAsNegative: false
})

const startTrainingLabel = computed(() =>
  runPolling.value ? 'Training läuft…' : 'Training starten'
)

const selectedBackboneDescription = computed(
  () =>
    backboneOptions.value.find((option) => option.value === form.backboneName)?.description ?? ''
)

const selectedFeatureModeDescription = computed(
  () =>
    featureModeOptions.value.find((option) => option.value === form.featureMode)?.description ?? ''
)

const selectedPhiBaseModelDescription = computed(
  () =>
    phiBaseModelOptions.value.find((option) => option.value === form.baseModel)?.description ?? ''
)

function isImageMultilabelDataset(dataset: ModelTrainingDatasetOption): boolean {
  return (
    dataset.datasetType === 'image' && dataset.aiModelType === 'image_multilabel_classification'
  )
}

const trainingDatasetOptions = computed(() => datasetOptions.value.filter(isImageMultilabelDataset))

const selectedDataset = computed(
  () =>
    trainingDatasetOptions.value.find((dataset) => String(dataset.id) === form.datasetId) ?? null
)

const scopeFrameCounts = computed(() => ({
  all: datasetSummary.value?.summary.mergedFrameCount ?? 0,
  frame_only: datasetSummary.value?.summary.annotationFrameCount ?? 0,
  segment_only: datasetSummary.value?.summary.segmentFrameCount ?? 0
}))
const effectiveTrainingFrameCount = computed(
  () => scopeFrameCounts.value[form.annotationSourceScope]
)
const datasetSummaryReady = computed(() =>
  Boolean(
    form.datasetId &&
    datasetSummary.value &&
    !datasetSummaryLoading.value &&
    !datasetSummaryError.value
  )
)
const selectedScopeHasNoFrames = computed(
  () => datasetSummaryReady.value && effectiveTrainingFrameCount.value === 0
)
const imageTrainingReady = computed(
  () => datasetSummaryReady.value && effectiveTrainingFrameCount.value > 0
)
const canStartTraining = computed(
  () =>
    optionsReady.value &&
    (form.trainingTarget === 'phi_region_detector'
      ? Boolean(form.datasetYaml.trim())
      : imageTrainingReady.value)
)

const statusChipLabel = computed(() => {
  if (!currentRun.value) {
    return loading.value ? 'Lade Optionen' : optionsReady.value ? 'Bereit' : 'Laden fehlgeschlagen'
  }
  return runStatusLabel(currentRun.value.status)
})

const statusChipClass = computed(() => {
  return {
    'training-status-running':
      currentRun.value?.status === 'queued' || currentRun.value?.status === 'running',
    'training-status-success': currentRun.value?.status === 'completed',
    'training-status-failed':
      currentRun.value?.status === 'failed' || currentRun.value?.status === 'lost'
  }
})

const artifactEntries = computed(() => {
  const entries = Object.entries(currentRun.value?.artifactPaths ?? {})
  return entries.filter(([key]) => {
    return (
      !['model_path', 'meta_path', 'modelPath', 'metaPath'].includes(key) ||
      !currentRun.value?.result
    )
  })
})

const runOutputLog = computed(() => {
  const output = [currentRun.value?.stdout, currentRun.value?.stderr]
    .filter((value) => value && value.trim())
    .join('\n')
  return output || 'Noch keine Ausgabe.'
})

function isRunActive(run: ModelTrainingRunRecord): boolean {
  return run.status === 'queued' || run.status === 'running'
}

function runStatusLabel(status: ModelTrainingRunRecord['status']): string {
  if (status === 'queued') {
    return 'In Warteschlange'
  }
  if (status === 'running') {
    return 'Training läuft'
  }
  if (status === 'completed') {
    return 'Training abgeschlossen'
  }
  if (status === 'lost') {
    return 'Ergebnis verloren'
  }
  return 'Training fehlgeschlagen'
}

function trainingTargetLabel(target: ModelTrainingRunRecord['trainingTarget']): string {
  if (target === 'phi_region_detector') {
    return 'PHI Region Detector'
  }
  return 'Image Multilabel Model'
}

function annotationSourceLabel(scope: AnnotationSourceScope): string {
  if (scope === 'frame_only') {
    return 'Nur Frames'
  }
  if (scope === 'segment_only') {
    return 'Nur Segmente'
  }
  return 'Alle'
}

function runDatasetLabel(run: ModelTrainingRunRecord): string {
  if (run.datasetName) {
    return run.datasetName
  }
  if (run.datasetId) {
    return `ID ${String(run.datasetId)}`
  }
  return 'Externer Datensatz'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function fieldErrorMessage(error: unknown, fallback: string): string {
  const errors = fieldErrors(error)
  if (!errors) return fallback
  const messages = collectFieldErrorMessages(errors)
  return messages.length ? messages.join(' ') : fallback
}

function fieldErrors(error: unknown): Record<string, unknown> | null {
  if (!isRecord(error)) return null
  if (!isRecord(error.response)) return null
  if (!isRecord(error.response.data)) return null
  return isRecord(error.response.data.errors) ? error.response.data.errors : null
}

function collectFieldErrorMessages(errors: Record<string, unknown>): string[] {
  const messages: string[] = []
  for (const value of Object.values(errors)) {
    const entries: unknown[] = Array.isArray(value) ? Array.from<unknown>(value) : [value]
    for (const entry of entries) {
      if (typeof entry === 'string' && entry.trim().length > 0) {
        messages.push(entry)
      }
    }
  }
  return messages
}

function artifactLabel(key: string): string {
  return key
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (match) => match.toUpperCase())
}

function applyDefaults(): void {
  const preferredDataset =
    trainingDatasetOptions.value.find((dataset) => dataset.isActive) ??
    trainingDatasetOptions.value.at(0)
  const currentDatasetIsTrainable = trainingDatasetOptions.value.some(
    (dataset) => String(dataset.id) === form.datasetId
  )
  if (!currentDatasetIsTrainable) {
    form.datasetId = preferredDataset ? String(preferredDataset.id) : ''
  }
}

async function loadDatasetSummary(datasetId: string): Promise<void> {
  const requestId = ++datasetSummaryRequestId
  datasetSummary.value = null
  datasetSummaryError.value = ''
  if (!datasetId) {
    datasetSummaryLoading.value = false
    return
  }

  datasetSummaryLoading.value = true
  try {
    const summary = await fetchAiDatasetFrameBucketDistribution(datasetId)
    if (requestId === datasetSummaryRequestId) {
      if (String(summary.datasetId) !== datasetId) throw new Error('Unexpected dataset identifier')
      datasetSummary.value = summary
    }
  } catch (error) {
    logger.error('dataset-summary-load-failed', error)
    if (requestId === datasetSummaryRequestId) {
      datasetSummaryError.value = 'Die Datensatz-Zusammenfassung konnte nicht geladen werden.'
    }
  } finally {
    if (requestId === datasetSummaryRequestId) {
      datasetSummaryLoading.value = false
    }
  }
}

function applyImageTrainingDefaults(defaults: ModelTrainingOptionsResponse['defaults']): void {
  form.backboneName = defaults.backboneName
  form.featureMode = defaults.featureMode
  form.epochs = defaults.epochs
  form.batchSize = defaults.batchSize
  form.labelsetVersion = defaults.labelsetVersion
  form.backboneCheckpoint = defaults.backboneCheckpoint ?? ''
  form.treatUnlabeledAsNegative = false
}

function applyPhiDefaults(
  defaults: PhiRegionDetectorTrainingDefaults,
  includeShared = false
): void {
  form.datasetYaml = defaults.datasetYaml
  form.outputDir = defaults.outputDir
  form.baseModel = defaults.baseModel
  form.runName = defaults.runName
  if (includeShared) {
    form.epochs = defaults.epochs
    form.batchSize = defaults.batchSize
  }
  form.inputSize = defaults.inputSize
  form.device = defaults.device
  form.workers = defaults.workers
  form.patience = defaults.patience
  form.exportOnnx = defaults.exportOnnx
  form.confidenceThreshold = defaults.confidenceThreshold
  form.nmsThreshold = defaults.nmsThreshold
  form.classIds = defaults.classIds
}

function setTrainingTarget(value: string): void {
  if (value === 'image_multilabel' || value === 'phi_region_detector') {
    form.trainingTarget = value
    errorMessage.value = ''
    if (value === 'phi_region_detector' && phiDefaults.value) {
      applyPhiDefaults(phiDefaults.value, true)
    } else if (value === 'image_multilabel' && imageDefaults.value) {
      applyImageTrainingDefaults(imageDefaults.value)
    }
  }
}

async function loadPage(): Promise<void> {
  loading.value = true
  errorMessage.value = ''
  runErrorMessage.value = ''
  const request = ++generation
  optionsReady.value = false
  try {
    const [options, runs] = await Promise.all([
      fetchModelTrainingOptions(),
      fetchModelTrainingRuns()
    ])
    if (request !== generation) return
    monitoringError.value = ''
    applyLoadedOptions(options)
    optionsReady.value = true
    applyLoadedRuns(runs)
  } catch (error) {
    logger.error('page-load-failed', error)
    errorMessage.value =
      'Die Trainingsoptionen oder gespeicherten Läufe konnten nicht geladen werden.'
  } finally {
    loading.value = false
  }
}

function applyLoadedOptions(options: ModelTrainingOptionsResponse): void {
  trainingTargetOptions.value = options.trainingTargets
  datasetOptions.value = options.aiDatasets
  backboneOptions.value = options.backbones
  featureModeOptions.value = options.featureModes
  phiBaseModelOptions.value = options.phiRegionDetector.baseModels
  imageDefaults.value = options.defaults
  phiDefaults.value = options.phiRegionDetector.defaults
  applyImageTrainingDefaults(options.defaults)
  const previousDataset = form.datasetId
  applyDefaults()
  if (form.datasetId === previousDataset && form.trainingTarget === 'image_multilabel') {
    void loadDatasetSummary(form.datasetId)
  }
  applyPhiDefaults(options.phiRegionDetector.defaults)
}

function loadedRunError(run: ModelTrainingRunRecord | null): string {
  if (!run) return ''
  if (run.status !== 'failed' && run.status !== 'lost') return ''
  return run.error || 'Training fehlgeschlagen.'
}

function applyLoadedRuns(runs: ModelTrainingRunRecord[]): void {
  recentRuns.value = runs
  const selected = runs.find((run) => run.runId === currentRun.value?.runId)
  currentRun.value = selected ?? runs.find(isRunActive) ?? runs.at(0) ?? null
  runErrorMessage.value = loadedRunError(currentRun.value)
}

async function refreshRun(runId: string): Promise<void> {
  const request = generation
  try {
    const run = await fetchModelTrainingRun(runId)
    if (request !== generation) return
    if (run.runId !== runId) throw new Error('Unexpected training run identifier')
    monitoringError.value = ''
    recentRuns.value = recentRuns.value.map((entry) => (entry.runId === runId ? run : entry))
    if (currentRun.value?.runId === runId) selectRun(run)
    if (run.status === 'completed') toast.success({ text: 'Training abgeschlossen.' })
    if (run.status === 'failed' || run.status === 'lost')
      toast.error({ text: runStatusLabel(run.status) })
  } catch (error) {
    if (request !== generation) return
    logger.error('run-refresh-failed', error)
    monitoringError.value =
      'Trainingsstatus nicht aktuell. Die Abfrage wird automatisch wiederholt.'
  }
}

function selectRun(run: ModelTrainingRunRecord): void {
  currentRun.value = run
  runErrorMessage.value = loadedRunError(run)
}

function trainingPayload(): ModelTrainingRunPayload {
  return form.trainingTarget === 'phi_region_detector'
    ? {
        trainingTarget: form.trainingTarget,
        datasetYaml: form.datasetYaml.trim(),
        outputDir: form.outputDir.trim(),
        baseModel: form.baseModel,
        runName: form.runName.trim() || null,
        epochs: form.epochs,
        batchSize: form.batchSize,
        inputSize: form.inputSize,
        device: form.device.trim() || 'auto',
        workers: form.workers,
        patience: form.patience,
        exportOnnx: form.exportOnnx,
        confidenceThreshold: form.confidenceThreshold,
        nmsThreshold: form.nmsThreshold,
        classIds: form.classIds.trim()
      }
    : {
        datasetId: Number(form.datasetId),
        annotationSourceScope: form.annotationSourceScope,
        backboneName: form.backboneName,
        featureMode: form.featureMode,
        epochs: form.epochs,
        batchSize: form.batchSize,
        labelsetVersion: form.labelsetVersion,
        treatUnlabeledAsNegative: form.treatUnlabeledAsNegative,
        backboneCheckpoint: form.backboneCheckpoint.trim() || null
      }
}

async function startTraining(): Promise<void> {
  if (loading.value || runPolling.value || !canStartTraining.value) return
  submitting.value = true
  const request = generation
  runErrorMessage.value = ''
  errorMessage.value = ''

  try {
    const run = await createModelTrainingRun(trainingPayload())

    if (request !== generation) return
    selectRun(run)
    recentRuns.value = [run, ...recentRuns.value.filter((entry) => entry.runId !== run.runId)]
    toast.success({ text: 'Training gestartet.' })
    if (isRunActive(run)) await refreshRun(run.runId)
  } catch (error) {
    logger.error('run-start-failed', error)
    const message = fieldErrorMessage(error, 'Der Trainingslauf konnte nicht gestartet werden.')
    errorMessage.value = message
    toast.error({ text: message })
  } finally {
    submitting.value = false
  }
}

function formatTimestamp(value: string | null): string {
  if (!value) {
    return 'n/a'
  }
  return new Intl.DateTimeFormat('de-DE', {
    dateStyle: 'medium',
    timeStyle: 'short'
  }).format(new Date(value))
}

watch([() => form.datasetId, () => form.trainingTarget], () => {
  void loadDatasetSummary(form.trainingTarget === 'image_multilabel' ? form.datasetId : '')
})
watch([() => form.datasetId, () => form.annotationSourceScope, () => form.labelsetVersion], () => {
  form.treatUnlabeledAsNegative = false
})

usePolling({
  intervalMs: 2000,
  initialTask: loadPage,
  task: async () => {
    const active = recentRuns.value.find(isRunActive)
    if (active && !submitting.value && !loading.value) await refreshRun(active.runId)
  },
  onError: (error) => {
    logger.error('monitoring-failed', error)
  }
})

onBeforeUnmount(() => {
  generation++
  datasetSummaryRequestId++
})
</script>

<style scoped>
.training-page {
  color: #17324d;
}

.training-hero {
  display: flex;
  justify-content: space-between;
  gap: 1rem;
  align-items: flex-start;
  margin-bottom: 1.5rem;
}

.training-eyebrow {
  text-transform: uppercase;
  letter-spacing: 0.12em;
  font-size: 0.75rem;
  font-weight: 700;
  color: #2f6f94;
  margin-bottom: 0.35rem;
}

.training-title {
  margin: 0;
  font-size: clamp(1.8rem, 3vw, 2.4rem);
  font-weight: 700;
}

.training-intro {
  margin-top: 0.75rem;
  max-width: 50rem;
  color: #587086;
}

.training-status-chip {
  border-radius: 999px;
  padding: 0.65rem 1rem;
  background: #edf3f7;
  color: #17324d;
  font-weight: 600;
}

.training-status-running {
  background: #fff3cd;
  color: #7a5a00;
}

.training-status-success {
  background: #d7f5e5;
  color: #176c49;
}

.training-status-failed {
  background: #f9d7d7;
  color: #8f2020;
}

.training-card {
  background: linear-gradient(180deg, #ffffff 0%, #f5f8fb 100%);
  border-radius: 1.25rem;
  padding: 1.5rem;
  box-shadow: 0 20px 55px rgba(16, 38, 58, 0.08);
  border: 1px solid rgba(47, 111, 148, 0.12);
}

.cluster-job summary {
  color: #17324d;
  font-weight: 700;
  cursor: pointer;
}

.cluster-job-form {
  display: grid;
  grid-template-columns: 9rem minmax(0, 1fr) auto auto;
  align-items: end;
  gap: 1rem;
  margin-top: 1rem;
}

.cluster-job-form :is(label, button) {
  margin: 0;
}

.cluster-job-result {
  margin: 0.75rem 0 0;
  font-size: 0.9rem;
}

@media (max-width: 62rem) {
  .cluster-job-form {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .cluster-job-form label {
    grid-column: 1 / -1;
  }
}

.training-card-contrast {
  background: linear-gradient(180deg, #17324d 0%, #224f71 100%);
  color: #f7fbff;
}

.card-header-row {
  display: flex;
  justify-content: space-between;
  gap: 1rem;
  align-items: flex-start;
  margin-bottom: 1.25rem;
}

.card-header-row .card-header-row__title,
.training-card-contrast .training-card-contrast__title {
  margin: 0;
}

.card-header-row .card-header-row__description,
.status-intro {
  margin: 0.35rem 0 0;
  color: #6c8092;
}

.training-card-contrast .status-intro {
  color: rgba(247, 251, 255, 0.72);
}

.training-form {
  display: grid;
  gap: 1rem;
}

.training-target-control {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
  gap: 0.75rem;
}

.training-target-button {
  border: 1px solid rgba(47, 111, 148, 0.2);
  border-radius: 0.5rem;
  background: #fff;
  color: #17324d;
  padding: 0.8rem 0.9rem;
  font-weight: 700;
  text-align: left;
}

.training-target-button-active {
  border-color: #2f6f94;
  background: #eef7fb;
  color: #1d587a;
}

.training-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
  gap: 1rem;
}

.training-field {
  display: grid;
  gap: 0.45rem;
  font-weight: 600;
}

.annotation-source-control {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  border: 1px solid rgba(47, 111, 148, 0.22);
  border-radius: 0.5rem;
  overflow: hidden;
}

.annotation-source-button {
  min-height: 2.5rem;
  border: 0;
  border-right: 1px solid rgba(47, 111, 148, 0.18);
  background: #fff;
  color: #17324d;
  font-weight: 700;
}

.annotation-source-button:last-child {
  border-right: 0;
}

.annotation-source-button-active {
  background: #eef7fb;
  color: #1d587a;
}

.dataset-summary-band {
  display: grid;
  gap: 0.85rem;
  padding: 1rem 0;
  border-top: 1px solid rgba(47, 111, 148, 0.16);
  border-bottom: 1px solid rgba(47, 111, 148, 0.16);
}

.dataset-summary-heading {
  display: flex;
  justify-content: space-between;
  gap: 1rem;
  color: #17324d;
  font-weight: 700;
}

.dataset-summary-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(8.5rem, 1fr));
  gap: 0.75rem;
}

.dataset-summary-grid .dataset-summary-grid__item {
  display: grid;
  gap: 0.2rem;
}

.dataset-summary-grid .dataset-summary-grid__label {
  color: #6c8092;
  font-size: 0.82rem;
}

.dataset-summary-grid .dataset-summary-grid__value {
  color: #17324d;
}

.dataset-summary-error {
  color: #8f2020;
  font-weight: 600;
}

.training-checkbox {
  margin-top: 0.25rem;
}

.actions-row {
  display: flex;
  justify-content: flex-start;
  margin-top: 0.5rem;
}

.recent-runs {
  margin-top: 1.5rem;
  border-top: 1px solid rgba(47, 111, 148, 0.16);
  padding-top: 1.25rem;
}

.recent-runs-header {
  display: flex;
  justify-content: space-between;
  gap: 1rem;
  align-items: baseline;
  margin-bottom: 0.75rem;
}

.recent-runs-header .recent-runs-header__title {
  margin: 0;
  font-size: 1rem;
}

.recent-runs-header .recent-runs-header__label {
  color: #6c8092;
  font-size: 0.85rem;
}

.recent-runs-table {
  display: grid;
  gap: 0.5rem;
}

.recent-run-row {
  display: grid;
  grid-template-columns: minmax(0, 1.4fr) minmax(8rem, 0.8fr) minmax(9rem, 0.8fr);
  gap: 0.75rem;
  align-items: center;
  width: 100%;
  border: 1px solid rgba(47, 111, 148, 0.14);
  border-radius: 0.5rem;
  background: #fff;
  color: #17324d;
  padding: 0.65rem 0.75rem;
  text-align: left;
}

.recent-run-row .recent-run-row__label {
  min-width: 0;
  overflow-wrap: anywhere;
}

.recent-run-row-active {
  border-color: #2f6f94;
  background: #eef7fb;
}

.training-summary {
  display: grid;
  gap: 0.9rem;
  margin: 0;
}

.training-summary .training-summary__item {
  display: grid;
  gap: 0.2rem;
}

.training-summary .training-summary__term {
  font-size: 0.78rem;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  opacity: 0.72;
}

.training-summary .training-summary__value {
  margin: 0;
  font-weight: 600;
  word-break: break-word;
}

.training-log {
  margin: 0;
  min-height: 18rem;
  max-height: 30rem;
  overflow: auto;
  border-radius: 1rem;
  padding: 1rem;
  background: #0f2030;
  color: #d8f1ff;
  font-size: 0.85rem;
  line-height: 1.5;
  white-space: pre-wrap;
}

.training-log-details .training-log-details__disclosure {
  cursor: pointer;
  font-weight: 600;
  margin-bottom: 0.75rem;
}

.loading-state {
  display: grid;
  gap: 0.85rem;
}

.skeleton-line {
  height: 0.95rem;
  border-radius: 999px;
  background: linear-gradient(90deg, #e7eef4 0%, #dce7ef 50%, #e7eef4 100%);
}

.skeleton-line-short {
  width: 65%;
}

@media (max-width: 767px) {
  .training-hero {
    flex-direction: column;
  }

  .recent-run-row {
    grid-template-columns: 1fr;
  }

  .annotation-source-control {
    grid-template-columns: 1fr;
  }

  .annotation-source-button {
    border-right: 0;
    border-bottom: 1px solid rgba(47, 111, 148, 0.18);
  }

  .annotation-source-button:last-child {
    border-bottom: 0;
  }
}
</style>
