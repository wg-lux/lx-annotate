import axiosInstance from '@/api/axiosInstance'
import { useStudyVocabularyStore } from '@/stores/studyVocabularyStore'
import { useStudySelectionStore } from '@/stores/studySelectionStore'
import AnalyticsFrame from '@/components/AnalyticsFrame.vue'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchAnnotationLabelCatalog } from '@/api/annotationLabelsApi'
import { fetchKnowledgeBaseGraphSnapshot } from '@/api/knowledgeBaseGraphApi'
import { fetchTerminologyBundles } from '@/api/terminologyApi'
import { emptyStudyMetadata, previewStudyCohort } from '@/api/studyCohortApi'
import { normalizeCoreConceptCollection } from '@/api/coreConcepts'
import { clearStudyTerminologyConceptCache } from '@/composables/useStudyTerminologyConcepts'
import { useTerminologyStore } from '@/stores/terminologyStore'

const hoisted = vi.hoisted(() => ({
  fetchStudyCohortPreview: vi.fn(),
  fetchVocabularyTargets: vi.fn(),
  publishVocabulary: vi.fn(),
  fetchStudyCenters: vi.fn(),
  fetchStudyCohorts: vi.fn(),
  fetchStudyDefinition: vi.fn(),
  fetchStudyStatistics: vi.fn(),
  studyCaptureCoverage: vi.fn(),
  fetchStudyLedgerWorkbook: vi.fn(),
  saveDownload: vi.fn(),
  fetchAiDatasetOptions: vi.fn(),
  saveStudyCohort: vi.fn(),
  deleteStudy: vi.fn(),
  routerPush: vi.fn()
}))

vi.mock('@/api/studyExportApi', () => ({ fetchStudyLedgerWorkbook: hoisted.fetchStudyLedgerWorkbook }))
vi.mock('@/utils/saveDownload', () => ({ saveDownload: hoisted.saveDownload }))
vi.mock('@/components/AiDataset/DatasetManager.vue', () => ({
  default: { template: '<div />', methods: { reload: vi.fn() } }
}))
vi.mock('@/api/studyCohortApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/studyCohortApi')>()),
  previewStudyCohort: hoisted.fetchStudyCohortPreview,
  fetchVocabularyTargets: hoisted.fetchVocabularyTargets,
  publishVocabulary: hoisted.publishVocabulary,
  fetchStudyCenters: hoisted.fetchStudyCenters,
  fetchStudyCohorts: hoisted.fetchStudyCohorts,
  fetchStudyDefinition: hoisted.fetchStudyDefinition,
  fetchStudyStatistics: hoisted.fetchStudyStatistics,
  studyCaptureCoverage: hoisted.studyCaptureCoverage,
  saveStudyCohort: hoisted.saveStudyCohort
}))
vi.mock('@/components/StudyTableImport.vue', () => ({
  default: { template: '<div />', methods: { reload: vi.fn() } }
}))
vi.mock('@/api/datasetLifecycleApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/datasetLifecycleApi')>()),
  delete_study: hoisted.deleteStudy
}))
vi.mock('@/api/aiDatasetApi', () => ({ fetchAiDatasetOptions: hoisted.fetchAiDatasetOptions }))
vi.mock('@/api/annotationLabelsApi', () => ({ fetchAnnotationLabelCatalog: vi.fn() }))
vi.mock('@/api/terminologyApi', async (original) => ({
  ...await original<typeof import('@/api/terminologyApi')>(),
  fetchTerminologyBundles: vi.fn()
}))
vi.mock('@/api/knowledgeBaseGraphApi', () => ({
  fetchKnowledgeBaseGraphSnapshot: vi.fn().mockRejectedValue(new Error('not under test'))
}))
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: hoisted.routerPush })
}))

import { AxiosError, AxiosHeaders } from 'axios'
import StudyCohortPage from '@/views/studies/StudyCohortPage.vue'
import { useStudyCohortExportStore } from '@/stores/studyCohortExportStore'

function deferred() {
  let resolve!: (value: unknown) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<unknown>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })
  return { promise, resolve, reject }
}

const response = {
  schemaVersion: '1.0',
  filters: {
    centerKey: 'center-a',
    finding: 'polyp',
    hasReport: true,
    hasVideo: false,
    limit: 100
  },
  summary: {
    caseCount: 2,
    patientCount: 2,
    reportCount: 3,
    videoCount: 1
  },
  cases: [
    {
      patientExaminationId: 314,
      patientExaminationIds: [314, 315],
      patientId: 7,
      examinationName: 'colonoscopy',
      examinationDate: '2026-04-01',
      examinations: [
        {
          patientExaminationId: 314,
          patientId: 7,
          examinationName: 'colonoscopy',
          examinationDate: '2026-04-01'
        },
        {
          patientExaminationId: 315,
          examinationName: 'gastroscopy',
          examinationDate: '2026-05-01'
        }
      ],
      centerKeys: ['center-a'],
      findings: ['polyp'],
      annotationLabels: ['adenoma'],
      reports: [
        {
          id: 73,
          documentType: 'endoscopy-report',
          streamUrl: '/processed/report/73',
          availability: 'LOCAL'
        }
      ],
      videos: [
        {
          id: 81,
          streamUrl: '/processed/video/81',
          availability: 'HUB_ONLY'
        }
      ]
    }
  ],
  options: {
    centers: [{ key: 'center-a', label: 'Center A' }],
    examinations: ['colonoscopy'],
    documentTypes: ['endoscopy-report'],
    findings: ['polyp'],
    annotationLabels: ['adenoma']
  }
}

