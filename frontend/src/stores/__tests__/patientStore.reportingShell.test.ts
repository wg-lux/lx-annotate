import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import PatientCreateForm from '@/components/Patients/PatientCreateForm.vue'
import PatientEditForm from '@/components/Patients/PatientEditForm.vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { endpoints } from '@/types/api/endpoints'

const hoisted = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  loggerError: vi.fn()
}))

vi.mock('@/api/axiosInstance', () => ({
  default: { get: hoisted.get, post: hoisted.post, put: hoisted.put },
  r: (path: string) => `/api/${path}`
}))

vi.mock('@/utils/runtimeLogger', () => ({
  createRuntimeLogger: () => ({ debug: vi.fn(), error: hoisted.loggerError })
}))

import { usePatientStore } from '@/stores/patientStore'
import { useStudySelectionStore } from '@/stores/studySelectionStore'
import { patientService } from '@/api/patientService'

describe('patientStore ReportingShell boundary', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
  })

  it('keeps cohort identity and lookup identifiers across pagination and creation', async () => {
    useStudySelectionStore().select({ id: 33, name: 'Test' })
    const gender = { id: 41, name: 'custom', nameDe: 'Eigene Bezeichnung', description: null }
    hoisted.get.mockResolvedValueOnce({
      data: { results: [gender], next: '?page=2&cohort_id=77', count: 2 }
    }).mockResolvedValueOnce({
      data: { results: [{ ...gender, name: 'another', id: 42 }], count: 2 }
    })
    const store = usePatientStore()
    await store.fetchGenders()
    expect(hoisted.get).toHaveBeenNthCalledWith(1, '/api/genders/?cohort_id=33')
    expect(hoisted.get).toHaveBeenNthCalledWith(2, '/api/genders/?page=2&cohort_id=33')
    expect(store.getGenderDisplayName('custom')).toBe('Eigene Bezeichnung')
    expect(store.genders.map(row => row.id)).toEqual([41, 42])
    const form = {
      firstName: 'Ada', lastName: 'Beispiel', dob: null, gender: 'custom',
      email: '', phone: '', comments: ''
    }
    hoisted.post.mockResolvedValueOnce({ data: { ...form, id: 13 } })
    await store.createPatient(form)
    expect(hoisted.post).toHaveBeenCalledWith('/api/patients/?cohort_id=33', form)
  })

  it('rejects unavailable options and centers without a persisted key', async () => {
    hoisted.get.mockRejectedValueOnce(new Error('Unavailable'))
    await expect(patientService.getGenders()).rejects.toThrow('Unavailable')
    hoisted.get.mockResolvedValueOnce({ data: [{ id: 2, name: 'untranslated' }] })
    await expect(patientService.getGenders()).rejects.toThrow('Bezeichnung')
    hoisted.get.mockResolvedValueOnce({ data: [{ id: 3, name: 'Display only' }] })
    await expect(patientService.getCenters()).rejects.toThrow('Ungültiger')
    hoisted.get.mockResolvedValueOnce({ data: [{ id: 3, name: 'Zentrum', centerKey: 'key' }] })
    await expect(patientService.getCenters()).resolves.toEqual([
      { id: 3, name: 'Zentrum', centerKey: 'key' }
    ])
  })

  it('submits the configured gender and center keys from create and edit forms', async () => {
    useStudySelectionStore().select({ id: 8, name: 'Test' })
    hoisted.get.mockResolvedValueOnce({ data: [{ id: 61, name: 'custom', nameDe: 'Testlabel' }] })
      .mockResolvedValueOnce({ data: [{ id: 3, name: 'Zentrum', centerKey: 'key' }] })
    const patient = { id: 2, firstName: 'Ada', lastName: 'Beispiel', gender: 'custom', centerKey: 'key' }
    hoisted.post.mockResolvedValueOnce({ data: patient })
    const create = mount(PatientCreateForm)
    await flushPromises()
    expect(create.get('#gender').text()).toContain('Testlabel')
    await create.get('#firstName').setValue(patient.firstName)
    await create.get('#lastName').setValue(patient.lastName)
    await create.get('#gender').setValue(patient.gender)
    await create.get('#center').setValue(patient.centerKey)
    await create.get('form').trigger('submit')
    await flushPromises()
    expect(hoisted.post).toHaveBeenCalledWith(
      '/api/patients/?cohort_id=8',
      expect.objectContaining({ gender: 'custom', centerKey: 'key' })
    )
    create.unmount()

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true, json: () => ({ related_objects: { examinations: 0, findings: 0, videos: 0, reports: 0 } })
    }))
    try {
      hoisted.put.mockResolvedValueOnce({ data: patient })
      const edit = mount(PatientEditForm, { props: { patient } })
      await flushPromises()
      expect(edit.get('#gender').text()).toContain('Testlabel')
      await edit.get('form').trigger('submit')
      await flushPromises()
      expect(hoisted.put).toHaveBeenCalledWith(
        '/api/patients/2/?cohort_id=8',
        expect.objectContaining({ gender: 'custom', centerKey: 'key' })
      )
      edit.unmount()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('loads typed patients and exposes the exact selector data consumed by ReportingShell', async () => {
    // Arrange
    hoisted.get.mockResolvedValue({
      data: {
        results: [
          {
            id: 9,
            firstName: 'Ada',
            lastName: 'Lovelace',
            dob: '1815-12-10'
          }
        ]
      }
    })
    const store = usePatientStore()

    // Act
    await store.fetchPatients()

    // Assert
    expect(hoisted.get).toHaveBeenCalledWith(`/api/${endpoints.patient.patients}`)
    expect(store.loading).toBe(false)
    expect(store.error).toBeNull()
    expect(store.patientsWithDisplayName).toEqual([
      expect.objectContaining({ id: 9, displayName: 'Ada Lovelace (ID: 9)' })
    ])
    expect(store.getPatientById(9)?.id).toBe(9)
  })

  it('discards patient projections when switching away and back during a request', async () => {
    const selection = useStudySelectionStore()
    const store = usePatientStore()
    selection.select({ id: 8, name: 'Reports' })
    hoisted.get.mockResolvedValue({
      data: [{ id: 9, firstName: 'Ada', lastName: 'Beispiel', gender: 'custom' }]
    })
    await store.fetchPatients()
    expect(hoisted.get).toHaveBeenCalledWith('/api/patients/?cohort_id=8')
    expect(store.getPatientById(9)?.gender).toBe('custom')
    const pending = store.fetchPatients()
    selection.select()
    selection.select({ id: 8, name: 'Reports' })
    await pending
    expect(store.patients).toEqual([])
  })

  it('fails closed and exposes an error when a patient row is malformed', async () => {
    // Arrange
    hoisted.get.mockResolvedValue({
      data: [{ id: 9, firstName: 'Ada', lastName: 'Beispiel', updatedAt: false }]
    })
    const store = usePatientStore()

    // Act
    await store.fetchPatients()

    // Assert
    expect(store.patients).toEqual([])
    expect(store.loading).toBe(false)
    expect(store.error).toContain('Patient list response does not match the expected contract')
    expect(store.error).toContain('updatedAt must be a string')
    expect(store.error).not.toContain('Beispiel')
    expect(hoisted.loggerError).toHaveBeenCalledWith(
      'patient-list-load-failed',
      expect.any(TypeError),
      { operation: 'list', outcome: 'rejected' }
    )
  })

  it('does not leak patient state into a fresh Pinia used by another reporting session', async () => {
    // Arrange
    hoisted.get.mockResolvedValue({
      data: [{ id: 9, firstName: 'Ada', lastName: 'Lovelace' }]
    })
    const firstStore = usePatientStore()
    await firstStore.fetchPatients()

    // Act
    setActivePinia(createPinia())
    const secondStore = usePatientStore()

    // Assert
    expect(firstStore.patients).toHaveLength(1)
    expect(secondStore.patients).toEqual([])
    expect(secondStore.getPatientById(9)).toBeUndefined()
  })
})
