<template>
  <div class="container-fluid py-4">
    <HubRecoveryReturnLink />
    <AnnotationLabelSelector
      v-model:scope="labelScope" :catalog="labelCatalog"
      :remember-for="authStore.user?.sub ?? authStore.user?.username"
      :disabled="videoStore.isSavingSegments || videoStore.isDraftSaving || validationRequestVideoId !== null"
      :before-change="confirmLabelContextChange" @catalog="applyLabelCatalog"
      @context-blocked="labelContextBlocked = $event"
    />
    <VideoFeedbackAlert
      v-if="errorMessage"
      :message="errorMessage"
      :tone="messageTone"
      :heading="messageHeading"
      @dismiss="clearErrorMessage"
    />
    <VideoFeedbackAlert
      v-if="successMessage"
      :message="successMessage"
      tone="success"
      heading="Erfolg:"
      @dismiss="clearSuccessMessage"
    />

    <div class="row">
      <div class="col-12">
        <h1>Video-Untersuchung</h1>
        <p>
          Wählen Sie ein Video aus, prüfen Sie die Segmente und setzen Sie die Dokumentation im
          nächsten Schritt fort.
        </p>
      </div>
    </div>

    <div class="row">
      <!-- Video Player Section -->
      <div class="col-lg-12">
        <div class="card">
          <div class="card-header pb-0">
            <h5 class="mb-0">Videoansicht</h5>
          </div>
          <div class="card-body">
            <!-- Video Selection -->
            <div class="mb-3">
              <label class="form-label">Video auswählen:</label>
              <div
                ref="videoDropdownRef"
                class="video-dropdown"
              >
                <button
                  type="button"
                  class="video-dropdown-trigger"
                  :disabled="isVideoDropdownLoading || !!videoDropdownLoadError || !hasVideos"
                  :aria-busy="isVideoDropdownLoading ? 'true' : 'false'"
                  :aria-expanded="isVideoDropdownOpen ? 'true' : 'false'"
                  aria-haspopup="listbox"
                  @click="toggleVideoDropdown"
                >
                  <span class="video-dropdown-trigger-content">
                    <span
                      v-if="isVideoDropdownLoading"
                      class="spinner-border spinner-border-sm"
                      aria-hidden="true"
                    ></span>
                    <span class="video-dropdown-trigger-text">{{ selectedVideoLabel }}</span>
                  </span>
                  <i class="ni ni-bold-right"></i>
                </button>
                <div
                  v-if="isVideoDropdownLoading"
                  class="video-dropdown-loading-panel"
                  data-test="video-dropdown-loading"
                  role="status"
                  aria-live="polite"
                >
                  <div class="video-dropdown-loading-heading">
                    {{ videoDropdownLoadingMessage }}
                  </div>
                  <div class="video-dropdown-loading-stages">
                    <span
                      class="video-dropdown-loading-stage"
                      :class="{ complete: !isLoadingVideoOverview }"
                    >
                      <span
                        v-if="isLoadingVideoOverview"
                        class="spinner-border spinner-border-sm"
                        aria-hidden="true"
                      ></span>
                      <i
                        v-else
                        class="ni ni-check-bold"
                        aria-hidden="true"
                      ></i>
                      Freigabestatus
                    </span>
                    <span
                      class="video-dropdown-loading-stage"
                      :class="{ complete: !isLoadingVideoList }"
                    >
                      <span
                        v-if="isLoadingVideoList"
                        class="spinner-border spinner-border-sm"
                        aria-hidden="true"
                      ></span>
                      <i
                        v-else
                        class="ni ni-check-bold"
                        aria-hidden="true"
                      ></i>
                      Videos und Labels
                    </span>
                  </div>
                </div>
                <div
                  v-else-if="videoDropdownLoadError"
                  class="video-dropdown-load-error"
                  data-test="video-dropdown-load-error"
                  role="alert"
                >
                  <span>{{ videoDropdownLoadError }}</span>
                  <button
                    type="button"
                    class="btn btn-outline-danger btn-sm mb-0"
                    @click="retryVideoDropdownLoad"
                  >
                    Erneut laden
                  </button>
                </div>
                <div
                  v-if="isVideoDropdownOpen && hasVideos"
                  class="video-dropdown-menu"
                  role="listbox"
                >
                  <div class="video-dropdown-search">
                    <input
                      v-model="videoDropdownSearch"
                      type="search"
                      class="video-dropdown-search-input"
                      placeholder="Video suchen..."
                      aria-label="Video suchen"
                      @click.stop
                      @keydown.stop
                    />
                  </div>
                  <div
                    class="video-dropdown-filters"
                    role="group"
                    aria-label="Videofilter"
                  >
                    <button
                      v-for="option in videoDropdownFilterOptions"
                      :key="option.value"
                      type="button"
                      class="video-dropdown-filter-button"
                      :class="{ active: videoDropdownFilter === option.value }"
                      @click.stop="videoDropdownFilter = option.value"
                    >
                      {{ option.label }}
                    </button>
                  </div>
                  <small v-if="metadataFailed" role="alert">
                    Einige Patientendaten konnten nicht geladen werden. Zum Wiederholen Liste erneut öffnen.
                  </small>
                  <small v-else-if="metadataLoading" role="status">Patientendaten werden geladen…</small>
                  <button
                    v-for="video in filteredSelectableVideos"
                    :key="video.id"
                    type="button"
                    class="video-dropdown-item"
                    :class="[
                      { 'video-dropdown-item-selected': selectedVideoId === video.id },
                      video.itemClass
                    ]"
                    @click="selectVideoFromDropdown(video.id)"
                  >
                    <div class="video-dropdown-main">
                      <span class="video-dropdown-title">
                        <i class="ni ni-button-play me-1"></i>
                        {{ video.title }}
                      </span>
                      <span
                        class="video-dropdown-status-badge"
                        :class="video.badgeClass"
                      >
                        {{ video.statusText }}
                      </span>
                    </div>
                    <div class="video-dropdown-meta">
                      <span>| Center: {{ video.centerName || 'Unbekannt' }}</span>
                      <span>| Geschlecht: {{ video.genderLabel }}</span>
                      <span>| Alter: {{ video.ageLabel }}</span>
                    </div>
                    <div
                      v-if="video.annotatorLabel"
                      class="video-dropdown-annotators"
                      :class="{
                        'video-dropdown-annotators-other': video.hasOtherAnnotator
                      }"
                      data-test="video-dropdown-annotators"
                    >
                      <i class="ni ni-single-02 me-1"></i>
                      {{ video.annotatorLabel }}
                    </div>
                  </button>
                  <div
                    v-if="filteredSelectableVideos.length === 0"
                    class="video-dropdown-empty"
                  >
                    Keine Videos gefunden.
                  </div>
                </div>
              </div>
              <small
                v-if="!hasVideos && !isVideoDropdownLoading && !videoDropdownLoadError"
                class="text-muted"
              >
                {{ noVideosMessage }}
              </small>

              <VideoAnnotatorControls
                v-if="selectedVideoId && canAnnotateSelectedVideo"
                v-model:principal-input="annotatorOverrideInput"
                :base-principal="baseAnnotatorPrincipal"
                :active-label="activeAnnotatorLabel"
                :can-apply="canApplyAnnotatorOverride"
                :override-active="isAnnotatorOverrideActive"
                @restart="restartVideoAnnotationAsOverride"
                @revert="revertVideoAnnotatorOverride"
              />
            </div>

            <div
              v-if="validationRequestVideoId !== null || lastValidationClickedVideoId !== null"
              class="mt-2 p-2 rounded validation-click-indicator"
              :class="
                selectedVideoId === activeValidationIndicatorVideoId
                  ? 'validation-click-indicator-active'
                  : 'validation-click-indicator-muted'
              "
            >
              <small class="fw-semibold">
                <i
                  class="ni me-1"
                  :class="isValidatingSegments ? 'ni-settings-gear-65' : 'ni-single-copy-04'"
                ></i>
                <span v-if="isValidatingSegments">
                  Validierung läuft für Video {{ validationRequestVideoId }}
                </span>
                <span
                  v-else-if="
                    activeValidationIndicatorVideoId &&
                    isSegmentCleanupPending(activeValidationIndicatorVideoId)
                  "
                >
                  Außerhalb-Frames werden für Video
                  {{ activeValidationIndicatorVideoId }} geschwärzt
                </span>
                <span v-else>
                  Letzte Segmentvalidierung für Video
                  {{ lastValidationClickedVideoId }}
                </span>
              </small>
            </div>

            <div
              v-if="!hasStreamableVideo && hasVideos"
              class="text-center text-muted py-5"
            >
              <i class="ni ni-button-play ni-3x"></i>
              <p class="mt-2">
                {{
                  selectedVideoId && !isSelectedVideoViewable
                    ? 'Dieses Video ist noch nicht für die Segmentansicht nutzbar'
                    : 'Video auswählen, um mit der Betrachtung zu beginnen'
                }}
              </p>

              <div
                v-if="selectedVideoId"
                class="alert alert-info mt-2"
              >
                <div class="d-flex align-items-center justify-content-center">
                  <i class="ni ni-user-run me-2"></i>
                  <div class="text-start">
                    <strong>Video {{ selectedVideoId }}:</strong>
                    {{ getVideoStatusIndicator(selectedVideoId) }}<br />
                    <small class="text-muted">
                      {{
                        isSelectedVideoViewable
                          ? 'Die Ansicht wird vorbereitet.'
                          : 'Bitte zuerst den erforderlichen Anonymisierungsschritt abschließen.'
                      }}
                    </small>
                  </div>
                </div>
              </div>
            </div>

            <div
              v-if="!hasVideos && !isVideoDropdownLoading && !videoDropdownLoadError"
              class="text-center text-muted py-5"
            >
              <i class="ni ni-collection ni-3x"></i>
              <p class="mt-2">{{ noVideosMessage }}</p>
              <small>
                Videos können über den Ordner Raw Videos hochgeladen werden. Nicht nutzbare Videos
                erscheinen in der Auswahl mit ihrem aktuellen Status.
              </small>
            </div>

            <div
              v-if="hasStreamableVideo"
              ref="videoContainerRef"
              class="video-container"
              :class="{ 'compact-fullscreen': isCompactMode }"
              @wheel="handleCompactWheel"
            >
              <button
                type="button"
                class="fullscreen-toggle"
                :aria-label="isCompactMode ? 'Vollbild verlassen' : 'Vollbild'"
                :title="isCompactMode ? 'Vollbild verlassen' : 'Vollbild'"
                @click="toggleFullscreen"
              >
                <i
                  class="ni"
                  :class="isCompactMode ? 'ni-settings-gear-65' : 'ni-tv-2'"
                ></i>
              </button>
              <video
                ref="videoRef"
                data-cy="video-player"
                crossorigin="use-credentials"
                preload="metadata"
                playsinline
                controlslist="nodownload noremoteplayback nofullscreen"
                disablepictureinpicture
                disableremoteplayback
                controls
                class="w-100 examination-video"
                @timeupdate="handleTimeUpdate"
                @loadedmetadata="onVideoLoaded"
                @play="onVideoPlay"
                @pause="onVideoPause"
                @ended="onVideoEnded"
                @error="onVideoError"
              >
                Ihr Browser unterstützt das Video-Element nicht.
              </video>
              <CompactAnnotationToolbar
                v-if="isCompactMode"
                ref="compactToolbarRef"
                :labels="timelineLabels"
                :selected-label="selectedLabelType"
                :open="isLabelSelectActive"
                :marking="isMarkingLabel"
                :draft-label="videoStore.draftSegment?.label || ''"
                :disabled="
                  isMarkingLabel
                    ? !canMutateSelectedSegments || videoStore.isDraftSaving
                    : !canStartLabeling
                "
                @toggle="isLabelSelectActive = !isLabelSelectActive"
                @select="selectLabel"
                @mark="isMarkingLabel ? finishLabelMarking() : startLabelMarking()"
              />
              <VideoLabelOverlay
                v-if="isLabelSelectActive && !isCompactMode"
                :labels="timelineLabels"
                :selected-label="selectedLabelType"
                @close="closeLabelOverlay"
                @select="selectLabelFromOverlay"
              />
              <VideoStatusCard
                v-if="selectedVideoId && !isCompactMode"
                :presentation="selectedVideoPresentation"
                :segment-count="timelineSegmentsForSelectedVideo.length"
                :examination-count="savedExaminations.length"
                :center-name="centerName"
                :duration="duration"
              />
            </div>
            <!-- Enhanced Timeline Component -->
            <div
              v-show="!isCompactMode"
              id="video-annotation-panel"
            >
              <div
                v-if="selectedVideoId && isSelectedVideoViewable"
                class="timeline-wrapper mt-3"
              >
                <!-- Timeline Controls -->
                <div
                  v-if="selectedVideoId && isSelectedVideoViewable"
                  class="timeline-controls mt-4"
                >
                  <div class="d-flex align-items-center gap-3">
                    <div
                      v-if="segmentSourceMode === 'prediction'"
                      class="alert alert-warning py-2 px-3 mb-0"
                    >
                      KI-Segmente können hier korrigiert werden. Beim Speichern werden die
                      Korrekturen als manuelle Annotation übernommen; die ursprüngliche
                      KI-Vorhersage bleibt erhalten.
                    </div>
                    <div class="d-flex align-items-center">
                      <label class="form-label mb-0 me-2">Neues Label setzen:</label>
                      <select
                        ref="labelSelectRef"
                        v-model="selectedLabelType"
                        class="form-select form-select-sm control-select"
                        data-cy="label-select"
                        :disabled="!canMutateSelectedSegments"
                        @change="onLabelSelect"
                        @focus="isLabelSelectActive = true"
                        @blur="isLabelSelectActive = false"
                      >
                        <option value="">Label auswählen...</option>
                        <option
                          v-for="label in timelineLabels"
                          :key="label.id"
                          :value="label.name"
                        >
                          {{ getTranslationForLabel(label.name) }}
                        </option>
                      </select>
                    </div>

                    <div class="d-flex align-items-center gap-2">
                      <button
                        v-if="!isMarkingLabel"
                        class="btn btn-success btn-sm control-button"
                        :disabled="!canStartLabeling"
                        data-cy="start-label-button"
                        @click="startLabelMarking"
                      >
                        <i class="ni ni-single-copy-04"></i>
                        Label-Start setzen
                      </button>

                      <button
                        v-if="isMarkingLabel"
                        class="btn btn-warning btn-sm control-button"
                        data-cy="finish-label-button"
                        :disabled="videoStore.isDraftSaving"
                        @click="finishLabelMarking"
                      >
                        <i class="ni ni-button-play"></i>
                        Label-Ende setzen
                      </button>

                      <button
                        v-if="isMarkingLabel"
                        class="btn btn-outline-secondary btn-sm control-button"
                        @click="cancelLabelMarking"
                      >
                        Abbrechen
                      </button>
                    </div>

                    <div class="ms-3 text-muted">
                      <p
                        v-if="videoStore.draftSegment && videoStore.draftSegment.startTime !== null"
                        class="mb-0"
                      >
                        Aktueller Label Start: {{ draftSegmentPresentation.start }}
                      </p>
                      Zeit: {{ formatTime(currentTime) }} / {{ formatTime(duration) }}
                    </div>
                  </div>

                  <!-- Draft-Info während Label-Erstellung -->
                  <div
                    v-if="videoStore.draftSegment"
                    class="alert alert-info mt-2 mb-0"
                  >
                    <small>
                      <i
                        class="ni ni-user-run align-middle me-1"
                        style="font-size: 16px"
                      ></i>
                      Label "{{ draftSegmentPresentation.label }}"
                      <span v-if="videoStore.draftSegment.endTime">
                        von {{ draftSegmentPresentation.start }} bis
                        {{ draftSegmentPresentation.end }}
                      </span>
                      <span v-else>
                        startet bei {{ draftSegmentPresentation.start }} - Ende beim nächsten Klick
                      </span>
                    </small>
                  </div>
                  <Timeline
                    :height="timelinePanelHeight"
                    :video="{ duration: duration || 1 }"
                    :video-end="
                      videoStore.currentVideo?.id === selectedVideoId ? videoStore.duration : undefined
                    "
                    :segments="timelineSegmentsForSelectedVideo"
                    :labels="timelineLabels"
                    :current-time="currentTime"
                    :jumpmarks="jumpmarks"
                    :is-playing="isPlaying"
                    :active-segment-id="selectedSegmentId"
                    :show-waveform="false"
                    :selection-mode="canMutateSelectedSegments"
                    @seek="handleTimelineSeek"
                    @play-pause="handlePlayPause"
                    @pause-for-step="pauseForStep"
                    @segment-select="handleSegmentSelect"
                    @segment-label-change="handleSegmentLabelChange"
                    @segment-resize="handleSegmentResize"
                    @segment-create="handleCreateSegment"
                    @segment-delete="handleSegmentDelete"
                    @undo-delete="undoDelete"
                    @time-selection="handleTimeSelection"
                  />
                  <div class="form-check form-switch mt-2 mb-0">
                    <input
                      id="electrical-lane-toggle"
                      v-model="showElectricalLane"
                      class="form-check-input"
                      type="checkbox"
                      data-test="electrical-lane-toggle"
                    />
                    <label class="form-check-label" for="electrical-lane-toggle">
                      Elektrische Messdaten (HF-Chirurgie) anzeigen
                    </label>
                  </div>
                  <ElectricalActivationLane
                    v-if="showElectricalLane && selectedVideoId !== null"
                    :video-id="selectedVideoId"
                    :current-time="currentTime"
                    @seek="seekToTime"
                  />
                  <ElectricalMeasurementLane
                    v-if="showElectricalLane && selectedVideoId !== null"
                    :video-id="selectedVideoId"
                    :duration="duration"
                    :current-time="currentTime"
                    @seek="seekToTime"
                  />
                  <small class="text-muted">
                    W halten + 1–0: Sprungmarke speichern/ersetzen. 1–0 drücken oder Zahl in der
                    Timeline anklicken zum Springen. Pro Video und Benutzer in diesem Browser gespeichert.
                  </small>
                  <div v-if="jumpmarkError" class="text-danger" role="alert">{{ jumpmarkError }}</div>
                  <div
                    class="timeline-height-handle"
                    role="separator"
                    tabindex="0"
                    aria-label="Timeline-Höhe ändern"
                    aria-orientation="horizontal"
                    :aria-valuemin="MIN_TIMELINE_HEIGHT"
                    :aria-valuemax="MAX_TIMELINE_HEIGHT"
                    :aria-valuenow="timelinePanelHeight"
                    @pointerdown="startTimelineResize"
                    @keydown="handleTimelineResizeKey"
                  />
                  <fieldset class="border rounded p-2 mb-2">
                    <legend class="float-none w-auto fs-6">
                      Springe zu Nächstem/Vorherigem Segment
                    </legend>
                    <div class="d-flex flex-wrap gap-3 mb-2">
                      <label
                        v-for="label in timelineLabels"
                        :key="label.id"
                      >
                        <input
                          v-model="navigationLabels"
                          type="checkbox"
                          :value="label.name"
                        />
                        {{ getTranslationForLabel(label.name) }}
                      </label>
                    </div>
                    <small class="d-block mb-2">
                      Keine Label-Auswahl: alle Segmente. Reihenfolge: Anfang → Mitte → Ende.
                    </small>
                    <div class="d-flex align-items-center gap-2">
                      <button
                        type="button"
                        class="btn btn-outline-primary mb-0"
                        data-test="segment-previous"
                        :disabled="!previousNavigationPoint || !videoRef"
                        @click="navigateSegment(-1)"
                      >
                        ← Zurück
                      </button>
                      <button
                        type="button"
                        class="btn btn-outline-primary mb-0"
                        data-test="segment-next"
                        :disabled="!nextNavigationPoint || !videoRef"
                        @click="navigateSegment(1)"
                      >
                        Weiter →
                      </button>
                      <span aria-live="polite"
                        >{{ navigationQueue.length }} Segmente in der Warteschlange</span
                      >
                    </div>
                  </fieldset>
                  <details
                    class="mt-2 text-muted shortcuts-details"
                    style="font-size: 0.85rem"
                  >
                    <summary
                      class="shortcuts-toggle"
                      aria-label="Shortcuts anzeigen"
                    >
                      <span class="shortcuts-icon">?</span>
                      <span>Shortcuts</span>
                    </summary>
                    <div class="mt-1 shortcuts-body">
                      O = Labelauswahl · ↑/↓ = Label wechseln · Enter = Label übernehmen · F =
                      Vollbild · , / . = Frame zurück/vor · K / L = 2s zurück/vor · Ctrl/Cmd + C =
                      Segment kopieren · Ctrl/Cmd + V = Segment einfügen · Ctrl/Cmd + Z = Löschen
                      rückgängig · Delete/Backspace = Segment löschen · Rechtsklick auf Segment =
                      Start/Ende tippen · + = Segment-Start · - = Segment-Ende · Esc = Abbrechen
                    </div>
                  </details>
                  <div
                    v-if="selectedVideoId && isSelectedVideoViewable"
                    class="mt-3 d-flex gap-2 flex-wrap align-items-center"
                  >
                    <select
                      v-model="segmentSourceMode"
                      class="form-select form-select-sm source-select"
                      @change="handleSegmentSourceChange"
                    >
                      <option value="manual">
                        Segmentannotation von {{ activeAnnotatorLabel }}
                      </option>
                      <option value="prediction">KI-Vorhersagen</option>
                      <option value="prediction_correction">KI-Korrekturen</option>
                    </select>

                    <select
                      v-model="selectedSegmentAiDatasetId"
                      class="form-select form-select-sm dataset-select"
                      data-test="segment-ai-dataset-select"
                      :disabled="isLoadingSegmentAiDatasets"
                    >
                      <option value="">Kein KI-Datensatz</option>
                      <option
                        v-for="dataset in segmentAiDatasetOptions"
                        :key="`${dataset.id}-${dataset.datasetType}`"
                        :value="String(dataset.id)"
                      >
                        {{ dataset.label }} · {{ dataset.datasetType }} · ID {{ dataset.id }}
                      </option>
                    </select>
                    <small
                      v-if="segmentAiDatasetError"
                      class="text-warning"
                    >
                      {{ segmentAiDatasetError }}
                    </small>

                    <button
                      class="btn btn-outline-secondary"
                      :disabled="!canMutateSelectedSegments"
                      @click="discardSegmentChanges"
                    >
                      Änderungen verwerfen
                    </button>

                    <button
                      class="btn"
                      :class="hasUnsavedChanges ? 'btn-primary' : 'btn-outline-secondary'"
                      :disabled="
                        !canMutateSelectedSegments ||
                        videoStore.isSavingSegments ||
                        videoStore.isDraftSaving
                      "
                      @click="saveSegmentChanges"
                    >
                      Segmentänderungen speichern
                    </button>

                    <button
                      v-if="segmentSourceMode === 'prediction'"
                      class="btn btn-primary"
                      :disabled="
                        timelineSegmentsForSelectedVideo.length === 0 ||
                        isImportingPredictionSegments ||
                        !canMutateSelectedSegments
                      "
                      @click="importPredictionSegmentsToCorrection"
                    >
                      {{ importPredictionButtonLabel }}
                    </button>
                  </div>

                  <VideoPredictionControls
                    v-if="selectedVideoId && isSelectedVideoViewable"
                    v-model:model-mode="predictionModelMode"
                    v-model:model-meta-id="selectedPredictionModelMetaId"
                    v-model:hugging-face-model-id="huggingFaceModelId"
                    :models="predictionModelOptions"
                    :running="isRerunningPredictionSegments"
                    :can-rerun="canRerunPredictionSegments"
                    :button-label="rerunPredictionButtonLabel"
                    @rerun="rerunPredictionSegmentsForSelectedVideo"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- ✅ Enhanced Validation Button with Status -->
        <div
          v-if="selectedVideoId && isSelectedVideoViewable"
          class="mt-3"
        >
          <div
            v-if="selectedVideoId === validationRequestVideoId"
            id="segment-validation-waiting-message"
            class="alert alert-info validation-submitted-alert"
            data-test="segment-validation-waiting"
            role="status"
            aria-live="assertive"
          >
            <strong>Validierung wurde gestartet.</strong>
            Die Segmentprüfung und das Schwärzen der Outside-Frames laufen. Bitte warten Sie und
            drücken Sie den Button nicht erneut. Der Status wird automatisch aktualisiert.
          </div>
          <!-- Show different button based on annotation status -->
          <div
            v-else-if="isAnnotationFinished(selectedVideoId)"
            class="alert alert-success d-flex align-items-center validation-status-alert"
          >
            <i class="ni ni-check-bold ni-2x me-3 text-success"></i>
            <div class="validation-status-body">
              <h6 class="mb-1">
                <i class="ni ni-chart-bar-32 me-1"></i>
                {{ segmentEditingHeading }}
              </h6>
              <small class="text-muted">
                <span v-if="canMutateSelectedSegments">
                  {{ segmentEditingDescription }}
                </span>
                <span v-else>
                  Alle {{ timelineSegmentsForSelectedVideo.length }} Segmente wurden überprüft und
                  als validiert markiert.
                </span>
              </small>
            </div>
            <button
              v-if="isAnnotatorOverrideActive"
              type="button"
              class="btn btn-outline-primary btn-sm ms-auto validation-edit-button"
              :disabled="
                segmentSourceMode === 'prediction' ||
                isValidatingSegments ||
                isRerunningPredictionSegments
              "
              :aria-busy="isValidatingSegments ? 'true' : 'false'"
              @click="handleValidateAndMark(selectedVideoId)"
            >
              <i
                class="ni me-1"
                :class="isValidatingSegments ? 'ni-settings-gear-65' : 'ni-check-bold'"
              ></i>
              {{ validationButtonLabel }}
            </button>
            <button
              v-else-if="!canMutateSelectedSegments"
              type="button"
              class="btn btn-outline-success btn-sm ms-auto validation-edit-button"
              @click="enableSegmentEditing"
            >
              <i class="ni ni-single-copy-04 me-1"></i>
              Segmente bearbeiten
            </button>
          </div>

          <div
            v-else-if="selectedVideoId !== null && isSegmentCleanupPending(selectedVideoId)"
            class="alert alert-info d-flex align-items-center validation-processing-alert"
            data-test="segment-cleanup-processing"
            role="status"
            aria-live="polite"
          >
            <i class="ni ni-settings-gear-65 ni-2x me-3 text-info"></i>
            <div class="validation-status-body">
              <h6 class="mb-1">
                <i class="ni ni-tv-2 me-1"></i>
                Außerhalb-Frames werden geschwärzt
              </h6>
              <small class="text-muted">
                Die Segmentprüfung ist gespeichert. Das Video wird erst als validiert angezeigt,
                wenn die geschwärzten Outside-Frames erzeugt und geprüft wurden.
              </small>
            </div>
          </div>

          <div
            v-else-if="selectedVideoId !== null && isSegmentCleanupFailed(selectedVideoId)"
            class="alert alert-warning d-flex align-items-center validation-failed-alert"
            data-test="segment-cleanup-failed"
            role="alert"
          >
            <i class="ni ni-settings ni-2x me-3 text-warning"></i>
            <div class="validation-status-body">
              <h6 class="mb-1">Nachverarbeitung prüfen</h6>
              <small class="text-muted">
                {{ getVideoSegmentAnnotationStatus(selectedVideoId) === 'cleanup_required'
                  ? 'Die Prüfung der Außerhalb-Frames steht noch aus.'
                  : 'Die Prüfung der Außerhalb-Frames ist fehlgeschlagen.' }}
                <span v-if="selectedPostValidationRebuildDetails">
                  {{ selectedPostValidationRebuildDetails }}
                </span>
              </small>
            </div>
          </div>

          <div
            v-if="
              selectedVideoId !== null &&
              !isSegmentCleanupPending(selectedVideoId) &&
              !isAnnotationFinished(selectedVideoId) &&
              (canMutateSelectedSegments || selectedVideoId === validationRequestVideoId)
            "
            class="d-flex flex-column align-items-center"
          >
            <button
              class="btn validation-action-button d-inline-flex align-items-center justify-content-center gap-2"
              :class="{
                'validation-action-button-pending': selectedVideoId === validationRequestVideoId
              }"
              :disabled="
                segmentSourceMode === 'prediction' ||
                isValidatingSegments ||
                isSegmentCleanupPending(selectedVideoId)
              "
              :aria-busy="isValidatingSegments ? 'true' : 'false'"
              :aria-describedby="
                selectedVideoId === validationRequestVideoId
                  ? 'segment-validation-waiting-message'
                  : undefined
              "
              @click="handleValidateAndMark(selectedVideoId)"
            >
              <!-- Remove mark validated when keeping outside segments for training -->
              <i
                class="ni validation-action-icon"
                :class="isValidatingSegments ? 'ni-settings-gear-65' : 'ni-check-bold'"
              ></i>
              <span>
                {{ validationActionLabel }}
              </span>
            </button>
          </div>

          <div class="d-flex justify-content-center mt-2">
            <button
              type="button"
              class="btn btn-outline-primary btn-sm"
              data-test="repair-transfer-media-button"
              :disabled="isValidatingSegments || isBlackeningOutsideSegments"
              @click="repairVideoId = selectedVideoId"
            >
              Video für Transfer reparieren
            </button>
          </div>
          <VideoProvenanceRepairPanel
            v-if="repairVideoId !== null"
            :key="repairVideoId"
            :video-id="repairVideoId"
            @before-request="videoRef?.pause()"
            @close="repairVideoId = null"
          />
          <div class="d-flex justify-content-center mt-2">
            <button
              type="button"
              class="btn btn-outline-dark btn-sm d-inline-flex align-items-center justify-content-center gap-2"
              data-test="blacken-outside-segments-button"
              :disabled="!canBlackenOutsideSegments"
              :aria-busy="isBlackeningOutsideSegments ? 'true' : 'false'"
              @click="blackenOutsideSegmentsForSelectedVideo"
            >
              <i
                class="ni"
                :class="isBlackeningOutsideSegments ? 'ni-settings-gear-65' : 'ni-tv-2'"
              ></i>
              <span>
                {{ blackeningButtonLabel }}
              </span>
            </button>
          </div>

          <p
            v-if="!isAnnotationFinished(selectedVideoId) && segmentSourceMode !== 'prediction'"
            class="text-muted text-center mt-2 mb-0"
            style="font-size: 0.9rem"
          >
            <i
              class="ni ni-user-run"
              style="font-size: 16px; vertical-align: middle"
            ></i>
            Markiert alle Segmente als überprüft und startet die Nachverarbeitung: Outside-Frames
            schwärzen und prüfen.
          </p>
        </div>
      </div>

      <!-- Centralized reporting handoff -->
      <div class="col-lg-12">
        <div class="card">
          <div class="card-header pb-0">
            <h5 class="mb-0">
              <i class="ni ni-single-copy-04 me-2"></i>
              Klinische Dokumentation
            </h5>
            <small
              v-if="currentMarker"
              class="text-muted"
            >
              Zeitpunkt: {{ formatTime(currentMarker.timestamp) }}
            </small>
            <div
              v-if="selectedVideoId && canAnnotateSelectedVideo"
              class="mt-2"
            >
              <div class="alert alert-info alert-sm mb-0">
                <i class="ni ni-user-run me-1"></i>
                <strong>Video {{ selectedVideoId }}:</strong>
                Die klinische Dokumentation erfolgt im nächsten Schritt.
              </div>
            </div>
          </div>
          <div class="card-body">
            <div class="text-center text-muted py-5 px-3">
              <i class="ni ni-collection ni-3x mb-3 text-muted"></i>
              <h6>Dokumentation fortsetzen</h6>
              <p class="mb-3">
                Wechseln Sie zur Dokumentation, um den Fall weiter zu bearbeiten und den Bericht zu
                vervollständigen.
              </p>
              <p class="small text-muted mb-4">
                Öffnen Sie dort den passenden Patientenfall und führen Sie die Dokumentation weiter.
              </p>
              <button
                class="btn btn-primary"
                type="button"
                :disabled="openingReporting"
                @click="openReporting()"
              >
                Zur Dokumentation wechseln
              </button>
              <button
                v-if="
                  selectedVideoId !== null &&
                  getVideoAnonymizationStatus(selectedVideoId) === 'validated' &&
                  isAnnotationFinished(selectedVideoId)
                "
                class="btn btn-outline-primary ms-2"
                type="button"
                :disabled="openingReporting || (selectedSegmentId !== null && !reportSegment)"
                @click="openReporting('evidence')"
              >
                {{ selectedSegmentId === null ? 'Videobilder für den Bericht auswählen' : 'Segmentbild für den Bericht auswählen' }}
              </button>
            </div>
          </div>
        </div>

        <!-- Saved Examinations List -->
        <div
          v-if="savedExaminations.length > 0"
          class="card mt-3"
        >
          <div class="card-header pb-0">
            <h6 class="mb-0">Gespeicherte Untersuchungen</h6>
          </div>
          <div
            class="card-body"
            data-cy="saved-examinations"
          >
            <div class="list-group list-group-flush">
              <div
                v-for="exam in savedExaminations"
                :key="exam.id"
                class="list-group-item d-flex justify-content-between align-items-center px-0"
              >
                <div>
                  <small class="text-muted">{{ formatTime(exam.timestamp) }}</small>
                  <div>{{ exam.examination_type || 'Untersuchung' }}</div>
                </div>
                <div>
                  <button
                    class="btn btn-sm btn-outline-primary me-2"
                    @click="jumpToExamination(exam)"
                  >
                    <i class="ni ni-button-play"></i>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import HubRecoveryReturnLink from '@/components/Export/HubRecoveryReturnLink.vue'
