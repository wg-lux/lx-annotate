<template>
  <main class="container-fluid py-4 study-cohort-page">
    <header class="mb-3">
      <div class="small text-uppercase text-muted fw-semibold">Registerstudien</div>
      <h3 class="mb-1">Studie und Kohorte vorbereiten</h3>
      <p class="text-muted mb-0">
        In fünf Schritten von der Hypothese zu pseudonymisierten Fällen: Berichte, Videos,
        Tabellen und strukturierte Befunde beschreiben dieselben Patientenuntersuchungen.
      </p>
    </header>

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
        @click="loadSavedOptions"
      >
        Gespeicherte Kohorten und Datensätze neu laden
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
            </div>
            <div class="col-sm-6 col-xl-3">
              <label
                class="form-label"
                for="center-key"
                >Zentrum</label
              >
              <input
                id="center-key"
                v-model="filters.centerKey"
                class="form-control"
                type="text"
                list="study-centers"
                autocomplete="off"
                data-test="center-key"
              />
              <datalist id="study-centers">
                <option
                  v-for="center in cohortOptions.centers"
                  :key="center.key"
                  :value="center.key"
                >
                  {{ center.label }}
                </option>
              </datalist>
            </div>
            <div class="col-sm-6 col-xl-3">
              <label
                class="form-label"
                for="examination-name"
                >Untersuchung</label
              >
              <input
                id="examination-name"
                v-model="filters.examinationName"
                class="form-control"
                type="text"
                list="study-examinations"
                autocomplete="off"
                data-test="examination-name"
              />
              <datalist id="study-examinations">
                <option
                  v-for="name in cohortOptions.examinations"
                  :key="name"
                  :value="name"
                />
              </datalist>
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
            </div>
          </div>
          <StudyMetadataEditor v-model="studyMetadata" />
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
                <label
                  class="form-label"
                  for="document-type"
                  >Dokumenttyp</label
                >
                <input
                  id="document-type"
                  v-model="filters.documentType"
                  class="form-control"
                  type="text"
                  list="study-document-types"
                  autocomplete="off"
                  data-test="document-type"
                />
                <datalist id="study-document-types">
                  <option
                    v-for="documentType in cohortOptions.documentTypes"
                    :key="documentType"
                    :value="documentType"
                  />
                </datalist>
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
                  <option value="true">Ja</option>
                  <option value="false">Nein</option>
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
                <label
                  class="form-label"
                  for="annotation-label"
                  >Annotationslabel</label
                >
                <input
                  id="annotation-label"
                  v-model="filters.annotationLabel"
                  class="form-control"
                  type="text"
                  list="study-annotation-labels"
                  autocomplete="off"
                  data-test="annotation-label"
                />
                <datalist id="study-annotation-labels">
                  <option
                    v-for="label in cohortOptions.annotationLabels"
                    :key="label"
                    :value="label"
                  />
                </datalist>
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
                  <option value="true">Ja</option>
                  <option value="false">Nein</option>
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
                <label
                  class="form-label"
                  for="finding"
                  >Befund</label
                >
                <input
                  id="finding"
                  v-model="filters.finding"
                  class="form-control"
                  type="text"
                  list="study-findings"
                  autocomplete="off"
                  data-test="finding"
                />
                <datalist id="study-findings">
                  <option
                    v-for="finding in cohortOptions.findings"
                    :key="finding"
                    :value="finding"
                  />
                </datalist>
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
                  <div>{{ cohortCase.centerKeys.join(', ') || 'Kein Zentrum' }}</div>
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
                      <span>#{{ report.id }} · {{ report.documentType || 'Bericht' }}</span>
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
          :disabled="
            !selectedCohortId || saving || evaluating || formSignature() !== savedFormSignature
          "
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
        <template v-if="statistics">
          <p>
            Untersuchungen: {{ statistics.datasetExaminationCount }} · Ausgewertet:
            {{ statistics.evaluatedExaminationCount }} · Ohne validierten Datensatz:
            {{ statistics.missingRecordCount }}
          </p>
          <p>
            Datensatzvideos: {{ statistics.datasetVideoCount }} · Ohne Untersuchung:
            {{ statistics.missingExaminationVideoCount }} · Widersprüchliche Patientenzuordnung:
            {{ statistics.conflictingPatientVideoCount }}
          </p>
          <p
            v-for="draft in statistics.skippedAnalyses"
            :key="draft.analysisName"
          >
            {{ draft.analysisName }}: Entwurf, nicht ausgewertet.
            {{ draft.unresolvedRequirements.join('; ') }}
          </p>
          <article
            v-for="analysis in statistics.analyses"
            :key="analysis.analysisDigest"
            class="mt-3"
          >
            <h3 class="h6">
              {{ analysis.analysisName }} ({{ analysis.module }} {{ analysis.version }})
            </h3>
            <p class="small">
              Abweichende Paketversion: {{ analysis.packageMismatchRecordCount }} · Einheiten:
              {{ analysis.totalUnits }} · Eingeschlossen: {{ analysis.includedUnits }} ·
              Ausgeschlossen: {{ analysis.excludedUnits }} · Einschluss unbekannt:
              {{ analysis.inclusionUnknown }} · Ohne Gruppe: {{ analysis.unassignedUnits }} ·
              Mehrdeutige Gruppe: {{ analysis.ambiguousUnits }}
            </p>
            <div class="table-responsive">
              <table class="table table-sm">
                <thead>
                  <tr>
                    <th>Gruppe</th>
                    <th>Endpunkt</th>
                    <th>Positiv / auswertbar</th>
                    <th>Anteil</th>
                    <th>Negativ</th>
                    <th>Fehlend</th>
                    <th>Nicht geeignet</th>
                    <th>Eignung unbekannt</th>
                    <th>Widersprüchlich</th>
                  </tr>
                </thead>
                <tbody>
                  <tr
                    v-for="endpoint in analysis.endpoints"
                    :key="`${endpoint.group}:${endpoint.endpoint}`"
                  >
                    <td>{{ endpoint.group }}</td>
                    <td>{{ endpoint.endpoint }}</td>
                    <td>{{ endpoint.numerator }} / {{ endpoint.denominator }}</td>
                    <td>
                      {{
                        endpoint.rate === null
                          ? 'Nicht bestimmbar'
                          : endpoint.rate.toLocaleString('de-DE', {
                              style: 'percent',
                              maximumFractionDigits: 1
                            })
                      }}
                    </td>
                    <td>{{ endpoint.negative }}</td>
                    <td>{{ endpoint.missing }}</td>
                    <td>{{ endpoint.ineligible }}</td>
                    <td>{{ endpoint.eligibilityUnknown }}</td>
                    <td>{{ endpoint.conflicting }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <StudyDatasetPlots v-if="analysis.plots" :key="analysis.analysisDigest" :plots="analysis.plots" />
            <StudyInferenceResults :results="analysis.inference ?? []" />
            <StudyCategoricalResults :results="analysis.categorical ?? []" />
          </article>
        </template>
      </section>
      <section v-if="selectedCohortId" class="card card-body mt-3 mb-3">
        <h2 class="h5">Ledger für Export sichern</h2>
        <p>Speichert den aktuellen validierten Datensatz und die Bewertung dauerhaft. Excel- und Hub-Exporte verwenden diese gespeicherten Einträge.</p>
        <button class="btn btn-outline-secondary" :disabled="capturing || saving" data-test="check-ledger-coverage" @click="captureLedger(false)">Exportabdeckung prüfen</button>
        <button class="btn btn-primary" :disabled="capturing || saving || formSignature() !== savedFormSignature" data-test="capture-study-ledger" @click="captureLedger(true)">Aktuelle Kohorte im Ledger speichern</button>
        <p v-if="captureMessage" role="status">{{ captureMessage }}</p>
        <button class="btn btn-link" @click="router.push('/export?mode=ledger')">Excel-Download und Hub-Transfer öffnen</button>
      </section>
    </section>
  </main>
</template>

<script setup lang="ts">
import StudyInferenceResults from '@/components/StudyInferenceResults.vue'
import StudyCategoricalResults from '@/components/StudyCategoricalResults.vue'
import StudyDatasetPlots from '@/components/StudyDatasetPlots.vue'
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, toRaw, watch } from 'vue'
import { useRouter } from 'vue-router'
import { type StudyCohortPreviewFilters, type StudyCohortPreviewResponse } from '@/api/studyApi'
import { fetchAiDatasetOptions, type AiDatasetOption } from '@/api/aiDatasetApi'
import StudyMetadataEditor from '@/components/StudyMetadataEditor.vue'
import DatasetManager from '@/components/AiDataset/DatasetManager.vue'
import { delete_study, study_ledger_deletion_conflict } from '@/api/datasetLifecycleApi'
import StudyTableImport from '@/components/StudyTableImport.vue'
import StudyTextExtraction from '@/components/StudyTextExtraction.vue'
import StudySetupGuide from '@/components/StudySetupGuide.vue'
import StudySourcePicker from '@/components/StudySourcePicker.vue'
import SourceDeselectedNotice from '@/components/SourceDeselectedNotice.vue'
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
import { useStudyCohortExportStore } from '@/stores/studyCohortExportStore'

