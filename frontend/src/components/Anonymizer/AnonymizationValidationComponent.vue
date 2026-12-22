<template>
  <div class="container-fluid py-4">
    <HubRecoveryReturnLink />
    <div v-if="vocabulary.error" class="alert alert-danger" role="alert">
      {{ vocabulary.error }}
      <button type="button" class="btn btn-link" @click="vocabulary.load()">Erneut versuchen</button>
    </div>
    <div class="card">
      <div class="card-header pb-0">
        <h4 class="mb-0">Anonymisierungsvalidierung und Annotationen</h4>
      </div>
      <div class="card-body">
        <!-- Loading / Error States -->
        <div
          v-if="anonymizationStore.loading"
          class="text-center py-5"
        >
          <div
            class="spinner-border text-primary"
            role="status"
          >
            <span class="visually-hidden">Wird geladen...</span>
          </div>
          <p class="mt-2">Anonymisierte Daten werden geladen...</p>
        </div>

        <div
          v-else-if="anonymizationStore.error"
          class="alert alert-danger"
          role="alert"
        >
          <strong>Fehler:</strong> {{ anonymizationStore.error }}
        </div>

        <div
          v-else-if="!currentItem"
          class="alert alert-info"
          role="alert"
          @loadstart="anonymizationStore.fetchNext()"
        >
          Alle Anonymisierungen wurden bearbeitet.
        </div>

        <!-- Processing Status Alert -->
        <div
          v-if="anonymizationStore.isAnyFileProcessing"
          class="alert alert-warning mt-3"
        >
          <i class="ni ni-user-run me-2"></i>
          <strong>{{ processingFileCount }} Datei(en)</strong> werden gerade anonymisiert.
          <div class="mt-2">
            <router-link
              to="/anonymisierung/uebersicht"
              class="btn btn-sm btn-outline-primary"
            >
              <i class="ni ni-user-run me-1"></i>
              Zur Übersicht
            </router-link>
          </div>
        </div>
      </div>

      <!-- Main Content When Data is Available -->
      <template v-if="currentItem">
        <div v-if="previouslyRejected" class="alert alert-warning" role="status">
          Diese Datei wurde bereits abgelehnt. Bitte prüfen Sie die Anonymisierung erneut.
        </div>
        <!-- Content Type Indicator -->
        <div class="row mb-3">
          <div class="col-12">
            <div
              class="alert alert-info d-flex align-items-center justify-content-between"
              role="alert"
            >
              <div>
                <i class="ni ni-user-run me-2"></i>
                <span>
                  <strong>Validierung:</strong>
                  {{ mediaTypeLabel }}
                  {{ centerNameLabel }}
                  <span
                    v-if="currentFileIdLabel"
                    class="badge bg-secondary ms-2 align-middle"
                    title="ID aus der Anonymisierungs-Übersicht"
                  >
                    {{ currentFileIdLabel }}
                  </span>
                </span>
              </div>
              <div
                v-if="currentItem && (isVideo || isPdf)"
                class="text-end"
              >
                <small class="text-muted">
                  <i class="ni ni-settings-gear-65 me-1"></i>
                  {{ correctionAvailabilityLabel }}
                </small>
              </div>
            </div>
          </div>
        </div>

        <div class="row mb-4">
          <div class="col-12">
            <label
              class="form-label"
              for="noMoreNamesConfirmation"
            >
              Weitere Namen im Video oder PDF
            </label>
            <select
              id="noMoreNamesConfirmation"
              v-model="noMoreNamesConfirmation"
              :disabled="isApproving"
              class="form-select"
            >
              <StudyVocabularyOptions :options="vocabulary.options('name_confirmation')" />
            </select>
            <small class="form-text text-muted">
              Diese Angabe ist optional und blockiert die Validierung nicht.
            </small>
          </div>
        </div>

        <FindingSuggestionReview
          v-if="review_file_id !== null && (isPdf || isVideo)"
          :id="review_file_id"
          :key="`${isPdf ? 'pdf' : 'video'}:${review_file_id}`"
          :media="isPdf ? 'pdf' : 'video'"
        />

        <!-- ✨ Phase 2.2: Centralized Validation Error Panel -->
        <div
          v-if="validationErrors.length > 0"
          class="row mb-4"
        >
          <div class="col-12">
            <div
              class="alert alert-danger alert-dismissible fade show"
              role="alert"
            >
              <h6 class="alert-heading">
                <i class="ni ni-user-run me-2"></i>
                {{ validationErrorSummary }}
              </h6>
              <hr />
              <ul class="mb-0">
                <li
                  v-for="(error, index) in validationErrors"
                  :key="index"
                >
                  {{ error }}
                </li>
              </ul>
              <button
                type="button"
                class="btn-close"
                aria-label="Schließen"
                @click="clearValidationErrors"
              ></button>
            </div>
          </div>
        </div>

        <div class="row mb-4">
          <!-- Patient Information & Annotation Section (Reduced Width) -->
          <div class="col-md-5">
            <div class="card bg-light mb-4">
              <fieldset class="card-body" :disabled="isApproving">
                <h5 class="card-title">Patienteninformationen</h5>
                <div class="mb-3">
                  <label class="form-label">Vorname:</label>
                  <input
                    v-model="editedPatient.patientFirstName"
                    type="text"
                    class="form-control"
                    :class="{ 'is-invalid': !firstNameOk }"
                  />
                  <div
                    v-if="!firstNameOk"
                    class="invalid-feedback"
                  >
                    Vorname ist erforderlich.
                  </div>
                </div>
                <div class="mb-3">
                  <label class="form-label">Nachname:</label>
                  <input
                    v-model="editedPatient.patientLastName"
                    type="text"
                    class="form-control"
                    :class="{ 'is-invalid': !lastNameOk }"
                  />
                  <div
                    v-if="!lastNameOk"
                    class="invalid-feedback"
                  >
                    Nachname ist erforderlich.
                  </div>
                </div>
                <div class="mb-3">
                  <label class="form-label">Geschlecht:</label>
                  <select
                    v-model="editedPatient.patientGenderName"
                    class="form-select"
                  >
                    <option value="">Keine Angabe</option>
                    <StudyVocabularyOptions :options="vocabulary.options('gender')" />
                  </select>
                </div>
                <div class="mb-3">
                  <label class="form-label">Geburtsdatum:</label>
                  <input
                    v-model="editedPatient.patientDob"
                    type="text"
                    class="form-control"
                    :class="{ 'is-invalid': !isDobValid }"
                    placeholder="TT.MM.JJJJ"
                    inputmode="numeric"
                    autocomplete="bday"
                    @blur="onDobBlur"
                  />
                  <small class="form-text text-muted">
                    <i class="ni ni-user-run me-1"></i>
                    <span
                      v-if="dobDisplayFormat"
                      class="ms-2 badge bg-secondary"
                    >
                      {{ dobDisplayFormat }}
                    </span>
                  </small>
                  <div
                    v-if="!isDobValid"
                    class="invalid-feedback"
                  >
                    {{ birthDateValidationMessage }}
                  </div>
                </div>
                <div class="mb-3">
                  <label class="form-label">Fallnummer:</label>
                  <input
                    v-model="editedPatient.casenumber"
                    type="text"
                    class="form-control"
                  />
                </div>
                <div class="mb-3">
                  <label class="form-label">Untersuchungsdatum:</label>
                  <input
                    v-model="examinationDate"
                    type="text"
                    class="form-control"
                    :class="{ 'is-invalid': !isExaminationDateValid }"
                    placeholder="TT.MM.JJJJ"
                    inputmode="numeric"
                    autocomplete="off"
                    @blur="onExamDateBlur"
                  />
                  <small class="form-text text-muted">
                    <i class="ni ni-user-run me-1"></i>
                    <span
                      v-if="examDateDisplayFormat"
                      class="ms-2 badge bg-secondary"
                    >
                      {{ examDateDisplayFormat }}
                    </span>
                  </small>
                  <div
                    v-if="!isExaminationDateValid"
                    class="invalid-feedback"
                  >
                    {{ examDateValidationMessage }}
                  </div>
                </div>
                <div
                  v-if="isPdf"
                  class="mb-3"
                >
                  <label class="form-label">Dokumenttyp:</label>
                  <select
                    v-model="selectedDocumentType"
                    class="form-select"
                    :class="{ 'is-invalid': documentTypeTouched && !hasValidDocumentType }"
                  >
                    <option
                      value=""
                      disabled
                    >
                      Bitte Dokumenttyp wählen
                    </option>
                    <option
                      v-for="option in documentTypeOptions"
                      :key="option.value"
                      :value="option.value"
                    >
                      {{ option.label }}
                    </option>
                  </select>
                  <div
                    v-if="documentTypeTouched && !hasValidDocumentType"
                    class="invalid-feedback"
                  >
                    Dokumenttyp ist für die PDF-Validierung erforderlich.
                  </div>
                </div>
                <div
                  v-if="isPdf"
                  class="mb-3"
                >
                  <label class="form-label">Befund-Fall (PatientExamination):</label>
                  <select
                    v-model="selectedPatientExaminationOption"
                    class="form-select"
                  >
                    <option
                      v-for="link in vocabulary.options('examination_link')"
                      :key="link.value"
                      :value="link.value === 'auto' ? '' : link.value"
                    >
                      {{ link.label }}
                    </option>
                    <option
                      v-for="option in patientExaminationOptions"
                      :key="option.id"
                      :value="String(option.id)"
                    >
                      {{ option.label }}
                    </option>
                  </select>
                  <input
                    v-if="selectedPatientExaminationOption === '__manual__'"
                    v-model="manualPatientExaminationId"
                    type="number"
                    min="1"
                    step="1"
                    class="form-control mt-2"
                    placeholder="PatientExamination-ID eingeben"
                  />
                  <small
                    v-if="isLoadingPatientExaminations"
                    class="form-text text-muted"
                  >
                    Untersuchungen werden geladen...
                  </small>
                  <small
                    v-else-if="patientExaminationLoadError"
                    class="form-text text-danger"
                  >
                    {{ patientExaminationLoadError }}
                  </small>
                  <small class="form-text text-muted d-block mt-1">
                    Diese Auswahl ist optional. Die eigentliche Fallauflösung erfolgt über den
                    Reporting-Bereich.
                  </small>
                </div>
                <div class="mb-3">
                  <label class="form-label">Anonymisierter Text:</label>
                  <textarea
                    v-model="editedAnonymizedText"
                    class="form-control"
                    rows="6"
                  ></textarea>
                </div>
                <div class="mb-3">
                  <label class="form-label">Externe ID:</label>
                  <textarea
                    v-model="editedPatient.externalId"
                    class="form-control"
                  ></textarea>
                </div>

                <div class="mb-3">
                  <label class="form-label">Untersucher:</label>
                  <textarea
                    v-model="editedPatient.examinersDisplay"
                    class="form-control"
                  ></textarea>
                </div>
                <div class="mb-3">
                  <label class="form-label">Quelle der Daten:</label>
                  <textarea
                    v-model="editedPatient.externalIdOrigin"
                    class="form-control"
                  >
                  </textarea>
                </div>
                <div class="mb-3">
                  <label class="form-label">Zentrum:</label>
                  <textarea
                    v-model="editedPatient.centerName"
                    class="form-control"
                  >
                  </textarea>
                </div>
                <div class="mb-3">
                  <label class="form-label">Validierungs-Tags:</label>
                  <div class="d-flex flex-wrap gap-2 mb-2">
                    <button
                      v-for="tag in vocabulary.options('validation_tag')"
                      :key="tag.value"
                      type="button"
                      class="btn btn-sm"
                      :class="selectedTags.includes(tag.value) ? 'btn-primary' : 'btn-outline-primary'"
                      @click="toggleValidationTag(tag.value)"
                    >
                      {{ tag.label }}
                    </button>
                  </div>
                  <div class="input-group mb-2">
                    <input
                      v-model="customTagInput"
                      type="text"
                      class="form-control"
                      placeholder="Eigenen Tag eingeben"
                      @keyup.enter="addCustomValidationTag"
                    />
                    <button
                      type="button"
                      class="btn btn-outline-secondary"
                      @click="addCustomValidationTag"
                    >
                      Tag hinzufügen
                    </button>
                  </div>
                  <div
                    v-if="selectedTags.length"
                    class="d-flex flex-wrap gap-2"
                  >
                    <span
                      v-for="tag in selectedTags"
                      :key="tag"
                      class="badge bg-secondary d-inline-flex align-items-center gap-1"
                    >
                      {{ vocabulary.label('validation_tag', tag) }}
                      <button
                        type="button"
                        class="btn-close btn-close-white btn-close-sm"
                        aria-label="Tag entfernen"
                        @click="removeValidationTag(tag)"
                      ></button>
                    </span>
                  </div>
                </div>
                <div class="mb-3">
                  <label class="form-label">Validierungsnotiz:</label>
                  <textarea
                    v-model="validationComment"
                    class="form-control"
                    rows="3"
                    placeholder="Freitext für Hinweise wie Nachkontrolle oder Ausschluss"
                  ></textarea>
                </div>
              </fieldset>

              <!-- Annotation Section -->
              <div class="card bg-light">
                <div class="card-body">
                  <h5 class="card-title">Annotationen</h5>
                  <div
                    v-if="processedUrl"
                    class="mt-3"
                  >
                    <img
                      :src="showOriginal ? originalUrl : processedUrl"
                      class="img-fluid"
                      alt="Uploaded Image"
                    />
                    <button
                      class="btn btn-info btn-sm mt-2"
                      @click="toggleImage"
                    >
                      {{ previewToggleLabel }}
                    </button>
                  </div>
                  <div class="mt-3"></div>
                </div>
              </div>
            </div>
          </div>
          <!-- Media Viewer Section (PDF or Video) -->
          <div class="col-md-7">
            <div class="card">
              <div class="card-header pb-0">
                <h5 class="mb-0">
                  {{ previewTitle }}
                </h5>
                <!-- Clear Data Format Message -->
                <div class="alert alert-info mt-2 mb-0">
                  <i class="ni ni-user-run me-2"></i>
                  <strong>Datenformat:</strong>
                  <span v-if="isPdf"> PDF-Dokument ({{ pdfSizeLabel }} KB) </span>
                  <span v-else-if="isVideo">
                    Video-Datei (Raw: {{ rawVideoSrc || 'N/A' }} | Anonymized:
                    {{ anonymizedVideoSrc || 'N/A' }})
                  </span>
                  <span v-else> Unbekanntes Format - ID: {{ currentItem?.id }} </span>
                </div>
              </div>
              <div class="card-body media-viewer-container">
                <!-- ✅ ENHANCED: Dual PDF Viewer for Raw vs Anonymized Comparison -->
                <div
                  v-if="isPdf"
                  class="dual-pdf-container"
                >
                  <div class="row">
                    <div class="col-md-6">
                      <AnonymizationPdfPreview
                        :src="rawPdfSrc"
                        variant="original"
                      />
                    </div>
                    <div class="col-md-6">
                      <AnonymizationPdfPreview
                        :src="anonymizedPdfSrc"
                        variant="anonymized"
                      />
                    </div>
                  </div>

                  <!-- PDF Controls -->
                  <div class="pdf-controls mt-3 text-center">
                    <button
                      class="btn btn-outline-primary btn-sm me-2"
                      @click="downloadRawPdf"
                    >
                      <i class="ni ni-cloud-upload-96 me-1"></i>
                      Original herunterladen
                    </button>
                    <button
                      class="btn btn-outline-success btn-sm"
                      @click="downloadAnonymizedPdf"
                    >
                      <i class="ni ni-cloud-upload-96 me-1"></i>
                      Anonymisiert herunterladen
                    </button>
                  </div>
                </div>

                <!-- ✅ ENHANCED: Dual Video Viewer for Raw vs Anonymized Comparison -->
                <div
                  v-else-if="isVideo"
                  class="dual-video-container"
                >
                  <details class="mb-3 border rounded p-3">
                    <summary>Hinweise zur Release-Artefakt-Prüfung</summary>
                    <div
                      class="mt-3"
                      role="status"
                    >
                      <p class="small mb-2">
                        Zusätzliche Artefaktprüfung – blockiert die Bestätigung nicht.
                      </p>
                      <div
                        v-if="isLoadingVideoAnonymization"
                        class="d-flex align-items-center gap-2"
                      >
                        <span
                          class="spinner-border spinner-border-sm"
                          role="status"
                        ></span>
                        Release-Artefakt wird geprüft...
                      </div>
                      <template v-else-if="videoAnonymizationStatus">
                        <div class="d-flex flex-wrap justify-content-between gap-2">
                          <div>
                            <strong>{{ videoStrategyLabel }}</strong>
                            <div class="small mt-1">
                              Modell: {{ videoModelDisplay }}<br />
                              Verfügbare OCR-Kaskade:
                              {{ videoOcrEnginesLabel }}<br />
                              <span class="text-muted">
                                {{ videoOcrScopeLabel }}
                              </span>
                            </div>
                          </div>
                          <div class="text-end">
                            <span
                              class="badge"
                              :class="videoArtifactPresentation.badgeClass"
                            >
                              {{ videoArtifactPresentation.label }}
                            </span>
                            <div class="small mt-1">
                              {{ videoReviewLabel }}
                            </div>
                          </div>
                        </div>
                      </template>
                      <template v-else>
                        {{ anonymizationErrorLabel }}
                      </template>
                    </div>
                  </details>
                  <div class="row">
                    <!-- Raw Video (Original) -->
                    <div class="col-md-6">
                      <div class="video-section raw-video">
                        <h6 class="text-center mb-3 text-danger">
                          <i class="ni ni-user-run me-1"></i>
                          Original Video (Raw)
                        </h6>
                        <video
                          ref="rawVideoElement"
                          controls
                          class="comparison-video"
                          preload="none"
                          @error="onRawVideoError"
                          @loadstart="onRawVideoLoadStart"
                          @canplay="onRawVideoCanPlay"
                          @timeupdate="syncVideoTime('raw')"
                        >
                          Ihr Browser unterstützt dieses Video-Format nicht.
                        </video>
                        <div
                          v-if="rawVideoPlaybackMode === 'preparing'"
                          class="alert alert-info"
                          role="status"
                        >
                          Video wird vorbereitet. Die Wiedergabe startet automatisch.
                        </div>
                        <div
                          v-if="rawVideoPlaybackError"
                          class="alert alert-danger py-2 mt-2 mb-0"
                          role="alert"
                        >
                          {{ rawVideoPlaybackError.message }}
                        </div>
                        <div class="mt-2 text-center">
                          <small class="text-muted"> URL: {{ rawVideoSourceLabel }} </small>
                        </div>
                      </div>
                    </div>

                    <!-- Anonymized Video (Processed) -->
                    <div class="col-md-6">
                      <div class="video-section anonymized-video">
                        <h6 class="text-center mb-3 text-success">
                          <i class="ni ni-check-bold me-1"></i>
                          Anonymisiertes Video (Processed)
                        </h6>
                        <video
                          ref="anonymizedVideoElement"
                          controls
                          class="comparison-video"
                          preload="none"
                          @error="onAnonymizedVideoError"
                          @loadstart="onAnonymizedVideoLoadStart"
                          @canplay="onAnonymizedVideoCanPlay"
                          @timeupdate="syncVideoTime('anonymized')"
                        >
                          Ihr Browser unterstützt dieses Video-Format nicht.
                        </video>
                        <div
                          v-if="anonymizedVideoPlaybackMode === 'preparing'"
                          class="alert alert-info"
                          role="status"
                        >
                          Video wird vorbereitet. Die Wiedergabe startet automatisch.
                        </div>
                        <div
                          v-if="anonymizedVideoPlaybackError"
                          class="alert alert-danger py-2 mt-2 mb-0"
                          role="alert"
                        >
                          {{ anonymizedVideoPlaybackError.message }}
                        </div>
                        <div class="mt-2 text-center">
                          <small class="text-muted"> URL: {{ anonymizedVideoSourceLabel }} </small>
                        </div>
                      </div>
                    </div>
                  </div>

                  <!-- Video Sync Controls -->
                  <div class="video-controls mt-3 text-center">
                    <button
                      class="btn btn-outline-primary btn-sm me-2"
                      @click="syncVideos"
                    >
                      <i class="ni ni-bold-right me-1"></i>
                      Videos synchronisieren
                    </button>
                    <button
                      class="btn btn-outline-secondary btn-sm"
                      @click="pauseAllVideos"
                    >
                      <i class="ni ni-button-play me-1"></i>
                      Alle pausieren
                    </button>
                    <RouterLink
                      class="btn btn-outline-danger btn-sm ms-2"
                      :to="phiRegionFrameAnnotationRoute"
                      data-test="phi-region-frame-annotation-link"
                    >
                      Patienteninformationen-Boxen annotieren
                    </RouterLink>
                  </div>
                </div>

                <!-- Debug Information - only when neither PDF nor video -->
                <div
                  v-else
                  class="alert alert-warning"
                >
                  <h6>Debug-Informationen:</h6>
                  <ul class="mb-0">
                    <li>
                      <strong>Current Item ID:</strong> {{ currentItem?.id || 'Nicht verfügbar' }}
                    </li>
                    <li><strong>Is PDF:</strong> {{ isPdf }}</li>
                    <li><strong>Is Video:</strong> {{ isVideo }}</li>
                    <li>
                      <strong>Detected Media Type:</strong> {{ detectCurrentItemMediaType() }}
                    </li>
                  </ul>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Action Buttons -->
        <div class="row">
          <div class="col-12 d-flex justify-content-between">
            <button
              class="btn btn-secondary"
              :disabled="actionPending"
              @click="skipItem"
            >
              Überspringen
            </button>
            <div class="d-flex flex-wrap gap-2">
              <span v-if="rejecting" class="align-self-center" role="status">
                Datei korrigieren oder dauerhaft löschen?
              </span>
              <button
                v-if="currentItem && (isVideo || isPdf)"
                class="btn btn-warning position-relative"
                :disabled="actionPending"
                :title="
                  isVideo
                    ? 'Video-Korrektur: Maskierung, Frame-Entfernung, etc.'
                    : 'PDF-Korrektur: Text-Annotation anpassen'
                "
                @click="navigateToCorrection"
              >
                <i class="ni ni-single-copy-04 me-1"></i>
                {{ correctionTitle }}
                <!-- Unsaved changes indicator -->
                <span
                  v-if="dirty"
                  class="position-absolute top-0 start-100 translate-middle badge rounded-pill bg-danger correction-badge"
                  title="Ungespeicherte Änderungen"
                >
                  !
                </span>
              </button>

              <button
                v-if="rejecting"
                class="btn btn-danger"
                :disabled="actionPending || !deletionTarget"
                @click="deleteRejectedFile"
              >
                {{ isDeleting ? 'Wird gelöscht…' : 'Dauerhaft löschen' }}
              </button>
              <span v-if="rejecting && !deletionTarget" class="align-self-center" role="alert">
                Datei nicht eindeutig verfügbar oder noch in Verarbeitung. Bitte Übersicht prüfen.
              </span>
              <button
                :class="rejecting ? 'btn btn-secondary' : 'btn btn-danger me-2'"
                :disabled="actionPending"
                @click="rejecting = !rejecting"
              >
                {{ rejecting ? 'Abbrechen' : 'Ablehnen' }}
              </button>

              <button
                v-if="!rejecting"
                class="btn btn-success"
                :disabled="actionPending || !canApprove"
                :title="approvalBlockReason"
                @click="approveItem"
              >
                <span
                  v-if="isApproving"
                  class="spinner-border spinner-border-sm me-2"
                  role="status"
                  aria-hidden="true"
                ></span>
                {{ approvalButtonLabel }}
              </button>
              <div
                v-if="mediaUnknown"
                class="alert alert-warning mt-2 mb-0"
              >
                <strong>
                  Bitte hier den Medientyp eingeben - Der mediaStore hat einen Fehler
                </strong>
                <select v-model="mediaInferral" :disabled="isApproving">
                  <StudyVocabularyOptions :options="vocabulary.options('media_type')" />
                </select>
              </div>

              <!-- Phase 3.1: Show warning if approval blocked due to unvalidated segments -->
              <div
                v-if="!canApprove && approvalBlockReason"
                class="alert alert-warning mt-2 mb-0"
              >
                <i class="ni ni-user-run me-2"></i>
                <strong>Bestätigung blockiert:</strong> {{ approvalBlockReason }}
              </div>
            </div>
          </div>
        </div>
        <div class="row mb-4">
          <div class="col-12">
            <div class="card border-light-subtle shadow-sm">
              <div class="card-body">
                <div class="d-flex justify-content-between align-items-start flex-wrap gap-2 mb-3">
                  <div>
                    <h6 class="card-title mb-1">Fallzuordnung</h6>
                  </div>
                  <span
                    class="badge"
                    :class="linkageStatusBadgeClass"
                  >
                    {{ linkageStatusLabel }}
                  </span>
                </div>

                <div class="row g-3">
                  <div class="col-md-6">
                    <div class="linkage-meta-box">
                      <div class="linkage-meta-label">Pseudo-Patient</div>
                      <div class="linkage-meta-value">
                        {{ pseudoPatientDisplay }}
                      </div>
                    </div>
                  </div>
                  <div class="col-md-6">
                    <div class="linkage-meta-box">
                      <div class="linkage-meta-label">PatientExamination</div>
                      <div class="linkage-meta-value">
                        {{ patientExaminationDisplay }}
                      </div>
                    </div>
                  </div>
                  <div class="col-md-6">
                    <div class="linkage-meta-box">
                      <div class="linkage-meta-label">Medienstatus</div>
                      <div class="linkage-meta-value">
                        {{ linkageStatusDescription }}
                      </div>
                    </div>
                  </div>
                </div>

                <div
                  v-if="linkageStatus !== 'linked'"
                  class="alert alert-secondary mt-3 mb-0"
                  role="alert"
                >
                  <strong>Hinweis zur Fallzuordnung:</strong>
                  Diese Validierung kann auch ohne sofortige Fallzuordnung abgeschlossen werden.
                  Wenn Sie bereits jetzt eine minimale Untersuchung anlegen moechten, reicht in der
                  Regel eine Untersuchung wie <code>Koloskopie</code>. Befunde und weitere Details
                  koennen spaeter in der Dokumentation ergaenzt werden.
                  <div class="mt-2 d-flex flex-wrap gap-2">
                    <RouterLink
                      class="btn btn-outline-secondary btn-sm"
                      :to="caseResolutionRoute"
                      @click="rememberValidationDraft()"
                    >
                      Fallauflösung öffnen
                    </RouterLink>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import HubRecoveryReturnLink from '@/components/Export/HubRecoveryReturnLink.vue'
