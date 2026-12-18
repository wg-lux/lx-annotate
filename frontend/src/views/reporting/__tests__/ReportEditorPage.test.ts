import { flushPromises, mount } from '@vue/test-utils'
import { reactive, ref } from 'vue'
import { reportAiTargetKey } from '../reportBuilderContext'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useStudyVocabularyStore } from '@/stores/studyVocabularyStore'

import MedicalBlock from '@/components/AssistedReporting/MedicalBlock.vue'
import ReportEditorPage from '../ReportEditorPage.vue'
import IndicationsEditor from '@/components/Reporting/IndicationsEditor.vue'
import type { ReportTemplateSectionDraft } from '@/types/reportTemplate'
import type { SaveReportSubmissionRequest } from '@/types/api/reportSubmission'

function requireDefined<T>(value: T | undefined, description: string): T {
  if (value === undefined) throw new Error(`Expected ${description}.`)
  return value
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((nextResolve) => {
    resolve = nextResolve
  })
  return { promise, resolve }
}

const hoisted = vi.hoisted(() => {
  let flowFixture: ReturnType<typeof buildFlowStore> | undefined
  const sectionKind: { current: 'findings' | 'medications' } = { current: 'findings' }
  return {
    flowRef: {
      get current(): ReturnType<typeof buildFlowStore> {
        if (flowFixture === undefined) {
          throw new Error('Reporting flow fixture was not initialized.')
        }
        return flowFixture
      },
      set current(value: ReturnType<typeof buildFlowStore>) {
        flowFixture = value
      }
    },
    debugRef: { current: false },
    sectionKind,
    sectionFields: {
      current: [] as Array<{
        key: string
        required: boolean
        label: string | null
        source: 'patient' | 'patient_examination' | 'history' | null
      }>
    },
    axiosApi: {
      get: vi.fn(),
      post: vi.fn<
        (url: string, payload: SaveReportSubmissionRequest) => Promise<{ data: unknown }>
      >()
    },
    templateControls: {
      setModuleName: vi.fn(),
      setRequestContext: vi.fn(),
      applyTemplateOptions: vi.fn(),
      selectTemplateByName: vi.fn(),
      fetchTemplatesByExamination: vi.fn().mockResolvedValue([])
    },
    knowledgeBaseGraphApi: {
      fetchExaminationReportingContext: vi.fn()
    },
    terminologyStore: {
      activeBundle: {
        moduleName: 'report_template_examples',
        version: '1.0.0'
      },
      activeModuleName: 'report_template_examples',
      activeBundleKey: 'report_template_examples@@1.0.0'
    },
    examinationStore: {
      exams: [{ id: 9, name: 'gastroscopy', displayName: 'Gastroskopie' }],
      examinationsDropdown: [{ id: 9, name: 'gastroscopy', displayName: 'Gastroskopie' }],
      fetchExaminations: vi.fn().mockResolvedValue(undefined)
    },
    hash: '',
    router: { go: vi.fn() }
  }
})

vi.mock('vue-router', () => ({
  RouterLink: {
    template: '<a><slot /></a>'
  },
  useRoute: () => ({
    hash: hoisted.hash,
    params: {
      patient_examination_id: '42'
    }
  }),
  useRouter: () => hoisted.router
}))

vi.mock('@/composables/useDebug', () => ({
  useDebug: () => ({
    isDebug: hoisted.debugRef.current
  })
}))

vi.mock('@/api/axiosInstance', () => ({
  default: hoisted.axiosApi,
  dtypesApi: (path: string) => path,
  r: (path: string) => path,
  silentRequestConfig: (config: object = {}) => config
}))

vi.mock('@/api/knowledgeBaseGraphApi', () => ({
  fetchExaminationReportingContext: hoisted.knowledgeBaseGraphApi.fetchExaminationReportingContext
}))

vi.mock('@/stores/reportingFlowStore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/stores/reportingFlowStore')>()),
  useReportingFlowStore: () => hoisted.flowRef.current
}))

vi.mock('@/stores/terminologyStore', () => ({
  useTerminologyStore: () => hoisted.terminologyStore
}))

vi.mock('@/stores/patientStore', () => ({
  usePatientStore: () => ({
    patients: [{ id: 7 }],
    getPatientById: (id: number) =>
      id === 7
        ? {
            id: 7,
            firstName: 'Jane',
            lastName: 'Doe',
            dob: '1980-01-01',
            gender: 'unknown'
          }
        : null,
    fetchPatients: vi.fn().mockResolvedValue(undefined)
  })
}))

vi.mock('@/stores/examinationStore', () => ({
  useExaminationStore: () => hoisted.examinationStore
}))

