<template>
  <main class="container-fluid py-4 study-cohort-page">
    <header class="mb-3">
      <div class="small text-uppercase text-muted fw-semibold">Registerstudien</div>
      <h3 class="mb-1">Studie und Kohorte vorbereiten</h3>
      <p class="text-muted mb-0">
        In fünf Schritten von der Hypothese zu pseudonymisierten Fällen: Berichte, Videos,
        Tabellen und strukturierte Befunde beschreiben dieselben Patientenuntersuchungen.
      </p>
      <button
        type="button"
        class="btn btn-link mt-2 mb-0 p-0"
        data-test="study-migration"
        @click="router.push('/studies/migration')"
      >
        Offene Terminologiekonflikte und Nachbearbeitung
      </button>
    </header>
    <div v-if="choices.error" class="alert alert-danger" role="alert">
      {{ choices.error }}
      <button type="button" class="btn btn-link" @click="choices.load()">Erneut laden</button>
    </div>

    <section class="card p-3 mb-3">
      <label
        for="saved-cohort"
        class="form-label"
        >Gespeicherte Kohorte</label
      >
      <select
        id="saved-cohort"
        v-model="selectedCohortId"
        class="form-select"
        data-test="saved-cohort"
        :disabled="saving"
        @change="selectCohort"
      >
        <option value="">Neue Kohorte</option>
        <option
          v-for="cohort in savedCohorts"
          :key="cohort.id"
          :value="String(cohort.id)"
        >
          {{ cohort.name }}
        </option>
      </select>
      <button
        type="button"
        class="btn btn-link mb-0"
        :disabled="saving || loading"
        data-test="reload-saved-options"
        @click="loadSavedOptions"
      >
        Kohorten, Datensätze und Zentren neu laden
      </button>
      <p
        v-if="savedMessage"
        role="status"
        class="mb-0"
      >
        {{ savedMessage }}
      </p>
    </section>

    <StudySetupGuide
      :steps="setupGuide.steps"
      :next-action="setupGuide.nextAction"
    />

    <form
      id="study-cohort-form"
      class="d-grid gap-4"
      @submit.prevent="previewCohort"
    >
      <section
        id="study-step-hypothesis"
        class="card shadow-sm"
      >
        <div class="card-header">
          <h5 class="mb-0">1. Hypothese</h5>
          <small class="text-muted">Name und Hypothese dokumentieren die Auswahl; sie sind keine Suchbegriffe.</small>
        </div>
        <div class="card-body row g-3">
          <div class="col-lg-4">
            <label
              class="form-label"
              for="study-name"
              >Studienname</label
            >
            <input
              id="study-name"
              v-model="studyName"
              class="form-control"
              type="text"
              autocomplete="off"
              data-test="study-name"
              placeholder="z. B. Polypendetektion 2026"
            />
          </div>
          <div class="col-lg-8">
            <label
              class="form-label"
              for="study-hypothesis"
              >Hypothese</label
            >
            <textarea
              id="study-hypothesis"
              v-model="hypothesis"
              class="form-control"
              rows="3"
              data-test="study-hypothesis"
              aria-describedby="study-hypothesis-help"
              placeholder="Formulieren Sie die zu prüfende Annahme."
            ></textarea>
            <ul
              id="study-hypothesis-help"
              class="small text-muted mt-2 mb-0"
            >
              <li><strong>Population:</strong> Welche Patienten und Untersuchungen? (Schritt 2)</li>
              <li>
                <strong>Index-Befund oder Exposition:</strong> Woran wird ein Fall erkannt? (Schritt 2
                Einschlusskriterien, Schritt 3 Datenquellen)
              </li>
              <li>
                <strong>Endpunkt:</strong> Was wird gemessen? (Analysedefinitionen im Protokoll)
              </li>
            </ul>
          </div>
        </div>
      </section>

      <section
        id="study-step-population"
        class="card shadow-sm"
      >
        <div class="card-header">
          <h5 class="mb-0">2. Population &amp; Protokoll</h5>
          <small class="text-muted">Optional. Ohne Einschränkung werden alle berechtigten Untersuchungen geprüft.</small>
        </div>
        <div class="card-body">
          <div id="study-cohort-terminology" class="mb-3">
            <StudyTerminologySelect
              v-model="browsingTerminology"
              label="Terminologie für die Kohortenfilter"
              optional
            >
              <small class="form-text">
                Wählen Sie die Untersuchung unten und den Befund unter
                „Datenquellen → Strukturierte Befunde“. Verbindliche Paketversionen legen Sie
                im Studienprotokoll fest.
              </small>
              <small v-if="!browsingTerminology.module" class="d-block form-text">
                Pakete können unter <a href="/einstellungen">Einstellungen → Terminologie</a>
                hinzugefügt werden.
              </small>
            </StudyTerminologySelect>
            <div v-if="packageConcepts" class="mt-2 small" role="status">
              {{ packageConcepts.examination.length }} Untersuchungen · {{ packageConcepts.finding.length }} Befunde
              <span v-if="packagePinned">· Version im Protokoll festgelegt</span>
              <button
                v-else
                type="button"
                class="btn btn-outline-primary btn-sm ms-2"
                data-test="pin-study-package"
                @click="pinStudyPackage"
              >
                {{ browsingTerminology.module }} · {{ browsingTerminology.version }} ins Protokoll übernehmen
              </button>
            </div>
            <small v-if="loadingTerms" class="d-block form-text" role="status">Paketbegriffe werden geladen …</small>
            <div v-if="termError" class="small text-danger" role="alert">
              {{ termError }}
              <button type="button" class="btn btn-link btn-sm p-0" @click="reloadTerms">Erneut laden</button>
            </div>
          </div>
          <details
            class="mb-3"
            data-test="cohort-eligibility"
          >
            <summary>Wann wird ein Patient aufgenommen?</summary>
            <ul class="mb-2 mt-2">
              <li>
                Es gibt eine zugeordnete Patientenuntersuchung mit pseudonymisiertem Patienten und
                Patientenhash.
              </li>
              <li>
                Mindestens ein zugeordneter Bericht oder ein Video hat eine bestätigte Anonymisierung,
                eine verarbeitete Datei und eine gespeicherte Integritätsprüfsumme.
              </li>
              <li>
                Die verarbeitete Datei muss lokal vorhanden und nicht leer sein, damit der Patient
                angezeigt wird.
              </li>
              <li>
                Für die Untersuchung müssen Sie Zugriff auf das Patientenzentrum und die Zentren
                aller zugeordneten Videos und Berichte haben.
              </li>
              <li>
                Alle gesetzten Filter müssen auf dieselbe Untersuchung passen. Ein Annotationslabel
                verlangt eine positive Frame-Annotation; ein KI-Segment allein genügt nicht.
              </li>
              <li>
                Verknüpfte Datensätze liefern gemeinsam die Kandidaten. Leere Datensätze oder Videos ohne
                Untersuchungszuordnung fügen keine Patienten hinzu.
              </li>
            </ul>
            <p class="mb-0 small">
              Ohne Datensatzverknüpfung werden alle berechtigten Untersuchungen geprüft. Es werden keine
              Patienten neu angelegt und keine Annotationen kopiert. Gespeicherte Kohorten gehören Ihrem
              Benutzerkonto.
            </p>
          </details>
          <div class="row g-3">
            <div class="col-sm-6 col-xl-3">
              <label
                class="form-label"
                for="date-from"
                >Datum von</label
              >
              <input
                id="date-from"
                v-model="filters.dateFrom"
                class="form-control"
                type="date"
                data-test="date-from"
              />
              <small class="form-text">Frühestes Untersuchungsdatum (optional).</small>
            </div>
            <div class="col-sm-6 col-xl-3">
              <label
                class="form-label"
                for="date-to"
                >Datum bis</label
              >
              <input
                id="date-to"
                v-model="filters.dateTo"
                class="form-control"
                type="date"
                data-test="date-to"
              />
              <small class="form-text">Spätestes Untersuchungsdatum (optional).</small>
            </div>
            <div class="col-sm-6 col-xl-3">
              <StudyTermField
                id="center-key"
                v-model="filters.centerKey"
                label="Zusätzlicher Zentrumsfilter"
                :options="centerOptions"
                :hint="centerLoadError
                  ? 'Zum Filtern die genaue Zentrumskennung eingeben.'
                  : 'Wählen Sie ein Zentrum oder lassen Sie den Filter auf „Alle“.'"
              />
            </div>
            <div class="col-sm-6 col-xl-3">
              <StudyTermField
                id="examination-name"
                v-model="filters.examinationName"
                label="Untersuchung"
                :options="packageConcepts?.examination"
                :suggestions="cohortOptions?.examinations"
                :hint="examinationHint"
                allow-manual
              />
            </div>
            <div class="col-sm-6 col-xl-3">
              <label
                class="form-label"
                for="case-limit"
                >Maximale Fälle</label
              >
              <input
                id="case-limit"
                v-model.number="filters.limit"
                class="form-control"
                type="number"
                min="1"
                max="500"
                step="1"
                data-test="case-limit"
              />
              <small class="form-text">1 bis 500 Patienten in der Vorschau.</small>
            </div>
          </div>
          <StudyMetadataEditor
            v-model="studyMetadata"
            :centers="studyCenters"
          />
          <p v-if="centerLoadError" role="alert" class="text-danger">{{ centerLoadError }}</p>
        </div>
      </section>

      <section
        id="study-step-sources"
        class="card shadow-sm"
      >
        <div class="card-header">
          <h5 class="mb-0">3. Datenquellen</h5>
          <small class="text-muted">Optionen erscheinen für jede gewählte Quelle; aktive Einstellungen bleiben immer sichtbar.</small>
        </div>
        <div class="card-body d-grid gap-3">
          <StudySourcePicker
            v-model="selectedSources"
            :coverage="hypothesisRows"
          />

          <fieldset
            v-if="sourceVisible('reports')"
            class="border rounded p-3"
            data-test="source-panel-reports"
          >
            <legend class="h6 float-none w-auto px-1">Berichte (PDF/TXT)</legend>
            <SourceDeselectedNotice
              v-if="!selectedSources.includes('reports')"
              :settings="sourceSettings('reports')"
              resettable
              @reset="resetSource('reports')"
            />
            <div class="row g-3">
              <div class="col-sm-6 col-xl-3">
                <StudyTermField
                  id="document-type"
                  v-model="filters.documentType"
                  label="Dokumenttyp"
                  :options="documentTypeOptions"
                  hint="Dokumenttypen der Studie und der zuletzt geladenen Vorschau."
                />
              </div>
              <div class="col-sm-6 col-xl-3">
                <label
                  class="form-label"
                  for="has-report"
                  >Bericht vorhanden</label
                >
                <select
                  id="has-report"
                  v-model="hasReportFilter"
                  class="form-select"
                  data-test="has-report"
                >
                  <option value="">Beliebig</option>
                  <StudyVocabularyOptions :options="choices.options('boolean')" />
                </select>
              </div>
            </div>
            <p class="small text-muted mt-2 mb-0">
              Textregeln der Studien-YAML schlagen aus anonymisierten Berichten Befunde vor (Schritt 5).
              Ohne Regeln dienen Berichte als Begleitmaterial der Fälle.
            </p>
          </fieldset>

          <fieldset
            v-if="sourceVisible('videos')"
            class="border rounded p-3"
            data-test="source-panel-videos"
          >
            <legend class="h6 float-none w-auto px-1">Videos und Frame-Annotationen</legend>
            <SourceDeselectedNotice
              v-if="!selectedSources.includes('videos')"
              :settings="sourceSettings('videos')"
              resettable
              @reset="resetSource('videos')"
            />
            <div class="row g-3">
              <div class="col-sm-6 col-xl-3">
                <StudyTermField
                  id="annotation-label"
                  v-model="filters.annotationLabel"
                  label="Annotationslabel"
                  :options="annotationOptions"
                  :suggestions="cohortOptions?.annotationLabels"
                  :hint="annotationHint"
                  allow-manual
                />
              </div>
              <div class="col-sm-6 col-xl-3">
                <label
                  class="form-label"
                  for="has-video"
                  >Video vorhanden</label
                >
                <select
                  id="has-video"
                  v-model="hasVideoFilter"
                  class="form-select"
                  data-test="has-video"
                >
                  <option value="">Beliebig</option>
                  <StudyVocabularyOptions :options="choices.options('boolean')" />
                </select>
              </div>
            </div>
            <div
              class="mt-3"
              data-test="cohort-datasets"
            >
              <label
                for="cohort-datasets"
                class="form-label"
                >Datensätze dieser Kohorte (Mehrfachauswahl)</label
              >
              <select
                id="cohort-datasets"
                v-model="selectedDatasetIds"
                multiple
                class="form-select"
                data-test="cohort-dataset-select"
              >
                <option
                  v-for="dataset in datasetOptions"
                  :key="dataset.id"
                  :value="dataset.id"
                >
                  {{ dataset.label }}
                </option>
              </select>
              <small
                >Die Vereinigung der zugeordneten Untersuchungen wird mit den Einschlussfiltern
                geprüft. Verknüpfungen werden erst mit „Kohorte speichern“ gespeichert. Datensätze
                verwalten Sie unterhalb dieses Schritts.</small
              >
            </div>
          </fieldset>

          <fieldset
            v-if="sourceVisible('tables')"
            class="border rounded p-3"
            data-test="source-panel-tables"
          >
            <legend class="h6 float-none w-auto px-1">Tabellenimporte</legend>
            <SourceDeselectedNotice
              v-if="!selectedSources.includes('tables')"
              :settings="sourceSettings('tables')"
            />
            <p class="small mb-0">
              Klinische Tabellen werden über eine gespeicherte Zuordnung auf Untersuchungen dieser
              Kohorte übernommen. Spalten und Werte einer CSV- oder Excel-Datei lassen sich dort
              direkt den Begriffen der Wissensbasis zuordnen. Der Import steht unterhalb dieses
              Schritts bereit, sobald die Studie gespeichert ist.
            </p>
          </fieldset>

          <fieldset
            v-if="sourceVisible('findings')"
            class="border rounded p-3"
            data-test="source-panel-findings"
          >
            <legend class="h6 float-none w-auto px-1">Strukturierte Befunde</legend>
            <SourceDeselectedNotice
              v-if="!selectedSources.includes('findings')"
              :settings="sourceSettings('findings')"
              resettable
              @reset="resetSource('findings')"
            />
            <div class="row g-3">
              <div class="col-sm-6 col-xl-3">
                <StudyTermField
                  id="finding"
                  v-model="filters.finding"
                  label="Befund"
                  :options="findingOptions"
                  :suggestions="cohortOptions?.findings"
                  :hint="findingHint"
                  allow-manual
                />
              </div>
            </div>
            <p class="small text-muted mt-2 mb-0">
              Befund-Einschlusskriterien und Analysedefinitionen mit Endpunkten pflegen Sie im
              Protokoll (Schritt 2). Bestätigte Textvorschläge aus Berichten werden ebenfalls zu
              strukturierten Befunden.
            </p>
          </fieldset>
        </div>
      </section>
    </form>

    <div
      v-show="sourceVisible('videos')"
      data-test="source-manage-videos"
    >
      <DatasetManager
        ref="dataset_manager"
        @changed="loadSavedOptions"
      />
    </div>
    <div
      v-show="sourceVisible('tables')"
      data-test="source-manage-tables"
    >
      <StudyTableImport
        :cohort="selectedCohortId ? Number(selectedCohortId) : null"
        @imported="import_completed"
      />
    </div>

    <section
      id="study-step-preview"
      class="card shadow-sm mt-4"
    >
      <div class="card-header">
        <h5 class="mb-0">4. Speichern &amp; Vorschau</h5>
        <small class="text-muted">Die Vorschau wird erst nach expliziter Anfrage geladen und verwendet die gespeicherte Definition.</small>
      </div>
      <div class="card-body">
        <div
          v-if="errorMessage"
          class="alert alert-danger py-2 mb-3"
          data-test="study-error"
        >
          {{ errorMessage }}
        </div>
        <div class="d-flex flex-wrap justify-content-end gap-2">
          <button
            v-if="selectedCohortId"
            type="button"
            class="btn btn-outline-danger mb-0 me-auto"
            :disabled="saving"
            data-test="delete-study"
            @click="delete_selected_study"
          >
            Studie löschen
          </button>
          <button
            type="button"
            class="btn btn-outline-secondary mb-0"
            :disabled="!selectedCohortId || saving || downloading"
            data-test="download-definition"
            @click="downloadDefinition"
          >
            Gespeicherte Definition (.yml)
          </button>
          <button
            type="button"
            class="btn btn-outline-primary mb-0"
            :disabled="saving || loading"
            data-test="save-cohort"
            @click="saveCohort"
          >
            {{ saving ? 'Wird gespeichert …' : 'Kohorte speichern' }}
          </button>
          <button
            class="btn btn-primary mb-0"
            type="submit"
            form="study-cohort-form"
            :disabled="loading"
            data-test="preview-button"
          >
            <span
              v-if="loading"
              class="spinner-border spinner-border-sm me-1"
              role="status"
              aria-hidden="true"
            ></span>
            {{ loading ? 'Kohorte wird berechnet…' : 'Kohorte anzeigen' }}
          </button>
        </div>
        <p v-if="selectedSavedCohort?.vocabularyManaged" class="mt-3 mb-0" role="status">
          Die Auswahllisten wurden von einem anderen System übernommen.
          Änderungen sind nur auf dem veröffentlichenden System möglich.
        </p>
        <StudyVocabularyPublication
          v-else-if="selectedSavedCohort?.vocabularyManaged === false && selection.study?.id === selectedSavedCohort.id"
          :key="`${String(selectedSavedCohort.id)}-${selectedSavedCohort.updatedAt}`"
          :cohort-id="selectedSavedCohort.id"
          :saved="!saving && !setupState.unsaved"
          :reset="!Object.keys(selectedSavedCohort.studyMetadata?.vocabulary ?? {}).length"
        />
      </div>
    </section>
    <template v-if="preview">
      <div
        class="alert alert-info mt-3"
        data-test="cohort-selection-scope"
      >
        {{ preview.summary.patientCount }} Patienten erfüllen die Datenbankkriterien.
        {{ preview.cases.length }} Patienten werden mit lokal verfügbaren Medien angezeigt und für
        den Excel-Export übernommen. Die Vorschau ist auf {{ preview.filters.limit }} Patienten
        begrenzt. Größere Trefferzahlen erfordern engere Filter oder ein höheres Limit (maximal
        500).
        <template v-if="preview.eligibility">
          <div>
            {{ preview.eligibility.candidateExaminationCount }} Kandidaten-Untersuchungen, davon
            {{ preview.eligibility.pseudonymousExaminationCount }} mit pseudonymisiertem Patienten
            und Hash.
          </div>
          <div v-if="preview.eligibility.datasetCount">
            {{ preview.eligibility.datasetCount }} Datensätze mit
            {{ preview.eligibility.datasetVideoCount }} Videos;
            {{ preview.eligibility.missingExaminationVideoCount }} ohne Untersuchungszuordnung,
            {{ preview.eligibility.conflictingPatientVideoCount }} mit widersprüchlicher
            Patientenzuordnung.
          </div>
        </template>
      </div>
      <section
        class="row g-3 mt-1"
        aria-label="Kohortenzusammenfassung"
      >
        <div
          v-for="metric in summaryMetrics"
          :key="metric.key"
          class="col-6 col-xl-3"
        >
          <div class="card shadow-sm h-100">
            <div class="card-body">
              <div class="small text-uppercase text-muted">{{ metric.label }}</div>
              <strong
                class="fs-4"
                :data-test="`summary-${metric.key}`"
                >{{ metric.value }}</strong
              >
            </div>
          </div>
        </div>
      </section>

      <div class="d-flex justify-content-end mt-3">
        <button
          type="button"
          class="btn btn-success mb-0"
          :disabled="preview.cases.length === 0"
          data-test="open-cohort-export"
          @click="openCohortExport"
        >
          Kohorte exportieren
        </button>
      </div>

      <section class="card shadow-sm mt-4">
        <div class="card-header d-flex justify-content-between align-items-center gap-3">
          <div>
            <h5 class="mb-0">Gruppierte Untersuchungsfälle</h5>
            <small class="text-muted"
              >Berichte und Videos bleiben je Patientenuntersuchung gebündelt.</small
            >
          </div>
          <span class="badge bg-secondary">{{ preview.cases.length }} angezeigt</span>
        </div>
        <div class="card-body">
          <div
            v-if="!preview.cases.length"
            class="text-muted"
            data-test="cohort-empty"
          >
            Keine exportierbaren Patienten in dieser Vorschau. Prüfen Sie zuerst die
            Datensatz-Annotationen und Untersuchungszuordnung, dann Patientenhash,
            Anonymisierungsfreigabe, Integritätsprüfsumme und lokale verarbeitete Datei. Entfernen
            Sie anschließend unnötige Filter und berechnen Sie die Vorschau erneut. „Kein Bericht“
            und „Kein Video“ zusammen schließen alle Fälle aus.
          </div>
          <div
            v-else
            class="d-grid gap-3"
            data-test="cohort-cases"
          >
            <article
              v-for="cohortCase in preview.cases"
              :key="cohortCase.patientExaminationId"
              class="border rounded p-3 cohort-case"
              data-test="cohort-case"
            >
              <div class="d-flex flex-wrap justify-content-between gap-2 mb-3">
                <div>
                  <div class="fw-semibold">
                    {{ cohortCase.examinationName || 'Unbekannte Untersuchung' }}
                  </div>
                  <div class="small text-muted">
                    Patient {{ cohortCase.patientId }} · PE
                    {{ cohortCase.patientExaminationId }}
                  </div>
                </div>
                <div class="small text-muted text-end">
                  <div>{{ formatDate(cohortCase.examinationDate) }}</div>
                  <div>{{ cohortCase.centerKeys.map(key => centerLabels.get(key) ?? key).join(', ') || 'Kein Zentrum' }}</div>
                </div>
              </div>

              <div class="row g-3">
                <div class="col-lg-4">
                  <div class="small text-uppercase text-muted fw-semibold mb-1">
                    Strukturierte Daten
                  </div>
                  <div class="small">
                    <div><strong>Befunde:</strong> {{ joinValues(cohortCase.findings) }}</div>
                    <div>
                      <strong>Annotationslabels:</strong>
                      {{ joinValues(cohortCase.annotationLabels) }}
                    </div>
                  </div>
                </div>
                <div class="col-lg-4">
                  <div class="small text-uppercase text-muted fw-semibold mb-1">Berichte</div>
                  <div
                    v-if="!cohortCase.reports.length"
                    class="small text-muted"
                  >
                    Keine
                  </div>
                  <ul
                    v-else
                    class="list-unstyled small mb-0 d-grid gap-1"
                  >
                    <li
                      v-for="report in cohortCase.reports"
                      :key="report.id"
                      class="d-flex flex-wrap align-items-center gap-2"
                    >
                      <span>#{{ report.id }} · {{ choices.label('document_type', report.documentType) || 'Bericht' }}</span>
                      <span
                        class="badge"
                        :class="availabilityClass(report.availability)"
                      >
                        {{ report.availability }}
                      </span>
                      <a
                        v-if="report.streamUrl"
                        :href="report.streamUrl"
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Öffnen
                      </a>
                    </li>
                  </ul>
                </div>
                <div class="col-lg-4">
                  <div class="small text-uppercase text-muted fw-semibold mb-1">Videos</div>
                  <div
                    v-if="!cohortCase.videos.length"
                    class="small text-muted"
                  >
                    Keine
                  </div>
                  <ul
                    v-else
                    class="list-unstyled small mb-0 d-grid gap-1"
                  >
                    <li
                      v-for="video in cohortCase.videos"
                      :key="video.id"
                      class="d-flex flex-wrap align-items-center gap-2"
                    >
                      <span>#{{ video.id }}</span>
                      <span
                        class="badge"
                        :class="availabilityClass(video.availability)"
                      >
                        {{ video.availability }}
                      </span>
                      <a
                        v-if="video.streamUrl"
                        :href="video.streamUrl"
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Öffnen
                      </a>
                    </li>
                  </ul>
                </div>
              </div>
            </article>
          </div>
        </div>
      </section>
    </template>

    <div
      v-else
      class="card shadow-sm mt-4"
    >
      <div
        class="card-body text-muted"
        data-test="preview-empty"
      >
        Noch keine Kohortenvorschau geladen. Die Seite verwendet keine lokalen Beispieldaten.
      </div>
    </div>

    <section
      id="study-step-evaluate"
      class="mt-4"
      data-test="study-step-evaluate"
    >
      <h4 class="h5">5. Auswerten &amp; Exportieren</h4>
      <p
        v-if="!selectedCohortId"
        class="text-muted"
      >
        Speichern Sie die Studie, um Berichte auszuwerten, Studienregeln zu berechnen und den Ledger
        für Excel- und Hub-Exporte zu sichern.
      </p>
      <p
        v-else
        class="small text-muted"
      >
        Reihenfolge: Berichte nach Studienkriterien auswerten und Befunde bestätigen, Studienregeln
        auswerten, dann den Ledger sichern. Exporte verwenden nur gesicherte Ledger-Einträge.
      </p>
      <StudyTextExtraction
        v-if="selectedCohortId"
        :cohort-id="Number(selectedCohortId)"
        :saved="formSignature() === savedFormSignature"
        :metadata="studyMetadata"
      />
      <section
        class="card p-3 mt-4"
        data-test="study-statistics"
      >
        <h2 class="h5">Deskriptive Studienauswertung</h2>
        <p>
          Wertet alle berechtigten Untersuchungen der gespeicherten, verknüpften Datensätze aus. Die
          Fallgrenze der Vorschau gilt hier nicht. Änderungen zuerst speichern.
        </p>
        <button
          type="button"
          class="btn btn-outline-primary"
          data-test="evaluate-study"
          :disabled="!canEvaluate"
          @click="evaluateStudy"
        >
          {{ evaluating ? 'Auswertung läuft …' : 'Gespeicherte Studienregeln auswerten' }}
        </button>
        <p
          v-if="statisticsError"
          role="alert"
        >
          {{ statisticsError }}
        </p>
        <AnalyticsFrame
          v-if="statistics"
          title="Deskriptive Studienauswertung"
          view="study"
          :report="statistics"
        />
      </section>
      <section v-if="selectedCohortId" class="card card-body mt-3 mb-3">
        <h2 class="h5">Ledger für Export sichern</h2>
        <p>
          Excel enthält alle gespeicherten Einträge der Studie, auch frühere Versionen.
          „Observations“ zeigt Befunde und Klassifikationen, „Report sources“ die verwendeten
          Abschlussberichte. Pseudonyme Daten geschützt aufbewahren.
        </p>
        <p v-if="!studyMetadata.preferredReportProfession" class="alert alert-info">
          Aktuelle Quelle sind die Untersuchungsdaten. Für berichtsspezifische Befunde
          <a href="#study-step-population">in Schritt 2 die Berufsgruppe wählen</a>
          und die Kohorte speichern.
        </p>
        <button class="btn btn-outline-secondary" :disabled="capturing || saving" data-test="check-ledger-coverage" @click="captureLedger(false)">Exportabdeckung prüfen</button>
        <button class="btn btn-primary" :disabled="capturing || saving || formSignature() !== savedFormSignature" data-test="capture-study-ledger" @click="captureLedger(true)">Aktuelle Kohorte im Ledger speichern</button>
        <p v-if="captureMessage" role="status">{{ captureMessage }}</p>
        <button
          v-if="capturedStudy"
          class="btn btn-success"
          data-test="download-study-ledger"
          :disabled="capturing || saving"
          @click="downloadStudy"
        >
          Gesamte Studie als Excel herunterladen
        </button>
        <button class="btn btn-link" @click="router.push('/export?mode=ledger')">Weitere Studien und Hub-Transfer öffnen</button>
      </section>
    </section>
  </main>
