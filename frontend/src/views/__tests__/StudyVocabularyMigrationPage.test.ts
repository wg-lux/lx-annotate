import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import StudyVocabularyMigrationPage from '@/views/studies/StudyVocabularyMigrationPage.vue'

const api = vi.hoisted(() => ({
  fetchMigrationPreviews: vi.fn(), fetchStudyReviews: vi.fn(), fetchClinicalReviews: vi.fn(),
  correctEntry: vi.fn(), resolveMigration: vi.fn()
}))
vi.mock('@/api/studyVocabularyMigrationApi', () => api)
vi.mock('@/stores/studyVocabularyStore', () => ({ useStudyVocabularyStore: () => ({ reload: vi.fn() }) }))

const row = {
  group: 'document_type', value: 'old', de: 'Alter Befund', en: 'Old', reason: 'removed',
  studyCount: 6, clinicalCount: 4, crossStudyCount: 3, canApply: true,
  targets: [{ value: 'new', de: 'Neuer Befund', en: 'New' }]
}
const preview = {
  id: 8, cohortId: 7, cohortName: 'Kohorte', sourceNodeKey: 'Hub', revision: '2',
  digest: 'candidate', snapshotDigest: 'snapshot', conflicts: [row], datasets: [{ id: 8, name: 'Kontrollen' }]
}
async function page() {
  const wrapper = mount(StudyVocabularyMigrationPage, { global: { stubs: { RouterLink: true } } })
  await flushPromises()
  return wrapper
}

