import { patient_display_name } from '@/utils/patientIdentity'
import { patientService } from '@/api/patientService'
import { defineStore } from 'pinia'
import { useStudySelectionStore } from './studySelectionStore'
import { ref, computed, watch } from 'vue'
import type { Patient, PatientFormData, Gender, Center } from '@/types/patient'
import axiosInstance, { r } from '@/api/axiosInstance'
import axios from 'axios'
import { endpoints } from '@/types/api/endpoints'
import { createRuntimeLogger } from '@/utils/runtimeLogger'

const logger = createRuntimeLogger('patient-store')

// Re-export types for easier access
export type { Patient, PatientFormData, Gender, Center } from '@/types/patient'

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
  return value === undefined || typeof value === 'number'
}

function isOptionalNullableNumber(value: unknown): boolean {
  return value === undefined || value === null || typeof value === 'number'
}

const patientFieldValidators: Array<{
  key: keyof Patient
  accepts: (value: unknown) => boolean
}> = [
  { key: 'firstName', accepts: (value) => typeof value === 'string' },
  { key: 'lastName', accepts: (value) => typeof value === 'string' },
  { key: 'id', accepts: isOptionalNumber },
  { key: 'dob', accepts: isOptionalNullableString },
  { key: 'gender', accepts: isOptionalNullableString },
  { key: 'center', accepts: isOptionalNullableString },
  { key: 'centerKey', accepts: isOptionalNullableString },
  { key: 'email', accepts: isOptionalNullableString },
  { key: 'phone', accepts: isOptionalNullableString },
  { key: 'comments', accepts: isOptionalString },
  { key: 'isRealPerson', accepts: (value) => value === undefined || typeof value === 'boolean' },
  { key: 'pseudonymFirstName', accepts: isOptionalNullableString },
  { key: 'pseudonymLastName', accepts: isOptionalNullableString },
  { key: 'sensitiveMetaId', accepts: isOptionalNullableNumber },
  { key: 'age', accepts: isOptionalNullableNumber },
  { key: 'createdAt', accepts: isOptionalString },
  { key: 'updatedAt', accepts: isOptionalString }
]

function isPatient(value: unknown): value is Patient {
  return isRecord(value) && patientFieldValidators.every((rule) => rule.accepts(value[rule.key]))
}

function firstPositivePatientId(...candidates: Array<number | null | undefined>): number | null {
  return (
    candidates.find(
      (candidate) => candidate !== undefined && candidate !== null && candidate > 0
    ) ?? null
  )
}

function requirePatient(value: unknown): Patient {
  if (!isPatient(value)) {
    throw new TypeError('Patient response does not match the expected contract')
  }
  return value
}