import VideoProvenanceRepairPanel from './VideoProvenanceRepairPanel.vue'
import ElectricalMeasurementLane from './ElectricalMeasurementLane.vue'
import ElectricalActivationLane from './ElectricalActivationLane.vue'
import { loadElectricalLaneEnabled, saveElectricalLaneEnabled } from './electricalLane'
import { ref, shallowRef, triggerRef, computed, onMounted, onUnmounted, watch, nextTick } from 'vue'
import { useStudyVocabularyStore } from '@/stores/studyVocabularyStore'
import {
  useVideoStore,
  type PredictionModelMeta,
  type RerunPredictionSegmentsPayload,
  type RerunPredictionSegmentsResponse,
  type Segment,
  type SegmentAnnotationStatus,
  type SegmentSourceKind,
  type Video
} from '@/stores/videoStore'
import { useAnonymizationStore } from '@/stores/anonymizationStore'
import { useMediaTypeStore } from '@/stores/mediaTypeStore'
import axiosInstance, { r } from '@/api/axiosInstance'
import { endpoints } from '@/types/api/endpoints'
import { fetchAiDatasetOptions, type AiDatasetOption } from '@/api/aiDatasetApi'
import Timeline from '@/components/VideoExamination/Timeline.vue'
import VideoFeedbackAlert from './VideoFeedbackAlert.vue'
import VideoStatusCard from './VideoStatusCard.vue'
import CompactAnnotationToolbar from './CompactAnnotationToolbar.vue'
import VideoLabelOverlay from './VideoLabelOverlay.vue'
import VideoAnnotatorControls from './VideoAnnotatorControls.vue'
import VideoPredictionControls from './VideoPredictionControls.vue'
import { storeToRefs } from 'pinia'
import { formatTime } from '@/utils/videoUtils'
import AnnotationLabelSelector from '@/components/AnnotationLabelSelector.vue'
import { useAnnotationLabels } from '@/composables/useAnnotationLabels'
import type { AnnotationLabelCatalog } from '@/api/annotationLabelsApi'
import { buildVideoPlaybackUrls } from '@/utils/mediaUrls'
import { useAuthenticatedVideoStream } from '@/composables/useAuthenticatedVideoStream'
import { useRoute, useRouter } from 'vue-router'
import { useAuthKcStore } from '@/stores/auth_kc'
import {
  clearAnnotatorOverride,
  getAnnotatorPrincipalFromAuthUser,
  loadAnnotatorOverride,
  saveAnnotatorOverride
} from '@/utils/annotationPrincipal'
import {
  buildSegmentNavigationPoints,
  getAdjacentNavigationPoints,
  getNavigableSegments
} from './segmentNavigation'
import {
  getAgeFromDob,
  getValidatedAnnotatorLabel,
  getVideoDropdownItemClass as getDropdownItemClass,
  getVideoDropdownStatusBadgeClass as getDropdownStatusBadgeClass,
  getVideoDropdownStatusText as getDropdownStatusText,

  normalizeValidatedAnnotators,
  resolveVideoDropdownStatus,
  type VideoDropdownFilter,
  type VideoDropdownStatus
} from './videoDropdownPresentation'

