import { describe, expect, it } from 'vitest'
import { emptyStudyMetadata } from '@/api/studyCohortApi'
import {
  activeSourceSettings,
  hypothesisCoverage,
  initialSources,
  studySteps,
  type StudySetupState
} from '@/views/studies/studySetupGuide'

function state(overrides: Partial<StudySetupState> = {}): StudySetupState {
  return {
    name: '', hypothesis: '', dateFrom: '', dateTo: '', centerKey: '', examinationName: '',
    documentType: '', finding: '', annotationLabel: '', hasReport: '', hasVideo: '',
    datasetIds: [], importedExaminationCount: 0, metadata: emptyStudyMetadata(),
    saved: false, unsaved: false, previewLoaded: false,
    ...overrides
  }
}

const rule = { module: 'coloreg', version: '0.2.0', finding: 'colon_polyp', pattern: [{ LOWER: 'polyp' }] }

describe('study setup guide', () => {
  it('starts a new study at the hypothesis and allows no data source', () => {
    const { steps, nextAction } = studySteps(state(), [])
    expect(steps.map((step) => step.status)).toEqual([
      'current', 'optional', 'optional', 'blocked', 'blocked'
    ])
    expect(steps[2].hint).toContain('Keine Quelle gewählt')
    expect(nextAction).toContain('Hypothese')
    expect(initialSources(state())).toEqual([])
  })

  it('asks to save before preview and evaluation, then to preview', () => {
    const named = { name: 'Polypen', hypothesis: 'Mehr Adenome' }
    expect(studySteps(state(named), []).nextAction).toContain('speichern')
    expect(studySteps(state({ ...named, saved: true, unsaved: true }), []).steps[4].status).toBe(
      'blocked'
    )
    const saved = studySteps(state({ ...named, saved: true }), [])
    expect(saved.steps[4].status).toBe('open')
    expect(saved.nextAction).toContain('Kohorte anzeigen')
    expect(studySteps(state({ ...named, saved: true, previewLoaded: true }), []).steps[3].status).toBe(
      'done'
    )
  })

  it('preselects every source that already has settings on a saved study', () => {
    const saved = state({
      documentType: 'Koloskopiebericht',
      datasetIds: [3],
      importedExaminationCount: 2,
      metadata: { ...emptyStudyMetadata(), textExtraction: [{ ...rule, presence: 'present' }] }
    })
    expect(initialSources(saved)).toEqual(['reports', 'videos', 'tables'])
    expect(activeSourceSettings(saved, 'reports')).toEqual([
      'Dokumenttyp „Koloskopiebericht“', '1 Textregeln'
    ])
  })

  it('shows which source can supply index findings and endpoints', () => {
    const metadata = {
      ...emptyStudyMetadata(),
      textExtraction: [{ ...rule, presence: 'present' as const }],
      analysisDefinitions: [
        {
          schemaVersion: '1' as const, name: 'Adenome', module: 'coloreg', version: '0.2.0',
          unitFinding: 'colon_polyp', status: 'draft' as const, unresolvedRequirements: [],
          inclusion: null, groups: [], endpoints: []
        }
      ]
    }
    const rows = hypothesisCoverage(state({ metadata }), ['reports', 'videos', 'findings'])
    expect(rows.map((row) => [row.source, row.index.state, row.endpoint.state])).toEqual([
      ['reports', 'covered', 'covered'],
      ['videos', 'open', 'not_applicable'],
      ['findings', 'open', 'covered']
    ])
    const steps = studySteps(state({ name: 'x', hypothesis: 'y', metadata }), ['videos'])
    expect(steps.steps[2].status).toBe('open')
    expect(steps.steps[2].hint).toContain('Videos')
  })
})
