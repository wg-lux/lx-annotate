import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import ReportingContextSelection from '../ReportingContextSelection.vue'

function mountContext() {
  return mount(ReportingContextSelection, {
    props: {
      activePatientExaminationId: null,
      selectedPatientId: null,
      selectedExaminationId: null,
      patients: [{ id: 12, displayName: 'Patient Twelve' }],
      examinations: [{ id: 34, displayName: 'Examination Thirty Four' }],
      patientsLoading: false,
      examinationsLoading: false,
      patientExaminationCreationLoading: false
    }
  })
}

describe('ReportingContextSelection', () => {
  it('explains the remaining setup steps and announces creation', async () => {
    const wrapper = mountContext()
    const create = wrapper.get<HTMLButtonElement>('[data-testid="persist-patient-examination"]')
    const hint = wrapper.get('[role="status"]')
    expect(create.attributes('aria-describedby')).toBe(hint.attributes('id'))
    expect(hint.text()).toContain('Patienten')
    await wrapper.setProps({ selectedPatientId: 12, creationBlocked: true })
    expect(hint.text()).toContain('Untersuchung')
    await wrapper.setProps({ selectedExaminationId: 34 })
    expect(hint.text()).toContain('Paketversion')
    expect(create.element.disabled).toBe(true)
    await wrapper.setProps({ creationBlocked: false })
    expect(create.element.disabled).toBe(false)
    expect(hint.text()).toContain('Bericht zu beginnen')
    await wrapper.setProps({ patientExaminationCreationLoading: true })
    expect(hint.text()).toContain('wird angelegt')
    expect(create.element.disabled).toBe(true)
  })

  it('emits selection values and requires both selections before creating context', async () => {
    const wrapper = mountContext()
    const create = wrapper.get<HTMLButtonElement>('[data-testid="persist-patient-examination"]')
    expect(create.element.disabled).toBe(true)
    await wrapper.get('[data-testid="patient-select"]').setValue('12')
    await wrapper.get('[data-testid="examination-select"]').setValue('34')
    expect(wrapper.emitted('selectPatient')).toEqual([['12']])
    expect(wrapper.emitted('selectExamination')).toEqual([['34']])
    await wrapper.setProps({ selectedPatientId: 12 })
    expect(create.element.disabled).toBe(true)
    await wrapper.setProps({ selectedExaminationId: 34 })
    expect(create.element.disabled).toBe(false)
    await create.trigger('click')
    expect(wrapper.emitted('create')).toEqual([[]])
  })

  it('disables each loading selector and prevents edits during context creation', async () => {
    const wrapper = mountContext()
    const patient = wrapper.get<HTMLSelectElement>('[data-testid="patient-select"]')
    const examination = wrapper.get<HTMLSelectElement>('[data-testid="examination-select"]')
    await wrapper.setProps({ patientsLoading: true })
    expect(patient.element.disabled).toBe(true)
    expect(examination.element.disabled).toBe(false)
    expect(patient.text()).toContain('Patienten werden geladen...')
    await wrapper.setProps({ patientsLoading: false, examinationsLoading: true })
    expect(patient.element.disabled).toBe(false)
    expect(examination.element.disabled).toBe(true)
    expect(examination.text()).toContain('Untersuchungen werden geladen...')
    await wrapper.setProps({ examinationsLoading: false, patientExaminationCreationLoading: true })
    expect(patient.element.disabled).toBe(true)
    expect(examination.element.disabled).toBe(true)
    expect(wrapper.get<HTMLButtonElement>('button').element.disabled).toBe(true)
  })

  it('renders persisted context and emits restart without changing the context itself', async () => {
    const wrapper = mountContext()
    await wrapper.setProps({ activePatientExaminationId: 314 })
    const context = wrapper.get('[data-testid="resolved-patient-examination"]')
    expect(wrapper.find('[data-testid="patient-select"]').exists()).toBe(false)
    await context.get('button').trigger('click')
    expect(wrapper.emitted('restart')).toEqual([[]])
    expect(context.text()).not.toContain('314')
  })
})