const router = useRouter()
const cohortExportStore = useStudyCohortExportStore()
const studyName = ref('')
const hypothesis = ref('')
const studyMetadata = ref(emptyStudyMetadata())
const savedCohorts = ref<SavedStudyCohort[]>([])
const dataset_manager = ref<InstanceType<typeof DatasetManager> | null>(null)
const datasetOptions = ref<AiDatasetOption[]>([])
const selectedCohortId = ref('')
const capturing = ref(false)
const captureMessage = ref('')
async function captureLedger(capture: boolean) {
  capturing.value = true
  captureMessage.value = ''
  try {
    const result = await studyCaptureCoverage(Number(selectedCohortId.value), capture)
    captureMessage.value = `${String(result.coveredExaminations)} von ${String(result.examinations)} Untersuchungen gespeichert; ${String(result.missingCollections)} ohne Sammlung. Erneutes Speichern erfasst Änderungen.`
  } catch { captureMessage.value = 'Ledger nicht verfügbar. Validierte Datensätze und exakt passende installierte Datenmodelle prüfen.' }
  finally { capturing.value = false }
}
const savedFormSignature = ref('')
const selectedDatasetIds = ref<number[]>([])
const saving = ref(false)
const downloading = ref(false)
const evaluating = ref(false)
const statistics = ref<StudyStatisticsResponse | null>(null)
const statisticsError = ref('')
let statisticsController: AbortController | null = null
const savedMessage = ref('')
const hasReportFilter = ref<'' | 'true' | 'false'>('')
const hasVideoFilter = ref<'' | 'true' | 'false'>('')
const filters = reactive({
  dateFrom: '',
  dateTo: '',
  centerKey: '',
  examinationName: '',
  documentType: '',
  finding: '',
  annotationLabel: '',
  limit: 100
})
const preview = ref<StudyCohortPreviewResponse | null>(null)
const loading = ref(false)
const errorMessage = ref('')
let activeController: AbortController | null = null

