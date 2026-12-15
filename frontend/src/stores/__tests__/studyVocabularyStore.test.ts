import { describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { useStudySelectionStore } from '../studySelectionStore'
import { useStudyVocabularyStore } from '../studyVocabularyStore'

const get = vi.hoisted(() => vi.fn())
vi.mock('@/api/axiosInstance', () => ({ default: { get }, r: (path: string) => path }))

function response(de: string) {
  return {
    data: [
      {
        group: 'gender',
        options: [{ value: 'custom', de, en: 'Custom', selectable: true, aliases: ['x'] }]
      },
      {
        group: 'document_type',
        options: [
          { value: 'referral', de: 'Überweisung', en: 'Referral', selectable: false, aliases: [] }
        ]
      }
    ]
  }
}

describe('study vocabulary', () => {
  it('resolves aliases without making historical report types selectable', async () => {
    get.mockResolvedValueOnce(response('Lokal'))
    const store = useStudyVocabularyStore()
    await store.load()
    expect(store.options('gender')).toEqual([{ value: 'custom', label: 'Lokal' }])
    expect(store.resolve('gender', ' X ')).toBe('custom')
    expect(store.label('gender', 'x', 'en')).toBe('Custom')
    expect(store.label('document_type', 'referral')).toBe('Überweisung')
    expect(store.resolve('document_type', 'referral')).toBe('')
    expect(store.options('document_type')).toEqual([])
  })

  it('discards late results and reloads the baseline after leaving the cohort', async () => {
    const store = useStudyVocabularyStore()
    const selection = useStudySelectionStore()
    let finish!: (value: ReturnType<typeof response>) => void
    get.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    const first = store.load()
    get.mockResolvedValueOnce(response('Studie'))
    selection.select({ id: 21, name: 'Test' })
    await store.load()
    expect(get).toHaveBeenLastCalledWith('media/studies/vocabulary/', { params: { cohort_id: 21 } })
    finish(response('Alt'))
    await first
    expect(store.label('gender', 'x')).toBe('Studie')
    get.mockResolvedValueOnce(response('Geändert'))
    selection.select({ id: 21, name: 'Updated' })
    await nextTick()
    await store.load()
    expect(store.label('gender', 'x')).toBe('Geändert')
    get.mockResolvedValueOnce(response('Standard'))
    selection.select()
    expect(store.ready).toBe(false)
    await store.load()
    expect(store.label('gender', 'x')).toBe('Standard')
  })

  it('rejects invalid responses and permits an explicit retry', async () => {
    get.mockResolvedValueOnce({ data: [{ group: 'gender', options: [{ value: 'broken' }] }] })
    const store = useStudyVocabularyStore()
    await store.load()
    expect(store.error).toBeTruthy()
    expect(store.options('gender')).toEqual([])
    get.mockResolvedValueOnce(response('Wieder da'))
    await store.load()
    expect(store.error).toBe('')
    expect(store.ready).toBe(true)
  })
})