</template>

<script setup lang="ts">
import StudyVocabularyOptions from '@/components/StudyVocabularyOptions.vue'
import AnalyticsFrame from '@/components/AnalyticsFrame.vue'
import { fetchStudyLedgerWorkbook } from '@/api/studyExportApi'
import { saveDownload } from '@/utils/saveDownload'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, toRaw, watch } from 'vue'
import { useRouter } from 'vue-router'
import { storeToRefs } from 'pinia'
import { type StudyCohortCenterOption, type StudyCohortOptions, type StudyCohortPreviewFilters, type StudyCohortPreviewResponse } from '@/api/studyApi'
import { fetchAiDatasetOptions, type AiDatasetOption } from '@/api/aiDatasetApi'
import StudyMetadataEditor from '@/components/StudyMetadataEditor.vue'
import StudyVocabularyPublication from '@/components/StudyVocabularyPublication.vue'
import DatasetManager from '@/components/AiDataset/DatasetManager.vue'
import { delete_study, study_ledger_deletion_conflict } from '@/api/datasetLifecycleApi'
import StudyTableImport from '@/components/StudyTableImport.vue'
import StudyTextExtraction from '@/components/StudyTextExtraction.vue'
import StudySetupGuide from '@/components/StudySetupGuide.vue'
import StudyTermField from '@/components/StudyTermField.vue'
import StudyTerminologySelect from '@/components/StudyTerminologySelect.vue'
import StudySourcePicker from '@/components/StudySourcePicker.vue'
import SourceDeselectedNotice from '@/components/SourceDeselectedNotice.vue'
import { fetchAnnotationLabelCatalog, type AnnotationLabelCatalog } from '@/api/annotationLabelsApi'
import { useStudyTerminologyConcepts } from '@/composables/useStudyTerminologyConcepts'
import {
  activeSourceSettings,
  hypothesisCoverage,
  initialSources,
  studySteps,
  type StudySetupState,
  type StudySource
} from '@/views/studies/studySetupGuide'
import {
  studyCaptureCoverage,
  fetchStudyCenters,
  fetchStudyCohorts,
  fetchStudyDefinition,
  fetchStudyStatistics,
  type StudyStatisticsResponse,
  emptyStudyMetadata,
  previewStudyCohort,
  saveStudyCohort,
  type SavedStudyCohort,
  type StudyMetadata
} from '@/api/studyCohortApi'
import { useStudyVocabularyStore } from '@/stores/studyVocabularyStore'
import { useStudySelectionStore } from '@/stores/studySelectionStore'
import { useStudyCohortExportStore } from '@/stores/studyCohortExportStore'
import { useStudySetupDraftStore } from '@/stores/studySetupDraftStore'
import { useTerminologyStore } from '@/stores/terminologyStore'

