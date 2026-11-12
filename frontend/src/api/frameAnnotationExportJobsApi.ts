import { parse, stringify } from 'yaml'
import axiosInstance, { r } from '@/api/axiosInstance'
import { endpoints, type UUID } from '@/types/api/endpoints'

// Mirrors the lx_dtypes VideoFrameAnnotationExportConfigPayload contract that
// also validates scripts/export_frame_annotations.py YAML files. Keys stay in
// snake_case so the same object round-trips through YAML unchanged.
export interface FrameAnnotationExportConfig {
  output_dir: string
  output_path: string
  output_format: 'csv' | 'json'
  export_profile: 'legacy_table_v1' | 'pts_dataset_v1'
  center_key: string | null
  all_centers: boolean
  information_source_name: string | null
  label_id: number | null
  video_id: number | null
  segment_ids: number[] | null
  only_true: boolean | null
  limit: number | null
  only_validated: boolean
  use_export_flags: boolean
  export_frames: boolean
  export_videos: boolean
  transcode_frames: boolean
  transcode_fps: number
  transcode_quality: number
  transcode_ext: string
  transcode_overwrite: boolean
  use_frame_pk_paths: boolean | null
}

export type FrameAnnotationExportJobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'lost'

export interface FrameAnnotationExportJobResult {
  outputPath: string
  rowCount: number
  exportedVideoCount: number
  exportedFrameCount: number
  videoOutputDir: string | null
  frameOutputDir: string | null
}

export interface FrameAnnotationExportJob {
  id: UUID
  status: FrameAnnotationExportJobStatus
  centerKey: string | null
  allCenters: boolean
  outputDir: string
  result: FrameAnnotationExportJobResult | null
  error: string
  requestedBy: string
  createdAt: string
  startedAt: string | null
  finishedAt: string | null
}

export interface FrameAnnotationExportCenterOption {
  centerKey: string
  name: string
}

export interface FrameAnnotationExportJobList {
  results: FrameAnnotationExportJob[]
  centerOptions: FrameAnnotationExportCenterOption[]
  allCentersAllowed: boolean
}

export interface FrameAnnotationExportValidation {
  outputDir: string
  centerKey: string | null
  allCenters: boolean
}

export interface FrameAnnotationExportJobFile {
  path: string
  size: number
}

export interface FrameAnnotationExportJobFileList {
  jobId: UUID
  outputDir: string
  files: FrameAnnotationExportJobFile[]
}

export const ACTIVE_EXPORT_JOB_STATUSES: readonly FrameAnnotationExportJobStatus[] = [
  'queued',
  'running'
]

export function defaultFrameAnnotationExportConfig(): FrameAnnotationExportConfig {
  return {
    output_dir: '',
    output_path: 'annotations.csv',
    output_format: 'csv',
    export_profile: 'pts_dataset_v1',
    center_key: null,
    all_centers: false,
    information_source_name: null,
    label_id: null,
    video_id: null,
    segment_ids: null,
    only_true: null,
    limit: null,
    only_validated: true,
    use_export_flags: true,
    export_frames: true,
    export_videos: false,
    transcode_frames: true,
    transcode_fps: 50,
    transcode_quality: 2,
    transcode_ext: 'jpg',
    transcode_overwrite: false,
    use_frame_pk_paths: true
  }
}

type ConfigKey = keyof FrameAnnotationExportConfig
type FieldKind =
  | 'string'
  | 'nullableString'
  | 'nullableInteger'
  | 'nullableIntegerList'
  | 'boolean'
  | 'nullableBoolean'
  | 'number'
  | 'outputFormat'
  | 'exportProfile'

const FIELD_KINDS: Record<ConfigKey, FieldKind> = {
  output_dir: 'string',
  output_path: 'string',
  output_format: 'outputFormat',
  export_profile: 'exportProfile',
  center_key: 'nullableString',
  all_centers: 'boolean',
  information_source_name: 'nullableString',
  label_id: 'nullableInteger',
  video_id: 'nullableInteger',
  segment_ids: 'nullableIntegerList',
  only_true: 'nullableBoolean',
  limit: 'nullableInteger',
  only_validated: 'boolean',
  use_export_flags: 'boolean',
  export_frames: 'boolean',
  export_videos: 'boolean',
  transcode_frames: 'boolean',
  transcode_fps: 'number',
  transcode_quality: 'number',
  transcode_ext: 'string',
  transcode_overwrite: 'boolean',
  use_frame_pk_paths: 'nullableBoolean'
}

function isConfigKey(key: string): key is ConfigKey {
  return Object.prototype.hasOwnProperty.call(FIELD_KINDS, key)
}

const isNullable =
  (check: (value: unknown) => boolean) =>
  (value: unknown): boolean =>
    value === null || check(value)
const isString = (value: unknown): boolean => typeof value === 'string'
const isBoolean = (value: unknown): boolean => typeof value === 'boolean'
const isInteger = (value: unknown): boolean => Number.isInteger(value)

const KIND_CHECKS: Record<FieldKind, (value: unknown) => boolean> = {
  string: isString,
  nullableString: isNullable(isString),
  nullableInteger: isNullable(isInteger),
  nullableIntegerList: isNullable((value) => Array.isArray(value) && value.every(isInteger)),
  boolean: isBoolean,
  nullableBoolean: isNullable(isBoolean),
  number: (value) => typeof value === 'number' && Number.isFinite(value),
  outputFormat: (value) => value === 'csv' || value === 'json',
  exportProfile: (value) => value === 'legacy_table_v1' || value === 'pts_dataset_v1'
}

