import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { computed, reactive, ref } from 'vue'

import { classificationReviewKey } from '../useFindingRecommendations'
import FindingsCapturePage from '../FindingsCapturePage.vue'
import { reportTemplateSelectionContextKey } from '../reportTemplateSelectionContext'
import type {
  ReportTemplateRuntimeClassificationChoiceInput,
  ReportTemplateRuntimeDescriptorInput,
  ReportTemplateRuntimePatientFindingInput,
  ReportTemplateRuntimeValidationResult
} from '@/types/reportTemplate'

function requireDefined<T>(value: T | undefined, description: string): T {
  if (value === undefined) throw new Error(`Expected ${description}.`)
  return value
}

const hoisted = vi.hoisted(() => {
  const initialActiveBundle = (): { moduleName: string; version: string } | null => ({
    moduleName: 'report_template_examples',
    version: '1.0.0'
  })

  class FixtureRef<T> {
    private fixture: T | undefined

    constructor(private readonly name: string) {}

    get current(): T {
      if (this.fixture === undefined) {
        throw new Error(`${this.name} fixture was not initialized.`)
      }
      return this.fixture
    }

    set current(value: T) {
      this.fixture = value
    }
  }

  return {
    flowRef: new FixtureRef<ReturnType<typeof buildFlowStore>>('reporting flow'),
    findingSelectorsRef: new FixtureRef<ReturnType<typeof buildFindingSelectors>>(
      'finding selectors'
    ),
    catalog: vi.fn(),
    validateRuntime: vi.fn(),
    selectTemplate: vi.fn().mockResolvedValue(undefined),
    fetchExaminationReportingContext: vi.fn(),
    terminologyStore: {
      activeBundle: initialActiveBundle(),
      activeModuleName: 'report_template_examples',
      activeBundleKey: 'report_template_examples@@1.0.0'
    },
    templateControls: {
      annotationOnly: false,
      setModuleName: vi.fn(),
      selectTemplateByName: vi.fn().mockResolvedValue(undefined),
      applyTemplateOptions: vi.fn()
    },
    examinationStore: {
      exams: [{ id: 7, name: 'gastroscopy', displayName: 'Gastroskopie' }],
      examinationsDropdown: [{ id: 7, name: 'gastroscopy', displayName: 'Gastroskopie' }],
      fetchExaminations: vi.fn().mockResolvedValue(undefined)
    }
  }
})

vi.mock('@/api/axiosInstance', () => ({
  default: { get: hoisted.catalog },
  dtypesApi: (path: string) => path,
  endoregApi: (path: string) => path,
  r: (path: string) => path
}))

vi.mock('@/stores/reportingFlowStore', () => ({
  useReportingFlowStore: () => hoisted.flowRef.current
}))

vi.mock('@/composables/reporting/useFindingSelectors', () => ({
  useFindingSelectors: () => hoisted.findingSelectorsRef.current
}))

vi.mock('@/api/reportTemplatesApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/reportTemplatesApi')>()),
  validateReportTemplateRuntime: hoisted.validateRuntime
}))

vi.mock('@/api/knowledgeBaseGraphApi', () => ({
  fetchExaminationReportingContext: hoisted.fetchExaminationReportingContext
}))

vi.mock('@/stores/terminologyStore', () => ({
  useTerminologyStore: () => hoisted.terminologyStore
}))

vi.mock('@/composables/reporting/useReportTemplates', () => ({
  useReportTemplates: () => {
    const annotationOnly = hoisted.templateControls.annotationOnly
    return {
      moduleName: ref(annotationOnly ? '' : 'report_template_examples'),
      selectedTemplateName: ref(annotationOnly ? null : 'star_upper_gi_main'),
      templateOptions: ref(
        annotationOnly ? [] : [{ name: 'star_upper_gi_main', examination: 'gastroscopy' }]
      ),
      selectedTemplate: ref(
        annotationOnly
          ? null
          : {
              name: 'star_upper_gi_main',
              examination: 'gastroscopy',
              reportSections: [],
              validators: {
                examinationValidators: [],
                findingsValidators: []
              }
            }
      ),
      sectionBlocks: ref(
        annotationOnly
          ? []
          : [
              {
                name: 'examination_baseline',
                position: 0,
                title: 'Examination Baseline',
                subtitle: 'Initial findings',
                findings: [
                  {
                    finding: 'esophagus_polyp',
                    required: true,
                    multipleAllowed: true,
                    classifications: [
                      {
                        classification: 'size_mm',
                        required: true,
                        input: {
                          choices: [
                            {
                              name: 'size_mm',
                              descriptors: [
                                {
                                  name: 'length_mm_descriptor',
                                  type: 'numeric',
                                  unit: 'milimeter',
                                  unitAbbreviation: 'mm',
                                  numericMin: 0,
                                  numericMax: 200
                                }
                              ]
                            }
                          ]
                        }
                      },
                      { classification: 'lst', required: false },
                      {
                        classification: 'medication_administration_time',
                        required: false,
                        input: {
                          choices: [
                            {
                              name: 'medication_administration_time_recorded',
                              descriptors: [
                                {
                                  name: 'medication_administration_time_value',
                                  type: 'text',
                                  unit: null,
                                  unitAbbreviation: null,
                                  numericMin: null,
                                  numericMax: null
                                }
                              ]
                            }
                          ]
                        }
                      }
                    ]
                  }
                ],
                requiredFindingsCount: 1,
                optionalFindingsCount: 0,
                requiredClassificationsCount: 1
              }
            ]
      ),
      loading: ref(false),
      errorMessage: ref(null),
      applyTemplateOptions: hoisted.templateControls.applyTemplateOptions,
      selectTemplateByName: hoisted.templateControls.selectTemplateByName,
      setModuleName: hoisted.templateControls.setModuleName
    }
  }
}))