const router = useRouter()
const choices = useStudyVocabularyStore()
onMounted(() => { void choices.load() })
const selection = useStudySelectionStore()
const cohortExportStore = useStudyCohortExportStore()
// The form lives in Pinia so entries survive navigating away and back.
const draft = useStudySetupDraftStore()
const {
  studyName,
  hypothesis,
  studyMetadata,
  selectedCohortId,
  savedFormSignature,
  selectedDatasetIds,
  hasReportFilter,
  hasVideoFilter,
  selectedSources
} = storeToRefs(draft)
const filters = draft.filters
const terminology = useTerminologyStore()
const browsedPackage = ref<{ module: string; version: string } | null>(null)
const browsingTerminology = computed({
  get() {
    if (browsedPackage.value) return browsedPackage.value
    const [requirement] = studyMetadata.value.terminologyRequirements
    if (studyMetadata.value.terminologyRequirements.length === 1 && requirement.module && requirement.version) {
      return requirement
    }
    const active = terminology.registryActiveBundle
    return { module: active?.moduleName ?? '', version: active?.version ?? '' }
  },
  set(value) {
    browsedPackage.value = value
  }
})
const { concepts: packageConcepts, vocabulary, loading: loadingTerms, error: termError, reload: reloadTerms } =
  useStudyTerminologyConcepts(browsingTerminology)

