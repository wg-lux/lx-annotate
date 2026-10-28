import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  defaultFrameAnnotationExportConfig,
  fetchFrameAnnotationExportJob,
  fetchFrameAnnotationExportJobs,
  startFrameAnnotationExport,
  validateFrameAnnotationExport
} from '../frameAnnotationExportJobsApi'

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))
vi.mock('@/api/axiosInstance', () => ({
  default: api,
  r: (path: string) => `/endoreg-api/${path}`
}))

const root = '/endoreg-api/media/videos/export-annotated/jobs/'
describe('dataset export job API routes', () => {
  beforeEach(() => vi.clearAllMocks())

  it('loads scoped jobs and their allowed centers from the job collection', async () => {
    const data = {
      results: [],
      centerOptions: [{ centerKey: 'center-a', name: 'Center A' }],
      allCentersAllowed: false
    }
    api.get.mockResolvedValue({ data })
    expect(await fetchFrameAnnotationExportJobs()).toEqual(data)
    expect(api.get).toHaveBeenCalledWith(root)
  })

  it('loads the selected job status without starting another export', async () => {
    const data = { id: 'job-1', status: 'running' }
    api.get.mockResolvedValue({ data })
    expect(await fetchFrameAnnotationExportJob('job-1')).toEqual(data)
    expect(api.get).toHaveBeenCalledWith(`${root}job-1/`)
    expect(api.post).not.toHaveBeenCalled()
  })

  it.each([
    ['validate/', validateFrameAnnotationExport],
    ['start/', startFrameAnnotationExport]
  ] as const)('submits the shared snake_case configuration to %s', async (path, submit) => {
    const config = {
      ...defaultFrameAnnotationExportConfig(),
      output_dir: 'run_001',
      center_key: 'center-a'
    }
    api.post.mockResolvedValue({ data: { outputDir: 'run_001' } })
    await submit(config)
    expect(api.post).toHaveBeenCalledWith(
      `${root}${path}`,
      expect.objectContaining({
        output_dir: 'run_001',
        center_key: 'center-a',
        all_centers: false,
        export_profile: 'pts_dataset_v1'
      })
    )
    expect(api.post.mock.calls[0]?.[1]).not.toHaveProperty('load_base_data')
    expect(api.post.mock.calls[0]?.[1]).not.toHaveProperty('centerKey')
  })
})
