import { hoisted, mountShell, useReportingShellHarness, requireDefined } from './reportingShellHarness'
import { flushPromises } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { inject, reactive, type Ref } from 'vue'

import { usePatientStore } from '@/stores/patientStore'
import ReportingTemplatePicker from '@/components/Reporting/ReportingTemplatePicker.vue'
import type { TerminologyBundleVersion } from '@/api/terminologyApi'
import type { PatientCase } from '@/api/casesApi'
import type { TimelineLatestPayload } from '@/api/reportingTimelineApi'
import type { ReportingRuntimeDraft } from '@/stores/reportingFlowStore'
import type { ReportTemplatePayload } from '@/types/reportTemplate'
import { reportTemplateLifecycleContextKey } from '../reportTemplateLifecycleContext'
import { reportBuilderContextKey, type ReportBuilderStage } from '../reportBuilderContext'
import { useReportTemplateSelection } from '../reportTemplateSelectionContext'
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((nextResolve) => {
    resolve = nextResolve
  })
  return { promise, resolve }
}

describe('ReportingShell media preload', () => {
  const ReportingContextChild = {
    setup() {
      const lifecycleContext = inject(reportTemplateLifecycleContextKey)
      if (!lifecycleContext) throw new Error('Missing report-template lifecycle context.')
      return {
        ...useReportTemplateSelection(),
        activeExaminationName: lifecycleContext.activeExaminationName,
        notifyPublished: () =>
          lifecycleContext.notifyLifecycleChanged({
            moduleName: 'report_template_examples',
            moduleVersion: '1.0.0',
            templateName: 'newly_published',
            examination: 'colonoscopy',
            lifecycleStatus: 'published'
          })
      }
    },
    template: `<div>
      <span data-testid="active-examination">{{ activeExaminationName }}</span>
      <button data-testid="notify-published" @click="notifyPublished">publish</button>
      <button data-testid="inline-template" @click="selectTemplate('replacement_template')">Switch template</button>
    </div>`
  }

  useReportingShellHarness()

  it('switches templates within a package without dropping medication findings or indications', async () => {
    const identity = {
      moduleName: 'report_template_examples',
      knowledgeBaseVersion: '1.0.0',
      templateVersion: '1',
      templateHash: 'hash',
      lifecycleStatus: 'published',
      readiness: null
    }
    hoisted.reportTemplatesApi.fetchReportTemplatesByExamination.mockResolvedValue([
      { name: 'default_template', examination: 'colonoscopy', identity },
      { name: 'replacement', examination: 'colonoscopy', identity }
    ])
    const wrapper = mountShell()
    await flushPromises()
    const flow = hoisted.flowRef.current
    const draft = requireDefined(flow.currentRuntimeDraft || undefined, 'initial draft')
    draft.payload.patientFindings = [
      { finding: 'medication_administration', classificationChoices: [] }
    ]
    flow.indications = [{ examinationIndicationId: 7, indicationChoiceId: 8 }]
    await wrapper.get('[data-testid="report-template-select"]').setValue('replacement')
    await flushPromises()
    expect(flow.currentRuntimeDraft).toMatchObject({
      templateName: 'replacement',
      payload: { ...draft.payload, knowledgeBaseVersion: '1.0.0' }
    })
    expect(flow.indications).toEqual([{ examinationIndicationId: 7, indicationChoiceId: 8 }])
    expect(flow.setActiveReportId).toHaveBeenCalledWith(null)
    expect(hoisted.axiosApi.patch).not.toHaveBeenCalled()
  })

  async function prepareOverwrite() {
    const wrapper = mountShell()
    await flushPromises()
    const flow = hoisted.flowRef.current
    const previous = requireDefined(flow.currentRuntimeDraft || undefined, 'initial draft')
    previous.payload.patientFindings = [
      { finding: 'medication_administration', classificationChoices: [] }
    ]
    flow.indications = [{ examinationIndicationId: 7, indicationChoiceId: 8 }]
    const target: TerminologyBundleVersion = {
      moduleName: 'other_reporting',
      version: '2.0.0',
      medicalField: 'gastroenterology',
      isActive: false
    }
    hoisted.terminologyStore.bundles.push(target)
    const template = {
      name: 'colonoscopy_template',
      examination: 'colonoscopy',
      identity: {
        moduleName: target.moduleName,
        knowledgeBaseVersion: target.version,
        templateVersion: '1',
        templateHash: 'new-hash',
        lifecycleStatus: 'published',
        readiness: null
      }
    }
    hoisted.reportTemplatesApi.fetchReportTemplatesByExamination.mockResolvedValue([template])
    const defaultGet = hoisted.axiosApi.get.getMockImplementation()
    let updated = false
    hoisted.axiosApi.get.mockImplementation((url, ...args) => {
      if (updated && url === 'patient-examinations/314/')
        return Promise.resolve({
          data: {
            id: 314,
            patientData: { id: 42 },
            examination: 'colonoscopy',
            examinationId: 9,
            knowledgeBaseModule: target.moduleName,
            knowledgeBaseVersion: target.version
          }
        })
      return defaultGet?.(url, ...args)
    })
    hoisted.axiosApi.patch.mockImplementation(() => {
      updated = true
      return hoisted.axiosApi.get('patient-examinations/314/')
    })
    await wrapper.get('[data-testid="report-template-overwrite"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="report-template-select"]').exists()).toBe(false)
    wrapper.getComponent(ReportingTemplatePicker).vm.$emit('select', {
      ...target,
      template: { name: template.name, examination: 'colonoscopy' }
    })
    await flushPromises()
    return { wrapper, previous }
  }

  it('overwrites the persisted binding and keeps medication findings and indications', async () => {
    const { wrapper, previous } = await prepareOverwrite()
    await wrapper.get('[data-testid="confirm-template-overwrite"]').trigger('click')
    await flushPromises()
    expect(hoisted.axiosApi.patch).toHaveBeenCalledWith('patient-examinations/314/', {
      knowledge_base_module: 'other_reporting',
      knowledge_base_version: '2.0.0'
    })
    expect(hoisted.flowRef.current.currentRuntimeDraft).toMatchObject({
      templateName: 'colonoscopy_template',
      verificationStatus: 'verified',
      revision: 0,
      payload: {
        knowledgeBaseModule: 'other_reporting',
        knowledgeBaseVersion: '2.0.0',
        patientFindings: previous.payload.patientFindings
      }
    })
    expect(hoisted.flowRef.current.indications).toEqual([
      { examinationIndicationId: 7, indicationChoiceId: 8 }
    ])
    expect(hoisted.flowRef.current.clearTemplateSectionDrafts).toHaveBeenCalled()
    expect(hoisted.flowRef.current.flushDraftAutosave.mock.calls).toHaveLength(2)
    expect(wrapper.find('[data-testid="report-template-overwrite-panel"]').exists()).toBe(false)
  })

  it('recovers a blocked examination using its persisted clinical draft when no local draft was loaded', async () => {
    const { wrapper, previous } = await prepareOverwrite()
    const flow = hoisted.flowRef.current
    flow.clearRuntimeDraft()
    hoisted.reportDraftApi.fetchPatientExaminationDraft.mockResolvedValueOnce({
      revision: 4,
      draft: {
        payload: previous.payload,
        indications: [{ examinationIndicationId: 7, indicationChoiceId: 8 }]
      }
    })
    await wrapper.get('[data-testid="confirm-template-overwrite"]').trigger('click')
    await flushPromises()
    expect(flow.currentRuntimeDraft).toMatchObject({
      templateName: 'colonoscopy_template',
      revision: 4,
      payload: {
        knowledgeBaseModule: 'other_reporting',
        patientFindings: previous.payload.patientFindings
      }
    })
    expect(flow.indications).toEqual([{ examinationIndicationId: 7, indicationChoiceId: 8 }])
  })

  it('reports a partial overwrite and permits retry after draft preparation fails', async () => {
    const { wrapper } = await prepareOverwrite()
    hoisted.reportTemplatesApi.buildReportTemplateRuntimePayload.mockRejectedValueOnce(
      new Error('Vorbereitung fehlgeschlagen')
    )
    await wrapper.get('[data-testid="confirm-template-overwrite"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Die Terminologiebindung wurde geändert')
    expect(wrapper.text()).toContain('Vorbereitung fehlgeschlagen')
    expect(hoisted.flowRef.current.currentRuntimeDraft?.verificationStatus).toBe('unverified')
    await wrapper.get('[data-testid="confirm-template-overwrite"]').trigger('click')
    await flushPromises()
    expect(hoisted.flowRef.current.currentRuntimeDraft).toMatchObject({
      templateName: 'colonoscopy_template',
      verificationStatus: 'verified'
    })
    expect(wrapper.find('[data-testid="report-template-overwrite-panel"]').exists()).toBe(false)
  })

  it('keeps the draft and binding when overwrite confirmation is cancelled', async () => {
    const { wrapper, previous } = await prepareOverwrite()
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    await wrapper.get('[data-testid="confirm-template-overwrite"]').trigger('click')
    await flushPromises()
    expect(hoisted.axiosApi.patch).not.toHaveBeenCalled()
    expect(hoisted.flowRef.current.currentRuntimeDraft).toEqual(previous)
  })

  it('preserves the draft and displays a rejected overwrite', async () => {
    const { wrapper, previous } = await prepareOverwrite()
    hoisted.axiosApi.patch.mockRejectedValueOnce(new Error('Keine Berechtigung'))
    await wrapper.get('[data-testid="confirm-template-overwrite"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Keine Berechtigung')
    expect(hoisted.flowRef.current.currentRuntimeDraft).toEqual(previous)
    expect(hoisted.flowRef.current.clearTemplateSectionDrafts).not.toHaveBeenCalled()
  })

  it('rejects an overwrite after a concurrent draft update before changing the binding', async () => {
    const { wrapper, previous } = await prepareOverwrite()
    previous.revision = 2
    hoisted.reportDraftApi.fetchPatientExaminationDraft.mockResolvedValueOnce({
      revision: 3,
      draft: {}
    })
    await wrapper.get('[data-testid="confirm-template-overwrite"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Der Entwurf wurde inzwischen geändert')
    expect(hoisted.axiosApi.patch).not.toHaveBeenCalled()
  })

  it('keeps the selected persisted patient name when a stale timeline identifies another patient', async () => {
    const wrapper = mountShell()
    await flushPromises()
    usePatientStore().patients = [
      {
        id: 42,
        firstName: 'Canonical',
        dob: '1984-12-10',
        lastName: 'Patient',
        pseudonymFirstName: 'Old',
        pseudonymLastName: 'Alias'
      }
    ]
    hoisted.flowRef.current.mediaPreload = {
      patient: {
        id: 43,
        firstName: 'Previous',
        lastName: 'Patient',
        dob: '1970-01-01',
        isRealPerson: false
      },
      latestReport: null,
      latestVideo: null,
      latestFrames: []
    }
    await flushPromises()
    const summary = wrapper.get('[data-testid="primary-context-summary"]')
    expect(summary.isVisible()).toBe(true)
    expect(summary.text()).toContain('Canonical Patient')
    expect(summary.text()).toContain('10.12.1984')
    expect(summary.text()).not.toContain('Previous Patient')
    expect(summary.text()).not.toContain('1970')
    usePatientStore().patients = []
    await flushPromises()
    expect(summary.text()).not.toContain('Previous Patient')
    expect(summary.text()).not.toContain('1970')
  })

  it('loads timeline latest payload on mount/watch with expected params', async () => {
    hoisted.timelineApi.fetchPatientTimelineLatest.mockResolvedValue({
      patient: { id: 42 },
      latestReport: null,
      latestVideo: null,
      latestFrames: []
    })

    mountShell()
    await flushPromises()

    expect(hoisted.timelineApi.fetchPatientTimelineLatest).toHaveBeenCalledWith({
      patientId: 42
    })
    expect(hoisted.flowRef.current.setMediaPreload).toHaveBeenCalled()
    expect(hoisted.timelineApi.fetchPatientTimeline).toHaveBeenCalledWith(42)
  })

  it('loads text-only reports and videos from earlier examinations for a new examination', async () => {
    const report = {
      id: 7,
      mediaType: 'full_report',
      rawPdfId: null,
      patientExaminationId: 10,
      anonymizedText: 'Vorbericht',
      streamOptions: []
    }
    const video = {
      id: 8,
      mediaType: 'video',
      patientExaminationId: 11,
      streamOptions: [{ type: 'processed', url: '/video/8' }]
    }
    hoisted.timelineApi.fetchPatientTimelineLatest.mockResolvedValue({
      patient: { id: 42 },
      latestReport: report,
      latestVideo: video,
      latestFrames: []
    })
    hoisted.timelineApi.fetchPatientTimeline.mockResolvedValue({
      patient: { id: 42 },
      count: 2,
      results: [report, video]
    })
    mountShell()
    await flushPromises()
    expect(hoisted.flowRef.current.mediaPreload?.latestReport?.anonymizedText).toBe('Vorbericht')
    expect(hoisted.flowRef.current.mediaPreload?.availableMedia).toEqual([report, video])
    expect(hoisted.flowRef.current.patientExaminationId).toBe(314)
    expect(hoisted.timelineApi.fetchPatientTimelineLatest).toHaveBeenCalledWith({ patientId: 42 })
    expect(hoisted.timelineApi.fetchPatientTimeline).toHaveBeenCalledWith(42)
  })

  it.each(['patient', 'case', 'unmount'])(
    'discards an in-flight history after changing %s',
    async (change) => {
      const pending = deferred<TimelineLatestPayload>()
      hoisted.timelineApi.fetchPatientTimelineLatest.mockReturnValue(pending.promise)
      const wrapper = mountShell()
      await flushPromises()
      if (change === 'patient') {
        Object.assign(hoisted.routeRef.current, {
          path: '/reporting',
          params: { patient_examination_id: '' },
          query: { patient_id: '43' }
        })
        hoisted.flowRef.current.patientExaminationId = null
        hoisted.flowRef.current.caseId = null
        hoisted.flowRef.current.selectedPatientId = 43
      } else if (change === 'case') hoisted.flowRef.current.caseId = null
      else wrapper.unmount()
      await flushPromises()
      const previousWrites = hoisted.flowRef.current.setMediaPreload.mock.calls.length
      pending.resolve({
        patient: {
          id: 42,
          firstName: 'Test',
          lastName: 'Patient',
          dob: null,
          isRealPerson: false
        },
        latestReport: null,
        latestVideo: null,
        latestFrames: []
      })
      await flushPromises()
      expect(hoisted.flowRef.current.mediaPreload).toBeNull()
      expect(hoisted.flowRef.current.setMediaPreload.mock.calls).toHaveLength(previousWrites)
    }
  )

  it('clears stale media if automatic history loading fails on examination change', async () => {
    hoisted.timelineApi.fetchPatientTimelineLatest.mockResolvedValue({
      patient: { id: 42 },
      latestReport: null,
      latestVideo: null,
      latestFrames: []
    })
    const wrapper = mountShell()
    await flushPromises()
    hoisted.timelineApi.fetchPatientTimeline.mockRejectedValueOnce(new Error('History unavailable'))
    expect(wrapper.text()).not.toContain('Medien aktualisieren')
    expect(hoisted.flowRef.current.mediaPreloadStatus).toBe('ready')
    Object.assign(hoisted.routeRef.current, {
      path: '/reporting/315/findings', params: { patient_examination_id: '315' }
    })
    await flushPromises()
    expect(hoisted.flowRef.current.mediaPreloadStatus).toBe('error')
    expect(hoisted.flowRef.current.mediaPreload).toBeNull()
  })

  it('keeps patient and examination as editable defaults for a new study', async () => {
    const wrapper = mountShell()
    await flushPromises()
    const patientId = hoisted.flowRef.current.selectedPatientId
    const examinationId = hoisted.flowRef.current.selectedExaminationId
    const button = requireDefined(
      wrapper.findAll('button').find((entry) => entry.text() === 'Neue Patientenuntersuchung'),
      'new study button'
    )
    await button.trigger('click')
    await flushPromises()
    expect(hoisted.flowRef.current.setCaseSelection).toHaveBeenCalledWith({
      selectedPatientId: patientId,
      selectedExaminationId: examinationId
    })
    expect(hoisted.routerRef.current.push).toHaveBeenCalledWith('/reporting')
  })

  it('maps 404 timeline errors to actionable UI message', async () => {
    hoisted.timelineApi.fetchPatientTimelineLatest.mockRejectedValue({
      response: { status: 404, data: { detail: 'not found' } }
    })

    mountShell()
    await flushPromises()

    expect(hoisted.flowRef.current.setMediaPreloadError).toHaveBeenCalledWith(
      expect.stringContaining('404')
    )
  })

  it('assigns a missing examination on the existing record and preserves the draft', async () => {
    const originalGet = requireDefined(
      hoisted.axiosApi.get.getMockImplementation(),
      'default GET implementation'
    )
    let examination: string | null = null
    const detail = () => ({
      id: 314,
      examination,
      examinationName: examination || '',
      patientData: { id: 42 },
      knowledgeBaseModule: 'report_template_examples',
      knowledgeBaseVersion: '1.0.0'
    })
    hoisted.axiosApi.get.mockImplementation((url, ...args) =>
      url === 'patient-examinations/314/'
        ? Promise.resolve({ data: detail() })
        : originalGet(url, ...args)
    )
    hoisted.axiosApi.patch.mockImplementation(() => {
      examination = 'colonoscopy'
      return Promise.resolve({ data: detail() })
    })
    const wrapper = mountShell()
    await flushPromises()
    const originalDraft = hoisted.flowRef.current.currentRuntimeDraft
    expect(originalDraft?.payload.examination).toBe('')
    expect(hoisted.knowledgeBaseGraphApi.fetchKnowledgeBaseGraphSnapshot).not.toHaveBeenCalled()
    expect(hoisted.findingsApi.getExaminationFindings).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="resolved-patient-examination"]').exists()).toBe(false)
    await wrapper.get('#reporting-recovery-examination').setValue('9')
    await wrapper.get('[data-testid="examination-recovery"] button').trigger('click')
    await flushPromises()
    expect(hoisted.axiosApi.patch).toHaveBeenCalledWith('patient-examinations/314/', {
      examination: 'colonoscopy'
    })
    expect(hoisted.flowRef.current.patientExaminationId).toBe(314)
    expect(hoisted.flowRef.current.currentRuntimeDraft?.payload).toEqual({
      ...originalDraft?.payload,
      examination: 'colonoscopy'
    })
    expect(hoisted.flowRef.current.clearRuntimeDraft).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="examination-recovery"]').exists()).toBe(false)
    expect(
      wrapper.get('[data-testid="report-template-select"]').attributes('disabled')
    ).toBeUndefined()
  })

  it('keeps examination recovery available when persistence fails', async () => {
    const originalGet = requireDefined(
      hoisted.axiosApi.get.getMockImplementation(),
      'default GET implementation'
    )
    hoisted.axiosApi.get.mockImplementation((url, ...args) =>
      url === 'patient-examinations/314/'
        ? Promise.resolve({
            data: {
              id: 314,
              examination: null,
              patientData: { id: 42 },
              knowledgeBaseModule: 'report_template_examples',
              knowledgeBaseVersion: '1.0.0'
            }
          })
        : originalGet(url, ...args)
    )
    hoisted.axiosApi.patch.mockRejectedValue(new Error('Speichern fehlgeschlagen'))
    const wrapper = mountShell()
    await flushPromises()
    await wrapper.get('#reporting-recovery-examination').setValue('9')
    await wrapper.get('[data-testid="examination-recovery"] button').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="examination-recovery"]').text()).toContain(
      'Speichern fehlgeschlagen'
    )
    expect(hoisted.flowRef.current.currentRuntimeDraft?.payload.examination).toBe('')
  })

  it('does not replace an examination assigned since the page was loaded', async () => {
    const originalGet = requireDefined(
      hoisted.axiosApi.get.getMockImplementation(),
      'default GET implementation'
    )
    let examination: string | null = null
    hoisted.axiosApi.get.mockImplementation((url, ...args) =>
      url === 'patient-examinations/314/'
        ? Promise.resolve({
            data: {
              id: 314,
              examination,
              patientData: { id: 42 },
              knowledgeBaseModule: 'report_template_examples',
              knowledgeBaseVersion: '1.0.0'
            }
          })
        : originalGet(url, ...args)
    )
    const wrapper = mountShell()
    await flushPromises()
    examination = 'gastroscopy'
    await wrapper.get('#reporting-recovery-examination').setValue('9')
    await wrapper.get('[data-testid="examination-recovery"] button').trigger('click')
    await flushPromises()
    expect(hoisted.axiosApi.patch).not.toHaveBeenCalled()
    expect(wrapper.get('[data-testid="examination-recovery"]').text()).toContain(
      'inzwischen zugeordnet'
    )
  })

  it('ignores a completed examination repair after navigating to another record', async () => {
    const originalGet = requireDefined(
      hoisted.axiosApi.get.getMockImplementation(),
      'default GET implementation'
    )
    const pendingPatch = deferred<{ data: Record<string, unknown> }>()
    hoisted.axiosApi.get.mockImplementation((url, ...args) =>
      url === 'patient-examinations/314/'
        ? Promise.resolve({
            data: {
              id: 314,
              examination: null,
              patientData: { id: 42 },
              knowledgeBaseModule: 'report_template_examples',
              knowledgeBaseVersion: '1.0.0'
            }
          })
        : originalGet(url, ...args)
    )
    hoisted.axiosApi.patch.mockReturnValue(pendingPatch.promise)
    const wrapper = mountShell()
    await flushPromises()
    await wrapper.get('#reporting-recovery-examination').setValue('9')
    await wrapper.get('[data-testid="examination-recovery"] button').trigger('click')
    await flushPromises()
    expect(hoisted.axiosApi.patch).toHaveBeenCalledTimes(1)
    hoisted.routeRef.current.path = '/reporting/315/report-editor'
    hoisted.routeRef.current.params.patient_examination_id = '315'
    await flushPromises()
    hoisted.flowRef.current.setCaseSelection.mockClear()
    pendingPatch.resolve({ data: { id: 314, examination: 'colonoscopy' } })
    await flushPromises()
    expect(hoisted.flowRef.current.setCaseSelection).not.toHaveBeenCalledWith({
      selectedExaminationId: 9
    })
    expect(hoisted.flowRef.current.currentRuntimeDraft?.patientExaminationId).not.toBe(314)
  })

  it('resolves a new examination from the route without duplicate selectors', async () => {
    const wrapper = mountShell()
    await flushPromises()
    expect(wrapper.find('[data-testid="patient-examination-select"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="case-select"]').exists()).toBe(false)
    const primaryContext = wrapper.get('[data-testid="primary-context-summary"]')
    expect(primaryContext.text()).not.toContain('Fall-ID')
    expect(primaryContext.text()).not.toContain('case-uuid-314')
    Object.assign(hoisted.routeRef.current, {
      path: '/reporting/315/findings', params: { patient_examination_id: '315' }
    })
    await flushPromises()

    expect(hoisted.flowRef.current.setPatientExaminationContext).toHaveBeenCalledWith({
      patientExaminationId: 315,
      selectedPatientId: 42,
      selectedExaminationId: 10
    })
    expect(hoisted.flowRef.current.currentRuntimeDraft?.patientExaminationId).toBe(315)
  })

  it.each([314, 999])(
    'loads only the approved examination report without a clinical case (report examination %s)',
    async (reportExaminationId) => {
      const originalGet = requireDefined(
        hoisted.axiosApi.get.getMockImplementation(),
        'default GET implementation'
      )
      hoisted.axiosApi.get.mockImplementation((url, ...args) =>
        url === 'cases/' ? Promise.resolve({ data: [] }) : originalGet(url, ...args)
      )
      hoisted.flowRef.current.caseId = null
      Object.assign(hoisted.routeRef.current, { path: '/reporting/314/report-editor' })
      const report = {
        id: 7,
        mediaType: 'full_report',
        rawPdfId: 5,
        patientExaminationId: reportExaminationId,
        anonymizedText: 'Bestätigter anonymisierter Befund',
        documentType: 'report_final',
        streamOptions: []
      }
      hoisted.timelineApi.fetchPatientTimelineLatest.mockResolvedValue({
        patient: { id: 42 },
        latestReport: report,
        latestVideo: null,
        latestFrames: []
      })
      hoisted.timelineApi.fetchPatientTimeline.mockResolvedValue({
        patient: { id: 42 },
        count: 1,
        results: [report]
      })
      mountShell()
      await flushPromises()
      expect(hoisted.flowRef.current.caseId).toBeNull()
      expect(hoisted.timelineApi.fetchPatientTimelineLatest).toHaveBeenCalledWith({
        patientId: 42,
        patientExaminationId: 314
      })
      expect(hoisted.timelineApi.fetchPatientTimeline).toHaveBeenCalledWith(42, 314)
      if (reportExaminationId === 314) {
        expect(hoisted.flowRef.current.mediaPreload?.latestReport?.anonymizedText).toBe(
          'Bestätigter anonymisierter Befund'
        )
        expect(hoisted.flowRef.current.mediaPreloadStatus).toBe('ready')
      } else {
        expect(hoisted.flowRef.current.mediaPreload).toBeNull()
        expect(hoisted.flowRef.current.mediaPreloadStatus).toBe('error')
      }
    }
  )

  it.each(['lookup failure', 'explicit missing case'])(
    'does not bypass failed case resolution: %s',
    async (reason) => {
      const originalGet = requireDefined(
        hoisted.axiosApi.get.getMockImplementation(),
        'default GET implementation'
      )
      hoisted.axiosApi.get.mockImplementation((url, ...args) =>
        url === 'cases/'
          ? reason === 'lookup failure'
            ? Promise.reject(new Error('Case lookup unavailable'))
            : Promise.resolve({ data: [] })
          : originalGet(url, ...args)
      )
      hoisted.flowRef.current.caseId = null
      if (reason === 'explicit missing case') {
        Object.assign(hoisted.routeRef.current, { query: { case_id: 'missing-case' } })
      }
      mountShell()
      await flushPromises()
      expect(hoisted.timelineApi.fetchPatientTimelineLatest).not.toHaveBeenCalled()
      expect(hoisted.timelineApi.fetchPatientTimeline).not.toHaveBeenCalled()
      expect(hoisted.flowRef.current.mediaPreload).toBeNull()
    }
  )

  it.each([undefined, 'second-case', 'foreign-case'])(
    'requires an unambiguous case for a shared examination (%s)',
    async (caseId) => {
      const originalGet = requireDefined(
        hoisted.axiosApi.get.getMockImplementation(),
        'default GET implementation'
      )
      const first: PatientCase = {
        id: 1,
        caseId: 'first-case',
        patient: 42,
        admissionDate: '2026-03-10',
        leaveDate: null,
        isActive: true,
        isClosed: false,
        isDeleted: false,
        patientExaminations: [{ id: 314 }],
        documents: [],
        patientMedications: [],
        patientMedicationSchedules: [],
        patientLabSamples: [],
        patientLabValues: []
      }
      hoisted.axiosApi.get.mockImplementation((url, ...args) =>
        url === 'cases/'
          ? Promise.resolve({ data: [first, { ...first, id: 2, caseId: 'second-case' }] })
          : originalGet(url, ...args)
      )
      Object.assign(hoisted.routeRef.current, { query: caseId ? { case_id: caseId } : {} })
      const wrapper = mountShell()
      await flushPromises()
      expect(hoisted.flowRef.current.caseId).toBe(caseId === 'second-case' ? 'second-case' : null)
      if (caseId !== 'second-case') {
        expect(wrapper.text()).toContain('Fallzuordnung nicht eindeutig')
        expect(hoisted.timelineApi.fetchPatientTimeline).not.toHaveBeenCalled()
        Object.assign(hoisted.routeRef.current, { query: { case_id: 'second-case' } })
        await flushPromises()
        expect(hoisted.flowRef.current.caseId).toBe('second-case')
      }
      Object.assign(hoisted.routeRef.current, { query: {} })
      await flushPromises()
      expect(hoisted.flowRef.current.caseId).toBe('second-case')
    }
  )

  it.each(['case-uuid-314', 'foreign-case'])(
    'resolves a board case link before an examination is selected (%s)',
    async (caseId) => {
      hoisted.routeRef.current = reactive({
        path: '/reporting',
        params: { patient_examination_id: '' }
      })
      Object.assign(hoisted.routeRef.current, { query: { patient_id: '42', case_id: caseId } })
      hoisted.flowRef.current.caseId = null
      hoisted.flowRef.current.patientExaminationId = null
      const wrapper = mountShell()
      await flushPromises()
      expect(hoisted.flowRef.current.caseId).toBe(caseId === 'case-uuid-314' ? caseId : null)
      if (caseId === 'foreign-case')
        expect(wrapper.text()).toContain('gehört nicht zu diesem Patienten')
    }
  )

  it.each(['case-setup', 'medication', 'examination-records'])(
    'retains the patient and examination when returning to %s without route parameters',
    async (page) => {
      hoisted.routeRef.current = reactive({
        path: `/reporting/${page}`,
        params: { patient_examination_id: '' }
      })
      const initial = mountShell()
      await flushPromises()
      initial.unmount()
      const wrapper = mountShell()
      await flushPromises()
      expect(hoisted.flowRef.current.patientExaminationId).toBe(314)
      expect(hoisted.flowRef.current.selectedPatientId).toBe(42)
      expect(hoisted.flowRef.current.selectedExaminationId).toBe(9)
      expect(hoisted.flowRef.current.caseId).toBe('case-uuid-314')
      const medicationLink = wrapper
        .findAllComponents({ name: 'RouterLink' })
        .find((link) => (link.props('to') as { path: string }).path === '/reporting/medication')
      expect(medicationLink?.props('to')).toEqual({
        path: '/reporting/medication',
        query: {
          patient_id: '42',
          patient_examination_id: '314',
          case_id: 'case-uuid-314'
        }
      })
      const recordsLink = wrapper
        .findAllComponents({ name: 'RouterLink' })
        .find(
          (link) => (link.props('to') as { path: string }).path === '/reporting/examination-records'
        )
      expect(recordsLink?.props('to')).toEqual({
        path: '/reporting/examination-records',
        query: { patient_id: '42', patient_examination_id: '314', case_id: 'case-uuid-314' }
      })
    }
  )

  it.each([true, false])(
    'hydrates an examination handoff on fresh entry (patient query: %s)',
    async (includePatient) => {
      hoisted.routeRef.current = reactive({
        path: '/reporting/case-setup',
        params: { patient_examination_id: '' }
      })
      Object.assign(hoisted.routeRef.current, {
        query: { ...(includePatient ? { patient_id: '42' } : {}), patient_examination_id: '314' }
      })
      hoisted.flowRef.current.patientExaminationId = null
      hoisted.flowRef.current.selectedPatientId = null
      hoisted.flowRef.current.selectedExaminationId = null
      hoisted.flowRef.current.caseId = null
      mountShell()
      await flushPromises()
      expect(hoisted.flowRef.current.patientExaminationId).toBe(314)
      expect(hoisted.flowRef.current.selectedPatientId).toBe(42)
      expect(hoisted.flowRef.current.selectedExaminationId).toBe(9)
      expect(hoisted.flowRef.current.caseId).toBe('case-uuid-314')
    }
  )

  it('does not overwrite context with a case lookup that finishes after leaving reporting', async () => {
    const pendingCases = deferred<{ data: PatientCase[] }>()
    const originalGet = requireDefined(
      hoisted.axiosApi.get.getMockImplementation(),
      'GET implementation'
    )
    hoisted.axiosApi.get.mockImplementation((url, ...args) =>
      url === 'cases/' ? pendingCases.promise : originalGet(url, ...args)
    )
    const wrapper = mountShell()
    await flushPromises()
    wrapper.unmount()
    hoisted.flowRef.current.caseId = 'new-case'
    pendingCases.resolve({ data: [] })
    await flushPromises()
    expect(hoisted.flowRef.current.caseId).toBe('new-case')
  })

  it('discards a late bootstrap response after a rapid examination switch', async () => {
    const delayedFirstDetail = deferred<{ data: Record<string, unknown> }>()
    const defaultGet = hoisted.axiosApi.get.getMockImplementation()
    hoisted.axiosApi.get.mockImplementation((url: string, ...args: unknown[]) => {
      if (url === 'patient-examinations/314/') return delayedFirstDetail.promise
      if (url === 'patient-examinations/315/') {
        return Promise.resolve({
          data: {
            id: 315,
            examination: 'gastroscopy',
            examinationId: 10,
            patientData: { id: 42 },
            date_start: '2026-03-11'
          }
        })
      }
      return defaultGet?.(url, ...args)
    })
    hoisted.timelineApi.fetchPatientTimelineLatest.mockResolvedValue({
      patient: { id: 42 },
      latestReport: null,
      latestVideo: null,
      latestFrames: []
    })
    hoisted.flowRef.current.selectedTemplateName = 'default_template'

    const wrapper = mountShell()
    await vi.waitFor(() => {
      expect(hoisted.axiosApi.get).toHaveBeenCalledWith('patient-examinations/314/')
    })

    hoisted.routeRef.current.path = '/reporting/315/findings'
    hoisted.routeRef.current.params.patient_examination_id = '315'
    await flushPromises()
    delayedFirstDetail.resolve({
      data: {
        id: 314,
        examination: 'colonoscopy',
        examinationId: 9,
        patientData: { id: 99 },
        date_start: '2026-03-10'
      }
    })
    await flushPromises()

    const verifiedDraftCalls = hoisted.flowRef.current.setRuntimeDraft.mock.calls
      .map(([draft]) => draft)
      .filter((draft) => draft.verificationStatus === 'verified')
    expect(verifiedDraftCalls.some((draft) => draft.patientExaminationId === 315)).toBe(true)
    expect(verifiedDraftCalls.some((draft) => draft.patientExaminationId === 314)).toBe(false)
    expect(hoisted.flowRef.current.patientExaminationId).toBe(315)
    expect(wrapper.get('[data-testid="superseded-evaluation-notice"]').text()).toContain(
      'veraltete Reporting-Anfrage wurde verworfen'
    )
    const supersededLog = hoisted.runtimeLogger.warn.mock.calls.find(
      ([event]) => event === 'evaluation-superseded'
    )
    expect(supersededLog?.[1]).toMatchObject({
      patientExaminationId: 314,
      pinnedIdentity: null,
      requestedIdentity: 'report_template_examples@1.0.0',
      responseIdentity: null,
      registryRevision: 'registry-sha-1',
      reasonCode: 'superseded',
      supersessionReason: 'reporting-context-changed'
    })
    expect(supersededLog?.[1]?.evaluationId).toMatch(/^reporting-314-\d+$/)
  })

  it.each([true, false])('saves dirty work before starting another examination (save succeeds: %s)', async (saved) => {
    const wrapper = mountShell()
    await flushPromises()
    const flow = hoisted.flowRef.current
    flow.hasUnpersistedDraftChanges = true
    flow.flushDraftAutosave.mockClear()
    if (!saved) flow.flushDraftAutosave.mockRejectedValueOnce(new Error('save unavailable'))
    await flushPromises()
    expect(wrapper.get('[data-testid="primary-context-summary"]').text()).toContain('Ungespeicherte Änderungen')
    await requireDefined(
      wrapper.findAll('button').find((entry) => entry.text() === 'Neue Patientenuntersuchung'),
      'new study button'
    ).trigger('click')
    await flushPromises()

    expect(flow.flushDraftAutosave).toHaveBeenCalledTimes(1)
    if (saved) {
      expect(flow.flushDraftAutosave.mock.invocationCallOrder[0]).toBeLessThan(
        flow.resetForPatientSwitch.mock.invocationCallOrder[0]
      )
      expect(hoisted.routerRef.current.push).toHaveBeenCalledWith('/reporting')
    } else {
      expect(flow.patientExaminationId).toBe(314)
      expect(flow.resetForPatientSwitch).not.toHaveBeenCalled()
      expect(hoisted.routerRef.current.push).not.toHaveBeenCalled()
      expect(wrapper.text().match(/Die Untersuchung wurde nicht gewechselt/g)).toHaveLength(1)
    }
  })

  it('bootstraps a local runtime draft from patient examination context on route entry', async () => {
    hoisted.timelineApi.fetchPatientTimelineLatest.mockResolvedValue({
      patient: { id: 42 },
      latestReport: null,
      latestVideo: null,
      latestFrames: []
    })

    const wrapper = mountShell()
    await flushPromises()

    expect(hoisted.reportTemplatesApi.fetchReportTemplatesByExamination).toHaveBeenCalledWith(
      'report_template_examples',
      '1.0.0',
      'colonoscopy'
    )
    expect(hoisted.knowledgeBaseGraphApi.fetchExaminationReportingContext).toHaveBeenCalledWith(
      'report_template_examples',
      '1.0.0',
      'colonoscopy'
    )
    expect(hoisted.reportTemplatesApi.buildReportTemplateRuntimePayload).toHaveBeenCalledWith(
      expect.objectContaining({
        moduleName: 'report_template_examples',
        patientExaminationId: 314,
        examiners: ['dr_house', 'dr_wilson'],
        examination: 'colonoscopy'
      })
    )
    expect(hoisted.flowRef.current.setRuntimeDraft).toHaveBeenCalledWith(
      expect.objectContaining({
        patientExaminationId: 314,
        moduleName: 'report_template_examples',
        templateName: 'default_template',
        verificationStatus: 'verified'
      })
    )
    const templateSelect = wrapper.get('[data-testid="report-template-select"]')
    expect((templateSelect.element as HTMLSelectElement).value).toBe('default_template')
    expect(templateSelect.element.closest('details')).toBeNull()
    expect(
      templateSelect
        .findAll('option')
        .map((option) => option.text())
        .some((label) => label.includes('default_template'))
    ).toBe(true)
  })

  it('runs independent template and finding nodes in one wave and commits only after the barrier', async () => {
    const templates = deferred<{
      reportTemplates: ReportTemplatePayload[]
    }>()
    const findings = deferred<unknown[]>()
    hoisted.knowledgeBaseGraphApi.fetchExaminationReportingContext.mockReturnValueOnce(
      templates.promise
    )
    hoisted.findingsApi.getExaminationFindings.mockImplementation(() => findings.promise)

    mountShell()
    await vi.waitFor(() => {
      expect(hoisted.knowledgeBaseGraphApi.fetchExaminationReportingContext).toHaveBeenCalled()
      expect(hoisted.findingsApi.getExaminationFindings).toHaveBeenCalled()
    })
    expect(hoisted.flowRef.current.setRuntimeDraft).not.toHaveBeenCalled()

    templates.resolve({ reportTemplates: [] })
    await flushPromises()
    expect(hoisted.flowRef.current.setRuntimeDraft).not.toHaveBeenCalled()

    findings.resolve([])
    await vi.waitFor(() => {
      expect(hoisted.flowRef.current.setRuntimeDraft).toHaveBeenCalledWith(
        expect.objectContaining({ patientExaminationId: 314, verificationStatus: 'unverified' })
      )
    })
  })

  it('does not request report templates without an active terminology bundle', async () => {
    hoisted.terminologyStore.activeBundle = null
    hoisted.terminologyStore.activeModuleName = 'report_template_examples'
    hoisted.timelineApi.fetchPatientTimelineLatest.mockResolvedValue({
      patient: { id: 42 },
      latestReport: null,
      latestVideo: null,
      latestFrames: []
    })

    const wrapper = mountShell()
    await flushPromises()

    expect(hoisted.terminologyStore.loadBundles).toHaveBeenCalled()
    expect(hoisted.flowRef.current.setTemplateSelection).toHaveBeenCalledWith({
      moduleName: '',
      templateName: null,
      templateIdentity: null
    })
    expect(hoisted.reportTemplatesApi.fetchReportTemplatesByExamination).not.toHaveBeenCalled()
    expect(hoisted.reportTemplatesApi.fetchReportTemplateByName).not.toHaveBeenCalled()
    expect(hoisted.reportDraftApi.fetchPatientExaminationDraft).not.toHaveBeenCalled()
    expect(hoisted.findingsApi.getExaminationFindings).not.toHaveBeenCalled()
    expect(hoisted.flowRef.current.setRuntimeDraft).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain(
      'Die gewählte Terminologieversion ist nicht im Terminologieregister verfügbar.'
    )
    expect(wrapper.text()).toContain('Keine aktive Terminologie')
  })

  it('rejects a differently pinned patient examination before template discovery', async () => {
    hoisted.terminologyStore.activeBundle = null
    hoisted.terminologyStore.activeModuleName = ''
    hoisted.terminologyStore.activeBundleKey = ''
    hoisted.timelineApi.fetchPatientTimelineLatest.mockResolvedValue({
      patient: { id: 42 },
      latestReport: null,
      latestVideo: null,
      latestFrames: []
    })
    hoisted.reportTemplatesApi.fetchReportTemplatesByExamination.mockResolvedValue([
      {
        name: 'colonoscopy_published',
        examination: 'colonoscopy',
        identity: {
          moduleName: 'colonoscopy_reporting',
          knowledgeBaseVersion: '2.0.0',
          templateVersion: '1',
          templateHash: 'hash-1',
          lifecycleStatus: 'published',
          readiness: null
        }
      }
    ])

    const wrapper = mountShell()
    await flushPromises()
    hoisted.reportTemplatesApi.fetchReportTemplatesByExamination.mockClear()
    const imported = {
      moduleName: 'colonoscopy_reporting',
      version: '2.0.0',
      medicalField: 'gastroenterology',
      isActive: true
    }
    Object.assign(hoisted.terminologyStore, {
      activeBundle: imported,
      activeModuleName: imported.moduleName,
      activeBundleKey: `${imported.moduleName}@@${imported.version}`
    })
    await flushPromises()

    expect(hoisted.reportTemplatesApi.fetchReportTemplatesByExamination).not.toHaveBeenCalled()
    expect(
      wrapper
        .get('[data-testid="report-template-select"]')
        .findAll('option')
        .map((option) => option.text())
    ).not.toEqual(expect.arrayContaining([expect.stringContaining('colonoscopy_published')]))
    expect(wrapper.text()).toContain(
      'Die gewählte Terminologieversion ist nicht im Terminologieregister verfügbar.'
    )
  })

  it('refreshes published templates when the nested builder changes lifecycle state', async () => {
    const wrapper = mountShell(ReportingContextChild)
    await flushPromises()
    expect(wrapper.get('[data-testid="active-examination"]').text()).toBe('colonoscopy')
    hoisted.reportTemplatesApi.fetchReportTemplatesByExamination.mockClear()
    hoisted.reportTemplatesApi.fetchReportTemplatesByExamination.mockResolvedValueOnce([
      {
        name: 'newly_published',
        examination: 'colonoscopy',
        identity: {
          moduleName: 'report_template_examples',
          knowledgeBaseVersion: '1.0.0',
          lifecycleStatus: 'published'
        }
      }
    ])

    await wrapper.get('[data-testid="notify-published"]').trigger('click')
    await flushPromises()

    expect(hoisted.reportTemplatesApi.fetchReportTemplatesByExamination).toHaveBeenCalledWith(
      'report_template_examples',
      '1.0.0',
      'colonoscopy'
    )
    expect(wrapper.get('[data-testid="report-template-select"]').text()).toContain(
      'newly_published'
    )
  })

  it('keeps a draft from another knowledge base unverified and inactive', async () => {
    hoisted.terminologyStore.activeBundle = {
      moduleName: 'colonoscopy_reporting',
      version: '2.0.0',
      medicalField: 'gastroenterology',
      isActive: true
    }
    hoisted.terminologyStore.activeModuleName = 'colonoscopy_reporting'
    hoisted.terminologyStore.activeBundleKey = 'colonoscopy_reporting@@2.0.0'
    const staleDraft: ReportingRuntimeDraft = {
      draftId: 'draft_314',
      patientExaminationId: 314,
      moduleName: 'report_template_examples',
      templateName: 'same_name',
      templateIdentity: {
        moduleName: 'report_template_examples',
        knowledgeBaseVersion: '1.0.0',
        templateVersion: '1',
        templateHash: null,
        lifecycleStatus: 'published',
        readiness: null
      },
      hydratedFrom: 'session_storage',
      updatedAt: '2026-03-19T12:00:00.000Z',
      payload: {
        patient: 'patient_42',
        examiners: [],
        examination: 'colonoscopy',
        knowledgeBaseModule: 'report_template_examples',
        knowledgeBaseVersion: '1.0.0',
        patientFindings: []
      }
    }
    hoisted.flowRef.current.currentRuntimeDraft = staleDraft
    hoisted.flowRef.current.runtimeDraftsByPatientExaminationId = { '314': staleDraft }
    hoisted.reportTemplatesApi.fetchReportTemplatesByExamination.mockResolvedValue([
      {
        name: 'same_name',
        examination: 'colonoscopy',
        identity: {
          moduleName: 'colonoscopy_reporting',
          knowledgeBaseVersion: '2.0.0',
          templateVersion: '1',
          templateHash: null,
          lifecycleStatus: 'published',
          readiness: null
        }
      }
    ])

    const wrapper = mountShell()
    await flushPromises()

    expect(hoisted.flowRef.current.setRuntimeDraft).toHaveBeenCalledWith(
      expect.objectContaining({
        moduleName: 'report_template_examples',
        verificationStatus: 'unverified'
      })
    )
    expect(hoisted.reportTemplatesApi.buildReportTemplateRuntimePayload).not.toHaveBeenCalled()
    expect(hoisted.reportTemplatesApi.fetchReportTemplatesByExamination).not.toHaveBeenCalled()
    expect(wrapper.get('[data-testid="report-template-select"]').text()).not.toContain('same_name')
    expect(wrapper.text()).toContain(
      'Die gewählte Terminologieversion ist nicht im Terminologieregister verfügbar.'
    )
  })

  it('leaves template loading retryable after a template endpoint error', async () => {
    hoisted.reportTemplatesApi.fetchReportTemplatesByExamination.mockRejectedValue({
      response: { status: 409, data: { detail: 'active bundle changed' } }
    })

    const wrapper = mountShell()
    await flushPromises()

    const templateSelect = wrapper.get('[data-testid="report-template-select"]')
    expect(templateSelect.text()).not.toContain('Vorlagen werden geladen')
    expect(wrapper.text()).toContain('active bundle changed')
  })

  it('recovers a local runtime draft after checking the server for a saved revision', async () => {
    hoisted.timelineApi.fetchPatientTimelineLatest.mockResolvedValue({
      patient: { id: 42 },
      latestReport: null,
      latestVideo: null,
      latestFrames: []
    })
    hoisted.flowRef.current.currentRuntimeDraft = {
      draftId: 'draft_314',
      patientExaminationId: 314,
      moduleName: 'report_template_examples',
      templateName: 'restored_template',
      templateIdentity: {
        moduleName: 'report_template_examples',
        knowledgeBaseVersion: '1.0.0',
        templateVersion: '1',
        templateHash: 'stored-template-hash',
        lifecycleStatus: 'published',
        readiness: null
      },
      hydratedFrom: 'session_storage',
      updatedAt: '2026-03-19T12:00:00.000Z',
      payload: {
        patient: 'patient_42',
        examiners: [],
        examination: 'colonoscopy',
        knowledgeBaseModule: 'report_template_examples',
        knowledgeBaseVersion: '1.0.0',
        patientFindings: []
      }
    }
    hoisted.flowRef.current.runtimeDraftsByPatientExaminationId = {
      '314': hoisted.flowRef.current.currentRuntimeDraft
    }
    hoisted.reportTemplatesApi.fetchReportTemplatesByExamination.mockResolvedValue([
      {
        name: 'restored_template',
        examination: 'colonoscopy',
        identity: {
          moduleName: 'report_template_examples',
          knowledgeBaseVersion: '1.0.0',
          templateVersion: '1',
          templateHash: 'stored-template-hash',
          lifecycleStatus: 'published',
          readiness: null
        }
      }
    ])

    mountShell()
    await flushPromises()

    expect(hoisted.reportTemplatesApi.buildReportTemplateRuntimePayload).not.toHaveBeenCalled()
    expect(hoisted.flowRef.current.setTemplateSelection).toHaveBeenCalledWith(
      expect.objectContaining({
        moduleName: 'report_template_examples',
        templateName: 'restored_template'
      })
    )
  })

  it('searches all template sections and pages a 100-plus finding template', async () => {
    hoisted.timelineApi.fetchPatientTimelineLatest.mockResolvedValue({
      patient: { id: 42 },
      latestReport: null,
      latestVideo: null,
      latestFrames: []
    })
    hoisted.reportTemplatesApi.fetchReportTemplatesByExamination.mockResolvedValue([
      {
        name: 'medication_template',
        examination: 'colonoscopy',
        identity: {
          moduleName: 'report_template_examples',
          knowledgeBaseVersion: '1.0.0',
          templateVersion: '1',
          templateHash: 'medication-template-hash',
          lifecycleStatus: 'published',
          readiness: null
        }
      }
    ])
    hoisted.reportTemplatesApi.fetchReportTemplateByName.mockResolvedValue({
      name: 'medication_template',
      examination: 'colonoscopy',
      identity: {
        moduleName: 'report_template_examples',
        knowledgeBaseVersion: '1.0.0',
        templateVersion: '1',
        templateHash: 'medication-template-hash',
        lifecycleStatus: 'published',
        readiness: null
      },
      reportSections: [
        {
          name: 'history', titleDe: 'Vorgeschichte', position: 0,
          sectionKind: 'history', fields: [{ key: 'history_note', label: 'Anamnese' }], findings: []
        },
        {
          name: 'indikation_und_sedierung',
          titleDe: 'Indikation und Sedierung',
          titleEn: 'Indication and sedation',
          position: 1,
          sectionKind: 'findings',
          fields: [],
          types: ['baseline'],
          findings: [
            {
              finding: 'endoscopy_medication_administration',
              required: false,
              multipleAllowed: true,
              classifications: [
                {
                  classification: 'endoscopy_medication_product_and_dose',
                  required: true,
                  input: {
                    choices: [
                      {
                        name: 'medication_propofol',
                        descriptors: [
                          {
                            name: 'propofol_dose_mg_value',
                            type: 'numeric',
                            unit: 'milligram',
                            unitAbbreviation: 'mg',
                            numericMin: 0,
                            numericMax: 2000
                          }
                        ]
                      }
                    ]
                  }
                },
                {
                  classification: 'medication_administration_time',
                  required: true,
                  input: {
                    choices: [
                      {
                        name: 'medication_administration_time_recorded',
                        descriptors: [
                          {
                            name: 'medication_administration_time_value',
                            type: 'text',
                            unit: null,
                            unitAbbreviation: null,
                            numericMin: null,
                            numericMax: null
                          }
                        ]
                      }
                    ]
                  }
                }
              ]
            },
            {
              finding: 'required_follow_up',
              required: true,
              multipleAllowed: false,
              classifications: []
            },
            ...Array.from({ length: 100 }, (_, index) => ({
              finding: `stable_finding_${String(index).padStart(3, '0')}_with_a_representative_very_long_clinical_label`,
              required: false,
              multipleAllowed: false,
              classifications: []
            }))
          ]
        }
      ],
      validators: {
        findingsValidators: [],
        examinationValidators: []
      }
    })
    hoisted.knowledgeBaseGraphApi.fetchExaminationReportingContext.mockImplementationOnce(
      async () => ({
        reportTemplates: [
          (await hoisted.reportTemplatesApi.fetchReportTemplateByName(
            'report_template_examples',
            '1.0.0',
            'medication_template'
          )) as ReportTemplatePayload
        ]
      })
    )
    const draft: ReportingRuntimeDraft = {
      draftId: 'draft_314',
      patientExaminationId: 314,
      moduleName: 'report_template_examples',
      templateName: 'medication_template',
      templateIdentity: {
        moduleName: 'report_template_examples',
        knowledgeBaseVersion: '1.0.0',
        templateVersion: '1',
        templateHash: 'medication-template-hash',
        lifecycleStatus: 'published',
        readiness: null
      },
      hydratedFrom: 'session_storage',
      updatedAt: '2026-03-19T12:00:00.000Z',
      payload: {
        patient: 'patient_42',
        examiners: [],
        examination: 'colonoscopy',
        knowledgeBaseModule: 'report_template_examples',
        knowledgeBaseVersion: '1.0.0',
        patientFindings: [
          {
            finding: 'endoscopy_medication_administration',
            classificationChoices: [
              {
                classification: 'endoscopy_medication_product_and_dose',
                classificationChoice: 'medication_propofol',
                descriptors: []
              },
              {
                classification: 'medication_administration_time',
                classificationChoice: 'medication_administration_time_recorded',
                descriptors: []
              }
            ]
          },
          ...Array.from({ length: 100 }, (_, index) => ({
            finding: `stable_finding_${String(index).padStart(3, '0')}_with_a_representative_very_long_clinical_label`,
            classificationChoices: []
          }))
        ]
      }
    }
    hoisted.flowRef.current.currentRuntimeDraft = draft
    hoisted.flowRef.current.runtimeDraftsByPatientExaminationId = { '314': draft }
    hoisted.flowRef.current.selectedTemplateName = 'medication_template'

    const wrapper = mountShell()
    await flushPromises()

    const scope = wrapper.get('[data-testid="finding-status-scope"]')
    expect(scope.get('[data-filter="open"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.findAll('.finding-status-row')).toHaveLength(2)
    expect(wrapper.get('.finding-status-section-title').text()).toBe('Indikation und Sedierung')

    const toc = () =>
      wrapper
        .findAllComponents({ name: 'RouterLink' })
        .filter(
          (link) => link.element instanceof Element && link.element.closest('.template-contents')
        )
    expect(toc().at(-1)?.props('to')).toEqual({
      path: '/reporting/314/findings',
      hash: '#report-section-indikation_und_sedierung'
    })
    const search = wrapper.get('#finding-status-search')
    await search.setValue('Sedierung')
    expect(toc()).toHaveLength(1)
    expect(wrapper.findAll('.finding-status-row')).toHaveLength(12)
    await search.setValue('Anamnese')
    expect(toc()[0].props('to')).toEqual({
      path: '/reporting/314/report-editor',
      hash: '#report-section-history'
    })
    expect(wrapper.text()).not.toContain('Keine Treffer')
    await search.setValue('stable_finding_099')
    expect(toc()).toHaveLength(1)
    expect(wrapper.findAll('.finding-status-row')).toHaveLength(1)
    expect(wrapper.text()).not.toContain('Keine Treffer')
    await search.setValue('endoscopy_medication_administration')
    expect(wrapper.findAll('.finding-status-row')).toHaveLength(1)
    await wrapper.get('.finding-status-row').trigger('click')
    // A typed search spans every status, so already documented findings are found too.
    await search.setValue('stable_finding_000')
    expect(wrapper.findAll('.finding-status-row')).toHaveLength(1)
    expect(wrapper.get('.finding-status-row').classes()).toContain('is-complete')
    expect(wrapper.find('[data-testid="finding-status-scope"]').exists()).toBe(false)
    // Single-instance findings that are already documented cannot be added twice.
    expect(wrapper.find('[data-testid="finding-status-add"]').exists()).toBe(false)

    await search.setValue('required_follow_up')
    expect(wrapper.get('.finding-status-row').classes()).toContain('is-missing')
    hoisted.routerRef.current.push.mockClear()
    await wrapper.get('[data-testid="finding-status-add"]').trigger('click')
    await flushPromises()
    expect(hoisted.flowRef.current.addFinding).toHaveBeenCalledWith({
      findingName: 'required_follow_up'
    })
    expect(hoisted.flowRef.current.noteFindingAdded).toHaveBeenCalled()
    expect(hoisted.routerRef.current.push).toHaveBeenCalledWith(
      expect.objectContaining({ path: '/reporting/314/findings' })
    )
    expect(wrapper.get('[data-testid="finding-add-message"]').text()).toContain('hinzugefügt')

    hoisted.flowRef.current.addFinding.mockReturnValueOnce(null)
    await wrapper.get('[data-testid="finding-status-add"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="finding-add-message"]').attributes('role')).toBe('alert')

    await search.setValue('nicht vorhanden')
    expect(wrapper.findAll('.finding-status-row')).toHaveLength(0)
    expect(wrapper.text()).toContain('Keine Treffer für „nicht vorhanden“.')
    await search.setValue('')

    await wrapper.get('[data-testid="finding-status-scope"] [data-filter="all"]').trigger('click')
    expect(wrapper.findAll('.finding-status-row')).toHaveLength(12)
    expect(wrapper.findAll('.finding-status-row')[0].attributes('data-finding-key')).toBe(
      'endoscopy_medication_administration'
    )
    expect(wrapper.findAll('.finding-status-row')[2].attributes('data-finding-key')).toBe(
      'stable_finding_000_with_a_representative_very_long_clinical_label'
    )
    expect(wrapper.findAll('.finding-status-row')[2].attributes('title')).toContain(
      'Stable Finding 000'
    )
    expect(wrapper.findAll('.finding-status-row')[2].attributes('aria-label')).toContain(
      'Stable Finding 000'
    )
    expect(wrapper.get('[data-finding-key="required_follow_up"]').classes()).toContain(
      'is-selected'
    )

    const more = () => wrapper.findAll('button').find(button => button.text().startsWith('Mehr anzeigen'))
    for (let page = 2; page <= 9; page += 1) {
      await requireDefined(more(), 'show more findings').trigger('click')
      expect(wrapper.findAll('.finding-status-row')).toHaveLength(Math.min(12 * page, 102))
    }
    expect(more()).toBeUndefined()
    expect(wrapper.findAll('.finding-status-row')[101].attributes('data-finding-key')).toBe(
      'stable_finding_099_with_a_representative_very_long_clinical_label'
    )
    await search.setValue('stable_finding_099')
    expect(more()).toBeUndefined()
    await search.setValue('')
    expect(wrapper.findAll('.finding-status-row')).toHaveLength(12)
    expect(wrapper.get('.finding-status-row').attributes('data-finding-key')).toBe(
      'endoscopy_medication_administration'
    )

    hoisted.flowRef.current.currentRuntimeDraft.payload.patientFindings[0].classificationChoices[0].descriptors.push(
      {
        classificationChoiceDescriptor: 'propofol_dose_mg_value',
        descriptorValue: 120
      }
    )
    await wrapper.vm.$nextTick()

    expect(wrapper.findAll('.finding-status-row')[0].classes()).toContain('is-warning')

    hoisted.flowRef.current.currentRuntimeDraft.payload.patientFindings[0].classificationChoices[1].descriptors.push(
      {
        classificationChoiceDescriptor: 'medication_administration_time_value',
        descriptorValue: '10:30'
      }
    )
    await wrapper.vm.$nextTick()

    expect(wrapper.findAll('.finding-status-row')[0].classes()).toContain('is-complete')

    await wrapper.get('[data-testid="finding-status-scope"] [data-filter="open"]').trigger('click')
    expect(wrapper.findAll('.finding-status-row')).toHaveLength(1)
    expect(wrapper.get('.finding-status-row').classes()).toContain('is-missing')
  })

  it('keeps the technical inspector collapsed until explicitly opened', async () => {
    const wrapper = mountShell()
    await flushPromises()

    const toggle = wrapper
      .findAll('button')
      .find((button) => button.text().trim() === 'Technische Details')
    expect(toggle).toBeDefined()
    expect(toggle?.attributes('aria-expanded')).toBe('false')
    expect(toggle?.attributes('aria-controls')).toBe('reporting-technical-inspector')
    expect(wrapper.findAll('#reporting-technical-inspector').some(panel => panel.isVisible())).toBe(false)
    expect(wrapper.text()).not.toContain('case-uuid-314')

    await toggle?.trigger('click')

    expect(toggle?.attributes('aria-expanded')).toBe('true')
    expect(wrapper.get('#reporting-technical-inspector').text()).toContain('case-uuid-314')
    Object.assign(hoisted.flowRef.current, {
      draftPersistenceStatus: 'conflict',
      draftConflict: { patientExaminationId: 314, expectedRevision: 3, currentRevision: 7 },
      draftPersistenceError: 'private error detail'
    })
    await wrapper.vm.$nextTick()
    const diagnostics = wrapper.get('[data-testid="draft-diagnostics"]').text()
    expect(JSON.parse(diagnostics)).toMatchObject({
      status: 'conflict',
      localRevision: 3,
      conflictingRevision: 7
    })
    expect(diagnostics).not.toMatch(/case-uuid|314|private error detail|patient/i)
  })

  it.each([2, 3])('protects unsaved indications when the server revision is %i', async (revision) => {
    const local: ReportingRuntimeDraft = {
      draftId: 'draft_314', patientExaminationId: 314, moduleName: 'report_template_examples',
      templateName: null, hydratedFrom: 'session_storage', updatedAt: '2026-03-19T12:00:00.000Z',
      revision: 2, payload: { patient: 'patient_42', examiners: [], examination: 'colonoscopy',
        knowledgeBaseModule: 'report_template_examples', knowledgeBaseVersion: '1.0.0', patientFindings: [] }
    }
    const flow = hoisted.flowRef.current
    flow.currentRuntimeDraft = local
    flow.runtimeDraftsByPatientExaminationId = { '314': local }
    flow.recoveryExaminationId = 314
    flow.indications = [{ examinationIndicationId: 12, indicationChoiceId: 21 }]
    hoisted.reportDraftApi.fetchPatientExaminationDraft.mockResolvedValue({
      patientExaminationId: 314, revision, draft: { payload: local.payload, indications: [] }
    })

    mountShell()
    await flushPromises()

    expect(hoisted.reportDraftApi.fetchPatientExaminationDraft).toHaveBeenCalledWith(314)
    expect(flow.applyBackendDraftDocument).not.toHaveBeenCalled()
    expect(flow.indications).toEqual([{ examinationIndicationId: 12, indicationChoiceId: 21 }])
    if (revision === 2) {
      expect(flow.currentRuntimeDraft.persistencePolicy).toBe('persistable')
    } else {
      expect(flow.markDraftRevisionConflict).toHaveBeenCalledWith({
        patientExaminationId: 314, expectedRevision: 2, currentRevision: 3, updatedAt: null
      })
      expect(flow.currentRuntimeDraft.persistencePolicy).toBe('blocked_until_verified')
      expect(flow.clearRuntimeDraft).not.toHaveBeenCalled()
    }
  })

  it('surfaces a catalog failure and keeps the draft uninitialized', async () => {
    hoisted.findingsApi.getExaminationFindings.mockRejectedValue(new Error('Befundkatalog nicht erreichbar'))
    const wrapper = mountShell()
    await flushPromises()
    expect(wrapper.text()).toContain('Befundkatalog nicht erreichbar')
    expect(hoisted.flowRef.current.currentRuntimeDraft).toBeNull()
  })

  it('replaces a stale browser draft with the saved revision and migrates legacy interventions', async () => {
    const stale: ReportingRuntimeDraft = {
      draftId: 'draft_314', patientExaminationId: 314, moduleName: 'obsolete',
      templateName: 'retired', revision: 2, hydratedFrom: 'session_storage',
      updatedAt: '2026-03-19T12:00:00.000Z',
      payload: { patient: 'patient_42', examiners: [], examination: 'colonoscopy', patientFindings: [] }
    }
    hoisted.flowRef.current.currentRuntimeDraft = stale
    hoisted.flowRef.current.runtimeDraftsByPatientExaminationId = { '314': stale }
    hoisted.timelineApi.fetchPatientTimelineLatest.mockResolvedValue({
      patient: { id: 42 },
      latestReport: null,
      latestVideo: null,
      latestFrames: []
    })
    hoisted.reportDraftApi.fetchPatientExaminationDraft.mockResolvedValue({
      patient_examination_id: 314,
      revision: 5,
      draft: {
        module_name: 'report_template_examples',
        template_name: 'persisted_template',
        reportTextMode: 'manual',
        renderedText: 'Persistierter Berichtstext',
        templateIdentity: {
          moduleName: 'report_template_examples',
          knowledgeBaseVersion: '1.0.0',
          templateVersion: '1',
          templateHash: 'stored-template-hash',
          lifecycleStatus: 'published',
          readiness: null
        },
        payload: {
          patient: 'patient_42',
          examiners: ['dr_house'],
          examination: 'colonoscopy',
          knowledgeBaseModule: 'report_template_examples',
          knowledgeBaseVersion: '1.0.0',
          patientFindings: [
            { finding: 'polyp', classificationChoices: [], interventions: ['biopsy'] }
          ]
        }
      },
      updated_at: '2026-03-19T13:00:00.000Z'
    })
    hoisted.reportTemplatesApi.fetchReportTemplatesByExamination.mockResolvedValue([
      {
        name: 'persisted_template',
        examination: 'colonoscopy',
        identity: {
          moduleName: 'report_template_examples',
          knowledgeBaseVersion: '1.0.0',
          templateVersion: '1',
          templateHash: 'stored-template-hash',
          lifecycleStatus: 'published',
          readiness: null
        }
      }
    ])

    mountShell()
    await flushPromises()

    expect(hoisted.reportDraftApi.fetchPatientExaminationDraft).toHaveBeenCalledWith(314)
    expect(hoisted.reportTemplatesApi.buildReportTemplateRuntimePayload).not.toHaveBeenCalled()
    const restoredDraft = requireDefined(hoisted.flowRef.current.setRuntimeDraft.mock.calls.find(([draft]) => draft.hydratedFrom === 'draft_api')?.[0], 'server draft')
    expect(restoredDraft).toMatchObject({
      patientExaminationId: 314,
      moduleName: 'report_template_examples',
      templateName: 'persisted_template',
      hydratedFrom: 'draft_api'
    })
    expect(restoredDraft.payload).toMatchObject({
      patient: 'patient_42',
      examination: 'colonoscopy',
      patientFindings: [{ finding: 'polyp', interventions: [{ intervention: 'biopsy' }] }]
    })
    expect(hoisted.flowRef.current.markDraftPersistenceHydrated).toHaveBeenCalledWith(
      '2026-03-19T13:00:00.000Z',
      5
    )
    expect(hoisted.flowRef.current.applyBackendDraftDocument).toHaveBeenCalledWith(
      expect.objectContaining({
        reportTextMode: 'manual',
        renderedText: 'Persistierter Berichtstext'
      })
    )
  })

  it('surfaces invalid intervention objects without rebuilding or overwriting a saved draft', async () => {
    hoisted.reportDraftApi.fetchPatientExaminationDraft.mockResolvedValue({
      patient_examination_id: 314,
      revision: 5,
      draft: {
        payload: {
          patient: 'patient_42',
          examiners: [],
          examination: 'colonoscopy',
          patientFindings: [{ finding: 'polyp', classificationChoices: [], interventions: [{}] }]
        }
      }
    })
    const wrapper = mountShell()
    await flushPromises()
    expect(wrapper.text()).toContain('ungültige Befund- oder Interventionsdaten')
    expect(hoisted.flowRef.current.setRuntimeDraft).not.toHaveBeenCalled()
    expect(hoisted.reportTemplatesApi.buildReportTemplateRuntimePayload).not.toHaveBeenCalled()
    expect(hoisted.flowRef.current.markDraftPersistenceHydrated).not.toHaveBeenCalled()
  })

  it('does not activate a persisted draft whose template is not published', async () => {
    hoisted.timelineApi.fetchPatientTimelineLatest.mockResolvedValue({
      patient: { id: 42 },
      latestReport: null,
      latestVideo: null,
      latestFrames: []
    })
    hoisted.reportDraftApi.fetchPatientExaminationDraft.mockResolvedValue({
      patient_examination_id: 314,
      draft: {
        module_name: 'report_template_examples',
        template_name: 'draft_only_template',
        payload: {
          patient: 'patient_42',
          examiners: [],
          examination: 'colonoscopy',
          patientFindings: []
        }
      },
      updated_at: '2026-03-19T13:00:00.000Z'
    })

    const wrapper = mountShell()
    await flushPromises()

    expect(hoisted.flowRef.current.clearRuntimeDraft).not.toHaveBeenCalled()
    expect(hoisted.flowRef.current.setRuntimeDraft).toHaveBeenCalledWith(
      expect.objectContaining({ verificationStatus: 'unverified' })
    )
    expect(wrapper.find('[data-testid="read-only-report-draft"]').exists()).toBe(true)
  })

  it('prioritizes patient and examination while collapsing secondary controls', async () => {
    const wrapper = mountShell()
    await flushPromises()

    expect(wrapper.find('[data-testid="reporting-context-requirement"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Patientenuntersuchung 314')
    const summary = wrapper.get('[data-testid="primary-context-summary"]')
    expect(summary.text()).toContain('Pat Ient')
    expect(summary.text()).toContain('Koloskopie')
    expect(summary.text()).not.toContain('Jetzt')
    expect(wrapper.find('[data-testid="patient-select"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="examination-select"]').exists()).toBe(false)

    const secondaryControls = wrapper.get('[data-testid="reporting-options"]')
    expect(secondaryControls.attributes('open')).toBeUndefined()
    expect(secondaryControls.text()).not.toContain('Import')
    expect(wrapper.find('[data-testid="generate-llm-report"]').exists()).toBe(false)
    expect(wrapper.find('.context-panel').exists()).toBe(false)
  })

  it('distinguishes confirmed persistence, in-flight saves and failed drafts in the header', async () => {
    const wrapper = mountShell()
    await flushPromises()
    const status = wrapper.get('[data-testid="draft-status"]')
    for (const [state, label] of [
      ['saving', 'Wird gespeichert'],
      ['saved', 'Gespeichert'],
      ['conflict', 'Speicherkonflikt'],
      ['error', 'Speichern fehlgeschlagen']
    ] as const) {
      hoisted.flowRef.current.draftPersistenceStatus = state
      await wrapper.vm.$nextTick()
      expect(status.isVisible()).toBe(true)
      expect(status.text()).toContain(label)
    }
  })

  it('shows a disabled AI action and its reason on the report editor only', async () => {
    hoisted.reportTemplatesApi.fetchReportTemplatesByExamination.mockResolvedValue([])
    const wrapper = mountShell()
    await flushPromises()
    expect(wrapper.find('[data-testid="generate-llm-report"]').exists()).toBe(false)
    hoisted.routeRef.current.path = '/reporting/314/report-editor'
    await flushPromises()
    const modelRequests = () =>
      hoisted.axiosApi.get.mock.calls.filter(([url]) => url === 'reporting/llm/models/')
    expect(modelRequests()).toHaveLength(0)
    await wrapper.get('[data-testid="load-llm-models"]').trigger('click')
    await flushPromises()
    expect(modelRequests()).toHaveLength(1)
    const generate = wrapper.get('[data-testid="generate-llm-report"]')
    expect(generate.attributes('disabled')).toBeDefined()
    expect(generate.classes()).not.toContain('btn-primary')
    expect(wrapper.text()).toContain('verifizierter, veröffentlichter Vorlage')
  })

  async function createExaminationFromContextMenu(templatesAvailableAtBootstrap = true) {
    const originalGet = requireDefined(
      hoisted.axiosApi.get.getMockImplementation(),
      'GET implementation'
    )
    hoisted.axiosApi.get.mockImplementation((url, ...args) =>
      url === 'patient-examinations/401/'
        ? Promise.resolve({
            data: {
              id: 401,
              examination: 'colonoscopy',
              examinationId: 9,
              patientData: { id: 42 },
              knowledgeBaseModule: 'other_reporting',
              knowledgeBaseVersion: '2.0.0'
            }
          })
        : originalGet(url, ...args)
    )
    hoisted.reportTemplatesApi.fetchReportTemplatesByExamination.mockResolvedValue([
      {
        name: 'colonoscopy_template',
        examination: 'colonoscopy',
        identity: {
          moduleName: 'other_reporting',
          knowledgeBaseVersion: '2.0.0',
          templateVersion: '1.0.0',
          templateHash: null,
          lifecycleStatus: 'published',
          readiness: null
        }
      }
    ])

    hoisted.terminologyStore.selectReportingBundle.mockImplementation(function (
      this: typeof hoisted.terminologyStore,
      choice: { moduleName: string; version: string }
    ) {
      this.activeBundle = { ...choice, medicalField: 'gastroenterology', isActive: false }
      this.activeModuleName = choice.moduleName
      this.activeBundleKey = `${choice.moduleName}@@${choice.version}`
    })
    hoisted.routeRef.current = reactive({
      path: '/reporting',
      params: { patient_examination_id: '' }
    })
    hoisted.flowRef.current.caseId = null
    hoisted.flowRef.current.patientExaminationId = null
    hoisted.flowRef.current.selectedPatientId = null
    hoisted.flowRef.current.selectedExaminationId = null

    if (!templatesAvailableAtBootstrap) {
      hoisted.knowledgeBaseGraphApi.fetchExaminationReportingContext.mockResolvedValue({
        reportTemplates: []
      })
    }
    const wrapper = mountShell()
    await flushPromises()

    expect(wrapper.find('[data-testid="resolved-patient-examination"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="generate-llm-report"]').exists()).toBe(false)
    await wrapper.get('[data-testid="patient-select"]').setValue('42')
    await wrapper.get('[data-testid="examination-select"]').setValue('9')
    await flushPromises()
    expect(
      wrapper.get('[data-testid="persist-patient-examination"]').attributes('disabled')
    ).toBeDefined()
    await wrapper.get('#new-examination-template').setValue('colonoscopy_template')
    await wrapper.get('#new-examination-terminology').setValue('other_reporting@@2.0.0')
    expect(localStorage.getItem('reportingTerminology.v1.reporting-test-user'))
      .toBe('other_reporting@@2.0.0')
    await wrapper.get('[data-testid="persist-patient-examination"]').trigger('click')
    await flushPromises()
    return wrapper
  }

  it('persists patient and examination as one patient examination before entering findings', async () => {
    await createExaminationFromContextMenu()

    expect(hoisted.axiosApi.post).toHaveBeenCalledWith(
      'cases/create-with-examination/',
      expect.any(Object)
    )
    const createPayload = hoisted.axiosApi.post.mock.calls.at(-1)?.[1]
    expect(createPayload).toMatchObject({
      patientExamination: {
        patient: 42,
        examination: 'colonoscopy',
        knowledgeBaseModule: 'other_reporting',
        knowledgeBaseVersion: '2.0.0'
      }
    })
    expect(hoisted.flowRef.current.setPatientExaminationContext).toHaveBeenCalledWith({
      patientExaminationId: 401,
      selectedPatientId: 42,
      selectedExaminationId: 9,
      preserveTemplateSelection: true
    })
    expect(hoisted.terminologyStore.selectReportingBundle).toHaveBeenCalledWith(
      expect.objectContaining({ moduleName: 'other_reporting', version: '2.0.0' })
    )
    expect(hoisted.terminologyStore.selectBundle).not.toHaveBeenCalled()
    expect(hoisted.flowRef.current.selectedTemplateName).toBe('colonoscopy_template')
    expect(hoisted.flowRef.current.selectedKbModule).toBe('other_reporting')
    expect(hoisted.routerRef.current.push).toHaveBeenCalledWith('/reporting/401/findings')
    expect(hoisted.flowRef.current.runtimeDraftsByPatientExaminationId['401']).toMatchObject({
      templateName: 'colonoscopy_template',
      verificationStatus: 'verified'
    })
    expect(hoisted.flowRef.current.flushDraftAutosave).toHaveBeenCalledTimes(1)
  })

  it('keeps the template chosen at creation and fails loudly when it cannot be loaded', async () => {
    const wrapper = await createExaminationFromContextMenu(false)

    expect(hoisted.flowRef.current.selectedTemplateName).toBe('colonoscopy_template')
    expect(hoisted.flowRef.current.runtimeDraftsByPatientExaminationId['401']).toBeUndefined()
    expect(hoisted.flowRef.current.flushDraftAutosave).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('Bitte wählen Sie eine veröffentlichte Berichtsvorlage aus.')
  })

  it('keeps the Ablauf to case-level steps and groups report stages in the builder', async () => {
    const probe: { stages?: Ref<ReportBuilderStage[]> } = {}
    const BuilderProbe = {
      setup() {
        probe.stages = requireDefined(inject(reportBuilderContextKey), 'the builder context').stages
        return () => null
      }
    }
    const wrapper = mountShell(BuilderProbe)
    await flushPromises()

    const steps = wrapper.findAll('.workflow-step-btn')
    expect(steps).toHaveLength(4)
    const current = steps.filter((step) => step.attributes('aria-current') === 'page')
    expect(current).toHaveLength(0)
    expect(wrapper.get('details.workflow-panel').attributes('open')).toBeUndefined()
    expect(wrapper.text()).not.toContain('Berichtsvorlagen')

    const builderStages = requireDefined(probe.stages, 'the provided builder stages').value
    expect(builderStages.map((stage) => stage.label)).toEqual([
      'Befunde',
      'Bericht schreiben',
      'Bilder auswählen',
      'Export',
      'Abschluss'
    ])
    expect(builderStages.map((stage) => stage.path)).toEqual([
      '/reporting/314/findings',
      '/reporting/314/report-editor',
      '/reporting/314/frame-selector',
      '/reporting/314/report-export',
      '/reporting/314/finalized'
    ])
    expect(builderStages[0]).toMatchObject({ disabled: false, status: 'Aktuell' })
    const header = wrapper.get('[data-testid="primary-context-summary"]')
    expect(header.findAll('.btn-primary')).toHaveLength(1)
    expect(header.getComponent({ name: 'RouterLink' }).props('to')).toEqual(builderStages[1].target)
  })

  it('loads and applies the report language contract', async () => {
    const wrapper = mountShell()
    await flushPromises()

    const languageSelect = wrapper.get('[data-testid="report-language-select"]')
    expect(languageSelect.findAll('option').map((option) => option.text())).toEqual([
      'Deutsch',
      'English'
    ])

    await languageSelect.setValue('en')

    expect(hoisted.flowRef.current.setReportLanguage).toHaveBeenCalledWith('en')
    expect(hoisted.flowRef.current.selectedReportLanguage).toBe('en')
  })

  it('links to administration without opening preferences when no examinations exist', async () => {
    const get = requireDefined(hoisted.axiosApi.get.getMockImplementation(), 'GET implementation')
    hoisted.axiosApi.get.mockImplementation((url: string) =>
      url === 'patient-examinations/examinations_dropdown/'
        ? Promise.resolve({ data: [] })
        : get(url)
    )
    const wrapper = mountShell()
    await flushPromises()

    expect(wrapper.get('[data-testid="reporting-options"]').attributes('open')).toBeUndefined()
    expect(wrapper.find('input[type="file"]').exists()).toBe(false)
    expect(wrapper.findAllComponents({ name: 'RouterLink' }).some(
      link => link.props('to') === '/berichtsverwaltung'
    )).toBe(true)
  })

  it.each([
    { source: 'shell', depublished: true },
    { source: 'inline', depublished: true },
    { source: 'shell', depublished: false },
    { source: 'inline', depublished: false }
  ])(
    'uses the shared switch workflow from $source (depublished: $depublished)',
    async ({ source, depublished }) => {
      hoisted.flowRef.current.selectedTemplateName = 'current_template'
      hoisted.reportTemplatesApi.fetchReportTemplatesByExamination.mockResolvedValue([
        {
          name: 'current_template',
          examination: 'colonoscopy',
          identity: {
            moduleName: 'report_template_examples',
            knowledgeBaseVersion: '1.0.0',
            lifecycleStatus: 'published'
          }
        },
        {
          name: 'replacement_template',
          examination: 'colonoscopy',
          identity: {
            moduleName: 'report_template_examples',
            knowledgeBaseVersion: '1.0.0',
            lifecycleStatus: 'published'
          }
        }
      ])
      const wrapper = mountShell(ReportingContextChild)
      await flushPromises()
      const draftBeforeSwitch = hoisted.flowRef.current.currentRuntimeDraft
      hoisted.flowRef.current.clearTemplateSectionDrafts.mockClear()
      hoisted.flowRef.current.setRenderedReportText.mockClear()
      if (depublished) {
        hoisted.reportTemplatesApi.fetchReportTemplatesByExamination.mockResolvedValueOnce([])
      }

      if (source === 'inline') {
        await wrapper.get('[data-testid="inline-template"]').trigger('click')
      } else {
        await wrapper.get('[data-testid="report-template-select"]').setValue('replacement_template')
      }
      await flushPromises()

      if (depublished) {
        expect(hoisted.flowRef.current.currentRuntimeDraft).toBe(draftBeforeSwitch)
        expect(hoisted.flowRef.current.selectedTemplateName).toBe('current_template')
        expect(hoisted.flowRef.current.clearTemplateSectionDrafts).not.toHaveBeenCalled()
        expect(hoisted.flowRef.current.setRenderedReportText).not.toHaveBeenCalled()
        expect(wrapper.text()).toContain('veröffentlichte Berichtsvorlage')
      } else {
        expect(hoisted.flowRef.current.currentRuntimeDraft?.templateName).toBe(
          'replacement_template'
        )
        expect(hoisted.flowRef.current.clearTemplateSectionDrafts).toHaveBeenCalledTimes(1)
        expect(hoisted.flowRef.current.setRenderedReportText).toHaveBeenCalledWith('', 'generated')
      }
    }
  )

  it('renders available terminology bundles while keeping fallback state when no active bundle exists', async () => {
    const backendActiveNullBundles: TerminologyBundleVersion[] = [
      {
        moduleName: 'dgvs_reporting',
        version: '0.1.0',
        medicalField: 'gastroenterology',
        isActive: false
      },
      {
        moduleName: 'mst_3_0',
        version: '3.0.0',
        medicalField: 'gastroenterology',
        isActive: false
      },
      {
        moduleName: 'star_upper_gi',
        version: '0.1.2',
        medicalField: 'gastroenterology',
        isActive: false
      }
    ]
    hoisted.terminologyStore.activeBundle = null
    hoisted.terminologyStore.activeModuleName = ''
    hoisted.terminologyStore.activeBundleKey = ''
    hoisted.terminologyStore.bundles = backendActiveNullBundles
    hoisted.terminologyStore.registryActiveBundle = null
    hoisted.terminologyStore.filteredBundles = backendActiveNullBundles.slice(0, 1)
    hoisted.terminologyStore.loadBundles.mockResolvedValue(undefined)

    const wrapper = mountShell()
    await flushPromises()

    const bundleSelect = wrapper.get('[data-testid="terminology-bundle-select"]')
    expect((bundleSelect.element as HTMLSelectElement).value).toBe('')
    const bundleOptions = bundleSelect.findAll('option').map((option) => option.text())
    expect(bundleOptions).toContain('dgvs_reporting · 0.1.0')
    expect(bundleOptions).toContain('mst_3_0 · 3.0.0')
    expect(bundleOptions).toContain('star_upper_gi · 0.1.2')
    expect(wrapper.text()).toContain('Keine aktive Terminologie')
    expect(hoisted.reportTemplatesApi.fetchReportTemplatesByExamination).not.toHaveBeenCalled()
  })

  it('shows both ESGE STAR templates for a STAR-compatible examination', async () => {
    const bundles: TerminologyBundleVersion[] = [
      {
        moduleName: 'dgvs_reporting',
        version: '0.1.0',
        medicalField: 'gastroenterology',
        isActive: false
      },
      {
        moduleName: 'mst_3_0',
        version: '3.0.0',
        medicalField: 'gastroenterology',
        isActive: false
      },
      {
        moduleName: 'star_upper_gi',
        version: '0.1.2',
        medicalField: 'gastroenterology',
        isActive: true
      }
    ]
    hoisted.terminologyStore.bundles = bundles
    hoisted.terminologyStore.filteredBundles = bundles
    hoisted.terminologyStore.activeBundle = requireDefined(bundles[2], 'STAR bundle')
    hoisted.terminologyStore.activeModuleName = 'star_upper_gi'
    hoisted.terminologyStore.activeBundleKey = 'star_upper_gi@@0.1.2'
    hoisted.reportTemplatesApi.fetchReportTemplatesByExamination.mockResolvedValue([
      {
        name: 'star_upper_gi_mini_report_template',
        nameDe: 'STAR Upper GI – Basismodul',
        examination: 'star_upper_gi_endoscopy',
        identity: {
          moduleName: 'star_upper_gi',
          knowledgeBaseVersion: '0.1.2',
          templateVersion: '0.1.1',
          lifecycleStatus: 'published'
        }
      },
      {
        name: 'star_upper_gi_standard_report_template',
        nameDe: 'Standardisierter STAR-ÖGD-Bericht',
        examination: 'star_upper_gi_endoscopy',
        identity: {
          moduleName: 'star_upper_gi',
          knowledgeBaseVersion: '0.1.2',
          templateVersion: '2025.1',
          lifecycleStatus: 'published'
        }
      }
    ])
    const examination = {
      id: 9,
      name: 'star_upper_gi_endoscopy',
      nameDe: 'Ösophagogastroduodenoskopie'
    }
    hoisted.axiosApi.get.mockImplementation((url: string) => {
      if (url === 'patient-examinations/examinations_dropdown/') {
        return Promise.resolve({ data: [examination] })
      }
      if (url === 'cases/') {
        const caseResponse: PatientCase = {
          id: 5,
          caseId: 'case-uuid-314',
          patient: 42,
          admissionDate: '2026-03-10T08:00:00Z',
          leaveDate: null,
          isActive: true,
          isClosed: false,
          isDeleted: false,
          patientExaminations: [
            {
              id: 314,
              examination,
              patientData: { id: 42 },
              dateStart: '2026-03-10'
            }
          ],
          documents: [],
          patientMedications: [],
          patientMedicationSchedules: [],
          patientLabSamples: [],
          patientLabValues: []
        }
        return Promise.resolve({ data: [caseResponse] })
      }
      if (url === 'patient-examinations/314/') {
        return Promise.resolve({
          data: {
            id: 314,
            examination: examination.name,
            examinationId: examination.id,
            patientData: { id: 42 },
            date_start: '2026-03-10',
            examiners: []
          }
        })
      }
      return Promise.resolve({ data: { results: [] } })
    })

    const wrapper = mountShell()
    await flushPromises()

    expect(hoisted.knowledgeBaseGraphApi.fetchExaminationReportingContext).toHaveBeenCalledWith(
      'star_upper_gi',
      '0.1.2',
      'star_upper_gi_endoscopy'
    )
    const bundleOptions = wrapper
      .get('[data-testid="terminology-bundle-select"]')
      .findAll('option')
      .map((option) => option.text())
    expect(bundleOptions).toEqual(
      expect.arrayContaining(['dgvs_reporting · 0.1.0', 'mst_3_0 · 3.0.0', 'star_upper_gi · 0.1.2'])
    )
    const templateLabels = wrapper
      .get('[data-testid="report-template-select"]')
      .findAll('option')
      .map((option) => option.text())
    expect(templateLabels).toEqual(
      expect.arrayContaining([
        expect.stringContaining('STAR Upper GI – Basismodul'),
        expect.stringContaining('Standardisierter STAR-ÖGD-Bericht')
      ])
    )
  })

  it('remembers a changeable reporting preference across reloads without rebinding the examination', async () => {
    const pinned = requireDefined(hoisted.terminologyStore.activeBundle ?? undefined, 'registry default')
    const other: TerminologyBundleVersion = {
      ...pinned,
      moduleName: 'other_reporting',
      version: '2.0.0',
      isActive: false
    }
    hoisted.terminologyStore.bundles = [pinned, other]

    const initial = mountShell()
    await flushPromises()
    const notice = initial.get('[data-testid="reporting-terminology-preference"]')
    expect(notice.get('summary').text()).toContain('Terminologie für neue Untersuchungen')
    await notice.get('summary').trigger('click')
    expect(initial.get<HTMLDetailsElement>('[data-testid="reporting-options"]').element.open)
      .toBe(false)
    const select = initial.get<HTMLSelectElement>('[data-testid="terminology-bundle-select"]')
    expect(select.element.value).toBe('report_template_examples@@1.0.0')
    await select.setValue('other_reporting@@2.0.0')
    expect(notice.text()).toContain('other_reporting · 2.0.0')
    expect(hoisted.terminologyStore.selectBundle).not.toHaveBeenCalled()
    expect(hoisted.terminologyStore.activeBundle).toEqual(pinned)
    initial.unmount()

    const restored = mountShell()
    await flushPromises()
    const restoredSelect = restored.get<HTMLSelectElement>('[data-testid="terminology-bundle-select"]')
    expect(restoredSelect.element.value).toBe('other_reporting@@2.0.0')
    expect(hoisted.terminologyStore.activeBundle).toEqual(pinned)

    hoisted.flowRef.current.authSubject = 'another-user'
    await flushPromises()
    expect(restoredSelect.element.value).toBe('report_template_examples@@1.0.0')
  })

  it('shows explicit not provisioned state and disables dependent actions when no bundles are available', async () => {
    hoisted.terminologyStore.bundles = []
    hoisted.terminologyStore.activeBundle = null
    hoisted.terminologyStore.activeModuleName = ''
    hoisted.terminologyStore.activeBundleKey = ''
    hoisted.terminologyStore.filteredBundles = []

    const wrapper = mountShell()
    await flushPromises()

    const bundleSelect = wrapper.get('[data-testid="terminology-bundle-select"]')
    const templateSelect = wrapper.get('[data-testid="report-template-select"]')
    expect(bundleSelect.attributes('disabled')).toBeUndefined()
    expect(templateSelect.attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-testid="report-template-control"] [role="status"]').text())
      .toContain('keine veröffentlichte Vorlage verfügbar')
    expect(wrapper.text()).toContain(
      'Keine aktive Terminologie. Befunde und Medien bleiben verfügbar; Vorlagenprüfung, Finalisierung und vorlagenabhängiger Export werden nach Paketaktivierung ergänzt.'
    )
  })

  it('shows where bundle templates are available when the selected examination has none', async () => {
    hoisted.reportTemplatesApi.fetchReportTemplatesByExamination.mockResolvedValue([])
    hoisted.knowledgeBaseGraphApi.fetchKnowledgeBaseGraphSnapshot.mockResolvedValue({
      reportTemplates: [
        {
          name: 'star_upper_gi_standard_report_template',
          nameDe: 'Standardisierter STAR-ÖGD-Bericht',
          examination: 'star_upper_gi_endoscopy',
          identity: {
            moduleName: 'report_template_examples',
            knowledgeBaseVersion: '1.0.0',
            templateVersion: '2025.1',
            templateHash: null,
            lifecycleStatus: 'published',
            readiness: null
          }
        }
      ],
      concepts: {
        examination: [
          {
            name: 'star_upper_gi_endoscopy',
            nameDe: 'Ösophagogastroduodenoskopie'
          }
        ]
      }
    })

    const wrapper = mountShell()
    await flushPromises()

    expect(hoisted.knowledgeBaseGraphApi.fetchKnowledgeBaseGraphSnapshot).toHaveBeenCalledWith(
      'report_template_examples',
      '1.0.0'
    )
    const hint = wrapper.get('[data-testid="template-availability-hint"]')
    expect(hint.text()).toContain('Für die gewählte Untersuchung ist keine Vorlage verfügbar')
    expect(hint.text()).toContain('Standardisierter STAR-ÖGD-Bericht')
    expect(hint.text()).toContain('verfügbar für Ösophagogastroduodenoskopie')
    expect(hint.text()).not.toContain('star_upper_gi_endoscopy')
    expect(
      wrapper.get('[data-testid="report-template-select"]').attributes('disabled')
    ).toBeDefined()
  })

  it('keeps an annotation-only draft pinned when terminology changes after no template matched', async () => {
    const originalBundle = requireDefined(
      hoisted.terminologyStore.activeBundle || undefined,
      'initial terminology bundle'
    )
    const nextBundle: TerminologyBundleVersion = {
      moduleName: 'other_reporting',
      version: '2.0.0',
      medicalField: 'gastroenterology',
      isActive: false
    }
    hoisted.terminologyStore.bundles = [originalBundle, nextBundle]
    hoisted.terminologyStore.filteredBundles = [originalBundle, nextBundle]
    hoisted.reportTemplatesApi.fetchReportTemplatesByExamination.mockResolvedValue([])

    const wrapper = mountShell()
    await flushPromises()
    expect(hoisted.flowRef.current.currentRuntimeDraft).toEqual(
      expect.objectContaining({ moduleName: originalBundle.moduleName, templateName: null })
    )
    expect(wrapper.find('[data-testid="generate-llm-report"]').exists()).toBe(false)
    hoisted.knowledgeBaseGraphApi.fetchExaminationReportingContext.mockClear()

    await wrapper
      .get('[data-testid="terminology-bundle-select"]')
      .setValue(`${nextBundle.moduleName}@@${nextBundle.version}`)
    await flushPromises()

    expect(hoisted.knowledgeBaseGraphApi.fetchExaminationReportingContext).not.toHaveBeenCalled()
    expect(hoisted.flowRef.current.currentRuntimeDraft).toEqual(
      expect.objectContaining({
        moduleName: originalBundle.moduleName,
        verificationStatus: 'unverified',
        persistencePolicy: 'persistable'
      })
    )
    expect(hoisted.terminologyStore.activeBundle).toMatchObject(originalBundle)
    expect(wrapper.text()).not.toContain(
      `ist an ${originalBundle.moduleName}@${originalBundle.version} gebunden`
    )
  })

  it.each(['Polyp', ''])('distinguishes a German finding label (%s) from a canonical code', async (nameDe) => {
    hoisted.findingsApi.getExaminationFindings.mockResolvedValue([
      {
        id: 1,
        name: 'star_upper_gi_polyp',
        nameDe,
        displayName: 'star_upper_gi_polyp',
        description: '',
        examinations: ['colonoscopy'],
        classifications: [
          {
            id: 2,
            name: 'star_upper_gi_lesion_paris',
            nameDe: 'Paris-Klassifikation',
            displayName: 'star_upper_gi_lesion_paris',
            required: true,
            classificationTypes: [],
            choices: [
              {
                id: 3,
                name: 'star_upper_gi_paris_IIa',
                nameDe: 'Paris IIa',
                displayName: 'star_upper_gi_paris_IIa',
                subcategories: {},
                numericalDescriptors: {}
              }
            ]
          }
        ],
        locationClassifications: [],
        morphologyClassifications: [],
        FindingClassifications: [],
        findingTypes: [],
        findingInterventions: []
      }
    ])
    hoisted.reportTemplatesApi.fetchReportTemplateByName.mockResolvedValue({
      name: 'default_template',
      examination: 'colonoscopy',
      identity: {
        moduleName: 'report_template_examples',
        knowledgeBaseVersion: '1.0.0',
        templateVersion: null,
        templateHash: null,
        lifecycleStatus: 'published',
        readiness: null
      },
      reportSections: [
        {
          name: 'findings',
          titleDe: 'Befunde',
          position: 0,
          types: [],
          fields: [],
          sectionKind: 'findings',
          findings: [
            {
              finding: 'star_upper_gi_polyp',
              required: true,
              multipleAllowed: true,
              classifications: [{ classification: 'star_upper_gi_lesion_paris', required: true }]
            }
          ]
        }
      ],
      verbosityOptions: ['short', 'standard', 'detailed'],
      validators: { findingsValidators: [], examinationValidators: [] }
    })
    hoisted.knowledgeBaseGraphApi.fetchExaminationReportingContext.mockImplementationOnce(
      async () => ({
        reportTemplates: [
          (await hoisted.reportTemplatesApi.fetchReportTemplateByName(
            'report_template_examples',
            '1.0.0',
            'default_template'
          )) as ReportTemplatePayload
        ]
      })
    )
    const wrapper = mountShell()
    await flushPromises()

    expect(wrapper.get('.kb-focus-block strong').text()).toBe(nameDe || 'star_upper_gi_polyp')
    expect(wrapper.find('[data-testid="missing-finding-labels"]').exists()).toBe(!nameDe)
    const verbosity = wrapper.get('[data-testid="report-verbosity-select"]')
    expect(verbosity.text()).toContain('Kurz')
    expect(verbosity.text()).toContain('Ausführlich')
    await verbosity.setValue('detailed')
    expect(hoisted.flowRef.current.selectedReportVerbosity).toBe('detailed')
    const inspector = wrapper.get('#reporting-clinical-inspector')
    expect(inspector.isVisible()).toBe(true)
    expect(inspector.text()).toContain('Paris-Klassifikation')
    expect(inspector.text()).toContain('Paris IIa')
  })

  it('keeps catalog-based finding rendering isolated to the selected examination context', async () => {
    hoisted.reportTemplatesApi.fetchReportTemplatesByExamination.mockResolvedValue([])
    hoisted.terminologyStore.bundles = [
      {
        moduleName: 'report_template_examples',
        version: '1.0.0',
        medicalField: 'gastroenterology',
        isActive: true
      }
    ]
    const wrapper = mountShell()
    await flushPromises()

    const contextSensitiveCall = hoisted.findingsApi.getExaminationFindings.mock.calls.some(
      ([id]) => typeof id === 'number' && id > 0
    )
    expect(contextSensitiveCall).toBe(true)

    const bundle = wrapper.get('[data-testid="terminology-bundle-select"]')
    expect((bundle.element as HTMLSelectElement).value).toBe('report_template_examples@@1.0.0')
  })

  it('resumes a persisted examination in its registered version without changing the registry default', async () => {
    const pinnedBundle: TerminologyBundleVersion = {
      moduleName: 'report_template_examples',
      version: '1.0.0',
      medicalField: 'gastroenterology',
      isActive: false
    }
    const otherBundle: TerminologyBundleVersion = {
      moduleName: 'other_reporting',
      version: '2.0.0',
      medicalField: 'gastroenterology',
      isActive: true
    }
    const restoredDraft: ReportingRuntimeDraft = {
      draftId: 'draft_314',
      patientExaminationId: 314,
      moduleName: pinnedBundle.moduleName,
      templateName: null,
      templateIdentity: null,
      hydratedFrom: 'session_storage',
      updatedAt: '2026-08-20T10:00:00.000Z',
      verificationStatus: 'unverified',
      persistencePolicy: 'blocked_until_verified',
      payload: {
        patient: 'patient_42',
        examiners: [],
        examination: 'colonoscopy',
        knowledgeBaseModule: pinnedBundle.moduleName,
        knowledgeBaseVersion: pinnedBundle.version,
        patientFindings: []
      }
    }
    hoisted.flowRef.current.currentRuntimeDraft = restoredDraft
    hoisted.flowRef.current.runtimeDraftsByPatientExaminationId = { '314': restoredDraft }
    hoisted.terminologyStore.bundles = [pinnedBundle, otherBundle]
    hoisted.terminologyStore.filteredBundles = [pinnedBundle, otherBundle]
    hoisted.terminologyStore.activeBundle = otherBundle
    hoisted.terminologyStore.activeModuleName = otherBundle.moduleName
    hoisted.terminologyStore.activeBundleKey = `${otherBundle.moduleName}@@${otherBundle.version}`
    hoisted.terminologyStore.selectBundle.mockImplementation((bundle: TerminologyBundleVersion) => {
      const active = { ...bundle, isActive: true }
      hoisted.terminologyStore.activeBundle = active
      hoisted.terminologyStore.activeModuleName = active.moduleName
      hoisted.terminologyStore.activeBundleKey = `${active.moduleName}@@${active.version}`
      return Promise.resolve({ active, counts: {} })
    })

    const wrapper = mountShell()
    await flushPromises()

    expect(hoisted.terminologyStore.selectBundle).not.toHaveBeenCalled()
    expect(hoisted.terminologyStore.activeBundle).toEqual(
      expect.objectContaining({ moduleName: 'report_template_examples', version: '1.0.0' })
    )
    expect(hoisted.terminologyStore.selectReportingBundle).toHaveBeenCalledWith({
      moduleName: 'report_template_examples',
      version: '1.0.0'
    })
    expect(hoisted.terminologyStore.bundles.find((bundle) => bundle.isActive)?.moduleName).toBe(
      'other_reporting'
    )
    expect(wrapper.text()).not.toContain('Die Patientenuntersuchung #314 ist an')
  })
})