vi.mock('@/stores/examinationStore', () => ({
  useExaminationStore: () => hoisted.examinationStore
}))

function buildFlowStore() {
  type FindingsEvent =
    | {
        type: 'finding_added'
        at: string
        findingId: number
      }
    | {
        type: 'classification_updated'
        at: string
        findingId: number
        classificationId: number
        choiceId: number | null
      }
  type UpdateClassificationParams = {
    findingLocalId: string
    classificationName: string
    classificationChoice?: string
    descriptors?: ReportTemplateRuntimeDescriptorInput[]
  }

  const initialSelectedExaminationId = (): number | null => 7
  const initialSelectedTemplateName = (): string | null => 'star_upper_gi_main'

  const flow = reactive({
    patientExaminationId: 42,
    indications: [{ examinationIndicationId: 7, indicationChoiceId: null }] as Array<{
      examinationIndicationId: number | null
      indicationChoiceId: number | null
    }>,
    selectedExaminationId: initialSelectedExaminationId(),
    selectedKbModule: 'report_template_examples',
    selectedReportLanguage: 'de',
    selectedTemplateName: initialSelectedTemplateName(),
    findingsRevision: 0,
    lastFindingsEvent: null as FindingsEvent | null,
    lastTemplateValidation: null as ReportTemplateRuntimeValidationResult | null,
    currentRuntimeDraft: {
      draftId: 'draft_42',
      patientExaminationId: 42,
      moduleName: 'report_template_examples',
      templateName: 'star_upper_gi_main',
      hydratedFrom: 'backend_context',
      updatedAt: '2026-03-19T12:00:00.000Z',
      payload: {
        patient: 'patient_42',
        examiners: [],
        examination: 'gastroscopy',
        knowledgeBaseModule: 'report_template_examples',
        knowledgeBaseVersion: '1.0.0',
        patientFindings: [] as ReportTemplateRuntimePatientFindingInput[]
      }
    },
    setTemplateSelection: vi.fn((params: { moduleName?: string; templateName?: string | null }) => {
      if (params.moduleName !== undefined)
        flow.selectedKbModule = params.moduleName || 'report_template_examples'
      if (params.templateName !== undefined) flow.selectedTemplateName = params.templateName || null
    }),
    setLastTemplateValidation: vi.fn((result: ReportTemplateRuntimeValidationResult | null) => {
      flow.lastTemplateValidation = result
    }),
    persistCurrentRuntimeDraft: vi.fn().mockResolvedValue(undefined),
    setPatientInterventions(names: string[]) {
      Object.assign(flow.currentRuntimeDraft.payload, { patientInterventions: names })
    },
    setFindingIntervention: vi.fn(),
    addFinding: vi.fn(({ findingName }: { findingName: string }) => {
      const localId: string = `finding_${String(flow.currentRuntimeDraft.payload.patientFindings.length + 1)}`
      flow.currentRuntimeDraft.payload.patientFindings.push({
        localId,
        finding: findingName,
        classificationChoices: []
      })
      return localId
    }),
    removeFinding: vi.fn((findingLocalId: string) => {
      flow.currentRuntimeDraft.payload.patientFindings =
        flow.currentRuntimeDraft.payload.patientFindings.filter(
          (finding: ReportTemplateRuntimePatientFindingInput) => finding.localId !== findingLocalId
        )
    }),
    updateClassificationValue: vi.fn((params: UpdateClassificationParams) => {
      const finding = flow.currentRuntimeDraft.payload.patientFindings.find(
        (entry: ReportTemplateRuntimePatientFindingInput) => entry.localId === params.findingLocalId
      )
      if (!finding) return
      finding.classificationChoices = finding.classificationChoices.filter(
        (entry: ReportTemplateRuntimeClassificationChoiceInput) =>
          entry.classification !== params.classificationName
      )
      if (params.classificationChoice) {
        finding.classificationChoices.push({
          localId: `classification_${params.classificationName}`,
          classification: params.classificationName,
          classificationChoice: params.classificationChoice,
          descriptors: params.descriptors || []
        })
      }
    }),
    noteFindingAdded: vi.fn((findingId: number) => {
      flow.findingsRevision += 1
      flow.lastFindingsEvent = {
        type: 'finding_added',
        at: '2026-03-19T12:00:00.000Z',
        findingId
      }
    }),
    noteClassificationUpdated: vi.fn(
      (findingId: number, classificationId: number, choiceId: number | null) => {
        flow.findingsRevision += 1
        flow.lastFindingsEvent = {
          type: 'classification_updated',
          at: '2026-03-19T12:01:00.000Z',
          findingId,
          classificationId,
          choiceId
        }
      }
    )
  })

  return flow
}