const packagePinned = computed(() => studyMetadata.value.terminologyRequirements.some(
  ({ module, version }) => module === browsingTerminology.value.module && version === browsingTerminology.value.version
))

function pinStudyPackage(): void {
  if (!packageConcepts.value || packagePinned.value) return
  const { module, version } = browsingTerminology.value
  studyMetadata.value.terminologyRequirements.push({ module, version })
}

function conceptHint(termCount: number | undefined): string {
  if (termCount === undefined) return 'Kennung eingeben oder ein Terminologiepaket wählen.'
  return termCount > 0
    ? 'Wählen Sie einen Begriff, um die Kohorte einzuschränken.'
    : 'Für dieses Feld gibt es keine Begriffe im Paket.'
}

const centerLoadError = ref('')
const studyCenters = ref<StudyCohortCenterOption[]>([])
const centerOptions = computed(() =>
  centerLoadError.value ? undefined : studyCenters.value.map(({ key, label }) => ({ name: key, label }))
)
const annotationCatalog = ref<AnnotationLabelCatalog | null>(null)
const annotationLoadError = ref(false)
const annotationLoading = ref(false)
const annotationOptions = computed(() =>
  annotationCatalog.value?.labels.map(({ name, displayName }) => ({ name, label: displayName || name }))
)
const annotationHint = computed(() => {
  if (annotationLoading.value) return 'Labelkatalog wird geladen …'
  if (annotationLoadError.value) return 'Labelkatalog nicht verfügbar. Geben Sie die genaue Kennung ein.'
  return 'Filtert nach einer positiven Frame-Annotation mit diesem Label.'
})
async function loadAnnotationOptions(): Promise<void> {
  if (annotationCatalog.value || annotationLoading.value) return
  annotationLoading.value = true
  annotationLoadError.value = false
  try {
    annotationCatalog.value = await fetchAnnotationLabelCatalog()
  } catch {
    annotationLoadError.value = true
  } finally {
    annotationLoading.value = false
  }
}
const centerLabels = computed(
  () => new Map(studyCenters.value.map(({ key, label }) => [key, label]))
)
const savedCohorts = ref<SavedStudyCohort[]>([])
const dataset_manager = ref<InstanceType<typeof DatasetManager> | null>(null)
const datasetOptions = ref<AiDatasetOption[]>([])
const capturing = ref(false)
const captureMessage = ref('')
const capturedStudy = ref('')
let captureRequest = 0

