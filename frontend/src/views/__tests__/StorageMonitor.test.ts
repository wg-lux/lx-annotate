import { flushPromises, mount, RouterLinkStub, type VueWrapper } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import StorageMonitor from '../StorageMonitor.vue'
const { fetch_inventory, delete_entry } = vi.hoisted(() => ({
  fetch_inventory: vi.fn(),
  delete_entry: vi.fn()
}))
vi.mock('@/api/storageMonitor', () => ({ fetch_inventory, delete_entry }))
vi.mock('@/components/Anonymizer/OverviewStorageSummary.vue', () => ({
  default: { template: '<div>Speicherplatz</div>' }
}))
const entry = {
  id: 'file:import/report.txt',
  kind: 'artifact',
  name: 'report.txt',
  status: 'ohne Datenbankzuordnung',
  path: 'import/report.txt',
  size: 1024,
  modified: '',
  owners: [],
  details: {},
  token: 'signed',
  blocker: '',
  reaper: '',
  decision: '',
  reason: '',
  reclaimable: null
}
beforeEach(() => {
  vi.resetAllMocks()
  fetch_inventory.mockResolvedValue({
    items: [entry],
    total: 1,
    bytes: 1024,
    states: [entry.status],
    administrator: true
  })
  delete_entry.mockResolvedValue(undefined)
})
function button(wrapper: VueWrapper, text: string) {
  const found = wrapper.findAll('button').find((entry) => entry.text().includes(text))
  if (!found) throw new Error(`Missing button: ${text}`)
  return found
}
function mount_monitor(): VueWrapper {
  return mount(StorageMonitor, { global: { stubs: { RouterLink: RouterLinkStub } } })
}
describe('storage monitor', () => {
  it('links to media workflows and opens the cleanup inventory for review', async () => {
    const wrapper = mount_monitor()
    await flushPromises()
    const guidance = wrapper.get('section[aria-labelledby="storage-next-steps"]')
    expect(
      wrapper.findAllComponents(RouterLinkStub).map((link) => [link.text(), link.props('to')])
    ).toEqual([
      ['Zum Registerexport', '/hub-export'],
      ['Zur Videogrößenreduzierung', '/anonymisierung/uebersicht'],
      ['Zur Anonymisierungsübersicht', '/anonymisierung/uebersicht']
    ])
    expect(guidance.text()).toContain('Nach bestätigter Übertragung lokal entfernen')
    expect(guidance.text()).toContain('Technische Details')
    await wrapper.get('input[placeholder]').setValue('report.txt')
    await wrapper.get('select').setValue('report')
    await button(wrapper, 'Bereinigungseinträge anzeigen').trigger('click')
    expect(fetch_inventory).toHaveBeenLastCalledWith(
      { search: '', kind: 'cleanup', state: '', offset: 0, limit: 100 },
      expect.any(AbortSignal)
    )
    expect(delete_entry).not.toHaveBeenCalled()
    await flushPromises()
    wrapper.unmount()
  })

  it('shows unindexed files and requires explicit confirmation before deletion', async () => {
    const wrapper = mount_monitor()
    await flushPromises()
    expect(wrapper.text()).toContain('ohne Datenbankzuordnung')
    expect(wrapper.text()).toContain('1 KiB')
    await wrapper.get('input[type="checkbox"]').setValue(true)
    await button(wrapper, 'Auswahl löschen').trigger('click')
    expect(delete_entry).not.toHaveBeenCalled()
    expect(wrapper.get('[role="dialog"]').text()).toContain('report.txt')
    await button(wrapper, 'Endgültig löschen').trigger('click')
    await flushPromises()
    expect(delete_entry).toHaveBeenCalledWith('signed')
    expect(wrapper.text()).toContain('1 Löschaktionen erfolgreich')
    wrapper.unmount()
  })
  it('retains visible failure feedback after rejected deletion', async () => {
    delete_entry.mockRejectedValue(new Error('changed'))
    const wrapper = mount_monitor()
    await flushPromises()
    await wrapper.get('input[type="checkbox"]').setValue(true)
    await button(wrapper, 'Auswahl löschen').trigger('click')
    await button(wrapper, 'Endgültig löschen').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Nicht gelöscht: report.txt')
    wrapper.unmount()
  })
  it('does not expose deletion to monitoring-only users', async () => {
    fetch_inventory.mockResolvedValue({
      items: [{ ...entry, token: '' }],
      total: 1,
      bytes: 1024,
      states: [],
      administrator: false
    })
    const wrapper = mount_monitor()
    await flushPromises()
    expect(wrapper.find('input[type="checkbox"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Auswahl löschen')
    wrapper.unmount()
  })
  it('clears stale entries when inventory refresh fails', async () => {
    const wrapper = mount_monitor()
    await flushPromises()
    fetch_inventory.mockRejectedValue(new Error('unavailable'))
    await button(wrapper, 'Aktualisieren').trigger('click')
    await flushPromises()
    expect(wrapper.text()).not.toContain('report.txt')
    expect(wrapper.get('[role="alert"]').text()).toContain('nicht vollständig')
    wrapper.unmount()
  })
  it('shows reaper records and deletes them through the reaper scope', async () => {
    const orphan = {
      ...entry,
      id: 'cleanup:upload_staging_orphan:storage/upload_jobs/api/ab/ab12',
      kind: 'cleanup',
      name: 'ab12',
      status: 'delete',
      path: 'storage/upload_jobs/api/ab/ab12',
      token: 'orphan-signed',
      reaper: 'upload_staging_orphan',
      decision: 'delete',
      reason: 'delete',
      reclaimable: 2048
    }
    const blocked = {
      ...orphan,
      id: 'cleanup:transient_artifact:storage/temp/scratch',
      name: 'scratch',
      status: 'unproven_owner',
      token: '',
      blocker: 'Reaper: unproven_owner',
      reaper: 'transient_artifact',
      decision: 'unproven_owner',
      reason: 'unproven_owner',
      reclaimable: 0
    }
    fetch_inventory.mockResolvedValue({
      items: [orphan, blocked],
      total: 2,
      bytes: 0,
      states: [],
      administrator: true
    })
    const wrapper = mount_monitor()
    await flushPromises()
    expect(wrapper.text()).toContain('Verwaistes Importverzeichnis')
    expect(wrapper.text()).toContain('Freigebbar: 2 KiB')
    expect(wrapper.text()).toContain('Reaper: unproven_owner')
    expect(wrapper.findAll('tbody input[type="checkbox"]')).toHaveLength(1)
    await wrapper.get('tbody input[type="checkbox"]').setValue(true)
    await button(wrapper, 'Auswahl löschen').trigger('click')
    expect(wrapper.get('[role="dialog"]').text()).toContain('über seinen Reaper')
    await button(wrapper, 'Endgültig löschen').trigger('click')
    await flushPromises()
    expect(delete_entry).toHaveBeenCalledWith('orphan-signed')
    wrapper.unmount()
  })
})