import AnonymizationPdfPreview from './AnonymizationPdfPreview.vue'
import FindingSuggestionReview from './FindingSuggestionReview.vue'
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { useRouter } from 'vue-router'
import { canUseImportAction, isUploadJobActive, useAnonymizationStore, type FileItem, type SensitiveMeta } from '@/stores/anonymizationStore'
import { useToastStore } from '@/stores/toastStore'
import { useMediaTypeStore, type MediaScope } from '@/stores/mediaTypeStore'
import { useAuthKcStore } from '@/stores/auth_kc'
import { DateConverter, DateValidator } from '@/utils/dateHelpers'
import { useAuthenticatedVideoStream } from '@/composables/useAuthenticatedVideoStream'
import { buildPdfStreamUrl, buildVideoHlsPlaylistUrl } from '@/utils/mediaUrls'
import { useRoute } from 'vue-router'
import StudyVocabularyOptions from '@/components/StudyVocabularyOptions.vue'
import { useStudyVocabularyStore } from '@/stores/studyVocabularyStore'
import { createRuntimeLogger } from '@/utils/runtimeLogger'

import axiosInstance, { r } from '@/api/axiosInstance'
import { isAnonymizationProcessing, isHlsMaterializationActive } from './overviewPresentation'
import { isAxiosError } from 'axios'
import { endpoints } from '@/types/api/endpoints'
import {
  useAnonymizationValidationDraftStore,
  type EditableValidationPatient as Editable
} from '@/stores/anonymizationValidationDraftStore'
import type { VideoAnonymizationStatus } from '@/types/anonymizationPipeline'
import {
  caseLinkageStatusBadgeClass,
  caseLinkageStatusDescription,
  caseLinkageStatusLabel,
  formatPatientExamination,
  formatValidationFileId,
  formatAnonymizationModel,
  buildValidationReturnPath,
  validationFileQuery,
  formatPseudoPatient,
  normalizePatientExaminationOption,
  resolveCaseLinkageStatus,
  type PatientExaminationOption
} from './anonymizationValidationPresentation'

