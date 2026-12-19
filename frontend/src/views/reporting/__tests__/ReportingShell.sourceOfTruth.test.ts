import { hoisted, mountShell, mountedShells, buildFlowStore, requireDefined, useReportingShellHarness } from './reportingShellHarness'
import { flushPromises } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { inject, reactive } from 'vue'
import { useTerminologyStore } from '@/stores/terminologyStore'
import type { TerminologyBundleVersion } from '@/api/terminologyApi'
import type { PatientCase } from '@/api/casesApi'
import type { ReportingRuntimeDraft } from '@/stores/reportingFlowStore'
import type { ReportTemplateRuntimePatientFindingInput } from '@/types/reportTemplate'
import { reportTemplateLifecycleContextKey } from '../reportTemplateLifecycleContext'

const DETAIL_URL = 'patient-examinations/314/'
const PINNED_MODULE = 'report_template_examples'
const PINNED_VERSION = '1.0.0'

type IndicationRow = { examinationIndicationId: number | null; indicationChoiceId: number | null }

function publishedIdentity(moduleName: string, knowledgeBaseVersion: string) {
  return {
    moduleName,
    knowledgeBaseVersion,
    templateVersion: '1',
    templateHash: 'default-template-hash',
    lifecycleStatus: 'published' as const,
    readiness: null
  }
}

function bundle(moduleName: string, version: string, isActive: boolean): TerminologyBundleVersion {
  return { moduleName, version, medicalField: 'gastroenterology', isActive }
}

function registerBundles(bundles: TerminologyBundleVersion[]): void {
  hoisted.terminologyStore.bundles = bundles
  hoisted.terminologyStore.filteredBundles = bundles
}

/** Default persisted record for patient examination 314 (examination 9, colonoscopy). */
function examinationDetail(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 314,
    examination: 'colonoscopy',
    examinationId: 9,
    patientData: { id: 42 },
    knowledge_base_module: PINNED_MODULE,
    knowledge_base_version: PINNED_VERSION,
    date_start: '2026-03-10',
    examiners: [],
    ...overrides
  }
}

function runtimePayload(patientFindings: ReportTemplateRuntimePatientFindingInput[] = []) {
  return {
    patient: 'patient_42',
    examiners: [],
    examination: 'colonoscopy',
    knowledgeBaseModule: PINNED_MODULE,
    knowledgeBaseVersion: PINNED_VERSION,
    patientFindings
  }
}

/** A runtime draft as restored from sessionStorage by the reporting flow store. */
function browserDraft(overrides: Partial<ReportingRuntimeDraft> = {}): ReportingRuntimeDraft {
  return {
    draftId: 'draft_314',
    patientExaminationId: 314,
    moduleName: PINNED_MODULE,
    templateName: 'default_template',
    templateIdentity: publishedIdentity(PINNED_MODULE, PINNED_VERSION),
    hydratedFrom: 'session_storage',
    verificationStatus: 'unverified',
    persistencePolicy: 'blocked_until_verified',
    updatedAt: '2026-03-19T12:00:00.000Z',
    payload: runtimePayload(),
    ...overrides
  }
}

function seedBrowserDraft(draft: ReportingRuntimeDraft): void {
  hoisted.flowRef.current.currentRuntimeDraft = draft
  hoisted.flowRef.current.runtimeDraftsByPatientExaminationId = { '314': draft }
}

/** Server draft document as returned by the draft API. */
function serverDraftResponse(params: {
  revision: number
  patientFindings?: ReportTemplateRuntimePatientFindingInput[]
  indications?: IndicationRow[]
}) {
  return {
    patient_examination_id: 314,
    revision: params.revision,
    draft: {
      module_name: PINNED_MODULE,
      template_name: 'default_template',
      templateIdentity: publishedIdentity(PINNED_MODULE, PINNED_VERSION),
      payload: runtimePayload(params.patientFindings),
      ...(params.indications ? { indications: params.indications } : {})
    },
    updated_at: '2026-03-19T13:00:00.000Z'
  }
}

