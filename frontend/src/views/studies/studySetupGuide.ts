import type { StudyMetadata } from '@/api/studyCohortApi'

/**
 * Guidance derived from the current study form. Nothing here is persisted:
 * reports, videos, tables and structured findings describe the same
 * examinations, and the saved filters, links and protocol remain authoritative.
 */
export type StudySource = 'reports' | 'videos' | 'tables' | 'findings'
export const STUDY_SOURCES: readonly StudySource[] = ['reports', 'videos', 'tables', 'findings']

export const SOURCE_LABELS: Record<StudySource, string> = {
  reports: 'Berichte (PDF/TXT)',
  videos: 'Videos und Frame-Annotationen',
  tables: 'Tabellenimporte',
  findings: 'Strukturierte Befunde'
}

export interface StudySetupState {
  name: string
  hypothesis: string
  dateFrom: string
  dateTo: string
  centerKey: string
  examinationName: string
  documentType: string
  finding: string
  annotationLabel: string
  hasReport: '' | 'true' | 'false'
  hasVideo: '' | 'true' | 'false'
  datasetIds: number[]
  importedExaminationCount: number
  metadata: StudyMetadata
  saved: boolean
  unsaved: boolean
  previewLoaded: boolean
}

function present(label: string | false | 0 | undefined): string[] {
  return label ? [label] : []
}

function count(value: number | undefined, label: string): string[] {
  return present(Boolean(value) && `${String(value)} ${label}`)
}

function triStateLabel(value: '' | 'true' | 'false', required: string, excluded: string): string[] {
  return present(Boolean(value) && (value === 'true' ? required : excluded))
}

const SOURCE_SETTINGS: Record<StudySource, (state: StudySetupState) => string[]> = {
  reports: (state) => [
    ...present(Boolean(state.documentType) && `Dokumenttyp „${state.documentType}“`),
    ...triStateLabel(state.hasReport, 'Bericht erforderlich', 'Kein Bericht erlaubt'),
    ...count(state.metadata.textExtraction?.length, 'Textregeln')
  ],
  videos: (state) => [
    ...count(state.datasetIds.length, 'verknüpfte Datensätze'),
    ...present(Boolean(state.annotationLabel) && `Annotationslabel „${state.annotationLabel}“`),
    ...triStateLabel(state.hasVideo, 'Video erforderlich', 'Kein Video erlaubt')
  ],
  tables: (state) => count(state.importedExaminationCount, 'importierte Untersuchungen'),
  findings: (state) => [
    ...present(Boolean(state.finding) && `Befundfilter „${state.finding}“`),
    ...count(findingConcepts(state.metadata).length, 'Befund-Einschlusskriterien'),
    ...count(state.metadata.analysisDefinitions?.length, 'Analysedefinitionen')
  ]
}

/** Settings that restrict or feed a source; they apply whether or not it is selected. */
export function activeSourceSettings(state: StudySetupState, source: StudySource): string[] {
  return SOURCE_SETTINGS[source](state)
}

/** Saved studies start with every source that already has settings selected. */
export function initialSources(state: StudySetupState): StudySource[] {
  return STUDY_SOURCES.filter((source) => activeSourceSettings(state, source).length > 0)
}

function findingConcepts(metadata: StudyMetadata): string[] {
  return metadata.inclusionCriteria.flatMap((criterion) =>
    criterion.concepts.filter((concept) => concept.kind === 'finding').map((concept) => concept.name)
  )
}

export function populationSettings(state: StudySetupState): string[] {
  const settings: string[] = []
  if (state.dateFrom || state.dateTo) settings.push('Zeitraum')
  if (state.centerKey || state.metadata.participatingCenters.length) settings.push('Zentren')
  if (state.examinationName) settings.push(`Untersuchung „${state.examinationName}“`)
  if (state.metadata.ageGroups.length) settings.push('Altersgruppen')
  if (state.metadata.inclusionCriteria.some((c) => c.concepts.some((x) => x.kind === 'examination'))) {
    settings.push('Untersuchungs-Einschlusskriterien')
  }
  return settings
}

export type CoverageState = 'covered' | 'open' | 'not_applicable'
export interface CoverageCell {
  state: CoverageState
  detail: string
}
export interface SourceCoverage {
  source: StudySource
  label: string
  index: CoverageCell
  endpoint: CoverageCell
}

function cell(covered: boolean, coveredDetail: string, openDetail: string): CoverageCell {
  return covered
    ? { state: 'covered', detail: coveredDetail }
    : { state: 'open', detail: openDetail }
}

const SOURCE_COVERAGE: Record<
  StudySource,
  (state: StudySetupState, units: Set<string>) => Pick<SourceCoverage, 'index' | 'endpoint'>