const vocabulary = useStudyVocabularyStore()
const toast = useToastStore()
const router = useRouter()
const logger = createRuntimeLogger('anonymization-validation')
const ANONYMIZER_INFORMATION_SOURCE = 'lx_anonymizer_evaluation'
const PHI_REGION_LABEL_NAME = 'sensitive_region'

// Store references
const anonymizationStore = useAnonymizationStore()
const authStore = useAuthKcStore()
const validation_drafts = useAnonymizationValidationDraftStore()
// const pdfStore = usePdfStore();
const mediaStore = useMediaTypeStore()

const route = useRoute()
const isPdf = computed(() => mediaStore.isPdf)
const isVideo = computed(() => mediaStore.isVideo)
const canViewRawVideo = computed(() => authStore.isAuthenticated)

function restoreLast(): { fileId?: number; scope?: MediaScope } {
  const storedFileId = Number(sessionStorage.getItem('last:fileId') || '')
  const storedScope = sessionStorage.getItem('last:scope') as MediaScope | null

  return {
    fileId: Number.isFinite(storedFileId) ? storedFileId : undefined,
    scope: storedScope || undefined
  }
}
const props = defineProps<{
  fileId: number
  mediaType: string
}>()

let fileId = Number(props.fileId || route.query.fileId)
let scope = (props.mediaType || route.query.mediaType) as MediaScope | undefined
const sourceFileId = ref<number | null>(Number.isFinite(fileId) ? fileId : null)
const sourceMediaScope = ref<MediaScope | null>(scope === 'video' || scope === 'pdf' ? scope : null)
const videoAnonymizationStatus = ref<VideoAnonymizationStatus | null>(null)
const isLoadingVideoAnonymization = ref(false)
const videoAnonymizationError = ref('')

const videoStrategyLabel = computed(() =>
  videoAnonymizationStatus.value?.selectedStrategy === 'processor_region'
    ? 'Prozessorregion'
    : 'PHI-Detektor-gestützte All-Frame-Anonymisierung'
)

const videoOcrEnginesLabel = computed(() => {
  const engines = videoAnonymizationStatus.value?.ocrEngines
  return engines?.join(', ') || 'Nicht gemeldet'
})
const videoOcrScopeLabel = computed(() =>
  videoAnonymizationStatus.value?.selectedStrategy === 'detector_assisted'
    ? 'OCR war nicht Bestandteil der All-Frame-Maskierung.'
    : 'OCR war nicht Bestandteil dieses Prozessorregion-Laufs.'
)
const videoArtifactPresentation = computed(() =>
  videoAnonymizationStatus.value?.processedArtifact.available
    ? { badgeClass: 'bg-success', label: 'Anonymisierte Fassung verfügbar' }
    : { badgeClass: 'bg-danger', label: 'Kein anonymisiertes Artefakt' }
)
const videoReviewLabel = computed(() =>
  videoAnonymizationStatus.value?.reviewRequired
    ? 'Menschliche Prüfung und Freigabe erforderlich'
    : 'Review-Anforderung fehlt'
)

const videoModelDisplay = computed(() =>
  formatAnonymizationModel(videoAnonymizationStatus.value?.model)
)

logger.debug('route-context-resolved')
if (!Number.isFinite(fileId) || !scope) {
  const restored = restoreLast()
  if (restored.fileId !== undefined) {
    fileId = restored.fileId
  }
  if (restored.scope) {
    scope = restored.scope
  }
  if (restored.scope === 'video' || restored.scope === 'pdf') {
    sourceMediaScope.value = restored.scope
  }
}

if (!Number.isFinite(fileId) || !scope) {
  logger.error('route-context-invalid')
} else {
  mediaStore.setCurrentByKey(scope, fileId)
  sourceFileId.value = fileId
  sourceMediaScope.value = scope
}

const mediaInferral = ref<'video' | 'pdf' | ''>('')

const mediaUnknown = computed(() => !isPdf.value && !isVideo.value)

function detectCurrentItemMediaType(): string {
  const item = currentItem.value
  if (!item) {
    return 'N/A'
  }
  return mediaStore.detectMediaType({
    id: item.id,
    scope: sourceMediaScope.value ?? undefined,
    mediaType:
      sourceMediaScope.value === 'pdf' || sourceMediaScope.value === 'video'
        ? sourceMediaScope.value
        : undefined
  })
}

watch(mediaInferral, (val) => {
  if (!val || !currentItem.value) {
    return
  }

  // Remember this type for the current file, both as type and scope
  mediaStore.rememberType(currentItem.value.id, val, val)
  mediaStore.setCurrentByKey(val, currentItem.value.id)
  sourceMediaScope.value = val
})

type CaseResolutionMatch = {
  id: number
  patientId?: number | null
  examinationName?: string | null
  dateStart?: string | null
  dateEnd?: string | null
}

type CaseResolutionPayload = {
  mediaType: 'pdf' | 'video'
  mediaId: number
  sensitiveMetaId: number
  linkedPatientExaminationId?: number | null
  isAutoResolved?: boolean | null
  pseudoPatient?: {
    id?: number | null
    matchCount?: number | null
  } | null
  pseudoExamination?: {
    id?: number | null
    linkedPatientExaminationId?: number | null
  } | null
  matchStatus?: string | null
  suggestedMatchCount?: number | null
  recommendedPatientExaminationId?: number | null
  patientExaminationMatches?: CaseResolutionMatch[]
}