function buildFindingSelectors() {
  return {
    catalogFindings: computed(() => [
      {
        id: 11,
        name: 'esophagus_polyp',
        displayName: 'Oesophagus Polyp',
        descriptions: '',
        examinations: ['gastroscopy'],
        classifications: [
          {
            id: 101,
            name: 'size_mm',
            displayName: 'Size (mm)',
            required: true,
            classificationTypes: [],
            choices: [
              {
                id: 1001,
                name: 'size_mm',
                displayName: 'Size (mm)',
                subcategories: {},
                numericalDescriptors: {}
              }
            ]
          },
          {
            id: 102,
            name: 'lst',
            displayName: 'LST',
            required: false,
            classificationTypes: [],
            choices: [
              {
                id: 1002,
                name: 'granular',
                displayName: 'Granular',
                subcategories: {},
                numericalDescriptors: {}
              }
            ]
          }
        ],
        locationClassifications: [],
        morphologyClassifications: [],
        FindingClassifications: [],
        findingTypes: [],
        findingInterventions: [] as string[]
      }
    ]),
    loading: false,
    ensureCatalogLoaded: vi.fn().mockResolvedValue([]),
    getFindingById: vi.fn().mockImplementation((id: number) =>
      id === 11
        ? {
            id: 11,
            name: 'esophagus_polyp',
            displayName: 'Oesophagus Polyp'
          }
        : null
    )
  }
}

function mountPage(attachTo?: HTMLElement, review?: ReturnType<typeof vi.fn>) {
  return mount(FindingsCapturePage, {
    attachTo,
    global: {
      provide: {
        ...(review ? { [classificationReviewKey as symbol]: {
          sourceLabel: () => 'KI-Entwurf',
          suggestions: (id: string, _finding: string, name: string) =>
            id === 'finding_1' && name === 'size_mm' ? ['size_mm', 'unknown'] : [],
          busy: ref(false),
          review
        } } : {}),
        [reportTemplateSelectionContextKey as symbol]: {
          selectTemplate: hoisted.selectTemplate
        }
      },
      stubs: {
        RouterLink: RouterLinkStub,
        MedicalBlock: {
          template: '<div><slot /></div>'
        },
        ReportTemplateValidationPanel: {
          props: ['findingAnchors', 'result'],
          template:
            '<div data-testid="validation-panel-stub">{{ findingAnchors.esophagus_polyp }}</div>'
        }
      }
    }
  })
}

