/**
 * ReportingShell against the real endoreg-db patient-examination contract.
 *
 * These tests cover both the installed legacy serializer and the extended detail contract, pass responses
 * through the same snake_case -> camelCase conversion as the axios interceptor, and use
 * the real reporting flow store so draft persistence policy and autosave are exercised.
 *
 * Each test asserts the behaviour required for clinical data integrity. A failing test
 * marks a live defect, not a test bug.
 */
import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils'
import camelcaseKeys from 'camelcase-keys'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, reactive, ref } from 'vue'

import ReportingShell from '../ReportingShell.vue'
import ReportingTemplatePicker from '@/components/Reporting/ReportingTemplatePicker.vue'
import type { TerminologyBundleVersion } from '@/api/terminologyApi'
import type { ReportDraftBlob, ReportDraftResponse } from '@/api/reportDraftApi'
import type { ReportTemplatePayload } from '@/types/reportTemplate'
import { useReportingFlowStore, type ReportingRuntimeDraft } from '@/stores/reportingFlowStore'

type UseAuthenticatedVideoStream =
  typeof import('@/composables/useAuthenticatedVideoStream').useAuthenticatedVideoStream

const hoisted = vi.hoisted(() => ({
  routeRef: {
    current: {
      path: '/reporting/314/findings',
      params: { patient_examination_id: '314' },
      query: {},
      hash: ''
    }
  },
  router: { push: vi.fn() },
  axiosApi: {
    get: vi.fn<(url: string, config?: { params?: Record<string, unknown> }) => unknown>(),
    patch: vi.fn<(url: string, payload: unknown) => unknown>(),
    post: vi.fn<(url: string, payload: unknown) => unknown>(),
    put: vi.fn<(url: string, payload: unknown) => unknown>()
  },
  findingsApi: { getExaminationFindings: vi.fn() },
  buildReportTemplateRuntimePayload: vi.fn(),
  knowledgeBaseGraphApi: {
    fetchExaminationReportingContext: vi.fn(),
    fetchKnowledgeBaseGraphSnapshot: vi.fn()
  },
  reportDraftApi: {
    fetchPatientExaminationDraft: vi.fn(),
    savePatientExaminationDraft: vi.fn()
  },
  fetchReportingLanguages: vi.fn(),
  timelineApi: {
    fetchPatientTimelineLatest: vi.fn(),
    fetchPatientTimeline: vi.fn()
  },
  useAuthenticatedVideoStream: vi.fn<UseAuthenticatedVideoStream>(),
  terminologyStore: {
    bundles: [] as TerminologyBundleVersion[],
    activeBundle: null as TerminologyBundleVersion | null,
    loading: false,
    selecting: false,
    importing: false,
    error: null as string | null,
    registryRevision: 'registry-sha-1',
    selectedMedicalField: 'gastroenterology',
    lastSelectionCounts: null as Record<string, number> | null,
    activeModuleName: '',
    activeBundleKey: '',
    activeBundleLabel: 'Standard-Terminologie',
    filteredBundles: [] as TerminologyBundleVersion[],
    medicalFieldLabel: 'Gastroenterologie',
    medicalFieldOptions: [{ value: 'gastroenterology', label: 'Gastroenterologie' }],
    bundleKey: vi.fn(
      (bundle: Pick<TerminologyBundleVersion, 'moduleName' | 'version'>) =>
        `${bundle.moduleName}@@${bundle.version}`
    ),
    findBundleByKey: vi.fn(),
    importBundle: vi.fn(),
    importBundles: vi.fn(),
    importBundleFolder: vi.fn(),
    importBundleFolders: vi.fn(),
    loadBundles: vi.fn(),
    selectBundle: vi.fn(),
    selectReportingBundle: vi.fn(),
    setMedicalField: vi.fn()
  },
  runtimeLogger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn<(event: string, context?: Record<string, unknown>) => void>(),
    error: vi.fn()
  }
}))

vi.mock('@/utils/runtimeLogger', () => ({
  createRuntimeLogger: () => hoisted.runtimeLogger
}))

vi.mock('@/stores/terminologyStore', async () => {
  const { reactive: makeReactive } = await vi.importActual<typeof import('vue')>('vue')
  const terminologyStore = makeReactive(hoisted.terminologyStore)
  return {
    terminologyBatchImportMessage: (result: { imported: unknown[] }) =>
      `${String(result.imported.length)} Pakete installiert`,
    useTerminologyStore: () => terminologyStore
  }
})

vi.mock('vue-router', async () => {
  const actual = await vi.importActual<typeof import('vue-router')>('vue-router')
  return {
    ...actual,
    useRoute: () => hoisted.routeRef.current,
    useRouter: () => hoisted.router
  }
})