const route = useRoute() // ①
const router = useRouter()
// ------------------------------------------------------------------
// pick the number once when the view is created
// ------------------------------------------------------------------
const initialVideoId = Number(route.query.video ?? '') || null

const MIN_TIMELINE_HEIGHT = 180
const MAX_TIMELINE_HEIGHT = 800
const timelinePanelHeight = ref(216)
let timelineResize: { pointerId: number; startY: number; startHeight: number } | null = null

const setTimelineHeight = (height: number): void => {
  timelinePanelHeight.value = Math.max(MIN_TIMELINE_HEIGHT, Math.min(MAX_TIMELINE_HEIGHT, height))
}

const stopTimelineResize = (): void => {
  timelineResize = null
  window.removeEventListener('pointermove', moveTimelineResize)
  window.removeEventListener('pointerup', endTimelineResize)
  window.removeEventListener('pointercancel', endTimelineResize)
  window.removeEventListener('blur', stopTimelineResize)
}

const moveTimelineResize = (event: PointerEvent): void => {
  if (!timelineResize || event.pointerId !== timelineResize.pointerId) {
    return
  }
  setTimelineHeight(timelineResize.startHeight + event.clientY - timelineResize.startY)
}

const endTimelineResize = (event: PointerEvent): void => {
  if (event.pointerId === timelineResize?.pointerId) {
    stopTimelineResize()
  }
}

const startTimelineResize = (event: PointerEvent): void => {
  if (event.button !== 0 || timelineResize) {
    return
  }
  event.preventDefault()
  if (event.currentTarget instanceof HTMLElement) {
    event.currentTarget.focus()
  }
  timelineResize = {
    pointerId: event.pointerId,
    startY: event.clientY,
    startHeight: timelinePanelHeight.value
  }
  window.addEventListener('pointermove', moveTimelineResize)
  window.addEventListener('pointerup', endTimelineResize)
  window.addEventListener('pointercancel', endTimelineResize)
  window.addEventListener('blur', stopTimelineResize)
}

const handleTimelineResizeKey = (event: KeyboardEvent): void => {
  event.stopPropagation()
  switch (event.key) {
    case 'ArrowUp':
      setTimelineHeight(timelinePanelHeight.value - 56)
      break
    case 'ArrowDown':
      setTimelineHeight(timelinePanelHeight.value + 56)
      break
    case 'Home':
      setTimelineHeight(MIN_TIMELINE_HEIGHT)
      break
    case 'End':
      setTimelineHeight(MAX_TIMELINE_HEIGHT)
      break
    default:
      return
  }
  event.preventDefault()
}

interface ExaminationMarker {
  id: string
  timestamp: number
  examination_data?: unknown
}

interface SavedExamination {
  id: number
  timestamp: number
  examination_type?: string
  data?: unknown
}

interface CreateSegmentEvent {
  label: string
  start: number
  end: number
}

interface SegmentValidationSummary {
  validationComplete: boolean
  validatedOutsideSegmentCount: number
}

interface VideoSensitiveMeta {
  patientDob?: string | null
  patient_dob?: string | null
  patientGenderName?: string | null
  patient_gender_name?: string | null
}

type MessageTone = 'hint' | 'danger'

type UnknownRecord = Record<string, unknown>

const asRecord = (value: unknown): UnknownRecord =>
  value !== null && typeof value === 'object' ? (value as UnknownRecord) : {}

const getRequestErrorData = (error: unknown): UnknownRecord => {
  const response = asRecord(asRecord(error).response)
  return asRecord(response.data)
}

const getRequestErrorMessage = (error: unknown, fallback = 'Unbekannter Fehler'): string => {
  const errorRecord = asRecord(error)
  const data = getRequestErrorData(error)
  const message = data.detail ?? data.error ?? data.message ?? errorRecord.message
  return typeof message === 'string' ? message : fallback
}

const stringValueOr = (value: unknown, fallback = ''): string =>
  typeof value === 'string' ? value : fallback

const displayValue = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    ? String(value)
    : ''

const rejectedUnknown = (error: unknown): Promise<never> =>
  Promise.reject(error instanceof Error ? error : new Error(getRequestErrorMessage(error)))

// Store setup
const videoStore = useVideoStore()
const { catalog: labelCatalog, scope: labelScope, studyCohortId, presentLabels, applyCatalog } = useAnnotationLabels()
const labelContextBlocked = ref(false)
const getTranslationForLabel = (name: string): string => videoStore.getTranslationForLabel(name)
function confirmLabelContextChange(): boolean {
  return !videoStore.draftSegment || window.confirm('Label-Auswahl ändern? Eine nicht mehr zulässige Markierung wird verworfen; gespeicherte Segmente bleiben erhalten.')
}
function applyLabelCatalog(catalog: AnnotationLabelCatalog | null): void {
  applyCatalog(catalog)
  videoStore.setAnnotationLabelCatalog(catalog)
  if (catalog === null) return
  const allowed = new Set(catalog.labels.map((label) => label.name))
  if (videoStore.draftSegment && !allowed.has(videoStore.draftSegment.label)) {
    videoStore.cancelDraft()
    showSuccessMessage('Die nicht mehr zulässige Label-Markierung wurde nach Bestätigung verworfen.')
  }
  if (!allowed.has(selectedLabelType.value)) selectedLabelType.value = catalog.labels[0]?.name ?? ''
}
const mediaStore = useMediaTypeStore()
const authStore = useAuthKcStore()
const videoStoreRefs = storeToRefs(videoStore)

const { videoList } = videoStoreRefs
const predictionModels = Reflect.has(videoStoreRefs, 'predictionModels')
  ? videoStoreRefs.predictionModels
  : ref<PredictionModelMeta[]>([])
const defaultHuggingfaceModelId = Reflect.has(videoStoreRefs, 'defaultHuggingfaceModelId')
  ? videoStoreRefs.defaultHuggingfaceModelId
  : ref('')
const defaultPredictionLabelsetName = Reflect.has(videoStoreRefs, 'defaultPredictionLabelsetName')
  ? videoStoreRefs.defaultPredictionLabelsetName
  : ref('')

const videos = computed(() => videoList.value.videos)

const { allSegments: rawSegments } = storeToRefs(videoStore)

const anonymizationStore = useAnonymizationStore()

const { overview } = storeToRefs(anonymizationStore)

// Build once per list change instead of scanning both lists for every dropdown row.
const videosById = computed(() => new Map(videos.value.map((video) => [video.id, video])))
const videoOverviewById = computed(
  () => new Map(overview.value.filter((item) => item.mediaType === 'video').map((item) => [item.id, item]))
)

// Use spread operator to convert readonly array to mutable array
const timelineLabels = computed(() => {
  const storeLabels = videoStore.labels
  return presentLabels(storeLabels).map((label) => ({ ...label, color: label.color ?? undefined }))
})

function getVideoOverviewItem(videoId: number) {
  return videoOverviewById.value.get(videoId)
}

const openingReporting = ref(false)
function reportingHandoffTarget(
  videoId: number,
  examinationId: number | null | undefined,
  destination: 'case' | 'evidence',
  segmentId?: number
) {
  const query = {
    fileId: String(videoId),
    mediaType: 'video',
    returnTo: `/video-untersuchung?video=${String(videoId)}`
  }
  if (typeof examinationId !== 'number' || !Number.isSafeInteger(examinationId) || examinationId <= 0) {
    return { path: '/reporting/case-resolution', query }
  }
  if (destination === 'evidence') {
    return {
      path: `/reporting/${String(examinationId)}/frame-selector`,
      query: { video: String(videoId), ...(segmentId ? { segment: String(segmentId) } : {}) }
    }
  }
  return {
    path: '/reporting/case-setup',
    query: { ...query, patient_examination_id: String(examinationId) }
  }
}

function canOpenEvidence(videoId: number, segmentId?: number): boolean {
  return selectedSegmentId.value === (segmentId ?? null) &&
    reportSegment.value?.id === segmentId &&
    getVideoAnonymizationStatus(videoId) === 'validated' &&
    isAnnotationFinished(videoId)
}

async function openReporting(destination: 'case' | 'evidence' = 'case'): Promise<void> {
  const videoId = selectedVideoId.value
  if (videoId === null) {
    await router.push('/reporting/case-setup')
    return
  }
  const segmentId = reportSegment.value?.id
  openingReporting.value = true
  try {
    const { data } = await axiosInstance.get<{
      linkedPatientExaminationId?: number | null
      pseudoExamination?: { linkedPatientExaminationId?: number | null } | null
    }>(r(endpoints.media.videoCaseResolution(videoId)))
    if (selectedVideoId.value !== videoId) return
    if (destination === 'evidence' && !canOpenEvidence(videoId, segmentId)) return
    const examinationId =
      data.linkedPatientExaminationId ?? data.pseudoExamination?.linkedPatientExaminationId
    await router.push(reportingHandoffTarget(videoId, examinationId, destination, segmentId))
  } catch (error) {
    showErrorMessage(
      `Die Fallzuordnung konnte nicht geladen werden: ${getRequestErrorMessage(error)}`
    )
  } finally {
    openingReporting.value = false
  }
}

function getVideoAnonymizationStatus(videoId: number): string {
  return getVideoOverviewItem(videoId)?.anonymizationStatus || 'unknown'
}

function canViewProcessedVideo(videoId: number): boolean {
  const item = getVideoOverviewItem(videoId)
  if (
    item?.anonymizationStatus === 'done_processing_anonymization' ||
    item?.anonymizationStatus === 'validated'
  ) {
    return true
  }
  if (item) {
    return false
  }

  const video = videosById.value.get(videoId)
  if (!video) {
    return false
  }
  const status = video.status.trim().toLowerCase()
  if (!status) {
    return false
  }

  return status !== 'in_progress'
}

function isAnnotationFinished(videoId: number): boolean {
  return getVideoSegmentAnnotationStatus(videoId) === 'validated'
}

function hasValidatedOutsideSegments(videoId: number): boolean {
  const summary = segmentValidationSummaryByVideoId.value[videoId]
  return (
    videoId in segmentValidationSummaryByVideoId.value &&
    summary.validationComplete &&
    summary.validatedOutsideSegmentCount > 0
  )
}

function getVideoSegmentAnnotationStatus(videoId: number): SegmentAnnotationStatus {
  const video = videosById.value.get(videoId)
  if (video?.segmentAnnotationStatus) {
    return video.segmentAnnotationStatus
  }
  return video?.segmentAnnotationsValidated ? 'validated' : 'not_started'
}

function isSegmentCleanupPending(videoId: number): boolean {
  const status = getVideoSegmentAnnotationStatus(videoId)
  return status === 'cleanup_queued' || status === 'cleanup_running'
}

function isSegmentCleanupFailed(videoId: number): boolean {
  const status = getVideoSegmentAnnotationStatus(videoId)
  return status === 'cleanup_failed' || status === 'cleanup_required'
}

// Reactive data
const selectedVideoId = ref<number | null>(initialVideoId)
const currentTime = ref<number>(0)
const PLAYBACK_UI_UPDATE_INTERVAL_MS = 100
let playbackUiUpdateTimer: ReturnType<typeof setTimeout> | null = null
let pendingPlaybackTime: number | null = null
const duration = ref<number>(0)
const isPlaying = ref<boolean>(false) // ✅ NEW: Track video playing state
const examinationMarkers = ref<ExaminationMarker[]>([])
const savedExaminations = ref<SavedExamination[]>([])
const currentMarker = ref<ExaminationMarker | null>(null)
const selectedLabelType = ref<string>('')
const isLabelSelectActive = ref<boolean>(false)
const isMarkingLabel = computed(
  () =>
    videoStore.draftSegment !== null && videoStore.draftSegment.videoId === selectedVideoId.value
)
const labelMarkingStart = ref<number>(0)
const selectedSegmentId = ref<number | null>(null)
const isInitialLoading = ref<boolean>(true)
const isLoadingVideoOverview = ref<boolean>(true)
const isLoadingVideoList = ref<boolean>(true)
const videoDropdownLoadError = ref<string>('')
const lastValidationClickedVideoId = ref<number | null>(null)
const validationRequestVideoId = ref<number | null>(null)
const segmentSourceMode = ref<SegmentSourceKind>('manual')
const segmentAiDatasetOptions = ref<AiDatasetOption[]>([])
const isLoadingSegmentAiDatasets = ref<boolean>(false)
const segmentAiDatasetError = ref<string>('')
const isImportingPredictionSegments = ref<boolean>(false)
const predictionModelMode = ref<'local' | 'huggingface'>('local')
const selectedPredictionModelMetaId = ref<number | null>(null)
const huggingFaceModelId = ref<string>('')
const isRerunningPredictionSegments = ref<boolean>(false)
const annotatorOverride = ref<string | null>(null)
const annotatorOverrideInput = ref<string>('')

// Video detail and metadata like VideoClassificationComponent
const videoDetail = ref<Record<string, never> | null>(null)
const videoMeta = ref<{ duration: number } | null>(null)

// Error and success messages for Bootstrap alerts
const errorMessage = ref<string>('')
const messageTone = ref<MessageTone>('hint')
const successMessage = ref<string>('')
const isFullscreen = ref<boolean>(false)
const isFallbackFullscreen = ref(false)
const isCompactMode = computed(() => isFullscreen.value || isFallbackFullscreen.value)
const compactToolbarRef = ref<InstanceType<typeof CompactAnnotationToolbar> | null>(null)
let savedBodyOverflow: string | null = null
let fullscreenRequestPending = false
let fullscreenDisposed = false
let wheelAccumulator = 0
let lastWheelTime = 0
const setFallbackFullscreen = (active: boolean): void => {
  isFallbackFullscreen.value = active
  const popover: Partial<Pick<HTMLElement, 'showPopover' | 'hidePopover'>> | null =
    videoContainerRef.value
  if (active) {
    savedBodyOverflow ??= document.body.style.overflow
    document.body.style.overflow = 'hidden'
    videoContainerRef.value?.setAttribute('popover', 'manual')
    popover?.showPopover?.()
  } else {
    popover?.hidePopover?.()
    videoContainerRef.value?.removeAttribute('popover')
    if (savedBodyOverflow !== null) document.body.style.overflow = savedBodyOverflow
    savedBodyOverflow = null
  }
}
const isValidatingSegments = computed(() => validationRequestVideoId.value !== null)
const repairVideoId = ref<number | null>(null)
const outsideBlackeningRequestVideoIds = ref<Set<number>>(new Set())
const segmentValidationSummaryByVideoId = ref<Record<number, SegmentValidationSummary>>({})
const fpsNormalizationVideoId = ref<number | null>(null)
let fpsNormalizationPollTimer: ReturnType<typeof setTimeout> | null = null
let selectedVideoLoadSerial = 0

const waitForLoadingOrder = (): Promise<void> => nextTick()

const isBlackeningOutsideSegments = computed(
  () =>
    selectedVideoId.value !== null &&
    outsideBlackeningRequestVideoIds.value.has(selectedVideoId.value)
)
const activeValidationIndicatorVideoId = computed(
  () => validationRequestVideoId.value ?? lastValidationClickedVideoId.value
)

// Template refs
const videoRef = ref<HTMLVideoElement | null>(null)
const videoContainerRef = ref<HTMLElement | null>(null)
const labelSelectRef = ref<HTMLSelectElement | null>(null)
const videoDropdownRef = ref<HTMLElement | null>(null)
const isVideoDropdownOpen = ref<boolean>(false)
const videoDropdownSearch = ref<string>('')
const videoDropdownFilter = ref<VideoDropdownFilter>('all')
const vocabulary = useStudyVocabularyStore()
const videoSensitiveMetaMap = shallowRef<Record<number, VideoSensitiveMeta>>({})
// Video Dropdown Watcher

const cancelPlaybackUiUpdate = (): void => {
  if (playbackUiUpdateTimer !== null) {
    clearTimeout(playbackUiUpdateTimer)
    playbackUiUpdateTimer = null
  }
  pendingPlaybackTime = null
}

const readPlaybackTime = (): number | null => {
  const time = videoRef.value?.currentTime
  return time !== undefined && Number.isFinite(time) && time >= 0 ? time : null
}

const flushPlaybackUiUpdate = (): void => {
  if (playbackUiUpdateTimer !== null) {
    clearTimeout(playbackUiUpdateTimer)
    playbackUiUpdateTimer = null
  }
  const time = pendingPlaybackTime ?? readPlaybackTime()
  pendingPlaybackTime = null
  if (time !== null) {
    currentTime.value = time
  }
}

const schedulePlaybackUiUpdate = (): void => {
  const time = readPlaybackTime()
  if (time === null) {
    return
  }
  pendingPlaybackTime = time
  if (playbackUiUpdateTimer !== null) {
    return
  }
  playbackUiUpdateTimer = setTimeout(() => {
    playbackUiUpdateTimer = null
    flushPlaybackUiUpdate()
  }, PLAYBACK_UI_UPDATE_INTERVAL_MS)
}

const selectedSegmentAiDatasetId = computed({
  get: () => videoStore.segmentAiDatasetId ?? '',
  set: (value: string) => {
    videoStore.setSegmentAiDatasetId(value || null)
  }
})

async function loadSegmentAiDatasetOptions() {
  isLoadingSegmentAiDatasets.value = true
  segmentAiDatasetError.value = ''
  try {
    segmentAiDatasetOptions.value = await fetchAiDatasetOptions()
  } catch {
    segmentAiDatasetError.value = 'KI-Datensätze konnten nicht geladen werden.'
  } finally {
    isLoadingSegmentAiDatasets.value = false
  }
}

const hasUnsavedChanges = computed(() =>
  rawSegments.value.some(
    (s) =>
      s.isDirty &&
      s.videoID === selectedVideoId.value &&
      (segmentSourceMode.value === 'all' || s.segmentOrigin === segmentSourceMode.value)
  )
)

function clearSelectedVideoContext(): void {
  videoStore.clearVideo()
  videoDetail.value = null
  videoMeta.value = null
}

function resetUnavailableVideoState(): void {
  clearSelectedVideoContext()
  duration.value = 0
  savedExaminations.value = []
  examinationMarkers.value = []
  currentMarker.value = null
  selectedSegmentId.value = null
}

function isCurrentSelectedVideoLoad(videoId: number, loadSerial: number): boolean {
  return loadSerial === selectedVideoLoadSerial && selectedVideoId.value === videoId
}

