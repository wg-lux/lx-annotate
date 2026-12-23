import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, vi, type Mock } from 'vitest'
import { computed, reactive, ref, type Component } from 'vue'
import ReportingShell from '../ReportingShell.vue'
import type { TerminologyBundleVersion } from '@/api/terminologyApi'
import type { PatientCase } from '@/api/casesApi'
import type { TimelineLatestPayload } from '@/api/reportingTimelineApi'
import type { ReportFrameSelection } from '@/utils/frameStreams'
import type { ReportingRuntimeDraft } from '@/stores/reportingFlowStore'
import type { ReportTemplatePayload } from '@/types/reportTemplate'

type UseAuthenticatedVideoStream =
  typeof import('@/composables/useAuthenticatedVideoStream').useAuthenticatedVideoStream

export function requireDefined<T>(value: T | undefined, description: string): T {
  if (value === undefined) throw new Error(`Expected ${description}.`)
  return value
}

const mockFunction = vi.hoisted(() => (): Mock => vi.fn())

const hoisted = vi.hoisted(() => {
  let flowFixture: ReturnType<typeof buildFlowStore> | undefined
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
    routeRef: {
      current: {
        path: '/reporting/314/findings',
        params: { patient_examination_id: '314' }
      }
    },
    routerRef: {
      current: {
        push: mockFunction()
      }
    },
    axiosApi: {
      get: vi.fn<(url: string, ...args: unknown[]) => unknown>(),
      patch: vi.fn<(url: string, payload: unknown) => unknown>(),
      post: vi.fn<(url: string, payload: unknown) => unknown>()
    },
    findingsApi: {
      assignTag: mockFunction(),
      getExaminationFindings: mockFunction()
    },
    reportTemplatesApi: {
      fetchReportTemplatesByExamination: mockFunction(),
      fetchReportTemplateByName: mockFunction(),
      buildReportTemplateRuntimePayload: mockFunction()
    },
    knowledgeBaseGraphApi: {
      fetchExaminationReportingContext: mockFunction(),
      fetchKnowledgeBaseGraphSnapshot: mockFunction()
    },
    reportDraftApi: {
      fetchPatientExaminationDraft: mockFunction()
    },
    reportingLanguagesApi: {
      fetchReportingLanguages: mockFunction()
    },
    terminologyStore: {
      bundles: [] as TerminologyBundleVersion[],
      activeBundle: null as TerminologyBundleVersion | null,
      registryActiveBundle: null as TerminologyBundleVersion | null,
      loading: false,
      selecting: false,
      error: null as string | null,
      selectedMedicalField: 'gastroenterology',
      lastSelectionCounts: null as Record<string, number> | null,
      activeModuleName: 'report_template_examples',
      activeBundleKey: '',
      activeBundleLabel: 'Standard-Terminologie',
      filteredBundles: [] as TerminologyBundleVersion[],
      medicalFieldLabel: 'Gastroenterologie',
      medicalFieldOptions: [{ value: 'gastroenterology', label: 'Gastroenterologie' }],
      bundleKey: vi.fn(
        (bundle: Pick<TerminologyBundleVersion, 'moduleName' | 'version'>) =>
          `${bundle.moduleName}@@${bundle.version}`
      ),
      findBundleByKey: mockFunction(),
      importBundle: mockFunction(),
      importBundles: mockFunction(),
      importBundleFolder: mockFunction(),
      importBundleFolders: mockFunction(),
      loadBundles: mockFunction(),
      selectBundle: mockFunction(),
      selectReportingBundle: mockFunction(),
      setMedicalField: mockFunction()
    },
    timelineApi: {
      fetchPatientTimelineLatest: mockFunction(),
      fetchPatientTimeline: mockFunction(),
      pickPreferredStream: vi.fn((options: Array<{ type: string; url: string }>) => {
        return options.find((option) => option.type === 'processed')?.url ?? null
      })
    },
    useAuthenticatedVideoStream: vi.fn<UseAuthenticatedVideoStream>(),
    runtimeLogger: {
      debug: vi.fn<(event: string, context?: Record<string, unknown>) => void>(),
      info: vi.fn<(event: string, context?: Record<string, unknown>) => void>(),
      warn: vi.fn<(event: string, context?: Record<string, unknown>) => void>(),
      error: vi.fn<(event: string, error?: unknown, context?: Record<string, unknown>) => void>()
    }
  }
})

