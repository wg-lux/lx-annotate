import { beforeEach, describe, expect, it, vi } from 'vitest'

const hoisted = vi.hoisted(() => ({
  axios: {
    get: vi.fn()
  }
}))

vi.mock('@/api/axiosInstance', () => ({
  default: hoisted.axios,
  r: (path: string) => `/endoreg/${path}`,
  dtypesApi: (path: string) => `/dtypes/${path}`
}))

import {
  fetchPatientExaminationFhirBundle,
  fetchTerminologyFhirBundle
} from '@/api/fhirExportApi'

describe('fhirExportApi', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('downloads the examination bundle as a Blob so FHIR element names stay unconverted', async () => {
    const blob = new Blob(['{"resourceType":"Bundle"}'])
    hoisted.axios.get.mockResolvedValue({ data: blob })

    const download = await fetchPatientExaminationFhirBundle(42)

    expect(hoisted.axios.get).toHaveBeenCalledWith(
      '/endoreg/patient-examinations/42/fhir/',
      {
        responseType: 'blob',
        headers: { Accept: 'application/fhir+json, application/json' }
      }
    )
    expect(download).toEqual({ blob, filename: 'untersuchung-42-fhir.json' })
  })

  it('rejects an invalid examination reference without a request', async () => {
    await expect(fetchPatientExaminationFhirBundle(0)).rejects.toThrow(TypeError)
    expect(hoisted.axios.get).not.toHaveBeenCalled()
  })

  it('decodes an OperationOutcome Blob error into a readable detail and rethrows', async () => {
    const error = Object.assign(new Error('Request failed with status code 409'), {
      isAxiosError: true,
      response: {
        status: 409,
        data: new Blob([
          JSON.stringify({
            resourceType: 'OperationOutcome',
            issue: [{ severity: 'error', code: 'processing', diagnostics: 'Nicht exportierbar.' }]
          })
        ])
      }
    })
    hoisted.axios.get.mockRejectedValue(error)

    await expect(fetchTerminologyFhirBundle('coloreg', '0.3.0')).rejects.toBe(error)
    expect(error.response.data).toEqual({ detail: 'Nicht exportierbar.' })
  })

  it('encodes the terminology identity and derives a safe filename', async () => {
    const blob = new Blob(['{}'])
    hoisted.axios.get.mockResolvedValue({ data: blob })

    const download = await fetchTerminologyFhirBundle('dgvs reporting', '0.2.0')

    expect(hoisted.axios.get).toHaveBeenCalledWith(
      '/dtypes/terminology/bundles/dgvs%20reporting/0.2.0/fhir',
      expect.objectContaining({ responseType: 'blob' })
    )
    expect(download.filename).toBe('dgvs-reporting-0.2.0-fhir.json')
  })
})
