import axiosInstance, { r, silentRequestConfig } from './axiosInstance'
import axios, { type AxiosResponse } from 'axios'
import { endpoints } from '@/types/api/endpoints'
import type { Center, Gender, Patient, PatientCreateData, PatientFormData } from '@/types/patient'
import { createRuntimeLogger } from '@/utils/runtimeLogger'
import { formatSnippet } from '@/utils/formatSnippet'

export type {
  Center,
  Gender,
  Patient,
  PatientCreateData,
  PatientFormData,
  PatientListResponse,
  PatientUpdateData
} from '@/types/patient'

const logger = createRuntimeLogger('patient-service')

// Axios converts the server receipt to camelCase.
export type GeneratePseudonymResponse = {
  patientId: number
  persisted: boolean
  source: 'server'
  message?: string
  missingFields?: string[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function isOptionalString(value: unknown): boolean {
  return value === undefined || typeof value === 'string'
}

function isOptionalNullableString(value: unknown): boolean {
  return value === undefined || value === null || typeof value === 'string'
}

function isOptionalNumber(value: unknown): boolean {
  return value === undefined || (typeof value === 'number' && Number.isFinite(value))
}

function isOptionalNullableNumber(value: unknown): boolean {
  return (
    value === undefined || value === null || (typeof value === 'number' && Number.isFinite(value))
  )
}

type PatientFieldRule = {
  key: keyof Patient
  invalidMessage: string
  accepts: (value: unknown) => boolean
}

const optionalBoolean = (value: unknown): boolean =>
  value === undefined || typeof value === 'boolean'

const patientFieldRules: PatientFieldRule[] = [
  {
    key: 'firstName',
    invalidMessage: 'firstName must be a string',
    accepts: (value) => typeof value === 'string'
  },
  {
    key: 'lastName',
    invalidMessage: 'lastName must be a string',
    accepts: (value) => typeof value === 'string'
  },
  {
    key: 'id',
    invalidMessage: 'id must be a finite number if provided',
    accepts: isOptionalNumber
  },
  { key: 'dob', invalidMessage: 'dob must be string|null', accepts: isOptionalNullableString },
  {
    key: 'gender',
    invalidMessage: 'gender must be string|null',
    accepts: isOptionalNullableString
  },
  {
    key: 'center',
    invalidMessage: 'center must be string|null',
    accepts: isOptionalNullableString
  },
  {
    key: 'centerKey',
    invalidMessage: 'centerKey must be string|null',
    accepts: isOptionalNullableString
  },
  {
    key: 'email',
    invalidMessage: 'email must be a string|null',
    accepts: isOptionalNullableString
  },
  {
    key: 'phone',
    invalidMessage: 'phone must be a string|null',
    accepts: isOptionalNullableString
  },
  { key: 'comments', invalidMessage: 'comments must be a string', accepts: isOptionalString },
  { key: 'isRealPerson', invalidMessage: 'isRealPerson must be boolean', accepts: optionalBoolean },
  {
    key: 'pseudonymFirstName',
    invalidMessage: 'pseudonymFirstName must be string|null',
    accepts: isOptionalNullableString
  },
  {
    key: 'pseudonymLastName',
    invalidMessage: 'pseudonymLastName must be string|null',
    accepts: isOptionalNullableString
  },
  {
    key: 'sensitiveMetaId',
    invalidMessage: 'sensitiveMetaId must be number|null',
    accepts: isOptionalNullableNumber
  },
  { key: 'age', invalidMessage: 'age must be number|null', accepts: isOptionalNullableNumber },
  { key: 'createdAt', invalidMessage: 'createdAt must be a string', accepts: isOptionalString },
  { key: 'updatedAt', invalidMessage: 'updatedAt must be a string', accepts: isOptionalString }
]
const patientDiagnosticRules = patientFieldRules.slice(0, 15)

function describeInvalidPatientRow(row: unknown): string {
  if (!isRecord(row)) {
    return 'row is not an object'
  }
  const reasons = patientDiagnosticRules
    .filter((rule) => !rule.accepts(row[rule.key]))
    .map((rule) => rule.invalidMessage)
  if (reasons.length > 0) {
    return reasons.join(', ')
  }
  return `row keys: ${formatSnippet(row)}`
}

function isPatient(value: unknown): value is Patient {
  return isRecord(value) && patientFieldRules.every((rule) => rule.accepts(value[rule.key]))
}

function requirePatientList(value: unknown): Patient[] {
  const rows: unknown[] | null = Array.isArray(value)
    ? value
    : isRecord(value) && Array.isArray(value.results)
      ? value.results
      : null
  if (rows === null) {
    throw new TypeError(
      `Patient list response does not match the expected contract: no array-like payload (snippet: ${formatSnippet(value)})`
    )
  }
  const patients: Patient[] = []
  for (let index = 0; index < rows.length; index += 1) {
    const patientRecord = rows[index]
    if (!isPatient(patientRecord)) {
      throw new TypeError(
        `Patient list response does not match the expected contract at index ${String(
          index
        )}: ${describeInvalidPatientRow(patientRecord)}`
      )
    }
    patients.push(patientRecord)
  }
  return patients
}

export async function generatePatientPseudonym(id: number): Promise<GeneratePseudonymResponse> {
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new Error('Ungültige patientId')
  }
  const { data } = await axiosInstance.post<unknown>(r(endpoints.patient.patientPseudonym(id)))
  if (!isValidPseudonymResponse(data) || data.patientId !== id || !data.persisted) {
    throw new TypeError('Patient pseudonym response does not match the expected contract')
  }
  validatePseudonymOptionalFields(data)
  return buildPseudonymResponse(data)
}

function isValidPseudonymResponse(data: unknown): data is GeneratePseudonymResponse {
  if (!isRecord(data)) {
    return false
  }
  const requiredFieldsAreValid =
    typeof data.patientId === 'number' && typeof data.persisted === 'boolean'
  return requiredFieldsAreValid && data.source === 'server'
}

function validatePseudonymOptionalFields(data: GeneratePseudonymResponse): void {
  if (data.message !== undefined && typeof data.message !== 'string') {
    throw new TypeError('Patient pseudonym response contains an invalid message')
  }
  if (data.missingFields === undefined) {
    return
  }
  if (!Array.isArray(data.missingFields) || !data.missingFields.every(isString)) {
    throw new TypeError('Patient pseudonym response contains invalid missing fields')
  }
}

function next_patient_page(data: unknown, endpoint: string, loaded: number): string | null {
  if (!isRecord(data)) return null
  const next: unknown = data.next
  if (next === undefined || next === null) {
    if (typeof data.count === 'number' && data.count !== loaded) {
      throw new TypeError('Patient list is incomplete')
    }
    return null
  }
  if (typeof next !== 'string') throw new TypeError('Invalid patient pagination link')
  // Only the pagination query is followed through the authorized patient endpoint.
  // Never send credentials to an origin or resource supplied by a response.
  const query = new URL(next, window.location.origin).search
  if (!query) throw new TypeError('Patient pagination parameters missing')
  return `${endpoint}${query}`
}

async function patientRows<T extends { id?: number }>(
  endpoint: string,
  parse: (data: unknown) => T[],
  cohortId?: number
): Promise<T[]> {
  let url: string | null = endpoint
  const visited = new Set<string>()
  const rows: T[] = []
  const ids = new Set<number>()
  while (url) {
    if (visited.has(url)) throw new TypeError('Patient pagination cycle')
    visited.add(url)
    const response: AxiosResponse<unknown> = await axiosInstance.get(scopedUrl(url, cohortId))
    for (const row of parse(response.data)) {
      if (row.id !== undefined) {
        if (ids.has(row.id)) throw new TypeError('Duplicate patient in pagination')
        ids.add(row.id)
      }
      rows.push(row)
    }
    url = next_patient_page(response.data, endpoint, rows.length)
  }
  return rows
}

function scopedUrl(url: string, cohortId?: number): string {
  const [path, query] = url.split('?')
  const params = new URLSearchParams(query)
  if (cohortId === undefined) params.delete('cohort_id')
  else params.set('cohort_id', String(cohortId))
  return params.size ? `${path}?${params.toString()}` : path
}

function requireLookupRow(row: unknown): Gender & Center {
  if (
    !isRecord(row) ||
    typeof row.id !== 'number' ||
    !Number.isSafeInteger(row.id) ||
    row.id <= 0 ||
    typeof row.name !== 'string' ||
    !row.name.trim() ||
    !isOptionalNullableString(row.nameDe) ||
    !isOptionalNullableString(row.nameEn)
  ) {
    throw new TypeError('Ungültiger Eintrag in der Auswahlliste')
  }
  return { ...row, id: row.id, name: row.name }
}

function lookupRows(key: 'name' | 'centerKey') {
  const keys = new Set<string>()
  return (data: unknown) => {
    const rows: unknown = isRecord(data) ? data.results : data
    if (!Array.isArray(rows)) throw new TypeError('Ungültige Auswahlliste')
    return rows.map((item: unknown) => {
      const row = requireLookupRow(item)
      if (key === 'name' && !row.nameDe?.trim()) {
        throw new TypeError('Deutsche Bezeichnung für das Geschlecht fehlt.')
      }
      const identifier = row[key]
      if (typeof identifier !== 'string' || !identifier.trim() || keys.has(identifier)) {
        throw new TypeError('Ungültiger oder mehrdeutiger Eintrag in der Auswahlliste')
      }
      keys.add(identifier)
      return row
    })
  }
}

function isString(value: unknown): value is string {
  return typeof value === 'string'
}

function buildPseudonymResponse(data: GeneratePseudonymResponse): GeneratePseudonymResponse {
  return {
    patientId: data.patientId,
    persisted: data.persisted,
    source: 'server',
    ...(data.message === undefined ? {} : { message: data.message }),
    ...(data.missingFields === undefined ? {} : { missingFields: data.missingFields })
  }
}

export type MedicalLedgerJsonValue =
  | string
  | number
  | boolean
  | null
  | MedicalLedgerJsonValue[]
  | { [key: string]: MedicalLedgerJsonValue }

export interface MedicalLedgerIdentity {
  uuid: string
  externalIds: {
    endoregDb: string
  }
  createdAt: string
}

export interface PatientMedicationLedgerRecord extends MedicalLedgerIdentity {
  startAt?: string | null
  endAt?: string | null
  patient: string
  medicationIndication: string | null
  medication: string
  intakeTimes: string[]
  unit: string | null
  dosage: MedicalLedgerJsonValue
  active: boolean
}

export interface PatientMedicationCreatePayload {
  startAt?: string | null
  endAt?: string | null
  medication: string
  medicationIndication?: string | null
  intakeTimes?: string[]
  unit?: string | null
  dosage?: MedicalLedgerJsonValue
  active?: boolean
}

export interface PatientMedicationUpdatePayload {
  startAt?: string | null
  endAt?: string | null
  medication?: string
  medicationIndication?: string | null
  intakeTimes?: string[]
  unit?: string | null
  dosage?: MedicalLedgerJsonValue
  active?: boolean
}

export interface PatientMedicationSchedulePayload {
  medicationIds: number[]
}

export interface PatientMedicationScheduleLedgerRecord extends MedicalLedgerIdentity {
  patient: string
  medications: PatientMedicationLedgerRecord[]
  scheduleCreatedAt: string
  updatedAt: string
}

export interface PatientDiseaseLedgerRecord extends MedicalLedgerIdentity {
  patient: string
  disease: string
  classificationChoices: string[]
  startDate: string | null
  endDate: string | null
  numericalDescriptors: Record<string, MedicalLedgerJsonValue>
  subcategories: Record<string, MedicalLedgerJsonValue>
  lastUpdate: string | null
}

export interface PatientEventLedgerRecord extends MedicalLedgerIdentity {
  patient: string
  event: string
  dateStart: string
  dateEnd: string | null
  description: string | null
  classificationChoice: string | null
  numericalDescriptors: Record<string, MedicalLedgerJsonValue>
  subcategories: Record<string, MedicalLedgerJsonValue>
  lastUpdate: string | null
}

export interface LabValueNormalRange {
  min: number | null
  max: number | null
  male: { min: number | null; max: number | null } | null
  female: { min: number | null; max: number | null } | null
  other: { min: number | null; max: number | null } | null
}

export interface PatientLabValueLedgerRecord extends MedicalLedgerIdentity {
  patient: string | null
  labValue: string
  value: number | null
  valueStr: string | null
  sample: string | null
  timestamp: string
  normalRange: LabValueNormalRange
  unit: string | null
}

export interface PatientLabSampleLedgerRecord extends MedicalLedgerIdentity {
  patient: string
  sampleType: string
  date: string
  values: PatientLabValueLedgerRecord[]
}

export interface PatientMedicalLedger extends MedicalLedgerIdentity {
  patient: string
  diseases: PatientDiseaseLedgerRecord[]
  events: PatientEventLedgerRecord[]
  labSamples: PatientLabSampleLedgerRecord[]
  labValues: PatientLabValueLedgerRecord[]
  medications: PatientMedicationLedgerRecord[]
  medicationSchedules: PatientMedicationScheduleLedgerRecord[]
}

export function isMedicalLedgerContractUnavailable(error: unknown): boolean {
  return (
    axios.isAxiosError<unknown>(error) &&
    error.response?.status === 503 &&
    isRecord(error.response.data) &&
    error.response.data.code === 'medical-ledger-contract-unavailable'
  )
}

export const patientService = {
  async getPatient(patientId: number): Promise<Patient> {
    const response: AxiosResponse<Patient> = await axiosInstance.get(
      r(endpoints.patient.patientById(patientId))
    )
    return response.data
  },

  async getMedicalLedger(patientId: number): Promise<PatientMedicalLedger> {
    const response: AxiosResponse<PatientMedicalLedger> = await axiosInstance.get(
      r(endpoints.patient.patientMedicalLedger(patientId)),
      silentRequestConfig()
    )
    return response.data
  },

  async createMedication(
    patientId: number,
    payload: PatientMedicationCreatePayload
  ): Promise<PatientMedicationLedgerRecord> {
    const response: AxiosResponse<PatientMedicationLedgerRecord> = await axiosInstance.post(
      r(endpoints.patient.patientMedications(patientId)),
      payload
    )
    return response.data
  },

  async updateMedication(
    patientId: number,
    medicationId: number,
    payload: PatientMedicationUpdatePayload
  ): Promise<PatientMedicationLedgerRecord> {
    const response: AxiosResponse<PatientMedicationLedgerRecord> = await axiosInstance.patch(
      r(endpoints.patient.patientMedicationById(patientId, medicationId)),
      payload
    )
    return response.data
  },

  async createMedicationSchedule(
    patientId: number,
    payload: PatientMedicationSchedulePayload
  ): Promise<PatientMedicationScheduleLedgerRecord> {
    const response: AxiosResponse<PatientMedicationScheduleLedgerRecord> = await axiosInstance.post(
      r(endpoints.patient.patientMedicationSchedules(patientId)),
      payload
    )
    return response.data
  },

  async updateMedicationSchedule(
    patientId: number,
    scheduleId: number,
    payload: PatientMedicationSchedulePayload
  ): Promise<PatientMedicationScheduleLedgerRecord> {
    const response: AxiosResponse<PatientMedicationScheduleLedgerRecord> =
      await axiosInstance.patch(
        r(endpoints.patient.patientMedicationScheduleById(patientId, scheduleId)),
        payload
      )
    return response.data
  },

  async getPatients(cohortId?: number): Promise<Patient[]> {
    try {
      return await patientRows(r(endpoints.patient.patients), requirePatientList, cohortId)
    } catch (error) {
      logger.error('patient-list-request-failed', error, {
        operation: 'list',
        outcome: 'rejected'
      })
      throw error
    }
  },

  async addPatient(patientData: PatientCreateData, cohortId?: number): Promise<Patient> {
    try {
      logger.debug('patient-create-request-started', { operation: 'create' })
      const response: AxiosResponse<Patient> = await axiosInstance.post(
        scopedUrl(r(endpoints.patient.patients), cohortId),
        patientData
      )
      logger.debug('patient-create-request-completed', {
        operation: 'create',
        outcome: 'accepted'
      })
      return response.data
    } catch (error: unknown) {
      logger.error('patient-create-request-failed', error, {
        operation: 'create',
        outcome: 'rejected'
      })
      throw error
    }
  },

  async updatePatient(
    patientId: number,
    patientData: Partial<PatientCreateData>,
    cohortId?: number
  ): Promise<Patient> {
    try {
      const response: AxiosResponse<Patient> = await axiosInstance.put(
        scopedUrl(r(endpoints.patient.patientById(patientId)), cohortId),
        patientData
      )
      return response.data
    } catch (error) {
      logger.error('patient-update-request-failed', error, {
        operation: 'update',
        outcome: 'rejected'
      })
      throw error
    }
  },

  async deletePatient(patientId: number): Promise<void> {
    try {
      await axiosInstance.delete(r(endpoints.patient.patientById(patientId)))
    } catch (error) {
      logger.error('patient-delete-request-failed', error, {
        operation: 'delete',
        outcome: 'rejected'
      })
      throw error
    }
  },

  // Lookup-Daten laden
  async getGenders(cohortId?: number): Promise<Gender[]> {
    return patientRows(r(endpoints.patient.genders), lookupRows('name'), cohortId)
  },

  async getCenters(): Promise<Center[]> {
    return patientRows(r(endpoints.patient.centers), lookupRows('centerKey'))
  },

  // Hilfsmethoden
  formatPatientData(patientForm: PatientFormData): PatientCreateData {
    return {
      firstName: patientForm.firstName.trim(),
      lastName: patientForm.lastName.trim(),
      dob: patientForm.dob || null,
      gender: patientForm.gender || null,
      centerKey: patientForm.centerKey || null,
      email: patientForm.email.trim(),
      phone: patientForm.phone.trim(),
      isRealPerson: patientForm.isRealPerson ?? true
    }
  },

  calculateAge(dateOfBirth: string | null | undefined): number | null {
    if (!dateOfBirth) {
      return null
    }

    const today = new Date()
    const birthDate = new Date(dateOfBirth)

    // Validierung des Datums
    if (isNaN(birthDate.getTime())) {
      return null
    }

    let patientAge = today.getFullYear() - birthDate.getFullYear()
    const monthDiff = today.getMonth() - birthDate.getMonth()

    if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birthDate.getDate())) {
      patientAge--
    }

    return patientAge >= 0 ? patientAge : null
  },

  // Validierungshilfsfunktionen
  isValidEmail(email: string): boolean {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
    return emailRegex.test(email)
  },

  validatePatientData(patient: Partial<PatientFormData>): { isValid: boolean; errors: string[] } {
    const errors: string[] = []

    if (!patient.firstName?.trim()) {
      errors.push('Vorname ist erforderlich')
    }

    if (!patient.lastName?.trim()) {
      errors.push('Nachname ist erforderlich')
    }

    if (patient.email && !this.isValidEmail(patient.email)) {
      errors.push('Ungültige E-Mail-Adresse')
    }

    if (patient.dob) {
      const birthDate = new Date(patient.dob)
      const today = new Date()
      if (isNaN(birthDate.getTime())) {
        errors.push('Ungültiges Geburtsdatum')
      } else if (birthDate > today) {
        errors.push('Geburtsdatum kann nicht in der Zukunft liegen')
      }
    }

    return {
      isValid: errors.length === 0,
      errors
    }
  }
}
