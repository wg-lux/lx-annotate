import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import ApplicationSettingsPage from '../ApplicationSettingsPage.vue'

interface TerminologyBundle {
  moduleName: string
  version: string
}

const hoisted = vi.hoisted(() => ({
  fetchAnnotatorProfile: vi.fn(),
  saveAnnotatorProfile: vi.fn(),
  fetchApplicationSettings: vi.fn(),
  fetchApplicationSettingsDropdowns: vi.fn(),
  updateApplicationSettings: vi.fn(),
  triggerApplicationBackup: vi.fn(),
  triggerApplicationAiDatasetExport: vi.fn(),
  triggerApplicationVideoDimensionBackfill: vi.fn(),
  fetchApplicationVideoDimensionBackfillRun: vi.fn(),
  terminologyStore: {
    bundles: [
      {
        moduleName: 'editor_bundle',
        version: '2026.04.30',
        medicalField: 'gastroenterology',
        isActive: true
      }
    ],
    registryActiveBundle: {
      moduleName: 'editor_bundle',
      version: '2026.04.30',
      medicalField: 'gastroenterology',
      isActive: true
    },
    activeBundle: {
      moduleName: 'editor_bundle',
      version: '2026.04.30',
      medicalField: 'gastroenterology',
      isActive: true
    },
    loading: false,
    selecting: false,
    importing: false,
    error: null as string | null,
    selectedMedicalField: 'gastroenterology',
    lastSelectionCounts: null as Record<string, number> | null,
    activeModuleName: 'editor_bundle',
    activeBundleKey: 'editor_bundle@@2026.04.30',
    activeBundleLabel: 'editor_bundle · 2026.04.30',
    filteredBundles: [
      {
        moduleName: 'editor_bundle',
        version: '2026.04.30',
        medicalField: 'gastroenterology',
        isActive: true
      }
    ],
    medicalFieldLabel: 'Gastroenterologie',
    medicalFieldOptions: [{ value: 'gastroenterology', label: 'Gastroenterologie' }],
    bundleKey: vi.fn((bundle: TerminologyBundle) => `${bundle.moduleName}@@${bundle.version}`),
    findBundleByKey: vi.fn(),
    loadBundles: vi.fn(),
    selectBundle: vi.fn(),
    importBundle: vi.fn(),
    importBundles: vi.fn(),
    importBundleFolder: vi.fn(),
    importBundleFolders: vi.fn(),
    setMedicalField: vi.fn()
  },
  toastSuccess: vi.fn(),
  toastWarning: vi.fn()
}))

vi.mock('@/api/applicationSettingsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/applicationSettingsApi')>()),
  fetchAnnotatorProfile: hoisted.fetchAnnotatorProfile,
  saveAnnotatorProfile: hoisted.saveAnnotatorProfile,
  fetchApplicationSettings: hoisted.fetchApplicationSettings,
  fetchApplicationSettingsDropdowns: hoisted.fetchApplicationSettingsDropdowns,
  updateApplicationSettings: hoisted.updateApplicationSettings,
  triggerApplicationBackup: hoisted.triggerApplicationBackup,
  triggerApplicationAiDatasetExport: hoisted.triggerApplicationAiDatasetExport,
  triggerApplicationVideoDimensionBackfill: hoisted.triggerApplicationVideoDimensionBackfill,
  fetchApplicationVideoDimensionBackfillRun: hoisted.fetchApplicationVideoDimensionBackfillRun
}))

vi.mock('@/stores/toastStore', () => ({
  useToastStore: () => ({
    success: hoisted.toastSuccess,
    error: vi.fn(),
    warning: hoisted.toastWarning,
    info: vi.fn()
  })
}))

vi.mock('@/stores/terminologyStore', () => ({
  terminologyBatchImportMessage: (result: { imported: unknown[]; failures: unknown[] }) =>
    `${String(result.imported.length)} Pakete installiert`,
  useTerminologyStore: () => hoisted.terminologyStore
}))