type NoMoreNamesConfirmation = 'unknown' | 'confirmed' | 'not_confirmed'

type ApiErrorPayload = {
  detail?: string
  error?: string
  errorCode?: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function parseApiErrorPayload(value: unknown): ApiErrorPayload | undefined {
  if (!isRecord(value)) {
    return undefined
  }
  return {
    detail: typeof value.detail === 'string' ? value.detail : undefined,
    error: typeof value.error === 'string' ? value.error : undefined,
    errorCode:
      typeof value.errorCode === 'string'
        ? value.errorCode
        : typeof value.error_code === 'string'
          ? value.error_code
          : undefined
  }
}

function getApiErrorPayload(error: unknown): ApiErrorPayload | undefined {
  if (isAxiosError<unknown>(error)) {
    return parseApiErrorPayload(error.response?.data)
  }
  if (!isRecord(error) || !isRecord(error.response)) {
    return undefined
  }
  return parseApiErrorPayload(error.response.data)
}

function getErrorMessage(error: unknown, fallback: string): string {
  const payload = getApiErrorPayload(error)
  return payload?.detail || payload?.error || (error instanceof Error ? error.message : fallback)
}

function stringFromUnknown(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function rowsFromListResponse(value: unknown): unknown[] {
  if (Array.isArray(value)) {
    return value
  }
  if (isRecord(value) && Array.isArray(value.results)) {
    return value.results
  }
  throw new TypeError('List response must be an array or contain an array in "results".')
}

interface AnonymizationValidationPayload {
  patient_first_name?: string | null
  patient_last_name?: string | null
  patient_gender?: string | null
  patient_dob?: string
  examination_date?: string
  casenumber?: string
  anonymized_text?: string
  text?: string
  is_verified: 'true'
  file_type: 'pdf' | 'video'
  center_name?: string
  external_id?: string
  external_id_origin?: string
  tags: string[]
  validation_comment?: string
  document_type?: string
  no_more_names_confirmed?: boolean
}

// Local state
const editedAnonymizedText = ref('')
const examinationDate = ref('')
const noMoreNamesConfirmation = ref<NoMoreNamesConfirmation>('unknown')
const selectedTags = ref<string[]>([])
const customTagInput = ref('')
const validationComment = ref('')
const caseResolution = ref<CaseResolutionPayload | null>(null)
const documentTypeOptions = computed(() => vocabulary.options('document_type'))
const selectedDocumentType = ref('')
const documentTypeTouched = ref(false)
const patientExaminationOptions = ref<PatientExaminationOption[]>([])
const selectedPatientExaminationOption = ref('')
const manualPatientExaminationId = ref('')
const isLoadingPatientExaminations = ref(false)
const patientExaminationLoadError = ref('')
const editedPatient = ref<Editable>({
  patientFirstName: '',
  patientLastName: '',
  patientGenderName: '',
  patientDob: '',
  casenumber: '',
  externalId: '',
  externalIdOrigin: '',
  centerName: '',
  text: '',
  anonymizedText: '',
  examinersDisplay: '',
  examinationDate: ''
})

// ✨ Phase 2.2: Validation error tracking
const validationErrors = ref<string[]>([])
const dobErrorMessage = ref<string>('')
const examDateErrorMessage = ref<string>('')
const dobDisplayFormat = ref<string>('')
const examDateDisplayFormat = ref<string>('')

// Upload-related state
const originalUrl = ref('')
const processedUrl = ref('')
const showOriginal = ref(false)

// Original state for dirty tracking

const original = ref<{
  anonymizedText: string
  examinationDate: string // raw as shown in UI
  tags: string[]
  validationComment: string
  patient: Editable
}>({
  anonymizedText: '',
  examinationDate: '',
  tags: [],
  validationComment: '',
  patient: {
    patientFirstName: '',
    patientLastName: '',
    patientGenderName: '',
    patientDob: '',
    casenumber: ''
  }
})

function shallowEqual(a: Editable, b: Editable): boolean {
  return (
    a.patientFirstName === b.patientFirstName &&
    a.patientLastName === b.patientLastName &&
    a.patientGenderName === b.patientGenderName &&
    a.patientDob === b.patientDob &&
    a.casenumber === b.casenumber
  )
}

function normalizeValidationTag(tag: string): string {
  return tag.trim().replace(/\s+/g, ' ')
}

function areSortedStringArraysEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) {
    return false
  }
  return a.every((value, index) => value === b[index])
}

function addValidationTag(tag: string): void {
  const normalizedTag = normalizeValidationTag(tag)
  if (!normalizedTag) {
    return
  }
  const hasTag = selectedTags.value.some(
    (entry) => entry.localeCompare(normalizedTag, undefined, { sensitivity: 'base' }) === 0
  )
  if (hasTag) {
    return
  }
  selectedTags.value = [...selectedTags.value, normalizedTag].sort((a, b) => a.localeCompare(b))
}

function toggleValidationTag(tag: string): void {
  const normalizedTag = normalizeValidationTag(tag)
  const existingIndex = selectedTags.value.findIndex(
    (entry) => entry.localeCompare(normalizedTag, undefined, { sensitivity: 'base' }) === 0
  )
  if (existingIndex >= 0) {
    selectedTags.value = selectedTags.value.filter((_, index) => index !== existingIndex)
    return
  }
  addValidationTag(normalizedTag)
}

function removeValidationTag(tag: string): void {
  selectedTags.value = selectedTags.value.filter(
    (entry) => entry.localeCompare(tag, undefined, { sensitivity: 'base' }) !== 0
  )
}

function addCustomValidationTag(): void {
  addValidationTag(customTagInput.value)
  customTagInput.value = ''
}

// --- add below your imports/locals ---

// ============================================================================
// DATE CONVERSION UTILITIES - Using centralized DateConverter (Phase 2.1)
// ============================================================================
// Legacy functions removed - now using DateConverter from @/utils/dateHelpers
// Migration: Oct 2025 (Phase 2.1)

function normalizeDateInputToGerman(value?: string | null): string {
  const isoDate = DateConverter.toISO(value)
  if (!isoDate) {
    return ''
  }
  return DateConverter.toGerman(isoDate)
}

// ============================================================================
// COMPUTED PROPERTIES - Validation
// ============================================================================
const firstNameOk = computed(() => editedPatient.value.patientFirstName.trim().length > 0)
const lastNameOk = computed(() => editedPatient.value.patientLastName.trim().length > 0)

// ✨ Phase 2.1: Using centralized DateConverter
const dobISO = computed(() => DateConverter.toISO(editedPatient.value.patientDob))
const examISO = computed(() => DateConverter.toISO(examinationDate.value))

// ✨ Phase 2.2: Validation error summary
const validationErrorSummary = computed(() =>
  validationErrors.value.length === 0
    ? 'Alle Felder sind gültig'
    : `${String(validationErrors.value.length)} Validierungsfehler gefunden`
)

// DOB must be present & valid
const isDobValid = computed(() => !!dobISO.value)

// Exam optional; if present requires valid DOB and must be >= DOB
const isExaminationDateValid = computed(
  () =>
    !examISO.value || (!!dobISO.value && DateConverter.isAfterOrEqual(examISO.value, dobISO.value))
)

// Global save gates
const dataOk = computed(
  () => firstNameOk.value && lastNameOk.value && isDobValid.value && isExaminationDateValid.value
)

const hasValidDocumentType = computed(
  () =>
    !isPdf.value ||
    documentTypeOptions.value.some((option) => option.value === selectedDocumentType.value)
)

const selectedPatientExaminationIdForRouting = computed(() =>
  isPdf.value
    ? toPositiveInteger(
        selectedPatientExaminationOption.value === '__manual__'
          ? manualPatientExaminationId.value
          : selectedPatientExaminationOption.value
      )
    : null
)

const review_file_id = computed(() => resolveFileIdFromContext())
const previouslyRejected = computed(() => anonymizationStore.overview.some(
  file => file.id === review_file_id.value && file.mediaType === sourceMediaScope.value &&
    file.previouslyRejected === true
))

const hasValidPatientExaminationSelection = computed(
  () =>
    !isPdf.value ||
    selectedPatientExaminationOption.value !== '__manual__' ||
    selectedPatientExaminationIdForRouting.value !== null
)

const studyChoiceError = computed(() => {
  if (!vocabulary.ready) return vocabulary.error || 'Auswahl wird geladen.'
  const gender = editedPatient.value.patientGenderName
  if (gender && !vocabulary.resolve('gender', gender)) return 'Bitte prüfen Sie das Geschlecht.'
  if (!vocabulary.resolve('name_confirmation', noMoreNamesConfirmation.value)) return 'Bitte prüfen Sie die Namensbestätigung.'
  if (selectedPatientExaminationOption.value === '__manual__' && !vocabulary.resolve('examination_link', '__manual__')) return 'Bitte wählen Sie einen gültigen Befund-Fall.'
  if (sourceMediaScope.value && !vocabulary.resolve('media_type', sourceMediaScope.value)) return 'Medientyp für diese Studie nicht verfügbar.'
  return ''
})

const canApprove = computed(
  () => !studyChoiceError.value && dataOk.value && hasValidDocumentType.value && hasValidPatientExaminationSelection.value
)

/**
 * Returns a user-friendly message explaining why approval is blocked.
 */
function invalidPatientFieldLabels(): string[] {
  return [
    [firstNameOk.value, 'Vorname'],
    [lastNameOk.value, 'Nachname'],
    [isDobValid.value, 'gültiges Geburtsdatum'],
    [isExaminationDateValid.value, 'gültiges Untersuchungsdatum']
  ]
    .filter(([isValid]) => !isValid)
    .map(([, label]) => String(label))
}

const approvalBlockReason = computed(() => {
  if (studyChoiceError.value) return studyChoiceError.value
  const invalidFields = invalidPatientFieldLabels()
  if (invalidFields.length > 0) {
    return `Bitte korrigieren Sie: ${invalidFields.join(', ')}`
  }

  if (!hasValidDocumentType.value) {
    return 'Bitte wählen Sie einen Dokumenttyp für die PDF-Validierung.'
  }

  if (!hasValidPatientExaminationSelection.value) {
    return 'Bitte geben Sie eine gültige PatientExamination-ID ein oder wählen Sie "Automatisch bestimmen".'
  }

  return ''
})

// Computed
const currentItem = computed(() => anonymizationStore.current)
const currentFileIdLabel = computed(() =>
  formatValidationFileId(resolveFileIdFromContext(), sourceMediaScope.value)
)

const pseudoPatientId = computed(() => {
  const value =
    caseResolution.value?.pseudoPatient?.id ??
    currentItem.value?.pseudoPatientId ??
    currentItem.value?.patientId ??
    null
  return typeof value === 'number' && value > 0 ? value : null
})
function firstDefined(values: unknown[]): unknown {
  return values.find((value) => value !== null && value !== undefined)
}