const cohortOptions = computed(
  () =>
    preview.value?.options ?? {
      centers: [],
      examinations: [],
      documentTypes: [],
      findings: [],
      annotationLabels: []
    }
)

// UI-only source selection; saved filters, links and protocol stay authoritative.
const selectedSources = ref<StudySource[]>([])

const setupState = computed<StudySetupState>(() => {
  const cohort = savedCohorts.value.find((row) => String(row.id) === selectedCohortId.value)
  return {
    name: studyName.value,
    hypothesis: hypothesis.value,
    dateFrom: filters.dateFrom,
    dateTo: filters.dateTo,
    centerKey: filters.centerKey,
    examinationName: filters.examinationName,
    documentType: filters.documentType,
    finding: filters.finding,
    annotationLabel: filters.annotationLabel,
    hasReport: hasReportFilter.value,
    hasVideo: hasVideoFilter.value,
    datasetIds: selectedDatasetIds.value,
    importedExaminationCount: cohort?.importedExaminationCount ?? 0,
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
    preview.value = null
    await loadSavedOptions()
    selectCohort()
  } catch (error) {
    errorMessage.value = readableError(error)
  } finally {
    saving.value = false
  }
}

async function loadSavedOptions(): Promise<void> {
  try {
    const [cohorts, datasets] = await Promise.all([fetchStudyCohorts(), fetchAiDatasetOptions()])
    savedCohorts.value = cohorts
    datasetOptions.value = datasets
    if (selectedCohortId.value) selectCohort()
  } catch (error) {
    errorMessage.value = readableError(error)
  }
}

function selectCohort(): void {
  const cohort = savedCohorts.value.find((row) => String(row.id) === selectedCohortId.value)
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

async function evaluateStudy(): Promise<void> {
  if (!selectedCohortId.value || evaluating.value || formSignature() !== savedFormSignature.value)
    return
  const controller = new AbortController()
  statisticsController = controller
  evaluating.value = true
  statistics.value = null
  statisticsError.value = ''
  try {
    const result = await fetchStudyStatistics(Number(selectedCohortId.value), controller.signal)
    if (!controller.signal.aborted && statisticsController === controller) statistics.value = result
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
</style>