describe('FindingsCapturePage runtime draft flow', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    hoisted.catalog.mockResolvedValue({ data: [] })
    hoisted.templateControls.annotationOnly = false
    hoisted.terminologyStore.activeBundle = {
      moduleName: 'report_template_examples',
      version: '1.0.0'
    }
    hoisted.terminologyStore.activeModuleName = 'report_template_examples'
    hoisted.terminologyStore.activeBundleKey = 'report_template_examples@@1.0.0'
    hoisted.fetchExaminationReportingContext.mockResolvedValue({ reportTemplates: [] })
    hoisted.templateControls.selectTemplateByName.mockResolvedValue(undefined)
    hoisted.examinationStore.exams = [{ id: 7, name: 'gastroscopy', displayName: 'Gastroskopie' }]
    hoisted.examinationStore.examinationsDropdown = [
      { id: 7, name: 'gastroscopy', displayName: 'Gastroskopie' }
    ]
    hoisted.examinationStore.fetchExaminations.mockResolvedValue(undefined)
    hoisted.flowRef.current = buildFlowStore()
    hoisted.findingSelectorsRef.current = buildFindingSelectors()
    hoisted.validateRuntime.mockResolvedValue({
      templateName: 'star_upper_gi_main',
      ok: true,
      evaluatedFindingsCount: 1,
      findingsValidators: [],
      examinationValidators: [],
      issues: []
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('offers indications and standalone interventions before adding any findings', async () => {
    hoisted.catalog.mockImplementation((path: string) => Promise.resolve({
      data: path.endsWith('/interventions/')
        ? [{ name: 'biopsy', nameDe: 'Biopsie', findings: ['esophagus_polyp'] }]
        : [{ id: 7, nameDe: 'Vorsorge', interventionNames: ['biopsy'], classifications: [{ id: 2, name: 'reason', choices: [] }] }]
    }))
    const wrapper = mountPage()
    await flushPromises()
    expect(wrapper.text()).toContain('Vorsorge')
    expect(wrapper.text()).toContain('Passend zur Indikation')
    expect(wrapper.text()).not.toContain('reason')
    await wrapper.get('input[value="biopsy"]').setValue(true)
    const payload = hoisted.flowRef.current.currentRuntimeDraft.payload
    expect(payload).toMatchObject({ patientInterventions: ['biopsy'], patientFindings: [] })
    await wrapper.get('[data-concept-kind="intervention"] button').trigger('click')
    expect(payload.patientFindings[0]?.finding).toBe('esophagus_polyp')
    expect(hoisted.flowRef.current.setFindingIntervention).toHaveBeenCalledWith(
      'finding_1', 'biopsy', true
    )
    wrapper.unmount()
  })

  it('offers catalog consequences only on the linked polyp and waits for confirmation', async () => {
    hoisted.templateControls.annotationOnly = true
    const flow = hoisted.flowRef.current
    flow.selectedTemplateName = null
    const selectors = hoisted.findingSelectorsRef.current
    const base = selectors.catalogFindings.value[0]
    const wound = 'colon_post_intervention_wound'
    const names = ['colon_polyp', wound, 'post_resection_wound']
    selectors.catalogFindings = computed(() => names.map((name, id) => ({
      ...base, id: id + 1, name, displayName: name, classifications: []
    })))
    hoisted.catalog.mockImplementation((path: string) => Promise.resolve({
      data: path.endsWith('/interventions/') ? [{
        name: 'resection',
        findings: ['colon_polyp'],
        causedFindings: ['post_resection_wound', 'outside_catalog']
      }] : []
    }))
    const payload = flow.currentRuntimeDraft.payload
    payload.patientFindings = ['one', 'two'].map(localId => ({
      localId, finding: 'colon_polyp', classificationChoices: []
    }))
    const wrapper = mountPage()
    await flushPromises()
    expect(wrapper.find('fieldset button').exists()).toBe(false)
    payload.patientFindings[0].interventions = [{ intervention: 'resection' }]
    await flushPromises()
    const checkbox = wrapper.get<HTMLInputElement>('input[value="resection"]')
    expect(checkbox.element.checked).toBe(true)
    expect(checkbox.element.disabled).toBe(true)
    expect(payload.patientFindings).toHaveLength(2)
    const buttons = wrapper.findAll('fieldset button')
    expect(buttons.map(button => button.text())).toEqual(['+ post_resection_wound', '+ ' + wound])
    await buttons[1].trigger('click')
    expect(payload.patientFindings[2]).toMatchObject({ finding: wound })
    expect(flow.setFindingIntervention).not.toHaveBeenCalled()
    payload.patientFindings[0].interventions = []
    await flushPromises()
    expect(wrapper.find('fieldset button').exists()).toBe(false)
    expect(checkbox.element.checked).toBe(false)
    wrapper.unmount()
  })

  it('moves across pages with Enter and returns to a draft-scoped bookmark without editing', async () => {
    const flow = hoisted.flowRef.current
    const payload = flow.currentRuntimeDraft.payload
    payload.patientFindings = Array.from({ length: 10 }, (_, i) => ({
      localId: String(i), finding: 'saved_' + String(i), classificationChoices: []
    }))
    const before = JSON.stringify(payload)
    const wrapper = mountPage(document.body)
    try {
      await flushPromises()
      const cards = wrapper.findAll('[aria-keyshortcuts="Enter B"]')
      const last = cards[7]
      const anchor = last.attributes('id')
      await last.trigger('keydown', { key: 'b' })
      expect(last.get('[aria-pressed]').attributes('aria-pressed')).toBe('true')
      await last.get('button').trigger('keydown', { key: 'Enter' })
      await last.trigger('keydown', { key: 'Enter', isComposing: true })
      expect(wrapper.get('nav[aria-label="Befunderfassung"]').text()).toContain('Seite 1')
      await last.trigger('keydown', { key: 'Enter' })
      await flushPromises()
      expect(wrapper.get('nav[aria-label="Befunderfassung"]').text()).toContain('Seite 2')
      expect(document.activeElement).toBe(wrapper.get('[aria-keyshortcuts="Enter B"]').element)
      expect(document.activeElement?.getAttribute('data-finding-key')).toBe('saved_7')
      await wrapper.get('[data-testid="finding-bookmark"]').trigger('click')
      await flushPromises()
      expect(document.activeElement?.id).toBe(anchor)
      expect(document.activeElement?.getAttribute('data-finding-key')).toBe('saved_6')
      expect(JSON.stringify(payload)).toBe(before)
      flow.patientExaminationId = 987
      await flushPromises()
      expect(wrapper.find('[data-testid="finding-bookmark"]').exists()).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it('reveals off-page evidence and section links without changing the draft', async () => {
    const payload = hoisted.flowRef.current.currentRuntimeDraft.payload
    payload.patientFindings = Array.from({ length: 10 }, (_, index) => ({
      localId: `saved_${String(index)}`,
      patientFindingId: index + 1,
      finding: `saved_${String(index)}`,
      classificationChoices: []
    }))
    const before = JSON.stringify(payload)
    const previous = window.location.href
    window.history.replaceState(null, '', '#patient-finding-10')
    const wrapper = mountPage(document.body)
    try {
      await flushPromises()
      expect(document.activeElement?.id).toBe('patient-finding-10')
      const pager = wrapper.get('nav[aria-label="Befunderfassung"]')
      expect(pager.text()).toContain('Seite 2 von 2')
      expect(wrapper.find('#finding-esophagus_polyp').exists()).toBe(false)
      await pager.get('button').trigger('click')
      expect(wrapper.find('#finding-esophagus_polyp').exists()).toBe(true)
      expect(document.activeElement).toBe(pager.element)
      for (const id of ['finding-saved_9', 'report-section-examination_baseline']) {
        window.history.replaceState(null, '', '#' + id)
        window.dispatchEvent(new Event('hashchange'))
        await flushPromises()
        expect(document.activeElement?.id).toBe(id)
      }
      expect(JSON.stringify(payload)).toBe(before)
      await pager.findAll('button')[1].trigger('click')
      payload.patientFindings.splice(1)
      await flushPromises()
      expect(wrapper.find('nav[aria-label="Befunderfassung"]').exists()).toBe(false)
      expect(wrapper.find('#finding-esophagus_polyp').exists()).toBe(true)
    } finally {
      wrapper.unmount()
      window.history.replaceState(null, '', previous)
    }
  })

  it('opens video evidence selection for the exact saved finding', async () => {
    hoisted.flowRef.current.currentRuntimeDraft.payload.patientFindings = [
      {
        localId: 'finding_1',
        patientFindingId: 502,
        finding: 'esophagus_polyp',
        classificationChoices: []
      }
    ]
    const wrapper = mountPage()
    await flushPromises()

    const evidenceLink = wrapper.get('#patient-finding-502').getComponent(RouterLinkStub)
    expect(evidenceLink.props('to')).toEqual({
      path: '/reporting/42/frame-selector',
      query: { finding: 502 }
    })
  })

  it('renders template-driven findings and adds a finding to the local draft', async () => {
    const wrapper = mountPage()
    await flushPromises()

    expect(wrapper.text()).toContain('Oesophagus Polyp')
    expect(wrapper.find('#finding-esophagus_polyp').exists()).toBe(true)
    expect(wrapper.get('[data-testid="validation-panel-stub"]').text()).toContain(
      'finding-esophagus_polyp'
    )

    const addButton = requireDefined(
      wrapper.findAll('button').find((button) => button.text().includes('Befund hinzufügen')),
      'the add-finding button'
    )

    await addButton.trigger('click')
    await flushPromises()

    expect(hoisted.flowRef.current.addFinding).toHaveBeenCalledWith({
      findingName: 'esophagus_polyp'
    })
    expect(hoisted.flowRef.current.currentRuntimeDraft.payload.patientFindings).toHaveLength(1)

    vi.advanceTimersByTime(400)
    await flushPromises()

    expect(hoisted.validateRuntime).toHaveBeenCalledWith(
      'report_template_examples',
      '1.0.0',
      'star_upper_gi_main',
      hoisted.flowRef.current.currentRuntimeDraft.payload,
      {
        examinationId: 7,
        patientExaminationId: 42,
        indications: hoisted.flowRef.current.indications
      }
    )
    expect(hoisted.flowRef.current.persistCurrentRuntimeDraft).not.toHaveBeenCalled()
  })

  it.each([
    ['de', 'Ösophaguspolyp', 'Größe', 'Gemessen', 'Länge'],
    ['en', 'Esophageal polyp', 'Size', 'Measured', 'Length']
  ] as const)(
    'prefers canonical %s template concept labels while retaining stable identifiers',
    async (language, finding, classification, choice, descriptor) => {
      hoisted.flowRef.current.selectedReportLanguage = language
      hoisted.fetchExaminationReportingContext.mockResolvedValue({
        reportTemplates: [],
        concepts: {
          finding: [
            { name: 'esophagus_polyp', nameDe: 'Ösophaguspolyp', nameEn: 'Esophageal polyp' }
          ],
          classification: [{ name: 'size_mm', nameDe: 'Größe', nameEn: 'Size' }],
          classificationChoice: [{ name: 'size_mm', nameDe: 'Gemessen', nameEn: 'Measured' }],
          classificationChoiceDescriptor: [
            { name: 'length_mm_descriptor', nameDe: 'Länge', nameEn: 'Length' }
          ],
          intervention: []
        }
      })
      hoisted.flowRef.current.currentRuntimeDraft.payload.patientFindings = [
        {
          localId: 'finding_1',
          finding: 'esophagus_polyp',
          classificationChoices: [
            {
              classification: 'size_mm',
              classificationChoice: 'size_mm',
              descriptors: [
                {
                  classificationChoiceDescriptor: 'length_mm_descriptor',
                  descriptorValue: 0
                }
              ]
            }
          ]
        }
      ]
      const wrapper = mountPage()
      await flushPromises()
      for (const label of [finding, classification, choice, descriptor])
        expect(wrapper.text()).toContain(label)
      expect(wrapper.get('option[value="size_mm"]').text()).toBe(choice)
      expect(hoisted.flowRef.current.currentRuntimeDraft.payload.patientFindings[0]?.finding).toBe(
        'esophagus_polyp'
      )
    }
  )

  it('loads localized interventions from the reporting context and keeps restored selections removable', async () => {
    hoisted.fetchExaminationReportingContext.mockResolvedValue({
      reportTemplates: [],
      concepts: {
        finding: [{ name: 'esophagus_polyp', interventions: ['biopsy'] }],
        intervention: [{ name: 'biopsy', nameDe: 'Biopsie', nameEn: 'Biopsy' }]
      }
    })
    hoisted.flowRef.current.currentRuntimeDraft.payload.patientFindings = [
      {
        localId: 'finding_1',
        finding: 'esophagus_polyp',
        classificationChoices: [],
        interventions: [{ intervention: 'polypectomy' }]
      }
    ]
    const wrapper = mountPage()
    await flushPromises()

    const checkboxes = wrapper.findAll('fieldset input[type="checkbox"]')
    expect(checkboxes).toHaveLength(2)
    expect(wrapper.get('fieldset').text()).toContain('Biopsie')
    expect((checkboxes[1].element as HTMLInputElement).checked).toBe(true)
    await checkboxes[0].setValue(true)
    expect(hoisted.flowRef.current.setFindingIntervention).toHaveBeenCalledWith(
      'finding_1',
      'biopsy',
      true
    )
    await checkboxes[1].setValue(false)
    expect(hoisted.flowRef.current.setFindingIntervention).toHaveBeenCalledWith(
      'finding_1',
      'polypectomy',
      false
    )
  })

  it('keeps catalog-backed finding capture available without terminology', async () => {
    hoisted.templateControls.annotationOnly = true
    hoisted.terminologyStore.activeBundle = null
    hoisted.terminologyStore.activeModuleName = ''
    hoisted.terminologyStore.activeBundleKey = ''
    hoisted.flowRef.current.selectedKbModule = ''
    hoisted.flowRef.current.selectedTemplateName = null
    hoisted.flowRef.current.currentRuntimeDraft.moduleName = ''
    hoisted.flowRef.current.currentRuntimeDraft.templateName = ''

    const wrapper = mountPage()
    await flushPromises()

    expect(wrapper.text()).toContain('Befunderfassung ohne Berichtsvorlage')
    expect(hoisted.findingSelectorsRef.current.ensureCatalogLoaded).toHaveBeenCalledWith(7, undefined)
    expect(wrapper.text()).toContain('Oesophagus Polyp')
    expect(wrapper.find('[data-testid="validation-panel-stub"]').exists()).toBe(false)
    expect(hoisted.validateRuntime).not.toHaveBeenCalled()

    const addButton = requireDefined(
      wrapper.findAll('button').find((button) => button.text().includes('Befund hinzufügen')),
      'the annotation-only add-finding button'
    )
    await addButton.trigger('click')
    expect(hoisted.flowRef.current.addFinding).toHaveBeenCalledWith({
      findingName: 'esophagus_polyp'
    })
  })

  it('consumes a template selected in the reporting shell while remaining mounted', async () => {
    mountPage()
    await flushPromises()
    hoisted.templateControls.selectTemplateByName.mockClear()
    hoisted.flowRef.current.setTemplateSelection.mockClear()

    hoisted.flowRef.current.selectedTemplateName = 'star_upper_gi_follow_up'
    await flushPromises()

    expect(hoisted.templateControls.selectTemplateByName).toHaveBeenCalledWith(
      'star_upper_gi_follow_up'
    )
    expect(hoisted.flowRef.current.setTemplateSelection).not.toHaveBeenCalled()
  })

  it('leaves template and context selection to the reporting shell', async () => {
    const wrapper = mountPage()
    await flushPromises()

    expect(wrapper.find('#findings-template-select').exists()).toBe(false)
    expect(wrapper.find('input[value="report_template_examples"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Templates für Untersuchung laden')
  })

  it('updates classification values on the local draft and validates them', async () => {
    hoisted.flowRef.current.currentRuntimeDraft.payload.patientFindings = [
      {
        localId: 'finding_1',
        finding: 'esophagus_polyp',
        classificationChoices: []
      }
    ]

    const wrapper = mountPage()
    await flushPromises()

    const selects = wrapper.findAll('.runtime-finding-instance select')
    expect(selects.length).toBeGreaterThan(0)

    await selects[0].setValue('size_mm')
    await flushPromises()

    expect(hoisted.flowRef.current.updateClassificationValue).toHaveBeenCalledWith({
      findingLocalId: 'finding_1',
      classificationName: 'size_mm',
      classificationChoice: 'size_mm',
      descriptors: []
    })

    vi.advanceTimersByTime(400)
    await flushPromises()

    expect(hoisted.validateRuntime).toHaveBeenCalledWith(
      'report_template_examples',
      '1.0.0',
      'star_upper_gi_main',
      hoisted.flowRef.current.currentRuntimeDraft.payload,
      {
        examinationId: 7,
        patientExaminationId: 42,
        indications: hoisted.flowRef.current.indications
      }
    )
    // Validation must leave persistence to the store-owned autosave lifecycle.
    expect(hoisted.flowRef.current.persistCurrentRuntimeDraft).not.toHaveBeenCalled()
  })

  it('shows classification validation failures at the affected finding and clears resolved feedback', async () => {
    hoisted.flowRef.current.currentRuntimeDraft.payload.patientFindings = [
      {
        localId: 'finding_1',
        finding: 'esophagus_polyp',
        classificationChoices: [
          {
            classification: 'size_mm',
            classificationChoice: 'size_mm',
            descriptors: []
          }
        ]
      }
    ]
    hoisted.flowRef.current.currentRuntimeDraft.payload.patientFindings.push({
      localId: 'finding_2',
      finding: 'esophagus_polyp',
      classificationChoices: []
    })
    const result: ReportTemplateRuntimeValidationResult = {
      templateName: 'star_upper_gi_main',
      ok: false,
      evaluatedFindingsCount: 1,
      findingsValidators: [],
      examinationValidators: [],
      interventionValidators: [],
      unitValidators: [],
      issues: [],
      classificationValidators: [
        {
          name: 'size_required',
          finding: ' Esophagus-Polyp ',
          classification: 'size_mm',
          ok: false,
          operator: 'exists',
          precedence: 'required',
          matchedOccurrences: 1,
          triggeredOccurrences: 1,
          hint: {},
          issues: [
            {
              code: 'missing_data_requirement',
              level: 'warning',
              message: 'Polyp size must be recorded.'
            }
          ]
        },
        {
          name: 'lst_required',
          finding: 'esophagus_polyp',
          classification: 'lst',
          ok: false,
          operator: 'exists',
          precedence: 'required',
          matchedOccurrences: 1,
          triggeredOccurrences: 1,
          hint: {},
          issues: []
        },
        {
          name: 'other_finding',
          finding: 'colon_polyp',
          classification: 'size_mm',
          ok: false,
          operator: 'exists',
          precedence: 'required',
          matchedOccurrences: 1,
          triggeredOccurrences: 1,
          hint: {},
          issues: [{ code: 'invalid', level: 'error', message: 'Unrelated finding issue.' }]
        }
      ]
    }
    hoisted.validateRuntime.mockResolvedValue(result)
    const wrapper = mountPage()
    await flushPromises()
    vi.advanceTimersByTime(400)
    await flushPromises()

    const finding = wrapper.get('#finding-esophagus_polyp')
    const instances = finding.findAll('.runtime-finding-instance')
    expect(instances).toHaveLength(2)
    expect(instances[0].text()).toContain('Oesophagus Polyp 1')
    expect(instances[1].text()).toContain('Oesophagus Polyp 2')
    expect(finding.text()).not.toContain('finding_1')
    const hints = finding.get('details')
    expect(hints.attributes('open')).toBeUndefined()
    expect(hints.get('summary').text()).toContain('Prüfhinweise (2)')
    expect(
      instances[1].element.compareDocumentPosition(hints.element) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(finding.text()).toContain('Polyp size must be recorded.')
    expect(finding.text()).toContain('Klassifikation "LST" prüfen.')
    expect(finding.text()).not.toContain('Unrelated finding issue.')

    hoisted.validateRuntime.mockResolvedValue({ ...result, ok: true, classificationValidators: [] })
    await requireDefined(
      wrapper.findAll('button').find((button) => button.text() === 'Bericht prüfen'),
      'validation button'
    ).trigger('click')
    await flushPromises()
    expect(finding.text()).not.toContain('Polyp size must be recorded.')
    expect(instances[0].get('select').classes()).not.toContain('is-invalid')
    expect(instances[1].get('select').classes()).toContain('is-invalid')
    expect(instances[1].text()).toContain('Bitte wählen Sie eine Angabe aus.')
    expect(finding.text()).not.toContain('Klassifikation "LST" prüfen.')
  })

  it('revalidates when indication selections change without editing findings', async () => {
    mountPage()
    await flushPromises()
    vi.advanceTimersByTime(400)
    await flushPromises()
    hoisted.validateRuntime.mockClear()
    hoisted.flowRef.current.indications = [{ examinationIndicationId: 8, indicationChoiceId: null }]
    await flushPromises()
    vi.advanceTimersByTime(400)
    await flushPromises()
    expect(hoisted.validateRuntime).toHaveBeenCalledWith(
      'report_template_examples',
      '1.0.0',
      'star_upper_gi_main',
      hoisted.flowRef.current.currentRuntimeDraft.payload,
      {
        examinationId: 7,
        patientExaminationId: 42,
        indications: [{ examinationIndicationId: 8, indicationChoiceId: null }]
      }
    )
  })

  it('offers only allowed choices and applies one only after an explicit click and confirmation', async () => {
    const flow = hoisted.flowRef.current
    flow.currentRuntimeDraft.payload.patientFindings = [
      { localId: 'finding_1', finding: 'esophagus_polyp', classificationChoices: [] }
    ]
    const review = vi.fn<(id: string, finding: string, classification: string, choice: string, apply?: () => void) => void>()
    const wrapper = mountPage(undefined, review)
    await flushPromises()
    const chips = wrapper.findAll('[data-testid="classification-suggestion"]')
    expect(chips).toHaveLength(1)
    expect(chips[0].text()).toContain('KI-Entwurf')
    await chips[0].trigger('click')
    expect(flow.updateClassificationValue).not.toHaveBeenCalled()
    expect(review).toHaveBeenCalledWith('finding_1', 'esophagus_polyp', 'size_mm', 'size_mm', expect.any(Function))
    requireDefined(review.mock.calls[0][4], 'confirmation callback')()
    await flushPromises()
    expect(flow.updateClassificationValue).toHaveBeenCalledOnce()
    expect(wrapper.find('[data-testid="classification-suggestion"]').exists()).toBe(false)
    await wrapper.findAll('.runtime-finding-instance select')[0].setValue('')
    expect(review).toHaveBeenLastCalledWith('finding_1', 'esophagus_polyp', 'size_mm', '')
  })

  it('renders and records numeric descriptors supplied by the compiled template', async () => {
    hoisted.flowRef.current.currentRuntimeDraft.payload.patientFindings = [
      {
        localId: 'finding_1',
        finding: 'esophagus_polyp',
        classificationChoices: []
      }
    ]

    const wrapper = mountPage()
    await flushPromises()

    expect(wrapper.find('[data-concept-kind="descriptor"]').exists()).toBe(false)
    await wrapper.findAll('.runtime-finding-instance select')[0].setValue('size_mm')
    await flushPromises()

    const descriptorInput = wrapper.get('input[type="number"]')
    const finding = wrapper.get('#finding-esophagus_polyp[data-concept-kind="finding"]')
    const classification = finding.get('[data-concept-kind="classification"]')
    expect(classification.get('select').attributes('data-concept-kind')).toBe(
      'classification_choice'
    )
    expect(
      classification.get('[data-concept-kind="descriptor"]').find('input[type="number"]').exists()
    ).toBe(true)
    await descriptorInput.setValue('12')
    await flushPromises()

    expect(hoisted.flowRef.current.updateClassificationValue).toHaveBeenLastCalledWith({
      findingLocalId: 'finding_1',
      classificationName: 'size_mm',
      classificationChoice: 'size_mm',
      descriptors: [
        {
          localId: undefined,
          classificationChoiceDescriptor: 'length_mm_descriptor',
          descriptorValue: 12
        }
      ]
    })
  })

  it('renders and records text descriptors supplied by the compiled template', async () => {
    hoisted.flowRef.current.currentRuntimeDraft.payload.patientFindings = [
      {
        localId: 'finding_1',
        finding: 'esophagus_polyp',
        classificationChoices: []
      }
    ]

    const wrapper = mountPage()
    await flushPromises()

    await wrapper.findAll('.runtime-finding-instance select')[2].setValue('medication_administration_time_recorded')
    await flushPromises()

    const descriptorInput = wrapper.get('.runtime-finding-instance input[type="text"]')
    await descriptorInput.setValue('10:30')
    await flushPromises()

    expect(hoisted.flowRef.current.updateClassificationValue).toHaveBeenLastCalledWith({
      findingLocalId: 'finding_1',
      classificationName: 'medication_administration_time',
      classificationChoice: 'medication_administration_time_recorded',
      descriptors: [
        {
          localId: undefined,
          classificationChoiceDescriptor: 'medication_administration_time_value',
          descriptorValue: '10:30'
        }
      ]
    })
  })

  it('loads catalog rows for the active examination before allowing finding capture', async () => {
    const ensureCatalogLoaded = vi.fn().mockResolvedValue([
      {
        id: 11,
        name: 'esophagus_polyp',
        displayName: 'Oesophagus Polyp',
        descriptions: '',
        examinations: ['gastroscopy'],
        classifications: [],
        locationClassifications: [],
        morphologyClassifications: [],
        FindingClassifications: [],
        findingTypes: [],
        findingInterventions: []
      }
    ])
    const legacyCatalog = buildFindingSelectors()
    legacyCatalog.ensureCatalogLoaded = ensureCatalogLoaded

    hoisted.findingSelectorsRef.current = legacyCatalog
    hoisted.findingSelectorsRef.current.catalogFindings = computed(() => [
      {
        id: 11,
        name: 'esophagus_polyp',
        displayName: 'Oesophagus Polyp',
        descriptions: '',
        examinations: ['gastroscopy'],
        classifications: [],
        locationClassifications: [],
        morphologyClassifications: [],
        FindingClassifications: [],
        findingTypes: [],
        findingInterventions: []
      }
    ])
    hoisted.flowRef.current.selectedExaminationId = 7

    const wrapper = mountPage()
    await flushPromises()

    expect(ensureCatalogLoaded).toHaveBeenCalledWith(7, {
      moduleName: 'report_template_examples',
      moduleVersion: '1.0.0',
      patientExaminationId: 42
    })
    expect(wrapper.text()).toContain('Oesophagus Polyp')
  })

  it('reloads the findings catalogue when switching cases on the same page', async () => {
    const wrapper = mountPage()
    await flushPromises()
    hoisted.flowRef.current.patientExaminationId = 43
    await flushPromises()
    expect(hoisted.findingSelectorsRef.current.ensureCatalogLoaded).toHaveBeenLastCalledWith(7, {
      moduleName: 'report_template_examples',
      moduleVersion: '1.0.0',
      patientExaminationId: 43
    })
    wrapper.unmount()
  })

  it('loads colonoscopy findings and templates when only the canonical name is persisted', async () => {
    hoisted.flowRef.current.selectedExaminationId = null
    hoisted.flowRef.current.currentRuntimeDraft.payload.examination = 'colonoscopy'
    hoisted.examinationStore.exams = [{ id: 12, name: 'colonoscopy', displayName: 'Koloskopie' }]
    hoisted.examinationStore.examinationsDropdown = [
      { id: 12, name: 'colonoscopy', displayName: 'Koloskopie' }
    ]

    const wrapper = mountPage()
    await flushPromises()

    expect(wrapper.text()).not.toContain('Bitte zuerst das Fall-Setup abschließen')
    expect(hoisted.findingSelectorsRef.current.ensureCatalogLoaded).toHaveBeenCalledWith(12, {
      moduleName: 'report_template_examples',
      moduleVersion: '1.0.0',
      patientExaminationId: 42
    })
    expect(hoisted.fetchExaminationReportingContext).toHaveBeenCalledWith(
      'report_template_examples',
      '1.0.0',
      'colonoscopy'
    )
  })
})