async function downloadStudy(): Promise<void> {
  if (!capturedStudy.value || capturing.value || saving.value) return
  const request = ++captureRequest
  capturing.value = true
  try {
    const workbook = await fetchStudyLedgerWorkbook(capturedStudy.value)
    if (request !== captureRequest) return
    saveDownload(workbook.blob, workbook.filename)
    captureMessage.value = `${String(workbook.rowCount)} gespeicherte Einträge exportiert.`
  } catch {
    if (request === captureRequest) {
      captureMessage.value = 'Excel-Export fehlgeschlagen. Zugriff und Abdeckung aller Kohorten der Studie prüfen.'
    }
  } finally {
    if (request === captureRequest) capturing.value = false
  }
}

async function captureLedger(capture: boolean) {
  const request = ++captureRequest
  capturing.value = true
  captureMessage.value = ''
  capturedStudy.value = ''
  try {
    const result = await studyCaptureCoverage(Number(selectedCohortId.value), capture)
    if (request !== captureRequest) return
    captureMessage.value = `${String(result.coveredExaminations)} von ${String(result.examinations)} Untersuchungen gespeichert; ${String(result.missingCollections)} ohne Sammlung. Erneutes Speichern erfasst Änderungen.`
    if (capture && result.studyUuid && result.coveredExaminations > 0 && result.missingCollections === 0) {
      capturedStudy.value = result.studyUuid
      if (typeof result.reportSources === 'number') {
        captureMessage.value += ` Davon aus Abschlussberichten: ${String(result.reportSources)}, aus Untersuchungsdaten: ${String(result.coveredExaminations - result.reportSources)}.`
      }
    }
  } catch {
    if (request === captureRequest) captureMessage.value = 'Ledger nicht verfügbar. Validierte Datensätze und exakt passende installierte Datenmodelle prüfen.'
  } finally {
    if (request === captureRequest) capturing.value = false
  }
}
const saving = ref(false)
const downloading = ref(false)
const evaluating = ref(false)
const statistics = ref<StudyStatisticsResponse | null>(null)
const statisticsError = ref('')
let statisticsController: AbortController | null = null
const savedMessage = ref('')
const preview = ref<StudyCohortPreviewResponse | null>(null)
const loading = ref(false)
const errorMessage = ref('')
let activeController: AbortController | null = null