async function loadSelectedVideo(videoId: number | null = selectedVideoId.value): Promise<void> {
  const loadSerial = ++selectedVideoLoadSerial
  clearFpsNormalizationPolling()
  cancelPlaybackUiUpdate()

  if (videoId == null) {
    clearSelectedVideoContext()
    return
  }

  if (!canViewProcessedVideo(videoId)) {
    resetUnavailableVideoState()
    showErrorMessage(
      `Video ${String(videoId)} kann noch nicht in der Segmentansicht geöffnet werden. Status: ${getStatusText(
        getVideoAnonymizationStatus(videoId)
      )}.`
    )
    return
  }
  // Clear previous error messages when changing videos
  clearErrorMessage()
  clearSuccessMessage()

  try {
    // Independent requests; loadSegmentValidationSummary handles its own errors.
    const [, fpsReadiness] = await Promise.all([
      loadSegmentValidationSummary(videoId),
      ensureSegmentationFpsReady(videoId)
    ])
    if (!fpsReadiness.ready) {
      return
    }
    if (!isCurrentSelectedVideoLoad(videoId, loadSerial)) {
      return
    }

    await videoStore.loadVideo(videoId, {
      sourceKind: segmentSourceMode.value,
      knownFps: fpsReadiness.fps ?? undefined
    })
    if (!isCurrentSelectedVideoLoad(videoId, loadSerial)) {
      return
    }

    setVideoDetailContext(videoId)
    await guarded(loadSavedExaminations())
  } catch (err: unknown) {
    await guarded(rejectedUnknown(err))
  }
}

type FpsNormalizationState = {
  status: string
  fps: number | null
  maxFps: number
  detail: string
}

type SegmentationFpsReadiness = {
  ready: boolean
  fps: number | null
}

const normalizeFpsNormalizationState = (value: unknown): FpsNormalizationState => {
  const data = asRecord(value)
  return {
    status: stringValueOr(data.status),
    fps: Number.isFinite(Number(data.fps)) ? Number(data.fps) : null,
    maxFps: Number(data.maxFps ?? data.max_fps ?? 50),
    detail: stringValueOr(data.detail ?? data.error)
  }
}

const clearFpsNormalizationPolling = (): void => {
  if (fpsNormalizationPollTimer !== null) {
    clearTimeout(fpsNormalizationPollTimer)
    fpsNormalizationPollTimer = null
  }
  fpsNormalizationVideoId.value = null
}

const scheduleFpsNormalizationPoll = (videoId: number): void => {
  clearFpsNormalizationPolling()
  fpsNormalizationVideoId.value = videoId
  fpsNormalizationPollTimer = setTimeout(() => {
    void (async () => {
      fpsNormalizationPollTimer = null
      if (selectedVideoId.value !== videoId) {
        fpsNormalizationVideoId.value = null
        return
      }
      try {
        const response = await axiosInstance.get(
          r(endpoints.media.videoSegmentsNormalizeFps(videoId))
        )
        const state = normalizeFpsNormalizationState(response.data)
        if (state.status === 'ready') {
          fpsNormalizationVideoId.value = null
          showSuccessMessage(
            `Video auf ${String(state.fps ?? state.maxFps)} fps normalisiert. Segmentansicht wird geladen.`
          )
          await loadSelectedVideo(videoId)
          return
        }
        if (state.status === 'failed') {
          showErrorMessage(
            `Automatische FPS-Normalisierung fehlgeschlagen${state.detail ? `: ${state.detail}` : '.'}`,
            'danger'
          )
          return
        }
        scheduleFpsNormalizationPoll(videoId)
      } catch (error: unknown) {
        await guarded(rejectedUnknown(error))
      }
    })()
  }, 5000)
}

const ensureSegmentationFpsReady = async (videoId: number): Promise<SegmentationFpsReadiness> => {
  fpsNormalizationVideoId.value = videoId
  const statusResponse = await axiosInstance.get(
    r(endpoints.media.videoSegmentsNormalizeFps(videoId))
  )
  let state = normalizeFpsNormalizationState(statusResponse.data)
  // Older deployments return the video metadata without a normalization
  // status. In that case the existing media is already usable and should not
  // be hidden behind a polling gate.
  if (!state.status && statusResponse.data && typeof statusResponse.data === 'object') {
    clearFpsNormalizationPolling()
    return { ready: true, fps: state.fps }
  }
  if (state.status === 'ready') {
    clearFpsNormalizationPolling()
    return { ready: true, fps: state.fps }
  }
  if (state.status === 'required') {
    const dispatchResponse = await axiosInstance.post(
      r(endpoints.media.videoSegmentsNormalizeFps(videoId)),
      {}
    )
    state = normalizeFpsNormalizationState(dispatchResponse.data)
  }
  if (state.status === 'ready') {
    clearFpsNormalizationPolling()
    return { ready: true, fps: state.fps }
  }
  if (state.status === 'failed') {
    showErrorMessage(
      `Automatische FPS-Normalisierung fehlgeschlagen${state.detail ? `: ${state.detail}` : '.'}`,
      'danger'
    )
    return { ready: false, fps: null }
  }
  showSuccessMessage(
    `Quellvideo mit ${String(state.fps ?? 'mehr als 50')} fps wird automatisch auf maximal ${String(state.maxFps)} fps normalisiert.`
  )
  scheduleFpsNormalizationPoll(videoId)
  return { ready: false, fps: null }
}

function onVideoChange() {
  // handler for the <select>
  /** update the url so users can bookmark / refresh */
  void router.replace({ query: { video: selectedVideoId.value } })
}

function toggleVideoDropdown(): void {
  if (!hasVideos.value) {
    return
  }
  isVideoDropdownOpen.value = !isVideoDropdownOpen.value
}

function closeVideoDropdown(): void {
  isVideoDropdownOpen.value = false
  videoDropdownSearch.value = ''
}

function selectVideoFromDropdown(videoId: number): void {
  const selected = videos.value.find((video) => video.id === videoId)
  if (!selected) {
    return
  }
  selectedVideoId.value = videoId
  onVideoChange()
  closeVideoDropdown()
}

function enableSegmentEditing(): void {
  if (selectedVideoId.value === null) {
    return
  }

  void router.push({
    query: {
      ...route.query,
      video: String(selectedVideoId.value),
      editSegments: '1'
    }
  })
}

const handleDocumentClick = (event: MouseEvent): void => {
  const target = event.target
  if (!(target instanceof Node)) {
    return
  }
  if (!videoDropdownRef.value) {
    return
  }
  if (!videoDropdownRef.value.contains(target)) {
    closeVideoDropdown()
  }
}

const getVideoPatientGender = (videoId: number): string => {
  const meta =
    videoId in videoSensitiveMetaMap.value ? videoSensitiveMetaMap.value[videoId] : undefined
  return vocabulary.label('gender', meta?.patient_gender_name) || 'Keine Angabe'
}

const getVideoPatientAgeLabel = (videoId: number): string => {
  const meta =
    videoId in videoSensitiveMetaMap.value ? videoSensitiveMetaMap.value[videoId] : undefined
  const patientAge = getAgeFromDob(meta?.patient_dob)
  return patientAge == null ? 'Unbekannt' : `${String(patientAge)} J.`
}

const selectableVideos = computed(() => videoList.value.videos)

const usableVideos = computed(() => videos.value.filter((v) => canViewProcessedVideo(v.id)))

const centerName = computed<string | null>(() => {
  const value = selectedVideo.value?.centerName
  return typeof value === 'string' ? value : null
})

const videoDropdownRows = computed(() =>
  selectableVideos.value.map((video) => {
    const status = getVideoDropdownStatus(video.id)
    const annotators = normalizeValidatedAnnotators(video.validatedAnnotators ?? [])
    return {
      ...video,
      title: video.original_file_name || `Video Nr. ${String(video.id)}`,
      statusText: getDropdownStatusText(
        status,
        getStatusText(getVideoAnonymizationStatus(video.id))
      ),
      itemClass: getDropdownItemClass(status),
      badgeClass: getDropdownStatusBadgeClass(status),
      genderLabel: getVideoPatientGender(video.id),
      ageLabel: getVideoPatientAgeLabel(video.id),
      annotatorLabel: getValidatedAnnotatorLabel(annotators, activeAnnotatorPrincipal.value),
      hasOtherAnnotator: annotators.some(
        (annotator) => annotator !== activeAnnotatorPrincipal.value
      )
    }
  })
)

