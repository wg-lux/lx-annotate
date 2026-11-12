import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildAnnotationExportRequest, parseAnnotationBackfillResponse } from '../annotationExport'

const componentSource = readFileSync(
  resolve(process.cwd(), 'src/components/VideoExamination/ExportAnnotations.vue'),
  'utf8'
)

describe('ExportAnnotations PTS contract', () => {
  it('does not send an FPS resampling request for identity-preserving frame exports', () => {
    expect(componentSource).not.toContain('transcodeFps')
    expect(componentSource).not.toContain('id="transcode-fps"')
  })

  it('builds the strict PTS dataset job config without duplicate segment keys', () => {
    const options = {
      outputDir: ' video_7_annotated ',
      outputFormat: 'json' as const,
      videoId: 7,
      centerKey: 'center-a',
      segmentIds: [11, 12],
      useExportFlags: false,
      exportVideos: false,
      exportFrames: true,
      useFramePkPaths: true,
      transcodeFrames: true,
      transcodeQuality: 23,
      transcodeExt: '.jpg'
    }
    const payload = buildAnnotationExportRequest(options)

    expect(payload).toMatchObject({
      output_dir: 'video_7_annotated',
      output_path: 'annotations.json',
      output_format: 'json',
      export_profile: 'pts_dataset_v1',
      video_id: 7,
      center_key: 'center-a',
      all_centers: false,
      segment_ids: [11, 12],
      use_export_flags: false,
      only_validated: true,
      export_videos: false,
      export_frames: true,
      transcode_frames: true,
      transcode_quality: 23,
      transcode_ext: 'jpg'
    })
    expect(payload).not.toHaveProperty('segmentIds')
    expect(buildAnnotationExportRequest({ ...options, useExportFlags: true }).segment_ids).toBe(
      null
    )
  })

  it('rejects malformed annotation-backfill responses instead of reporting zero work', () => {
    expect(parseAnnotationBackfillResponse({ annotationsCreated: 3 })).toEqual({
      annotationsCreated: 3
    })
    expect(() => parseAnnotationBackfillResponse({})).toThrow('annotationsCreated')
    expect(() => parseAnnotationBackfillResponse({ annotationsCreated: '3' })).toThrow(
      'annotationsCreated'
    )
  })
})