const linkedPatientExaminationId = computed(() => {
  const value = firstDefined([
    caseResolution.value?.pseudoExamination?.linkedPatientExaminationId,
    currentItem.value?.patientExaminationId,
    caseResolution.value?.recommendedPatientExaminationId,
    currentItem.value?.pseudoExaminationId
  ])
  return typeof value === 'number' && value > 0 ? value : null
})
const confirmedPatientExaminationId = computed(() =>
  toPositiveInteger(
    caseResolution.value?.linkedPatientExaminationId ??
      caseResolution.value?.pseudoExamination?.linkedPatientExaminationId ??
      currentItem.value?.patientExaminationId
  )
)
const linkageStatus = computed(() =>
  resolveCaseLinkageStatus({
    matchStatus: caseResolution.value?.matchStatus,
    linkedPatientExaminationId: caseResolution.value?.pseudoExamination?.linkedPatientExaminationId,
    currentPatientExaminationId: currentItem.value?.patientExaminationId,
    hasLinkageHints: pseudoPatientId.value !== null
  })
)
const linkageStatusLabel = computed(() => caseLinkageStatusLabel(linkageStatus.value))
const linkageStatusDescription = computed(() =>
  caseLinkageStatusDescription(linkageStatus.value, {
    isAutoResolved: caseResolution.value?.isAutoResolved,
    matchStatus: caseResolution.value?.matchStatus,
    suggestedMatchCount: caseResolution.value?.suggestedMatchCount
  })
)
const linkageStatusBadgeClass = computed(() => caseLinkageStatusBadgeClass(linkageStatus.value))
const pseudoPatientDisplay = computed(() =>
  formatPseudoPatient(pseudoPatientId.value, caseResolution.value?.pseudoPatient?.matchCount)
)
const patientExaminationDisplay = computed(() =>
  formatPatientExamination(
    linkedPatientExaminationId.value,
    caseResolution.value?.recommendedPatientExaminationId
  )
)
const validationReturnPath = computed(() =>
  buildValidationReturnPath(resolveFileIdFromContext(), sourceMediaScope.value)
)
const caseResolutionRoute = computed(() => ({
  path: '/reporting/case-resolution',
  query: {
    ...validationFileQuery(resolveFileIdFromContext(), sourceMediaScope.value),
    ...(currentItem.value?.patientId ? { patient_id: String(currentItem.value.patientId) } : {}),
    ...(confirmedPatientExaminationId.value
      ? { patient_examination_id: String(confirmedPatientExaminationId.value) }
      : {}),
    preferredExamination: 'colonoscopy',
    returnTo: validationReturnPath.value
  }
}))

const phiRegionFrameAnnotationRoute = computed(() => ({
  path: '/frame-annotation',
  query: {
    mode: 'phi_region',
    taskMode: 'random',
    targetLabel: PHI_REGION_LABEL_NAME,
    informationSource: ANONYMIZER_INFORMATION_SOURCE,
    returnTo: validationReturnPath.value,
    ...validationFileQuery(resolveFileIdFromContext(), sourceMediaScope.value)
  }
}))

let caseRequest: AbortController | undefined

async function fetchCaseResolution(): Promise<void> {
  caseRequest?.abort()
  const request = new AbortController()
  caseRequest = request
  const targetFileId = resolveFileIdFromContext()
  const targetScope = sourceMediaScope.value

  caseResolution.value = null
  if (targetFileId === null || !targetScope) {
    return
  }

  const endpoint =
    targetScope === 'pdf'
      ? endpoints.media.pdfCaseResolution(targetFileId)
      : endpoints.media.videoCaseResolution(targetFileId)

  try {
    const { data } = await axiosInstance.get<CaseResolutionPayload>(r(endpoint), { signal: request.signal })
    if (!request.signal.aborted) caseResolution.value = data
  } catch (_error) {
    if (!request.signal.aborted) logger.warn('case-resolution-lookup-failed')
  }
}

async function fetchVideoAnonymizationStatus(signal: AbortSignal): Promise<void> {
  videoAnonymizationStatus.value = null
  videoAnonymizationError.value = ''
  if (!isVideo.value) {
    return
  }

  const targetFileId = resolveFileIdFromContext()
  if (targetFileId === null) {
    videoAnonymizationError.value = 'Video-ID konnte nicht bestimmt werden.'
    return
  }

  isLoadingVideoAnonymization.value = true
  try {
    const { data } = await axiosInstance.get<VideoAnonymizationStatus>(
      r(endpoints.media.videoCorrectionAnonymization(targetFileId)), { signal }
    )
    if (!signal.aborted) videoAnonymizationStatus.value = data
  } catch (error: unknown) {
    if (signal.aborted) return
    videoAnonymizationError.value = getErrorMessage(
      error,
      'Release-Artefakt konnte nicht geprüft werden.'
    )
  } finally {
    if (!signal.aborted) isLoadingVideoAnonymization.value = false
  }
}

async function initializeCurrentItemFromRouteContext(): Promise<boolean> {
  const targetFileId = resolveFileIdFromContext()
  const targetScope = sourceMediaScope.value

  if (targetFileId === null || !targetScope) {
    return false
  }

  if (!anonymizationStore.overview.length) {
    await anonymizationStore.fetchOverview()
  }

  const loaded = await anonymizationStore.setCurrentForValidation(targetFileId, targetScope)

  return !!loaded
}

// ✅ NEW: Raw video URL (original unprocessed video)
const rawVideoSrc = computed(() =>
  isVideo.value && currentItem.value && canViewRawVideo.value && sourceFileId.value !== null
    ? buildVideoHlsPlaylistUrl(sourceFileId.value, 'raw')
    : undefined
)

const anonymizedVideoSrc = computed(() =>
  isVideo.value && currentItem.value && sourceFileId.value !== null
    ? buildVideoHlsPlaylistUrl(sourceFileId.value, 'processed')
    : undefined
)

const rawPdfSrc = computed(() =>
  isPdf.value && currentItem.value ? buildPdfStreamUrl(fileId, 'raw') : undefined
)
const anonymizedPdfSrc = computed(() =>
  isPdf.value && currentItem.value ? buildPdfStreamUrl(fileId, 'processed') : undefined
)
const rawPdfDownloadSrc = computed(() =>
  isPdf.value && currentItem.value ? buildPdfStreamUrl(fileId, 'raw', { download: 1 }) : undefined
)
const anonymizedPdfDownloadSrc = computed(() =>
  isPdf.value && currentItem.value
    ? buildPdfStreamUrl(fileId, 'processed', { download: 1 })
    : undefined
)

// ✅ NEW: Refs for dual video elements
const rawVideoElement = ref<HTMLVideoElement | null>(null)
const anonymizedVideoElement = ref<HTMLVideoElement | null>(null)
const validationVideoId = computed(() => (isVideo.value ? sourceFileId.value : null))
// Video whose processed player has buffered enough to play; the raw player
// waits for it so both streams do not compete for the same video on load.
const processedPlayableVideoId = ref<number | null>(null)

const {
  playbackMode: anonymizedVideoPlaybackMode,
  playbackError: anonymizedVideoPlaybackError,
  playbackSourceUrl: anonymizedVideoPlaybackSourceUrl
} = useAuthenticatedVideoStream({
  videoElement: anonymizedVideoElement,
  videoId: validationVideoId,
  artifactKind: 'processed',
  enabled: isVideo
})

const rawVideoStreamReleased = computed(
  () =>
    anonymizedVideoPlaybackMode.value === 'error' ||
    (validationVideoId.value !== null && processedPlayableVideoId.value === validationVideoId.value)
)

const {
  playbackMode: rawVideoPlaybackMode,
  playbackError: rawVideoPlaybackError,
  playbackSourceUrl: rawVideoPlaybackSourceUrl
} = useAuthenticatedVideoStream({
  videoElement: rawVideoElement,
  videoId: validationVideoId,
  artifactKind: 'raw',
  enabled: computed(() => isVideo.value && canViewRawVideo.value && rawVideoStreamReleased.value)
})

// ✅ NEW: Video event handlers for raw video
const onRawVideoError = () => {
  logger.error('raw-video-playback-failed')
  // Handle raw video errors gracefully
}

const onRawVideoLoadStart = () => {
  logger.debug('raw-video-load-started')
}

const onRawVideoCanPlay = () => {
  logger.debug('raw-video-ready')
}

// ✅ NEW: Video event handlers for anonymized video
const onAnonymizedVideoError = () => {
  logger.error('anonymized-video-playback-failed')
  // Handle anonymized video errors gracefully
}

const onAnonymizedVideoLoadStart = () => {
  logger.debug('anonymized-video-load-started')
}

const onAnonymizedVideoCanPlay = () => {
  logger.debug('anonymized-video-ready')
  processedPlayableVideoId.value = validationVideoId.value
}

// ✅ NEW: Video synchronization functions
const syncVideoTime = (source: 'raw' | 'anonymized') => {
  if (!rawVideoElement.value || !anonymizedVideoElement.value) {
    return
  }

  const sourceElement = source === 'raw' ? rawVideoElement.value : anonymizedVideoElement.value
  const targetElement = source === 'raw' ? anonymizedVideoElement.value : rawVideoElement.value

  // Sync time only if there's a significant difference (avoid infinite loops)
  const timeDiff = Math.abs(sourceElement.currentTime - targetElement.currentTime)
  if (timeDiff > 0.5) {
    // 0.5 second tolerance
    targetElement.currentTime = sourceElement.currentTime
  }
}

const syncVideos = () => {
  if (!rawVideoElement.value || !anonymizedVideoElement.value) {
    return
  }

  // Sync to the average time of both videos
  const avgTime = (rawVideoElement.value.currentTime + anonymizedVideoElement.value.currentTime) / 2
  rawVideoElement.value.currentTime = avgTime
  anonymizedVideoElement.value.currentTime = avgTime

  logger.debug('video-playback-synchronized')
}

const pauseAllVideos = () => {
  if (rawVideoElement.value) {
    rawVideoElement.value.pause()
  }
  if (anonymizedVideoElement.value) {
    anonymizedVideoElement.value.pause()
  }
  logger.debug('video-playback-paused')
}

const downloadRawPdf = () => {
  if (!rawPdfDownloadSrc.value) {
    toast.warning({ text: 'Original-PDF nicht verfügbar.' })
    return
  }

  window.open(rawPdfDownloadSrc.value, '_blank')
  logger.info('raw-pdf-download-opened')
}

const downloadAnonymizedPdf = () => {
  if (!anonymizedPdfDownloadSrc.value) {
    toast.warning({ text: 'Anonymisiertes PDF nicht verfügbar.' })
    return
  }

  window.open(anonymizedPdfDownloadSrc.value, '_blank')
  logger.info('anonymized-pdf-download-opened')
}

function addOrReplacePatientExaminationOption(
  target: PatientExaminationOption[],
  option: PatientExaminationOption
): void {
  const existingIndex = target.findIndex((entry) => entry.id === option.id)
  if (existingIndex >= 0) {
    target[existingIndex] = option
    return
  }
  target.push(option)
}