const filteredSelectableVideos = computed(() => {
  const query = videoDropdownSearch.value.trim().toLowerCase()
  return videoDropdownRows.value.filter((video) => {
    if (!isVideoVisibleForDropdownFilter(video.id)) {
      return false
    }
    const searchable = [
      String(video.id),
      video.original_file_name,
      video.centerName,
      video.centerKey,
      video.genderLabel,
      video.ageLabel,
      video.annotatorLabel,
      video.statusText
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
    return searchable.includes(query)
  })
})

const selectedVideo = computed<Video | undefined>(() => {
  if (selectedVideoId.value == null) {
    return undefined
  }
  return selectableVideos.value.find((v) => v.id === selectedVideoId.value)
})

const selectedVideoPresentation = computed(() => {
  const videoId = selectedVideoId.value
  const status =
    (videoId === null ? undefined : getVideoOverviewItem(videoId)?.anonymizationStatus) ||
    'not_started'
  return {
    title: selectedVideo.value?.original_file_name || `Video ${String(videoId)}`,
    anonymizationLabel: getStatusText(status),
    anonymizationBadgeClass: getStatusBadgeClass(status),
    segmentLabel: videoId === null ? '' : getSegmentAnnotationStatusBadgeText(videoId),
    segmentBadgeClass: videoId === null ? '' : getSegmentAnnotationStatusBadgeClass(videoId)
  }
})
const draftSegmentPresentation = computed(() => {
  const draft = videoStore.draftSegment
  return {
    label: draft ? getTranslationForLabel(draft.label) : '',
    start: draft ? formatTime(draft.startTime) : '',
    end: draft?.endTime ? formatTime(draft.endTime) : ''
  }
})

const isSelectedVideoViewable = computed(
  () => selectedVideoId.value != null && canViewProcessedVideo(selectedVideoId.value)
)
const canAnnotateSelectedVideo = computed(
  () => selectedVideoId.value != null && canAnnotateSegments(selectedVideoId.value)
)
const selectedPostValidationRebuildDetails = computed(() => {
  const details = selectedVideo.value?.postValidationRebuild?.details
  return typeof details === 'string' && details.trim() ? details.trim() : ''
})
const canBlackenOutsideSegments = computed(
  () =>
    selectedVideoId.value !== null &&
    canAnnotateSelectedVideo.value &&
    hasValidatedOutsideSegments(selectedVideoId.value) &&
    !outsideBlackeningRequestVideoIds.value.has(selectedVideoId.value)
)

const videoDropdownFilterOptions = computed<Array<{ value: VideoDropdownFilter; label: string }>>(
  () => [
    { value: 'all', label: `Alle (${String(videos.value.length)})` },
    { value: 'usable', label: `Nutzbar (${String(usableVideos.value.length)})` },
    {
      value: 'pending_anonymization_validation',
      label: `Anonymisierung prüfen (${String(
        getVideoCountByDropdownStatus('pending_anonymization_validation')
      )})`
    },
    {
      value: 'ready_for_annotation',
      label: `Bereit (${String(getVideoCountByDropdownStatus('ready_for_annotation'))})`
    },
    {
      value: 'annotation_cleanup_pending',
      label: `Validierung läuft (${String(getVideoCountByDropdownStatus('annotation_cleanup_pending'))})`
    },
    {
      value: 'annotation_cleanup_failed',
      label: `Validierung prüfen (${String(getVideoCountByDropdownStatus('annotation_cleanup_failed'))})`
    },
    {
      value: 'annotation_validated',
      label: `Segmentvalidiert (${String(getVideoCountByDropdownStatus('annotation_validated'))})`
    },
    {
      value: 'not_usable',
      label: `Nicht nutzbar (${String(getVideoCountByDropdownStatus('not_usable'))})`
    }
  ]
)

function isVideoVisibleForDropdownFilter(videoId: number): boolean {
  const activeFilter = videoDropdownFilter.value
  if (activeFilter === 'all') {
    return true
  }
  if (activeFilter === 'usable') {
    return canViewProcessedVideo(videoId)
  }
  return getVideoDropdownStatus(videoId) === activeFilter
}

const isSegmentEditingUnlocked = computed(() => route.query.editSegments === '1')

const baseAnnotatorPrincipal = computed(() =>
  getAnnotatorPrincipalFromAuthUser(authStore.user as Record<string, unknown> | null)
)

// Age and gender are searchable across the list. Bound requests while the picker is open.
const metadataLoading = ref(false)
const metadataFailed = ref(false)
const metadataConcurrency = 4
watch([isVideoDropdownOpen, videos, baseAnnotatorPrincipal], async ([open, list, user], previous, onCleanup) => {
  if (user !== previous[2]) videoSensitiveMetaMap.value = {}
  metadataFailed.value = false
  metadataLoading.value = false
  if (!open) return

  const missing = list.map(({ id }) => id).filter((id) => !(id in videoSensitiveMetaMap.value))
  if (!missing.length) return
  const controller = new AbortController()
  const { signal } = controller
  onCleanup(() => {
    controller.abort()
    if (metadataLoading.value) triggerRef(videoSensitiveMetaMap)
  })
  let completed = 0
  const pending = missing.values()
  async function loadMetadata(id: number) {
    try {
      const { data } = await axiosInstance.get<VideoSensitiveMeta>(
        r(`media/videos/${String(id)}/sensitive-metadata/`), { signal }
      )
      if (signal.aborted) return
      videoSensitiveMetaMap.value[id] = {
        patient_dob: data.patientDob ?? data.patient_dob ?? null,
        patient_gender_name: data.patientGenderName ?? data.patient_gender_name ?? null
      }
    } catch {
      if (!signal.aborted) metadataFailed.value = true
    }
  }
  const isCancelled = () => signal.aborted
  async function loadNext() {
    for (const id of pending) {
      if (isCancelled()) return
      await loadMetadata(id)
      if (isCancelled()) return
      // Show early results without recomputing the entire searchable list per response.
      if (++completed === metadataConcurrency && completed < missing.length) {
        triggerRef(videoSensitiveMetaMap)
      }
    }
  }

  metadataLoading.value = true
  await Promise.all(Array.from({ length: Math.min(metadataConcurrency, missing.length) }, loadNext))
  if (!signal.aborted) {
    triggerRef(videoSensitiveMetaMap)
    metadataLoading.value = false
  }
})

// Optional electrosurgical lane: off by default, remembered per browser.
const showElectricalLane = ref(loadElectricalLaneEnabled())
watch(showElectricalLane, (enabled) => {
  saveElectricalLaneEnabled(enabled)
})

const jumpmarks = ref<Array<{ number: string; time: number }>>([])
const jumpmarkError = ref('')
let jumpmarkKeyHeld = false
const jumpmarkStorageKey = computed(() =>
  selectedVideoId.value === null
    ? null
    : `lxAnnotate.jumpmarks.v1:${encodeURIComponent(baseAnnotatorPrincipal.value)}:${String(selectedVideoId.value)}`
)

function parseJumpmark(value: unknown): { number: string; time: number } {
  const mark = asRecord(value)
  if (
    typeof mark.number !== 'string' || !/^[0-9]$/.test(mark.number) ||
    typeof mark.time !== 'number' || !Number.isFinite(mark.time) || mark.time < 0
  ) throw new Error('Invalid jumpmark')
  return { number: mark.number, time: mark.time }
}

watch(jumpmarkStorageKey, (key) => {
  jumpmarks.value = []
  jumpmarkError.value = ''
  jumpmarkKeyHeld = false
  if (!key) return
  try {
    const stored = localStorage.getItem(key)
    if (!stored) return
    const parsed: unknown = JSON.parse(stored)
    if (!Array.isArray(parsed) || parsed.length > 10) throw new Error('Invalid jumpmarks')
    const restored: Array<{ number: string; time: number }> = []
    for (const value of parsed) {
      const mark = parseJumpmark(value)
      if (restored.some((existing) => existing.number === mark.number)) throw new Error('Duplicate jumpmark')
      restored.push(mark)
    }
    jumpmarks.value = restored
  } catch {
    jumpmarkError.value = 'Gespeicherte Sprungmarken konnten nicht geladen werden.'
  }
}, { immediate: true, flush: 'sync' })

function resetJumpmarkKey(): void {
  jumpmarkKeyHeld = false
}

function handleKeyUp(event: KeyboardEvent): void {
  if (event.key.toLowerCase() === 'w') resetJumpmarkKey()
}

function canSaveJumpmark(time: number | undefined): time is number {
  return isSelectedVideoViewable.value && time !== undefined && Number.isFinite(time) &&
    time >= 0 && duration.value > 0 && time <= duration.value && !jumpmarkError.value
}

function seekJumpmarkFromShortcut(event: KeyboardEvent): boolean {
  const mark = jumpmarks.value.find((candidate) => candidate.number === event.key)
  if (!mark || !isSelectedVideoViewable.value) return false
  event.preventDefault()
  if (!event.repeat) seekToTime(mark.time)
  return true
}

function handleJumpmarkShortcut(event: KeyboardEvent): boolean {
  if (event.key.toLowerCase() === 'w') {
    if (!event.repeat) jumpmarkKeyHeld = true
    return true
  }
  if (!jumpmarkKeyHeld) return seekJumpmarkFromShortcut(event)
  if (!/^[0-9]$/.test(event.key)) return false
  event.preventDefault()
  const time = videoRef.value?.currentTime
  const key = jumpmarkStorageKey.value
  if (event.repeat || !key || !canSaveJumpmark(time)) return true
  const updated = jumpmarks.value.filter((mark) => mark.number !== event.key)
  updated.push({ number: event.key, time })
  try {
    localStorage.setItem(key, JSON.stringify(updated))
    jumpmarks.value = updated
  } catch {
    jumpmarkError.value = 'Sprungmarke konnte nicht gespeichert werden. Bitte Browser-Speicher prüfen und neu laden.'
  }
  return true
}

const annotatorOverrideScope = computed(() => {
  if (selectedVideoId.value == null) {
    return 'video:none'
  }

  return `video:${String(selectedVideoId.value)}`
})
const activeAnnotatorPrincipal = computed(
  () => annotatorOverride.value || baseAnnotatorPrincipal.value
)
const isAnnotatorOverrideActive = computed(() => annotatorOverride.value !== null)
const canApplyAnnotatorOverride = computed(() => {
  const normalized = annotatorOverrideInput.value.trim()
  return (
    !!normalized &&
    normalized !== activeAnnotatorPrincipal.value &&
    normalized !== baseAnnotatorPrincipal.value
  )
})
const activeAnnotatorLabel = computed(() =>
  isAnnotatorOverrideActive.value
    ? `${activeAnnotatorPrincipal.value} (Override)`
    : activeAnnotatorPrincipal.value
)

const hasSegmentEditOverride = computed(
  () => isSegmentEditingUnlocked.value || isAnnotatorOverrideActive.value
)
const canMutateSelectedSegments = computed(() => {
  if (selectedVideoId.value === null || labelContextBlocked.value) {
    return false
  }
  if (!canAnnotateSelectedVideo.value) {
    return false
  }
  if (fpsNormalizationVideoId.value !== null) {
    return false
  }
  if (validationRequestVideoId.value !== null || isRerunningPredictionSegments.value) {
    return false
  }
  if (isSegmentCleanupPending(selectedVideoId.value)) {
    return false
  }

  return !isAnnotationFinished(selectedVideoId.value) || hasSegmentEditOverride.value
})

type ReadonlyPredictionModelMeta = Readonly<PredictionModelMeta>

const predictionModelOptions = computed<readonly ReadonlyPredictionModelMeta[]>(
  () => predictionModels.value
)

const selectedPredictionModel = computed<ReadonlyPredictionModelMeta | null>(
  () =>
    predictionModelOptions.value.find(
      (model) => model.id === selectedPredictionModelMetaId.value
    ) ?? null
)

const canRerunPredictionSegments = computed(() => {
  if (
    selectedVideoId.value === null ||
    isRerunningPredictionSegments.value ||
    !canMutateSelectedSegments.value
  ) {
    return false
  }
  if (predictionModelMode.value === 'huggingface') {
    return huggingFaceModelId.value.trim().length > 0
  }
  return selectedPredictionModel.value !== null
})

const selectedVideoLabel = computed(() => {
  if (isVideoDropdownLoading.value) {
    return 'Videos werden geladen...'
  }
  if (!selectableVideos.value.length) {
    return 'Keine Videos verfügbar'
  }
  if (selectedVideoId.value == null) {
    return 'Bitte Video auswählen...'
  }
  const video = selectableVideos.value.find((v) => v.id === selectedVideoId.value)
  if (!video) {
    return `Video ${String(selectedVideoId.value)}`
  }
  return video.original_file_name || `Video Nr. ${String(video.id)}`
})

watch(
  predictionModelOptions,
  (models) => {
    if (selectedPredictionModelMetaId.value !== null || models.length === 0) {
      return
    }
    const activeModel = models.find((model) => model.isActive)
    selectedPredictionModelMetaId.value = activeModel?.id ?? models[0].id
  },
  { immediate: true }
)

watch(
  defaultHuggingfaceModelId,
  (modelId) => {
    if (!huggingFaceModelId.value.trim()) {
      huggingFaceModelId.value = modelId
    }
  },
  { immediate: true }
)

function syncAnnotatorOverrideFromStorage(): void {
  annotatorOverride.value = loadAnnotatorOverride(
    annotatorOverrideScope.value,
    baseAnnotatorPrincipal.value
  )
  annotatorOverrideInput.value = annotatorOverride.value ?? ''
}

function restartVideoAnnotationAsOverride(): void {
  const normalized = annotatorOverrideInput.value.trim()
  if (!normalized) {
    return
  }
  saveAnnotatorOverride(annotatorOverrideScope.value, baseAnnotatorPrincipal.value, normalized)
  annotatorOverride.value = normalized
  clearErrorMessage()
  clearSuccessMessage()
}

function revertVideoAnnotatorOverride(): void {
  clearAnnotatorOverride(annotatorOverrideScope.value, baseAnnotatorPrincipal.value)
  annotatorOverride.value = null
  annotatorOverrideInput.value = ''
}

watch(
  [baseAnnotatorPrincipal, annotatorOverrideScope],
  () => {
    syncAnnotatorOverrideFromStorage()
  },
  { immediate: true }
)

const streamableVideoId = computed(() => {
  if (selectedVideoId.value === null) {
    return null
  }
  if (!canViewProcessedVideo(selectedVideoId.value)) {
    return null
  }
  return selectedVideoId.value
})

const hasStreamableVideo = computed(() => streamableVideoId.value !== null)

const hasVideos = computed(() => videos.value.length > 0)

const isVideoDropdownLoading = computed(
  () => isLoadingVideoOverview.value || isLoadingVideoList.value
)

const videoDropdownLoadingMessage = computed(() => {
  if (isLoadingVideoOverview.value && isLoadingVideoList.value) {
    return 'Videoliste und Freigabestatus werden geladen...'
  }
  if (isLoadingVideoOverview.value) {
    return 'Freigabestatus wird geladen...'
  }
  return 'Videos und Labels werden geladen...'
})

const noVideosMessage = computed(() => {
  if (videos.value.length === 0) {
    return 'Keine Videos verfügbar. Bitte laden Sie zuerst Videos hoch.'
  }
  return ''
})

const timelineSegmentsForSelectedVideo = computed<Segment[]>(() => {
  if (!selectedVideoId.value) {
    return []
  }

  return rawSegments.value.filter((s) => s.videoID === selectedVideoId.value)
})

watch(timelineSegmentsForSelectedVideo, (segments, previous) => {
  const id = selectedSegmentId.value
  if (id !== null && id > 0 && previous.some((segment) => segment.id === id) &&
      !segments.some((segment) => segment.id === id)) {
    selectedSegmentId.value = null
  }
})

const reportSegment = computed(() => timelineSegmentsForSelectedVideo.value.find(
  (segment) => segment.id === selectedSegmentId.value && segment.id > 0 &&
    !segment.isDraft && !segment.isDirty && (!segment.syncState || segment.syncState === 'clean')
))

const navigationLabels = ref<string[]>([])
const navigationQueue = computed(() =>
  getNavigableSegments({
    segments: timelineSegmentsForSelectedVideo.value,
    labels: navigationLabels.value,
    duration: duration.value
  })
)
const navigationPoints = computed(() => buildSegmentNavigationPoints(navigationQueue.value))
const adjacentNavigationPoints = computed(() =>
  getAdjacentNavigationPoints({
    points: navigationPoints.value,
    selectedSegmentId: selectedSegmentId.value,
    currentTime: currentTime.value
  })
)
const previousNavigationPoint = computed(() => adjacentNavigationPoints.value.previous)
const nextNavigationPoint = computed(() => adjacentNavigationPoints.value.next)

const navigateSegment = (direction: -1 | 1): void => {
  const point = direction === 1 ? nextNavigationPoint.value : previousNavigationPoint.value
  if (!point || !videoRef.value) {
    return
  }
  selectedSegmentId.value = point.segmentId
  seekToTime(point.time)
}

const canStartLabeling = computed(() => {
  return (
    selectedVideoId.value &&
    hasStreamableVideo.value &&
    selectedLabelType.value &&
    !isMarkingLabel.value &&
    canMutateSelectedSegments.value
  )
})

async function loadVideoDropdownData(): Promise<boolean> {
  isLoadingVideoOverview.value = true
  isLoadingVideoList.value = true
  videoDropdownLoadError.value = ''

  const [overviewResult, videoListResult] = await Promise.allSettled([
    (async () => {
      try {
        await anonymizationStore.fetchOverview()
      } finally {
        isLoadingVideoOverview.value = false
      }
    })(),
    (async () => {
      try {
        await videoStore.fetchAllVideos()
      } finally {
        isLoadingVideoList.value = false
      }
    })()
  ])

  const overviewFailed = overviewResult.status === 'rejected' || Boolean(anonymizationStore.error)
  const videoListFailed = videoListResult.status === 'rejected'
  if (!overviewFailed && !videoListFailed) {
    return true
  }

  videoDropdownLoadError.value =
    overviewFailed && videoListFailed
      ? 'Videoliste und Freigabestatus konnten nicht geladen werden.'
      : overviewFailed
        ? 'Der Freigabestatus der Videos konnte nicht geladen werden.'
        : 'Die Videoliste konnte nicht geladen werden.'
  return false
}

async function retryVideoDropdownLoad(): Promise<void> {
  const loaded = await loadVideoDropdownData()
  if (!loaded) {
    return
  }
  pollExistingSegmentCleanupVideos()
}

onMounted(async () => {
  void vocabulary.load()
  document.addEventListener('keydown', handleKeyDown)
  document.addEventListener('keyup', handleKeyUp)
  window.addEventListener('blur', resetJumpmarkKey)
  document.addEventListener('click', handleDocumentClick)
  document.addEventListener('fullscreenchange', handleFullscreenChange)
  isInitialLoading.value = true

  try {
    const dropdownLoaded = await loadVideoDropdownData()
    // Give the dropdown requests priority over optional prediction configuration.
    void (async () => {
      try {
        if (typeof videoStore.fetchPredictionModels === 'function') {
          await videoStore.fetchPredictionModels()
        }
      } catch {
        // Prediction models are optional; the local segment workflow remains available.
      }
    })()
    void loadSegmentAiDatasetOptions()
    if (dropdownLoaded) {
      pollExistingSegmentCleanupVideos()
    }
  } catch {
    showErrorMessage('Fehler beim Laden der Daten. Bitte Seite neu laden.')
  } finally {
    isInitialLoading.value = false
  }
})

onUnmounted(() => {
  videoStore.setAnnotationLabelCatalog(null)
  stopTimelineResize()
  selectedVideoLoadSerial += 1
  clearFpsNormalizationPolling()
  cancelPlaybackUiUpdate()
  stopSegmentValidationPolling()
  document.removeEventListener('keydown', handleKeyDown)
  document.removeEventListener('keyup', handleKeyUp)
  window.removeEventListener('blur', resetJumpmarkKey)
  document.removeEventListener('click', handleDocumentClick)
  document.removeEventListener('fullscreenchange', handleFullscreenChange)
  fullscreenDisposed = true
  setFallbackFullscreen(false)
})

// Guarded function for error handling like VideoClassificationComponent
function isAbortLikeError(error: unknown): boolean {
  const errorRecord = asRecord(error)
  const targetError = asRecord(asRecord(errorRecord.target).error)
  const message = stringValueOr(
    errorRecord.message,
    stringValueOr(targetError.message, error instanceof Error ? error.message : '')
  ).toLowerCase()
  const code = errorRecord.code || targetError.code
  const mediaAbortCode = typeof MediaError !== 'undefined' ? MediaError.MEDIA_ERR_ABORTED : 1
  const abortCodes: unknown[] = [20, mediaAbortCode, 'ERR_CANCELED']
  const abortMessages = [
    'ns_binding_aborted',
    'binding aborted',
    'aborted',
    'canceled',
    'cancelled'
  ]

  return (
    abortCodes.includes(code) ||
    errorRecord.name === 'AbortError' ||
    abortMessages.some((candidate) => message.includes(candidate))
  )
}

async function guarded<T>(p: Promise<T>): Promise<T | undefined> {
  try {
    return await p
  } catch (error: unknown) {
    if (isAbortLikeError(error)) {
      return undefined
    }
    showErrorMessage(getRequestErrorMessage(error))
    return undefined
  }
}

// Alert management methods
const clearErrorMessage = (): void => {
  errorMessage.value = ''
  messageTone.value = 'hint'
}

const clearSuccessMessage = (): void => {
  successMessage.value = ''
}

const showSuccessMessage = (message: string): void => {
  successMessage.value = message
  // Auto-clear after 5 seconds
  setTimeout(() => {
    clearSuccessMessage()
  }, 5000)
}

const showErrorMessage = (message: string, tone: MessageTone = 'hint'): void => {
  errorMessage.value = message
  messageTone.value = tone
}

useAuthenticatedVideoStream({
  videoElement: videoRef,
  videoId: streamableVideoId,
  onFatalError: (error) => {
    showErrorMessage(error.message)
  }
})

function getSegmentMutationBlockedMessage(): string {
  if (validationRequestVideoId.value !== null) {
    return 'Die Segmentvalidierung läuft. Bitte warten Sie auf den Abschluss.'
  }
  if (isRerunningPredictionSegments.value) {
    return 'Die KI-Berechnung läuft. Segmentänderungen sind bis zum Abschluss gesperrt.'
  }
  if (fpsNormalizationVideoId.value !== null) {
    return 'Die FPS-Normalisierung läuft. Die Segmentansicht wird danach automatisch geladen.'
  }
  if (selectedVideoId.value !== null && !canAnnotateSegments(selectedVideoId.value)) {
    return 'Segmentbearbeitung ist erst nach validierter Anonymisierung möglich.'
  }
  return 'Dieses Video ist bereits validiert und wird schreibgeschützt angezeigt.'
}

const setVideoDetailContext = (videoId: number): void => {
  if (!videoId) {
    return
  }

  const currentVideo = selectableVideos.value.find((video) => video.id === videoId)
  const loadedDuration = videoStore.currentVideo?.duration ?? currentVideo?.duration ?? 0
  videoDetail.value = {}
  videoMeta.value = { duration: loadedDuration }

  if (currentVideo) {
    mediaStore.rememberType(videoId, 'video', 'video')
    mediaStore.setCurrentItem({
      ...currentVideo,
      id: videoId,
      scope: 'video',
      mediaType: 'video',
      filename: currentVideo.original_file_name,
      processedStreamUrl: buildVideoPlaybackUrls(videoId).hlsPlaylistUrl
    })
  }

  if (loadedDuration > 0) {
    duration.value = loadedDuration
  }
}

const loadSavedExaminations = async (): Promise<void> => {
  // The deployed API has no per-video saved-examination resource. Keep this
  // optional legacy UI empty instead of issuing a guaranteed 404 request.
  savedExaminations.value = []
  examinationMarkers.value = []
  await Promise.resolve()
}

async function loadSegmentValidationSummary(videoId: number): Promise<void> {
  try {
    const response = await axiosInstance.get(
      r(endpoints.media.videoSegmentsValidationStatus(videoId))
    )
    const responseData = asRecord(response.data)
    const byLabel = asRecord(responseData.byLabel ?? responseData.by_label)
    const outside = asRecord(byLabel.outside)
    segmentValidationSummaryByVideoId.value = {
      ...segmentValidationSummaryByVideoId.value,
      [videoId]: {
        validationComplete: Boolean(
          responseData.validationComplete ?? responseData.validation_complete
        ),
        validatedOutsideSegmentCount: Number(outside.validated ?? 0)
      }
    }
  } catch {
    segmentValidationSummaryByVideoId.value = {
      ...segmentValidationSummaryByVideoId.value,
      [videoId]: {
        validationComplete: false,
        validatedOutsideSegmentCount: 0
      }
    }
  }
}

async function loadVideoSegments(): Promise<boolean> {
  const videoId = selectedVideoId.value
  const loadSerial = selectedVideoLoadSerial
  const sourceKind = segmentSourceMode.value
  if (videoId === null || !canViewProcessedVideo(videoId) || fpsNormalizationVideoId.value !== null) {
    return false
  }
  const isCurrent = () =>
    isCurrentSelectedVideoLoad(videoId, loadSerial) && segmentSourceMode.value === sourceKind
  try {
    const loaded = await videoStore.fetchAllSegments(videoId, true, { sourceKind })
    if (!isCurrent()) return false
    if (loaded) {
      await loadSegmentValidationSummary(videoId)
      return isCurrent()
    }
  } catch {
    if (!isCurrent()) return false
  }
  showErrorMessage('Fehler beim Laden der Videosegmente.')
  return false
}

const handleSegmentSourceChange = async (): Promise<void> => {
  selectedSegmentId.value = null
  await loadVideoSegments()
}

const onVideoLoaded = (): void => {
  if (videoRef.value) {
    duration.value = videoRef.value.duration

    if (duration.value < 10) {
      showErrorMessage(
        `Die Videodauer ist ungewöhnlich kurz (${String(Math.round(duration.value))}s).`
      )
    } else {
      showSuccessMessage(`Video geladen: ${String(Math.round(duration.value))}s Dauer`)
    }
  }
}

const onVideoPlay = (): void => {
  isPlaying.value = true
}

const onVideoPause = (): void => {
  isPlaying.value = false
  flushPlaybackUiUpdate()
}

const onVideoEnded = (): void => {
  isPlaying.value = false
  flushPlaybackUiUpdate()
}

const handleTimeUpdate = (): void => {
  schedulePlaybackUiUpdate()
}

// TS2322-safe event handlers like VideoClassificationComponent
const handleTimelineSeek = (...args: unknown[]): void => {
  const [time] = args as [number]
  seekToTime(time)
}

const pauseForStep = (): void => {
  videoRef.value?.pause()
  cancelPlaybackUiUpdate()
  onVideoPause()
}

// Play/pause handler for Timeline
const handlePlayPause = (..._args: unknown[]): void => {
  if (!videoRef.value) {
    return
  }

  if (videoRef.value.paused) {
    videoRef.value.play().catch(() => {
      showErrorMessage('Fehler beim Abspielen des Videos')
    })
  } else {
    videoRef.value.pause()
  }
}

// Segment selection handler - detects click on segment and sets it for the timeline
const handleSegmentSelect = (...args: unknown[]): void => {
  const [segmentId] = args as [number]
  selectedSegmentId.value = segmentId
}

const handleSegmentLabelChange = (...args: unknown[]): void => {
  if (!canMutateSelectedSegments.value) {
    return
  }

  const [segmentId, label, labelId] = args as [number, string, number | null]
  if (!Number.isFinite(segmentId) || !label) {
    return
  }

  selectedLabelType.value = label

  if (segmentId < 0) {
    videoStore.patchDraftSegment(segmentId, { label })
  } else {
    videoStore.patchSegmentLocally(segmentId, {
      label,
      labelID: labelId
    })
  }
}

const handleSegmentResize = (
  segmentId: number,
  startTime: number,
  endTime: number,
  _mode: string,
  final?: boolean
): void => {
  if (!canMutateSelectedSegments.value || !Number.isFinite(segmentId)) return
  if (segmentId < 0) {
    if (videoStore.draftSegment?.id !== segmentId) return
    videoStore.patchDraftSegment(segmentId, { startTime, endTime })
    if (final) void videoStore.commitDraft()
  } else {
    videoStore.patchSegmentLocally(segmentId, { startTime, endTime })
  }
}

const handleTimeSelection = (...args: unknown[]): void => {
  if (!canMutateSelectedSegments.value) {
    return
  }

  const [data] = args as [{ start: number; end: number }]

  // ✅ FIXED: Only create segment if we have a selected label type
  if (selectedLabelType.value && selectedVideoId.value) {
    void handleCreateSegment({
      label: selectedLabelType.value,
      start: data.start,
      end: data.end
    })
  } else {
    showErrorMessage('Bitte wählen Sie ein Label aus, bevor Sie ein Segment erstellen.')
  }
}

// Keep history local to the current annotation track. A new array also invalidates late replies.
let deletedSegments: CreateSegmentEvent[] = []
let restoring: CreateSegmentEvent | undefined
watch([selectedVideoId, segmentSourceMode, baseAnnotatorPrincipal, activeAnnotatorPrincipal], () => {
  deletedSegments = []
  restoring = undefined
}, { flush: 'sync' })

async function undoDelete(): Promise<void> {
  const last = deletedSegments.at(-1)
  if (restoring) return
  if (!last) {
    showErrorMessage('Nichts zum Rückgängig machen')
    return
  }
  restoring = last
  try {
    await handleCreateSegment(last)
  } finally {
    if (restoring === last) restoring = undefined
  }
}

function confirmSegmentCreation(event: CreateSegmentEvent): void {
  if (event === restoring) {
    const index = deletedSegments.indexOf(event)
    if (index >= 0) deletedSegments.splice(index, 1)
    clearErrorMessage()
    showSuccessMessage('Löschung rückgängig gemacht')
  } else {
    showSuccessMessage(`Segment erstellt: ${getTranslationForLabel(event.label)}`)
  }
}

const handleCreateSegment = async (event: CreateSegmentEvent): Promise<void> => {
  const history = deletedSegments
  try {
    if (!canMutateSelectedSegments.value) {
      showErrorMessage(getSegmentMutationBlockedMessage())
      return
    }
    if (segmentSourceMode.value === 'prediction') {
      showErrorMessage(
        'Neue Segmente bitte erst nach dem Übernehmen in die manuellen Annotationen anlegen.'
      )
      return
    }
    const videoId = selectedVideoId.value
    if (videoId) {
      const loadSerial = selectedVideoLoadSerial
      const created = await videoStore.createSegment(videoId, event.label, event.start, event.end)
      if (history !== deletedSegments || !isCurrentSelectedVideoLoad(videoId, loadSerial)) return
      if (!created) {
        showErrorMessage(videoStore.errorMessage || 'Segment konnte nicht erstellt werden.', 'danger')
        return
      }
      segmentValidationSummaryByVideoId.value = {
        ...segmentValidationSummaryByVideoId.value,
        [videoId]: {
          validationComplete: false,
          validatedOutsideSegmentCount: 0
        }
      }
      confirmSegmentCreation(event)
    }
  } catch (error: unknown) {
    await guarded(rejectedUnknown(error))
    throw error
  }
}

function rememberDeletedSegment(segment: Segment): void {
  if (segment.id > 0 && !segment.isDraft) {
    deletedSegments.push({ label: segment.label, start: segment.startTime, end: segment.endTime })
    if (deletedSegments.length > 20) deletedSegments.shift()
  }
}

const handleSegmentDelete = async (...args: unknown[]): Promise<void> => {
  const [segment] = args as [Segment]
  if (!canMutateSelectedSegments.value) {
    showErrorMessage(getSegmentMutationBlockedMessage())
    return
  }

  if (!segment.id || typeof segment.id !== 'number') {
    return
  }

  try {
    if (segmentSourceMode.value === 'prediction') {
      videoStore.removeSegment(segment.id)
      showSuccessMessage(`KI-Segment lokal entfernt: ${getTranslationForLabel(segment.label)}`)
      return
    }

    const history = deletedSegments
    const loadSerial = selectedVideoLoadSerial
    const deleted = await videoStore.deleteSegment(segment.id)
    if (history !== deletedSegments || loadSerial !== selectedVideoLoadSerial) return
    if (!deleted) {
      showErrorMessage(videoStore.errorMessage || 'Segment konnte nicht gelöscht werden.', 'danger')
      return
    }

    rememberDeletedSegment(segment)
    showSuccessMessage(`Segment gelöscht: ${getTranslationForLabel(segment.label)}`)
  } catch (error: unknown) {
    showErrorMessage(getRequestErrorMessage(error, String(error)), 'danger')
    throw error
  }
}

const seekToTime = (time: number): void => {
  if (videoRef.value && time >= 0 && time <= duration.value) {
    cancelPlaybackUiUpdate()
    videoRef.value.currentTime = time
    currentTime.value = time
  }
}

const onLabelSelect = (): void => {
  // The select is bound with v-model; this handler exists for template event compatibility.
}

const handleFullscreenChange = (): void => {
  // Firefox's native media controls can fullscreen the video despite nofullscreen.
  // Its sibling annotation toolbar must belong to the fullscreen element as well.
  if (videoRef.value && document.fullscreenElement === videoRef.value) {
    if (isFallbackFullscreen.value) setFallbackFullscreen(false)
    void toggleFullscreen()
    return
  }
  isFullscreen.value =
    !!videoContainerRef.value && document.fullscreenElement === videoContainerRef.value
  isLabelSelectActive.value = false
  wheelAccumulator = 0
}

const enterFallbackFullscreen = async (): Promise<void> => {
  try {
    if (videoRef.value && document.fullscreenElement === videoRef.value) {
      await document.exitFullscreen()
    }
    if (!fullscreenDisposed) setFallbackFullscreen(true)
  } catch {
    showErrorMessage(
      'Vollbild mit Label-Auswahl konnte nicht geöffnet werden. Bitte Vollbild verlassen und die Vollbild-Schaltfläche der Anwendung verwenden.'
    )
  }
}

const toggleFullscreen = async (): Promise<void> => {
  const container = videoContainerRef.value
  if (!container || fullscreenRequestPending) return
  if (isFallbackFullscreen.value) {
    setFallbackFullscreen(false)
    isLabelSelectActive.value = false
    return
  }
  const native: Partial<Pick<HTMLElement, 'requestFullscreen'>> = container
  fullscreenRequestPending = true
  try {
    if (document.fullscreenElement === container) await document.exitFullscreen()
    else if (native.requestFullscreen) await native.requestFullscreen.call(container)
    else await enterFallbackFullscreen()
  } catch {
    if (!fullscreenDisposed && document.fullscreenElement !== container)
      await enterFallbackFullscreen()
  } finally {
    fullscreenRequestPending = false
  }
}

const selectLabel = (name: string): void => {
  if (timelineLabels.value.some((label) => label.name === name)) selectedLabelType.value = name
}

const stepLabel = (delta: number): void => {
  const labels = timelineLabels.value
  if (!labels.length) return
  const index = labels.findIndex((label) => label.name === selectedLabelType.value)
  const start = index < 0 ? (delta > 0 ? -1 : 0) : index
  selectLabel(labels[(start + delta + labels.length) % labels.length].name)
}

const isCompactWheelTarget = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.matches('video, .video-container') || !!target.closest('.compact-label-selector'))