const cohortOptions = ref<StudyCohortOptions | null>(null)
const browsingKey = computed(() => terminology.bundleKey({
  moduleName: browsingTerminology.value.module,
  version: browsingTerminology.value.version
}))
const previewPackage = ref('')
const selectedExamination = computed(() =>
  vocabulary.value?.examination.find(({ name }) => name === filters.examinationName)
)
const examinationHint = computed(() =>
  packageConcepts.value && filters.examinationName && !selectedExamination.value
    ? 'Diese Untersuchung fehlt im gewählten Paket. Bitte Version oder Untersuchung prüfen.'
    : conceptHint(packageConcepts.value?.examination.length)
)
const examinationFindings = computed(() => new Set(selectedExamination.value?.findings))
const findingOptions = computed(() => {
  const linked = examinationFindings.value
  const observed = new Set(
    previewPackage.value === browsingKey.value ? cohortOptions.value?.findings : []
  )
  return packageConcepts.value?.finding.map(({ name, label }) => {
    const reasons = [
      ...(linked.has(name) ? ['Zur Untersuchung'] : []),
      ...(observed.has(name) ? ['In der letzten Vorschau'] : [])
    ]
    return {
      name,
      label: reasons.length ? label + ' · ' + reasons.join(' · ') : label,
      rank: (linked.has(name) ? 2 : 0) + (observed.has(name) ? 1 : 0)
    }
  }).sort((a, b) => b.rank - a.rank)
})
const findingHint = computed(() => {
  const name = filters.finding
  if (name && findingOptions.value && !findingOptions.value.some(option => option.name === name)) {
    return 'Diese Kennung fehlt im gewählten Paket. Bitte Version oder Befund prüfen.'
  }
  if (examinationFindings.value.size) {
    return name && !examinationFindings.value.has(name)
      ? 'Im Paket ist dieser Befund nicht mit der Untersuchung verknüpft. Bitte Auswahl prüfen.'
      : 'Passende Befunde stehen zuerst. Alle Paketbegriffe bleiben auswählbar.'
  }
  return conceptHint(findingOptions.value?.length)
})
const documentTypeOptions = computed(() => {
  const types = new Set(choices.options('document_type').map(({ value }) => value))
  for (const observed of cohortOptions.value?.documentTypes ?? []) types.add(observed)
  return [...types].map((name) => ({ name, label: choices.label('document_type', name) }))
})

const selectedSavedCohort = computed(() =>
  savedCohorts.value.find((row) => String(row.id) === selectedCohortId.value)
)
const setupState = computed<StudySetupState>(() => {
  return {
    name: studyName.value,
    hypothesis: hypothesis.value,
    dateFrom: filters.dateFrom,
    dateTo: filters.dateTo,
    centerKey: filters.centerKey,
    examinationName: filters.examinationName,
    documentType: choices.label('document_type', filters.documentType),
    finding: filters.finding,
    annotationLabel: filters.annotationLabel,
    hasReport: hasReportFilter.value,
    hasVideo: hasVideoFilter.value,
    datasetIds: selectedDatasetIds.value,
    importedExaminationCount: selectedSavedCohort.value?.importedExaminationCount ?? 0,
    metadata: studyMetadata.value,
    saved: Boolean(selectedCohortId.value),
    unsaved: Boolean(selectedCohortId.value) && formSignature() !== savedFormSignature.value,
    previewLoaded: preview.value !== null
  }
})
const setupGuide = computed(() => studySteps(setupState.value, selectedSources.value))
const hypothesisRows = computed(() =>
  hypothesisCoverage(setupState.value, selectedSources.value)
)

