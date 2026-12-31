import axiosInstance, { r } from '@/api/axiosInstance'

export interface ModelTrainingDatasetOption {
  id: number
  value: string
  label: string
  datasetType: string
  aiModelType: string
  isActive: boolean
  nameCount: number
}

export interface ModelTrainingOption {
  value: string
  label: string
  description: string
}

export type AnnotationSourceScope = 'all' | 'frame_only' | 'segment_only'

export interface PhiRegionDetectorTrainingDefaults {
  baseModel: string
  datasetYaml: string
  outputDir: string
  runName: string
  epochs: number
  batchSize: number
  inputSize: number
  device: string
  workers: number
  patience: number
  exportOnnx: boolean
  confidenceThreshold: number
  nmsThreshold: number
  classIds: string
}

export interface ModelTrainingOptionsResponse {
  trainingTargets: ModelTrainingOption[]
  aiDatasets: ModelTrainingDatasetOption[]
  backbones: ModelTrainingOption[]
  featureModes: ModelTrainingOption[]
  phiRegionDetector: {
    baseModels: ModelTrainingOption[]
    defaults: PhiRegionDetectorTrainingDefaults
  }
  defaults: {
    epochs: number
    batchSize: number
    labelsetVersion: number
    backboneName: string
    featureMode: string
    treatUnlabeledAsNegative: boolean
    backboneCheckpoint: string | null
  }
}

export interface ModelTrainingRunPayload {
  trainingTarget?: 'image_multilabel' | 'phi_region_detector'
  annotationSourceScope?: AnnotationSourceScope
  datasetId?: number
  datasetYaml?: string
  outputDir?: string
  baseModel?: string
  runName?: string | null
  backboneName?: string
  featureMode?: string
  epochs: number
  batchSize: number
  inputSize?: number
  device?: string
  workers?: number
  patience?: number
  exportOnnx?: boolean
  confidenceThreshold?: number
  nmsThreshold?: number
  classIds?: string
  labelsetVersion?: number
  treatUnlabeledAsNegative?: boolean
  backboneCheckpoint?: string | null
}

export interface TrainingScores {
  precision: number | null
  recall: number | null
  f1: number | null
}

export interface TrainingEvaluationScores extends TrainingScores {
  tn?: number
  tp?: number
  fp?: number
  fn?: number
  perLabel: Array<(TrainingScores & { support: number }) | null>
}

export interface ModelTrainingRunRecord {
  activeLearning?: {
    reviewedSegmentCount: number
    plannedFrameCount: number
    candidateFrameCount: number
  } | null
  runId: string
  trainingTarget?: 'image_multilabel' | 'phi_region_detector'
  annotationSourceScope?: AnnotationSourceScope | null
  status: 'queued' | 'running' | 'completed' | 'failed' | 'lost'
  datasetId: number | null
  datasetName: string | null
  datasetType?: string
  aiModelType?: string
  backboneName: string
  featureMode: string
  freezeBackbone: boolean
  epochs: number
  batchSize: number
  labelsetVersion: number
  treatUnlabeledAsNegative: boolean
  backboneCheckpoint: string | null
  createdAt: string
  startedAt: string | null
  finishedAt: string | null
  result: {
    modelPath?: string
    trainingResult?: {
      sampleCount?: number
      modelSpec?: { labels?: string[] }
      metrics?: {
        trainingCount?: number
        validationCount?: number
        testCount?: number
        patientCount?: number
        holdoutId?: string | null
        validation?: TrainingEvaluationScores
        test?: TrainingEvaluationScores
        classWeights?: number[]
      }
    }
    metaPath?: string
    history?: {
      trainLoss?: number[]
      valLoss?: number[]
      testLoss?: number | null
    }
  } | null
  artifactPaths?: Record<string, string>
  error: string | null
  stdout: string
  stderr?: string
}

const MODEL_TRAINING_OPTIONS_PATH = 'settings/application/model_training/options/'
const MODEL_TRAINING_RUNS_PATH = 'settings/application/model_training/runs/'

export async function fetchModelTrainingOptions(): Promise<ModelTrainingOptionsResponse> {
  const { data } = await axiosInstance.get<ModelTrainingOptionsResponse>(
    r(MODEL_TRAINING_OPTIONS_PATH)
  )
  return data
}

export async function createModelTrainingRun(
  payload: ModelTrainingRunPayload
): Promise<ModelTrainingRunRecord> {
  const { data } = await axiosInstance.post<ModelTrainingRunRecord>(
    r(MODEL_TRAINING_RUNS_PATH),
    payload
  )
  return data
}

export async function fetchModelTrainingRuns(): Promise<ModelTrainingRunRecord[]> {
  const { data } = await axiosInstance.get<ModelTrainingRunRecord[]>(r(MODEL_TRAINING_RUNS_PATH))
  return data
}

export async function fetchModelTrainingRun(runId: string): Promise<ModelTrainingRunRecord> {
  const { data } = await axiosInstance.get<ModelTrainingRunRecord>(
    r(`${MODEL_TRAINING_RUNS_PATH}${runId}/`)
  )
  return data
}

const jobStates = ['ready', 'pending', 'running', 'succeeded', 'failed'] as const
const approvalId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/

export type JobState = (typeof jobStates)[number]
export type JobAction = 'status' | 'deploy'

interface JobReceipt {
  centerId: number
  jobId: string
  state: JobState
}

export async function requestTrainingJob(
  centerId: number,
  jobId: string,
  action: JobAction
): Promise<JobState> {
  if (!Number.isSafeInteger(centerId) || centerId < 1 || !approvalId.test(jobId)) {
    throw new Error('Ungültige Freigabe')
  }

  // LuxNix owns the approved workload. Send no configuration or target overrides.
  const { data } = await axiosInstance.request<JobReceipt>({
    url: r(`settings/application/model_training/lx-ai/${String(centerId)}/${jobId}/`),
    method: action === 'deploy' ? 'POST' : 'GET',
    timeout: 30_000
  })
  if (
    data.centerId !== centerId ||
    data.jobId !== jobId ||
    !jobStates.includes(data.state) ||
    (action === 'deploy' && data.state === 'ready')
  ) {
    throw new Error('Ungültige Auftragsbestätigung')
  }
  return data.state
}