const wheelPixels = (event: WheelEvent): number =>
  event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? window.innerHeight : 1)

const handleCompactWheel = (event: WheelEvent): void => {
  if (
    !isCompactMode.value ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    !event.deltaY ||
    !isCompactWheelTarget(event.target)
  )
    return
  event.preventDefault()
  event.stopPropagation()
  const delta = wheelPixels(event)
  if (event.timeStamp - lastWheelTime > 180 || Math.sign(delta) !== Math.sign(wheelAccumulator))
    wheelAccumulator = 0
  lastWheelTime = event.timeStamp
  wheelAccumulator += Math.max(-40, Math.min(40, delta))
  if (Math.abs(wheelAccumulator) >= 40) {
    stepLabel(Math.sign(wheelAccumulator))
    wheelAccumulator = 0
  }
}

const closeLabelOverlay = (): void => {
  isLabelSelectActive.value = false
  labelSelectRef.value?.blur()
}

const selectLabelFromOverlay = (labelName: string): void => {
  selectLabel(labelName)
  closeLabelOverlay()
}

const isEditableTarget = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) {
    return false
  }
  if (target.isContentEditable) {
    return true
  }
  if (target instanceof HTMLSelectElement && isLabelSelectActive.value) {
    return false
  }
  return ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
}

const isUnmodifiedKey = (event: KeyboardEvent, key: string): boolean =>
  !event.ctrlKey && !event.metaKey && !event.altKey && event.key.toLowerCase() === key

const handleLabelOverlayKey = (event: KeyboardEvent): boolean => {
  if (
    !isLabelSelectActive.value &&
    !(
      isCompactMode.value &&
      event.target instanceof HTMLElement &&
      event.target.closest('.compact-label-selector')
    )
  ) {
    return false
  }
  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
    event.preventDefault()
    event.stopPropagation()
    stepLabel(event.key === 'ArrowUp' ? -1 : 1)
    return true
  }
  if (event.key !== 'Enter') {
    return false
  }
  event.preventDefault()
  event.stopPropagation()
  closeLabelOverlay()
  return true
}

const handleEscapeKey = (event: KeyboardEvent): boolean => {
  if (event.key !== 'Escape') {
    return false
  }
  if (isLabelSelectActive.value) {
    event.preventDefault()
    event.stopPropagation()
    closeLabelOverlay()
    return true
  }
  if (isMarkingLabel.value) {
    event.preventDefault()
    cancelLabelMarking()
  } else if (isFallbackFullscreen.value) {
    setFallbackFullscreen(false)
  }
  return true
}

const openLabelOverlayFromShortcut = (event: KeyboardEvent): boolean => {
  if (!isUnmodifiedKey(event, 'o')) {
    return false
  }
  event.preventDefault()
  event.stopPropagation()
  preselectLabelForOverlay()
  isLabelSelectActive.value = true
  if (isCompactMode.value) compactToolbarRef.value?.focusSelector()
  return true
}

const toggleFullscreenFromShortcut = (event: KeyboardEvent): boolean => {
  if (!isUnmodifiedKey(event, 'f')) {
    return false
  }
  event.preventDefault()
  event.stopPropagation()
  void toggleFullscreen()
  return true
}

const isPlusShortcut = (event: KeyboardEvent): boolean =>
  event.key === '+' || event.code === 'NumpadAdd'

const handleSegmentBoundaryShortcut = (event: KeyboardEvent): void => {
  if (event.repeat) return
  if (isPlusShortcut(event)) {
    event.preventDefault()
    startLabelMarking()
    return
  }
  if (event.key === '-' || event.code === 'NumpadSubtract') {
    event.preventDefault()
    void finishLabelMarking()
  }
}

const shouldIgnoreShortcut = (event: KeyboardEvent): boolean =>
  event.isComposing || event.ctrlKey || event.metaKey || event.altKey || isEditableTarget(event.target)

const handleKeyDown = (event: KeyboardEvent): void => {
  if (shouldIgnoreShortcut(event)) return

  const handled =
    handleJumpmarkShortcut(event) ||
    openLabelOverlayFromShortcut(event) ||
    toggleFullscreenFromShortcut(event) ||
    handleLabelOverlayKey(event) ||
    handleEscapeKey(event)
  if (handled) {
    return
  }
  handleSegmentBoundaryShortcut(event)
}

const preselectLabelForOverlay = (): void => {
  if (selectedLabelType.value) return
  const segments = timelineSegmentsForSelectedVideo.value
  if (segments.length === 0) {
    return
  }

  if (selectedSegmentId.value !== null) {
    const selectedSegment = segments.find((segment) => segment.id === selectedSegmentId.value)
    if (selectedSegment) {
      selectedLabelType.value = selectedSegment.label
      return
    }
  }

  const currentSegment = segments.find(
    (segment) => currentTime.value >= segment.startTime && currentTime.value <= segment.endTime
  )
  if (currentSegment) {
    selectedLabelType.value = currentSegment.label
  }
}

const startLabelMarking = (): void => {
  if (!canStartLabeling.value) {
    return
  }

  if (selectedVideoId.value && videoStore.currentVideo?.id !== selectedVideoId.value) {
    videoStore.setCurrentVideo(selectedVideoId.value)
  }

  flushPlaybackUiUpdate()
  labelMarkingStart.value = currentTime.value

  // FIX: Use startDraft statt startDraftSegment
  videoStore.startDraft(selectedLabelType.value, currentTime.value)
}

const finishLabelMarking = async (): Promise<void> => {
  if (!isMarkingLabel.value || videoStore.isDraftSaving) {
    return
  }
  if (!canMutateSelectedSegments.value) {
    showErrorMessage(getSegmentMutationBlockedMessage())
    cancelLabelMarking()
    return
  }

  flushPlaybackUiUpdate()
  const draftId = videoStore.draftSegment?.id
  const videoId = selectedVideoId.value
  const ownsDraft = (): boolean =>
    selectedVideoId.value === videoId && videoStore.draftSegment?.id === draftId
  try {
    videoStore.updateDraftEnd(currentTime.value)
    const createdSegment = await videoStore.commitDraft()
    if (!createdSegment && ownsDraft()) {
      showErrorMessage(videoStore.errorMessage || 'Label konnte nicht gespeichert werden.')
      return
    }
  } catch {
    if (ownsDraft()) showErrorMessage('Label-Markierung konnte nicht abgeschlossen werden.')
  }
}

const cancelLabelMarking = (): void => {
  videoStore.cancelDraft()
}

const jumpToExamination = (examination: SavedExamination): void => {
  seekToTime(examination.timestamp)
  currentMarker.value =
    examinationMarkers.value.find((m) => m.id === `exam-${String(examination.id)}`) || null
}

const sleep = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => window.setTimeout(resolve, milliseconds))

const isPredictionRerunPending = (status: string): boolean =>
  ['pending', 'running'].includes(status)

const pollPredictionRerun = async (
  videoId: number,
  historyId: number,
  loadSerial: number
): Promise<boolean> => {
  const maxAttempts = 120
  const intervalMs = 5000
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (!isCurrentSelectedVideoLoad(videoId, loadSerial)) {
      return false
    }
    if (attempt > 0) {
      await sleep(intervalMs)
    }
    if (!isCurrentSelectedVideoLoad(videoId, loadSerial)) {
      return false
    }

    const history = await videoStore.fetchPredictionProcessingHistory(videoId, historyId)
    if (history === null || isPredictionRerunPending(history.status)) {
      continue
    }
    if (!isCurrentSelectedVideoLoad(videoId, loadSerial)) {
      return false
    }
    if (history.status === 'success') {
      return true
    }
    throw new Error(history.details || 'Die KI-Segmentberechnung ist fehlgeschlagen.')
  }
  throw new Error('Zeitüberschreitung bei der KI-Segmentberechnung.')
}

type SegmentValidationResponseState = {
  annotationExpansionQueued: boolean
  jobStatus: string
  segmentAnnotationStatus: SegmentAnnotationStatus
  message: string
}

const normalizeSegmentValidationResponse = (value: unknown): SegmentValidationResponseState => {
  const responseData = asRecord(value)
  const postProcessingJob = asRecord(
    responseData.postProcessingJob ?? responseData.post_processing_job
  )
  const segmentAnnotationStatus =
    responseData.segmentAnnotationStatus ?? responseData.segment_annotation_status
  return {
    annotationExpansionQueued:
      (responseData.validationStatus ?? responseData.validation_status) === 'annotation_expansion_queued',
    jobStatus: stringValueOr(postProcessingJob.status ?? responseData.status),
    segmentAnnotationStatus: (segmentAnnotationStatus ?? 'not_started') as SegmentAnnotationStatus,
    message: stringValueOr(
      responseData.error ??
      asRecord(responseData.postValidationRebuild ?? responseData.post_validation_rebuild).details ??
      responseData.message
    )
  }
}

type SegmentValidationPollOptions = {
  showTerminalMessages: boolean
  showValidatedMessage: boolean
}

type SegmentValidationPollEntry = {
  awaitingExpansion: boolean
  previousRebuildId: number | null
  attempts: number
  options: SegmentValidationPollOptions
  promise: Promise<void>
  resolve: () => void
}

const segmentValidationPollEntries = new Map<number, SegmentValidationPollEntry>()
let segmentValidationPollLoop: Promise<void> | null = null
let segmentValidationPollTimer: ReturnType<typeof setTimeout> | null = null
let resolveSegmentValidationPollDelay: (() => void) | null = null
let segmentValidationPollingStopped = false

const finishSegmentValidationPoll = (videoId: number): void => {
  const entry = segmentValidationPollEntries.get(videoId)
  if (!entry) {
    return
  }
  segmentValidationPollEntries.delete(videoId)
  entry.resolve()
}

const waitForSegmentValidationPoll = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => {
    resolveSegmentValidationPollDelay = resolve
    segmentValidationPollTimer = setTimeout(() => {
      segmentValidationPollTimer = null
      resolveSegmentValidationPollDelay = null
      resolve()
    }, milliseconds)
  })

const stopSegmentValidationPolling = (): void => {
  segmentValidationPollingStopped = true
  if (segmentValidationPollTimer !== null) {
    clearTimeout(segmentValidationPollTimer)
    segmentValidationPollTimer = null
  }
  resolveSegmentValidationPollDelay?.()
  resolveSegmentValidationPollDelay = null
  Array.from(segmentValidationPollEntries.keys()).forEach(finishSegmentValidationPoll)
}

const finishValidatedSegmentPoll = (
  videoId: number,
  entry: SegmentValidationPollEntry,
  status: SegmentAnnotationStatus
): boolean => {
  if (status !== 'validated') {
    return false
  }
  videoRef.value?.load()
  if (entry.options.showTerminalMessages && entry.options.showValidatedMessage) {
    showSuccessMessage('Segmentvalidierung abgeschlossen.')
  }
  finishSegmentValidationPoll(videoId)
  return true
}

const finishFailedSegmentPoll = (
  videoId: number,
  entry: SegmentValidationPollEntry,
  status: SegmentAnnotationStatus
): boolean => {
  if (status !== 'cleanup_failed') {
    return false
  }
  const video = videoList.value.videos.find((item) => item.id === videoId)
  const details = video?.postValidationRebuild?.details
  if (entry.options.showTerminalMessages) {
    showErrorMessage(`Segmentvalidierung fehlgeschlagen${details ? `: ${details}` : '.'}`, 'danger')
  }
  finishSegmentValidationPoll(videoId)
  return true
}

const finishWaitingSegmentPoll = (
  videoId: number,
  entry: SegmentValidationPollEntry,
  status: SegmentAnnotationStatus
): boolean => {
  if (!['cleanup_required', 'not_started'].includes(status)) {
    return false
  }
  if (entry.options.showTerminalMessages) {
    showErrorMessage('Segmentvalidierung wartet auf die Nachverarbeitung.', 'danger')
  }
  finishSegmentValidationPoll(videoId)
  return true
}