// Mirrors the production response interceptor: every response body is camelCased.
vi.mock('@/api/axiosInstance', () => {
  const toClient = (data: unknown): unknown => {
    if (Array.isArray(data)) return data.map(toClient)
    if (data && typeof data === 'object' && !(data instanceof Blob)) {
      return camelcaseKeys(data as Record<string, unknown>, { deep: true })
    }
    return data
  }
  const wrap =
    <Args extends unknown[]>(fn: (...args: Args) => unknown) =>
    async (...args: Args) => {
      const response = (await fn(...args)) as { data?: unknown } | undefined
      return response ? { ...response, data: toClient(response.data) } : response
    }
  return {
    default: {
      get: wrap(hoisted.axiosApi.get),
      patch: wrap(hoisted.axiosApi.patch),
      post: wrap(hoisted.axiosApi.post),
      put: wrap(hoisted.axiosApi.put)
    },
    r: (value: string) => value,
    dtypesApi: (value: string) => `/dtypes-api/${value}`
  }
})

vi.mock('@/api/findingsApi', () => ({
  findingsApi: { getExaminationFindings: hoisted.findingsApi.getExaminationFindings }
}))

vi.mock('@/api/reportTemplatesApi', () => ({
  buildReportTemplateRuntimePayload: hoisted.buildReportTemplateRuntimePayload,
  describeReportTemplateTitle: (name: string) => name,
  getReportTemplateDisplayName: (template: { name: string }) => template.name,
  getReportTemplateSectionDisplayName: (section: { name: string }) => section.name
}))

vi.mock('@/api/knowledgeBaseGraphApi', () => ({
  fetchExaminationReportingContext: hoisted.knowledgeBaseGraphApi.fetchExaminationReportingContext,
  fetchKnowledgeBaseGraphSnapshot: hoisted.knowledgeBaseGraphApi.fetchKnowledgeBaseGraphSnapshot
}))

vi.mock('@/api/reportDraftApi', () => ({
  fetchPatientExaminationDraft: hoisted.reportDraftApi.fetchPatientExaminationDraft,
  savePatientExaminationDraft: hoisted.reportDraftApi.savePatientExaminationDraft
}))

vi.mock('@/api/reportingLanguagesApi', () => ({
  fetchReportingLanguages: hoisted.fetchReportingLanguages
}))

vi.mock('@/api/reportingTimelineApi', async (original) => ({
  ...(await original<typeof import('@/api/reportingTimelineApi')>()),
  fetchPatientTimelineLatest: hoisted.timelineApi.fetchPatientTimelineLatest,
  fetchPatientTimeline: hoisted.timelineApi.fetchPatientTimeline
}))

vi.mock('@/composables/useAuthenticatedVideoStream', () => ({
  useAuthenticatedVideoStream: hoisted.useAuthenticatedVideoStream
}))

// ---------------------------------------------------------------------------
// Backend contract fixtures
// ---------------------------------------------------------------------------

/** Legacy wire contract before the addition of the read-only examination ID. */
const PATIENT_EXAMINATION_SERIALIZER_OUTPUT_FIELDS = [
  'id',
  'patient_data',
  'examination',
  'date_start',
  'date_end',
  'knowledge_base_module',
  'knowledge_base_version',
  'patient_name',
  'examination_name',
  'examination_name_de'
] as const

type SerializedPatientExamination = Record<
  (typeof PATIENT_EXAMINATION_SERIALIZER_OUTPUT_FIELDS)[number],
  unknown
>

const EXAMINATIONS = [
  { id: 9, name: 'colonoscopy', nameDe: 'Koloskopie' },
  { id: 10, name: 'gastroscopy', nameDe: 'Gastroskopie' }
] as const

const DEFAULT_BUNDLE: TerminologyBundleVersion = {
  moduleName: 'report_template_examples',
  version: '1.0.0',
  medicalField: 'gastroenterology',
  isActive: true
}
const OTHER_BUNDLE: TerminologyBundleVersion = {
  moduleName: 'other_reporting',
  version: '2.0.0',
  medicalField: 'gastroenterology',
  isActive: false
}

function serializedPatientExamination(
  id: number,
  options: {
    examination?: string | null
    dateStart?: string
    knowledgeBase?: TerminologyBundleVersion | null
  } = {}
): SerializedPatientExamination {
  const examination = options.examination === undefined ? 'colonoscopy' : options.examination
  const knowledgeBase = options.knowledgeBase === undefined ? DEFAULT_BUNDLE : options.knowledgeBase
  return {
    id,
    patient_data: { id: 42, first_name: 'Pat', last_name: 'Ient' },
    examination,
    date_start: options.dateStart ?? '2026-03-10',
    date_end: null,
    ...serializedKnowledgeBase(knowledgeBase),
    patient_name: 'Pat Ient',
    ...serializedExaminationNames(examination)
  }
}

function serializedKnowledgeBase(bundle: TerminologyBundleVersion | null) {
  return {
    knowledge_base_module: bundle ? bundle.moduleName : '',
    knowledge_base_version: bundle ? bundle.version : ''
  }
}

