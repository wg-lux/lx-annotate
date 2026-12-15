import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RecoveryRun } from '@/api/mediaRecoveryApi'
import { useAuthKcStore } from '@/stores/auth_kc'
import MediaRecoveryPage from '../MediaRecoveryPage.vue'

const api = vi.hoisted(() => ({
  listRuns: vi.fn(),
  getRun: vi.fn(),
  startRun: vi.fn(),
  saveDecisions: vi.fn(),
  applyRun: vi.fn(),
  cancelRun: vi.fn(),
  localVideoDeletionLabel: vi.fn()
}))

vi.mock('@/api/mediaRecoveryApi', () => ({ mediaRecoveryApi: api }))
vi.mock('vue-router', () => ({ useRoute: () => ({ query: {} }) }))

const run: RecoveryRun = {
  id: 'a82b8985-4afa-4ab9-8a7b-62887f851eac',
  status: 'awaiting_decision',
  stateVersion: 4,
  planDigest: 'a'.repeat(64),
  createdAt: '2026-12-02T09:00:00Z',
  updatedAt: '2026-12-02T09:00:00Z',
  items: [
    {
      id: '07acf417-4189-47c7-81c7-b68d42ce3819',
      videoId: 58,
      finding: 'erased_identity_no_raw',
      options: [
        {
          action: 'delete_record',
          consequences: ['record_and_files_deleted', 'not_reversible']
        }
      ],
      evidence: {},
      status: 'planned',
      decision: null
    }
  ]
}

function mountPage() {
  return mount(MediaRecoveryPage, { global: { stubs: { RouterLink: RouterLinkStub } } })
}

async function openDeleteReview(wrapper: ReturnType<typeof mountPage>) {
  await flushPromises()
  await wrapper.get('li button').trigger('click')
  await flushPromises()
  await wrapper.get('select').setValue('delete_record')
  const review = wrapper
    .findAll('button')
    .find((button) => button.text() === 'Maßnahmen prüfen und anwenden')
  if (!review) throw new Error('Review button is unavailable')
  await review.trigger('click')
  await flushPromises()
  return wrapper.get('[role="dialog"]')
}

beforeEach(() => {
  useAuthKcStore().roles = ['maintenance:write']
  api.listRuns.mockResolvedValue([run])
  api.getRun.mockResolvedValue(run)
  api.saveDecisions.mockResolvedValue({ ...run, stateVersion: run.stateVersion + 1 })
  api.localVideoDeletionLabel.mockResolvedValue('lokaler-originalname.mp4')
})

describe('media recovery', () => {
  it('only confirms offered actions and keeps the original filename out of mutation payloads', async () => {
    const wrapper = mountPage()
    const confirmation = await openDeleteReview(wrapper)

    expect(api.applyRun).not.toHaveBeenCalled()
    expect(api.localVideoDeletionLabel).toHaveBeenCalledWith(58, undefined, expect.any(AbortSignal))
    expect(confirmation.text()).toContain('lokaler-originalname.mp4')
    expect(confirmation.text()).toContain(
      'Datensatz und alle zugehörigen Dateien werden endgültig gelöscht.'
    )
    await confirmation.get('button.btn-warning').trigger('click')
    await flushPromises()
    expect(api.saveDecisions).toHaveBeenCalledWith(run.id, run.stateVersion, [
      { item_id: run.items[0].id, action: 'delete_record' }
    ])
    expect(api.applyRun).toHaveBeenCalledWith(run.id, run.planDigest, run.stateVersion + 1)
    wrapper.unmount()
  })

  it('reloads a stale decision without applying a different review version', async () => {
    api.saveDecisions.mockRejectedValueOnce({ isAxiosError: true, response: { status: 409 } })
    const wrapper = mountPage()
    const confirmation = await openDeleteReview(wrapper)
    await confirmation.get('button.btn-warning').trigger('click')
    await flushPromises()
    expect(api.applyRun).not.toHaveBeenCalled()
    expect(api.getRun).toHaveBeenCalledTimes(2)
    expect(wrapper.get('[role="alert"]').text()).toContain('hat sich geändert')
    wrapper.unmount()
  })

  it('permits a read-only maintainer to list runs without mutation controls', async () => {
    useAuthKcStore().roles = ['maintenance:read']
    const wrapper = mountPage()
    await flushPromises()
    expect(api.listRuns).toHaveBeenCalled()
    expect(wrapper.find('form').exists()).toBe(false)
    wrapper.unmount()
  })

  it('replans only the video whose evidence drifted', async () => {
    const previous: RecoveryRun = {
      ...run,
      status: 'completed_with_blocks',
      items: [{ ...run.items[0], status: 'drifted' }]
    }
    api.getRun.mockResolvedValue(previous)
    api.startRun.mockResolvedValue({ ...run, id: 'new-run', status: 'planning_queued' })
    const wrapper = mountPage()
    await flushPromises()
    await wrapper.get('li button').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-test="recovery-handoff"]').text()).toContain(
      'hat sich seit der Prüfung geändert'
    )
    await wrapper.get('article button').trigger('click')
    await flushPromises()
    expect(api.startRun).toHaveBeenCalledWith([58])
    expect(api.applyRun).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('explains unsafe inventory without offering a storage mutation', async () => {
    api.getRun.mockResolvedValue({
      ...run,
      items: [
        {
          ...run.items[0],
          finding: 'inventory_unsafe_unknown',
          options: [],
          evidence: { blocker: 'source_symlink' }
        }
      ]
    })
    const wrapper = mountPage()
    await flushPromises()
    await wrapper.get('li button').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('symbolische Verknüpfung')
    expect(wrapper.get('[data-test="recovery-handoff"] a').attributes('href')).toContain(
      '#phase-1-preserve-and-inspect'
    )
    expect(wrapper.find('select').exists()).toBe(false)
    expect(api.applyRun).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})