const finishTimedOutSegmentPoll = (videoId: number, entry: SegmentValidationPollEntry): boolean => {
  if (entry.attempts < 120) {
    return false
  }
  if (entry.options.showTerminalMessages) {
    showSuccessMessage('Segmentvalidierung läuft weiter. Die Videoliste aktualisiert den Status.')
  }
  finishSegmentValidationPoll(videoId)
  return true
}

const isPreviousExpansionStatus = (videoId: number, entry: SegmentValidationPollEntry): boolean => {
  if (!entry.awaitingExpansion) return false
  const status = getVideoSegmentAnnotationStatus(videoId)
  const rebuildId = videosById.value.get(videoId)?.postValidationRebuild?.id ?? null
  return ['cleanup_failed', 'cleanup_required', 'not_started'].includes(status) &&
    rebuildId === entry.previousRebuildId
}

const processSegmentValidationPollResult = (videoId: number): void => {
  const entry = segmentValidationPollEntries.get(videoId)
  if (!entry) {
    return
  }

  entry.attempts += 1
  const status = getVideoSegmentAnnotationStatus(videoId)
  if (isPreviousExpansionStatus(videoId, entry)) {
    finishTimedOutSegmentPoll(videoId, entry)
    return
  }
  entry.awaitingExpansion = false
  if (finishValidatedSegmentPoll(videoId, entry, status)) return
  if (finishFailedSegmentPoll(videoId, entry, status)) return
  if (finishWaitingSegmentPoll(videoId, entry, status)) return
  finishTimedOutSegmentPoll(videoId, entry)
}

const runSegmentValidationPollLoop = (): Promise<void> => {
  if (segmentValidationPollLoop) {
    return segmentValidationPollLoop
  }

  segmentValidationPollLoop = (async () => {
    while (!segmentValidationPollingStopped && segmentValidationPollEntries.size > 0) {
      await waitForSegmentValidationPoll(5000)
      if (segmentValidationPollEntries.size === 0) {
        return
      }
      try {
        await videoStore.fetchAllVideos()
      } catch {
        Array.from(segmentValidationPollEntries.entries()).forEach(([videoId, entry]) => {
          if (entry.options.showTerminalMessages) {
            showErrorMessage('Status der Segmentvalidierung konnte nicht geladen werden.', 'danger')
          }
          finishSegmentValidationPoll(videoId)
        })
        return
      }

      Array.from(segmentValidationPollEntries.keys()).forEach(processSegmentValidationPollResult)
    }
  })().finally(() => {
    segmentValidationPollLoop = null
    if (!segmentValidationPollingStopped && segmentValidationPollEntries.size > 0) {
      void runSegmentValidationPollLoop()
    }
  })

  return segmentValidationPollLoop
}

const pollSegmentValidationStatus = (
  videoId: number,
  options: { showTerminalMessages?: boolean; showValidatedMessage?: boolean; awaitingExpansion?: boolean } = {}
): Promise<void> => {
  const existing = segmentValidationPollEntries.get(videoId)
  if (existing) {
    return existing.promise
  }

  let resolvePromise: () => void = () => undefined
  const promise = new Promise<void>((resolve) => {
    resolvePromise = resolve
  })
  segmentValidationPollEntries.set(videoId, {
    awaitingExpansion: options.awaitingExpansion ?? false,
    previousRebuildId: videosById.value.get(videoId)?.postValidationRebuild?.id ?? null,
    attempts: 0,
    options: {
      showTerminalMessages: options.showTerminalMessages ?? true,
      showValidatedMessage: options.showValidatedMessage ?? true
    },
    promise,
    resolve: resolvePromise
  })
  void runSegmentValidationPollLoop()
  return promise
}

const pollExistingSegmentCleanupVideos = (): void => {
  videoList.value.videos
    .filter((video) => isSegmentCleanupPending(video.id))
    .forEach((video) => {
      void pollSegmentValidationStatus(video.id, { showTerminalMessages: false })
    })
}

type SegmentValidationPayloadItem = {
  id: number
  start_time: number
  end_time: number
}

const prepareSegmentValidationPayload = (
  videoId: number
): SegmentValidationPayloadItem[] | null => {
  if (segmentSourceMode.value === 'prediction') {
    showErrorMessage('KI-Vorhersagen müssen zuerst als manuelle Segmente übernommen werden.')
    return null
  }
  if (!canMutateSelectedSegments.value) {
    showErrorMessage(getSegmentMutationBlockedMessage())
    return null
  }
  if (validationRequestVideoId.value !== null) {
    showErrorMessage(
      `Validierung für Video ${String(validationRequestVideoId.value)} läuft bereits.`
    )
    return null
  }

  const segments = timelineSegmentsForSelectedVideo.value.map((segment) => ({
    id: segment.id,
    start_time: segment.startTime,
    end_time: segment.endTime
  }))
  if (segments.length === 0) {
    showErrorMessage('Keine Segmente zum Validieren vorhanden')
    return null
  }

  const confirmed = confirm(
    `Möchten Sie alle ${String(segments.length)} Segmentannotationen von Video ${String(videoId)} als validiert markieren? Außerhalb-Segmente werden danach geschwärzt.`
  )
  if (!confirmed) {
    return null
  }
  return segments
}

const isValidationCleanupPending = (state: SegmentValidationResponseState): boolean =>
  state.annotationExpansionQueued ||
  ['queued', 'already_queued'].includes(state.jobStatus) ||
  ['cleanup_queued', 'cleanup_running'].includes(state.segmentAnnotationStatus)

const isValidationCleanupFailed = (state: SegmentValidationResponseState): boolean =>
  state.jobStatus === 'failed' || state.segmentAnnotationStatus === 'cleanup_failed'

const handleSegmentValidationResponse = async (
  videoId: number,
  responseData: unknown
): Promise<void> => {
  const validationState = normalizeSegmentValidationResponse(responseData)
  if (isValidationCleanupPending(validationState)) {
    showSuccessMessage('Segmentprüfung gespeichert. Nachverarbeitung läuft.')
    await pollSegmentValidationStatus(videoId, {
      awaitingExpansion: validationState.annotationExpansionQueued
    })
    return
  }
  if (isValidationCleanupFailed(validationState)) {
    showErrorMessage(
      `Segmentprüfung gespeichert, Nachverarbeitung fehlgeschlagen${validationState.message ? `: ${validationState.message}` : '.'}`,
      'danger'
    )
    return
  }

  const data = asRecord(responseData)
  showSuccessMessage(
    `Erfolgreich! ${displayValue(data.updatedCount)} von ${displayValue(data.totalSegments ?? data.requestedCount)} Segmenten validiert.`
  )
  await videoStore.fetchAllVideos()
}

// Validate all video segments (complete video review)
const submitVideoSegments = async (videoId: number): Promise<void> => {
  if (!videoId) {
    showErrorMessage('Kein Video ausgewählt')
    return
  }
  const segmentPayload = prepareSegmentValidationPayload(videoId)
  if (!segmentPayload) {
    return
  }

  try {
    clearErrorMessage()
    clearSuccessMessage()
    validationRequestVideoId.value = videoId
    await nextTick()
    const response = await axiosInstance.post(
      r(`media/videos/${String(videoId)}/segments/validate-bulk/`),
      {
        ...(studyCohortId.value === null ? {} : { studyCohortId: studyCohortId.value }),
        segmentIds: segmentPayload.map((s) => s.id),
        segments: segmentPayload,
        isValidated: true,
        notes: `Vollständige Video-Review abgeschlossen am ${new Date().toLocaleString('de-DE')}`,
        informationSourceName: 'manual_annotation', // or 'manual_validation', see backend
        annotator: activeAnnotatorPrincipal.value
      }
    )
    await handleSegmentValidationResponse(videoId, response.data)
    lastValidationClickedVideoId.value = videoId

    // Reload segments to reflect validation status + updated times
    await loadVideoSegments()
  } catch (error: unknown) {
    const responseData = getRequestErrorData(error)
    const updated = responseData.updatedCount ?? responseData.updated_count
    if (typeof updated === 'number' && updated > 0) {
      showErrorMessage(`Segmentprüfung gespeichert (${String(updated)} Segmente). Nachverarbeitung fehlgeschlagen. Bitte die Nachverarbeitung erneut starten oder die Frame-Herkunft prüfen.`, 'danger')
      await videoStore.fetchAllVideos()
    } else {
      showErrorMessage(`Validierung fehlgeschlagen: ${getRequestErrorMessage(error)}`)
    }
  } finally {
    if (validationRequestVideoId.value === videoId) {
      validationRequestVideoId.value = null
    }
  }
}

const handleValidateAndMark = async (videoId: number | null): Promise<void> => {
  if (!videoId) {
    showErrorMessage('Kein Video ausgewählt')
    return
  }

  await submitVideoSegments(videoId)
}

type OutsideBlackeningResponseState = {
  outsideSegmentCount: number
  jobStatus: string
  message: string
}

const setOutsideBlackeningRequestState = (videoId: number, isPending: boolean): void => {
  const nextRequestVideoIds = new Set(outsideBlackeningRequestVideoIds.value)
  if (isPending) {
    nextRequestVideoIds.add(videoId)
  } else {
    nextRequestVideoIds.delete(videoId)
  }
  outsideBlackeningRequestVideoIds.value = nextRequestVideoIds
}

const normalizeOutsideBlackeningResponse = (value: unknown): OutsideBlackeningResponseState => {
  const responseData = asRecord(value)
  const postProcessingJob = asRecord(
    responseData.postProcessingJob ?? responseData.post_processing_job
  )
  return {
    outsideSegmentCount: Number(
      responseData.outsideSegmentCount ?? responseData.outside_segment_count ?? 0
    ),
    jobStatus: stringValueOr(postProcessingJob.status ?? responseData.status),
    message: stringValueOr(responseData.error ?? responseData.message)
  }
}

const outsideBlackeningFailureMessage = (message: string): string =>
  `Schwärzung der Außerhalb-Segmente fehlgeschlagen${message ? `: ${message}` : '.'}`

const isImplicitOutsideBlackeningNoop = (state: OutsideBlackeningResponseState): boolean =>
  !state.jobStatus && state.outsideSegmentCount === 0

const handleOutsideBlackeningResponseState = (
  responseState: OutsideBlackeningResponseState,
  videoId: number
): boolean => {
  const { outsideSegmentCount, jobStatus, message } = responseState

  switch (jobStatus) {
    case 'completed':
      videoRef.value?.load()
      void videoStore.fetchAllVideos()
      showSuccessMessage(`Außerhalb-Segmente geschwärzt (${String(outsideSegmentCount)} Segmente).`)
      return true
    case 'queued':
      showSuccessMessage(
        `Schwärzung der Außerhalb-Segmente gestartet (${String(outsideSegmentCount)} Segmente).`
      )
      void pollSegmentValidationStatus(videoId, { showValidatedMessage: false })
      return true
    case 'already_queued':
      showSuccessMessage('Schwärzung der Außerhalb-Segmente läuft bereits.')
      void pollSegmentValidationStatus(videoId, { showValidatedMessage: false })
      return true
    case 'busy':
      showErrorMessage('Ein anderer Verarbeitungsvorgang für dieses Video läuft bereits.')
      return true
    case 'failed':
      showErrorMessage(outsideBlackeningFailureMessage(message), 'danger')
      void videoStore.fetchAllVideos()
      return true
    case 'noop':
      showSuccessMessage('Keine Außerhalb-Segmente gefunden. Es wurde nichts gestartet.')
      return true
    default:
      if (isImplicitOutsideBlackeningNoop(responseState)) {
        showSuccessMessage('Keine Außerhalb-Segmente gefunden. Es wurde nichts gestartet.')
        return true
      }
      return false
  }
}

const blackenOutsideSegmentsForSelectedVideo = async (): Promise<void> => {
  const videoId = selectedVideoId.value
  if (!videoId) {
    showErrorMessage('Kein Video ausgewählt')
    return
  }

  if (!canAnnotateSegments(videoId)) {
    showErrorMessage(
      'Außerhalb-Segmente können erst nach validierter Anonymisierung geschwärzt werden.'
    )
    return
  }

  if (!hasValidatedOutsideSegments(videoId)) {
    showErrorMessage(
      'Außerhalb-Segmente können erst geschwärzt werden, wenn validierte Outside-Segmente vorliegen und alle Segmente validiert sind.'
    )
    return
  }

  if (outsideBlackeningRequestVideoIds.value.has(videoId)) {
    showErrorMessage(`Schwärzung für Video ${String(videoId)} wird bereits gestartet.`)
    return
  }

  if (!confirm(`Außerhalb-Segmente für Video ${String(videoId)} erneut schwärzen?`)) {
    return
  }

  setOutsideBlackeningRequestState(videoId, true)
  try {
    const response = await axiosInstance.post(
      r(endpoints.media.videoSegmentsBlackenOutside(videoId)),
      {
        onlyValidated: true
      }
    )
    if (
      handleOutsideBlackeningResponseState(
        normalizeOutsideBlackeningResponse(response.data),
        videoId
      )
    ) {
      return
    }

    showErrorMessage('Unerwarteter Status beim Schwärzen der Außerhalb-Segmente.', 'danger')
  } catch (error: unknown) {
    const responseData = getRequestErrorData(error)
    if (
      Object.keys(responseData).length > 0 &&
      handleOutsideBlackeningResponseState(
        normalizeOutsideBlackeningResponse(responseData),
        videoId
      )
    ) {
      return
    }
    await guarded(rejectedUnknown(error))
  } finally {
    setOutsideBlackeningRequestState(videoId, false)
  }
}

function checkSegmentMutationAllowed(): boolean {
  if (canMutateSelectedSegments.value) return true
  showErrorMessage(getSegmentMutationBlockedMessage())
  return false
}

const saveSegmentChanges = async (): Promise<void> => {
  clearSuccessMessage()
  if (!checkSegmentMutationAllowed()) return
  if (segmentSourceMode.value === 'prediction') {
    await importPredictionSegmentsToCorrection()
    return
  }
  const videoId = selectedVideoId.value
  try {
    const result = await videoStore.persistDirtySegments()
    if (selectedVideoId.value !== videoId) return
    if (result.status === 'saved') {
      showSuccessMessage('Segment-Änderungen gespeichert')
    } else if (result.status === 'incomplete') {
      showErrorMessage(
        videoStore.draftSegment
          ? 'Bitte zuerst die Label-Markierung abschließen oder abbrechen.'
          : `${String(result.remainingCount)} Segmentänderungen sind noch nicht gespeichert.`
      )
    }
  } catch (error: unknown) {
    if (selectedVideoId.value === videoId) await guarded(rejectedUnknown(error))
  }
}

const discardSegmentChanges = async (): Promise<void> => {
  if (!checkSegmentMutationAllowed()) return
  if (await loadVideoSegments()) {
    showSuccessMessage(segmentSourceMode.value === 'prediction'
      ? 'Lokale Änderungen an KI-Vorhersagen verworfen'
      : 'Lokale Änderungen verworfen')
  }
}

function canImportPredictionSegments(): boolean {
  if (!checkSegmentMutationAllowed()) return false
  if (timelineSegmentsForSelectedVideo.value.length) return true
  showErrorMessage('Keine KI-Segmente zum Übernehmen vorhanden')
  return false
}

const importPredictionSegmentsToCorrection = async (): Promise<void> => {
  const videoId = selectedVideoId.value
  const loadSerial = selectedVideoLoadSerial
  if (!videoId || isImportingPredictionSegments.value) {
    return
  }
  if (!canImportPredictionSegments()) return

  isImportingPredictionSegments.value = true
  try {
    const payload = {
      replace_existing: true,
      ...(studyCohortId.value === null ? {} : { study_cohort_id: studyCohortId.value }),
      segments: timelineSegmentsForSelectedVideo.value.map((segment) => ({
        label_name: segment.label,
        start_time: segment.startTime,
        end_time: segment.endTime,
        export_segment: Boolean(segment.exportSegment)
      }))
    }

    await axiosInstance.post(
      r(endpoints.media.videoSegmentsImportPredictions(videoId)),
      payload
    )

    if (!isCurrentSelectedVideoLoad(videoId, loadSerial) || segmentSourceMode.value !== 'prediction') return
    segmentSourceMode.value = 'prediction_correction'
    if (await loadVideoSegments()) {
      showSuccessMessage('KI-Vorhersagen wurden als separater Korrektur-Track übernommen')
    }
  } catch (error: unknown) {
    if (isCurrentSelectedVideoLoad(videoId, loadSerial)) await guarded(rejectedUnknown(error))
  } finally {
    isImportingPredictionSegments.value = false
  }
}

const buildPredictionRerunPayload = (): RerunPredictionSegmentsPayload => {
  if (predictionModelMode.value === 'huggingface') {
    return {
      hfModelId: huggingFaceModelId.value.trim(),
      labelsetName: defaultPredictionLabelsetName.value,
      replacePredictionSegments: true,
      deleteFramesAfter: true
    }
  }
  return {
    modelMetaId: selectedPredictionModelMetaId.value,
    replacePredictionSegments: true,
    deleteFramesAfter: true
  }
}

const waitForPredictionRerunCompletion = async (
  response: RerunPredictionSegmentsResponse,
  videoId: number,
  loadSerial: number
): Promise<boolean> => {
  if (response.status === 'completed') {
    return true
  }
  const queuedStatuses: RerunPredictionSegmentsResponse['status'][] = [
    'queued',
    'already_queued',
    'pending_after_rebuild'
  ]
  if (!queuedStatuses.includes(response.status)) {
    throw new Error(response.message || `Unerwarteter KI-Jobstatus: ${response.status}`)
  }
  if (response.job.historyId === null) {
    throw new Error('Der KI-Hintergrundjob enthält keine verfolgbaren Verlaufsdaten.')
  }
  showSuccessMessage(
    response.status === 'pending_after_rebuild'
      ? 'KI-Berechnung startet nach Abschluss der Videoverarbeitung.'
      : 'KI-Berechnung wurde gestartet.'
  )
  return pollPredictionRerun(videoId, response.job.historyId, loadSerial)
}