function caseWithExaminations(
  examinations: Array<{ id: number; examinationId: number; name: string; nameDe: string }>
): PatientCase {
  return {
    id: 5,
    caseId: 'case-uuid-314',
    patient: 42,
    admissionDate: '2026-03-10T08:00:00Z',
    leaveDate: null,
    isActive: true,
    isClosed: false,
    isDeleted: false,
    patientExaminations: examinations.map((entry) => ({
      id: entry.id,
      examination: { id: entry.examinationId, name: entry.name, nameDe: entry.nameDe },
      patientData: { id: 42 },
      dateStart: '2026-03-10'
    })),
    documents: [],
    patientMedications: [],
    patientMedicationSchedules: [],
    patientLabSamples: [],
    patientLabValues: []
  }
}

/** Replace selected GET responses while keeping the harness defaults for every other URL. */
function overrideGet(responses: Record<string, unknown>): void {
  const originalGet = requireDefined(
    hoisted.axiosApi.get.getMockImplementation(),
    'default GET implementation'
  )
  hoisted.axiosApi.get.mockImplementation((url: string, ...args: unknown[]) =>
    url in responses ? Promise.resolve({ data: responses[url] }) : originalGet(url, ...args)
  )
}

/** Mirror the real store: a backend draft document carries indications. */
function wireBackendDraftDocument(): void {
  const flow = hoisted.flowRef.current
  flow.applyBackendDraftDocument.mockImplementation((draft: { indications?: IndicationRow[] }) => {
    if (draft.indications) flow.setIndications(draft.indications)
  })
}