vi.mock('@/utils/runtimeLogger', () => ({
  createRuntimeLogger: () => hoisted.runtimeLogger
}))

vi.mock('@/stores/reportingFlowStore', () => {
  const isVerifiedTemplateDraft = (draft: ReportingRuntimeDraft): boolean =>
    draft.verificationStatus === 'verified' && Boolean(draft.templateName)
  const matchesPatientExamination = (
    draft: ReportingRuntimeDraft,
    patientExaminationId?: number | null
  ): boolean => !patientExaminationId || draft.patientExaminationId === patientExaminationId
  const draftIdentity = (draft: ReportingRuntimeDraft) => ({
    moduleName:
      draft.templateIdentity?.moduleName || draft.payload.knowledgeBaseModule || draft.moduleName,
    version:
      draft.templateIdentity?.knowledgeBaseVersion || draft.payload.knowledgeBaseVersion || null
  })

  return {
    isVerifiedRuntimeDraftForBundle: (
      draft: ReportingRuntimeDraft | null,
      bundle: TerminologyBundleVersion | null,
      patientExaminationId?: number | null
    ) => {
      if (!draft || !bundle) return false
      if (!isVerifiedTemplateDraft(draft)) return false
      if (!matchesPatientExamination(draft, patientExaminationId)) return false
      const identity = draftIdentity(draft)
      return identity.moduleName === bundle.moduleName && identity.version === bundle.version
    },
    useReportingFlowStore: () => hoisted.flowRef.current
  }
})

vi.mock('@/stores/terminologyStore', async () => {
  const { reactive: makeReactive } = await vi.importActual<typeof import('vue')>('vue')
  const terminologyStore = makeReactive(hoisted.terminologyStore)
  return {
    terminologyBatchImportMessage: (result: { imported: unknown[]; failures: unknown[] }) =>
      `${String(result.imported.length)} Pakete installiert`,
    useTerminologyStore: () => terminologyStore
  }
})

vi.mock('vue-router', async () => {
  const actual = await vi.importActual<typeof import('vue-router')>('vue-router')
  return {
    ...actual,
    useRoute: () => hoisted.routeRef.current,
    useRouter: () => hoisted.routerRef.current
  }
})

vi.mock('@/api/axiosInstance', () => ({
  silentRequestConfig: () => ({ suppressErrorToast: true }),
  default: {
    get: hoisted.axiosApi.get,
    patch: hoisted.axiosApi.patch,
    post: hoisted.axiosApi.post
  },
  r: (value: string) => value,
  dtypesApi: (value: string) => `/dtypes-api/${value}`
}))

vi.mock('@/api/findingsApi', () => ({
  findingsApi: hoisted.findingsApi
}))

vi.mock('@/api/reportTemplatesApi', () => ({
  fetchReportTemplatesByExamination: hoisted.reportTemplatesApi.fetchReportTemplatesByExamination,
  fetchReportTemplateByName: hoisted.reportTemplatesApi.fetchReportTemplateByName,
  buildReportTemplateRuntimePayload: hoisted.reportTemplatesApi.buildReportTemplateRuntimePayload,
  describeReportTemplateTitle: (name: string) => name,
  getReportTemplateDisplayName: (template: { name: string; nameDe?: string }, language: string) =>
    (language === 'de' && template.nameDe) || template.name,
  getReportTemplateSectionDisplayName: (
    section: { name: string; titleDe?: string; titleEn?: string },
    language: string
  ) => (language === 'de' ? section.titleDe : section.titleEn) || section.name
}))

vi.mock('@/api/knowledgeBaseGraphApi', () => ({
  fetchExaminationReportingContext: hoisted.knowledgeBaseGraphApi.fetchExaminationReportingContext,
  fetchKnowledgeBaseGraphSnapshot: hoisted.knowledgeBaseGraphApi.fetchKnowledgeBaseGraphSnapshot
}))

vi.mock('@/api/reportDraftApi', () => ({
  fetchPatientExaminationDraft: hoisted.reportDraftApi.fetchPatientExaminationDraft
}))

vi.mock('@/api/reportingLanguagesApi', () => ({
  fetchReportingLanguages: hoisted.reportingLanguagesApi.fetchReportingLanguages
}))

