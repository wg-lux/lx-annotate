import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory } from 'vue-router'

import { createAppRouter } from '@/router'
import { useReportingFlowStore } from '@/stores/reportingFlowStore'
import { useToastStore } from '@/stores/toastStore'
import { useAuthKcStore } from '@/stores/auth_kc'
import { savePatientExaminationDraft } from '@/api/reportDraftApi'
import PackageChannelsPage from '@/views/PackageChannelsPage.vue'

vi.mock('@/api/reportDraftApi', () => ({
  savePatientExaminationDraft: vi.fn()
}))

// Keep navigation and draft-persistence checks independent of page compilation.
vi.mock('@/views/reporting/ReportingShell.vue', () => ({
  default: { template: '<router-view />' }
}))
vi.mock('@/views/reporting/ReportingWorklistPage.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/views/reporting/FindingsCapturePage.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/views/reporting/ReportEditorPage.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/views/reporting/CaseSetupPage.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/views/reporting/FinalizedResultPage.vue', () => ({ default: { template: '<div />' } }))

function createDirtyDraft(patientExaminationId: number) {
  const flow = useReportingFlowStore()
  flow.setPatientExaminationContext({ patientExaminationId })
  flow.setRuntimeDraft({
    draftId: `draft_${String(patientExaminationId)}`,
    patientExaminationId,
    moduleName: 'report_template_examples',
    templateName: 'example',
    payload: {
      patient: 'patient_1',
      examiners: [],
      examination: 'colonoscopy',
      patientFindings: []
    },
    hydratedFrom: 'backend_context',
    updatedAt: '2026-07-20T00:00:00.000Z'
  })
  return flow
}