vi.mock('@/composables/reporting/useReportTemplates', () => ({
  useReportTemplates: () => ({
    moduleName: ref('report_template_examples'),
    selectedTemplateName: ref('star_upper_gi_main'),
    templateOptions: ref([{ name: 'star_upper_gi_main', examination: 'gastroscopy' }]),
    selectedTemplate: ref({
      name: 'star_upper_gi_main',
      examination: 'gastroscopy',
      identity: {
        moduleName: 'report_template_examples',
        knowledgeBaseVersion: '1.0.0',
        templateVersion: '1',
        templateHash: 'hash-1',
        lifecycleStatus: 'published',
        readiness: null
      },
      reportSections: [],
      validators: {
        examinationValidators: [],
        findingsValidators: []
      }
    }),
    sectionBlocks: ref([
      {
        name: 'examination_baseline',
        position: 0,
        title: 'Examination Baseline',
        subtitle: 'Initial findings',
        sectionKind: hoisted.sectionKind.current,
        fields: hoisted.sectionFields.current,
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
                          numericMin: 0,
                          numericMax: 100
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
    ]),
    loading: ref(false),
    errorMessage: ref(null),
    applyTemplateOptions: hoisted.templateControls.applyTemplateOptions,
    selectTemplateByName: hoisted.templateControls.selectTemplateByName,
    setModuleName: hoisted.templateControls.setModuleName,
    setRequestContext: hoisted.templateControls.setRequestContext
  })
}))

function buildFlowStore() {
  const templateSectionDrafts: Record<string, ReportTemplateSectionDraft> = {
    examination_baseline: {
      note: 'Visible note',
      includePatientData: false,
      includeExaminationData: false
    }
  }
  const initialSelectedExaminationId = (): number | null => 9
  const flow = reactive({
    patientExaminationId: 42,
    selectedPatientId: 7,
    selectedExaminationId: initialSelectedExaminationId(),
    selectedKbModule: 'report_template_examples',
    selectedReportLanguage: 'de',
    selectedReportVerbosity: 'standard',
    selectedTemplateName: 'star_upper_gi_main',
    activeReportId: null as number | null,
    reportTextMode: 'generated',
    renderedReportText: '',
    reportAiModel: null as string | null,
    indications: [{ examinationIndicationId: null, indicationChoiceId: null }] as Array<{
      examinationIndicationId: number | null
      indicationChoiceId: number | null
    }>,
    templateSectionDrafts,
    currentRuntimeDraft: {
      draftId: 'draft_42',
      patientExaminationId: 42,
      moduleName: 'report_template_examples',
      templateName: 'star_upper_gi_main',
      templateIdentity: {
        moduleName: 'report_template_examples',
        knowledgeBaseVersion: '1.0.0',
        templateVersion: '1',
        templateHash: 'hash-1',
        lifecycleStatus: 'published',
        readiness: null
      },
      verificationStatus: 'verified' as const,
      hydratedFrom: 'draft_api',
      updatedAt: '2026-03-19T15:00:00.000Z',
      payload: {
        patient: 'patient_7',
        examiners: ['dr_house'],
        examination: 'gastroscopy',
        knowledgeBaseModule: 'report_template_examples',
        knowledgeBaseVersion: '1.0.0',
        patientInterventions: undefined as string[] | undefined,
        patientFindings: [
          {
            localId: 'finding_1',
            finding: 'esophagus_polyp',
            interventions: [] as Array<{ intervention: string; localId?: string }>,
            classificationChoices: [
              {
                localId: 'classification_1',
                classification: 'size_mm',
                classificationChoice: 'size_mm',
                descriptors: [
                  {
                    localId: 'descriptor_1',
                    classificationChoiceDescriptor: 'length_mm_descriptor',
                    descriptorValue: 12
                  }
                ]
              }
            ]
          }
        ]
      }
    },
    draftPersistenceStatus: 'saved',
    draftPersistenceError: null as string | null,
    draftConflict: null as {
      patientExaminationId: number
      expectedRevision: number
      currentRevision: number
      updatedAt: string | null
    } | null,
    lastPersistedDraftAt: '2026-03-19T15:01:00.000Z',
    savingFinalReport: false,
    mediaPreload: {
      availableMedia: [{ id: 12, patientExaminationId: 42, mediaType: 'pdf', documentType: 'histology_draft' }]
    },
    patchLookupSnapshot: vi.fn(),
    setPatientInterventions(names: string[]) {
      flow.currentRuntimeDraft.payload.patientInterventions = names
    },
    setTemplateSelection: vi.fn(),
    setReportLanguage: vi.fn((language: 'de' | 'en') => {
      flow.selectedReportLanguage = language
    }),
    clearTemplateSectionDrafts: vi.fn(),
    setTemplateSectionDraft: vi.fn(
      (sectionName: string, patch: Partial<ReportTemplateSectionDraft>) => {
        flow.templateSectionDrafts[sectionName] = {
          ...flow.templateSectionDrafts[sectionName],
          ...patch
        }
      }
    ),
    updateIndicationRow: vi.fn(),
    addIndicationRow: vi.fn(),
    removeIndicationRow: vi.fn(),
    setActiveReportId: vi.fn((id: number | null) => {
      flow.activeReportId = id
    }),
    setRenderedReportText: vi.fn((text: string, mode: 'generated' | 'manual', model: string | null = null) => {
      flow.reportAiModel = model
      flow.renderedReportText = text
      flow.reportTextMode = mode
    }),
    setSavingFinalReport: vi.fn((value: boolean) => {
      flow.savingFinalReport = value
    }),
    discardConflictedLocalDraft: vi.fn(() => false)
  })

  return flow
}

function buildFlowStoreWithMissingRequiredClassification() {
  const flow = buildFlowStore()
  flow.currentRuntimeDraft.payload.patientFindings = [
    {
      localId: 'finding_1',
      finding: 'esophagus_polyp',
      interventions: [],
      classificationChoices: []
    }
  ]
  return flow
}

function mountPage(target = ref<HTMLElement | null>(null)) {
  return mount(ReportEditorPage, {
    global: {
      provide: { [reportAiTargetKey as symbol]: target },
      stubs: {
        MedicalBlock: {
          template: '<div><slot /></div>'
        },
        ReportArtifactsPanel: true
      }
    }
  })
}

const historyRow = {
  id: 88,
  patientExaminationId: 42,
  status: 'draft',
  version: 2,
  templateName: 'star_upper_gi_main',
  knowledgeBaseModule: 'report_template_examples',
  knowledgeBaseVersion: '1.0.0',
  templateVersion: '1',
  templateHash: 'hash-1'
}

function serveHistory(row: object, detail?: object) {
  const defaultGet = hoisted.axiosApi.get.getMockImplementation()
  hoisted.axiosApi.get.mockImplementation((url: string, ...args: unknown[]) => {
    if (url === 'patient-examination-reports/?patient_examination_id=42') {
      return Promise.resolve({ data: Array.isArray(row) ? row : [row] })
    }
    if (url === 'patient-examination-reports/88') return Promise.resolve({ data: detail })
    return defaultGet?.(url, ...args) as unknown
  })
}

describe('ReportEditorPage draft-driven workflow', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useStudyVocabularyStore().$patch({
      groups: [{
        group: 'gender',
        options: [{ value: 'unknown', de: 'Unbekannt', en: 'Unknown', selectable: true, aliases: ['u'] }]
      }, {
        group: 'document_type',
        options: [{ value: 'histology_draft', de: 'Histologie-Entwurf', en: 'Draft histology', selectable: true, aliases: [] }]
      }]
    })
    hoisted.hash = ''
    hoisted.debugRef.current = false
    hoisted.sectionFields.current = []
    hoisted.sectionKind.current = 'findings'
    hoisted.flowRef.current = buildFlowStore()
    hoisted.router.go.mockReset()
    hoisted.templateControls.selectTemplateByName.mockResolvedValue({
      name: 'star_upper_gi_main'
    })
    hoisted.terminologyStore.activeBundle = {
      moduleName: 'report_template_examples',
      version: '1.0.0'
    }
    hoisted.terminologyStore.activeModuleName = 'report_template_examples'
    hoisted.terminologyStore.activeBundleKey = 'report_template_examples@@1.0.0'
    hoisted.examinationStore.exams = [{ id: 9, name: 'gastroscopy', displayName: 'Gastroskopie' }]
    hoisted.examinationStore.examinationsDropdown = [
      { id: 9, name: 'gastroscopy', displayName: 'Gastroskopie' }
    ]
    hoisted.knowledgeBaseGraphApi.fetchExaminationReportingContext.mockImplementation(
      (_moduleName: string, _version: string, examinationName: string) => ({
        concepts: {
          moduleName: 'report_template_examples',
          examination: [
            {
              name: examinationName,
              nameDe: examinationName === 'colonoscopy' ? 'Koloskopie' : 'Gastroskopie',
              nameEn: examinationName === 'colonoscopy' ? 'Colonoscopy' : 'Gastroscopy',
              tags: []
            }
          ],
          finding: [
            {
              name: 'esophagus_polyp',
              nameDe: 'Ösophaguspolyp',
              nameEn: 'Esophageal polyp',
              tags: []
            }
          ],
          intervention: [{ name: 'sample', nameDe: 'Biopsie', nameEn: 'Biopsy', tags: [] }],
          classification: [{ name: 'size_mm', nameDe: 'Größe', nameEn: 'Size', tags: [] }],
          classificationChoice: [
            { name: 'size_mm', nameDe: 'Millimeter', nameEn: 'Millimetres', tags: [] }
          ],
          classificationChoiceDescriptor: [
            {
              name: 'length_mm_descriptor',
              nameDe: 'Größe',
              nameEn: 'Size',
              unit: 'millimeter',
              tags: []
            }
          ],
          unit: [{ name: 'millimeter', abbreviation: 'mm', tags: [] }]
        },
        reportTemplates: []
      })
    )
    hoisted.axiosApi.get.mockImplementation((url: string) => {
      if (url === 'patient-examination-reports/source-documents?patient_examination_id=42') {
        return Promise.resolve({ data: [12, 15, 19] })
      }
      if (url === 'patient-examinations/42/') {
        return Promise.resolve({
          data: {
            id: 42,
            examination: { id: 9, name: 'gastroscopy' },
            patient: { id: 7 },
            knowledge_base_module: 'report_template_examples',
            knowledge_base_version: '1.0.0'
          }
        })
      }
      if (url === 'patient-examination-reports/?patient_examination_id=42') {
        return Promise.resolve({ data: [] })
      }
      if (url === 'examinations/9/') {
        return Promise.resolve({ data: { id: 9, name: 'gastroscopy' } })
      }
      if (url === 'examinations/9/findings/') {
        return Promise.resolve({
          data: [
            {
              id: 1,
              name: 'esophagus_polyp',
              name_de: 'Ösophaguspolyp',
              location_classifications: [],
              morphology_classifications: [],
              classifications: [
                {
                  id: 2,
                  name: 'size_mm',
                  name_de: 'Größe',
                  required: true,
                  classification_types: [],
                  choices: [{ id: 3, name: 'size_mm', name_de: 'Millimeter' }]
                }
              ]
            }
          ]
        })
      }
      return Promise.resolve({ data: [] })
    })
    hoisted.axiosApi.post.mockResolvedValue({
      data: {
        report: { id: 88, patientExaminationId: 42, status: 'draft', version: 1 },
        created: true,
        warnings: [],
        historyContext: null,
        persistedArtifacts: null
      }
    })
  })

  it('targets the requested report section and expands a collapsed block on navigation', async () => {
    hoisted.hash = '#report-section-examination_baseline'
    const wrapper = mountPage()
    await flushPromises()
    expect(wrapper.get(hoisted.hash).attributes('focus-requested')).toBe('true')
    const block = mount(MedicalBlock, { attachTo: document.body })
    try {
      expect(block.get('.collapse').isVisible()).toBe(false)
      await block.setProps({ focusRequested: true })
      await flushPromises()
      expect(block.get('.collapse').isVisible()).toBe(true)
      expect(document.activeElement).toBe(block.element)
    } finally {
      block.unmount()
      wrapper.unmount()
    }
  })

  it('keeps the AI toolbar beside the fixed-row editor on remount', async () => {
    const target = ref<HTMLElement | null>(null)
    for (const text of ['Draft', 'Paragraph\n'.repeat(100)]) {
      hoisted.flowRef.current.setRenderedReportText(text, 'manual')
      const wrapper = mountPage(target)
      await flushPromises()
      const editor = wrapper.get<HTMLTextAreaElement>('#report-rendered-text')
      expect(editor.element.value).toBe(text)
      expect(editor.element.rows).toBe(14)
      expect(wrapper.get<HTMLTextAreaElement>('.report-section-note').element.rows).toBe(4)
      expect(target.value).toBe(wrapper.get('.report-ai-actions').element)
      expect(target.value?.nextElementSibling).toBe(editor.element)
      wrapper.unmount()
      expect(target.value).toBeNull()
    }
  })

  it('records an intervention without inventing a finding and supports explicit clearing', async () => {
    const flow = hoisted.flowRef.current
    flow.currentRuntimeDraft.payload.patientFindings = []
    const defaultGet = hoisted.axiosApi.get.getMockImplementation()
    hoisted.axiosApi.get.mockImplementation((url: string, ...args: unknown[]) => {
      if (url === 'examinations/9/interventions/')
        return Promise.resolve({
          data: [{ name: 'sample', nameDe: 'Biopsie', findings: ['esophagus_polyp'] }]
        })
      return defaultGet?.(url, ...args) as unknown
    })
    const wrapper = mountPage()
    await flushPromises()
    const checkbox = wrapper.get('input[value="sample"]')
    await checkbox.setValue(true)
    const save = requireDefined(
      wrapper.findAll('button').find((button) => button.text().includes('Entwurf speichern')),
      'save draft'
    )
    await save.trigger('click')
    await flushPromises()
    const submission = hoisted.axiosApi.post.mock.calls[0][1]
    expect(submission.patientInterventions).toEqual(['sample'])
    expect(submission.renderedText).toContain('Biopsie')
    expect(submission.findings).toEqual([])
    await checkbox.setValue(false)
    expect(flow.currentRuntimeDraft.payload.patientInterventions).toEqual([])
  })

  it('submits repeated finding identities, intervention timing and only the selected source PDFs', async () => {
    const findings = hoisted.flowRef.current.currentRuntimeDraft.payload.patientFindings
    const instanceIds = [
      '5342fb04-7665-463f-8dda-a6a1a80fd110',
      'e7b2c4f7-d273-472d-8809-65a31a82bcf9'
    ]
    const intervention = { intervention: 'biopsy', date: '2026-04-22', timeStart: '09:33:00' }
    findings.splice(
      0,
      1,
      ...instanceIds.map((id, i) => ({
        ...findings[0],
        localId: id,
        patientFindingId: 11 + i,
        interventions: [intervention]
      }))
    )
    const wrapper = mountPage()
    await flushPromises()
    expect(hoisted.axiosApi.get).toHaveBeenCalledWith(
      'patient-examination-reports/?patient_examination_id=42',
      { params: { only_mine: true } }
    )
    await wrapper.get('fieldset button').trigger('click')
    await flushPromises()
    expect(wrapper.get('fieldset').text()).toContain('Histologie-Entwurf · Dokument 12')
    for (const id of [12, 19])
      await wrapper.get(`fieldset input[value="${String(id)}"]`).setValue(true)
    await requireDefined(
      wrapper.findAll('button').find((button) => button.text().includes('Entwurf speichern')),
      'draft save'
    ).trigger('click')
    await flushPromises()

    const payload = hoisted.axiosApi.post.mock.calls[0][1]
    expect(payload.sourceDocumentIds).toEqual([12, 19])
    expect(
      payload.findings.map(({ patientFindingId, instanceId }) => [patientFindingId, instanceId])
    ).toEqual([
      [11, instanceIds[0]],
      [12, instanceIds[1]]
    ])
    expect(payload.findings[0].interventions).toEqual([intervention])
    expect(payload.patientInterventions).toEqual(['biopsy'])
  })

  it('renders live section preview from the current runtime draft and saves draft findings', async () => {
    hoisted.flowRef.current.currentRuntimeDraft.payload.patientFindings[0].interventions = [
      { intervention: 'biopsy', localId: 'biopsy_occurrence' }
    ]
    const wrapper = mountPage()
    await flushPromises()

    expect(wrapper.text()).toContain('Jane Doe · Unbekannt')
    expect(wrapper.text()).toContain('Ösophaguspolyp: Größe: Millimeter (Größe: 12 mm)')
    expect(wrapper.find('.report-preview-meta').text()).not.toContain('Bericht-ID')
    expect(wrapper.get('.report-technical-details').attributes('open')).toBeUndefined()
    expect(wrapper.find('textarea').element.value).toBe('Visible note')
    expect(wrapper.text()).toContain('Vollständigkeitsübersicht')
    expect(wrapper.text()).toContain('1 von 1 Abschnitten vollständig')
    expect(wrapper.text()).toContain(
      'Keine fehlenden Pflichtbefunde oder Pflicht-Klassifikationen im aktuellen Entwurf.'
    )

    const buttons = wrapper.findAll('button')
    const draftSaveButton = requireDefined(
      buttons.find((button) => button.text().includes('Entwurf speichern')),
      'the draft-save button'
    )

    await draftSaveButton.trigger('click')
    await flushPromises()

    const saveCall = hoisted.axiosApi.post.mock.calls[0]
    expect(saveCall[0]).toBe('patient-examination-reports/save-submission')
    const savePayload = saveCall[1]
    expect(savePayload.patientData.patientGender).toBe('unknown')
    expect(savePayload.patientExaminationId).toBe(42)
    expect(savePayload.templateName).toBe('star_upper_gi_main')
    expect(savePayload.knowledgeBaseModule).toBe('report_template_examples')
    expect(savePayload.knowledgeBaseVersion).toBe('1.0.0')
    expect(savePayload.templateVersion).toBe('1')
    expect(savePayload.templateHash).toBe('hash-1')
    expect(savePayload.findings).toEqual([
      {
        finding: 'esophagus_polyp',
        classifications: [
          {
            classification: 'size_mm',
            classificationChoice: 'size_mm',
            numericalDescriptors: {
              length_mm_descriptor: { min: 0, max: 100, mean: 50, value: 12 }
            }
          }
        ],
        interventions: [{ intervention: 'biopsy' }]
      }
    ])
    expect(savePayload.editorPayload).toMatchObject({ reportLanguage: 'de' })
    expect(savePayload.renderedText).toContain('Ösophaguspolyp: Größe: Millimeter')
    expect(savePayload.renderedText).toContain('Intervention: biopsy')
    expect(wrapper.find('[data-testid="documentation-created"]').exists()).toBe(false)
    expect(wrapper.find('[data-concept-kind="examination"]').exists()).toBe(true)
    expect(wrapper.find('[data-concept-kind="finding"]').exists()).toBe(true)
    expect(wrapper.find('[data-concept-kind="classification"]').exists()).toBe(true)
  })

  it('includes selected indications and medication findings outside template sections in report text', async () => {
    const flow = hoisted.flowRef.current
    flow.indications = [{ examinationIndicationId: 7, indicationChoiceId: 88 }]
    flow.currentRuntimeDraft.payload.patientFindings.push({
      localId: 'medication-1',
      finding: 'medication_administration',
      classificationChoices: [],
      interventions: []
    })
    const defaultGet = hoisted.axiosApi.get.getMockImplementation()
    hoisted.axiosApi.get.mockImplementation((url: string, ...args: unknown[]) => {
      if (url === 'examinations/9/indications/')
        return Promise.resolve({
          data: {
            examination_indications: [{ id: 7, name_de: 'Vorsorge' }],
            indication_choices: [{ id: 88, examination_indication_id: 7, name_de: 'Routine' }]
          }
        })
      return defaultGet?.(url, ...args) as unknown
    })
    const wrapper = mountPage()
    await flushPromises()
    const save = requireDefined(
      wrapper.findAll('button').find((button) => button.text().includes('Entwurf speichern')),
      'save draft'
    )
    await save.trigger('click')
    await flushPromises()
    const submission = hoisted.axiosApi.post.mock.calls[0][1]
    expect(submission.renderedText).toContain('## Indikationen')
    expect(submission.renderedText).toContain('Vorsorge: Routine')
    expect(submission.renderedText).toContain('Ösophaguspolyp')
    expect(submission.renderedText).toContain('## Weitere Befunde')
    expect(submission.renderedText).toContain('medication_administration')
    expect(submission.indications).toEqual([{ examinationIndicationId: 7, indicationChoiceId: 88 }])
    expect(submission.findings).toContainEqual({
      finding: 'medication_administration',
      classifications: [],
      interventions: []
    })
  })

  it('places indications in the template section that declares the indication field', async () => {
    hoisted.sectionFields.current = [
      {
        key: 'indication',
        label: 'Untersuchungsindikation',
        required: true,
        source: 'patient_examination'
      }
    ]
    hoisted.flowRef.current.indications = [{ examinationIndicationId: 7, indicationChoiceId: 88 }]
    const defaultGet = hoisted.axiosApi.get.getMockImplementation()
    hoisted.axiosApi.get.mockImplementation((url: string, ...args: unknown[]) => {
      if (url === 'examinations/9/indications/')
        return Promise.resolve({
          data: {
            examination_indications: [{ id: 7, name_de: 'Vorsorge' }],
            indication_choices: [{ id: 88, examination_indication_id: 7, name_de: 'Routine' }]
          }
        })
      return defaultGet?.(url, ...args) as unknown
    })
    const wrapper = mountPage()
    await flushPromises()
    const save = requireDefined(
      wrapper.findAll('button').find((button) => button.text().includes('Entwurf speichern')),
      'save draft'
    )
    await save.trigger('click')
    await flushPromises()
    const text = hoisted.axiosApi.post.mock.calls[0][1].renderedText
    expect(text).not.toContain('## Indikationen')
    expect(text).toContain(
      '## Examination Baseline\n\nUntersuchungsindikation:\n- Vorsorge: Routine'
    )
  })

  function declareMedicationSection() {
    hoisted.sectionKind.current = 'medications'
    hoisted.sectionFields.current = [
      { key: 'medications', label: 'Aktuelle Medikation', required: false, source: 'patient' }
    ]
  }

  async function savedReportText(wrapper: ReturnType<typeof mountPage>): Promise<string> {
    const save = requireDefined(
      wrapper.findAll('button').find((button) => button.text().includes('Entwurf speichern')),
      'save draft'
    )
    await save.trigger('click')
    await flushPromises()
    return hoisted.axiosApi.post.mock.calls[0][1].renderedText
  }

  it('renders active patient medications in the template medications section', async () => {
    declareMedicationSection()
    const defaultGet = hoisted.axiosApi.get.getMockImplementation()
    hoisted.axiosApi.get.mockImplementation((url: string, ...args: unknown[]) => {
      if (url === 'patients/7/medical-ledger/')
        return Promise.resolve({
          data: {
            medications: [
              {
                uuid: 'm1',
                medication: 'apixaban',
                medicationIndication: 'Vorhofflimmern',
                intakeTimes: ['morgens', 'abends'],
                unit: 'mg',
                dosage: 5,
                active: true
              },
              {
                uuid: 'm2',
                medication: 'ibuprofen',
                medicationIndication: null,
                intakeTimes: [],
                unit: 'mg',
                dosage: 400,
                active: false
              }
            ]
          }
        })
      return defaultGet?.(url, ...args) as unknown
    })
    const wrapper = mountPage()
    await flushPromises()
    expect(wrapper.find('[data-testid="section-patient-medications"]').text()).toContain('apixaban')
    const text = await savedReportText(wrapper)
    expect(text).toContain(
      'Aktuelle Medikation:\n- apixaban: 5 mg · morgens, abends (Vorhofflimmern)'
    )
    expect(text).not.toContain('ibuprofen')
  })

  it('reports a failed medication list load instead of an empty list', async () => {
    declareMedicationSection()
    const defaultGet = hoisted.axiosApi.get.getMockImplementation()
    hoisted.axiosApi.get.mockImplementation((url: string, ...args: unknown[]) => {
      if (url === 'patients/7/medical-ledger/') return Promise.reject(new Error('ledger down'))
      return defaultGet?.(url, ...args) as unknown
    })
    const wrapper = mountPage()
    await flushPromises()
    const panel = wrapper.find('[data-testid="section-patient-medications"]')
    expect(panel.find('[role="alert"]').text()).toContain(
      'Der Berichtstext enthält die Medikationsliste'
    )
    expect(panel.text()).not.toContain('Keine aktive Medikation')
  })

  it('does not request the medical ledger for templates without a medications section', async () => {
    mountPage()
    await flushPromises()
    expect(
      hoisted.axiosApi.get.mock.calls.some(([url]) => String(url).includes('medical-ledger'))
    ).toBe(false)
  })

  it('explains unavailable template indications when the catalog request fails', async () => {
    const defaultGet = hoisted.axiosApi.get.getMockImplementation()
    hoisted.axiosApi.get.mockImplementation((url: string) => {
      if (url === 'examinations/9/indications/') {
        return Promise.reject(new Error('Catalog unavailable'))
      }
      return (defaultGet?.(url) as unknown) ?? Promise.resolve({ data: [] })
    })
    const wrapper = mountPage()
    await flushPromises()
    expect(wrapper.getComponent(IndicationsEditor).props('optionsError')).toBe(
      'Die Indikationen konnten nicht geladen werden. Bitte versuchen Sie es erneut.'
    )
    expect(wrapper.text()).toContain('Für diese Vorlage sind derzeit keine Indikationen verfügbar.')
    expect(wrapper.text()).toContain('die übrigen Berichtsteile weiter bearbeiten')
    expect(wrapper.text()).not.toContain('aktuellen Backend-Antwort')
  })

  it('requires confirmation before discarding a conflicted local draft and reloading the server state', async () => {
    const flow = hoisted.flowRef.current
    flow.draftPersistenceStatus = 'conflict'
    flow.draftConflict = {
      patientExaminationId: 42,
      expectedRevision: 3,
      currentRevision: 4,
      updatedAt: '2026-03-19T15:02:00.000Z'
    }
    const discard = vi.fn(() => true)
    flow.discardConflictedLocalDraft = discard
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const wrapper = mountPage()
    await flushPromises()

    const alert = wrapper.get('[data-testid="draft-revision-conflict"]')
    expect(alert.text()).toContain('nicht automatisch überschrieben')
    const reloadButton = wrapper.get('[data-testid="discard-conflicted-draft"]')
    expect(
      (
        wrapper.findAll('button').find((button) => button.text().includes('Final speichern'))
          ?.element as HTMLButtonElement
      ).disabled
    ).toBe(true)

    await reloadButton.trigger('click')
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(discard).not.toHaveBeenCalled()
    expect(hoisted.router.go).not.toHaveBeenCalled()

    confirm.mockReturnValue(true)
    await reloadButton.trigger('click')
    expect(discard).toHaveBeenCalledTimes(1)
    expect(hoisted.router.go).toHaveBeenCalledWith(0)
  })

  it('renders the active knowledge-base module as read-only context', async () => {
    const wrapper = mountPage()
    await flushPromises()

    expect(wrapper.get('[data-concept-kind="terminology"]').text()).toContain('report_template_examples')
    expect(wrapper.find('[data-concept-kind="report_template"] select').exists()).toBe(false)
  })

  it('blocks catalog and template resolution when the patient identity differs from the active bundle', async () => {
    hoisted.terminologyStore.activeBundle = {
      moduleName: 'dgvs_reporting',
      version: '0.1.0'
    }
    hoisted.terminologyStore.activeModuleName = 'dgvs_reporting'
    hoisted.terminologyStore.activeBundleKey = 'dgvs_reporting@@0.1.0'

    // The draft agrees with the active bundle, but the persisted examination does not.
    hoisted.flowRef.current.currentRuntimeDraft.payload.knowledgeBaseModule = 'dgvs_reporting'
    hoisted.flowRef.current.currentRuntimeDraft.payload.knowledgeBaseVersion = '0.1.0'
    const wrapper = mountPage()
    await flushPromises()
    expect(wrapper.text()).toContain('ist an report_template_examples@1.0.0 gebunden')
    expect(hoisted.knowledgeBaseGraphApi.fetchExaminationReportingContext).not.toHaveBeenCalled()
  })

  it('resolves a missing examination ID by canonical name before loading colonoscopy lookups', async () => {
    hoisted.flowRef.current.selectedExaminationId = null
    hoisted.flowRef.current.currentRuntimeDraft.payload.examination = 'colonoscopy'
    hoisted.examinationStore.exams = [{ id: 12, name: 'colonoscopy', displayName: 'Colonoscopy' }]
    hoisted.examinationStore.examinationsDropdown = [
      { id: 12, name: 'colonoscopy', displayName: 'Colonoscopy' }
    ]
    const defaultGet = hoisted.axiosApi.get.getMockImplementation()
    hoisted.axiosApi.get.mockImplementation((url: string) => {
      if (url === 'examinations/12/indications/') {
        return Promise.resolve({
          data: {
            examination_indications: [{ id: 7, name_de: 'Vorsorge' }],
            indication_choices: [{ id: 88, examination_indication_id: 7, name_de: 'Routine' }]
          }
        })
      }
      return (defaultGet?.(url) as unknown) ?? Promise.resolve({ data: [] })
    })

    const wrapper = mountPage()
    await flushPromises()

    expect(wrapper.text()).toContain('Koloskopie')
    expect(wrapper.text()).not.toContain('Colonoscopy')
    expect(hoisted.knowledgeBaseGraphApi.fetchExaminationReportingContext).toHaveBeenCalledWith(
      'report_template_examples',
      '1.0.0',
      'colonoscopy'
    )
    expect(hoisted.axiosApi.get).toHaveBeenCalledWith('examinations/12/findings/', {
      params: {
        module_name: 'report_template_examples',
        module_version: '1.0.0',
        patient_examination_id: 42,
        limit: 100,
        offset: 0
      }
    })
    expect(hoisted.axiosApi.get).toHaveBeenCalledWith('examinations/12/indications/', {
      params: {
        module_name: 'report_template_examples',
        module_version: '1.0.0',
        patient_examination_id: 42
      }
    })
    expect(wrapper.getComponent(IndicationsEditor).props('indicationOptions')).toEqual([
      {
        id: 7,
        label: 'Vorsorge',
        choices: [{ id: 88, label: 'Routine' }]
      }
    ])
  })

  it('rejects ambiguous examination-name resolution without loading lookups', async () => {
    hoisted.flowRef.current.selectedExaminationId = null
    hoisted.flowRef.current.currentRuntimeDraft.payload.examination = 'colonoscopy'
    hoisted.examinationStore.exams = [
      { id: 12, name: 'colonoscopy', displayName: 'Koloskopie' },
      { id: 13, name: 'colonoscopy', displayName: 'Koloskopie (legacy)' }
    ]
    hoisted.examinationStore.examinationsDropdown = [
      { id: 12, name: 'colonoscopy', displayName: 'Koloskopie' },
      { id: 13, name: 'colonoscopy', displayName: 'Koloskopie (legacy)' }
    ]

    const wrapper = mountPage()
    await flushPromises()

    expect(wrapper.text()).toContain(
      'Die Untersuchung "colonoscopy" ist im Untersuchungskatalog nicht eindeutig.'
    )
    expect(hoisted.knowledgeBaseGraphApi.fetchExaminationReportingContext).not.toHaveBeenCalled()
    expect(hoisted.axiosApi.get).not.toHaveBeenCalledWith(
      'examinations/12/indications/',
      expect.anything()
    )
  })

  it('keeps the same documented measurement in every verbosity layout', async () => {
    const wrapper = mountPage()
    await flushPromises()
    const outputs: string[] = []
    for (const level of ['short', 'standard', 'detailed']) {
      hoisted.flowRef.current.selectedReportVerbosity = level
      await flushPromises()
      const text = (
        wrapper.get('[data-testid="report-text-editor"]').element as HTMLTextAreaElement
      ).value
      expect(text).toContain('Ösophaguspolyp')
      expect(text).toContain('Größe: Millimeter')
      expect(text).toContain('12 mm')
      outputs.push(text)
    }
    expect(new Set(outputs).size).toBe(3)
  })

  it('renders KnowledgeBase concept labels in the selected report language', async () => {
    hoisted.flowRef.current.selectedReportLanguage = 'en'

    const wrapper = mountPage()
    await flushPromises()

    expect(wrapper.text()).toContain('Jane Doe · Unknown')
    const expected = 'Esophageal polyp: Size: Millimetres (Size: 12 mm)'
    expect(wrapper.text()).toContain(expected)
    expect(
      (wrapper.get('[data-testid="report-text-editor"]').element as HTMLTextAreaElement).value
    ).toContain(expected)
  })

  it('uses bilingual finding-catalog labels when core concept labels are unavailable', async () => {
    hoisted.flowRef.current.selectedReportLanguage = 'en'
    const graphImplementation =
      hoisted.knowledgeBaseGraphApi.fetchExaminationReportingContext.getMockImplementation()
    if (!graphImplementation) throw new Error('Expected the graph fixture implementation.')
    hoisted.knowledgeBaseGraphApi.fetchExaminationReportingContext.mockImplementation(
      (...args: [string, string, string]) => {
        const response = graphImplementation(...args) as {
          concepts: Record<string, unknown>
          [key: string]: unknown
        }
        return {
          ...response,
          concepts: {
            ...response.concepts,
            finding: [],
            classification: [],
            classificationChoice: []
          }
        }
      }
    )
    const axiosImplementation = hoisted.axiosApi.get.getMockImplementation()
    hoisted.axiosApi.get.mockImplementation((url: string) => {
      if (url === 'examinations/9/findings/') {
        return Promise.resolve({
          data: [
            {
              id: 1,
              name: 'esophagus_polyp',
              name_de: 'Ösophaguspolyp',
              name_en: 'Esophageal polyp catalog',
              location_classifications: [],
              morphology_classifications: [],
              classifications: [
                {
                  id: 2,
                  name: 'size_mm',
                  name_de: 'Größe',
                  name_en: 'Size catalog',
                  required: true,
                  classification_types: [],
                  choices: [
                    {
                      id: 3,
                      name: 'size_mm',
                      name_de: 'Millimeter',
                      name_en: 'Millimetres catalog'
                    }
                  ]
                }
              ]
            }
          ]
        })
      }
      return (axiosImplementation?.(url) as unknown) ?? Promise.resolve({ data: [] })
    })

    const wrapper = mountPage()
    await flushPromises()

    expect(wrapper.text()).toContain('Esophageal polyp catalog: Size catalog: Millimetres catalog')
    expect(wrapper.text()).not.toContain('stabile Bezeichner')
  })

  it('uses available German labels and reports missing English catalog labels', async () => {
    hoisted.flowRef.current.selectedReportLanguage = 'en'
    const graphImplementation =
      hoisted.knowledgeBaseGraphApi.fetchExaminationReportingContext.getMockImplementation()
    if (!graphImplementation) throw new Error('Expected the graph fixture implementation.')
    hoisted.knowledgeBaseGraphApi.fetchExaminationReportingContext.mockImplementation(
      (...args: [string, string, string]) => {
        const response = graphImplementation(...args) as {
          concepts: Record<string, unknown>
          [key: string]: unknown
        }
        return {
          ...response,
          concepts: {
            ...response.concepts,
            finding: [],
            classification: [],
            classificationChoice: []
          }
        }
      }
    )

    const wrapper = mountPage()
    await flushPromises()

    expect(wrapper.text()).toContain('Ösophaguspolyp: Größe: Millimeter')
    expect(wrapper.text()).not.toContain('esophagus_polyp: size_mm: size_mm')
    expect(wrapper.text()).toContain('Für 3 Katalogeinträge fehlen englische Bezeichnungen')
  })

  it('reports catalog authorization failures as access errors', async () => {
    const axiosImplementation = hoisted.axiosApi.get.getMockImplementation()
    hoisted.axiosApi.get.mockImplementation((url: string) => {
      if (url === 'examinations/9/findings/') {
        return Promise.reject(
          Object.assign(new Error('Request failed with status code 403'), {
            response: { status: 403 }
          })
        )
      }
      return (axiosImplementation?.(url) as unknown) ?? Promise.resolve({ data: [] })
    })

    const wrapper = mountPage()
    await flushPromises()

    expect(wrapper.text()).toContain('Der Zugriff auf den Befundkatalog wurde abgelehnt')
    expect(wrapper.text()).not.toContain('deutschen Befundbezeichnungen konnten nicht geladen')
  })

  it('shows missing required classifications as advisory hints without blocking save', async () => {
    hoisted.flowRef.current = buildFlowStoreWithMissingRequiredClassification()

    const wrapper = mountPage()
    await flushPromises()

    expect(wrapper.text()).toContain('0 von 1 Abschnitten vollständig')
    expect(wrapper.text()).toContain('0 fehlende Pflichtbefunde')
    expect(wrapper.text()).toContain('1 fehlende Pflicht-Klassifikationen')
    expect(wrapper.text()).toContain('Examination Baseline')
    expect(wrapper.text()).toContain('Klassifikationen fehlen: Ösophaguspolyp: Größe')

    const finalSaveButton = requireDefined(
      wrapper.findAll('button').find((button) => button.text().includes('Final speichern')),
      'the final-save button'
    )
    expect(finalSaveButton.attributes('disabled')).toBeUndefined()
  })

  it('saves freely edited report text while keeping section notes editable', async () => {
    const wrapper = mountPage()
    await flushPromises()

    const reportTextEditor = wrapper.get('[data-testid="report-text-editor"]')
    await reportTextEditor.setValue('Manuell bearbeiteter deutscher Befundtext.')

    const sectionNote = requireDefined(
      wrapper
        .findAll('textarea')
        .find((textarea) => textarea.attributes('data-testid') !== 'report-text-editor'),
      'the editable section note'
    )
    await sectionNote.setValue('Geänderte Abschnittsnotiz')

    const draftSaveButton = requireDefined(
      wrapper.findAll('button').find((button) => button.text().includes('Entwurf speichern')),
      'the draft-save button'
    )
    await draftSaveButton.trigger('click')
    await flushPromises()

    expect(hoisted.flowRef.current.setTemplateSectionDraft).toHaveBeenCalledWith(
      'examination_baseline',
      { note: 'Geänderte Abschnittsnotiz' }
    )
    const manualSaveCall = hoisted.axiosApi.post.mock.calls[0]
    expect(manualSaveCall[0]).toBe('patient-examination-reports/save-submission')
    expect(manualSaveCall[1].renderedText).toBe('Manuell bearbeiteter deutscher Befundtext.')
    expect(manualSaveCall[1].editorPayload).toMatchObject({ reportTextMode: 'manual' })
  })

  it('shows technical metadata only inside the debug details panel', async () => {
    const hiddenWrapper = mountPage()
    await flushPromises()

    expect(hiddenWrapper.text()).not.toContain('Technische Details')
    expect(hiddenWrapper.text()).not.toContain('Aktive Report-ID')

    hoisted.debugRef.current = true

    const wrapper = mountPage()
    await flushPromises()

    expect(wrapper.text()).toContain('Technische Details')
    expect(wrapper.text()).toContain('Aktive Report-ID')
    expect(wrapper.text()).toContain('Entwurfs-Befunde')
    expect(wrapper.text()).toContain('Abschnitts-Entwürfe')
  })

  it.each([
    { report: { id: 99, patientExaminationId: 43, status: 'final', version: 1 } },
    { report: { id: 99, status: 'final', version: 1 } },
    { report: { id: '99', patientExaminationId: 42, status: 'final', version: 1 } },
    { report: { id: 99, patientExaminationId: 42, status: 'final', version: 1.5 } },
    { report: { id: 99, patientExaminationId: 42, status: 'draft', version: 1 } },
    { report: { id: 99, patientExaminationId: 42, status: 'unknown', version: 1 } },
    { created: 'true' },
    { warnings: [42] },
    { historyContext: [] },
    { persistedArtifacts: { pdfId: '99' } },
    { persistedArtifacts: { pdfDownloadUrl: 99 } },
    { persistedArtifacts: { pdfDownloadUrl: 'javascript:alert(1)' } },
    { persistedArtifacts: { pdfViewUrl: 'https://untrusted.example/report.pdf' } }
  ])(
    'preserves local draft and report identity on invalid final-save acknowledgement: %j',
    async (invalid) => {
      const wrapper = mountPage()
      await flushPromises()
      const previousDraft = JSON.stringify(hoisted.flowRef.current.currentRuntimeDraft)
      const previousText = hoisted.flowRef.current.renderedReportText
      hoisted.axiosApi.post.mockResolvedValueOnce({
        data: {
          report: { id: 99, patientExaminationId: 42, status: 'final', version: 1 },
          created: true,
          warnings: [],
          historyContext: null,
          persistedArtifacts: null,
          ...invalid
        }
      })

      const button = requireDefined(
        wrapper.findAll('button').find((entry) => entry.text().includes('Final speichern')),
        'the final-save button'
      )
      await button.trigger('click')
      await flushPromises()

      expect(hoisted.flowRef.current.activeReportId).toBeNull()
      expect(JSON.stringify(hoisted.flowRef.current.currentRuntimeDraft)).toBe(previousDraft)
      expect(hoisted.flowRef.current.renderedReportText).toBe(previousText)
      expect(wrapper.text()).toMatch(
        /Die Speicherbestätigung des Berichts ist ungültig\.|Untrusted report artifact URL/
      )
      expect(wrapper.text()).not.toContain('Der Bericht wurde erstellt')
      expect(wrapper.find('[data-testid="documentation-created"]').exists()).toBe(false)
    }
  )

  it('keeps final-save feedback and artifacts scoped to the current examination', async () => {
    const wrapper = mountPage()
    await flushPromises()
    hoisted.axiosApi.post.mockResolvedValueOnce({
      data: {
        report: { id: 99, patientExaminationId: 42, status: 'final', version: 1 },
        created: true,
        warnings: ['Warnung zu Bericht 99'],
        historyContext: null,
        persistedArtifacts: { pdfId: 123 }
      }
    })
    const button = requireDefined(
      wrapper.findAll('button').find((entry) => entry.text().includes('Final speichern')),
      'the final-save button'
    )
    await button.trigger('click')
    await flushPromises()

    expect(hoisted.flowRef.current.activeReportId).toBe(99)
    const completion = wrapper.get('[data-testid="documentation-created"]')
    expect(completion.attributes('role')).toBe('status')
    expect(completion.text()).toContain('Die Dokumentation wurde erfolgreich abgeschlossen')
    expect(completion.text()).toContain('final gespeichert (Version 1).')
    expect(completion.get('a').attributes('to')).toBe('/reporting/42/finalized')
    expect(wrapper.text()).toContain('Warnung zu Bericht 99')
    const panel = wrapper.getComponent({ name: 'ReportArtifactsPanel' })
    expect(panel.props('artifacts')).toMatchObject({ pdfId: 123 })

    hoisted.flowRef.current.patientExaminationId = 43
    await flushPromises()
    expect(wrapper.find('[data-testid="documentation-created"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Warnung zu Bericht 99')
    expect(panel.props('artifacts')).toBeNull()
    expect(button.attributes('disabled')).toBeDefined()
  })

  it('does not announce documentation completion when final saving fails', async () => {
    const wrapper = mountPage()
    await flushPromises()
    hoisted.axiosApi.post.mockRejectedValueOnce(new Error('Save unavailable'))
    const button = requireDefined(
      wrapper.findAll('button').find((entry) => entry.text().includes('Final speichern')),
      'the final-save button'
    )
    await button.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Save unavailable')
    expect(wrapper.find('[data-testid="documentation-created"]').exists()).toBe(false)
  })

  it.each([
    { id: 99, version: 2 },
    { id: 88, version: 1 },
    { id: 88, version: 3 }
  ])('preserves the existing report on an incorrect update acknowledgement: %j', async (report) => {
    const wrapper = mountPage()
    await flushPromises()
    const draftButton = requireDefined(
      wrapper.findAll('button').find((entry) => entry.text().includes('Entwurf speichern')),
      'the draft-save button'
    )
    await draftButton.trigger('click')
    await flushPromises()
    expect(hoisted.flowRef.current.activeReportId).toBe(88)
    hoisted.axiosApi.post.mockResolvedValueOnce({
      data: {
        report: { ...report, patientExaminationId: 42, status: 'final' },
        created: false,
        warnings: [],
        historyContext: null,
        persistedArtifacts: null
      }
    })
    const finalButton = requireDefined(
      wrapper.findAll('button').find((entry) => entry.text().includes('Final speichern')),
      'the final-save button'
    )
    await finalButton.trigger('click')
    await flushPromises()

    expect(hoisted.axiosApi.post.mock.calls[1][1]).toMatchObject({
      reportId: 88,
      expectedVersion: 1
    })
    expect(hoisted.flowRef.current.activeReportId).toBe(88)
    expect(wrapper.text()).toContain('Die Speicherbestätigung des Berichts ist ungültig.')
    expect(wrapper.text()).not.toContain('Der Bericht wurde aktualisiert')
  })

  it('does not commit a late report save into a different examination context', async () => {
    const pendingSave = deferred<{ data: Record<string, unknown> }>()
    hoisted.axiosApi.post.mockReturnValueOnce(pendingSave.promise)
    const wrapper = mountPage()
    await flushPromises()

    const saveButton = requireDefined(
      wrapper.findAll('button').find((button) => button.text().includes('Entwurf speichern')),
      'the pending draft-save button'
    )
    await saveButton.trigger('click')
    await Promise.resolve()
    expect(hoisted.axiosApi.post).toHaveBeenCalledTimes(1)

    hoisted.flowRef.current.patientExaminationId = 43
    hoisted.flowRef.current.currentRuntimeDraft = {
      ...hoisted.flowRef.current.currentRuntimeDraft,
      draftId: 'draft_43',
      patientExaminationId: 43
    }
    await flushPromises()
    pendingSave.resolve({
      data: {
        report: { id: 99, status: 'draft', version: 1 },
        created: true,
        warnings: [],
        historyContext: null,
        persistedArtifacts: null
      }
    })
    await flushPromises()

    expect(hoisted.flowRef.current.activeReportId).toBeNull()
    expect(wrapper.text()).not.toContain('Bericht wurde erstellt (ID 99')
  })

  it('keeps a reopened editor’s final save active when its predecessor acknowledges', async () => {
    const previousSave = deferred<{ data: Record<string, unknown> }>()
    const currentSave = deferred<{ data: Record<string, unknown> }>()
    hoisted.axiosApi.post
      .mockReturnValueOnce(previousSave.promise)
      .mockReturnValueOnce(currentSave.promise)
    const submitFinal = async (wrapper: ReturnType<typeof mountPage>) => {
      await flushPromises()
      const button = requireDefined(
        wrapper.findAll('button').find((entry) => entry.text().includes('Final speichern')),
        'the final-save button'
      )
      await button.trigger('click')
      await flushPromises()
      expect(hoisted.flowRef.current.savingFinalReport).toBe(true)
    }
    const acknowledgement = (id: number) => ({
      data: {
        report: { id, patientExaminationId: 42, status: 'final', version: 1 },
        created: true,
        warnings: [],
        historyContext: null,
        persistedArtifacts: null
      }
    })

    const firstEditor = mountPage()
    await submitFinal(firstEditor)
    firstEditor.unmount()
    expect(hoisted.flowRef.current.savingFinalReport).toBe(false)
    const reopenedEditor = mountPage()
    await submitFinal(reopenedEditor)
    previousSave.resolve(acknowledgement(75))
    await flushPromises()
    expect(hoisted.flowRef.current.activeReportId).toBeNull()
    expect(hoisted.flowRef.current.savingFinalReport).toBe(true)
    currentSave.resolve(acknowledgement(99))
    await flushPromises()
    expect(hoisted.flowRef.current.activeReportId).toBe(99)
    expect(hoisted.flowRef.current.savingFinalReport).toBe(false)
    expect(reopenedEditor.find('[data-testid="documentation-created"]').exists()).toBe(true)
  })

  it('does not apply a late manual report refresh to a different examination', async () => {
    const wrapper = mountPage()
    await flushPromises()
    const pendingReport = deferred<{ data: unknown[] }>()
    hoisted.axiosApi.get.mockImplementation((url: string) => {
      if (url === 'patient-examination-reports/?patient_examination_id=42') {
        return pendingReport.promise
      }
      return Promise.resolve({ data: [] })
    })

    const refreshButton = requireDefined(
      wrapper.findAll('button').find((button) => button.text().includes('Letzten Bericht laden')),
      'the report-refresh button'
    )
    await refreshButton.trigger('click')
    await Promise.resolve()

    hoisted.flowRef.current.patientExaminationId = 43
    hoisted.flowRef.current.currentRuntimeDraft = {
      ...hoisted.flowRef.current.currentRuntimeDraft,
      draftId: 'draft_43',
      patientExaminationId: 43
    }
    await flushPromises()
    pendingReport.resolve({
      data: [{ id: 99, status: 'draft', version: 1, templateName: 'late_template' }]
    })
    await flushPromises()

    expect(hoisted.flowRef.current.activeReportId).toBeNull()
    expect(hoisted.templateControls.selectTemplateByName).not.toHaveBeenCalledWith('late_template')
  })

  it.each([
    { id: 88.5 },
    { id: '88' },
    { id: Number.MAX_SAFE_INTEGER + 1 },
    { version: 1.5 },
    { version: '1' },
    { status: 'invalid' }
  ])('rejects malformed historical report identity without activating it: %j', async (invalid) => {
    const wrapper = mountPage()
    await flushPromises()
    serveHistory({ ...historyRow, ...invalid })
    const button = requireDefined(
      wrapper.findAll('button').find((entry) => entry.text().includes('Letzten Bericht laden')),
      'the report-refresh button'
    )
    await button.trigger('click')
    await flushPromises()
    expect(hoisted.flowRef.current.activeReportId).toBeNull()
    expect(wrapper.text()).toContain('Die Berichtsliste enthält einen ungültigen Eintrag.')
  })

  it.each(['Manuell korrigiert', ''])('preserves restored manual text %j on initial load', async (text) => {
    const flow = hoisted.flowRef.current
    flow.setRenderedReportText(text, 'manual')
    serveHistory({ ...historyRow, renderedText: 'Ältere Fassung' })
    const wrapper = mountPage()
    await flushPromises()
    expect(flow.renderedReportText).toBe(text)
    expect(flow.activeReportId).toBe(88)
    expect(wrapper.text()).toContain('Der aktuelle Berichtstext wurde beibehalten.')
  })

  it.each([undefined, 43, '42'])('rejects history scoped to examination %j', async (patientExaminationId) => {
    serveHistory({ ...historyRow, patientExaminationId, renderedText: 'Fremder Text' })
    const wrapper = mountPage()
    await flushPromises()
    expect(hoisted.flowRef.current.activeReportId).toBeNull()
    expect(hoisted.flowRef.current.renderedReportText).toBe('')
    expect(wrapper.find('[data-testid="historical-report-read-only"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('ungültigen Eintrag')
  })

  it.each([
    { id: 89 }, { patientExaminationId: 43 }, { version: 3 }, { status: 'final' },
    { templateName: 'other' }, { templateHash: 'other' }, { renderedText: undefined }
  ])('rejects mismatched report details %j before activating any content', async (change) => {
    serveHistory(historyRow, { ...historyRow, renderedText: 'Falsche Fassung', ...change })
    const wrapper = mountPage()
    await flushPromises()
    expect(hoisted.flowRef.current.activeReportId).toBeNull()
    expect(hoisted.flowRef.current.renderedReportText).toBe('')
    expect(wrapper.find('.alert-danger').exists()).toBe(true)
  })

  it('loads the newest valid report despite an unrelated malformed older row', async () => {
    serveHistory([{ ...historyRow, renderedText: 'Vorversion' }, null])
    const wrapper = mountPage()
    await flushPromises()
    expect(hoisted.flowRef.current.activeReportId).toBe(88)
    wrapper.unmount()
  })

  it('saves against the restored report and version even when another report is newer', async () => {
    const flow = hoisted.flowRef.current
    flow.activeReportId = 88
    flow.setRenderedReportText('Korrektur', 'manual')
    serveHistory([
      { ...historyRow, id: 89, version: 5, renderedText: 'Anderer Bericht' },
      { ...historyRow, renderedText: 'Vorversion' }
    ])
    const wrapper = mountPage()
    await flushPromises()
    expect(flow.activeReportId).toBe(88)
    hoisted.axiosApi.post.mockResolvedValueOnce({
      data: {
        report: { ...historyRow, version: 3 },
        created: false,
        warnings: [],
        historyContext: null,
        persistedArtifacts: null
      }
    })
    expect(await savedReportText(wrapper)).toBe('Korrektur')
    expect(hoisted.axiosApi.post.mock.calls[0][1]).toMatchObject({ reportId: 88, expectedVersion: 2 })
  })

  it.each([
    { rows: [] },
    { rows: [{ ...historyRow, id: 89, renderedText: 'Anderer Bericht' }] },
    { rows: [{ ...historyRow, patientExaminationId: 43, renderedText: 'Fremder Text' }] }
  ])('blocks saving a restored report without its verified version (%#)', async ({ rows }) => {
    hoisted.flowRef.current.activeReportId = 88
    serveHistory(rows)
    const wrapper = mountPage()
    await flushPromises()
    const save = requireDefined(
      wrapper.findAll('button').find((entry) => entry.text().includes('Final speichern')),
      'the final-save button'
    )
    expect(save.attributes('disabled')).toBeDefined()
    expect(hoisted.flowRef.current.activeReportId).toBe(88)
  })

  it('keeps a report without a template name read-only', async () => {
    serveHistory({ ...historyRow, templateName: '', renderedText: 'Ohne Vorlage' })
    const wrapper = mountPage()
    await flushPromises()
    expect(hoisted.flowRef.current.activeReportId).toBeNull()
    expect(hoisted.flowRef.current.renderedReportText).toBe('')
    expect(wrapper.find('[data-testid="historical-report-read-only"]').exists()).toBe(true)
  })

  it('does not activate a historical report when its template is unavailable', async () => {
    const wrapper = mountPage()
    await flushPromises()
    serveHistory({
      ...historyRow,
      version: 3,
      templateName: 'withdrawn_template',
      renderedText: 'Historischer Berichtstext'
    })

    const refreshButton = requireDefined(
      wrapper.findAll('button').find((button) => button.text().includes('Letzten Bericht laden')),
      'the report-refresh button'
    )
    await refreshButton.trigger('click')
    await flushPromises()

    expect(hoisted.flowRef.current.activeReportId).toBeNull()
    expect(wrapper.text()).toContain('Vorlage "withdrawn_template"')
    expect(wrapper.text()).toContain('Der Bericht wurde nicht aktiviert')
    expect(wrapper.text()).not.toContain('Der Bericht wurde geladen (Version 3)')
    const history = wrapper.get<HTMLDetailsElement>('[data-testid="historical-report-read-only"] details')
    expect(history.element.open).toBe(false)
    expect(history.get('summary').text()).toContain('Historischer Bericht (nur lesbar)')
    history.element.open = true
    expect(wrapper.get('[aria-label="Historischer Berichtstext"]').attributes('readonly')).toBeDefined()
    expect(
      (wrapper.get('[aria-label="Historischer Berichtstext"]').element as HTMLTextAreaElement).value
    ).toBe('Historischer Berichtstext')
    expect(
      (wrapper.get('[data-testid="report-text-editor"]').element as HTMLTextAreaElement).value
    ).not.toContain('Historischer Berichtstext')
  })

  it('preserves the AI draft until a matching historical report is explicitly loaded', async () => {
    const flow = hoisted.flowRef.current
    flow.setRenderedReportText('Entwurf', 'manual', 'clinical')
    serveHistory({
      ...historyRow,
      dtypesRecord: { patientInterventions: ['sample'] },
      renderedText: 'Kompatibler historischer Berichtstext'
    })
    const wrapper = mountPage()
    await flushPromises()
    expect(flow.renderedReportText).toBe('Entwurf')
    expect(wrapper.get('#report-ai-review').text()).toContain('KI-Entwurf · clinical')
    expect(wrapper.get('#report-ai-review').text()).toContain('fachlich prüfen')
    await wrapper.get('#report-rendered-text').setValue('Bearbeiteter Entwurf')
    expect(flow.reportAiModel).toBe('clinical')

    const refreshButton = requireDefined(
      wrapper.findAll('button').find((button) => button.text().includes('Letzten Bericht laden')),
      'the report-refresh button'
    )
    await refreshButton.trigger('click')
    await flushPromises()

    expect(hoisted.flowRef.current.activeReportId).toBe(88)
    expect(hoisted.flowRef.current.reportTextMode).toBe('manual')
    expect(hoisted.flowRef.current.currentRuntimeDraft.payload.patientInterventions).toEqual(['sample'])
    expect(hoisted.flowRef.current.renderedReportText).toBe('Kompatibler historischer Berichtstext')
    expect(wrapper.find('#report-ai-review').exists()).toBe(false)
    expect(wrapper.text()).toContain('Der Bericht wurde geladen (Version 2)')
  })

  it('loads historical report text from the report detail when the list omits it', async () => {
    const wrapper = mountPage()
    await flushPromises()
    serveHistory(historyRow, { ...historyRow, renderedText: 'Berichtstext aus dem Detail.' })

    const refreshButton = requireDefined(
      wrapper.findAll('button').find((button) => button.text().includes('Letzten Bericht laden')),
      'the report-refresh button'
    )
    await refreshButton.trigger('click')
    await flushPromises()

    expect(hoisted.flowRef.current.renderedReportText).toBe('Berichtstext aus dem Detail.')
    expect(
      (wrapper.get('[data-testid="report-text-editor"]').element as HTMLTextAreaElement).value
    ).toBe('Berichtstext aus dem Detail.')
  })

  it('does not activate same-name historical text from a different template revision', async () => {
    const wrapper = mountPage()
    await flushPromises()
    serveHistory({
      ...historyRow,
      version: 3,
      templateHash: 'different-hash',
      renderedText: 'Text aus einer anderen Vorlagenrevision'
    })

    const refreshButton = requireDefined(
      wrapper.findAll('button').find((button) => button.text().includes('Letzten Bericht laden')),
      'the report-refresh button'
    )
    await refreshButton.trigger('click')
    await flushPromises()

    expect(hoisted.flowRef.current.activeReportId).toBeNull()
    expect(hoisted.flowRef.current.renderedReportText).toBe('')
    expect(wrapper.text()).toContain('Vorlagenidentität')
    expect(wrapper.text()).toContain('Der Bericht wurde nicht aktiviert')
    expect(wrapper.text()).not.toContain('Der Bericht wurde geladen (Version 3)')
    expect(
      (wrapper.get('[aria-label="Historischer Berichtstext"]').element as HTMLTextAreaElement).value
    ).toBe('Text aus einer anderen Vorlagenrevision')

    await wrapper.get('[data-testid="close-historical-report"]').trigger('click')
    expect(wrapper.find('[data-testid="historical-report-read-only"]').exists()).toBe(false)
  })
})