async function fetchPatientExaminationOptions(signal: AbortSignal): Promise<void> {
  isLoadingPatientExaminations.value = true
  patientExaminationLoadError.value = ''

  const options: PatientExaminationOption[] = []
  const pdfFileId = sourceFileId.value
  if (pdfFileId === null) {
    patientExaminationOptions.value = options
    patientExaminationLoadError.value =
      'Datei-ID für die Untersuchungsauswahl konnte nicht bestimmt werden.'
    isLoadingPatientExaminations.value = false
    return
  }

  try {
    const pdfDetailResponse = await axiosInstance.get<unknown>(
      r(endpoints.media.pdfDetail(pdfFileId)), { signal }
    )
    signal.throwIfAborted()
    const pdfDetail = pdfDetailResponse.data

    const suggestedPatientExaminationId =
      extractPatientExaminationId(pdfDetail) ?? extractPatientExaminationId(currentItem.value)
    if (suggestedPatientExaminationId !== null) {
      addOrReplacePatientExaminationOption(options, {
        id: suggestedPatientExaminationId,
        label: `#${String(suggestedPatientExaminationId)} · Bereits zugeordnet`
      })
    }

    const patientId = extractPatientId(pdfDetail) ?? extractPatientId(currentItem.value)
    if (patientId !== null) {
      const peResponse = await axiosInstance.get<unknown>(
        r(endpoints.examination.patientExaminationList),
        { params: { patient_id: patientId }, signal }
      )
      signal.throwIfAborted()
      const rows = rowsFromListResponse(peResponse.data)
      rows.forEach((row: unknown) => {
        const normalized = normalizePatientExaminationOption(row)
        if (normalized) {
          addOrReplacePatientExaminationOption(options, normalized)
        }
      })
    } else if (suggestedPatientExaminationId === null) {
      patientExaminationLoadError.value =
        'Keine bestehende Untersuchung automatisch gefunden. Es wird eine neue Untersuchung angelegt.'
    }

    patientExaminationOptions.value = options.sort((a, b) => b.id - a.id)
  } catch (error: unknown) {
    if (signal.aborted) return
    logger.error('patient-examinations-load-failed', error)
    patientExaminationOptions.value = options
    patientExaminationLoadError.value = getErrorMessage(
      error,
      'Untersuchungen konnten nicht geladen werden.'
    )
  } finally {
    if (!signal.aborted) isLoadingPatientExaminations.value = false
  }
}

function resetItemValidationState(): void {
  documentTypeTouched.value = false
  patientExaminationLoadError.value = ''
  manualPatientExaminationId.value = ''
  customTagInput.value = ''
  noMoreNamesConfirmation.value = 'unknown'
}

function stringOrEmpty(value: string | null | undefined): string {
  return value || ''
}

function editablePatientFromItem(item: SensitiveMeta, normalizedExamDate: string): Editable {
  return {
    patientFirstName: stringOrEmpty(item.patientFirstName),
    patientLastName: stringOrEmpty(item.patientLastName),
    patientGenderName: stringOrEmpty(item.patientGenderName),
    patientDob: normalizeDateInputToGerman(item.patientDobDisplay || item.patientDob),
    casenumber: stringOrEmpty(item.casenumber),
    externalId: stringOrEmpty(item.externalId),
    externalIdOrigin: stringOrEmpty(item.externalIdOrigin),
    centerName: stringOrEmpty(item.centerName),
    text: stringOrEmpty(item.text),
    anonymizedText: stringOrEmpty(item.anonymizedText),
    examinersDisplay: stringOrEmpty(item.examinersDisplay),
    examinationDate: normalizedExamDate
  }
}

function normalizedItemTags(tags: string[] | undefined): string[] {
  if (!Array.isArray(tags)) {
    return []
  }
  return [...tags]
    .map((tag) => normalizeValidationTag(tag))
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b))
}

function itemDocumentType(item: SensitiveMeta): string {
  const value = firstDefined([item.documentType, item.document_type])
  return typeof value === 'string' ? value : ''
}

function snapshotOriginalItemState(): void {
  original.value = {
    anonymizedText: editedAnonymizedText.value,
    examinationDate: examinationDate.value,
    tags: [...selectedTags.value],
    validationComment: validationComment.value,
    patient: { ...editedPatient.value }
  }
}

function persistCurrentFileId(): void {
  const persistedFileId = resolveFileIdFromContext()
  const media_type = sourceMediaScope.value
  if (persistedFileId !== null && (media_type === 'pdf' || media_type === 'video')) {
    validation_drafts.remember(media_type, persistedFileId)
  }
}

function rememberValidationDraft(
  file_id = resolveFileIdFromContext(),
  media_type = sourceMediaScope.value
): void {
  if (file_id === null || (media_type !== 'pdf' && media_type !== 'video')) return
  validation_drafts.draft = {
    file_id,
    media_type,
    patient: { ...editedPatient.value },
    anonymized_text: editedAnonymizedText.value,
    examination_date: examinationDate.value,
    tags: [...selectedTags.value],
    custom_tag_input: customTagInput.value,
    validation_comment: validationComment.value,
    document_type: selectedDocumentType.value,
    patient_examination_option: selectedPatientExaminationOption.value,
    manual_patient_examination_id: manualPatientExaminationId.value,
    no_more_names_confirmation: noMoreNamesConfirmation.value
  }
}

function restore_validation_draft(): void {
  const draft = validation_drafts.draft
  if (
    draft &&
    draft.file_id === resolveFileIdFromContext() &&
    draft.media_type === sourceMediaScope.value
  ) {
    editedPatient.value = { ...draft.patient }
    editedAnonymizedText.value = draft.anonymized_text
    examinationDate.value = draft.examination_date
    selectedTags.value = [...draft.tags]
    customTagInput.value = draft.custom_tag_input
    validationComment.value = draft.validation_comment
    selectedDocumentType.value = draft.document_type
    selectedPatientExaminationOption.value = draft.patient_examination_option
    manualPatientExaminationId.value = draft.manual_patient_examination_id
    noMoreNamesConfirmation.value = draft.no_more_names_confirmation
  }
}

function loadCurrentItemData(item: SensitiveMeta): void {
  resetItemValidationState()

  const rawExam = item.examinationDate || ''
  examinationDate.value = normalizeDateInputToGerman(rawExam)
  editedPatient.value = editablePatientFromItem(item, examinationDate.value)

  const normalizedAnonymizedText =
    item.anonymizedText ?? editedPatient.value.anonymizedText ?? item.text ?? ''
  editedAnonymizedText.value = normalizedAnonymizedText
  editedPatient.value.anonymizedText = normalizedAnonymizedText
  selectedTags.value = normalizedItemTags(item.tags)
  validationComment.value = item.validationComment ?? item.validation_comment ?? ''
  selectedDocumentType.value = itemDocumentType(item)

  const backendPatientExaminationId = extractPatientExaminationId(item)
  selectedPatientExaminationOption.value =
    backendPatientExaminationId !== null ? String(backendPatientExaminationId) : ''

  snapshotOriginalItemState()
  restore_validation_draft()
  reconcileStudyChoices()
  validateAllDates()
  persistCurrentFileId()
}

function reconcileStudyChoices(): void {
  if (!vocabulary.ready) return
  selectedDocumentType.value = vocabulary.resolve('document_type', selectedDocumentType.value)
  for (const patient of [editedPatient.value, original.value.patient]) {
    patient.patientGenderName = vocabulary.resolve('gender', patient.patientGenderName) || patient.patientGenderName
  }
}

watch(() => vocabulary.groups, reconcileStudyChoices)

watch(currentItem, (item) => {
  if (item) loadCurrentItemData(item)
}, { immediate: true })

watch(
  [currentItem, sourceFileId, sourceMediaScope, isPdf, isVideo],
  ([item], _, onCleanup) => {
    const controller = new AbortController()
    onCleanup(() => {
      controller.abort()
      caseRequest?.abort()
    })
    patientExaminationOptions.value = []
    patientExaminationLoadError.value = ''
    isLoadingPatientExaminations.value = false
    isLoadingVideoAnonymization.value = false
    if (!isPdf.value) {
      selectedPatientExaminationOption.value = ''
      manualPatientExaminationId.value = ''
    }
    if (!item) return
    void fetchCaseResolution()
    void fetchVideoAnonymizationStatus(controller.signal)
    if (isPdf.value) void fetchPatientExaminationOptions(controller.signal)
  },
  { immediate: true }
)

const fetchNextItem = async () => {
  try {
    await anonymizationStore.fetchNext()
  } catch (error) {
    logger.error('next-item-load-failed', error)
  }
}

const dirty = computed(
  () =>
    editedAnonymizedText.value !== original.value.anonymizedText ||
    examinationDate.value !== original.value.examinationDate ||
    validationComment.value !== original.value.validationComment ||
    !areSortedStringArraysEqual(selectedTags.value, original.value.tags) ||
    !shallowEqual(editedPatient.value, original.value.patient)
)

// Concurrency guards
const isApproving = ref(false)
const rejecting = ref(false)
const isDeleting = ref(false)
const recordingCorrection = ref(false)
const actionPending = computed(() => isApproving.value || isDeleting.value || recordingCorrection.value)
let approvalViewActive = true
function isCurrentApproval(fileId: number): boolean {
  return approvalViewActive && resolveFileIdFromContext() === fileId
}

onBeforeUnmount(() => {
  approvalViewActive = false
})

const toggleImage = () => {
  showOriginal.value = !showOriginal.value
}

// ============================================================================
// Phase 2.2: Date Validation Functions
// ============================================================================

/**
 * Validate all dates and update error panel
 */
function validateAllDates() {
  const validator = new DateValidator()

  // Clear previous errors
  validationErrors.value = []
  dobErrorMessage.value = ''
  examDateErrorMessage.value = ''

  // Validate DOB
  if (editedPatient.value.patientDob) {
    const dobValue = editedPatient.value.patientDob

    if (DateConverter.validate(dobValue, 'German')) {
      dobDisplayFormat.value = 'Deutsch (TT.MM.JJJJ)'
    } else {
      dobDisplayFormat.value = ''
      dobErrorMessage.value = 'Ungültiges Format. Verwenden Sie TT.MM.JJJJ'
      validator.addField('Geburtsdatum', dobValue, 'German') // Will fail
    }
  } else {
    dobDisplayFormat.value = ''
  }

  // Validate Exam Date
  if (examinationDate.value) {
    const examValue = examinationDate.value

    if (DateConverter.validate(examValue, 'German')) {
      examDateDisplayFormat.value = 'Deutsch (TT.MM.JJJJ)'
    } else {
      examDateDisplayFormat.value = ''
      examDateErrorMessage.value = 'Ungültiges Format. Verwenden Sie TT.MM.JJJJ'
      validator.addField('Untersuchungsdatum', examValue, 'German') // Will fail
    }
  } else {
    examDateDisplayFormat.value = ''
  }

  // Validate DOB < ExamDate constraint
  if (dobISO.value && examISO.value) {
    validator.addConstraint(
      'DOB_BEFORE_EXAM',
      DateConverter.isBeforeOrEqual(dobISO.value, examISO.value),
      'Geburtsdatum muss vor oder am selben Tag wie das Untersuchungsdatum liegen'
    )
  }

  // Update validation errors
  if (validator.hasErrors()) {
    validationErrors.value = validator.getErrors()

    // Set specific error messages
    const errors = validator.getErrors()
    errors.forEach((error) => {
      if (error.includes('Geburtsdatum')) {
        dobErrorMessage.value = error.replace('Geburtsdatum: ', '')
      }
      if (error.includes('Untersuchungsdatum')) {
        examDateErrorMessage.value = error.replace('Untersuchungsdatum: ', '')
      }
    })
  }
}

/**
 * Handle DOB blur event - validate and convert format
 */