export const usePatientStore = defineStore('patient', () => {
  const apiErrorDetail = (caught: unknown): string | null => {
    if (axios.isAxiosError<{ detail?: string }>(caught)) {
      const response = caught.response
      return response ? response.data.detail || caught.message : caught.message
    }
    return caught instanceof Error ? caught.message : null
  }
  // State
  const patients = ref<Patient[]>([])
  const currentPatient = ref<Patient | null>(null)
  const selectedPatientId = ref<number | null>(null)
  const genders = ref<Gender[]>([])
  const centers = ref<Center[]>([])
  const loading = ref(false)
  const error = ref<string | null>(null)

  // Computed
  const patientCount = computed(() => patients.value.length)

  const patientsWithAge = computed(() => {
    return patients.value.map((patient) => ({
      ...patient,
      age: patient.dob ? calculatePatientAge(patient.dob) : null
    }))
  })

  const patientsWithDisplayName = computed(() => {
    return patients.value.map((patient) => ({
      ...patient,
      displayName: `${patient_display_name(patient)} (ID: ${String(patient.id)})`
    }))
  })

  // Actions
  const selection = useStudySelectionStore()
  const genderCohort = ref<number | null>(null)
  let cohortRevision = 0
  watch(
    () => selection.study?.id,
    () => {
      cohortRevision++
      patients.value = []
      currentPatient.value = null
      selectedPatientId.value = null
      genderCohort.value = null
      genders.value = []
    },
    { flush: 'sync' }
  )
  const fetchPatients = async () => {
    const revision = cohortRevision
    try {
      loading.value = true
      error.value = null
      const rows = await patientService.getPatients(selection.study?.id)
      if (revision === cohortRevision) patients.value = rows
    } catch (err: unknown) {
      if (revision !== cohortRevision) return
      error.value =
        'Fehler beim Laden der Patienten: ' + (apiErrorDetail(err) || 'Unbekannter Fehler')
      logger.error('patient-list-load-failed', err, {
        operation: 'list',
        outcome: 'rejected'
      })
    } finally {
      loading.value = false
    }
  }

  const fetchGenders = async () => {
    const revision = cohortRevision
    const cohort = selection.study?.id
    genders.value = []
    try {
      const rows = await patientService.getGenders(cohort)
      if (revision !== cohortRevision) return false
      genderCohort.value = cohort ?? null
      genders.value = rows
    } catch (err: unknown) {
      logger.error('gender-list-load-failed', err, {
        operation: 'list',
        outcome: 'rejected'
      })
      error.value = 'Fehler beim Laden der Geschlechter'
      return false
    }
    return true
  }

  const fetchCenters = async () => {
    try {
      centers.value = await patientService.getCenters()
    } catch (err: unknown) {
      centers.value = []
      logger.error('center-list-load-failed', err, {
        operation: 'list',
        outcome: 'rejected'
      })
      error.value = 'Fehler beim Laden der Zentren'
      return false
    }
    return true
  }

  const initializeLookupData = async () => {
    await Promise.all([fetchGenders(), fetchCenters()])
  }

  const createPatient = async (patientData: PatientFormData) => {
    const revision = cohortRevision
    try {
      loading.value = true
      error.value = null
      const newPatient = requirePatient(
        await patientService.addPatient(patientData, selection.study?.id)
      )
      if (revision === cohortRevision) patients.value.push(newPatient)
      return newPatient
    } catch (err: unknown) {
      error.value = apiErrorDetail(err) || 'Fehler beim Erstellen des Patienten'
      throw err
    } finally {
      loading.value = false
    }
  }

  const updatePatient = async (id: number, patientData: PatientFormData) => {
    const revision = cohortRevision
    try {
      loading.value = true
      error.value = null
      const updatedPatient = requirePatient(
        await patientService.updatePatient(id, patientData, selection.study?.id)
      )
      const index = patients.value.findIndex((p) => p.id === id)
      if (revision === cohortRevision && index !== -1) {
        patients.value[index] = updatedPatient
      }
      return updatedPatient
    } catch (err: unknown) {
      error.value = apiErrorDetail(err) || 'Fehler beim Aktualisieren des Patienten'
      throw err
    } finally {
      loading.value = false
    }
  }

  const deletePatient = async (id: number) => {
    try {
      loading.value = true
      error.value = null
      await axiosInstance.delete(r(endpoints.patient.patientById(id)))
      patients.value = patients.value.filter((p) => p.id !== id)
    } catch (err: unknown) {
      error.value = apiErrorDetail(err) || 'Fehler beim Löschen des Patienten'
      throw err
    } finally {
      loading.value = false
    }
  }

  const getPatientById = (id: number): Patient | undefined => {
    return patients.value.find((patient) => patient.id === id)
  }

  const clearError = () => {
    error.value = null
  }

  // Helper functions
  const calculatePatientAge = (dobString: string): number | null => {
    if (!dobString) return null
    try {
      const birthDate = new Date(dobString)
      const today = new Date()
      let patientAge = today.getFullYear() - birthDate.getFullYear()
      const monthDiff = today.getMonth() - birthDate.getMonth()
      if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birthDate.getDate())) {
        patientAge--
      }
      return patientAge
    } catch {
      return null
    }
  }

  const getGenderDisplayName = (genderName: string | null | undefined): string => {
    if (!genderName) return 'Unbekannt'
    const gender = genders.value.find((g) => g.name === genderName)
    return gender?.nameDe || gender?.name || genderName
  }

  const getCenterDisplayName = (centerIdentifier: string | null | undefined): string => {
    if (!centerIdentifier) return 'Kein Zentrum'
    const center = centers.value.find(
      (c) => c.name === centerIdentifier || c.centerKey === centerIdentifier
    )
    return center?.nameDe || center?.name || centerIdentifier
  }

  const validatePatientForm = (formData: PatientFormData) => {
    const errors: string[] = []

    if (!formData.firstName.trim()) {
      errors.push('Vorname ist erforderlich')
    }
    if (!formData.lastName.trim()) {
      errors.push('Nachname ist erforderlich')
    }
    if (formData.dob && new Date(formData.dob) > new Date()) {
      errors.push('Geburtsdatum kann nicht in der Zukunft liegen')
    }
    if (formData.email && !formData.email.includes('@')) {
      errors.push('Ungültige E-Mail-Adresse')
    }

    return {
      isValid: errors.length === 0,
      errors
    }
  }

  const formatPatientForSubmission = (formData: PatientFormData): PatientFormData => ({
    ...formData,
    ...patientService.formatPatientData(formData),
    comments: formData.comments.trim()
  })

  const loadGenders = async () => {
    await fetchGenders()
  }

  const loadCenters = async () => {
    await fetchCenters()
  }

  const clearCurrentPatient = () => {
    currentPatient.value = null
  }

  const getCurrentPatient = (): Patient | null => {
    return currentPatient.value
  }

  const setSelectedPatientId = (id: number | null) => {
    selectedPatientId.value = id
  }

  const getSelectedPatientId = (): number | null => {
    return selectedPatientId.value
  }

  const clearSelectedPatientId = () => {
    selectedPatientId.value = null
  }

  const setCurrentPatient = (p: Patient | null) => {
    currentPatient.value = p
  }

  // ID RESOLVER (no router deps, minimal)
  const resolveCurrentPatientId = (propId?: number, strict = true): number | null => {
    const patientId = firstPositivePatientId(
      propId,
      currentPatient.value?.id,
      selectedPatientId.value
    )

    if (strict && !patientId) {
      throw new Error('Kein Patient ausgewählt – patientId konnte nicht ermittelt werden.')
    }
    return patientId
  }

  return {
    // State
    patients,
    currentPatient,
    selectedPatientId,
    genders,
    genderCohort,
    centers,
    loading,
    error,

    // Computed
    patientCount,
    patientsWithAge,
    patientsWithDisplayName,

    // Actions
    fetchPatients,
    fetchGenders,
    fetchCenters,
    loadGenders,
    loadCenters,
    initializeLookupData,
    createPatient,
    updatePatient,
    deletePatient,
    clearError,
    getPatientById,
    calculatePatientAge,
    getGenderDisplayName,
    getCenterDisplayName,
    validatePatientForm,
    formatPatientForSubmission,
    clearCurrentPatient,
    getCurrentPatient,
    setSelectedPatientId,
    getSelectedPatientId,
    clearSelectedPatientId,
    setCurrentPatient,
    resolveCurrentPatientId
  }
})