> = {
  reports: (state, units) => {
    const rules = state.metadata.textExtraction ?? []
    return {
      index: cell(
        rules.length > 0,
        `${String(rules.length)} Textregeln schlagen Befunde vor`,
        'Ohne Textregeln nur als Begleitmaterial; Regeln in der Studien-YAML ergänzen'
      ),
      endpoint: rules.some((rule) => units.has(rule.finding))
        ? { state: 'covered', detail: 'Textregeln betreffen den Analyse-Befund; bestätigte Befunde fließen ein' }
        : { state: 'not_applicable', detail: 'Endpunkte nur über bestätigte Befunde des Analyse-Befunds' }
    }
  },
  videos: (state) => ({
    index: cell(
      Boolean(state.annotationLabel || state.datasetIds.length),
      state.annotationLabel
        ? `Bestätigte Frame-Annotation „${state.annotationLabel}“`
        : 'Untersuchungen aus verknüpften Datensätzen',
      'Datensatz verknüpfen oder Annotationslabel wählen'
    ),
    endpoint: {
      state: 'not_applicable',
      detail: 'Videos liefern keine Endpunkte; KI-Segmente allein zählen nicht'
    }
  }),
  tables: (state) => ({
    index: cell(
      state.importedExaminationCount > 0,
      `${String(state.importedExaminationCount)} importierte Untersuchungen`,
      state.saved ? 'Tabelle importieren' : 'Studie speichern, dann Tabelle importieren'
    ),
    endpoint: cell(
      state.importedExaminationCount > 0,
      'Abhängig von der Tabellenzuordnung',
      'Noch keine importierten Werte'
    )
  }),
  findings: (state, units) => ({
    index: cell(
      Boolean(findingConcepts(state.metadata).length || state.finding),
      'Befund-Einschlusskriterium oder Befundfilter gesetzt',
      'Befund-Einschlusskriterium im Protokoll ergänzen'
    ),
    endpoint: cell(
      units.size > 0,
      `${String(units.size)} Analyse-Befund(e) mit Endpunkten`,
      'Analysedefinition mit Endpunkten ergänzen'
    )
  })
}

/**
 * Which selected source can supply the index finding and the endpoints of the
 * hypothesis. Endpoints are evaluated from structured ledger findings, so media
 * contribute to them only once their evidence becomes findings.
 */
export function hypothesisCoverage(
  state: StudySetupState,
  sources: readonly StudySource[]
): SourceCoverage[] {
  const units = new Set((state.metadata.analysisDefinitions ?? []).map((item) => item.unitFinding))
  return sources.map((source) => ({
    source,
    label: SOURCE_LABELS[source],
    ...SOURCE_COVERAGE[source](state, units)
  }))
}

export type StepStatus = 'done' | 'current' | 'open' | 'optional' | 'blocked'
export interface StudyStep {
  key: 'hypothesis' | 'population' | 'sources' | 'preview' | 'evaluate'
  number: number
  label: string
  status: StepStatus
  hint: string
}

interface StepContext {
  state: StudySetupState
  sources: readonly StudySource[]
  hasHypothesis: boolean
  population: string[]
  openSources: SourceCoverage[]
  ready: boolean
}

function sourcesStep({ sources, openSources }: StepContext): Pick<StudyStep, 'status' | 'hint'> {
  if (!sources.length) {
    return { status: 'optional', hint: 'Keine Quelle gewählt: nur Untersuchungen und Protokoll' }
  }
  if (openSources.length) {
    return { status: 'open', hint: `Offen: ${openSources.map((row) => row.label).join(', ')}` }
  }
  return { status: 'done', hint: sources.map((source) => SOURCE_LABELS[source]).join(', ') }
}

function previewHint(state: StudySetupState): string {
  if (!state.saved) return 'Noch nicht gespeichert'
  if (state.unsaved) return 'Ungespeicherte Änderungen'
  return state.previewLoaded ? 'Gespeichert, Vorschau geladen' : 'Gespeichert, Vorschau noch nicht geladen'
}

function previewStatus({ state, hasHypothesis, ready }: StepContext): StepStatus {
  if (!hasHypothesis) return 'blocked'
  return ready && state.previewLoaded ? 'done' : 'current'
}

function nextAction({ hasHypothesis, ready, openSources, state }: StepContext): string {
  if (!hasHypothesis) return 'Studienname und Hypothese formulieren.'
  if (!ready) return 'Studie speichern, damit Vorschau und Auswertung die Definition verwenden.'
  if (openSources.length) return `Datenquelle vervollständigen: ${openSources[0].index.detail}.`
  if (!state.previewLoaded) return 'Kohorte anzeigen und die gebündelten Fälle prüfen.'
  return 'Berichte auswerten, Studienregeln auswerten oder den Ledger für den Export sichern.'
}

export function studySteps(
  state: StudySetupState,
  sources: readonly StudySource[]
): { steps: StudyStep[]; nextAction: string } {
  const context: StepContext = {
    state,
    sources,
    hasHypothesis: Boolean(state.name.trim() && state.hypothesis.trim()),
    population: populationSettings(state),
    openSources: hypothesisCoverage(state, sources).filter((row) => row.index.state === 'open'),
    ready: state.saved && !state.unsaved
  }
  const steps: StudyStep[] = [
    {
      key: 'hypothesis',
      number: 1,
      label: 'Hypothese',
      status: context.hasHypothesis ? 'done' : 'current',
      hint: context.hasHypothesis ? 'Name und Hypothese formuliert' : 'Name und Hypothese fehlen'
    },
    {
      key: 'population',
      number: 2,
      label: 'Population & Protokoll',
      status: context.population.length ? 'done' : 'optional',
      hint: context.population.length
        ? context.population.join(', ')
        : 'Alle berechtigten Untersuchungen'
    },
    { key: 'sources', number: 3, label: 'Datenquellen', ...sourcesStep(context) },
    {
      key: 'preview',
      number: 4,
      label: 'Speichern & Vorschau',
      status: previewStatus(context),
      hint: previewHint(state)
    },
    {
      key: 'evaluate',
      number: 5,
      label: 'Auswerten & Exportieren',
      status: context.ready ? 'open' : 'blocked',
      hint: context.ready
        ? 'Berichte auswerten, Studie auswerten, Ledger sichern'
        : 'Erst nach dem Speichern verfügbar'
    }
  ]
  return { steps, nextAction: nextAction(context) }
}