describe('StudyCohortPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    clearStudyTerminologyConceptCache()
    setActivePinia(createPinia())
    useStudyVocabularyStore().groups = [
      {
        group: 'document_type',
        options: [{ value: 'report_final', de: 'Koloskopiebericht', en: 'Report', selectable: true, aliases: [] }]
      },
      {
        group: 'boolean',
        options: ['true', 'false'].map(value => ({ value, de: value, en: value, selectable: true, aliases: [] }))
      }
    ]
    vi.spyOn(axiosInstance, 'get').mockResolvedValue({ data: useStudyVocabularyStore().groups })
    vi.mocked(fetchTerminologyBundles).mockResolvedValue({ revision: 'test-revision', active: null, bundles: [] })
    hoisted.fetchStudyCohortPreview.mockResolvedValue(response)
    hoisted.fetchStudyCenters.mockResolvedValue([
      { key: 'center-a', label: 'Klinik Nord' }, { key: 'center-b', label: 'Klinik Süd' }
    ])
    hoisted.fetchStudyCohorts.mockResolvedValue([])
    hoisted.fetchAiDatasetOptions.mockResolvedValue([])
    vi.mocked(fetchAnnotationLabelCatalog).mockResolvedValue({
      studyCohortId: null,
      locked: false,
      labels: [{ id: 1, name: 'adenoma', displayName: 'Adenom', color: null }],
      scopes: []
    })
  })

  it('offers package terms before preview and submits their stored identifiers after switching versions', async () => {
    const terminology = useTerminologyStore()
    terminology.registryRevision = 'test'
    const first = { moduleName: 'endoscopy', version: '1.0', medicalField: null, isActive: true }
    const next = { ...first, version: '2.0', isActive: false }
    terminology.registryActiveBundle = first
    terminology.bundles = [first, next]
    vi.mocked(fetchKnowledgeBaseGraphSnapshot).mockImplementation((module, version) => Promise.resolve({
      contractVersion: 'knowledge_base_graph_v1',
      identity: { knowledgeBaseModule: module, knowledgeBaseVersion: version },
      snapshotId: version,
      declaringModules: [module],
      concepts: normalizeCoreConceptCollection({
        examination: [{ name: version === '1.0' ? 'colonoscopy' : 'gastroscopy', name_de: version === '1.0' ? 'Koloskopie' : 'Gastroskopie', findings: version === '1.0' ? ['colon_polyp'] : ['ulcer'] }],
        finding: [{ name: 'polyp', name_de: 'Sonstiger Befund' }, { name: version === '1.0' ? 'colon_polyp' : 'ulcer', name_de: version === '1.0' ? 'Kolonpolyp' : 'Ulkus' }]
      }),
      reportTemplates: [],
      edges: []
    }))
    const wrapper = mount(StudyCohortPage)
    await flushPromises()
    await wrapper.get('[data-test="study-source-findings"]').setValue(true)
    expect(hoisted.fetchStudyCohortPreview).not.toHaveBeenCalled()
    expect(wrapper.get('select[data-test="examination-name"]').text()).toContain('Koloskopie')
    expect(wrapper.get('select[data-test="finding"]').text()).toContain('Kolonpolyp')
    await wrapper.get('[data-test="examination-name"]').setValue('colonoscopy')
    const options = wrapper.findAll('select[data-test="finding"] option')
    expect(options[1]?.text()).toContain('Kolonpolyp · Zur Untersuchung')
    expect(options[2]?.text()).toContain('Sonstiger Befund')

    await wrapper.get('#study-cohort-terminology select').setValue('endoscopy@@2.0')
    await flushPromises()
    expect(wrapper.get('select[data-test="examination-name"]').element).toHaveProperty('value', 'colonoscopy')
    expect(wrapper.get('select[data-test="examination-name"]').text()).toContain('Gastroskopie')
    expect(wrapper.get('#examination-name-help').text()).toContain('fehlt im gewählten Paket')
    expect(wrapper.get('select[data-test="finding"]').text()).not.toContain('Kolonpolyp')
    await wrapper.get('[data-test="examination-name"]').setValue('gastroscopy')
    await wrapper.get('[data-test="finding"]').setValue('ulcer')
    await wrapper.get('[data-test="study-name"]').setValue('Studie')
    await wrapper.get('[data-test="study-hypothesis"]').setValue('Hypothese')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    const request = vi.mocked(previewStudyCohort).mock.lastCall?.[0]
    expect(request?.filters).toMatchObject({ examinationName: 'gastroscopy', finding: 'ulcer' })
    expect(request?.studyMetadata?.terminologyRequirements).toEqual([])
    expect(wrapper.get('select[data-test="finding"]').text()).toContain('In der letzten Vorschau')
    await wrapper.get('[data-test="pin-study-package"]').trigger('click')
    expect(wrapper.find('[data-test="pin-study-package"]').exists()).toBe(false)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(vi.mocked(previewStudyCohort).mock.lastCall?.[0].studyMetadata?.terminologyRequirements)
      .toEqual([{ module: 'endoscopy', version: '2.0' }])
    await wrapper.get('#study-cohort-terminology select').setValue('endoscopy@@1.0')
    await flushPromises()
    expect(wrapper.get('select[data-test="finding"]').text()).not.toContain('In der letzten Vorschau')
    expect(wrapper.get('#finding-help').text()).toContain('fehlt im gewählten Paket')
  })

  it('loads local annotation labels and keeps observed document types available when editing filters', async () => {
    const wrapper = mount(StudyCohortPage)
    await wrapper.get('[data-test="study-source-videos"]').setValue(true)
    await wrapper.get('[data-test="study-source-reports"]').setValue(true)
    await flushPromises()
    expect(wrapper.get('select[data-test="annotation-label"] option[value="adenoma"]').text()).toBe('Adenom')
    expect(wrapper.get('#document-type option[value="report_final"]').text()).toBe('Koloskopiebericht')
    await wrapper.get('#document-type').setValue('report_final')
    await wrapper.get('[data-test="study-name"]').setValue('Studie')
    await wrapper.get('[data-test="study-hypothesis"]').setValue('Hypothese')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(vi.mocked(previewStudyCohort).mock.lastCall?.[0].filters.documentType).toBe('report_final')
    await wrapper.get('select[data-test="document-type"]').setValue('endoscopy-report')
    expect(wrapper.get('select[data-test="document-type"]').element).toHaveProperty('value', 'endoscopy-report')
    expect(wrapper.find('[data-test="cohort-cases"]').exists()).toBe(false)
  })

  it('restores the selected saved study on return and clears it for a new cohort', async () => {
    hoisted.fetchStudyCohorts.mockResolvedValue([{ id: 3, name: 'Study', hypothesis: 'Question', datasetIds: [], filters: {} }])
    const selection = useStudySelectionStore()
    const first = mount(StudyCohortPage)
    await flushPromises()
    await first.get('[data-test="saved-cohort"]').setValue('3')
    expect(selection.study).toEqual({ id: 3, name: 'Study' })
    first.unmount()
    const second = mount(StudyCohortPage)
    await flushPromises()
    expect(second.get<HTMLSelectElement>('[data-test="saved-cohort"]').element.value).toBe('3')
    await second.get('[data-test="saved-cohort"]').setValue('')
    expect(selection.study).toBeNull()
  })

  it('keeps unsaved form entries when leaving the page and returning', async () => {
    hoisted.fetchStudyCohorts.mockResolvedValue([{ id: 3, name: 'Study', hypothesis: 'Question', datasetIds: [], filters: {} }])
    const first = mount(StudyCohortPage)
    await flushPromises()
    await first.get('[data-test="study-name"]').setValue('Draft study')
    await first.get('[data-test="study-hypothesis"]').setValue('Draft hypothesis')
    first.unmount()
    const second = mount(StudyCohortPage)
    await flushPromises()
    expect(second.get<HTMLInputElement>('[data-test="study-name"]').element.value).toBe('Draft study')
    expect(second.get<HTMLTextAreaElement>('[data-test="study-hypothesis"]').element.value).toBe('Draft hypothesis')
    expect(second.get('[data-test="study-step-hypothesis"]').classes()).toContain('study-step-done')
    second.unmount()

    const edited = mount(StudyCohortPage)
    await flushPromises()
    await edited.get('[data-test="saved-cohort"]').setValue('3')
    await edited.get('[data-test="study-hypothesis"]').setValue('Edited question')
    edited.unmount()
    const returned = mount(StudyCohortPage)
    await flushPromises()
    expect(returned.get<HTMLSelectElement>('[data-test="saved-cohort"]').element.value).toBe('3')
    expect(returned.get<HTMLTextAreaElement>('[data-test="study-hypothesis"]').element.value).toBe('Edited question')
  })

  it('publishes only after saving, shows each outcome and keeps an empty explicit selection blocked', async () => {
    const targets = [1, 2, 3, 4, 5, 6].map(id => ({ id, name: `Host ${String(id)}` }))
    hoisted.fetchVocabularyTargets.mockResolvedValue(targets)
    const statuses = ['applied', 'pending', 'failed', 'unreachable', 'review', 'rejected']
    hoisted.publishVocabulary.mockResolvedValue({
      digest: 'example-digest',
      results: targets.map((target, index) => ({ ...target, status: statuses[index] }))
    })
    hoisted.saveStudyCohort.mockResolvedValue({
      id: 3, name: 'Studie', hypothesis: 'Frage', datasetIds: [], filters: {},
      vocabularyManaged: false,
      studyMetadata: { ...emptyStudyMetadata(), vocabulary: { gender: [{ value: 'other', de: 'Divers' }] } }
    })
    const wrapper = mount(StudyCohortPage)
    await flushPromises()
    expect(wrapper.find('[data-test="vocabulary-targets"]').exists()).toBe(false)
    await wrapper.get('[data-test="study-name"]').setValue('Studie')
    await wrapper.get('[data-test="study-hypothesis"]').setValue('Frage')
    await wrapper.get('[data-test="save-cohort"]').trigger('click')
    await flushPromises()
    expect(hoisted.fetchVocabularyTargets).not.toHaveBeenCalled()
    await wrapper.get('[data-test="vocabulary-targets"]').trigger('click')
    await flushPromises()
    expect(hoisted.publishVocabulary).not.toHaveBeenCalled()
    const publish = wrapper.get('[data-test="publish-vocabulary"]')
    await publish.trigger('click')
    await flushPromises()
    expect(hoisted.publishVocabulary).toHaveBeenCalledWith(3, undefined)
    const receipt = wrapper.get('[data-test="publication-results"]')
    expect(receipt.text()).toContain('example-digest')
    expect(receipt.findAll('li').map(row => row.text())).toEqual([
      'Host 1 · Übernommen', 'Host 2 · Empfangen, wartet auf die passende Kohorte',
      'Host 3 · Fehlgeschlagen', 'Host 4 · Nicht erreichbar', 'Host 5 · Lokale Prüfung erforderlich',
      'Host 6 · Lokal abgelehnt'
    ])
    await wrapper.get('[data-test="vocabulary-all"]').setValue(false)
    expect(publish.attributes('disabled')).toBeDefined()
    await wrapper.get('[data-test="vocabulary-target-1"]').setValue(true)
    await wrapper.get('[data-test="vocabulary-target-3"]').setValue(true)
    await publish.trigger('click')
    await flushPromises()
    expect(hoisted.publishVocabulary).toHaveBeenLastCalledWith(3, [1, 3])
    await wrapper.get('[data-test="study-hypothesis"]').setValue('Änderung')
    expect(publish.attributes('disabled')).toBeDefined()
  })

  it('opens the migration queue without selecting a study', async () => {
    const wrapper = mount(StudyCohortPage)
    await wrapper.get('[data-test="study-migration"]').trigger('click')
    expect(hoisted.routerPush).toHaveBeenCalledWith('/studies/migration')
  })

  it('prevents publication on denied discovery and warns about resetting empty overrides', async () => {
    hoisted.fetchStudyCohorts.mockResolvedValue([{
      id: 3, name: 'Study', hypothesis: 'Question', datasetIds: [], filters: {}, vocabularyManaged: false
    }])
    hoisted.fetchVocabularyTargets.mockRejectedValueOnce({ isAxiosError: true, response: { status: 403 } })
      .mockResolvedValueOnce([{ id: 1, name: 'Ziel' }])
    const wrapper = mount(StudyCohortPage)
    await flushPromises()
    await wrapper.get('[data-test="saved-cohort"]').setValue('3')
    const toggle = wrapper.get('[data-test="vocabulary-targets"]')
    await toggle.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Keine Berechtigung')
    expect(wrapper.find('[data-test="publish-vocabulary"]').exists()).toBe(false)
    await toggle.trigger('click')
    await toggle.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('auf die Standardwerte zurück')
    expect(hoisted.publishVocabulary).not.toHaveBeenCalled()
  })

  it('keeps received vocabulary on the publishing host while allowing other study edits', async () => {
    hoisted.fetchStudyCohorts.mockResolvedValue([{
      id: 3, name: 'Study', hypothesis: 'Question', datasetIds: [], filters: {}, vocabularyManaged: true
    }])
    const wrapper = mount(StudyCohortPage)
    await flushPromises()
    await wrapper.get('[data-test="saved-cohort"]').setValue('3')
    expect(wrapper.text()).toContain('nur auf dem veröffentlichenden System')
    expect(wrapper.find('[data-test="vocabulary-targets"]').exists()).toBe(false)
    expect(hoisted.fetchVocabularyTargets).not.toHaveBeenCalled()
    await wrapper.get('[data-test="study-hypothesis"]').setValue('Frage')
    expect(wrapper.get('[data-test="save-cohort"]').attributes('disabled')).toBeUndefined()
  })

  it('checks capture coverage and explicitly stores the saved cohort', async () => {
    hoisted.fetchStudyCohorts.mockResolvedValue([{ id: 3, name: 'Study', hypothesis: 'Question', datasetIds: [], filters: {} }])
    hoisted.studyCaptureCoverage.mockResolvedValue({ examinations: 2, coveredExaminations: 1, missingCollections: 1 })
    const wrapper = mount(StudyCohortPage)
    await flushPromises()
    await wrapper.get('[data-test="saved-cohort"]').setValue('3')
    await flushPromises()
    await wrapper.get('[data-test="check-ledger-coverage"]').trigger('click')
    await flushPromises()
    expect(hoisted.studyCaptureCoverage).toHaveBeenCalledWith(3, false)
    expect(wrapper.text()).toContain('1 ohne Sammlung')
    await wrapper.get('[data-test="capture-study-ledger"]').trigger('click')
    await flushPromises()
    expect(hoisted.studyCaptureCoverage).toHaveBeenCalledWith(3, true)
    expect(wrapper.find('[data-test="download-study-ledger"]').exists()).toBe(false)
  })

  it('downloads the captured study and discards late results after a cohort change', async () => {
    hoisted.fetchStudyCohorts.mockResolvedValue([3, 4].map(id => ({
      id, name: 'Same name', hypothesis: 'Question', datasetIds: [], filters: {}
    })))
    hoisted.studyCaptureCoverage.mockResolvedValue({
      examinations: 2, coveredExaminations: 2, missingCollections: 0,
      studyUuid: 'captured-study', reportSources: 1
    })
    const file = { blob: new Blob(['workbook']), filename: 'ledger.xlsx', rowCount: 3 }
    const late = deferred()
    hoisted.fetchStudyLedgerWorkbook.mockResolvedValueOnce(file).mockReturnValueOnce(late.promise)
    const wrapper = mount(StudyCohortPage)
    await flushPromises()
    await wrapper.get('[data-test="saved-cohort"]').setValue('3')
    await wrapper.get('[data-test="capture-study-ledger"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('aus Abschlussberichten: 1')
    expect(hoisted.fetchStudyLedgerWorkbook).not.toHaveBeenCalled()
    const download = wrapper.get('[data-test="download-study-ledger"]')
    await download.trigger('click')
    await flushPromises()
    expect(hoisted.fetchStudyLedgerWorkbook).toHaveBeenCalledWith('captured-study')
    expect(hoisted.saveDownload).toHaveBeenCalledWith(file.blob, file.filename)
    await download.trigger('click')
    await wrapper.get('[data-test="saved-cohort"]').setValue('4')
    late.resolve(file)
    await flushPromises()
    expect(hoisted.saveDownload).toHaveBeenCalledTimes(1)
    expect(wrapper.find('[data-test="download-study-ledger"]').exists()).toBe(false)
  })

  it.each(['resolve', 'reject'] as const)(
    'ignores a previous cohort capture that settles with %s while the next capture is pending',
    async (outcome) => {
      hoisted.fetchStudyCohorts.mockResolvedValue([
        { id: 3, name: 'First', hypothesis: 'A', datasetIds: [], filters: {} },
        { id: 4, name: 'Next', hypothesis: 'B', datasetIds: [], filters: {} }
      ])
      const first = deferred()
      const next = deferred()
      hoisted.studyCaptureCoverage.mockReturnValueOnce(first.promise).mockReturnValueOnce(next.promise)
      const wrapper = mount(StudyCohortPage)
      await flushPromises()
      await wrapper.get('[data-test="saved-cohort"]').setValue('3')
      await wrapper.get('[data-test="capture-study-ledger"]').trigger('click')
      await wrapper.get('[data-test="saved-cohort"]').setValue('4')
      const check = wrapper.get('[data-test="check-ledger-coverage"]')
      expect(check.attributes('disabled')).toBeUndefined()
      await check.trigger('click')
      first[outcome]({ examinations: 12, coveredExaminations: 12, missingCollections: 0 })
      await flushPromises()
      expect(check.attributes('disabled')).toBeDefined()
      expect(wrapper.text()).not.toContain('12 von 12')
      expect(wrapper.text()).not.toContain('Ledger nicht verfügbar')
      next.resolve({ examinations: 2, coveredExaminations: 1, missingCollections: 1 })
      await flushPromises()
      expect(wrapper.text()).toContain('1 von 2')
    }
  )

  it('keeps the latest cohort and center directory when an earlier reload finishes last', async () => {
    const first = deferred()
    const oldCenters = deferred()
    hoisted.fetchStudyCohorts.mockReturnValueOnce(first.promise).mockResolvedValueOnce([
      { id: 8, name: 'New cohort', hypothesis: 'Q', datasetIds: [], filters: {} }
    ])
    hoisted.fetchStudyCenters.mockReturnValueOnce(oldCenters.promise).mockResolvedValueOnce([
      { key: 'current', label: 'Current center' }
    ])
    const wrapper = mount(StudyCohortPage)
    await wrapper.get('[data-test="reload-saved-options"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-test="saved-cohort"]').setValue('8')
    first.resolve([])
    oldCenters.reject(new Error('superseded'))
    await flushPromises()
    expect(wrapper.get<HTMLInputElement>('[data-test="study-name"]').element.value).toBe('New cohort')
    expect(wrapper.get('select[data-test="center-key"]').text()).toContain('Current center')
    expect(wrapper.text()).not.toContain('superseded')
  })

  it('preserves a user edit made while saved options are reloading', async () => {
    const stored = [{ id: 3, name: 'Stored', hypothesis: 'Q', datasetIds: [], filters: {} }]
    const pending = deferred()
    hoisted.fetchStudyCohorts.mockResolvedValueOnce(stored).mockReturnValueOnce(pending.promise)
    const wrapper = mount(StudyCohortPage)
    await flushPromises()
    await wrapper.get('[data-test="saved-cohort"]').setValue('3')
    await wrapper.get('[data-test="reload-saved-options"]').trigger('click')
    const name = wrapper.get<HTMLInputElement>('[data-test="study-name"]')
    await name.setValue('In progress')
    pending.resolve(stored)
    await flushPromises()
    expect(name.element.value).toBe('In progress')
    expect(wrapper.get('[data-test="capture-study-ledger"]').attributes('disabled')).toBeDefined()
  })

  it.each([
    [true, [[3], [3, 2]]],
    [false, [[3]]]
  ])(
    'asks again before deleting a study with ledger entries (confirmed=%s)',
    async (confirmed, expectedCalls) => {
      hoisted.fetchStudyCohorts.mockResolvedValue([
        { id: 3, name: 'Study', hypothesis: 'Question', datasetIds: [], filters: {} }
      ])
      const conflict = new AxiosError('Conflict', '409', undefined, undefined, {
        status: 409,
        statusText: 'Conflict',
        headers: {},
        config: { headers: new AxiosHeaders() },
        data: {
          code: 'study_collection_ledger',
          detail: 'Ledger entries exist',
          collection_entry_count: 2
        }
      })
      hoisted.deleteStudy.mockRejectedValueOnce(conflict).mockResolvedValue(undefined)
      const confirm = vi
        .spyOn(window, 'confirm')
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(confirmed)
      const wrapper = mount(StudyCohortPage)
      await flushPromises()
      await wrapper.get('[data-test="saved-cohort"]').setValue('3')
      await flushPromises()
      await wrapper.get('[data-test="delete-study"]').trigger('click')
      await flushPromises()
      expect(confirm).toHaveBeenCalledTimes(2)
      expect(confirm.mock.calls[1][0]).toContain('2 gesicherte Ledger-Einträge')
      expect(hoisted.deleteStudy.mock.calls).toEqual(expectedCalls)
      confirm.mockRestore()
    }
  )

  it('evaluates saved rules explicitly and clears results after edits', async () => {
    hoisted.fetchStudyCohorts.mockResolvedValue([
      { id: 3, name: 'Study', hypothesis: 'Question', datasetIds: [1], filters: {} }
    ])
    hoisted.fetchStudyStatistics.mockResolvedValue({
      datasetVideoCount: 7,
      missingExaminationVideoCount: 0,
      conflictingPatientVideoCount: 0,
      datasetExaminationCount: 7,
      evaluatedExaminationCount: 5,
      missingRecordCount: 2,
      analyses: [
        {
          analysisName: 'Ready endpoint',
          analysisDigest: 'digest',
          module: 'test',
          version: '1',
          packageMismatchRecordCount: 1,
          totalUnits: 0,
          includedUnits: 0,
          excludedUnits: 0,
          inclusionUnknown: 0,
          unassignedUnits: 0,
          ambiguousUnits: 0,
          endpoints: [
            {
              group: 'all',
              endpoint: 'success',
              numerator: 0,
              denominator: 0,
              negative: 0,
              missing: 0,
              ineligible: 0,
              eligibilityUnknown: 0,
              conflicting: 0,
              rate: null
            }
          ]
        }
      ],
      skippedAnalyses: [
        {
          analysisName: 'Draft endpoint',
          reason: 'draft',
          unresolvedRequirements: ['Define follow-up']
        }
      ]
    })
    const wrapper = mount(StudyCohortPage)
    await flushPromises()
    expect(hoisted.fetchStudyStatistics).not.toHaveBeenCalled()
    await wrapper.get('[data-test="saved-cohort"]').setValue('3')
    await wrapper.get('[data-test="evaluate-study"]').trigger('click')
    await flushPromises()
    expect(hoisted.fetchStudyStatistics).toHaveBeenCalledWith(3, expect.any(AbortSignal))
    expect(useStudySelectionStore().recentSummary()).toMatchObject({ evaluatedExaminationCount: 5 })
    expect(wrapper.getComponent(AnalyticsFrame).props()).toMatchObject({
      view: 'study', report: { analyses: [{ packageMismatchRecordCount: 1, endpoints: [{ rate: null }] }],
        skippedAnalyses: [{ analysisName: 'Draft endpoint' }] }
    })
    await wrapper.get('[data-test="study-hypothesis"]').setValue('Changed')
    expect(wrapper.findComponent(AnalyticsFrame).exists()).toBe(false)
    expect(wrapper.get('[data-test="evaluate-study"]').attributes('disabled')).toBeDefined()
  })

  it('selects participating patient centers by name before the first preview', async () => {
    const wrapper = mount(StudyCohortPage)
    await flushPromises()
    await wrapper.get('[data-test="study-name"]').setValue('Verbundstudie')
    await wrapper.get('[data-test="study-hypothesis"]').setValue('Vergleich der Zentren')
    for (const key of ['center-a', 'center-b']) {
      await wrapper.get(`[data-test="participating-center-${key}"]`).setValue(true)
    }
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(hoisted.fetchStudyCohortPreview.mock.calls[0]?.[0]).toMatchObject({
      studyMetadata: { participatingCenters: [
        { centerKey: 'center-a', name: 'Klinik Nord' },
        { centerKey: 'center-b', name: 'Klinik Süd' }
      ] }
    })
  })

  it('keeps saved centers visible when the current directory cannot be loaded', async () => {
    hoisted.fetchStudyCenters.mockRejectedValueOnce(new Error('Offline'))
    hoisted.fetchStudyCohorts.mockResolvedValue([{
      id: 12, name: 'Verbundstudie', hypothesis: 'Vergleich', filters: {}, datasetIds: [],
      studyMetadata: { participatingCenters: [{ centerKey: 'saved', name: 'Klinik West' }],
        ageGroups: [], inclusionCriteria: [], terminologyRequirements: [] }
    }])
    const wrapper = mount(StudyCohortPage)
    await flushPromises()
    await wrapper.get('[data-test="saved-cohort"]').setValue('12')
    expect(wrapper.text()).toContain('Zentren konnten nicht geladen werden')
    expect(wrapper.text()).toContain('Klinik West')
    expect(wrapper.get<HTMLInputElement>('[data-test="participating-center-saved"]').element.checked).toBe(true)
  })

  it('waits for an explicit preview and renders grouped report/video cases', async () => {
    const wrapper = mount(StudyCohortPage)

    expect(hoisted.fetchStudyCohortPreview).not.toHaveBeenCalled()
    expect(wrapper.get('[data-test="case-limit"]').attributes('max')).toBe('500')
    expect(wrapper.get('[data-test="preview-empty"]').text()).toContain(
      'keine lokalen Beispieldaten'
    )

    await wrapper.get('[data-test="study-name"]').setValue('Polypenregister 2026')
    await wrapper
      .get('[data-test="study-hypothesis"]')
      .setValue('Adenome treten häufiger in Untersuchungen mit annotierten Polypen auf.')
    await wrapper.get('[data-test="date-from"]').setValue('2026-01-01')
    await wrapper.get('[data-test="date-to"]').setValue('2026-06-30')
    await wrapper.get('[data-test="center-key"]').setValue('center-a')
    for (const source of ['findings', 'reports', 'videos']) {
      await wrapper.get(`[data-test="study-source-${source}"]`).setValue(true)
    }
    await wrapper.get('[data-test="finding"]').setValue('polyp')
    await wrapper.get('[data-test="has-report"]').setValue('true')
    await wrapper.get('[data-test="has-video"]').setValue('false')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(hoisted.fetchStudyCohortPreview).toHaveBeenCalledWith(
      {
        name: 'Polypenregister 2026',
        studyMetadata: {
          participatingCenters: [],
          ageGroups: [],
          terminologyRequirements: [],
          inclusionCriteria: []
        },
        hypothesis: 'Adenome treten häufiger in Untersuchungen mit annotierten Polypen auf.',
        datasetIds: [],
        filters: {
          dateFrom: '2026-01-01',
          dateTo: '2026-06-30',
          centerKey: 'center-a',
          examinationName: null,
          documentType: null,
          finding: 'polyp',
          annotationLabel: null,
          hasReport: true,
          hasVideo: false,
          limit: 100
        }
      },
      expect.any(AbortSignal),
      undefined
    )
    expect(wrapper.get('[data-test="summary-case-count"]').text()).toBe('2')
    expect(wrapper.get('[data-test="summary-report-count"]').text()).toBe('3')
    expect(wrapper.get('[data-test="cohort-case"]').text()).toContain('Patient 7')
    expect(wrapper.get('[data-test="cohort-case"]').text()).toContain('polyp')
    expect(wrapper.get('[data-test="cohort-case"]').text()).toContain('#73')
    expect(wrapper.get('[data-test="cohort-case"]').text()).toContain('#81')
    expect(wrapper.get('a[href="/processed/report/73"]').attributes('rel')).toBe(
      'noopener noreferrer'
    )
    expect(useStudyCohortExportStore().definition).toMatchObject({
      studyName: 'Polypenregister 2026',
      patientExaminationIds: [314, 315],
      filters: { centerKey: 'center-a', finding: 'polyp' }
    })
    expect(useStudyCohortExportStore().definition?.summary.patientCount).toBe(1)

    // Act
    await wrapper.get('[data-test="open-cohort-export"]').trigger('click')

    // Assert
    expect(hoisted.routerPush).toHaveBeenCalledWith({
      path: '/export',
      query: { mode: 'cohort' }
    })
  })

  it('requires a hypothesis before querying the backend', async () => {
    const wrapper = mount(StudyCohortPage)
    await wrapper.get('[data-test="study-name"]').setValue('Register')

    await wrapper.get('form').trigger('submit')

    expect(hoisted.fetchStudyCohortPreview).not.toHaveBeenCalled()
    expect(wrapper.get('[data-test="study-error"]').text()).toContain('Hypothese')
  })

  it('shows backend errors without inserting fallback cases', async () => {
    hoisted.fetchStudyCohortPreview.mockRejectedValue({
      response: { data: { detail: 'Cohort preview unavailable' } }
    })
    const wrapper = mount(StudyCohortPage)
    await wrapper.get('[data-test="study-name"]').setValue('Register')
    await wrapper.get('[data-test="study-hypothesis"]').setValue('Prüfbare Hypothese')

    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.get('[data-test="study-error"]').text()).toContain('Cohort preview unavailable')
    expect(wrapper.find('[data-test="cohort-case"]').exists()).toBe(false)
  })

  it('fails loudly when the cohort response contains invalid examination IDs', async () => {
    // Arrange
    hoisted.fetchStudyCohortPreview.mockResolvedValue({
      ...response,
      cases: [{ ...response.cases[0], patientExaminationIds: [0] }]
    })
    const wrapper = mount(StudyCohortPage)
    await wrapper.get('[data-test="study-name"]').setValue('Register')
    await wrapper.get('[data-test="study-hypothesis"]').setValue('Prüfbare Hypothese')

    // Act
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    // Assert
    expect(wrapper.get('[data-test="study-error"]').text()).toContain(
      'invalid patient examination ID'
    )
    expect(useStudyCohortExportStore().definition).toBeNull()
  })

  it('explains eligibility and empty dataset results', async () => {
    hoisted.fetchStudyCohortPreview.mockResolvedValue({
      ...response,
      cases: [],
      summary: { caseCount: 0, patientCount: 0, reportCount: 0, videoCount: 0 },
      eligibility: {
        datasetCount: 1,
        datasetVideoCount: 3,
        missingExaminationVideoCount: 3,
        conflictingPatientVideoCount: 0,
        candidateExaminationCount: 0,
        pseudonymousExaminationCount: 0,
        displayedPatientCount: 0
      }
    })
    const wrapper = mount(StudyCohortPage)
    expect(wrapper.get('[data-test="cohort-eligibility"]').text()).toContain(
      'positive Frame-Annotation'
    )
    await wrapper.get('[data-test="study-name"]').setValue('Study')
    await wrapper.get('[data-test="study-hypothesis"]').setValue('Hypothesis')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('[data-test="cohort-empty"]').text()).toContain('Untersuchungszuordnung')
    expect(wrapper.get('[data-test="cohort-selection-scope"]').text()).toContain(
      '3 ohne Untersuchungszuordnung'
    )
    expect(wrapper.get('[data-test="open-cohort-export"]').attributes('disabled')).toBeDefined()
  })

  it('discards an old preview after its filters change', async () => {
    let resolvePreview!: (value: typeof response) => void
    hoisted.fetchStudyCohortPreview.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvePreview = resolve
        })
    )
    const wrapper = mount(StudyCohortPage)
    await wrapper.get('[data-test="study-name"]').setValue('Study')
    await wrapper.get('[data-test="study-hypothesis"]').setValue('Hypothesis')
    await wrapper.get('[data-test="study-source-findings"]').setValue(true)
    await wrapper.get('form').trigger('submit')
    await wrapper.get('[data-test="finding"]').setValue('new filter')
    resolvePreview(response)
    await flushPromises()
    expect(wrapper.find('[data-test="cohort-cases"]').exists()).toBe(false)
    expect(useStudyCohortExportStore().definition).toBeNull()
  })

  it('requires saving edits before previewing a persisted cohort', async () => {
    hoisted.fetchStudyCohorts.mockResolvedValue([
      {
        id: 12,
        name: 'Saved study',
        hypothesis: 'Hypothesis',
        filters: { limit: 100 },
        datasetIds: [],
        updatedAt: '2026-10-13'
      }
    ])
    const wrapper = mount(StudyCohortPage)
    await flushPromises()
    await wrapper.get('[data-test="saved-cohort"]').setValue('12')
    await wrapper.get('[data-test="study-name"]').setValue('Unsaved title')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(hoisted.fetchStudyCohortPreview).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('vor der Vorschau speichern')
  })

  it('loads and saves multiple dataset links on a persisted cohort', async () => {
    const saved = {
      id: 12,
      name: 'Saved study',
      hypothesis: 'Hypothesis',
      filters: { limit: 100 },
      datasetIds: [7, 8],
      studyMetadata: {
        participatingCenters: [{ centerKey: 'center-a', name: 'Center A' }],
        ageGroups: [{ name: 'Adults', minimumAge: 18, maximumAge: null }],
        terminologyRequirements: [{ module: 'coloreg', version: '0.2.0' }],
        inclusionCriteria: [
          {
            name: 'Polyp',
            description: '',
            concepts: [{ module: 'coloreg', version: '0.2.0', kind: 'finding', name: 'polyp' }]
          }
        ]
      },
      updatedAt: '2026-09-22'
    }
    hoisted.fetchStudyCohorts.mockResolvedValue([saved])
    hoisted.fetchAiDatasetOptions.mockResolvedValue([
      { id: 7, label: 'A' },
      { id: 8, label: 'B' }
    ])
    hoisted.saveStudyCohort.mockResolvedValue(saved)
    const wrapper = mount(StudyCohortPage)
    await flushPromises()
    await wrapper.get('[data-test="saved-cohort"]').setValue('12')
    await wrapper.get('[data-test="save-cohort"]').trigger('click')
    await flushPromises()
    expect(hoisted.saveStudyCohort).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Saved study',
        datasetIds: [7, 8],
        studyMetadata: saved.studyMetadata
      }),
      12
    )
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(hoisted.fetchStudyCohortPreview).toHaveBeenCalledWith(
      expect.objectContaining({ datasetIds: [7, 8], studyMetadata: saved.studyMetadata }),
      expect.any(AbortSignal),
      12
    )
  })

  it('downloads the saved definition and releases the browser object URL', async () => {
    hoisted.fetchStudyCohorts.mockResolvedValue([
      {
        id: 12,
        name: 'Saved',
        hypothesis: 'Hypothesis',
        filters: {},
        datasetIds: []
      }
    ])
    const blob = new Blob(['schema_version: "1.0"'], { type: 'application/yaml' })
    hoisted.fetchStudyDefinition.mockResolvedValue(blob)
    const createUrl = vi.fn().mockReturnValue('blob:study-definition')
    const revokeUrl = vi.fn()
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL = createUrl
        static revokeObjectURL = revokeUrl
      }
    )
    const clicked: string[] = []
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement
    ) {
      clicked.push(this.download)
    })
    try {
      const wrapper = mount(StudyCohortPage)
      await flushPromises()
      expect(wrapper.get('[data-test="download-definition"]').attributes('disabled')).toBeDefined()
      await wrapper.get('[data-test="saved-cohort"]').setValue('12')
      await wrapper.get('[data-test="download-definition"]').trigger('click')
      await flushPromises()
      expect(hoisted.fetchStudyDefinition).toHaveBeenCalledWith(12)
      expect(createUrl).toHaveBeenCalledWith(blob)
      expect(clicked).toEqual(['study-12.yml'])
      expect(revokeUrl).toHaveBeenCalledWith('blob:study-definition')
    } finally {
      click.mockRestore()
      vi.unstubAllGlobals()
    }
  })

  it('guides from hypothesis to sources and keeps active filters of deselected sources visible', async () => {
    const wrapper = mount(StudyCohortPage)
    await flushPromises()
    expect(wrapper.get('[data-test="study-step-hypothesis"]').attributes('aria-current')).toBe('step')
    expect(wrapper.get('[data-test="study-next-action"]').text()).toContain('Hypothese')
    expect(wrapper.find('[data-test="source-panel-reports"]').exists()).toBe(false)
    expect(wrapper.get('[data-test="hypothesis-coverage"]').text()).toContain('Keine Quelle gewählt')

    await wrapper.get('[data-test="study-source-reports"]').setValue(true)
    await wrapper.get('[data-test="document-type"]').setValue('report_final')
    expect(wrapper.get('[data-test="coverage-reports"]').text()).toContain('Offen')
    await wrapper.get('[data-test="study-source-reports"]').setValue(false)
    const notice = wrapper.get('[data-test="source-deselected-notice"]')
    expect(notice.text()).toContain('Koloskopiebericht')
    await notice.get('[data-test="source-reset"]').trigger('click')
    expect(wrapper.find('[data-test="source-panel-reports"]').exists()).toBe(false)

    await wrapper.get('[data-test="study-name"]').setValue('Studie')
    await wrapper.get('[data-test="study-hypothesis"]').setValue('Hypothese')
    expect(wrapper.get('[data-test="study-next-action"]').text()).toContain('speichern')
  })
})