vi.mock('@/api/reportingTimelineApi', async (original) => ({
  ...(await original<typeof import('@/api/reportingTimelineApi')>()),
  fetchPatientTimelineLatest: hoisted.timelineApi.fetchPatientTimelineLatest,
  fetchPatientTimeline: hoisted.timelineApi.fetchPatientTimeline,
  pickPreferredStream: hoisted.timelineApi.pickPreferredStream
}))

vi.mock('@/composables/useAuthenticatedVideoStream', () => ({
  useAuthenticatedVideoStream: hoisted.useAuthenticatedVideoStream
}))

export function buildFlowStore() {
  type CaseContext = {
    caseId: string | null
    selectedPatientId?: number | null
  }
  type PatientExaminationContext = {
    patientExaminationId: number | null
    selectedPatientId?: number | null
    selectedExaminationId?: number | null
  }
  type TemplateSelection = {
    moduleName?: string
    templateName?: string | null
    templateIdentity?: unknown
  }

  const nullable = <Value>(value: Value): Value | null => value
  const initialCaseId = nullable('case-uuid-314')
  const initialPatientExaminationId = nullable(314)
  const initialPatientId = nullable(42)
  const initialExaminationId = nullable(9)
  const initialDrafts: Partial<Record<string, ReportingRuntimeDraft>> = {}
  const flow = reactive({
    sessionStatus: 'active',
    authSubject: nullable('reporting-test-user'),
    lookupToken: 'tok',
    caseId: initialCaseId,
    patientExaminationId: initialPatientExaminationId,
    selectedPatientId: initialPatientId,
    selectedExaminationId: initialExaminationId,
    selectedKbModule: 'report_template_examples',
    selectedReportLanguage: 'de',
    selectedReportVerbosity: 'standard',
    selectedTemplateName: null as string | null,
    currentRuntimeDraft: null as ReportingRuntimeDraft | null,
    runtimeDraftsByPatientExaminationId: initialDrafts,
    addFinding: vi.fn((_params: { findingName: string }): string | null => 'finding_local_new'),
    noteFindingAdded: mockFunction(),
    mediaPreload: null as TimelineLatestPayload | null,
    mediaPreloadStatus: 'idle',
    mediaPreloadError: null as string | null,
    draftPersistenceStatus: 'idle',
    draftPersistenceError: null as string | null,
    lastPersistedDraftAt: null as string | null,
    hasUnpersistedDraftChanges: false,
    recoveryExaminationId: null as number | null,
    markDraftRevisionConflict: vi.fn(
      () => new Error('Lokale Änderungen kollidieren mit dem Serverstand.')
    ),
    setCaseSelection: vi.fn(
      (payload: { selectedPatientId?: number | null; selectedExaminationId?: number | null }) => {
        if (payload.selectedPatientId !== undefined)
          flow.selectedPatientId = payload.selectedPatientId
        if (payload.selectedExaminationId !== undefined)
          flow.selectedExaminationId = payload.selectedExaminationId
      }
    ),
    resetForPatientSwitch: vi.fn(() => {
      flow.caseId = null
      flow.patientExaminationId = null
      flow.selectedExaminationId = null
    }),
    setCaseContext: vi.fn((payload: CaseContext) => {
      flow.caseId = payload.caseId
      if (payload.selectedPatientId !== undefined)
        flow.selectedPatientId = payload.selectedPatientId
    }),
    setPatientExaminationContext: vi.fn((payload: PatientExaminationContext) => {
      flow.patientExaminationId = payload.patientExaminationId
      if (payload.selectedPatientId !== undefined)
        flow.selectedPatientId = payload.selectedPatientId
      if (payload.selectedExaminationId !== undefined)
        flow.selectedExaminationId = payload.selectedExaminationId
    }),
    setTemplateSelection: vi.fn((payload: TemplateSelection) => {
      if (payload.moduleName !== undefined) flow.selectedKbModule = payload.moduleName
      if (payload.templateName !== undefined) flow.selectedTemplateName = payload.templateName
    }),
    setReportLanguage: vi.fn((language: 'de' | 'en') => {
      flow.selectedReportLanguage = language
    }),
    indications: [] as Array<{
      examinationIndicationId: number | null
      indicationChoiceId: number | null
    }>,
    setIndications: vi.fn(
      (
        rows: Array<{ examinationIndicationId: number | null; indicationChoiceId: number | null }>
      ) => {
        flow.indications = rows
      }
    ),
    setActiveReportId: mockFunction(),
    applyBackendDraftDocument: mockFunction(),
    clearRuntimeDraft: vi.fn(() => {
      flow.currentRuntimeDraft = null
      delete flow.runtimeDraftsByPatientExaminationId['314']
    }),
    clearTemplateSectionDrafts: mockFunction(),
    setRenderedReportText: mockFunction(),
    flushDraftAutosave: mockFunction().mockResolvedValue(undefined),
    setLastTemplateValidation: mockFunction(),
    setRuntimeDraft: vi.fn((payload: ReportingRuntimeDraft) => {
      flow.currentRuntimeDraft = payload
      flow.runtimeDraftsByPatientExaminationId[String(payload.patientExaminationId)] = payload
    }),
    markDraftPersistenceHydrated: vi.fn((updatedAt: string | null) => {
      flow.lastPersistedDraftAt = updatedAt
      flow.draftPersistenceStatus = updatedAt ? 'saved' : 'idle'
      flow.draftPersistenceError = null
    }),
    setMediaPreloadLoading: vi.fn(() => {
      flow.mediaPreload = null
      flow.mediaPreloadStatus = 'loading'
      flow.mediaPreloadError = null
    }),
    preferredReportFrame: null as ReportFrameSelection | null,
    selectedReportFrames: null as ReportFrameSelection[] | null,
    addReportFrame: vi.fn((frame: ReportFrameSelection) => {
      flow.selectedReportFrames = [...(flow.selectedReportFrames ?? []), frame]
    }),
    removeReportFrame: vi.fn((frame: ReportFrameSelection) => {
      flow.selectedReportFrames = (flow.selectedReportFrames ?? []).filter((item) => item !== frame)
    }),
    reportFrameSelectionStatus: 'idle',
    setPreferredReportFrame: vi.fn(
      (frame: ReportFrameSelection | null, status: 'idle' | 'loading' | 'ready' | 'error') => {
        flow.preferredReportFrame = frame
        flow.reportFrameSelectionStatus = status
      }
    ),
    setMediaPreload: vi.fn((payload: TimelineLatestPayload | null) => {
      flow.mediaPreload = payload
      flow.mediaPreloadStatus = 'ready'
      flow.mediaPreloadError = null
    }),
    setMediaPreloadError: vi.fn((message: string) => {
      flow.mediaPreload = null
      flow.mediaPreloadStatus = 'error'
      flow.mediaPreloadError = message
    }),
    clearMediaPreload: vi.fn(() => {
      flow.mediaPreload = null
      flow.mediaPreloadStatus = 'idle'
      flow.mediaPreloadError = null
    })
  })

  return flow
}

