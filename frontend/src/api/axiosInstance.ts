import axios, { AxiosError, type AxiosResponse } from 'axios'
import Cookies from 'js-cookie'
import camelcaseKeys from 'camelcase-keys'
import { useToastStore } from '@/stores/toastStore'
import { useAuthKcStore } from '@/stores/auth_kc'
import { endpoints } from '@/types/api/endpoints'

// This handles requests to the local Django APIs.

const LEGACY_API_PREFIX = import.meta.env.VITE_API_PREFIX
const ENDOREG_API_PREFIX =
  import.meta.env.VITE_ENDOREG_API_PREFIX ?? LEGACY_API_PREFIX ?? 'endoreg-api/'
const DTYPES_API_PREFIX = import.meta.env.VITE_DTYPES_API_PREFIX ?? 'dtypes-api/'

function joinApiPath(prefix: string, path: string): string {
  const normalizedPrefix = prefix.trim().replace(/^\/+|\/+$/g, '')
  const normalizedPath = path.replace(/^\/+/, '')
  return normalizedPrefix ? `/${normalizedPrefix}/${normalizedPath}` : `/${normalizedPath}`
}
const axiosInstance = axios.create({
  // Da die Vue-App als statische Dateien über Django serviert wird,
  // verwenden wir relative URLs (kein baseURL nötig)
  baseURL: '/',
  headers: {
    'Content-Type': 'application/json',
    Accept: 'application/json'
  },
  withCredentials: true
})

function shouldSuppressErrorToast(url: string, explicitlySuppressed: boolean): boolean {
  if (explicitlySuppressed) {
    return true
  }
  return url.includes('/dtypes-api/') || url.startsWith('dtypes-api/')
}

const HTTP_ERROR_MESSAGES: Readonly<Partial<Record<number, string>>> = {
  403: 'Sie haben keine Berechtigung für diese Aktion.',
  404: 'Die angeforderte Ressource ist nicht verfügbar. Bitte aktualisieren Sie die Ansicht.',
  409: 'Die Daten wurden zwischenzeitlich geändert. Bitte prüfen Sie den aktuellen Stand, bevor Sie fortfahren.',
  429: 'Es wurden zu viele Anfragen gesendet. Bitte warten Sie, bevor Sie es erneut versuchen.'
}

function getValidationErrorMessage(data: unknown): string {
  const detail = isPlainJsonObject(data) && typeof data.detail === 'string' ? data.detail : ''
  const apiError = isPlainJsonObject(data) && typeof data.error === 'string' ? data.error : ''
  return detail.trim() || apiError.trim() || 'Bitte prüfen Sie Ihre Eingaben.'
}

function getConnectionErrorMessage(code: string | undefined): string {
  if (code === AxiosError.ECONNABORTED || code === AxiosError.ETIMEDOUT) {
    return 'Die Anfrage hat zu lange gedauert. Bitte prüfen Sie den aktuellen Stand, bevor Sie die Aktion erneut ausführen.'
  }
  return 'Die Verbindung zum Server ist unterbrochen. Bitte prüfen Sie Ihre Verbindung und den aktuellen Stand der Aktion.'
}

function getResponseErrorMessage(err: AxiosError): string {
  const status = err.response?.status
  if (status === undefined) {
    return getConnectionErrorMessage(err.code)
  }
  if (status >= 500) {
    return 'Der Server konnte die Anfrage nicht abschließen. Bitte prüfen Sie den aktuellen Stand, bevor Sie die Aktion erneut ausführen.'
  }
  // Preserve actionable validation feedback without copying infrastructure
  // error bodies or raw exception messages into the shared notification.
  if (status === 400 || status === 422) {
    return getValidationErrorMessage(err.response?.data)
  }
  return (
    HTTP_ERROR_MESSAGES[status] ??
    'Die Anfrage konnte nicht abgeschlossen werden. Bitte prüfen Sie den aktuellen Stand.'
  )
}

function normalizeResponseError(error: unknown): AxiosError {
  if (axios.isAxiosError(error)) {
    return error
  }
  return new AxiosError(error instanceof Error ? error.message : undefined)
}

function getResponseErrorRequestContext(responseError: AxiosError): {
  status: number | undefined
  requestUrl: string
  suppressErrorToast: boolean
  isPollingRequest: boolean
} {
  const config = responseError.config as
    (NonNullable<typeof responseError.config> & { suppressErrorToast?: boolean }) | undefined
  const requestUrl = config?.url || ''
  return {
    status: responseError.response?.status,
    requestUrl,
    suppressErrorToast: shouldSuppressErrorToast(requestUrl, config?.suppressErrorToast === true),
    isPollingRequest: requestUrl.includes('/status/') || requestUrl.includes('/polling-info/')
  }
}

