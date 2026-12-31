import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import axiosInstance, { convertIncomingResponseData, r } from '@/api/axiosInstance'
import ModelTrainingPage from '../ModelTrainingPage.vue'

const hoisted = vi.hoisted(() => ({
  fetchModelTrainingOptions: vi.fn(),
  fetchModelTrainingRuns: vi.fn(),
  createModelTrainingRun: vi.fn(),
  fetchModelTrainingRun: vi.fn(),
  fetchAiDatasetFrameBucketDistribution: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn()
}))

vi.mock('@/api/modelTrainingApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/modelTrainingApi')>()),
  fetchModelTrainingOptions: hoisted.fetchModelTrainingOptions,
  fetchModelTrainingRuns: hoisted.fetchModelTrainingRuns,
  createModelTrainingRun: hoisted.createModelTrainingRun,
  fetchModelTrainingRun: hoisted.fetchModelTrainingRun
}))

vi.mock('@/api/aiDatasetApi', () => ({
  fetchAiDatasetFrameBucketDistribution: hoisted.fetchAiDatasetFrameBucketDistribution
}))

vi.mock('@/stores/toastStore', () => ({
  useToastStore: () => ({
    success: hoisted.toastSuccess,
    error: hoisted.toastError
  })
}))

enableAutoUnmount(afterEach)