function mountSettingsPage() {
  return mount(ApplicationSettingsPage, { global: { stubs: { RouterLink: RouterLinkStub } } })
}

describe('ApplicationSettingsPage', () => {
  it('links to the package-channel guide from the terminology card', async () => {
    const wrapper = mountSettingsPage()
    await flushPromises()

    const link = wrapper.get('#terminologie').getComponent(RouterLinkStub)
    expect(link.props('to')).toBe('/paketkanaele')
  })
  beforeEach(() => {
    vi.clearAllMocks()
    hoisted.fetchAnnotatorProfile.mockResolvedValue({ profession: null, academicTitles: [] })
    hoisted.terminologyStore.activeBundle = hoisted.terminologyStore.registryActiveBundle
    hoisted.terminologyStore.activeBundleLabel = 'editor_bundle · 2026.04.30'
    hoisted.terminologyStore.findBundleByKey.mockImplementation((key: string) =>
      hoisted.terminologyStore.filteredBundles.find(
        (bundle) => `${bundle.moduleName}@@${bundle.version}` === key
      ) ?? null
    )
    hoisted.terminologyStore.loadBundles.mockResolvedValue(undefined)
    hoisted.terminologyStore.selectBundle.mockResolvedValue({
      ok: true,
      active: hoisted.terminologyStore.activeBundle,
      counts: { findings: 2 }
    })
    hoisted.terminologyStore.importBundle.mockResolvedValue({
      ok: true,
      imported: hoisted.terminologyStore.activeBundle,
      counts: { findings: 2 }
    })
    hoisted.terminologyStore.importBundleFolder.mockResolvedValue({
      ok: true,
      imported: hoisted.terminologyStore.activeBundle,
      counts: { findings: 2 }
    })
    hoisted.terminologyStore.importBundles.mockResolvedValue({
      imported: [hoisted.terminologyStore.activeBundle],
      failures: []
    })
    hoisted.terminologyStore.importBundleFolders.mockResolvedValue({
      imported: [hoisted.terminologyStore.activeBundle],
      failures: []
    })

    hoisted.fetchApplicationSettings.mockResolvedValue({
      id: 1,
      centerId: 1,
      centerKey: 'center-alpha',
      centerName: 'Center Alpha',
      processorId: 10,
      processorName: 'Processor One',
      annotatorName: null,
      reportTemplateName: 'template_a',
      aiDatasetId: 100,
      aiDatasetName: 'dataset_alpha',
      aiDatasetType: 'image',
      primaryAnnotationDatasetValid: true,
      primaryAnnotationDatasetError: null,
      updatedAt: '2026-03-26T12:30:00Z',
      backupStatus: {
        ready: true,
        missingPaths: [],
        requiredPathCount: 2,
        availablePathCount: 2,
        sourceRoots: [
          { label: 'storage', path: '/srv/storage', exists: true, fileCount: 4 },
          { label: 'io', path: '/srv/io', exists: true, fileCount: 2 }
        ]
      }
    })

    hoisted.fetchApplicationSettingsDropdowns.mockResolvedValue({
      centers: [
        { id: 1, name: 'Center Alpha', centerKey: 'center-alpha' },
        { id: 2, name: 'Center Beta', centerKey: 'center-beta' }
      ],
      processors: [
        { id: 10, name: 'Processor One' },
        { id: 11, name: 'Processor Two' }
      ],
      annotators: [
        { value: 'annotator_a', label: 'annotator_a' },
        { value: 'annotator_b', label: 'annotator_b' }
      ],
      reportTemplates: [
        { value: 'template_a', label: 'Template A' },
        { value: 'template_b', label: 'Template B' }
      ],
      aiDatasets: [
        {
          id: 100,
          value: 'dataset_alpha',
          label: 'dataset_alpha',
          datasetType: 'image',
          aiModelType: 'image_multilabel_classification',
          isActive: true,
          nameCount: 1
        },
        {
          id: 101,
          value: 'dataset_beta',
          label: 'dataset_beta',
          datasetType: 'video',
          aiModelType: 'video_segment_classification',
          isActive: true,
          nameCount: 1
        },
        {
          id: 102,
          value: 'dataset_labels_beta',
          label: 'dataset_labels_beta',
          datasetType: 'image',
          aiModelType: 'image_multilabel_classification',
          isActive: true,
          nameCount: 1
        }
      ]
    })

    hoisted.updateApplicationSettings.mockResolvedValue({
      id: 1,
      centerId: 2,
      centerKey: 'center-beta',
      centerName: 'Center Beta',
      processorId: 11,
      processorName: 'Processor Two',
      annotatorName: 'annotator_b',
      reportTemplateName: 'template_b',
      aiDatasetId: 102,
      aiDatasetName: 'dataset_labels_beta',
      aiDatasetType: 'image',
      primaryAnnotationDatasetValid: true,
      primaryAnnotationDatasetError: null,
      updatedAt: '2026-03-26T13:15:00Z',
      backupStatus: {
        ready: true,
        missingPaths: [],
        requiredPathCount: 2,
        availablePathCount: 2,
        sourceRoots: [
          { label: 'storage', path: '/srv/storage', exists: true, fileCount: 4 },
          { label: 'io', path: '/srv/io', exists: true, fileCount: 2 }
        ]
      }
    })

    hoisted.triggerApplicationBackup.mockResolvedValue({
      targetRoot: '/mnt/usb/lx-annotate-backup-20260330-120000',
      copiedRoots: []
    })

    hoisted.triggerApplicationAiDatasetExport.mockResolvedValue({
      success: true,
      artifactId: 'artifact-100',
      datasetId: 100,
      datasetName: 'dataset_alpha',
      datasetType: 'image',
      outputPath: '/srv/export/ai_datasets/dataset_alpha_image_20260330T120000Z.json',
      downloadUrl: '/api/settings/application/ai_dataset_export/artifact-100/download/',
      sha256: 'a'.repeat(64),
      byteSize: 2048,
      status: 'completed',
      error: null,
      summary: {
        imageAnnotationCount: 0,
        videoAnnotationCount: 0,
        frameCount: 0,
        videoCount: 0,
        labelCount: 0
      }
    })

    hoisted.triggerApplicationVideoDimensionBackfill.mockResolvedValue({
      runId: 'run-1',
      status: 'completed',
      dryRun: true,
      limit: 5,
      createdAt: '2026-04-29T12:00:00Z',
      startedAt: '2026-04-29T12:00:01Z',
      finishedAt: '2026-04-29T12:00:02Z',
      result: {
        count: 1,
        summary: { would_repair: 1 },
        items: [
          {
            videoId: 123,
            status: 'would_repair',
            sourceDimensions: [1920, 1080],
            processedDimensions: [1440, 1080],
            repaired: false,
            detail: ''
          }
        ]
      },
      error: null,
      stdout: ''
    })
  })

  it('loads and saves the signed-in annotator profession independently of global settings', async () => {
    hoisted.fetchAnnotatorProfile.mockResolvedValue({
      profession: 'medical_student',
      academicTitles: ['bsc']
    })
    hoisted.saveAnnotatorProfile.mockResolvedValue({
      profession: 'nurse',
      academicTitles: ['bsc', 'msc']
    })
    const wrapper = mountSettingsPage()
    await flushPromises()

    const select = wrapper.get<HTMLSelectElement>('[data-test="my-profession"]')
    expect(select.findAll('option').map((option) => option.text())).toEqual([
      'Keine Angabe',
      'Ärztin/Arzt',
      'Medizinstudierende',
      'Pflegefachkraft',
      'Medizinische Fachassistenz',
      'Medizininformatik',
      'Nichtmedizinisches Personal'
    ])
    for (const label of ['Bachelor (B.Sc.)', 'Master (M.Sc.)', 'Doktorgrad', 'Professur']) {
      expect(wrapper.text()).toContain(label)
    }
    expect(select.element.value).toBe('medical_student')
    expect(wrapper.get<HTMLInputElement>('[data-test="my-title-bsc"]').element.checked).toBe(true)
    await select.setValue('nurse')
    await wrapper.get('[data-test="my-title-msc"]').setValue(true)
    await wrapper.get('[data-test="save-my-profession"]').trigger('submit')
    await flushPromises()

    expect(hoisted.saveAnnotatorProfile).toHaveBeenCalledWith({
      profession: 'nurse',
      academicTitles: ['bsc', 'msc']
    })
    expect(hoisted.updateApplicationSettings).not.toHaveBeenCalled()
    expect(wrapper.get('[data-test="save-my-profession"]').attributes('disabled')).toBeDefined()
  })

  it('shows the registry identity when reporting uses another package', async () => {
    hoisted.terminologyStore.activeBundle = {
      ...hoisted.terminologyStore.registryActiveBundle,
      moduleName: 'reporting_only'
    }
    hoisted.terminologyStore.activeBundleLabel = 'reporting_only · 2026.04.30'
    const wrapper = mountSettingsPage()
    await flushPromises()
    expect(wrapper.text()).toContain('editor_bundle · 2026.04.30')
    expect(wrapper.text()).not.toContain('reporting_only')
    expect(wrapper.get<HTMLSelectElement>('[data-test="terminology-bundle-select"]').element.value)
      .toBe('editor_bundle@@2026.04.30')
    expect(wrapper.get('[data-test="activate-terminology-bundle"]').attributes('disabled')).toBeDefined()
    expect(hoisted.terminologyStore.selectBundle).not.toHaveBeenCalled()
  })

  it('links blocked terminology changes to the migration queue', async () => {
    const previous = hoisted.terminologyStore.error
    try {
      hoisted.terminologyStore.error = 'Terminology selection requires local migration review.'
      const wrapper = mountSettingsPage()
      await flushPromises()
      expect(wrapper.findAllComponents(RouterLinkStub).some(link =>
        link.props('to') === '/studies/migration'
      )).toBe(true)
      expect(wrapper.text()).toContain('Prüfen Sie die Migration')
    } finally {
      hoisted.terminologyStore.error = previous
    }
  })

  it('keeps a requested package selected across reloads and failed activation', async () => {
    const other = {
      ...hoisted.terminologyStore.registryActiveBundle,
      version: '2026.05.01',
      isActive: false
    }
    hoisted.terminologyStore.filteredBundles.push(other)
    hoisted.terminologyStore.selectBundle.mockRejectedValueOnce(new Error('Conflict'))
    try {
      const wrapper = mountSettingsPage()
      await flushPromises()
      const select = wrapper.get<HTMLSelectElement>('[data-test="terminology-bundle-select"]')
      await select.setValue('editor_bundle@@2026.05.01')
      await wrapper.get('[data-test="reload-terminology-bundles"]').trigger('click')
      await flushPromises()
      expect(select.element.value).toBe('editor_bundle@@2026.05.01')

      await wrapper.get('[data-test="activate-terminology-bundle"]').trigger('click')
      await flushPromises()
      expect(hoisted.terminologyStore.selectBundle).toHaveBeenCalledWith(other)
      expect(select.element.value).toBe('editor_bundle@@2026.05.01')
    } finally {
      hoisted.terminologyStore.filteredBundles.pop()
    }
  })

  it('loads the current defaults and saves updated selections', async () => {
    const wrapper = mountSettingsPage()
    await flushPromises()

    expect(hoisted.fetchApplicationSettings).toHaveBeenCalledTimes(1)
    expect(hoisted.fetchApplicationSettingsDropdowns).toHaveBeenCalledTimes(1)
    expect(wrapper.get('[data-test="summary-center"]').text()).toContain('Center Alpha')
    expect(wrapper.get('[data-test="summary-processor"]').text()).toContain('Processor One')
    expect(wrapper.get('[data-test="summary-annotator"]').text()).toContain(
      'Kein Standard-Annotator'
    )
    expect(wrapper.get('[data-test="summary-report-template"]').text()).toContain('Template A')
    expect(wrapper.get('[data-test="summary-ai-dataset"]').text()).toContain('dataset_alpha')
    expect(wrapper.get('[data-test="summary-ai-dataset-type"]').text()).toContain('Image')

    await wrapper.get('[data-test="center-select"]').setValue('2')
    await wrapper.get('[data-test="processor-select"]').setValue('11')
    await wrapper.get('[data-test="annotator-select"]').setValue('annotator_b')
    await wrapper.get('[data-test="report-template-select"]').setValue('template_b')
    expect(wrapper.get('[data-test="ai-dataset-select"]').text()).not.toContain('dataset_beta')
    await wrapper.get('[data-test="ai-dataset-select"]').setValue('102')
    await wrapper.get('[data-test="save-settings"]').trigger('click')
    await flushPromises()

    expect(hoisted.updateApplicationSettings).toHaveBeenCalledWith({
      centerId: 2,
      processorId: 11,
      annotatorName: 'annotator_b',
      reportTemplateName: 'template_b',
      aiDatasetId: 102,
      aiDatasetName: 'dataset_labels_beta',
      aiDatasetType: 'image'
    })
    expect(hoisted.toastSuccess).toHaveBeenCalledWith({
      text: 'Anwendungseinstellungen gespeichert.'
    })
    expect(wrapper.get('[data-test="summary-center"]').text()).toContain('Center Beta')
    expect(wrapper.get('[data-test="summary-processor"]').text()).toContain('Processor Two')
    expect(wrapper.get('[data-test="summary-annotator"]').text()).toContain('annotator_b')
    expect(wrapper.get('[data-test="summary-report-template"]').text()).toContain('Template B')
    expect(wrapper.get('[data-test="summary-ai-dataset"]').text()).toContain('dataset_labels_beta')
    expect(wrapper.get('[data-test="summary-ai-dataset-type"]').text()).toContain('Image')
  })

  it('shows a terminology loading failure while keeping application settings usable', async () => {
    hoisted.terminologyStore.loadBundles.mockRejectedValueOnce(
      new Error('Terminology service unavailable')
    )

    const wrapper = mountSettingsPage()
    await flushPromises()

    expect(wrapper.text()).toContain(
      'Terminologiepakete konnten nicht geladen werden. Bitte erneut versuchen.'
    )
    expect(wrapper.get('[data-test="summary-center"]').text()).toContain('Center Alpha')
  })

  it('imports multiple local or cloud-backed terminology ZIPs from settings', async () => {
    const wrapper = mountSettingsPage()
    await flushPromises()
    const firstArchive = new File(['first'], 'first.zip', { type: 'application/zip' })
    const secondArchive = new File(['second'], 'second.zip', { type: 'application/zip' })
    const input = wrapper.get('[data-test="terminology-zip-input"]')
    Object.defineProperty(input.element, 'files', {
      value: [firstArchive, secondArchive],
      configurable: true
    })

    await input.trigger('change')
    await flushPromises()

    expect(hoisted.terminologyStore.importBundles).toHaveBeenCalledWith([
      firstArchive,
      secondArchive
    ])
    expect(hoisted.toastSuccess).toHaveBeenCalledWith({
      text: '1 Pakete installiert'
    })
  })

  it('imports a selected terminology data folder from settings', async () => {
    const wrapper = mountSettingsPage()
    await flushPromises()
    const config = new File(['name: editor_bundle'], 'config.yaml', { type: 'text/yaml' })
    const input = wrapper.get('[data-test="terminology-folder-input"]')
    Object.defineProperty(input.element, 'files', { value: [config], configurable: true })

    await input.trigger('change')
    await flushPromises()

    expect(hoisted.terminologyStore.importBundleFolders).toHaveBeenCalledWith([config])
    expect(hoisted.toastSuccess).toHaveBeenCalledWith({
      text: '1 Pakete installiert'
    })
  })

  it('runs a backup when the data paths are complete', async () => {
    const wrapper = mountSettingsPage()
    await flushPromises()

    await wrapper.get('[data-test="backup-target-path"]').setValue('/mnt/usb')
    await wrapper.get('[data-test="run-backup"]').trigger('click')
    await flushPromises()

    expect(hoisted.triggerApplicationBackup).toHaveBeenCalledWith({
      targetPath: '/mnt/usb'
    })
    expect(hoisted.toastSuccess).toHaveBeenCalledWith({
      text: 'Backup erfolgreich erstellt.'
    })
  })

  it('exports the configured ai dataset', async () => {
    const wrapper = mountSettingsPage()
    await flushPromises()

    await wrapper.get('[data-test="run-ai-dataset-export"]').trigger('click')
    await flushPromises()

    expect(hoisted.triggerApplicationAiDatasetExport).toHaveBeenCalledWith({
      datasetId: 100,
      allCenters: false,
      centerKey: 'center-alpha',
      onlyValidated: true
    })
    expect(wrapper.get('[data-test="ai-dataset-export-result"]').text()).toContain('2.0 KB')
    expect(wrapper.get('[data-test="download-ai-dataset-export"]').attributes('href')).toBe(
      '/api/settings/application/ai_dataset_export/artifact-100/download/'
    )
    expect(hoisted.toastSuccess).toHaveBeenCalledWith({
      text: 'KI-Datensatz erfolgreich exportiert.'
    })
  })

  it('exports the configured ai dataset for all centers when selected', async () => {
    const wrapper = mountSettingsPage()
    await flushPromises()

    await wrapper.get('[data-test="ai-dataset-export-scope"]').setValue('all')
    await wrapper.get('[data-test="run-ai-dataset-export"]').trigger('click')
    await flushPromises()

    expect(hoisted.triggerApplicationAiDatasetExport).toHaveBeenCalledWith({
      datasetId: 100,
      allCenters: true,
      centerKey: null,
      onlyValidated: true
    })
  })

  it('starts the video dimension backfill from application settings', async () => {
    const wrapper = mountSettingsPage()
    await flushPromises()

    await wrapper.get('[data-test="video-dimension-backfill-limit"]').setValue('5')
    await wrapper.get('[data-test="run-video-dimension-backfill"]').trigger('click')
    await flushPromises()

    expect(hoisted.triggerApplicationVideoDimensionBackfill).toHaveBeenCalledWith({
      dryRun: true,
      limit: 5
    })
    expect(wrapper.text()).toContain('1 Videos geprüft')
    expect(hoisted.toastSuccess).toHaveBeenCalledWith({
      text: 'Video-Dimensionsprüfung gestartet.'
    })
  })

  it('polls a queued video dimension backfill until it finishes', async () => {
    vi.useFakeTimers()
    try {
      hoisted.triggerApplicationVideoDimensionBackfill.mockResolvedValueOnce({
        runId: 'run-queued',
        status: 'queued',
        dryRun: true,
        limit: null,
        createdAt: '2026-04-29T12:00:00Z',
        startedAt: null,
        finishedAt: null,
        result: null,
        error: null,
        stdout: ''
      })
      hoisted.fetchApplicationVideoDimensionBackfillRun.mockResolvedValueOnce({
        runId: 'run-queued',
        status: 'completed',
        dryRun: true,
        limit: null,
        createdAt: '2026-04-29T12:00:00Z',
        startedAt: '2026-04-29T12:00:01Z',
        finishedAt: '2026-04-29T12:00:02Z',
        result: {
          count: 2,
          summary: { repaired: 1 },
          items: []
        },
        error: null,
        stdout: ''
      })

      const wrapper = mountSettingsPage()
      await flushPromises()

      await wrapper.get('[data-test="run-video-dimension-backfill"]').trigger('click')
      await flushPromises()

      expect(wrapper.text()).toContain('Lauf gestartet: queued')

      await vi.advanceTimersByTimeAsync(1000)
      await flushPromises()

      expect(hoisted.fetchApplicationVideoDimensionBackfillRun).toHaveBeenCalledWith('run-queued')
      expect(wrapper.text()).toContain('2 Videos geprüft')
    } finally {
      vi.useRealTimers()
    }
  })
})