function sourceSettings(source: StudySource): string[] {
  return activeSourceSettings(setupState.value, source)
}

function sourceVisible(source: StudySource): boolean {
  return selectedSources.value.includes(source) || sourceSettings(source).length > 0
}

/** Clears only the filters edited in step 3; protocol and imports are managed elsewhere. */
function resetSource(source: StudySource): void {
  switch (source) {
    case 'reports':
      filters.documentType = ''
      hasReportFilter.value = ''
      break
    case 'videos':
      filters.annotationLabel = ''
      hasVideoFilter.value = ''
      selectedDatasetIds.value = []
      break
    case 'findings':
      filters.finding = ''
      break
    case 'tables':
      break
  }
}

const summaryMetrics = computed(() => {
  const summary = preview.value?.summary
  return [
    { key: 'case-count', label: 'Fälle', value: summary?.caseCount ?? 0 },
    { key: 'patient-count', label: 'Patienten', value: summary?.patientCount ?? 0 },
    { key: 'report-count', label: 'Berichte', value: summary?.reportCount ?? 0 },
    { key: 'video-count', label: 'Videos', value: summary?.videoCount ?? 0 }
  ]
})

watch(
  [
    selectedCohortId,
    studyName,
    hypothesis,
    hasReportFilter,
    hasVideoFilter,
    filters,
    selectedDatasetIds,
    studyMetadata
  ],
  () => {
    statisticsController?.abort()
    statisticsController = null
    evaluating.value = false
    statistics.value = null
    statisticsError.value = ''
    ++captureRequest
    capturedStudy.value = ''
    capturing.value = false
    captureMessage.value = ''
    activeController?.abort()
    activeController = null
    loading.value = false
    preview.value = null
    cohortExportStore.clear()
    savedMessage.value = ''
  },
  { deep: true }
)

function triState(value: '' | 'true' | 'false'): boolean | null {
  if (value === 'true') {
    return true
  }
  if (value === 'false') {
    return false
  }
  return null
}

function requestFilters(): StudyCohortPreviewFilters {
  return {
    dateFrom: filters.dateFrom || null,
    dateTo: filters.dateTo || null,
    centerKey: filters.centerKey || null,
    examinationName: filters.examinationName || null,
    documentType: filters.documentType || null,
    finding: filters.finding || null,
    annotationLabel: filters.annotationLabel || null,
    hasReport: triState(hasReportFilter.value),
    hasVideo: triState(hasVideoFilter.value),
    limit: filters.limit
  }
}

function readableError(error: unknown): string {
  if (error && typeof error === 'object') {
    const candidate = error as {
      message?: string
      response?: { data?: { detail?: string; error?: string } }
    }
    return (
      candidate.response?.data?.detail ||
      candidate.response?.data?.error ||
      candidate.message ||
      'Kohortenvorschau konnte nicht geladen werden.'
    )
  }
  return 'Kohortenvorschau konnte nicht geladen werden.'
}

function formSignature(): string {
  return JSON.stringify({
    name: studyName.value,
    hypothesis: hypothesis.value,
    filters: requestFilters(),
    datasetIds: [...selectedDatasetIds.value].sort((a, b) => a - b),
    studyMetadata: studyMetadata.value
  })
}

function previewValidationError(): string {
  if (selectedCohortId.value && formSignature() !== savedFormSignature.value) {
    return 'Bitte Änderungen an der gespeicherten Kohorte vor der Vorschau speichern.'
  }
  if (!studyName.value.trim() || !hypothesis.value.trim()) {
    return 'Bitte Studienname und Hypothese formulieren.'
  }
  if (filters.dateFrom && filters.dateTo && filters.dateFrom > filters.dateTo) {
    return 'Das Startdatum darf nicht nach dem Enddatum liegen.'
  }
  return ''
}

async function previewCohort(): Promise<void> {
  errorMessage.value = previewValidationError()
  if (errorMessage.value) return

  cohortExportStore.clear()
  preview.value = null
  activeController?.abort()
  const controller = new AbortController()
  activeController = controller
  loading.value = true
  const name = studyName.value
  const description = hypothesis.value
  const requestedPackage = browsingKey.value
  try {
    const result = await previewStudyCohort(
      {
        name,
        hypothesis: description,
        studyMetadata: studyMetadata.value,
        filters: requestFilters(),
        datasetIds: [...selectedDatasetIds.value]
      },
      controller.signal,
      selectedCohortId.value ? Number(selectedCohortId.value) : undefined
    )
    if (controller.signal.aborted || activeController !== controller) return
    cohortExportStore.capture(name, description, result)
    preview.value = result
    previewPackage.value = requestedPackage
    cohortOptions.value = result.options
  } catch (error) {
    if (!controller.signal.aborted) {
      errorMessage.value = readableError(error)
    }
  } finally {
    if (activeController === controller) {
      activeController = null
      loading.value = false
    }
  }
}

async function import_completed(): Promise<void> {
  await dataset_manager.value?.reload()
  await loadSavedOptions()
  await previewCohort()
}

async function delete_selected_study(): Promise<void> {
  if (
    !selectedCohortId.value ||
    !window.confirm(
      'Studie und ihre Verknüpfungen löschen? Datensätze und klinische Daten bleiben erhalten.'
    )
  )
    return
  saving.value = true
  try {
    const cohortId = Number(selectedCohortId.value)
    try {
      await delete_study(cohortId)
    } catch (error) {
      const conflict = study_ledger_deletion_conflict(error)
      if (!conflict) throw error
      const count = conflict.collectionEntryCount
      if (
        !window.confirm(
          `Diese Studie enthält ${String(count)} gesicherte Ledger-Einträge. ` +
            'Sichern Sie den Ledger bei Bedarf zuerst über den Ledger-Export. ' +
            'Trotzdem löschen? Die Ledger-Einträge werden dauerhaft entfernt.'
        )
      )
        return
      await delete_study(cohortId, count)
    }
    selectedCohortId.value = ''
    selection.select()
    preview.value = null
    await loadSavedOptions()
    selectCohort()
  } catch (error) {
    errorMessage.value = readableError(error)
  } finally {
    saving.value = false
  }
}