export const mountedShells: Array<ReturnType<typeof mount>> = []

export function mountShell(routerViewStub: Component | boolean = true) {
  const wrapper = mount(ReportingShell, {
    global: {
      stubs: {
        RouterLink: true,
        RouterView: routerViewStub
      }
    }
  })
  mountedShells.push(wrapper)
  return wrapper
}

export function useReportingShellHarness() {
  afterEach(() => {
    for (const wrapper of mountedShells.splice(0)) wrapper.unmount()
    vi.restoreAllMocks()
  })

  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    hoisted.terminologyStore.bundles = []
    hoisted.terminologyStore.findBundleByKey.mockImplementation((key: string) =>
      hoisted.terminologyStore.bundles.find(
        (bundle) => `${bundle.moduleName}@@${bundle.version}` === key
      ) ?? null
    )
    hoisted.terminologyStore.selectReportingBundle.mockImplementation(function (
      this: typeof hoisted.terminologyStore,
      choice: { moduleName: string; version: string }
    ) {
      const found = this.bundles.find(
        (bundle) => bundle.moduleName === choice.moduleName && bundle.version === choice.version
      )
      if (!found)
        throw new Error(
          'Die gewählte Terminologieversion ist nicht im Terminologieregister verfügbar.'
        )
      this.activeBundle = found
      this.activeModuleName = found.moduleName
      this.activeBundleKey = `${found.moduleName}@@${found.version}`
    })
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: vi.fn(() => 'blob:preview')
    })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: mockFunction() })
    hoisted.knowledgeBaseGraphApi.fetchExaminationReportingContext.mockImplementation(
      async (moduleName: string, version: string, examinationName: string) => ({
        reportTemplates: (await hoisted.reportTemplatesApi.fetchReportTemplatesByExamination(
          moduleName,
          version,
          examinationName
        )) as ReportTemplatePayload[]
      })
    )
    hoisted.knowledgeBaseGraphApi.fetchKnowledgeBaseGraphSnapshot.mockResolvedValue({
      reportTemplates: [],
      concepts: { examination: [] }
    })
    hoisted.timelineApi.fetchPatientTimeline
      .mockReset()
      .mockResolvedValue({ patient: { id: 42 }, count: 0, results: [] })
    hoisted.timelineApi.fetchPatientTimelineLatest.mockReset().mockResolvedValue({
      patient: { id: 42 },
      latestReport: null,
      latestVideo: null,
      latestFrames: []
    })
    hoisted.routeRef.current = reactive({
      path: '/reporting/314/findings',
      params: { patient_examination_id: '314' }
    })
    hoisted.useAuthenticatedVideoStream.mockReturnValue({
      playbackError: ref(null),
      playbackSourceUrl: ref(''),
      playbackMode: ref('idle'),
      isHlsPlayback: computed(() => false)
    })
    hoisted.terminologyStore.activeBundle = {
      moduleName: 'report_template_examples',
      version: '1.0.0',
      medicalField: 'gastroenterology',
      isActive: true
    }
    hoisted.terminologyStore.activeModuleName = 'report_template_examples'
    hoisted.terminologyStore.activeBundleKey = 'report_template_examples@@1.0.0'
    hoisted.terminologyStore.registryActiveBundle = hoisted.terminologyStore.activeBundle
    Object.assign(hoisted.terminologyStore, { registryRevision: 'registry-sha-1' })
    hoisted.terminologyStore.selectedMedicalField = 'gastroenterology'
    hoisted.terminologyStore.loadBundles.mockResolvedValue(undefined)
    hoisted.flowRef.current = reactive(buildFlowStore())
    hoisted.reportingLanguagesApi.fetchReportingLanguages.mockResolvedValue({
      defaultLanguage: 'de',
      languages: [
        { code: 'de', label: 'Deutsch' },
        { code: 'en', label: 'English' }
      ]
    })
    hoisted.findingsApi.getExaminationFindings.mockResolvedValue([])
    hoisted.reportTemplatesApi.fetchReportTemplatesByExamination.mockResolvedValue([
      {
        name: 'default_template',
        examination: 'colonoscopy',
        identity: {
          moduleName: 'report_template_examples',
          knowledgeBaseVersion: '1.0.0',
          templateVersion: null,
          templateHash: null,
          lifecycleStatus: 'published',
          readiness: null
        }
      }
    ])
    hoisted.reportTemplatesApi.fetchReportTemplateByName.mockResolvedValue({
      name: 'default_template',
      examination: 'colonoscopy',
      reportSections: [],
      validators: {
        findingsValidators: [],
        examinationValidators: []
      }
    })
    hoisted.reportDraftApi.fetchPatientExaminationDraft.mockResolvedValue({
      patient_examination_id: 314,
      revision: 0,
      draft: {},
      updated_at: null
    })
    hoisted.reportTemplatesApi.buildReportTemplateRuntimePayload.mockResolvedValue({
      patient: 'patient_42',
      examiners: [],
      examination: 'colonoscopy',
      knowledgeBaseModule: 'report_template_examples',
      knowledgeBaseVersion: null,
      patientFindings: []
    })
    const examinationRows = [
      {
        id: 316,
        examination: 'dermatology',
        examinationId: 11,
        examinationNameDe: 'Dermatologie',
        dateStart: '2026-03-12'
      },
      {
        id: 315,
        examination: 'gastroscopy',
        examinationId: 10,
        examinationNameDe: 'Gastroskopie',
        dateStart: '2026-03-11'
      },
      {
        id: 314,
        examination: 'colonoscopy',
        examinationId: 9,
        examinationNameDe: 'Koloskopie',
        dateStart: '2026-03-10'
      }
    ].map((row) => ({
      ...row,
      patientData: { id: 42 },
      knowledgeBaseModule: 'report_template_examples',
      knowledgeBaseVersion: '1.0.0'
    }))
    hoisted.axiosApi.get.mockImplementation((url: string) => {
      if (url === '/dtypes-api/terminology/report-templates') {
        return Promise.resolve({
          data: {
            revision: 'catalog-v1',
            bundles: [
              {
                moduleName: 'other_reporting',
                version: '2.0.0',
                isActive: false,
                medicalField: 'gastroenterology',
                error: null,
                templates: [
                  {
                    name: 'colonoscopy_template',
                    version: '1.0.0',
                    examination: 'colonoscopy',
                    nameDe: 'Koloskopie',
                    nameEn: 'Colonoscopy'
                  }
                ]
              }
            ]
          }
        })
      }
      if (url.includes('/decoded-stream/')) {
        const frame = Number(url.match(/\/frames\/(\d+)\//)?.[1])
        return Promise.resolve({
          status: 200,
          data: new Blob(['jpeg'], { type: 'image/jpeg' }),
          headers: {
            'content-type': 'image/jpeg',
            'x-frame-number': String(frame),
            'x-frame-timestamp': String(frame / 25)
          }
        })
      }
      if (url === 'patients/') {
        return Promise.resolve({
          data: [
            {
              id: 42,
              firstName: 'Pat',
              lastName: 'Ient'
            }
          ]
        })
      }
      if (url === 'patient-examinations/examinations_dropdown/') {
        return Promise.resolve({
          data: examinationRows.map((row) => ({
            id: row.examinationId,
            name: row.examination,
            nameDe: row.examinationNameDe
          }))
        })
      }
      if (url === 'cases/') {
        const caseResponse: PatientCase = {
          id: 5,
          caseId: 'case-uuid-314',
          patient: 42,
          admissionDate: '2026-03-10T08:00:00Z',
          leaveDate: null,
          isActive: true,
          isClosed: false,
          isDeleted: false,
          patientExaminations: [
            {
              id: 314,
              examination: { id: 9, name: 'colonoscopy', nameDe: 'Koloskopie' },
              patientData: { id: 42 },
              dateStart: '2026-03-10'
            },
            {
              id: 315,
              examination: { id: 10, name: 'gastroscopy', nameDe: 'Gastroskopie' },
              patientData: { id: 42 },
              dateStart: '2026-03-11'
            },
            {
              id: 316,
              examination: { id: 11, name: 'dermatology', nameDe: 'Dermatologie' },
              patientData: { id: 42 },
              dateStart: '2026-03-12'
            }
          ],
          documents: [],
          patientMedications: [],
          patientMedicationSchedules: [],
          patientLabSamples: [],
          patientLabValues: []
        }
        return Promise.resolve({
          data: [caseResponse]
        })
      }
      const examination = examinationRows.find(
        (row) => url === `patient-examinations/${String(row.id)}/`
      )
      if (examination)
        return Promise.resolve({
          data: {
            ...examination,
            examiners: ['dr_house', 'dr_wilson'],
            indications: [{ examinationIndicationId: 7, indicationChoiceId: 8 }]
          }
        })
      if (url === 'patient-examinations/list/')
        return Promise.resolve({ data: { results: examinationRows } })
      return Promise.resolve({ data: { results: [] } })
    })
    hoisted.axiosApi.post.mockResolvedValue({
      data: {
        case: {
          id: 6,
          caseId: 'case-created-401',
          patient: 42,
          admissionDate: '2026-08-20T10:00:00.000Z',
          leaveDate: null,
          isActive: true,
          isClosed: false,
          isDeleted: false,
          patientExaminations: [
            {
              id: 401,
              examination: { id: 9, name: 'colonoscopy', nameDe: 'Koloskopie' },
              patientData: { id: 42 },
              dateStart: '2026-08-20'
            }
          ],
          documents: [],
          patientMedications: [],
          patientMedicationSchedules: [],
          patientLabSamples: [],
          patientLabValues: []
        },
        patientExamination: {
          id: 401,
          examination: { id: 9, name: 'colonoscopy', nameDe: 'Koloskopie' },
          patientData: { id: 42 },
          dateStart: '2026-08-20'
        }
      }
    })
  })
}

export { hoisted }