describe('migration decisions', () => {
  beforeEach(() => {
    api.fetchMigrationPreviews.mockResolvedValue([preview])
    api.fetchStudyReviews.mockResolvedValue([])
    api.fetchClinicalReviews.mockResolvedValue([])
    api.resolveMigration.mockResolvedValue('applied')
  })

  it.each(['per_study', 'in_place', 'replace'])('requires review and explicit %s before mapping', async mode => {
    const wrapper = await page()
    await wrapper.get('[data-test="review"]').trigger('click')
    expect(wrapper.text()).toContain('außerhalb dieser Studie 3')
    expect(wrapper.get('[data-test="affected-datasets"]').text()).toContain('Kontrollen · #8')
    expect(wrapper.find('input:checked').exists()).toBe(false)
    expect(wrapper.get('[value="map"]').attributes('disabled')).toBeDefined()
    await wrapper.get(`[value="${mode}"]`).setValue()
    await wrapper.get('[value="map"]').setValue()
    expect(wrapper.get('[data-test="preview-decisions"]').attributes('disabled')).toBeDefined()
    await wrapper.get('select').setValue('new')
    await wrapper.get('[data-test="preview-decisions"]').trigger('click')
    expect(wrapper.text()).toContain('Zuordnen zu Neuer Befund')
    expect(wrapper.get('[data-test="affected-datasets"]').text()).toContain('Kontrollen · #8')
    const button = wrapper.get('[data-test="apply"]')
    expect(button.attributes('disabled')).toBeDefined()
    await wrapper.get('[data-test="confirm"]').setValue(true)
    if (mode === 'replace') {
      expect(button.attributes('disabled')).toBeDefined()
      await wrapper.get('[data-test="confirm-delete"]').setValue(true)
    }
    expect(api.resolveMigration).not.toHaveBeenCalled()
    await button.trigger('click')
    await flushPromises()
    expect(api.resolveMigration).toHaveBeenCalledWith(preview, [
      { group: row.group, value: 'old', action: 'map', target: 'new' }
    ], mode)
    expect(api.fetchMigrationPreviews).toHaveBeenCalledTimes(2)
  })

  it('can reject a local change and flag all entries for another value; stale reviews cannot be replayed', async () => {
    api.fetchMigrationPreviews.mockResolvedValue([{
      ...preview, conflicts: [{ ...row, canApply: false }, { ...row, value: 'other' }]
    }])
    api.resolveMigration.mockRejectedValueOnce({ isAxiosError: true, response: { status: 409 } })
    const wrapper = await page()
    await wrapper.get('[data-test="review"]').trigger('click')
    await wrapper.get('[value="in_place"]').setValue()
    expect(wrapper.findAll('[value="map"]')).toHaveLength(1)
    await wrapper.get('[name="decision-0"][value="reject"]').setValue()
    await wrapper.get('[name="decision-1"][value="reedit"]').setValue()
    await wrapper.get('[data-test="preview-decisions"]').trigger('click')
    await wrapper.get('[data-test="confirm"]').setValue(true)
    await wrapper.get('[data-test="apply"]').trigger('click')
    await flushPromises()
    expect(api.resolveMigration).toHaveBeenCalledWith(expect.anything(), [
      { group: row.group, value: 'old', action: 'reject' },
      { group: row.group, value: 'other', action: 'reedit' }
    ], 'in_place')
    expect(wrapper.text()).toContain('Stand hat sich geändert')
    expect(wrapper.find('[data-test="review"]').exists()).toBe(false)
  })

  it('requires whole-package rejection if one global conflict is locked', async () => {
    api.resolveMigration.mockResolvedValueOnce('rejected')
    api.fetchMigrationPreviews.mockResolvedValue([{
      ...preview, id: -8, sourceNodeKey: 'terminology', cohortId: null,
      conflicts: [row, { ...row, value: 'locked', canApply: false }]
    }])
    const wrapper = await page()
    await wrapper.get('[data-test="review"]').trigger('click')
    expect(wrapper.find('[value="map"]').exists()).toBe(false)
    expect(wrapper.find('[value="reject"]').exists()).toBe(false)
    await wrapper.get('[data-test="reject-package"]').setValue(true)
    await wrapper.get('[data-test="preview-decisions"]').trigger('click')
    await wrapper.get('[data-test="confirm"]').setValue(true)
    await wrapper.get('[data-test="apply"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Der lokale Stand bleibt unverändert')
    expect(api.resolveMigration).toHaveBeenCalledWith(expect.anything(), [
      { group: row.group, value: 'old', action: 'reject' },
      { group: row.group, value: 'locked', action: 'reject' }
    ], undefined)
  })

  it('directs the user to retry activation after resolving a terminology conflict', async () => {
    api.fetchMigrationPreviews.mockResolvedValueOnce([{
      ...preview, id: -5, sourceNodeKey: 'terminology', cohortId: null
    }])
    const wrapper = await page()
    await wrapper.get('[data-test="review"]').trigger('click')
    await wrapper.get('[value="per_study"]').setValue()
    await wrapper.get('[value="reedit"]').setValue()
    await wrapper.get('[data-test="preview-decisions"]').trigger('click')
    await wrapper.get('[data-test="confirm"]').setValue(true)
    await wrapper.get('[data-test="apply"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Bitte die Aktivierung der Terminologie erneut starten')
  })

  it('keeps authorized clinical corrections available when a separate queue is forbidden', async () => {
    const entry = {
      id: 3, reference: 'Bericht #2', queue: 'clinical', cohortName: 'Studie',
      group: row.group, value: 'old', canApply: true, targets: [{ value: 'new', label: 'Neuer Befund' }]
    }
    api.fetchStudyReviews.mockRejectedValue({ isAxiosError: true, response: { status: 403 } })
    api.fetchClinicalReviews.mockResolvedValueOnce([entry])
    const wrapper = await page()
    expect(wrapper.text()).toContain('Keine Berechtigung')
    await wrapper.get('[data-test="edit"]').trigger('click')
    expect(wrapper.get('[data-test="save-edit"]').attributes('disabled')).toBeDefined()
    await wrapper.get('select').setValue('new')
    expect(api.correctEntry).not.toHaveBeenCalled()
    await wrapper.get('[data-test="save-edit"]').trigger('click')
    await flushPromises()
    expect(api.correctEntry).toHaveBeenCalledWith(entry, 'new')
    expect(wrapper.text()).not.toContain('Bericht #2')
  })
})
