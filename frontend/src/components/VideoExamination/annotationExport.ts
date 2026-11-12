import {
  defaultFrameAnnotationExportConfig,
  type FrameAnnotationExportConfig
} from '@/api/frameAnnotationExportJobsApi'

export type AnnotationExportFormat = 'csv' | 'json'

export interface AnnotationBackfillResponse {
  annotationsCreated: number
}

export const parseAnnotationBackfillResponse = (value: unknown): AnnotationBackfillResponse => {
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    !('annotationsCreated' in value) ||
    typeof value.annotationsCreated !== 'number' ||
    !Number.isInteger(value.annotationsCreated) ||
    value.annotationsCreated < 0
  ) {
    throw new TypeError(
      'Annotation backfill response must contain a non-negative integer annotationsCreated.'
    )
  }
  return { annotationsCreated: value.annotationsCreated }
}

// Mirrors the export job run-name rule in endoreg_db: one path segment, which
// also names the folder created at the destination the user picks.
const EXPORT_FOLDER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/

export const getExportFolderError = (folder: string): string | null => {
  const candidate = folder.trim()
  if (candidate === '') {
    return 'Kein Ausgabe-Verzeichnis angegeben.'
  }
  if (!EXPORT_FOLDER_PATTERN.test(candidate)) {
    return 'Das Ausgabe-Verzeichnis muss ein einzelner Ordnername sein: beginnt mit Buchstabe oder Ziffer, danach nur Buchstaben, Ziffern, „.“, „_“ oder „-“ (höchstens 128 Zeichen).'
  }
  return null
}

interface BuildAnnotationExportRequestOptions {
  outputDir: string
  outputFormat: AnnotationExportFormat
  videoId: number
  centerKey: string
  segmentIds: number[]
  useExportFlags: boolean
  exportVideos: boolean
  exportFrames: boolean
  useFramePkPaths: boolean
  transcodeFrames: boolean
  transcodeQuality: number
  transcodeExt: string
}

export const buildAnnotationExportRequest = (
  options: BuildAnnotationExportRequestOptions
): FrameAnnotationExportConfig => ({
  ...defaultFrameAnnotationExportConfig(),
  output_dir: options.outputDir.trim(),
  output_path: `annotations.${options.outputFormat}`,
  output_format: options.outputFormat,
  export_profile: 'pts_dataset_v1',
  video_id: options.videoId,
  center_key: options.centerKey,
  segment_ids: options.useExportFlags ? null : [...options.segmentIds],
  only_validated: true,
  use_export_flags: options.useExportFlags,
  export_videos: options.exportVideos,
  export_frames: options.exportFrames,
  use_frame_pk_paths: options.useFramePkPaths,
  transcode_frames: options.transcodeFrames,
  transcode_quality: options.transcodeQuality,
  transcode_ext: options.transcodeExt.trim().replace(/^\./, '')
})