/** Parse an export YAML file; unknown keys and mistyped values fail loudly. */
export function parseFrameAnnotationExportYaml(text: string): FrameAnnotationExportConfig {
  const parsed: unknown = parse(text)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Die YAML-Datei muss eine Zuordnung von Feldern enthalten.')
  }
  if (Object.prototype.hasOwnProperty.call(parsed, 'load_base_data')) {
    throw new Error(
      'load_base_data ist im Browser nicht verfügbar; bitte das Exportskript verwenden.'
    )
  }
  const config: Record<string, unknown> = { ...defaultFrameAnnotationExportConfig() }
  for (const [key, value] of Object.entries(parsed)) {
    if (!isConfigKey(key)) {
      throw new Error(`Unbekanntes Feld in der YAML-Datei: ${key}`)
    }
    if (!KIND_CHECKS[FIELD_KINDS[key]](value)) {
      throw new Error(`Ungültiger Wert für ${key} in der YAML-Datei.`)
    }
    config[key] = value
  }
  return config as unknown as FrameAnnotationExportConfig
}

/** Request body and YAML document without null values (contract defaults apply). */
export function frameAnnotationExportPayload(
  config: FrameAnnotationExportConfig
): Partial<FrameAnnotationExportConfig> {
  return Object.fromEntries(
    Object.entries(config).filter(([, value]) => value !== null && value !== '')
  )
}

export function frameAnnotationExportYaml(config: FrameAnnotationExportConfig): string {
  return stringify(frameAnnotationExportPayload(config))
}

export async function fetchFrameAnnotationExportJobs(): Promise<FrameAnnotationExportJobList> {
  const { data } = await axiosInstance.get<FrameAnnotationExportJobList>(
    r(endpoints.media.exportAnnotatedJobs)
  )
  return data
}

export async function fetchFrameAnnotationExportJob(
  jobId: UUID
): Promise<FrameAnnotationExportJob> {
  const { data } = await axiosInstance.get<FrameAnnotationExportJob>(
    r(endpoints.media.exportAnnotatedJob(jobId))
  )
  return data
}

// The listing names the paths the browser writes into a user-chosen folder, so
// only a run-relative POSIX path with plain segments is accepted.
export function isSafeExportRunPath(path: string): boolean {
  if (path === '' || path.startsWith('/') || path.includes('\\') || path.includes('\0')) {
    return false
  }
  return path.split('/').every((part) => part !== '' && part !== '.' && part !== '..')
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

/** Validate the run file listing; malformed or unsafe entries fail loudly. */
export function parseFrameAnnotationExportJobFiles(
  value: unknown
): FrameAnnotationExportJobFileList {
  if (
    !isRecord(value) ||
    typeof value.jobId !== 'string' ||
    typeof value.outputDir !== 'string' ||
    !isSafeExportRunPath(value.outputDir) ||
    value.outputDir.includes('/') ||
    !Array.isArray(value.files)
  ) {
    throw new TypeError('Die Dateiliste des Exports hat ein ungültiges Format.')
  }
  const files = value.files.map((entry: unknown): FrameAnnotationExportJobFile => {
    if (
      !isRecord(entry) ||
      typeof entry.path !== 'string' ||
      !isSafeExportRunPath(entry.path) ||
      typeof entry.size !== 'number' ||
      !Number.isInteger(entry.size) ||
      entry.size < 0
    ) {
      throw new TypeError('Die Dateiliste des Exports enthält einen ungültigen Eintrag.')
    }
    return { path: entry.path, size: entry.size }
  })
  if (new Set(files.map((file) => file.path)).size !== files.length) {
    throw new TypeError('Die Dateiliste des Exports enthält doppelte Pfade.')
  }
  return { jobId: value.jobId, outputDir: value.outputDir, files }
}

export async function fetchFrameAnnotationExportJobFiles(
  jobId: UUID
): Promise<FrameAnnotationExportJobFileList> {
  const { data } = await axiosInstance.get<unknown>(
    r(endpoints.media.exportAnnotatedJobFiles(jobId))
  )
  return parseFrameAnnotationExportJobFiles(data)
}

export async function fetchFrameAnnotationExportJobFile(jobId: UUID, path: string): Promise<Blob> {
  const { data } = await axiosInstance.get<Blob>(
    r(endpoints.media.exportAnnotatedJobFile(jobId, path)),
    { responseType: 'blob' }
  )
  return data
}

export function frameAnnotationExportJobArchiveUrl(jobId: UUID): string {
  return r(endpoints.media.exportAnnotatedJobArchive(jobId))
}

export async function validateFrameAnnotationExport(
  config: FrameAnnotationExportConfig
): Promise<FrameAnnotationExportValidation> {
  const { data } = await axiosInstance.post<FrameAnnotationExportValidation>(
    r(endpoints.media.exportAnnotatedJobValidate),
    frameAnnotationExportPayload(config)
  )
  return data
}

export async function startFrameAnnotationExport(
  config: FrameAnnotationExportConfig
): Promise<FrameAnnotationExportJob> {
  const { data } = await axiosInstance.post<FrameAnnotationExportJob>(
    r(endpoints.media.exportAnnotatedJobStart),
    frameAnnotationExportPayload(config)
  )
  return data
}