describe('reporting routes', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    setActivePinia(createPinia())
    const auth = useAuthKcStore()
    auth.user = { username: 'reviewer', roles: ['endoregdb_user'] }
    auth.roles = ['endoregdb_user']
    auth.loaded = true
    vi.mocked(savePatientExaminationDraft).mockResolvedValue({
      updatedAt: '2026-07-20T00:00:01.000Z'
    } as Awaited<ReturnType<typeof savePatientExaminationDraft>>)
  })

  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
  })

  it.each([
    ['/untersuchung', '/reporting'],
    ['/report-generator', '/reporting'],
    ['/reporting/123/template-requirements', '/reporting/123/findings'],
    ['/reporting/:patient_examination_id/findings', '/reporting'],
    ['/reporting/case-setup', '/reporting/case-setup'],
    ['/reporting/template-builder', '/berichtsvorlagen'],
    ['/reporting/123', '/reporting/123/findings'],
    ['/reporting/123/report-editor', '/reporting/123/report-editor']
  ])('resolves %s through the application route configuration', async (from, expected) => {
    const router = createAppRouter(createMemoryHistory())

    await router.push(from)

    expect(router.currentRoute.value.path).toBe(expected)
  })

  it('renders every per-examination stage inside the guided report builder', () => {
    const router = createAppRouter(createMemoryHistory())
    for (const stage of [
      'findings',
      'report-editor',
      'frame-selector',
      'report-export',
      'finalized'
    ]) {
      const resolved = router.resolve(`/reporting/123/${stage}`)
      expect(resolved.matched.map((record) => record.path)).toEqual([
        '/reporting',
        '/reporting/:patient_examination_id',
        `/reporting/:patient_examination_id/${stage}`
      ])
      expect(resolved.params.patient_examination_id).toBe('123')
    }
  })

  it('opens the package-channel guide with links to terminology settings and reporting', async () => {
    const router = createAppRouter(createMemoryHistory())
    await router.push('/paketkanaele')
    expect(router.currentRoute.value.name).toBe('Externe Paketkanäle')

    const guide = mount(PackageChannelsPage, { global: { plugins: [router] } })
    expect(guide.get('h1').text()).toBe('Externe Paketkanäle')
    expect(guide.text()).toContain('lx-dtypes-kb-registry install-channel')
    expect(guide.get('a[href="/einstellungen#terminologie"]').text()).toContain('Terminologie')
    expect(guide.get('a[href="/reporting"]').text()).toBe('Reporting')
    guide.unmount()
  })

  it('rejects repeated patient-examination route parameters instead of joining them', async () => {
    const router = createAppRouter(createMemoryHistory())
    await router.push('/reporting')
    const route = router
      .getRoutes()
      .find(
        (candidate) => candidate.path === '/reporting/:patient_examination_id/template-requirements'
      )

    if (!route || typeof route.redirect !== 'function') {
      throw new Error('Expected the legacy template-requirements redirect route')
    }

    const resolved = router.resolve('/reporting/123/template-requirements')
    expect(
      route.redirect(
        {
          ...resolved,
          params: { patient_examination_id: ['123', '456'] }
        },
        router.currentRoute.value
      )
    ).toBe('/reporting')
  })

  it('keeps navigation within the same reporting draft without flushing', async () => {
    const router = createAppRouter(createMemoryHistory())
    const flow = createDirtyDraft(123)
    const flushSpy = vi.spyOn(flow, 'flushDraftAutosave')
    await router.push('/reporting/123/findings')
    flushSpy.mockClear()

    await router.push('/reporting/123/report-editor')

    expect(router.currentRoute.value.path).toBe('/reporting/123/report-editor')
    expect(flushSpy).not.toHaveBeenCalled()
  })

  it('flushes a dirty draft before leaving its reporting context', async () => {
    const router = createAppRouter(createMemoryHistory())
    const flow = createDirtyDraft(123)
    await router.push('/reporting/123/findings')

    await router.push('/reporting')

    expect(savePatientExaminationDraft).toHaveBeenCalledTimes(1)
    expect(flow.hasUnpersistedDraftChanges).toBe(false)
    expect(router.currentRoute.value.path).toBe('/reporting')
  })

  it('keeps the worklist open when switching examinations would lose a dirty draft', async () => {
    const router = createAppRouter(createMemoryHistory())
    await router.push('/reporting')
    const flow = createDirtyDraft(123)
    vi.mocked(savePatientExaminationDraft).mockRejectedValueOnce(new Error('storage unavailable'))

    await router.push('/reporting/456/findings')

    expect(router.currentRoute.value.path).toBe('/reporting')
    expect(flow.hasUnpersistedDraftChanges).toBe(true)

    await router.push('/reporting/456/findings')

    expect(router.currentRoute.value.path).toBe('/reporting/456/findings')
    expect(flow.hasUnpersistedDraftChanges).toBe(false)
  })

  it('does not flush while final report persistence is active', async () => {
    const router = createAppRouter(createMemoryHistory())
    const flow = createDirtyDraft(123)
    flow.setSavingFinalReport(true)
    await router.push('/reporting/123/report-editor')

    await router.push('/reporting/123/finalized')
    await vi.advanceTimersByTimeAsync(1500)

    expect(savePatientExaminationDraft).not.toHaveBeenCalled()
    expect(router.currentRoute.value.path).toBe('/reporting/123/finalized')
  })

  it.each(['/reporting', '/reporting/456/findings', '/paketkanaele'])(
    'keeps the active examination until signing finishes before switching to %s',
    async (destination) => {
      const router = createAppRouter(createMemoryHistory())
      const flow = createDirtyDraft(123)
      await router.push('/reporting/123/report-editor')
      flow.setSavingFinalReport(true)

      await router.push(destination)

      expect(router.currentRoute.value.path).toBe('/reporting/123/report-editor')
      expect(useToastStore().toasts[0]?.status).toBe('warning')
      expect(savePatientExaminationDraft).not.toHaveBeenCalled()

      flow.setSavingFinalReport(false)
      await router.push(destination)
      expect(router.currentRoute.value.path).toBe(destination)
    }
  )

  it('cancels navigation and reports an error when draft persistence fails', async () => {
    const router = createAppRouter(createMemoryHistory())
    createDirtyDraft(123)
    const toast = useToastStore()
    vi.mocked(savePatientExaminationDraft).mockRejectedValueOnce(new Error('storage unavailable'))
    await router.push('/reporting/123/findings')

    await router.push('/reporting')

    expect(router.currentRoute.value.path).toBe('/reporting/123/findings')
    expect(toast.toasts).toEqual([
      expect.objectContaining({
        status: 'error',
        text: 'Der Reporting-Entwurf konnte vor dem Verlassen nicht gespeichert werden.'
      })
    ])
  })
})