const loadPredictionRerunResult = async (videoId: number, loadSerial: number): Promise<void> => {
  if (!isCurrentSelectedVideoLoad(videoId, loadSerial)) {
    return
  }
  segmentSourceMode.value = 'prediction'
  await loadVideoSegments()
  if (!isCurrentSelectedVideoLoad(videoId, loadSerial)) {
    return
  }
  showSuccessMessage(
    `KI-Vorhersagen neu berechnet (${String(timelineSegmentsForSelectedVideo.value.length)} Segmente)`
  )
}

const rerunPredictionSegmentsForSelectedVideo = async (): Promise<void> => {
  if (!selectedVideoId.value || !canRerunPredictionSegments.value) {
    return
  }

  const videoId = selectedVideoId.value
  const loadSerial = selectedVideoLoadSerial
  isRerunningPredictionSegments.value = true
  try {
    const response = await videoStore.rerunPredictionSegments(
      videoId,
      buildPredictionRerunPayload()
    )
    await videoStore.fetchPredictionModels()
    if (!isCurrentSelectedVideoLoad(videoId, loadSerial)) {
      return
    }
    const completed = await waitForPredictionRerunCompletion(response, videoId, loadSerial)
    if (!completed) {
      return
    }
    await loadPredictionRerunResult(videoId, loadSerial)
  } catch (error: unknown) {
    if (isCurrentSelectedVideoLoad(videoId, loadSerial)) {
      await guarded(rejectedUnknown(error))
    }
  } finally {
    isRerunningPredictionSegments.value = false
  }
}

// Video event handlers from AnonymizationValidationComponent
const onVideoError = (event: Event): void => {
  if (isAbortLikeError(event)) {
    return
  }
  showErrorMessage('Fehler beim Laden des Videos. Bitte versuchen Sie es erneut.')
}

const getSegmentAnnotationStatusBadgeText = (videoId: number): string => {
  const status = getVideoSegmentAnnotationStatus(videoId)
  if (status === 'cleanup_queued' || status === 'cleanup_running') {
    return 'Außerhalb-Frames werden geschwärzt'
  }
  if (status === 'cleanup_failed') {
    return 'Außerhalb-Frame-Prüfung fehlgeschlagen'
  }
  if (status === 'cleanup_required') {
    return 'Außerhalb-Frame-Prüfung erforderlich'
  }
  if (status === 'validated' || isAnnotationFinished(videoId)) {
    return 'Segmentvalidiert'
  }
  return ''
}

const getSegmentAnnotationStatusBadgeClass = (videoId: number): string => {
  const status = getVideoSegmentAnnotationStatus(videoId)
  if (status === 'cleanup_queued' || status === 'cleanup_running') {
    return 'bg-info text-dark'
  }
  if (status === 'cleanup_failed' || status === 'cleanup_required') {
    return 'bg-warning text-dark'
  }
  if (status === 'validated' || isAnnotationFinished(videoId)) {
    return 'bg-success'
  }
  return 'bg-secondary'
}

const getVideoDropdownStatus = (videoId: number): VideoDropdownStatus => {
  // Keep anonymization validation and segment annotation validation separate:
  // filters decide visibility, while this resolver alone decides row color/text.
  return resolveVideoDropdownStatus({
    canViewProcessedVideo: canViewProcessedVideo(videoId),
    segmentAnnotationStatus: getVideoSegmentAnnotationStatus(videoId),
    isAnonymizationValidated: isVideoValidated(videoId)
  })
}

function getVideoCountByDropdownStatus(status: VideoDropdownStatus): number {
  return videos.value.filter((video) => getVideoDropdownStatus(video.id) === status).length
}

// ✅ NEW: Helper functions for video status display
const getVideoStatusIndicator = (videoId: number): string => {
  if (!canViewProcessedVideo(videoId)) {
    return `Noch nicht nutzbar: ${getStatusText(getVideoAnonymizationStatus(videoId))}`
  }
  if (canAnnotateSegments(videoId) && isAnnotationFinished(videoId)) {
    return 'Video bereits validiert'
  }

  const item = getVideoOverviewItem(videoId)
  if (!item) {
    return ''
  }

  const statusIndicators: { [key: string]: string } = {
    not_started: '⏳ Wartend',
    processing_anonymization: '🔄 In Verarbeitung',
    extracting_frames: '🎬 Frames',
    started: 'Gestartet',
    anonymized: 'Anonymisiert, Metadaten noch offen',
    done_processing_anonymization: 'Zurück zu Schritt 1 - Anonymisierung validieren',
    validated: 'Video startklar für Dokumentation!',
    unknown: 'Status unbekannt',
    failed: '❌ Fehler'
  }

  return statusIndicators[item.anonymizationStatus] || item.anonymizationStatus
}

const getStatusBadgeClass = (status: string): string => {
  const classes: { [key: string]: string } = {
    not_started: 'bg-secondary',
    processing_anonymization: 'bg-warning',
    extracting_frames: 'bg-info',
    started: 'bg-info',
    anonymized: 'bg-warning',
    done_processing_anonymization: 'bg-success',
    validated: 'bg-primary',
    unknown: 'bg-secondary',
    failed: 'bg-danger'
  }
  return classes[status] || 'bg-secondary'
}

const getStatusText = (status: string): string => {
  const texts: { [key: string]: string } = {
    not_started: 'Nicht gestartet',
    processing_anonymization: 'Anonymisierung läuft',
    extracting_frames: 'Frames extrahieren',
    started: 'Gestartet',
    anonymized: 'Anonymisiert',
    done_processing_anonymization: 'Fertig',
    validated: 'Validiert',
    unknown: 'Status unbekannt',
    failed: 'Fehlgeschlagen'
  }
  return texts[status] || status
}

// Tracks anonymization validation. Segment annotation validation is tracked by isAnnotationFinished().
const isVideoValidated = (videoId: number): boolean => {
  const item = getVideoOverviewItem(videoId)
  return item?.anonymizationStatus === 'validated'
}

// A finished annotation stays editable while its anonymization is post-processed,
// but never while the anonymization itself awaits approval.
function canAnnotateSegments(videoId: number): boolean {
  if (isVideoValidated(videoId)) return true
  return isAnnotationFinished(videoId) &&
    getVideoOverviewItem(videoId)?.anonymizationPhase !== 'awaiting_validation'
}

// Fire loader whenever selectedVideoId changes programmatically.
// Keep this after all setup bindings it can call; immediate watchers run during setup.
watch(
  [selectedVideoId, isInitialLoading, videoDropdownLoadError],
  async ([newId, loading, error]) => {
    if (loading || error) return
    await waitForLoadingOrder()
    if (newId !== selectedVideoId.value) return
    if (typeof newId === 'number') {
      videoStore.setCurrentVideo(newId)
    }

    await loadSelectedVideo(newId)
  }
)

watch(
  () => route.query.video,
  (v) => {
    const videoId = Number(v ?? '') || null
    if (videoId !== selectedVideoId.value) {
      selectedVideoId.value = videoId
    }
  },
  { immediate: true }
)
const messageHeading = computed(() => (messageTone.value === 'danger' ? 'Achtung:' : 'Hinweis:'))

const importPredictionButtonLabel = computed(() =>
  isImportingPredictionSegments.value ? 'Übernehme...' : 'Als manuelle Segmente übernehmen'
)

const rerunPredictionButtonLabel = computed(() =>
  isRerunningPredictionSegments.value ? 'KI läuft...' : 'KI neu berechnen'
)

const segmentEditingHeading = computed(() =>
  canMutateSelectedSegments.value ? 'Segmentbearbeitung aktiv' : 'Video bereits validiert'
)

const segmentEditingDescription = computed(() =>
  isAnnotatorOverrideActive.value
    ? 'Segmentänderungen laufen unter dem aktiven Annotator-Override. "Zurück zu meinem Nutzer" setzt den Scope zurück.'
    : 'Segmentänderungen sind wieder möglich. Der Zurück-Button des Browsers beendet diesen Modus.'
)

const validationButtonLabel = computed(() =>
  isValidatingSegments.value ? 'Validierung läuft...' : 'Annotation validieren'
)

const validationActionLabel = computed(() =>
  isValidatingSegments.value
    ? selectedVideoId.value === validationRequestVideoId.value
      ? 'Übermittelt – bitte warten'
      : `Validierung für Video ${String(validationRequestVideoId.value)} läuft`
    : selectedVideoId.value !== null && isSegmentCleanupFailed(selectedVideoId.value)
      ? `Validierung erneut starten (${String(timelineSegmentsForSelectedVideo.value.length)})`
      : `Alle Segmente validieren (${String(timelineSegmentsForSelectedVideo.value.length)})`
)

const blackeningButtonLabel = computed(() =>
  isBlackeningOutsideSegments.value
    ? 'Schwärzung wird gestartet...'
    : 'Außerhalb-Segmente schwärzen'
)
</script>

<style scoped>
.examination-video {
  max-height: 400px;
}

.video-container {
  position: relative;
  background: #000;
  border-radius: 8px;
  overflow: hidden;
  z-index: 100;
}

.video-container.compact-fullscreen {
  display: flex;
  flex-direction: column;
  position: fixed;
  inset: 0;
  width: 100vw;
  height: 100dvh;
  max-width: none;
  max-height: none;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 0;
}
.video-container.compact-fullscreen .examination-video {
  display: block;
  flex: 1 1 0;
  min-height: 0;
  width: 100%;
  height: 0;
  max-height: none;
  object-fit: contain;
}

.timeline-height-handle {
  height: 12px;
  margin-top: 4px;
  border-radius: 6px;
  background: #dee2e6;
  cursor: ns-resize;
  user-select: none;
  touch-action: none;
}

.timeline-height-handle:hover,
.timeline-height-handle:focus-visible {
  background: #adb5bd;
  outline: 2px solid #344767;
  outline-offset: 2px;
}

.fullscreen-toggle {
  position: absolute;
  top: 8px;
  right: 8px;
  z-index: 6;
  border: none;
  border-radius: 999px;
  padding: 6px 10px;
  background: rgba(0, 0, 0, 0.6);
  color: #fff;
  cursor: pointer;
}

.fullscreen-toggle:hover {
  background: rgba(0, 0, 0, 0.75);
}

.timeline-wrapper {
  border: 1px solid #dee2e6;
  border-radius: 8px;
  padding: 15px;
  background: #f8f9fa;
}

.timeline-controls {
  border-top: 1px solid #dee2e6;
  padding-top: 15px;
}

.control-select {
  min-width: 180px;
}

.control-button {
  min-width: 140px;
}

.list-group-item {
  border: none;
  border-bottom: 1px solid #dee2e6;
}

.list-group-item:last-child {
  border-bottom: none;
}

.video-dropdown-option {
  font-family: 'Segoe UI', system-ui, sans-serif;
}

.video-dropdown {
  position: relative;
}

.video-dropdown-trigger {
  width: 100%;
  min-height: 42px;
  border: 1px solid #ced4da;
  border-radius: 0.375rem;
  background: #ffffff;
  color: #212529;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0.5rem 0.75rem;
  text-align: left;
}

.video-dropdown-trigger:disabled {
  background: #e9ecef;
  color: #6c757d;
  cursor: not-allowed;
}

.video-dropdown-trigger-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.video-dropdown-trigger-content {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 0.55rem;
}

.video-dropdown-loading-panel,
.video-dropdown-load-error {
  margin-top: 0.5rem;
  border: 1px solid #cfe2ff;
  border-radius: 0.5rem;
  background: #f5f9ff;
  color: #334155;
  padding: 0.7rem 0.8rem;
}

.video-dropdown-loading-heading {
  margin-bottom: 0.5rem;
  font-size: 0.84rem;
  font-weight: 600;
}

.video-dropdown-loading-stages {
  display: flex;
  flex-wrap: wrap;
  gap: 0.45rem;
}

.video-dropdown-loading-stage {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  border-radius: 999px;
  background: #e7f1ff;
  color: #0a58ca;
  font-size: 0.76rem;
  font-weight: 600;
  padding: 0.25rem 0.55rem;
}

.video-dropdown-loading-stage.complete {
  background: #d1e7dd;
  color: #146c43;
}

.video-dropdown-loading-stage .spinner-border {
  width: 0.75rem;
  height: 0.75rem;
  border-width: 0.12em;
}

.video-dropdown-load-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  border-color: #f1aeb5;
  background: #fff5f5;
  color: #842029;
  font-size: 0.84rem;
}

.video-dropdown-menu {
  position: absolute;
  top: calc(100% + 0.25rem);
  left: 0;
  right: 0;
  z-index: 2000;
  max-height: 320px;
  overflow-y: auto;
  border: 1px solid #ced4da;
  border-radius: 0.5rem;
  background: #ffffff;
  box-shadow: 0 10px 24px rgba(0, 0, 0, 0.12);
}

.video-dropdown-search {
  position: sticky;
  top: 0;
  z-index: 1;
  padding: 0.625rem;
  background: #ffffff;
  border-bottom: 1px solid #eef1f4;
}

.video-dropdown-search-input {
  width: 100%;
  border: 1px solid #ced4da;
  border-radius: 0.375rem;
  color: #212529;
  font-size: 0.875rem;
  padding: 0.45rem 0.65rem;
}

.video-dropdown-search-input:focus {
  outline: none;
  border-color: #0d6efd;
  box-shadow: 0 0 0 0.16rem rgba(13, 110, 253, 0.16);
}

.video-dropdown-filters {
  position: sticky;
  top: 55px;
  z-index: 1;
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
  padding: 0 0.625rem 0.625rem;
  background: #ffffff;
  border-bottom: 1px solid #eef1f4;
}

.video-dropdown-filter-button {
  border: 1px solid #ced4da;
  border-radius: 999px;
  background: #ffffff;
  color: #495057;
  font-size: 0.78rem;
  font-weight: 600;
  line-height: 1.2;
  padding: 0.28rem 0.65rem;
}

.video-dropdown-filter-button:hover,
.video-dropdown-filter-button.active {
  border-color: #0d6efd;
  background: #e7f1ff;
  color: #0a58ca;
}

.video-dropdown-empty {
  color: #6c757d;
  font-size: 0.875rem;
  padding: 0.85rem;
  text-align: center;
}

.video-dropdown-item {
  width: 100%;
  border: none;
  border-left: 0.75rem solid transparent;
  background: transparent;
  padding: 0.75rem 0.85rem;
  text-align: left;
  border-bottom: 1px solid #eef1f4;
}

.video-dropdown-item:last-child {
  border-bottom: none;
}

.video-dropdown-item:hover:not(:disabled) {
  background: #f8f9fa;
}

.video-dropdown-item:disabled {
  opacity: 0.7;
  cursor: not-allowed;
}

.video-dropdown-main {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  margin-bottom: 0.25rem;
}

.video-dropdown-title {
  font-weight: 600;
}

.video-dropdown-status-badge {
  font-size: 0.78rem;
  font-weight: 700;
  border-radius: 999px;
  padding: 0.28rem 0.72rem;
  white-space: nowrap;
}

.badge-ready {
  background: #198754;
  color: #ffffff;
}

.badge-validated {
  background: #0d6efd;
  color: #ffffff;
}

.badge-cleanup {
  background: #0dcaf0;
  color: #073642;
}

.badge-pending {
  background: #ffc107;
  color: #212529;
}

.badge-unusable {
  background: #6c757d;
  color: #ffffff;
}

.video-dropdown-meta {
  font-size: 0.78rem;
  color: #5f6b76;
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem;
}

.video-dropdown-annotators {
  margin-top: 0.35rem;
  font-size: 0.78rem;
  color: #495057;
}

.video-dropdown-annotators-other {
  color: #0d6efd;
  font-weight: 700;
}

.video-dropdown-item-selected {
  background: #e7f1ff;
}

.video-dropdown-item-validated {
  border-left-color: #0d6efd;
}

.video-dropdown-item-ready {
  border-left-color: #198754;
}

.video-dropdown-item-cleanup {
  border-left-color: #0dcaf0;
}

.video-dropdown-item-pending {
  border-left-color: #ffc107;
}

.video-dropdown-item-unusable {
  border-left-color: #6c757d;
}

.validation-status-alert {
  border-left: 4px solid #28a745;
  background: linear-gradient(135deg, #d4edda 0%, #c3e6cb 100%);
}

.validation-processing-alert {
  border-left: 4px solid #0dcaf0;
  background: #eefaff;
}

.validation-failed-alert {
  border-left: 4px solid #ffc107;
  background: #fff8e1;
}

.validation-status-alert .ni {
  opacity: 0.8;
}

.validation-action-button {
  font-size: 0.9rem;
  font-weight: 600;
  padding: 0.45rem 1rem;
  border-radius: 999px;
  border: 1px solid #1f7a3a;
  background: linear-gradient(135deg, #32b55b 0%, #239245 100%);
  color: #ffffff;
  box-shadow: 0 4px 10px rgba(35, 146, 69, 0.25);
}

.validation-action-button:hover {
  background: linear-gradient(135deg, #2ca650 0%, #1f7a3a 100%);
  color: #ffffff;
}

.validation-action-button:focus {
  box-shadow: 0 0 0 0.2rem rgba(35, 146, 69, 0.3);
}

.validation-action-button-pending,
.validation-action-button-pending:hover,
.validation-action-button-pending:disabled {
  border-color: #0aa2c0;
  background: #cff4fc;
  color: #055160;
  box-shadow: none;
  cursor: wait;
  opacity: 1;
}

.validation-submitted-alert {
  width: min(100%, 760px);
  margin-bottom: 0.75rem;
  border-left: 4px solid #0dcaf0;
  color: #055160;
  font-size: 0.9rem;
  text-align: left;
}

.validation-action-icon {
  font-size: 18px;
}

.validation-click-indicator {
  border: 1px solid #d5dbe3;
}

.validation-click-indicator-active {
  background: linear-gradient(135deg, #e4f7eb 0%, #d2f0dd 100%);
  border-color: #2e9e55;
  color: #165b33;
}

.validation-click-indicator-muted {
  background: #f8f9fa;
  color: #495057;
}

.shortcuts-details {
  display: inline-block;
}

.shortcuts-toggle {
  list-style: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 10px 2px 6px;
  border: 1px solid #dee2e6;
  border-radius: 999px;
  background: #f8f9fa;
  cursor: pointer;
  user-select: none;
}

.shortcuts-toggle::-webkit-details-marker {
  display: none;
}

.shortcuts-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: #0d6efd;
  color: #fff;
  font-weight: 700;
  font-size: 12px;
  line-height: 1;
}

.shortcuts-body {
  margin-top: 6px;
  padding: 6px 10px;
  border: 1px dashed #dee2e6;
  border-radius: 6px;
  background: #fff;
}
</style>