let optionsRequest = 0
async function loadStudyCenters(request: number): Promise<void> {
  try {
    const centers = await fetchStudyCenters()
    if (request !== optionsRequest) return
    studyCenters.value = centers
    centerLoadError.value = ''
  } catch (error) {
    if (request !== optionsRequest) return
    studyCenters.value = []
    centerLoadError.value = `Zentren konnten nicht geladen werden. ${readableError(error)}`
  }
}

async function loadSavedOptions(): Promise<void> {
  const restore = selection.study
  const initialForm = formSignature()
  const request = ++optionsRequest
  try {
    const [cohorts, datasets] = await Promise.all([
      fetchStudyCohorts(), fetchAiDatasetOptions(), loadStudyCenters(request)
    ])
    if (request !== optionsRequest) return
    savedCohorts.value = cohorts
    datasetOptions.value = datasets
    reconcileSelection(restore, initialForm)
  } catch (error) {
    if (request !== optionsRequest) return
    errorMessage.value = readableError(error)
  }
}

function reconcileSelection(restore: typeof selection.study, initialForm: string): void {
  if (!savedFormSignature.value && restore && restore === selection.study && initialForm === formSignature()) {
    selectedCohortId.value = String(restore.id)
  } else if (!selectedCohortId.value || formSignature() !== savedFormSignature.value) {
    return
  }
  selectCohort()
  selectedCohortId.value = String(selection.study?.id ?? '')
}

function selectCohort(): void {
  browsedPackage.value = null
  cohortOptions.value = null
  const cohort = selectedSavedCohort.value
  selection.select(cohort)
  studyName.value = cohort?.name ?? ''
  hypothesis.value = cohort?.hypothesis ?? ''
  studyMetadata.value = copyStudyMetadata(cohort?.studyMetadata)
  selectedDatasetIds.value = [...(cohort?.datasetIds ?? [])]
  applySavedFilters(cohort?.filters ?? {})
  savedFormSignature.value = formSignature()
  selectedSources.value = initialSources(setupState.value)
}

function copyStudyMetadata(metadata: StudyMetadata | undefined): StudyMetadata {
  return metadata ? structuredClone(toRaw(metadata)) : emptyStudyMetadata()
}

function booleanFilter(value: boolean | null | undefined): '' | 'true' | 'false' {
  if (value == null) return ''
  return value ? 'true' : 'false'
}

function applySavedFilters(saved: StudyCohortPreviewFilters): void {
  filters.dateFrom = saved.dateFrom ?? ''
  filters.dateTo = saved.dateTo ?? ''
  filters.centerKey = saved.centerKey ?? ''
  filters.examinationName = saved.examinationName ?? ''
  filters.documentType = saved.documentType ?? ''
  filters.finding = saved.finding ?? ''
  filters.annotationLabel = saved.annotationLabel ?? ''
  filters.limit = saved.limit ?? 100
  hasReportFilter.value = booleanFilter(saved.hasReport)
  hasVideoFilter.value = booleanFilter(saved.hasVideo)
}

async function saveCohort(): Promise<void> {
  if (saving.value) return
  saving.value = true
  errorMessage.value = ''
  try {
    const cohort = await saveStudyCohort(
      {
        name: studyName.value,
        hypothesis: hypothesis.value,
        studyMetadata: studyMetadata.value,
        filters: requestFilters(),
        datasetIds: [...selectedDatasetIds.value]
      },
      selectedCohortId.value ? Number(selectedCohortId.value) : undefined
    )
    ++optionsRequest
    savedCohorts.value = [...savedCohorts.value.filter((row) => row.id !== cohort.id), cohort]
    selectedCohortId.value = String(cohort.id)
    selectCohort()
    await nextTick()
    savedMessage.value =
      'Kohorte und Datensatzverknüpfungen gespeichert. Patienten werden bei jeder Vorschau erneut geprüft.'
  } catch (error) {
    errorMessage.value = readableError(error)
  } finally {
    saving.value = false
  }
}

const canEvaluate = computed(() =>
  selection.study?.id === Number(selectedCohortId.value) &&
  !saving.value && !evaluating.value && formSignature() === savedFormSignature.value
)

async function evaluateStudy(): Promise<void> {
  const study = selection.study
  if (!study || !canEvaluate.value) return
  const controller = new AbortController()
  selection.clearResult()
  statisticsController = controller
  evaluating.value = true
  statistics.value = null
  statisticsError.value = ''
  try {
    const result = await fetchStudyStatistics(study.id, controller.signal)
    if (!controller.signal.aborted && study === selection.study) {
      statistics.value = result
      selection.recordResult(result)
    }
  } catch (error) {
    if (!controller.signal.aborted) statisticsError.value = readableError(error)
  } finally {
    if (statisticsController === controller) {
      statisticsController = null
      evaluating.value = false
    }
  }
}

async function downloadDefinition(): Promise<void> {
  if (!selectedCohortId.value || downloading.value) return
  downloading.value = true
  errorMessage.value = ''
  const id = Number(selectedCohortId.value)
  try {
    const blob = await fetchStudyDefinition(id)
    const url = URL.createObjectURL(blob)
    try {
      const link = document.createElement('a')
      link.href = url
      link.download = `study-${String(id)}.yml`
      link.click()
    } finally {
      URL.revokeObjectURL(url)
    }
  } catch (error) {
    errorMessage.value = readableError(error)
  } finally {
    downloading.value = false
  }
}

watch(() => sourceVisible('videos'), (visible) => {
  if (visible) void loadAnnotationOptions()
}, { immediate: true })
onMounted(loadSavedOptions)

async function openCohortExport(): Promise<void> {
  if (!preview.value?.cases.length || !cohortExportStore.definition) {
    return
  }
  await router.push({ path: '/export', query: { mode: 'cohort' } })
}

function formatDate(value: string | null): string {
  if (!value) {
    return 'Kein Untersuchungsdatum'
  }
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleDateString('de-DE')
}

function joinValues(values: string[]): string {
  return values.length ? values.join(', ') : 'Keine'
}

function availabilityClass(availability: string): string {
  switch (availability.toLowerCase()) {
    case 'local':
    case 'available':
      return 'bg-success'
    case 'fetching':
      return 'bg-info text-dark'
    case 'hub_only':
    case 'hub-only':
      return 'bg-warning text-dark'
    case 'lost':
      return 'bg-danger'
    default:
      return 'bg-secondary'
  }
}

onBeforeUnmount(() => {
  ++optionsRequest
  ++captureRequest
  statisticsController?.abort()
  activeController?.abort()
  activeController = null
})
</script>

<style scoped>
.study-cohort-page {
  max-width: 1600px;
}

.cohort-case {
  background: #fff;
}

@media (min-width: 768px) {
  #study-cohort-terminology {
    scroll-margin-top: 14rem;
  }
}
</style>