function onDobBlur() {
  const value = editedPatient.value.patientDob
  if (!value) {
    return
  }

  // Normalize to German for consistent UI entry format
  const germanDate = normalizeDateInputToGerman(value)
  if (germanDate) {
    editedPatient.value.patientDob = germanDate
    dobDisplayFormat.value = 'Deutsch (TT.MM.JJJJ)'
  }

  // Validate all dates
  validateAllDates()
}

/**
 * Handle Exam Date blur event - validate and convert format
 */
function onExamDateBlur() {
  const value = examinationDate.value
  if (!value) {
    return
  }

  // Normalize to German for consistent UI entry format
  const germanDate = normalizeDateInputToGerman(value)
  if (germanDate) {
    examinationDate.value = germanDate
    examDateDisplayFormat.value = 'Deutsch (TT.MM.JJJJ)'
  }

  // Validate all dates
  validateAllDates()
}

/**
 * Clear all validation errors
 */
function clearValidationErrors() {
  validationErrors.value = []
  dobErrorMessage.value = ''
  examDateErrorMessage.value = ''
}

// ============================================================================
// End Phase 2.2
// ============================================================================

const returnToOverview = async () => {
  try {
    if (!await router.push({ name: 'Anonymisierung Übersicht' })) return
  } catch (error) {
    logger.error('overview-navigation-failed', error)
  }
  toast.error({ text: 'Übersicht konnte nicht geöffnet werden.' })
}

const skipItem = async () => {
  if (!actionPending.value) await returnToOverview()
}

function toPositiveInteger(value: unknown): number | null {
  const parsed =
    typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN

  if (!Number.isFinite(parsed)) {
    return null
  }

  const normalized = Math.trunc(parsed)
  return normalized > 0 ? normalized : null
}

function resolveFileIdFromContext(): number | null {
  const fromSource = toPositiveInteger(sourceFileId.value)
  if (fromSource !== null) {
    return fromSource
  }
  return toPositiveInteger(sessionStorage.getItem('last:fileId'))
}

function firstDefinedProperty(payload: Record<string, unknown>, propertyNames: string[]): unknown {
  return firstDefined(propertyNames.map((propertyName) => payload[propertyName]))
}

function objectRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : null
}

function extractPatientExaminationId(payload: unknown): number | null {
  const payloadRecord = objectRecord(payload)
  if (!payloadRecord) {
    return null
  }

  const directMatch = toPositiveInteger(
    firstDefinedProperty(payloadRecord, [
      'patient_examination_id',
      'patient_examination',
      'patientExaminationId',
      'examination_id',
      'examinationId'
    ])
  )
  if (directMatch !== null) {
    return directMatch
  }

  const reportFile = objectRecord(
    firstDefinedProperty(payloadRecord, ['reportFile', 'report_file'])
  )
  if (reportFile) {
    const nestedMatch = extractPatientExaminationId(reportFile)
    if (nestedMatch !== null) {
      return nestedMatch
    }
  }

  const patientExamination = objectRecord(
    firstDefinedProperty(payloadRecord, ['patientExamination', 'patient_examination'])
  )
  if (patientExamination) {
    const nestedId = toPositiveInteger(patientExamination.id)
    if (nestedId !== null) {
      return nestedId
    }
  }

  const caseResolution = objectRecord(
    firstDefinedProperty(payloadRecord, ['caseResolution', 'case_resolution'])
  )
  if (caseResolution) {
    const nestedId = extractPatientExaminationId(caseResolution)
    if (nestedId !== null) {
      return nestedId
    }
  }

  return null
}

function extractPatientId(payload: unknown): number | null {
  if (!payload || typeof payload !== 'object') {
    return null
  }

  const payloadRecord = payload as Record<string, unknown>
  const directMatch = toPositiveInteger(
    payloadRecord.patient_id ?? payloadRecord.patientId ?? payloadRecord.pseudo_patient_id
  )
  if (directMatch !== null) {
    return directMatch
  }

  const patientObject = payloadRecord.patient
  if (patientObject && typeof patientObject === 'object') {
    const nestedId = toPositiveInteger((patientObject as Record<string, unknown>).id)
    if (nestedId !== null) {
      return nestedId
    }
  }

  return null
}

async function resolvePatientExaminationIdForPdf(
  pdfFileId: number,
  validateResponseData: unknown,
  approvedItem: unknown
): Promise<number | null> {
  const fromValidateResponse = extractPatientExaminationId(validateResponseData)
  if (fromValidateResponse !== null) {
    return fromValidateResponse
  }

  const fromCurrentItem = extractPatientExaminationId(approvedItem)
  if (fromCurrentItem !== null) {
    return fromCurrentItem
  }

  try {
    const { data: pdfDetail } = await axiosInstance.get<unknown>(
      r(endpoints.media.pdfDetail(pdfFileId))
    )
    const fromPdfDetail = extractPatientExaminationId(pdfDetail)
    if (fromPdfDetail !== null) {
      return fromPdfDetail
    }

    const patientId = extractPatientId(pdfDetail) ?? extractPatientId(approvedItem)
    if (patientId === null) {
      return null
    }

    const { data: timeline } = await axiosInstance.get<unknown>(
      r(endpoints.media.patientTimeline(patientId))
    )
    const results = rowsFromListResponse(timeline)
    const matchingItem = results.find((item: unknown) => {
      if (!isRecord(item)) {
        return false
      }
      const mediaType = stringFromUnknown(item.media_type)
      const entryId = toPositiveInteger(item.id)
      const rawPdfId = toPositiveInteger(item.raw_pdf_id)

      return (
        (mediaType === 'pdf' && entryId === pdfFileId) ||
        (mediaType === 'full_report' && rawPdfId === pdfFileId)
      )
    })

    return extractPatientExaminationId(matchingItem)
  } catch (_error) {
    logger.warn('pdf-examination-resolution-failed')
    return null
  }
}

const navigateAfterApproval = async (
  mediaKind: 'pdf' | 'video',
  approvedFileId: number,
  explicitPatientExaminationId: number | null,
  approvedItem: unknown,
  validateResponseData?: unknown
) => {
  if (mediaKind === 'video') {
    await router.push({
      name: 'Video-Untersuchung',
      query: {
        video: String(approvedFileId),
        ...(route.query.returnTo ? { returnTo: route.query.returnTo } : {})
      }
    })
    return
  }

  if (explicitPatientExaminationId !== null) {
    sessionStorage.setItem('last:patientExaminationId', String(explicitPatientExaminationId))
    await router.push(`/reporting/${String(explicitPatientExaminationId)}/report-editor`)
    toast.info({
      text: `PDF validiert. Gewählte Untersuchung ${String(explicitPatientExaminationId)} im Berichtseditor geöffnet.`
    })
    return
  }

  const resolvedPatientExaminationId = await resolvePatientExaminationIdForPdf(
    approvedFileId,
    validateResponseData,
    approvedItem
  )

  if (!isCurrentApproval(approvedFileId)) return

  if (resolvedPatientExaminationId !== null) {
    sessionStorage.setItem('last:patientExaminationId', String(resolvedPatientExaminationId))
    await router.push(`/reporting/${String(resolvedPatientExaminationId)}/report-editor`)
    toast.info({
      text: `PDF validiert. Patientenfall ${String(resolvedPatientExaminationId)} wurde automatisch zugeordnet und im Berichtseditor geöffnet.`
    })
    return
  }

  await fetchCaseResolution()
  if (!isCurrentApproval(approvedFileId)) return
  await router.push(caseResolutionRoute.value)
  toast.warning({
    text: 'Die automatische Fallzuordnung war nicht eindeutig. Bitte pruefen Sie den Ausnahmefall.'
  })
}

type ApprovalMediaKind = 'pdf' | 'video' | 'unknown'

function resolveApprovalMediaKind(): ApprovalMediaKind {
  if (sourceMediaScope.value === 'pdf' || sourceMediaScope.value === 'video') {
    return sourceMediaScope.value
  }
  if (isPdf.value) {
    return 'pdf'
  }
  if (isVideo.value) {
    return 'video'
  }
  return 'unknown'
}

function optionalNonEmpty(value: string | undefined): string | undefined {
  return value || undefined
}

function approvalDate(value: string | null): string {
  return DateConverter.toGerman(value || '') || ''
}

function buildApprovalValidationPayload(
  mediaKind: Exclude<ApprovalMediaKind, 'unknown'>
): AnonymizationValidationPayload {
  const payload: AnonymizationValidationPayload = {
    patient_first_name: editedPatient.value.patientFirstName,
    patient_last_name: editedPatient.value.patientLastName,
    ...(editedPatient.value.patientGenderName ? { patient_gender: editedPatient.value.patientGenderName } : {}),
    patient_dob: approvalDate(dobISO.value),
    examination_date: approvalDate(examISO.value),
    casenumber: stringOrEmpty(editedPatient.value.casenumber),
    anonymized_text: optionalNonEmpty(editedAnonymizedText.value),
    text: optionalNonEmpty(editedPatient.value.text),
    is_verified: 'true',
    file_type: mediaKind,
    center_name: stringOrEmpty(editedPatient.value.centerName),
    external_id: stringOrEmpty(editedPatient.value.externalId),
    external_id_origin: stringOrEmpty(editedPatient.value.externalIdOrigin),
    tags: selectedTags.value,
    validation_comment: stringOrEmpty(validationComment.value)
  }
  if (isPdf.value) {
    payload.document_type = selectedDocumentType.value
  }
  if (noMoreNamesConfirmation.value !== 'unknown') {
    payload.no_more_names_confirmed = noMoreNamesConfirmation.value === 'confirmed'
  }
  return payload
}

function persistApprovedReportFileId(responseData: unknown): void {
  if (!responseData || typeof responseData !== 'object') {
    return
  }
  const responseRecord = responseData as Record<string, unknown>
  const reportFileCandidate = responseRecord.reportFile ?? responseRecord.report_file
  if (!reportFileCandidate || typeof reportFileCandidate !== 'object') {
    return
  }
  const reportFileId = (reportFileCandidate as Record<string, unknown>).id
  if (typeof reportFileId === 'number') {
    sessionStorage.setItem('last:reportFileId', String(reportFileId))
  }
}

function applyApprovalErrorDetails(error: unknown): void {
  const payload = getApiErrorPayload(error)
  if (payload?.errorCode === 'examiner_identity_review_required') {
    toast.error({
      text: 'Die untersuchende Person konnte nicht eindeutig zugeordnet werden. Die Freigabe wurde nicht gespeichert. Bitte lassen Sie die Zuordnung durch die Administration prüfen.'
    })
    return
  }
  if (payload?.errorCode === 'identity_review_required') {
    toast.error({
      text: 'Die Patientenidentität konnte nicht eindeutig zugeordnet werden. Die Freigabe wurde nicht gespeichert. Bitte lassen Sie die Zuordnung durch die Administration prüfen.'
    })
    return
  }
  if (payload?.errorCode === 'processed_report_artifact_unavailable') {
    toast.error({
      text: 'Die anonymisierte PDF fehlt oder ist nicht lesbar bzw. inkonsistent. Bitte in der PDF-Korrektur speichern und prüfen, danach erneut bestätigen. Es wurde kein Bericht freigegeben.'
    })
    return
  }
  const backendMessage = payload?.error
  toast.error({
    text: backendMessage
      ? `Fehler beim Bestätigen: ${backendMessage}`
      : 'Fehler beim Bestätigen des Elements'
  })
}