describe('ModelTrainingPage', () => {
  it('deploys only the checked approval and requires a fresh status after uncertainty', async () => {
    const jobId = 'cbed4396-b77c-42d7-ad6f-8148d0600b2b'
    const request = vi.spyOn(axiosInstance, 'request')
    const wrapper = mount(ModelTrainingPage, { attachTo: document.body })
    await flushPromises()
    const deploy = wrapper.get('[data-test="job-deploy"]')
    const status = wrapper.get('[data-test="job-status"]')
    const center = wrapper.get('[data-test="job-center"]')
    await center.setValue('9')
    await wrapper.get('[data-test="job-id"]').setValue(jobId)
    expect(deploy.attributes('disabled')).toBeDefined()
    const url = r(`settings/application/model_training/lx-ai/9/${jobId}/`)
    const check = async (centerId: number) => {
      request.mockResolvedValueOnce({ data: { jobId, centerId, state: 'ready' } })
      await status.trigger('click')
      await flushPromises()
    }
    await check(8)
    expect(deploy.attributes('disabled')).toBeDefined()
    await check(9)
    expect(request).toHaveBeenLastCalledWith({ method: 'GET', url, timeout: 30000 })
    expect(deploy.attributes('disabled')).toBeUndefined()
    await center.setValue('10')
    expect(deploy.attributes('disabled')).toBeDefined()
    await center.setValue('9')
    await check(9)
    request.mockRejectedValueOnce(new Error('timeout'))
    await deploy.trigger('click')
    await flushPromises()
    expect(request).toHaveBeenLastCalledWith({ method: 'POST', url, timeout: 30000 })
    expect(deploy.attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-test="job-result"]').text()).toContain('Status unbekannt')
    await check(9)
    request.mockResolvedValueOnce({ data: { jobId, centerId: 9, state: 'pending' } })
    await deploy.trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-test="job-result"]').text()).toContain('eingeplant')
    expect(deploy.attributes('disabled')).toBeDefined()
    request.mockRestore()
  })

  afterEach(() => {
    vi.useRealTimers()
  })
  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
    localStorage.clear()
    hoisted.fetchModelTrainingRuns.mockResolvedValue([])
    hoisted.fetchAiDatasetFrameBucketDistribution.mockResolvedValue({
      datasetId: 7,
      name: 'Dataset A',
      datasetType: 'image',
      aiModelType: 'image_multilabel_classification',
      isActive: true,
      updatedAt: '2026-04-17T10:00:00Z',
      labelGroupId: null,
      labelGroupName: null,
      targetLabelId: null,
      targetLabelName: null,
      predictionSegmentsOnly: false,
      summary: {
        imageAnnotationCount: 3,
        videoAnnotationCount: 2,
        annotationFrameCount: 3,
        segmentFrameCount: 4,
        mergedFrameCount: 6,
        videoCount: 2,
        labelCount: 5
      },
      targetBuckets: [],
      labelDistribution: [],
      annotationFrameBuckets: [],
      segmentFrameBuckets: [],
      mergedFrameBuckets: []
    })
    hoisted.fetchModelTrainingOptions.mockResolvedValue({
      trainingTargets: [
        {
          value: 'image_multilabel',
          label: 'Image Multilabel Model',
          description: 'Frame classifier.'
        },
        {
          value: 'phi_region_detector',
          label: 'PHI Region Detector',
          description: 'Custom detector.'
        }
      ],
      aiDatasets: [
        {
          id: 7,
          value: 'Dataset A',
          label: 'Dataset A',
          datasetType: 'image',
          aiModelType: 'image_multilabel_classification',
          isActive: true,
          nameCount: 1
        },
        {
          id: 9,
          value: 'Dataset B',
          label: 'Dataset B',
          datasetType: 'video',
          aiModelType: 'video_segment_classification',
          isActive: false,
          nameCount: 1
        }
      ],
      backbones: [
        {
          value: 'gastro_rn50',
          label: 'GastroNet ResNet50',
          description: 'ResNet50 with GastroNet checkpoint support.'
        }
      ],
      featureModes: [
        {
          value: 'freeze_backbone',
          label: 'Frozen Backbone',
          description: 'Head-only training.'
        }
      ],
      phiRegionDetector: {
        baseModels: [
          {
            value: 'yolov8n.pt',
            label: 'YOLOv8 Nano',
            description: 'Small detector.'
          }
        ],
        defaults: {
          baseModel: 'yolov8n.pt',
          datasetYaml: '',
          outputDir: '/tmp/phi-runs',
          runName: '',
          epochs: 50,
          batchSize: 16,
          inputSize: 640,
          device: 'auto',
          workers: 4,
          patience: 25,
          exportOnnx: true,
          confidenceThreshold: 0.35,
          nmsThreshold: 0.45,
          classIds: ''
        }
      },
      defaults: {
        epochs: 10,
        batchSize: 32,
        labelsetVersion: 2,
        backboneName: 'gastro_rn50',
        featureMode: 'freeze_backbone',
        treatUnlabeledAsNegative: true,
        backboneCheckpoint: null
      }
    })
  })

  it('compares image models only on identical test data and filters documented plans', async () => {
    const run = (runId: string, digest: string, correct: boolean) => {
      const rates = { precision: correct ? 1 : null, recall: Number(correct), f1: Number(correct) }
      const test = {
        ...rates,
        tp: Number(correct),
        fp: 0,
        tn: 1,
        fn: Number(!correct),
        perLabel: [{ support: 1, ...rates }]
      }
      return {
        runId,
        status: 'completed',
        createdAt: '2026-01-01',
        datasetId: 7,
        datasetName: 'A',
        backboneName: runId,
        activeLearning: correct
          ? { plannedFrameCount: 15, candidateFrameCount: 20, reviewedSegmentCount: 3 }
          : null,
        result: {
          trainingResult: {
            modelSpec: { labels: ['alpha'] },
            metrics: { test, trainingCount: 10, testCount: 2, holdoutId: digest.repeat(64) }
          }
        }
      }
    }
    hoisted.fetchModelTrainingRuns.mockResolvedValue([
      run('best', 'a', true),
      run('other', 'b', true),
      run('base', 'a', false)
    ])
    const wrapper = mount(ModelTrainingPage)
    await flushPromises()
    const panel = wrapper.get('.rounds')
    await panel.get('[data-test="round-split"]').setValue('test')
    await panel.get('[data-test="round-reference"]').setValue('base')
    const rows = panel.findAll('tbody tr')
    expect(rows[0].text()).toContain('+100')
    expect(rows[1].text()).not.toContain('+100')
    await rows[1].get('button').trigger('click')
    expect(wrapper.get('.evaluation .identity').text()).toContain('Lauf other')
    await panel.get('[data-test="round-model"]').setValue('best')
    expect(panel.findAll('tbody tr')).toHaveLength(1)
    await panel.get('tbody button').trigger('click')
    expect(panel.text()).toContain('Geplante Frames 15')
    await panel.get('[data-test="round-model"]').setValue('')
    await panel.get('input[type="checkbox"]').setValue(true)
    expect(panel.findAll('tbody tr')).toHaveLength(2)
    expect(panel.text()).not.toContain('+100')
  })

  it('reads aggregate text rounds locally, preserves missing support and rejects extra fields', async () => {
    const wrapper = mount(ModelTrainingPage)
    await flushPromises()
    const panel = wrapper.get('.rounds')
    await panel.get('[data-test="mode-text"]').trigger('click')
    const input = panel.get('input[type="file"]')
    const zero = { precision: null, recall: 0, f1: 0 }
    const report = {
      schemaVersion: 1,
      modality: 'text',
      dataset: 'cohort',
      model: 'frozen-v1',
      runId: 'round-1',
      round: 1,
      labels: ['alpha', 'beta'],
      history: { trainLoss: [1], valLoss: [0.9] },
      trainingCount: 6,
      validationCount: 1,
      testCount: 0,
      selectedCount: 2,
      test: null,
      holdoutId: null,
      validation: {
        tp: 0,
        fp: 0,
        fn: 1,
        tn: 1,
        ...zero,
        perLabel: [
          { support: 1, ...zero },
          { support: 0, precision: null, recall: null, f1: null }
        ]
      }
    }
    async function read(...summaries: unknown[]) {
      const files = summaries.map((item) => ({
        size: 512,
        text: () => Promise.resolve(JSON.stringify(item))
      }))
      Object.defineProperty(input.element, 'files', { value: files, configurable: true })
      await input.trigger('change')
      await flushPromises()
    }
    const earlier = { ...report, runId: 'round-0', trainingCount: 3 }
    await read(earlier, report)
    expect(panel.findAll('.learning-curve .sample')).toHaveLength(2)
    expect(panel.find('.learning-curve polyline').exists()).toBe(false)
    expect(panel.get('tbody').text()).toContain('frozen-v1')
    expect(panel.get('meter').attributes('value')).toBe('0')
    await panel.get('[data-test="round-label"]').setValue('beta')
    expect(panel.find('meter').exists()).toBe(false)
    await panel.get('tbody button').trigger('click')
    expect(panel.get('.evaluation').text()).toContain('Positive Texte')
    expect(panel.text()).toContain('Zur Prüfung ausgewählt 2')
    for (const invalid of [
      { ...report, rawText: 'forbidden' },
      { ...report, labels: ['alpha', 'alpha'] },
      { ...report, trainingCount: -1 },
      report
    ]) {
      await read(report, invalid)
      expect(panel.get('[role="alert"]').text()).toContain('Ungültige')
      expect(panel.find('table').exists()).toBe(false)
      expect(panel.text()).not.toContain('forbidden')
    }
    expect(hoisted.createModelTrainingRun).not.toHaveBeenCalled()
  })

  it('loads training options and starts a run', async () => {
    hoisted.createModelTrainingRun.mockResolvedValue({
      runId: 'run-1',
      status: 'queued',
      datasetId: 7,
      datasetName: 'Dataset A',
      backboneName: 'gastro_rn50',
      featureMode: 'freeze_backbone',
      freezeBackbone: true,
      epochs: 10,
      batchSize: 32,
      labelsetVersion: 2,
      treatUnlabeledAsNegative: false,
      backboneCheckpoint: null,
      createdAt: '2026-04-17T10:00:00Z',
      startedAt: null,
      finishedAt: null,
      result: null,
      error: null,
      stdout: ''
    })
    hoisted.fetchModelTrainingRun.mockResolvedValue({
      runId: 'run-1',
      status: 'completed',
      datasetId: 7,
      datasetName: 'Dataset A',
      backboneName: 'gastro_rn50',
      featureMode: 'freeze_backbone',
      freezeBackbone: true,
      epochs: 10,
      batchSize: 32,
      labelsetVersion: 2,
      treatUnlabeledAsNegative: false,
      backboneCheckpoint: null,
      createdAt: '2026-04-17T10:00:00Z',
      startedAt: '2026-04-17T10:00:01Z',
      finishedAt: '2026-04-17T10:10:00Z',
      result: {
        modelPath: '/tmp/model.pth',
        metaPath: '/tmp/meta.json'
      },
      error: null,
      stdout: 'training finished'
    })

    const wrapper = mount(ModelTrainingPage, { attachTo: document.body })
    await flushPromises()

    expect(hoisted.fetchModelTrainingOptions).toHaveBeenCalledTimes(1)
    expect(hoisted.fetchModelTrainingRuns).toHaveBeenCalledTimes(1)
    const datasetSelect = wrapper.get('[data-test="training-dataset-select"]')
      .element as HTMLSelectElement
    expect(datasetSelect.value).toBe('7')
    expect(Array.from(datasetSelect.options).map((option) => option.textContent)).not.toContain(
      'Dataset B (ID: 9)'
    )
    expect(wrapper.text()).toContain('nicht als Frame-Annotationen gespeichert')
    expect(wrapper.get('[data-test="training-dataset-summary"]').text()).toContain(
      '6 Frames in der Auswahl'
    )

    await wrapper.get('[data-test="start-training-run"]').trigger('click')
    await flushPromises()

    expect(hoisted.createModelTrainingRun).toHaveBeenCalledWith({
      datasetId: 7,
      annotationSourceScope: 'all',
      backboneName: 'gastro_rn50',
      featureMode: 'freeze_backbone',
      epochs: 10,
      batchSize: 32,
      labelsetVersion: 2,
      treatUnlabeledAsNegative: false,
      backboneCheckpoint: null
    })
    expect(hoisted.fetchModelTrainingRun).toHaveBeenCalledWith('run-1')
    expect(wrapper.text()).toContain('Training abgeschlossen')
    expect(wrapper.text()).toContain('/tmp/model.pth')
  })

  it('starts image training with segment-only annotation scope', async () => {
    hoisted.createModelTrainingRun.mockResolvedValue({
      runId: 'run-segments',
      status: 'queued',
      datasetId: 7,
      datasetName: 'Dataset A',
      annotationSourceScope: 'segment_only',
      backboneName: 'gastro_rn50',
      featureMode: 'freeze_backbone',
      freezeBackbone: true,
      epochs: 10,
      batchSize: 32,
      labelsetVersion: 2,
      treatUnlabeledAsNegative: true,
      backboneCheckpoint: null,
      createdAt: '2026-04-17T10:00:00Z',
      startedAt: null,
      finishedAt: null,
      result: null,
      error: null,
      stdout: ''
    })
    hoisted.fetchModelTrainingRun.mockResolvedValue({
      runId: 'run-segments',
      status: 'completed',
      datasetId: 7,
      datasetName: 'Dataset A',
      annotationSourceScope: 'segment_only',
      backboneName: 'gastro_rn50',
      featureMode: 'freeze_backbone',
      freezeBackbone: true,
      epochs: 10,
      batchSize: 32,
      labelsetVersion: 2,
      treatUnlabeledAsNegative: true,
      backboneCheckpoint: null,
      createdAt: '2026-04-17T10:00:00Z',
      startedAt: '2026-04-17T10:00:01Z',
      finishedAt: '2026-04-17T10:10:00Z',
      result: null,
      error: null,
      stdout: 'training finished'
    })

    const wrapper = mount(ModelTrainingPage, { attachTo: document.body })
    await flushPromises()

    const policy = wrapper.get<HTMLInputElement>('#treat-unlabeled-as-negative')
    expect(policy.element.checked).toBe(false)
    await policy.setValue(true)
    await wrapper.get('[data-test="annotation-source-segment_only"]').trigger('click')
    expect(policy.element.checked).toBe(false)
    await policy.setValue(true)
    await wrapper.get('[data-test="start-training-run"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-test="training-dataset-summary"]').text()).toContain(
      '4 Frames in der Auswahl'
    )
    expect(hoisted.createModelTrainingRun).toHaveBeenCalledWith(
      expect.objectContaining({
        datasetId: 7,
        treatUnlabeledAsNegative: true,
        annotationSourceScope: 'segment_only'
      })
    )
    expect(wrapper.text()).toContain('Nur Segmente')
  })

  it('uses native number validation before requesting a run', async () => {
    const wrapper = mount(ModelTrainingPage, { attachTo: document.body })
    await flushPromises()
    expect(hoisted.fetchAiDatasetFrameBucketDistribution).toHaveBeenCalledTimes(1)
    await wrapper.get('[data-test="training-epochs-input"]').setValue('0')
    await wrapper.get('[data-test="start-training-run"]').trigger('click')
    expect(hoisted.createModelTrainingRun).not.toHaveBeenCalled()
  })

  it('rejects a summary for a different dataset without displaying an invented zero', async () => {
    hoisted.fetchAiDatasetFrameBucketDistribution.mockResolvedValueOnce({ datasetId: 99 })
    const wrapper = mount(ModelTrainingPage, { attachTo: document.body })
    await flushPromises()
    const summary = wrapper.get('[data-test="training-dataset-summary"]')
    expect(summary.get('[role="alert"]').text()).toContain('nicht geladen')
    expect(summary.text()).not.toContain('0 Frames')
    expect(wrapper.get('[data-test="start-training-run"]').attributes('disabled')).toBeDefined()
  })

  it('disables image training when selected annotation scope has no frames', async () => {
    hoisted.fetchAiDatasetFrameBucketDistribution.mockResolvedValue({
      datasetId: 7,
      name: 'Dataset A',
      datasetType: 'image',
      aiModelType: 'image_multilabel_classification',
      isActive: true,
      updatedAt: '2026-04-17T10:00:00Z',
      labelGroupId: null,
      labelGroupName: null,
      targetLabelId: null,
      targetLabelName: null,
      predictionSegmentsOnly: false,
      summary: {
        imageAnnotationCount: 3,
        videoAnnotationCount: 0,
        annotationFrameCount: 3,
        segmentFrameCount: 0,
        mergedFrameCount: 3,
        videoCount: 1,
        labelCount: 2
      },
      targetBuckets: [],
      labelDistribution: [],
      annotationFrameBuckets: [],
      segmentFrameBuckets: [],
      mergedFrameBuckets: []
    })

    const wrapper = mount(ModelTrainingPage, { attachTo: document.body })
    await flushPromises()

    await wrapper.get('[data-test="annotation-source-segment_only"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-test="start-training-run"]').attributes('disabled')).toBeDefined()
    expect(wrapper.text()).toContain('keine trainierbaren Frames')
  })

  it('shows backend validation errors when starting image training fails', async () => {
    hoisted.createModelTrainingRun.mockRejectedValue({
      response: {
        data: {
          errors: {
            annotationSourceScope:
              'annotation_source_scope must be one of: all, frame_only, segment_only.'
          }
        }
      }
    })

    const wrapper = mount(ModelTrainingPage, { attachTo: document.body })
    await flushPromises()

    await wrapper.get('[data-test="start-training-run"]').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('annotation_source_scope must be one of')
  })

  it('starts a PHI region detector training run', async () => {
    hoisted.createModelTrainingRun.mockResolvedValue({
      runId: 'phi-run-1',
      trainingTarget: 'phi_region_detector',
      status: 'queued',
      datasetId: null,
      datasetName: 'dataset.yaml',
      datasetType: 'image',
      aiModelType: 'phi_region_detector',
      backboneName: 'yolov8n.pt',
      featureMode: 'yolo_onnx_detector',
      freezeBackbone: false,
      epochs: 50,
      batchSize: 16,
      labelsetVersion: 1,
      treatUnlabeledAsNegative: false,
      backboneCheckpoint: null,
      createdAt: '2026-04-17T10:00:00Z',
      startedAt: null,
      finishedAt: null,
      result: null,
      error: null,
      stdout: ''
    })
    hoisted.fetchModelTrainingRun.mockResolvedValue({
      runId: 'phi-run-1',
      trainingTarget: 'phi_region_detector',
      status: 'completed',
      datasetId: null,
      datasetName: 'dataset.yaml',
      datasetType: 'image',
      aiModelType: 'phi_region_detector',
      backboneName: 'yolov8n.pt',
      featureMode: 'yolo_onnx_detector',
      freezeBackbone: false,
      epochs: 50,
      batchSize: 16,
      labelsetVersion: 1,
      treatUnlabeledAsNegative: false,
      backboneCheckpoint: null,
      createdAt: '2026-04-17T10:00:00Z',
      startedAt: '2026-04-17T10:00:01Z',
      finishedAt: '2026-04-17T10:10:00Z',
      result: {
        modelPath: '/tmp/phi.onnx',
        metaPath: '/tmp/phi.json'
      },
      artifactPaths: {
        checkpointPath: '/tmp/best.pt'
      },
      error: null,
      stdout: 'phi training finished'
    })

    const wrapper = mount(ModelTrainingPage, { attachTo: document.body })
    await flushPromises()

    await wrapper.findAll('.training-target-button')[1].trigger('click')
    await wrapper.get('[data-test="phi-dataset-yaml-input"]').setValue('/tmp/dataset.yaml')
    await wrapper.get('[data-test="start-training-run"]').trigger('click')
    await flushPromises()

    expect(hoisted.createModelTrainingRun).toHaveBeenCalledWith({
      trainingTarget: 'phi_region_detector',
      datasetYaml: '/tmp/dataset.yaml',
      outputDir: '/tmp/phi-runs',
      baseModel: 'yolov8n.pt',
      runName: null,
      epochs: 50,
      batchSize: 16,
      inputSize: 640,
      device: 'auto',
      workers: 4,
      patience: 25,
      exportOnnx: true,
      confidenceThreshold: 0.35,
      nmsThreshold: 0.45,
      classIds: ''
    })
    expect(wrapper.text()).toContain('PHI Region Detector')
    expect(wrapper.text()).toContain('/tmp/phi.onnx')
    expect(wrapper.find('.evaluation').exists()).toBe(false)
  })

  it('restores recent persisted runs and renders lost state', async () => {
    hoisted.fetchModelTrainingRuns.mockResolvedValue([
      {
        runId: 'lost-run',
        status: 'lost',
        datasetId: 7,
        datasetName: 'Dataset A',
        backboneName: 'gastro_rn50',
        featureMode: 'freeze_backbone',
        freezeBackbone: true,
        epochs: 10,
        batchSize: 32,
        labelsetVersion: 2,
        treatUnlabeledAsNegative: true,
        backboneCheckpoint: null,
        createdAt: '2026-04-17T10:00:00Z',
        startedAt: '2026-04-17T10:00:01Z',
        finishedAt: '2026-04-17T10:05:00Z',
        result: null,
        artifactPaths: {},
        error: 'Marked LOST after backend restart.',
        stdout: ''
      }
    ])

    const wrapper = mount(ModelTrainingPage, { attachTo: document.body })
    await flushPromises()

    expect(wrapper.get('[data-test="training-runs-list"]').text()).toContain('Dataset A')
    expect(wrapper.text()).toContain('Ergebnis verloren')
    expect(wrapper.text()).toContain('Marked LOST after backend restart.')
  })

  it('distinguishes measured zero from missing scores and keeps split labels aligned', async () => {
    const validation = {
      tp: 0,
      fp: 2,
      fn: 5,
      precision: 0,
      recall: 0,
      f1: 0,
      perLabel: [
        { support: 5, precision: 0, recall: 0, f1: 0 },
        { support: 0, precision: null, recall: 0, f1: 0 }
      ]
    }
    const test = { precision: 2, recall: null, f1: 0.0002, perLabel: [] }
    hoisted.fetchModelTrainingRuns.mockResolvedValue([
      {
        runId: 'complete',
        epochs: 4,
        datasetName: 'Dataset A',
        status: 'completed',
        treatUnlabeledAsNegative: true,
        result: {
          history: { trainLoss: [1, 0.7, 0.38, 0.21], valLoss: [0.86, 0.62, 0.5, 0.69] },
          trainingResult: {
            modelSpec: { labels: ['blood', 'polyp'] },
            metrics: { validation, test, classWeights: [1, 0] }
          }
        }
      }
    ])
    const wrapper = mount(ModelTrainingPage, { attachTo: document.body })
    await flushPromises()
    expect(wrapper.text()).toContain('Als negativ gewertet')
    const panel = wrapper.get('.evaluation')
    expect(panel.get('.identity').text()).toContain('Dataset A · Lauf complete')
    expect(panel.get('.counts').text()).toContain('Falsch negativ 5')
    expect(panel.get('polyline').attributes('points')).toMatch(/^0,0 .* 300,79$/)
    expect(panel.get('.epoch-values tbody tr:last-child').text()).toContain('0,210,69')
    const rows = panel.findAll('.table-responsive tbody tr')
    expect(rows[0]?.get('th').text()).toContain('blood')
    expect(rows[0]?.get('small').text()).toBe('Positive Frames: 5')
    expect(rows[0]?.findAll('td').map((cell) => cell.text().replace(/\s/g, ''))).toEqual([
      '0%',
      '0%',
      '0%'
    ])
    expect(rows[1]?.get('th').text()).toContain('Trainingsgewicht 0')
    expect(rows[1]?.findAll('td').map((cell) => cell.text())).toEqual(['—', '—', '—'])
    await panel.get('button[aria-pressed="false"]').trigger('click')
    expect(panel.get('h3').text()).toContain('Test')
    expect(panel.find('.table-responsive').exists()).toBe(false)
    expect(panel.find('.counts').exists()).toBe(false)
    expect(panel.findAll('dd').map((el) => el.text())).toEqual(['—', '—', '< 0,1 %'])
  })

  it('preserves the reviewed run on reload and distinguishes undefined precision from zero recall', async () => {
    const validation = { tp: 0, fp: 0, fn: 3, precision: 0, recall: 0, f1: 0, perLabel: [] }
    const test = { ...validation, fn: 0, fp: -1 }
    hoisted.fetchModelTrainingRuns.mockResolvedValue([
      { runId: 'newer', status: 'completed', result: null },
      {
        runId: 'older',
        status: 'completed',
        result: {
          trainingResult: { metrics: { validation, test } },
          history: { trainLoss: [0], valLoss: [0] }
        }
      }
    ])
    const wrapper = mount(ModelTrainingPage, { attachTo: document.body })
    await flushPromises()
    await wrapper.get('.recent-run-row[aria-pressed="false"]').trigger('click')
    await wrapper.get('.card-header-row button').trigger('click')
    await flushPromises()
    const panel = wrapper.get('.evaluation')
    expect(panel.get('.identity').text()).toContain('older')
    expect(panel.findAll('dd').map((el) => el.text().replace(/\s/g, ''))).toEqual(['—', '0%', '0%'])
    expect(panel.find('svg').exists()).toBe(false)
    expect(panel.get('details').element.open).toBe(true)
    await panel.get('button[aria-pressed="false"]').trigger('click')
    expect(panel.find('.counts').exists()).toBe(false)
    expect(panel.findAll('dd').map((el) => el.text())).toEqual(['—', '—', '—'])
  })

  it('renders the server wire format through the shared response converter', async () => {
    const validation = {
      tp: 3,
      fp: 1,
      fn: 2,
      precision: 0.75,
      recall: 0.6,
      f1: 0.66666,
      per_label: [{ support: 5, precision: 0.75, recall: 0.6, f1: 0.66666 }]
    }
    const data = convertIncomingResponseData([
      {
        run_id: 'wire',
        status: 'completed',
        dataset_name: 'Dataset A',
        epochs: 3,
        training_target: 'image_multilabel',
        treat_unlabeled_as_negative: false,
        result: {
          training_result: {
            model_spec: { labels: ['polyp'] },
            metrics: { validation, class_weights: [1] }
          },
          history: { train_loss: [0.2, 0.1], val_loss: [0.4, 0.35] }
        }
      }
    ])
    hoisted.fetchModelTrainingRuns.mockResolvedValue(data)
    const wrapper = mount(ModelTrainingPage, { attachTo: document.body })
    await flushPromises()
    const panel = wrapper.get('.evaluation')
    expect(panel.get('.identity').text()).toContain('Dataset A · Lauf wire')
    expect(panel.get('tbody th').text()).toContain('polyp')
    expect(panel.get('tbody td:last-child').text()).toMatch(/66,7\s*%/)
    expect(panel.text()).toContain('Kein vollständiger Verlustverlauf')
    expect(panel.find('svg').exists()).toBe(false)
  })

  it.each([
    { valLoss: [1] },
    { valLoss: [1, -2] },
    { valLoss: [1, Number.NaN] },
    { valLoss: [1, null] }
  ])('rejects invalid loss history %j', async ({ valLoss }) => {
    hoisted.fetchModelTrainingRuns.mockResolvedValue([
      {
        runId: 'partial',
        status: 'completed',
        result: { history: { trainLoss: [1, 0], valLoss } }
      }
    ])
    const wrapper = mount(ModelTrainingPage, { attachTo: document.body })
    await flushPromises()
    expect(wrapper.find('.evaluation svg').exists()).toBe(false)
    expect(wrapper.text()).toContain('Kein vollständiger Verlustverlauf')
  })

  it('blocks concurrent submission and retries a failed refresh while reviewing history', async () => {
    vi.useFakeTimers()
    hoisted.fetchModelTrainingRuns.mockResolvedValue([
      { runId: 'previous', status: 'completed', result: null }
    ])
    hoisted.createModelTrainingRun.mockResolvedValue({ runId: 'new', status: 'queued' })
    let complete!: () => void
    hoisted.fetchModelTrainingRun
      .mockRejectedValueOnce(new Error('offline'))
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            complete = () => {
              resolve({ runId: 'new', status: 'completed', result: null })
            }
          })
      )
    const wrapper = mount(ModelTrainingPage, { attachTo: document.body })
    await flushPromises()
    const form = wrapper.get('[data-test="training-form"]')
    await Promise.all([form.trigger('submit'), form.trigger('submit')])
    await flushPromises()
    expect(hoisted.createModelTrainingRun).toHaveBeenCalledTimes(1)
    expect(wrapper.text()).toContain('automatisch wiederholt')
    await vi.advanceTimersByTimeAsync(2000)
    await wrapper.get('.recent-run-row[aria-pressed="false"]').trigger('click')
    expect(wrapper.get('[data-test="start-training-run"]').attributes('disabled')).toBeDefined()
    await vi.advanceTimersByTimeAsync(4000)
    expect(hoisted.fetchModelTrainingRun).toHaveBeenCalledTimes(2)
    complete()
    await flushPromises()
    expect(wrapper.get('.training-summary').text()).toContain('previous')
    expect(wrapper.text()).not.toContain('automatisch wiederholt')
    expect(wrapper.get('[data-test="start-training-run"]').attributes('disabled')).toBeUndefined()
    expect(wrapper.text()).toContain('Keine gespeicherten Kennzahlen')
  })
})