describe('ReportingShell single source of truth', () => {
  const LifecycleContextProbe = {
    setup() {
      const lifecycleContext = inject(reportTemplateLifecycleContextKey)
      if (!lifecycleContext) throw new Error('Missing report-template lifecycle context.')
      return { activeExaminationName: lifecycleContext.activeExaminationName }
    },
    template: `<span data-testid="active-examination">{{ activeExaminationName }}</span>`
  }

  useReportingShellHarness()

  it('shows advisory prompts only for the verified draft and preserves navigation', async () => {
    const identity = publishedIdentity(PINNED_MODULE, PINNED_VERSION)
    hoisted.reportTemplatesApi.fetchReportTemplatesByExamination.mockResolvedValue([
      { name: 'default_template', examination: 'colonoscopy', identity, reportSections: [] }
    ])
    const wrapper = mountShell()
    await flushPromises()
    const flow = hoisted.flowRef.current
    flow.selectedTemplateName = 'default_template'
    seedBrowserDraft(
      browserDraft({ verificationStatus: 'verified', persistencePolicy: 'persistable' })
    )
    await flushPromises()
    const nav = () =>
      wrapper.findAll('.workflow-step-btn').map((step) => step.attributes('aria-disabled'))
    const before = nav()
    const item = {
      label: 'Bildqualität',
      applicability: { status: 'required' },
      evidencePath: ['findings'],
      evidencePaths: [
        ['findings', '0'],
        ['findings', '1']
      ],
      guidelineCitations: ['Abschnitt 1'],
      validationStatus: 'missing'
    }
    const coverage = reactive({
      identity: { moduleName: PINNED_MODULE, moduleVersion: PINNED_VERSION, templateVersion: '1' },
      concepts: [
        { ...item, conceptId: 'image.quality' },
        { ...item, conceptId: 'site', label: 'Ort', validationStatus: 'invalid' },
        { ...item, conceptId: 'method', label: 'Methode', validationStatus: 'unknown' },
        {
          ...item,
          conceptId: 'conditional',
          applicability: { status: 'conditional', rule: 'Wenn zutreffend' }
        },
        { ...item, conceptId: 'complete', label: 'Erledigt', validationStatus: 'present' },
        {
          ...item,
          conceptId: 'excluded',
          label: 'Ausgenommen',
          applicability: { status: 'not_applicable' },
          validationStatus: 'undetermined'
        }
      ]
    })
    Object.assign(flow, {
      lastTemplateValidation: {
        templateName: 'default_template',
        ok: true,
        issues: [],
        conceptCoverage: coverage
      }
    })
    await flushPromises()
    const review = () => wrapper.get('[data-testid="coverage-review"]').text()
    expect(review()).toContain('Dokumentationshinweise (4)')
    for (const text of [
      'Angabe ergänzen',
      'Angabe prüfen',
      'Nachweis klären',
      'Anwendbarkeit prüfen',
      'Abschnitt 1',
      'weiterarbeiten und speichern'
    ]) {
      expect(review()).toContain(text)
    }
    expect(review()).not.toContain('findings.1')
    await wrapper.get('[aria-controls="reporting-technical-inspector"]').trigger('click')
    expect(wrapper.text()).toContain('findings.1')
    expect(review()).not.toContain('Erledigt')
    expect(review()).not.toContain('Ausgenommen')
    expect(nav()).toEqual(before)
    expect(wrapper.text()).toContain('Optionale Hinweise')
    const issue = { level: 'error', message: 'Angabe fehlt' }
    Object.assign(flow, {
      lastTemplateValidation: {
        templateName: 'default_template',
        ok: false,
        issues: [issue, { level: 'warning', message: 'Kein Pflichtfeld' }],
        examinationValidators: [{ issues: [issue] }],
        findingsValidators: [],
        classificationValidators: [],
        interventionValidators: [],
        unitValidators: [],
        conceptCoverage: coverage
      }
    })
    await flushPromises()
    expect(wrapper.text()).toContain('Abschluss blockiert')
    expect(review()).toContain('Vor dem Abschluss erforderlich')
    expect(review().match(/Angabe fehlt/g)).toHaveLength(1)
    expect(review()).toContain('Optionale Dokumentationshinweise (4)')
    expect(review()).not.toContain('Kein Pflichtfeld')
    coverage.identity.templateVersion = '2'
    await flushPromises()
    expect(review()).toContain('erneut prüfen')
    expect(review()).not.toContain('Bildqualität')
    expect(nav()).toEqual(before)
    flow.setLastTemplateValidation.mockClear()
    flow.currentRuntimeDraft?.payload.examiners.push('test')
    await flushPromises()
    expect(flow.setLastTemplateValidation).toHaveBeenCalledWith(null)
  })

  it.each(['accept', 'reject'])('requires an explicit %s decision on a template-bound suggestion', async (action) => {
    const identity = publishedIdentity(PINNED_MODULE, PINNED_VERSION)
    hoisted.reportTemplatesApi.fetchReportTemplatesByExamination.mockResolvedValue([{
      name: 'default_template', examination: 'colonoscopy', identity,
      reportSections: [{
        name: 'findings', fields: [], findings: [
          { finding: 'lesion', required: false, multipleAllowed: true, classifications: [] },
          { finding: 'polyp', required: false, multipleAllowed: true, classifications: [] }
        ]
      }]
    }])
    const endpoint = 'patient-examinations/314/finding-recommendations/'
    const recommendation = {
      id: 'a'.repeat(64), source: 'section_note', sourceDocument: 'findings', finding: 'lesion',
      start: 5, end: 11, evidence: 'Läsion', modelId: 'matcher', modelVersion: '1',
      confidence: null, classifications: []
    }
    overrideGet({
      [endpoint]: {
        patientExaminationId: 314, revision: 3, knowledgeBaseModule: PINNED_MODULE,
        knowledgeBaseVersion: PINNED_VERSION, templateName: 'default_template', accepted: [],
        candidates: [
          recommendation,
          { ...recommendation, id: 'b'.repeat(64), finding: 'outside_template' },
          { ...recommendation, id: 'c'.repeat(64), source: 'llm', evidence: 'Befund' }
        ]
      }
    })
    const wrapper = mountShell({ template: '<div data-finding-key="polyp" tabindex="0"></div>' })
    await flushPromises()
    const flow = hoisted.flowRef.current
    flow.selectedTemplateName = 'default_template'
    seedBrowserDraft(browserDraft({ revision: 3, verificationStatus: 'verified', persistencePolicy: 'persistable' }))
    await flushPromises()
    const scope = wrapper.get('[data-filter="suggested"]')
    expect(scope.text()).toContain('(2)')
    await scope.trigger('click')
    await wrapper.get('.is-suggested [aria-pressed]').trigger('click')
    const inspector = wrapper.get('#reporting-clinical-inspector')
    expect(inspector.get('mark').text()).toBe('Läsion')
    expect(inspector.text()).toContain('Keine Konfidenz verfügbar')
    expect(flow.addFinding).not.toHaveBeenCalled()
    expect(hoisted.axiosApi.post).not.toHaveBeenCalled()

    hoisted.axiosApi.post.mockResolvedValueOnce({ data: { recorded: true } })
    let localId: string | undefined
    flow.addFinding.mockImplementationOnce((params: { localId?: string; findingName: string }) => {
      localId = params.localId
      return localId ?? null
    })
    const label = action === 'accept' ? 'übernehmen' : 'ablehnen'
    await wrapper.get(`.is-suggested [aria-label$="${label}"]`).trigger('click')
    await flushPromises()
    const decision = { revision: 3, suggestionId: recommendation.id, action }
    if (action === 'accept') {
      expect(flow.addFinding).toHaveBeenCalledTimes(1)
      expect(localId).toBeTruthy()
      expect(flow.addFinding).toHaveBeenCalledWith({ findingName: 'lesion', localId })
      expect(hoisted.axiosApi.post).toHaveBeenCalledWith(endpoint, { ...decision, localId })
    } else {
      expect(flow.addFinding).not.toHaveBeenCalled()
      expect(hoisted.axiosApi.post).toHaveBeenCalledWith(endpoint, decision)
    }
    expect(wrapper.findAll('.is-suggested')).toHaveLength(1)
    expect(wrapper.get('.is-suggested').text()).toContain('KI-Entwurf')
    expect(inspector.get('mark').text()).toBe('Befund')
    expect(inspector.text()).toContain('Terminologie')
    await wrapper.get('#reporting-workspace [data-finding-key="polyp"]').trigger('focusin')
    expect(inspector.find('mark').exists()).toBe(false)
    expect(inspector.get('.kb-focus-value').text().toLowerCase()).toContain('polyp')
    expect(hoisted.axiosApi.post).toHaveBeenCalledTimes(1)
  })

  describe('knowledge-base binding', () => {
    it('evaluates against the persisted examination binding when a browser draft is pinned elsewhere', async () => {
      // The examination was rebound on the server (e.g. a template overwrite in another tab)
      // after this browser cached a draft pinned to the previous package version.
      const previous = bundle(PINNED_MODULE, PINNED_VERSION, true)
      const rebound = bundle('other_reporting', '2.0.0', false)
      registerBundles([previous, rebound])
      seedBrowserDraft(browserDraft())
      overrideGet({
        [DETAIL_URL]: examinationDetail({
          knowledge_base_module: rebound.moduleName,
          knowledge_base_version: rebound.version
        })
      })
      hoisted.reportTemplatesApi.fetchReportTemplatesByExamination.mockImplementation(
        (moduleName: string, version: string) =>
          Promise.resolve([
            {
              name: 'default_template',
              examination: 'colonoscopy',
              identity: publishedIdentity(moduleName, version)
            }
          ])
      )

      const wrapper = mountShell()
      await flushPromises()

      // Precondition: the shell does follow the server binding for the active bundle.
      expect(hoisted.terminologyStore.selectReportingBundle).toHaveBeenCalledWith({
        moduleName: rebound.moduleName,
        version: rebound.version
      })
      // Contract: the browser copy must not override the server binding.
      expect(wrapper.text()).not.toContain(`ist an ${PINNED_MODULE}@${PINNED_VERSION} gebunden`)
      expect(hoisted.knowledgeBaseGraphApi.fetchExaminationReportingContext).toHaveBeenCalledWith(
        rebound.moduleName,
        rebound.version,
        'colonoscopy'
      )
      expect(hoisted.flowRef.current.currentRuntimeDraft).not.toMatchObject({
        moduleName: PINNED_MODULE,
        verificationStatus: 'verified'
      })
    })
  })

  describe('runtime draft', () => {
    it('consults the server draft revision before reusing a browser copy without unsaved changes', async () => {
      seedBrowserDraft(
        browserDraft({ revision: 3, verificationStatus: 'verified', persistencePolicy: 'persistable' })
      )
      hoisted.flowRef.current.hasUnpersistedDraftChanges = false
      hoisted.reportDraftApi.fetchPatientExaminationDraft.mockResolvedValue(
        serverDraftResponse({
          revision: 5,
          patientFindings: [{ finding: 'polyp', classificationChoices: [] }]
        })
      )

      mountShell()
      await flushPromises()

      expect(hoisted.reportDraftApi.fetchPatientExaminationDraft).toHaveBeenCalledWith(314)
      expect(hoisted.flowRef.current.currentRuntimeDraft?.payload.patientFindings).toEqual([
        expect.objectContaining({ finding: 'polyp' })
      ])
    })
  })

  describe('indications', () => {
    it('resolves the same indications for the same server state regardless of hydration path', async () => {
      const recordIndications: IndicationRow[] = [
        { examinationIndicationId: 11, indicationChoiceId: 12 }
      ]
      const draftIndications: IndicationRow[] = [
        { examinationIndicationId: 21, indicationChoiceId: 22 }
      ]
      overrideGet({ [DETAIL_URL]: examinationDetail({ indications: recordIndications }) })
      hoisted.reportDraftApi.fetchPatientExaminationDraft.mockResolvedValue(
        serverDraftResponse({ revision: 5, indications: draftIndications })
      )

      async function settledIndications(withBrowserCopy: boolean): Promise<IndicationRow[]> {
        hoisted.flowRef.current = reactive(buildFlowStore())
        wireBackendDraftDocument()
        if (withBrowserCopy) {
          // Browser copy of the same server document, saved in an earlier session.
          seedBrowserDraft(browserDraft({ revision: 5 }))
          hoisted.flowRef.current.indications = draftIndications
        }
        const wrapper = mountShell()
        await flushPromises()
        const indications = [...hoisted.flowRef.current.indications]
        wrapper.unmount()
        mountedShells.splice(mountedShells.indexOf(wrapper), 1)
        return indications
      }

      const fromDraftApi = await settledIndications(false)
      const fromBrowserCopy = await settledIndications(true)

      expect(fromDraftApi).not.toEqual([{ examinationIndicationId: null, indicationChoiceId: null }])
      expect(fromBrowserCopy).toEqual(fromDraftApi)
    })
  })

  describe('patient examination context', () => {
    it('keeps the active case and examination when the patient list is refetched', async () => {
      // Case 314 holds only examinations 314 and 315; the patient also has examination 316.
      overrideGet({
        'cases/': [
          caseWithExaminations([
            { id: 314, examinationId: 9, name: 'colonoscopy', nameDe: 'Koloskopie' },
            { id: 315, examinationId: 10, name: 'gastroscopy', nameDe: 'Gastroskopie' }
          ])
        ]
      })

      mountShell()
      await flushPromises()
      const flow = hoisted.flowRef.current
      expect(flow.caseId).toBe('case-uuid-314')

      // MedicalField has a single value today, so this trigger is currently latent.
      Object.assign(useTerminologyStore(), { selectedMedicalField: 'another_field' })
      await flushPromises()

      expect(flow.caseId).toBe('case-uuid-314')
      expect(flow.patientExaminationId).toBe(314)
      expect(flow.selectedExaminationId).toBe(9)
    })
  })

  describe('patient examination record', () => {
    it.each([
      [{ examination: 'gastroscopy' }, 'widersprechen sich'],
      [{ examinationId: 99 }, 'Untersuchungs-ID 99'],
      [{ examinationId: 0 }, 'Untersuchungs-ID ist ungültig'],
      [{ examination: '' }, 'keinen Untersuchungsnamen']
    ] as const)('blocks both catalog requests for inconsistent detail %j', async (detail, message) => {
      overrideGet({ [DETAIL_URL]: examinationDetail(detail) })

      const wrapper = mountShell()
      await flushPromises()

      expect(wrapper.text()).toContain(message)
      expect(hoisted.knowledgeBaseGraphApi.fetchExaminationReportingContext).not.toHaveBeenCalled()
      expect(hoisted.knowledgeBaseGraphApi.fetchKnowledgeBaseGraphSnapshot).not.toHaveBeenCalled()
      expect(hoisted.findingsApi.getExaminationFindings).not.toHaveBeenCalled()
    })

    it('rejects an ambiguous name before requesting templates or findings', async () => {
      overrideGet({
        [DETAIL_URL]: examinationDetail({ examinationId: null }),
        'patient-examinations/examinations_dropdown/': [
          { id: 9, name: 'colonoscopy' },
          { id: 10, name: 'Colonoscopy' }
        ]
      })

      const wrapper = mountShell()
      await flushPromises()

      expect(wrapper.text()).toContain('nicht eindeutig')
      expect(hoisted.knowledgeBaseGraphApi.fetchExaminationReportingContext).not.toHaveBeenCalled()
      expect(hoisted.findingsApi.getExaminationFindings).not.toHaveBeenCalled()
    })

    it('uses the catalog spelling and ID for a unique name-only record', async () => {
      overrideGet({
        [DETAIL_URL]: examinationDetail({ examination: ' Colonoscopy ', examinationId: null })
      })

      const wrapper = mountShell(LifecycleContextProbe)
      await flushPromises()

      expect(wrapper.get('[data-testid="active-examination"]').text()).toBe('colonoscopy')
      expect(hoisted.knowledgeBaseGraphApi.fetchExaminationReportingContext).toHaveBeenCalledWith(
        PINNED_MODULE, PINNED_VERSION, 'colonoscopy'
      )
      expect(hoisted.findingsApi.getExaminationFindings).toHaveBeenCalledWith(9, {
        moduleName: PINNED_MODULE, moduleVersion: PINNED_VERSION, patientExaminationId: 314
      })
    })

    it('loads the persisted examination record once per route entry', async () => {
      mountShell()
      await flushPromises()
      const detailRequests = hoisted.axiosApi.get.mock.calls.filter(([url]) => url === DETAIL_URL)
      expect(detailRequests).toHaveLength(1)
    })

    it('derives examination name, templates, and finding catalog from the same examination', async () => {
      // The list and case rows are stale (gastroscopy, id 10); the record says colonoscopy (id 9).
      const staleRow = {
        id: 314,
        examination: 'gastroscopy',
        examinationId: 10,
        examinationNameDe: 'Gastroskopie',
        patientData: { id: 42 },
        date_start: '2026-03-10'
      }
      overrideGet({
        'patient-examinations/list/': { results: [staleRow] },
        'cases/': [
          caseWithExaminations([
            { id: 314, examinationId: 10, name: 'gastroscopy', nameDe: 'Gastroskopie' }
          ])
        ],
        [DETAIL_URL]: examinationDetail()
      })

      const wrapper = mountShell(LifecycleContextProbe)
      await flushPromises()

      // Precondition: templates are discovered from the persisted record.
      expect(hoisted.knowledgeBaseGraphApi.fetchExaminationReportingContext).toHaveBeenCalledWith(
        PINNED_MODULE,
        PINNED_VERSION,
        'colonoscopy'
      )
      expect(wrapper.get('[data-testid="active-examination"]').text()).toBe('colonoscopy')
      const catalogExaminationIds = hoisted.findingsApi.getExaminationFindings.mock.calls.map(
        ([examinationId]) => examinationId as number
      )
      expect(catalogExaminationIds).not.toContain(10)
    })
  })

  describe('finding catalog', () => {
    it('finds catalog definitions by system and human tags without exposing tag assignment', async () => {
      hoisted.findingsApi.getExaminationFindings.mockResolvedValue([{
        id: 8, name: 'lesion', description: '', classifications: [],
        tagAssignments: [{ name: 'mucosal', source: 'system' }, { name: 'flat', source: 'human' }]
      }])
      const wrapper = mountShell()
      await flushPromises()
      const search = wrapper.get('#finding-status-search')
      await search.setValue('mucosal')
      expect(wrapper.get('.finding-status-row').attributes('data-finding-key')).toBe('lesion')
      expect(wrapper.find('[data-testid="finding-suggestions"]').exists()).toBe(false)
      expect(wrapper.find('#finding-definition-tag').exists()).toBe(false)
      expect(hoisted.flowRef.current.addFinding).not.toHaveBeenCalled()
      await search.setValue('no_match')
      expect(wrapper.find('.finding-status-row').exists()).toBe(false)
      await search.setValue('flat')
      expect(wrapper.get('.finding-status-row').attributes('data-finding-key')).toBe('lesion')
      expect(hoisted.findingsApi.assignTag).not.toHaveBeenCalled()
    })

    it('surfaces a failed catalog request instead of showing an empty catalog', async () => {
      hoisted.findingsApi.getExaminationFindings.mockRejectedValue({
        response: { status: 503, data: { detail: 'Befundkatalog nicht erreichbar' } }
      })

      const wrapper = mountShell()
      await flushPromises()

      expect(hoisted.findingsApi.getExaminationFindings).toHaveBeenCalled()
      expect(wrapper.text()).toContain('Befundkatalog nicht erreichbar')
      expect(hoisted.flowRef.current.currentRuntimeDraft).not.toMatchObject({
        verificationStatus: 'verified'
      })
    })

    it('requests the catalog only for the persisted examination and its package binding', async () => {
      // A selection change in the flow store must not trigger an unscoped side-load.
      mountShell()
      await flushPromises()
      hoisted.flowRef.current.selectedExaminationId = 10
      await flushPromises()

      const calls = hoisted.findingsApi.getExaminationFindings.mock.calls
      expect(calls.length).toBeGreaterThan(0)
      for (const [examinationId, context] of calls) {
        expect(examinationId).toBe(9)
        expect(context).toEqual({
          moduleName: PINNED_MODULE,
          moduleVersion: PINNED_VERSION,
          patientExaminationId: 314
        })
      }
    })
  })

  describe('report verbosity', () => {
    it('keeps the selected verbosity within the template-defined options', async () => {
      hoisted.reportTemplatesApi.fetchReportTemplatesByExamination.mockResolvedValue([
        {
          name: 'default_template',
          examination: 'colonoscopy',
          identity: publishedIdentity(PINNED_MODULE, PINNED_VERSION),
          reportSections: [],
          verbosityOptions: ['short', 'detailed'],
          validators: { findingsValidators: [], examinationValidators: [] }
        }
      ])

      mountShell()
      await flushPromises()

      expect(hoisted.flowRef.current.selectedTemplateName).toBe('default_template')
      expect(['short', 'detailed']).toContain(hoisted.flowRef.current.selectedReportVerbosity)
    })
  })
})