interface ApprovalContext {
  mediaKind: Exclude<ApprovalMediaKind, 'unknown'>
  validationFileId: number
  approvedItem: SensitiveMeta
  approvedExaminationId: number | null
}

function approvalCanStart(): boolean {
  return Boolean(currentItem.value) && !actionPending.value && !rejecting.value
}

function approvalIsBlocked(): boolean {
  if (canApprove.value) {
    return false
  }
  logger.warn('approval-blocked')
  toast.warning({ text: approvalBlockReason.value })
  return true
}

function approvalContext(): ApprovalContext | null {
  const approvedItem = currentItem.value
  if (!approvedItem) {
    return null
  }

  const mediaKind = resolveApprovalMediaKind()
  if (mediaKind === 'unknown') {
    toast.error({ text: 'Bitte Medientyp auswählen, bevor bestätigt wird.' })
    return null
  }

  const validationFileId = resolveFileIdFromContext()
  if (validationFileId === null) {
    toast.error({
      text: 'Datei-ID konnte nicht bestimmt werden. Bitte Datei aus der Übersicht erneut öffnen.'
    })
    return null
  }

  return {
    mediaKind,
    validationFileId,
    approvedItem,
    approvedExaminationId: selectedPatientExaminationIdForRouting.value
  }
}

const approveItem = async () => {
  if (!approvalCanStart()) {
    return
  }
  documentTypeTouched.value = true
  editedPatient.value.anonymizedText = editedAnonymizedText.value

  if (approvalIsBlocked()) {
    return
  }

  const context = approvalContext()
  if (!context) {
    return
  }
  const validationPayload = buildApprovalValidationPayload(context.mediaKind)
  isApproving.value = true
  try {
    logger.info('approval-started')
    const response = await axiosInstance.post(
      r(endpoints.anonymization.validate(context.validationFileId)) +
        (vocabulary.cohortId === null ? '' : '?cohort_id=' + String(vocabulary.cohortId)),
      validationPayload
    )
    validation_drafts.clear(context.mediaKind, context.validationFileId)
    if (!isCurrentApproval(context.validationFileId)) return
    persistApprovedReportFileId(response.data)

    logger.info('approval-complete')
    toast.success({
      text:
        context.mediaKind === 'pdf'
          ? 'Anonymisierte PDF bestätigt und für den Hub-Transfer aufbewahrt'
          : 'Dokument bestätigt und Anonymisierung validiert'
    })

    await navigateAfterApproval(
      context.mediaKind,
      context.validationFileId,
      context.approvedExaminationId,
      context.approvedItem,
      response.data
    )
  } catch (error: unknown) {
    logger.error('approval-failed', error)
    applyApprovalErrorDetails(error)
  } finally {
    isApproving.value = false
  }
}

type ReviewTarget = { id: number; mediaType: 'pdf' | 'video' }

function reviewedFileIdentity(): ReviewTarget | null {
  // A metadata ID or a remembered session target cannot authorize deletion.
  const { fileId: id, mediaType } = props
  if (!Number.isSafeInteger(id) || id <= 0 || id !== sourceFileId.value) return null
  if (mediaType !== 'pdf' && mediaType !== 'video') return null
  if (mediaType !== sourceMediaScope.value ||
      isPdf.value !== (mediaType === 'pdf') || isVideo.value !== (mediaType === 'video')) return null
  return { id, mediaType }
}

function allowsDeletion(file: FileItem): boolean {
  return !file.importOnly && !file.quarantined && !isAnonymizationProcessing(file) &&
    !isUploadJobActive(file) && canUseImportAction(file, 'delete') &&
    !(file.mediaType === 'video' && anonymizationStore.isVideoReimportQueued(file.id)) &&
    !isHlsMaterializationActive(file)
}

const deletionTarget = computed(() => {
  const target = reviewedFileIdentity()
  if (!target) return null
  const matches = anonymizationStore.overview.filter(
    file => file.id === target.id && file.mediaType === target.mediaType
  )
  return matches.length === 1 && allowsDeletion(matches[0]) ? target : null
})

async function recordRejection({ id, mediaType }: ReviewTarget, decision: 'correction' | 'delete'): Promise<boolean> {
  const url = r(endpoints.anonymization.rejection(id, mediaType))
  try {
    const response = decision === 'delete'
      ? await axiosInstance.delete<unknown>(url)
      : await axiosInstance.post<unknown>(url)
    const result = objectRecord(response.data)
    if (result?.fileId === id && result.fileType === mediaType) return true
  } catch {
    toast.error({ text: 'Ablehnung konnte nicht bestätigt werden. Bitte Übersicht prüfen.' })
    return false
  }
  toast.error({ text: 'Datei stimmt nicht mit der Bestätigung überein. Bitte Übersicht prüfen.' })
  return false
}

async function rejectForCorrection(): Promise<boolean> {
  const target = reviewedFileIdentity()
  if (!target) {
    toast.error({ text: 'Datei für Ablehnung konnte nicht bestimmt werden.' })
    return false
  }
  const item = currentItem.value
  recordingCorrection.value = true
  try {
    if (!await recordRejection(target, 'correction')) return false
    const row = anonymizationStore.overview.find(
      file => file.id === target.id && file.mediaType === target.mediaType
    )
    if (row) row.previouslyRejected = true
    return approvalViewActive && currentItem.value === item
  } finally {
    recordingCorrection.value = false
  }
}

async function deleteRejectedFile(): Promise<void> {
  const target = deletionTarget.value
  const item = currentItem.value
  if (!rejecting.value || actionPending.value || !item || !target) return
  const { id, mediaType } = target
  if (!window.confirm(`${mediaType === 'pdf' ? 'PDF' : 'Video'} #${String(id)} dauerhaft löschen? Dies kann nicht rückgängig gemacht werden.`)) return

  isDeleting.value = true
  try {
    if (!await recordRejection(target, 'delete')) return
    validation_drafts.clear(mediaType, id)
    if (!approvalViewActive || currentItem.value !== item) return
    anonymizationStore.current = null
    toast.success({ text: 'Datei wurde gelöscht.' })
    await returnToOverview()
  } finally {
    isDeleting.value = false
  }
}

const navigateToCorrection = async () => {
  if (actionPending.value) return
  if (!currentItem.value) {
    toast.error({ text: 'Kein Element zur Korrektur ausgewählt.' })
    return
  }

  try {
    const correctionFileId = resolveFileIdFromContext()
    if (correctionFileId === null) {
      toast.error({ text: 'Datei-ID für Korrektur konnte nicht bestimmt werden.' })
      return
    }
    const media_type = sourceMediaScope.value || (isVideo.value ? 'video' : 'pdf')
    if (rejecting.value && !await rejectForCorrection()) return
    rememberValidationDraft(correctionFileId, media_type)
    await router.push({
      name: 'Anonymisierung Korrektur',
      params: { fileId: String(correctionFileId) },
      query: { mediaType: media_type }
    })
    toast.info({
      text: 'Eingaben für die Rückkehr zur Validierung vorgemerkt. Noch nicht bestätigt.'
    })
    return
  } catch (_error) {
    toast.error({ text: 'Korrektur konnte nicht geöffnet werden. Ihre Eingaben bleiben erhalten.' })
    return
  }
}

onMounted(async () => {
  void vocabulary.load()

  if (Number.isFinite(fileId) && scope) {
    mediaStore.setCurrentByKey(scope, fileId)
  }

  const initializedFromRoute = await initializeCurrentItemFromRouteContext()

  if (!initializedFromRoute && !anonymizationStore.current) {
    await fetchNextItem()
  }
})

const mediaTypeLabel = computed(() =>
  isPdf.value ? 'PDF-Dokument' : isVideo.value ? 'Video-Datei' : 'Unbekanntes Format'
)

const centerNameLabel = computed(() =>
  currentItem.value?.centerName ? `- ${currentItem.value.centerName}` : ''
)

const correctionAvailabilityLabel = computed(() =>
  isVideo.value ? 'Video-Korrektur verfügbar' : 'Text-Korrektur verfügbar'
)

const birthDateValidationMessage = computed(
  () => dobErrorMessage.value || 'Gültiges Geburtsdatum ist erforderlich.'
)

const examDateValidationMessage = computed(
  () =>
    examDateErrorMessage.value || 'Das Untersuchungsdatum darf nicht vor dem Geburtsdatum liegen.'
)

const previewToggleLabel = computed(() =>
  showOriginal.value ? 'Bearbeitetes Bild anzeigen' : 'Original anzeigen'
)

const previewTitle = computed(() => (isPdf.value ? 'PDF Vorschau' : 'Video Vorschau'))

const pdfSizeLabel = computed(
  () => Math.round((anonymizedPdfSrc.value?.length || 0) / 1024) || 'Nicht Verfügbar'
)

const anonymizationErrorLabel = computed(
  () => videoAnonymizationError.value || 'Anonymisierungsstatus ist nicht verfügbar.'
)

const rawVideoSourceLabel = computed(
  () => rawVideoPlaybackSourceUrl.value || rawVideoSrc.value || 'Nicht verfügbar'
)

const anonymizedVideoSourceLabel = computed(
  () => anonymizedVideoPlaybackSourceUrl.value || anonymizedVideoSrc.value || 'Nicht verfügbar'
)

const correctionTitle = computed(() => (isVideo.value ? 'Video-Korrektur' : 'PDF-Korrektur'))

const approvalButtonLabel = computed(() => (isApproving.value ? 'Wird bestätigt...' : 'Bestätigen'))

const processingFileCount = computed(() => anonymizationStore.processingFiles.length)
</script>

<style scoped>
.form-control:focus,
.form-select:focus {
  border-color: #80bdff;
  box-shadow: 0 0 0 0.2rem rgba(0, 123, 255, 0.25);
}

.media-viewer-container {
  height: 850px;
  overflow: hidden;
}

.comparison-video {
  width: 100%;
  max-height: 350px;
  border: 1px solid #dee2e6;
  border-radius: 0.25rem;
}

.correction-badge {
  font-size: 0.6em;
}

/* Dual Video/PDF Container Styles */
.dual-video-container .video-section {
  border: 1px solid #e9ecef;
  border-radius: 0.375rem;
  padding: 1rem;
  background-color: #f8f9fa;
}

.dual-video-container .video-section.raw-video {
  border-color: #dc3545;
  background-color: #fff5f5;
}

.dual-video-container .video-section.anonymized-video {
  border-color: #198754;
  background-color: #f0fff4;
}

/* Video validation status styles */
.alert.alert-warning {
  border-left: 4px solid #ffc107;
}

.alert.alert-success {
  border-left: 4px solid #198754;
}

.alert.alert-danger {
  border-left: 4px solid #dc3545;
}

.alert.alert-info {
  border-left: 4px solid #0dcaf0;
}

/* Video controls enhancement */
.video-controls .btn {
  min-width: 150px;
}

.video-controls .btn .spinner-border-sm {
  width: 0.875rem;
  height: 0.875rem;
}

.linkage-meta-box {
  height: 100%;
  padding: 0.75rem 0.875rem;
  border: 1px solid #e9ecef;
  border-radius: 0.5rem;
  background: #f8f9fa;
}

.linkage-meta-label {
  font-size: 0.72rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: #6c757d;
  margin-bottom: 0.35rem;
}

.linkage-meta-value {
  font-size: 0.95rem;
  color: #212529;
  word-break: break-word;
}
</style>