function serializedExaminationNames(examination: string | null) {
  const catalogEntry = EXAMINATIONS.find((entry) => entry.name === examination)
  return {
    examination_name: examination ?? '',
    examination_name_de: catalogEntry ? catalogEntry.nameDe : null
  }
}

function publishedTemplate(
  name: string,
  bundle: TerminologyBundleVersion = DEFAULT_BUNDLE
): ReportTemplatePayload {
  return {
    name,
    examination: 'colonoscopy',
    identity: {
      moduleName: bundle.moduleName,
      knowledgeBaseVersion: bundle.version,
      templateVersion: '1',
      templateHash: `${name}-hash`,
      lifecycleStatus: 'published',
      readiness: null
    }
  } as ReportTemplatePayload
}

const TEMPLATE_IDENTITY = publishedTemplate('default_template').identity

/**
 * Contract key (`patient_<patient_data.id>`) and the legacy key that drafts persisted before
 * the shell read `patient_data` still carry. Both must be handled consistently.
 */
const PATIENT_KEYS = ['patient_42', 'patient_examination_314'] as const

const INDICATIONS = [{ examinationIndicationId: 7, indicationChoiceId: 8 }]
const SECTION_DRAFTS = {
  findings: { note: 'Befundnotiz', includePatientData: true, includeExaminationData: true }
}

function persistedDraftDocument(): ReportDraftBlob {
  return {
    moduleName: DEFAULT_BUNDLE.moduleName,
    templateName: 'default_template',
    templateIdentity: TEMPLATE_IDENTITY,
    indications: INDICATIONS,
    templateSectionDrafts: SECTION_DRAFTS,
    selectedReportLanguage: 'de',
    activeReportId: 77,
    reportTextMode: 'manual',
    renderedText: 'Persistierter Berichtstext',
    payload: {
      patient: 'patient_42',
      examiners: [],
      examination: 'colonoscopy',
      knowledgeBaseModule: DEFAULT_BUNDLE.moduleName,
      knowledgeBaseVersion: DEFAULT_BUNDLE.version,
      patientFindings: []
    }
  }
}

type Backend = {
  details: Map<number, SerializedPatientExamination>
  cases: unknown[]
  drafts: Map<number, ReportDraftResponse>
}

let backend: Backend

/** Paginated like `PatientExaminationListView.list` (default limit 20, ordered by -date_start, -id). */
function listPatientExaminations(params: Record<string, unknown> = {}) {
  const rows = [...backend.details.values()]
    .filter(
      (row) =>
        !params.patient_id || (row.patient_data as { id: number }).id === Number(params.patient_id)
    )
    .sort(
      (left, right) =>
        String(right.date_start).localeCompare(String(left.date_start)) ||
        Number(right.id) - Number(left.id)
    )
  const limit = Number(params.limit ?? 20)
  const offset = Number(params.offset ?? 0)
  return {
    results: rows.slice(offset, offset + limit),
    total_count: rows.length,
    limit,
    offset,
    has_more: offset + limit < rows.length
  }
}

function installBackend() {
  hoisted.axiosApi.get.mockImplementation((url, config) => {
    if (url === 'patients/') {
      return Promise.resolve({ data: [{ id: 42, first_name: 'Pat', last_name: 'Ient' }] })
    }
    if (url === 'patient-examinations/examinations_dropdown/') {
      return Promise.resolve({
        data: EXAMINATIONS.map((entry) => ({
          id: entry.id,
          name: entry.name,
          name_de: entry.nameDe
        }))
      })
    }
    if (url === 'patient-examinations/list/') {
      return Promise.resolve({ data: listPatientExaminations(config?.params) })
    }
    const detailMatch = url.match(/^patient-examinations\/(\d+)\/$/)
    if (detailMatch) {
      const detail = backend.details.get(Number(detailMatch[1]))
      return detail
        ? Promise.resolve({ data: structuredClone(detail) })
        : Promise.reject(Object.assign(new Error('Not found'), { response: { status: 404 } }))
    }
    if (url === 'cases/') {
      return Promise.resolve({ data: backend.cases })
    }
    if (url === '/dtypes-api/terminology/report-templates') {
      return Promise.resolve({
        data: {
          revision: 'catalog-v1',
          bundles: [DEFAULT_BUNDLE, OTHER_BUNDLE].map((bundle) => ({
            module_name: bundle.moduleName,
            version: bundle.version,
            is_active: bundle.isActive,
            medical_field: 'gastroenterology',
            error: null,
            templates: [
              {
                name: bundle === DEFAULT_BUNDLE ? 'default_template' : 'colonoscopy_template',
                version: '1',
                examination: 'colonoscopy',
                name_de: 'Koloskopie',
                name_en: 'Colonoscopy'
              }
            ]
          }))
        }
      })
    }
    return Promise.resolve({ data: { results: [] } })
  })
  hoisted.reportDraftApi.fetchPatientExaminationDraft.mockImplementation(
    (patientExaminationId: number) =>
      Promise.resolve(
        structuredClone(
          backend.drafts.get(patientExaminationId) ?? {
            patient_examination_id: patientExaminationId,
            revision: 0,
            draft: {},
            updated_at: null
          }
        )
      )
  )
  hoisted.reportDraftApi.savePatientExaminationDraft.mockImplementation(
    (params: { patientExaminationId: number; expectedRevision: number }) =>
      Promise.resolve({
        patientExaminationId: params.patientExaminationId,
        revision: params.expectedRevision + 1,
        draft: {},
        updatedAt: '2026-11-25T12:00:00.000Z'
      })
  )
}