function handleResponseError(error: unknown): Promise<never> {
  // Superseded requests and component teardown are expected cancellations.
  // Preserve the rejection so callers can still apply their cancellation guards.
  if (axios.isCancel(error)) {
    return Promise.reject(error)
  }

  const responseError = normalizeResponseError(error)
  const toast = useToastStore()
  const auth = useAuthKcStore()
  const { status, suppressErrorToast, isPollingRequest } =
    getResponseErrorRequestContext(responseError)

  if (status === 401) {
    auth.login()
    return Promise.reject(responseError)
  }

  if (!isPollingRequest && !suppressErrorToast) {
    toast.error({ text: getResponseErrorMessage(responseError) })
  }

  return Promise.reject(responseError)
}

// Error toast - Skip toast messages for polling requests
// Error handling: Keycloak login on 401 + toast for other errors
axiosInstance.interceptors.response.use((r) => r, handleResponseError)

// Helper for endoreg_db plus lx-annotate local API routes.
export function endoregApi(path: string): string {
  return joinApiPath(ENDOREG_API_PREFIX, path)
}

// Helper for lx_dtypes API routes.
export function dtypesApi(path: string): string {
  return joinApiPath(DTYPES_API_PREFIX, path)
}

// Compatibility helper for existing callers. Prefer endoregApi() in new code.
export function r(path: string): string {
  return endoregApi(path)
}

// Helper zur Erzeugung des API-Pfads für PDF-Endpunkte
export function a(path: string): string {
  return r(`pdf/${path}`)
}

export function silentRequestConfig<T extends AxiosRequestConfig = AxiosRequestConfig>(
  config?: T
): T & {
  suppressErrorToast: true
} {
  return {
    ...(config || ({} as T)),
    suppressErrorToast: true
  }
}

import type { AxiosRequestConfig, InternalAxiosRequestConfig } from 'axios'

const overviewReadPaths = new Set([
  r(endpoints.anonymization.itemsOverview),
  r(endpoints.runtime.quarantine),
  r(endpoints.hubExport.overview)
])

axiosInstance.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  // Bound metadata waits so a stalled service cannot hold the overview spinner
  // indefinitely. Transfers and mutations retain their own timeout contracts.
  if (
    config.method?.toLowerCase() === 'get' &&
    overviewReadPaths.has(config.url?.split('?')[0] ?? '') &&
    !config.timeout
  ) {
    config.timeout = 30_000
  }
  const csrftoken = Cookies.get('csrftoken')
  if (config.data instanceof FormData) {
    // Let the browser automatically set 'Content-Type: multipart/form-data; boundary=…'
    // Do NOT manually set Content-Type for FormData - the browser handles this correctly
    delete config.headers['Content-Type']
    // Don't set it back! The browser will add the correct boundary automatically
  }
  if (csrftoken) {
    config.headers['X-CSRFToken'] = csrftoken
  }
  return config
})

function localSnakecaseKeys(obj: unknown, options: { deep?: boolean } = {}): unknown {
  const isPlainObject = (v: unknown): v is Record<string, unknown> => {
    if (!v || typeof v !== 'object') {
      return false
    }
    if (Object.prototype.toString.call(v) !== '[object Object]') {
      return false
    }
    const proto = Reflect.getPrototypeOf(v)
    return proto === Object.prototype || proto === null
  }

  if (Array.isArray(obj)) {
    // Keep arrays of primitives intact; recurse only when elements are arrays/objects.
    if (!options.deep) {
      return obj
    }
    return obj.map((item: unknown) =>
      Array.isArray(item) || isPlainObject(item) ? localSnakecaseKeys(item, options) : item
    )
  }

  if (!isPlainObject(obj)) {
    return obj
  }

  return Object.keys(obj).reduce<Record<string, unknown>>((acc, key) => {
    const newKey = key.replace(/([A-Z])/g, (match) => `_${match.toLowerCase()}`)
    const value = obj[key]
    acc[newKey] =
      options.deep && (Array.isArray(value) || isPlainObject(value))
        ? localSnakecaseKeys(value, options)
        : value
    return acc
  }, {})
}

// ─── Convert outgoing payload from camelCase → snake_case ───────────
axiosInstance.interceptors.request.use((config) => {
  // Skip snake_case conversion for FormData - it should be passed through as-is
  if (config.data && typeof config.data === 'object' && !(config.data instanceof FormData)) {
    config.data = localSnakecaseKeys(config.data, { deep: true })
  }
  return config
})

// ─── Convert incoming payload from snake_case → camelCase ───────────
function isPlainJsonObject(value: unknown): value is Record<string, unknown> {
  if (!value || Object.prototype.toString.call(value) !== '[object Object]') {
    return false
  }
  const prototype = Reflect.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

export function convertIncomingResponseData(data: unknown): unknown {
  if (Array.isArray(data)) {
    return data.map((item: unknown) => convertIncomingResponseData(item))
  }
  if (!isPlainJsonObject(data)) {
    return data
  }
  return camelcaseKeys(data, { deep: true })
}

axiosInstance.interceptors.response.use((response: AxiosResponse<unknown>) => {
  response.data = convertIncomingResponseData(response.data)
  return response
})

export default axiosInstance
