import { isAxiosError } from 'axios'
import axiosInstance, { dtypesApi, r } from '@/api/axiosInstance'
import { endpoints } from '@/types/api/endpoints'

/**
 * FHIR R4 downloads. Responses are requested as Blobs so the axios
 * snake_case → camelCase conversion never touches FHIR element names.
 */

// The examination export is served by DRF's JSON renderer; FHIR JSON first,
// plain JSON as the negotiated fallback.
const FHIR_ACCEPT = 'application/fhir+json, application/json'

export interface FhirDownload {
  blob: Blob
  filename: string
}

function readBlobText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      resolve(typeof reader.result === 'string' ? reader.result : '')
    }
    reader.onerror = () => {
      reject(reader.error ?? new Error('Blob could not be read'))
    }
    reader.readAsText(blob)
  })
}

function readDetail(body: unknown): string | null {
  if (!body || typeof body !== 'object') {
    return null
  }
  const record = body as Record<string, unknown>
  if (typeof record.detail === 'string' && record.detail.trim()) {
    return record.detail
  }
  if (record.resourceType === 'OperationOutcome' && Array.isArray(record.issue)) {
    const diagnostics = record.issue
      .map((issue) =>
        issue && typeof issue === 'object' ? (issue as Record<string, unknown>).diagnostics : null
      )
      .filter((value): value is string => typeof value === 'string' && value.trim() !== '')
    return diagnostics.length ? diagnostics.join(' ') : null
  }
  return null
}

/**
 * Blob requests also receive error bodies as Blobs. Decode a JSON error body
 * into ``{ detail }`` so the shared error presenters can show the server's
 * reason. The original error is always rethrown.
 */
async function withDecodedErrorBody<T>(request: () => Promise<T>): Promise<T> {
  try {
    return await request()
  } catch (error: unknown) {
    if (isAxiosError(error) && error.response?.data instanceof Blob) {
      let detail: string | null = null
      try {
        detail = readDetail(JSON.parse(await readBlobText(error.response.data)))
      } catch {
        detail = null // Non-JSON error body: keep the generic HTTP message.
      }
      error.response.data = detail ? { detail } : {}
    }
    throw error
  }
}

function safeFilenamePart(value: string): string {
  const normalized = value.trim().replace(/[^A-Za-z0-9._-]+/g, '-')
  if (!normalized) {
    throw new TypeError('FHIR-Dateiname benötigt einen nicht leeren Bezeichner.')
  }
  return normalized
}

/** Pseudonymized FHIR R4 collection Bundle of one patient examination. */
export async function fetchPatientExaminationFhirBundle(
  patientExaminationId: number
): Promise<FhirDownload> {
  if (!Number.isSafeInteger(patientExaminationId) || patientExaminationId <= 0) {
    throw new TypeError('Für den FHIR-Export fehlt eine gültige Untersuchungsreferenz.')
  }
  const response = await withDecodedErrorBody(() =>
    axiosInstance.get<Blob>(r(endpoints.examination.patientExaminationFhir(patientExaminationId)), {
      responseType: 'blob',
      headers: { Accept: FHIR_ACCEPT }
    })
  )
  return {
    blob: response.data,
    filename: `untersuchung-${String(patientExaminationId)}-fhir.json`
  }
}

/** CodeSystems and ValueSets of one installed terminology bundle version. */
export async function fetchTerminologyFhirBundle(
  moduleName: string,
  version: string
): Promise<FhirDownload> {
  const response = await withDecodedErrorBody(() =>
    axiosInstance.get<Blob>(
      dtypesApi(
        `terminology/bundles/${encodeURIComponent(moduleName)}/${encodeURIComponent(version)}/fhir`
      ),
      { responseType: 'blob', headers: { Accept: FHIR_ACCEPT } }
    )
  )
  return {
    blob: response.data,
    filename: `${safeFilenamePart(moduleName)}-${safeFilenamePart(version)}-fhir.json`
  }
}