function activateBundle(bundle: TerminologyBundleVersion | null) {
  const store = reactive(hoisted.terminologyStore)
  store.activeBundle = bundle ? { ...bundle, isActive: true } : null
  store.activeModuleName = bundle?.moduleName ?? ''
  store.activeBundleKey = bundle ? `${bundle.moduleName}@@${bundle.version}` : ''
}

function setRoute(patientExaminationId: number) {
  hoisted.routeRef.current.path = `/reporting/${String(patientExaminationId)}/findings`
  hoisted.routeRef.current.params = { patient_examination_id: String(patientExaminationId) }
}

/** Context the worklist hands over: the backend exposes no examination id to pass along. */
function enterFromWorklist(
  flow: ReturnType<typeof useReportingFlowStore>,
  patientExaminationId = 314,
  selectedExaminationId: number | null = null
) {
  flow.setPatientExaminationContext({
    patientExaminationId,
    selectedPatientId: 42,
    selectedExaminationId,
    preserveTemplateSelection: true
  })
}

const mounted: Array<ReturnType<typeof mount>> = []
function mountShell() {
  const wrapper = mount(ReportingShell, {
    global: { stubs: { RouterLink: RouterLinkStub, RouterView: true } }
  })
  mounted.push(wrapper)
  return wrapper
}

function savedDraftsFor(patientExaminationId: number) {
  return hoisted.reportDraftApi.savePatientExaminationDraft.mock.calls
    .map(([params]) => params as { patientExaminationId: number; indications: unknown })
    .filter((params) => params.patientExaminationId === patientExaminationId)
}

describe('ReportingShell against the endoreg-db PatientExaminationSerializer contract', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    sessionStorage.clear()
    localStorage.clear()
    setActivePinia(createPinia())
    backend = {
      details: new Map([
        [314, serializedPatientExamination(314)],
        [
          315,
          serializedPatientExamination(315, { examination: 'gastroscopy', dateStart: '2026-03-11' })
        ]
      ]),
      cases: [],
      drafts: new Map()
    }
    installBackend()
    hoisted.routeRef.current = reactive({
      path: '/reporting/314/findings',
      params: { patient_examination_id: '314' },
      query: {},
      hash: ''
    })
    hoisted.terminologyStore.bundles = [DEFAULT_BUNDLE, OTHER_BUNDLE]
    hoisted.terminologyStore.filteredBundles = [DEFAULT_BUNDLE, OTHER_BUNDLE]
    hoisted.terminologyStore.error = null
    activateBundle(DEFAULT_BUNDLE)
    hoisted.terminologyStore.loadBundles.mockResolvedValue(undefined)
    hoisted.terminologyStore.selectReportingBundle.mockImplementation(
      (choice: { moduleName: string; version: string }) => {
        const found = hoisted.terminologyStore.bundles.find(
          (bundle) => bundle.moduleName === choice.moduleName && bundle.version === choice.version
        )
        if (!found) throw new Error('Terminologieversion nicht verfügbar.')
        activateBundle(found)
      }
    )
    hoisted.knowledgeBaseGraphApi.fetchExaminationReportingContext.mockImplementation(
      (moduleName: string, version: string) =>
        Promise.resolve({
          reportTemplates:
            moduleName === OTHER_BUNDLE.moduleName && version === OTHER_BUNDLE.version
              ? [publishedTemplate('colonoscopy_template', OTHER_BUNDLE)]
              : [publishedTemplate('default_template')],
          concepts: null
        })
    )
    hoisted.knowledgeBaseGraphApi.fetchKnowledgeBaseGraphSnapshot.mockResolvedValue({
      reportTemplates: [],
      concepts: { examination: [] }
    })
    hoisted.findingsApi.getExaminationFindings.mockResolvedValue([])
    hoisted.buildReportTemplateRuntimePayload.mockImplementation(
      (input: {
        moduleName: string
        patient: string
        examiners: string[]
        examination: string
        knowledgeBaseVersion: string
      }) =>
        Promise.resolve({
          patient: input.patient,
          examiners: input.examiners,
          examination: input.examination,
          knowledgeBaseModule: input.moduleName,
          knowledgeBaseVersion: input.knowledgeBaseVersion,
          patientFindings: []
        })
    )
    hoisted.fetchReportingLanguages.mockResolvedValue({
      defaultLanguage: 'de',
      languages: [{ code: 'de', label: 'Deutsch' }]
    })
    hoisted.timelineApi.fetchPatientTimelineLatest.mockResolvedValue({
      patient: { id: 42 },
      latestReport: null,
      latestVideo: null,
      latestFrames: []
    })
    hoisted.timelineApi.fetchPatientTimeline.mockResolvedValue({
      patient: { id: 42 },
      count: 0,
      results: []
    })
    hoisted.useAuthenticatedVideoStream.mockReturnValue({
      playbackError: ref(null),
      playbackSourceUrl: ref(''),
      playbackMode: ref('idle'),
      isHlsPlayback: computed(() => false)
    })
    vi.spyOn(window, 'confirm').mockReturnValue(true)
  })

  afterEach(() => {
    for (const wrapper of mounted.splice(0)) wrapper.unmount()
    vi.restoreAllMocks()
  })

  it('keeps the older serializer response usable without the new detail fields', () => {
    expect(Object.keys(serializedPatientExamination(314)).sort()).toEqual(
      [...PATIENT_EXAMINATION_SERIALIZER_OUTPUT_FIELDS].sort()
    )
  })

  describe('patient identity', () => {
    it('keys the runtime payload by the patient from patient_data', async () => {
      enterFromWorklist(useReportingFlowStore())
      mountShell()
      await flushPromises()

      expect(hoisted.buildReportTemplateRuntimePayload).toHaveBeenCalledWith(
        expect.objectContaining({ patient: 'patient_42' })
      )
    })

    it('seeds a new draft from the detail examiner identifiers and selected indications', async () => {
      const detail = {
        ...serializedPatientExamination(314), examination_id: 9, examiners: ['examiner_17'],
        patient_interventions: ['biopsy'],
        indications: [{ examination_indication_id: 7, indication_choice_id: 8 }]
      }
      backend.details.set(314, detail)
      const flow = useReportingFlowStore()
      enterFromWorklist(flow)
      mountShell()
      await flushPromises()
      expect(flow.currentRuntimeDraft?.payload.examiners).toEqual(['examiner_17'])
      expect(flow.currentRuntimeDraft?.payload.patientInterventions).toEqual(['biopsy'])
      expect(flow.indications).toEqual(INDICATIONS)
    })

    it('loads media for a verified examination that has no clinical case', async () => {
      enterFromWorklist(useReportingFlowStore())
      mountShell()
      await flushPromises()

      expect(hoisted.timelineApi.fetchPatientTimelineLatest).toHaveBeenCalledWith({
        patientId: 42,
        patientExaminationId: 314
      })
    })

    it('allows overwriting the template binding of the current examination', async () => {
      const flow = useReportingFlowStore()
      enterFromWorklist(flow)
      hoisted.axiosApi.patch.mockImplementation((url: string, payload: unknown) => {
        const id = Number(url.match(/(\d+)/)?.[1])
        const current = requireDetail(id)
        const body = payload as { knowledge_base_module: string; knowledge_base_version: string }
        const updated = {
          ...current,
          knowledge_base_module: body.knowledge_base_module,
          knowledge_base_version: body.knowledge_base_version
        }
        backend.details.set(id, updated)
        return Promise.resolve({
          data: { ...updated, message: 'Examination updated successfully' }
        })
      })
      const wrapper = mountShell()
      await flushPromises()

      await wrapper.get('[data-testid="report-template-overwrite"]').trigger('click')
      await flushPromises()
      wrapper.getComponent(ReportingTemplatePicker).vm.$emit('select', {
        ...OTHER_BUNDLE,
        template: { name: 'colonoscopy_template', examination: 'colonoscopy' }
      })
      await flushPromises()
      await wrapper.get('[data-testid="confirm-template-overwrite"]').trigger('click')
      await flushPromises()

      expect(wrapper.text()).not.toContain('Die Vorlage gehört nicht zur aktuellen Untersuchung')
      expect(hoisted.axiosApi.patch).toHaveBeenCalledWith('patient-examinations/314/', {
        knowledge_base_module: OTHER_BUNDLE.moduleName,
        knowledge_base_version: OTHER_BUNDLE.version
      })
    })
  })

  describe('examination identity and finding catalog', () => {
    it('loads the finding catalog of the examination named by the serializer', async () => {
      enterFromWorklist(useReportingFlowStore())
      mountShell()
      await flushPromises()

      const requestedExaminationIds = hoisted.findingsApi.getExaminationFindings.mock.calls.map(
        ([examinationId]) => examinationId as number
      )
      expect(requestedExaminationIds).toContain(9)
    })

    it('never loads the catalog of a previously selected examination type', async () => {
      // The previous context was a gastroscopy (examination 10); the opened record is a colonoscopy.
      enterFromWorklist(useReportingFlowStore(), 314, 10)
      mountShell()
      await flushPromises()

      const requestedExaminationIds = hoisted.findingsApi.getExaminationFindings.mock.calls.map(
        ([examinationId]) => examinationId as number
      )
      expect(requestedExaminationIds).not.toContain(10)
      expect(useReportingFlowStore().selectedExaminationId).not.toBe(10)
    })
  })

  describe('persisted draft integrity', () => {
    it('warns before reloading the editor only while text is unsaved', async () => {
      const flow = useReportingFlowStore()
      enterFromWorklist(flow)
      hoisted.routeRef.current.path = '/reporting/314/report-editor'
      const wrapper = mountShell()
      await flushPromises()
      const canLeave = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
      expect(canLeave()).toBe(true)
      expect(savedDraftsFor(314)).toHaveLength(0)
      flow.setRenderedReportText('Entwurf', 'manual')
      expect(canLeave()).toBe(false)
      await flow.flushDraftAutosave()
      expect(savedDraftsFor(314)).toHaveLength(1)
      expect(canLeave()).toBe(true)
      flow.setRenderedReportText('Überarbeitet', 'manual')
      wrapper.unmount()
      expect(canLeave()).toBe(true)
    })

    function seedCachedVerifiedDraft(flow: ReturnType<typeof useReportingFlowStore>) {
      const document = persistedDraftDocument()
      backend.drafts.set(314, {
        patient_examination_id: 314,
        revision: 3,
        draft: document,
        updated_at: '2026-11-20T10:00:00.000Z'
      })
      enterFromWorklist(flow)
      const cached: ReportingRuntimeDraft = {
        draftId: 'draft_314',
        patientExaminationId: 314,
        moduleName: DEFAULT_BUNDLE.moduleName,
        templateName: 'default_template',
        templateIdentity: TEMPLATE_IDENTITY,
        payload: document.payload as ReportingRuntimeDraft['payload'],
        hydratedFrom: 'draft_api',
        verificationStatus: 'verified',
        persistencePolicy: 'persistable',
        updatedAt: '2026-11-20T10:00:00.000Z',
        revision: 3
      }
      flow.setRuntimeDraft(cached)
      flow.applyBackendDraftDocument(document)
      flow.markDraftPersistenceHydrated('2026-11-20T10:00:00.000Z', 3)
    }

    it('keeps indications, section notes and report text when a cached draft is reactivated', async () => {
      const flow = useReportingFlowStore()
      seedCachedVerifiedDraft(flow)

      mountShell()
      await flushPromises()
      await flow.flushDraftAutosave()
      await flushPromises()

      expect(flow.indications).toEqual(INDICATIONS)
      expect(flow.templateSectionDrafts).toEqual(SECTION_DRAFTS)
      expect(flow.renderedReportText).toBe('Persistierter Berichtstext')
      for (const saved of savedDraftsFor(314)) {
        expect(saved).toMatchObject({
          indications: INDICATIONS,
          templateSectionDrafts: SECTION_DRAFTS,
          renderedText: 'Persistierter Berichtstext',
          activeReportId: 77
        })
      }
    })

    it('keeps persisted indications after switching to another examination and back', async () => {
      const flow = useReportingFlowStore()
      seedCachedVerifiedDraft(flow)
      mountShell()
      await flushPromises()

      setRoute(315)
      await flushPromises()
      setRoute(314)
      await flushPromises()
      await flow.flushDraftAutosave()
      await flushPromises()

      expect(flow.patientExaminationId).toBe(314)
      expect(flow.indications).toEqual(INDICATIONS)
      for (const saved of savedDraftsFor(314)) {
        expect(saved).toMatchObject({
          indications: INDICATIONS,
          templateSectionDrafts: SECTION_DRAFTS
        })
      }
    })

    it.each(['unpublished', 'changed digest', 'missing digest', 'missing version'] as const)(
      'keeps a saved draft readable and blocks editing when its template is %s',
      async (change) => {
        const template = publishedTemplate('default_template')
        const document = persistedDraftDocument()
        if (change === 'changed digest') template.identity.templateHash = 'different-digest'
        if (change === 'missing digest') {
          document.templateIdentity = { ...TEMPLATE_IDENTITY, templateHash: null }
        }
        if (change === 'missing version') {
          document.templateIdentity = { ...TEMPLATE_IDENTITY, templateVersion: null }
        }
        hoisted.knowledgeBaseGraphApi.fetchExaminationReportingContext.mockResolvedValue({
          reportTemplates: change === 'unpublished' ? [] : [template],
          concepts: null
        })
        backend.drafts.set(314, {
          patient_examination_id: 314,
          revision: 3,
          draft: document
        })
        const flow = useReportingFlowStore()
        enterFromWorklist(flow)
        const wrapper = mountShell()
        await flushPromises()

        const readOnly = wrapper.get('[data-testid="read-only-report-draft"]')
        expect(readOnly.text()).toContain('Persistierter Berichtstext')
        expect(readOnly.text()).toContain('Befundnotiz')
        expect(readOnly.getComponent(RouterLinkStub).props('to')).toMatchObject({
          path: '/reporting/314/finalized'
        })
        expect(wrapper.find('router-view-stub').exists()).toBe(false)
        expect(flow.currentRuntimeDraft).toMatchObject({
          verificationStatus: 'unverified',
          persistencePolicy: 'blocked_until_verified',
          revision: 3
        })
        expect(flow.indications).toEqual(INDICATIONS)
        expect(flow.selectedTemplateName).toBeNull()
        await flow.flushDraftAutosave()
        expect(savedDraftsFor(314)).toHaveLength(0)
        hoisted.routeRef.current.path = '/reporting/314/finalized'
        await flushPromises()
        expect(wrapper.find('router-view-stub').exists()).toBe(true)
      }
    )

    it('restores a version-matched draft when both template identities predate digests', async () => {
      const template = publishedTemplate('default_template')
      template.identity.templateHash = null
      hoisted.knowledgeBaseGraphApi.fetchExaminationReportingContext.mockResolvedValue({
        reportTemplates: [template],
        concepts: null
      })
      backend.drafts.set(314, {
        patient_examination_id: 314,
        revision: 3,
        draft: { ...persistedDraftDocument(), templateIdentity: template.identity }
      })
      const flow = useReportingFlowStore()
      enterFromWorklist(flow)
      mountShell()
      await flushPromises()

      expect(flow.currentRuntimeDraft?.verificationStatus).toBe('verified')
      expect(flow.renderedReportText).toBe('Persistierter Berichtstext')
      expect(savedDraftsFor(314)).toHaveLength(0)
    })

    it('preserves saved indications when replacing a template with a stale digest', async () => {
      const confirm = vi.spyOn(window, 'confirm')
      const template = publishedTemplate('default_template')
      template.identity.templateHash = 'new-digest'
      hoisted.knowledgeBaseGraphApi.fetchExaminationReportingContext.mockResolvedValue({
        reportTemplates: [template],
        concepts: null
      })
      backend.drafts.set(314, {
        patient_examination_id: 314,
        revision: 3,
        draft: persistedDraftDocument()
      })
      const flow = useReportingFlowStore()
      enterFromWorklist(flow)
      const wrapper = mountShell()
      await flushPromises()

      await wrapper.get('[data-testid="report-template-select"]').setValue(template.name)
      await flushPromises()
      await flow.flushDraftAutosave()

      expect(confirm).toHaveBeenCalled()
      expect(wrapper.find('[data-testid="read-only-report-draft"]').exists()).toBe(false)
      expect(flow.currentRuntimeDraft).toMatchObject({
        verificationStatus: 'verified',
        templateIdentity: { templateHash: 'new-digest' }
      })
      expect(savedDraftsFor(314)).toEqual([
        expect.objectContaining({ expectedRevision: 3, indications: INDICATIONS })
      ])
    })

    it('does not expose saved content when the draft belongs to a different patient', async () => {
      const document = persistedDraftDocument()
      document.payload = { ...(document.payload as Record<string, unknown>), patient: 'patient_99' }
      backend.drafts.set(314, { patient_examination_id: 314, revision: 3, draft: document })
      const flow = useReportingFlowStore()
      enterFromWorklist(flow)
      const wrapper = mountShell()
      await flushPromises()

      expect(wrapper.text()).toContain(
        'Der gespeicherte Entwurf gehört nicht zur aktuellen Patientenuntersuchung.'
      )
      expect(wrapper.text()).not.toContain('Persistierter Berichtstext')
      expect(flow.currentRuntimeDraft).toBeNull()
      expect(savedDraftsFor(314)).toHaveLength(0)
    })

    // Run with both patient keys so a patient-key mismatch cannot mask this check by
    // rejecting the draft for an unrelated reason.
    it.each(PATIENT_KEYS)(
      'does not verify a persisted draft that has no knowledge-base module provenance (%s)',
      async (patientKey) => {
        const document = persistedDraftDocument()
        // Only the module provenance is missing; version, template name and revision still match.
        delete document.moduleName
        document.templateIdentity = { ...TEMPLATE_IDENTITY, moduleName: null }
        document.payload = {
          ...(document.payload as Record<string, unknown>),
          patient: patientKey,
          knowledgeBaseModule: null
        }
        backend.drafts.set(314, {
          patient_examination_id: 314,
          revision: 2,
          draft: document,
          updated_at: '2026-11-20T10:00:00.000Z'
        })
        const flow = useReportingFlowStore()
        enterFromWorklist(flow)
        mountShell()
        await flushPromises()

        expect(flow.currentRuntimeDraft?.verificationStatus).not.toBe('verified')
        expect(flow.currentRuntimeDraft?.persistencePolicy).toBe('blocked_until_verified')
      }
    )
  })

  describe('annotation without terminology', () => {
    it.each(PATIENT_KEYS)(
      'keeps a reactivated annotation-only draft persistable (%s)',
      async (patientKey) => {
        activateBundle(null)
        backend.details.set(314, serializedPatientExamination(314, { knowledgeBase: null }))
        const annotationPayload = {
          patient: patientKey,
          examiners: [],
          examination: 'colonoscopy',
          knowledgeBaseModule: null,
          knowledgeBaseVersion: null,
          patientFindings: []
        }
        const flow = useReportingFlowStore()
        enterFromWorklist(flow)
        flow.setRuntimeDraft({
          draftId: 'draft_314',
          patientExaminationId: 314,
          moduleName: '',
          templateName: null,
          templateIdentity: null,
          payload: structuredClone(annotationPayload),
          hydratedFrom: 'backend_context',
          verificationStatus: 'unverified',
          persistencePolicy: 'persistable',
          updatedAt: '2026-11-20T10:00:00.000Z',
          revision: 1
        })
        flow.markDraftPersistenceHydrated('2026-11-20T10:00:00.000Z', 1)
        backend.drafts.set(314, {
          patient_examination_id: 314,
          revision: 1,
          draft: { payload: annotationPayload },
          updated_at: '2026-11-20T10:00:00.000Z'
        })

        mountShell()
        await flushPromises()

        expect(flow.currentRuntimeDraft?.persistencePolicy).toBe('persistable')
        flow.setIndications(INDICATIONS)
        await flow.flushDraftAutosave()
        expect(savedDraftsFor(314)).toHaveLength(1)
      }
    )
  })

  describe('patient examination context', () => {
    it('uses the worklist selection even if a different examination is first in date order', async () => {
      const flow = useReportingFlowStore()
      expect(listPatientExaminations().results[0].id).toBe(315)
      enterFromWorklist(flow, 314)
      mountShell()
      await flushPromises()
      expect(flow.patientExaminationId).toBe(314)
      expect(flow.currentRuntimeDraft?.payload.examination).toBe('colonoscopy')
    })

    it('loads all pages of the persisted examination list', async () => {
      for (let index = 0; index < 23; index += 1) {
        const id = 400 + index
        backend.details.set(
          id,
          serializedPatientExamination(id, {
            dateStart: `2025-01-${String(index + 1).padStart(2, '0')}`
          })
        )
      }
      enterFromWorklist(useReportingFlowStore())
      backend.cases = [
        {
          id: 5,
          case_id: 'case-uuid-314',
          patient: 42,
          admission_date: '2026-03-10T08:00:00Z',
          leave_date: null,
          is_active: true,
          is_closed: false,
          is_deleted: false,
          patient_examinations: [backend.details.get(314)],
          documents: [],
          patient_medications: [],
          patient_medication_schedules: [],
          patient_lab_samples: [],
          patient_lab_values: []
        }
      ]
      mountShell()
      await flushPromises()

      const listCalls = hoisted.axiosApi.get.mock.calls.filter(
        ([url]) => url === 'patient-examinations/list/'
      )
      const fetchedIds = new Set(
        listCalls.flatMap(([, config]) =>
          listPatientExaminations(config?.params).results.map((row) => row.id)
        )
      )
      expect(fetchedIds.size).toBe(backend.details.size)
    })
  })

  describe('pinned knowledge-base resume', () => {
    it('resumes an examination pinned to another installed bundle without a superseded notice', async () => {
      backend.details.set(314, serializedPatientExamination(314, { knowledgeBase: OTHER_BUNDLE }))
      enterFromWorklist(useReportingFlowStore())
      const wrapper = mountShell()
      await flushPromises()

      const supersededEvents = hoisted.runtimeLogger.warn.mock.calls.filter(
        ([event]) => event === 'evaluation-superseded'
      )
      expect(supersededEvents).toEqual([])
      expect(hoisted.reportDraftApi.fetchPatientExaminationDraft).toHaveBeenCalledTimes(1)
      expect(wrapper.text()).not.toContain('veraltete Reporting-Anfrage wurde verworfen')
      expect(useReportingFlowStore().currentRuntimeDraft).toMatchObject({
        templateName: 'colonoscopy_template',
        verificationStatus: 'verified'
      })
    })
  })
})

function requireDetail(id: number): SerializedPatientExamination {
  const detail = backend.details.get(id)
  if (!detail) throw new Error(`Missing patient examination ${String(id)} fixture.`)
  return detail
}
