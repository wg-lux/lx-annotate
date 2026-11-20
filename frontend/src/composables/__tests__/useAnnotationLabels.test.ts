import { describe, expect, it } from 'vitest'
import { useAnnotationLabels } from '../useAnnotationLabels'
import type { AnnotationLabelCatalog } from '@/api/annotationLabelsApi'

const catalog: AnnotationLabelCatalog = {
  studyCohortId: 7,
  locked: true,
  labels: [
    { id: 80, name: 'water_jet', displayName: 'Water jet', color: '#123456' },
    { id: 90, name: 'polyp', displayName: 'Lesion', color: null }
  ],
  scopes: [{ name: 'expert', displayName: 'Expert', labels: ['polyp'] }]
}

describe('annotation label presentation', () => {
  it('preserves task identities including duplicate names while applying configured order and display', () => {
    const labels = useAnnotationLabels()
    labels.applyCatalog(catalog)
    const task = [
      { id: 1, name: 'polyp' },
      { id: 2, name: 'water_jet' },
      { id: 3, name: 'polyp' }
    ]
    expect(labels.presentLabels(task).map((label) => label.id)).toEqual([2, 1, 3])
    expect(labels.presentLabels(task)[0]).toMatchObject({
      id: 2,
      name: 'water_jet',
      displayName: 'Water jet',
      color: '#123456'
    })
    expect(task[1]).toEqual({ id: 2, name: 'water_jet' })
    labels.scope.value = 'expert'
    expect(labels.presentLabels(task).map((label) => label.id)).toEqual([1, 3])
    expect(labels.catalog.value?.labels).toHaveLength(2)
  })

  it('honors empty allowed lists and restores original labels when optional study is cleared', () => {
    const labels = useAnnotationLabels()
    const task = [{ id: 1, name: 'polyp' }]
    labels.applyCatalog({ ...catalog, labels: [] })
    expect(labels.presentLabels(task)).toEqual([])
    labels.applyCatalog(null)
    expect(labels.presentLabels(task)).toEqual(task)
    expect(labels.studyCohortId.value).toBeNull()
  })

  it('reloads display metadata without mutating annotation selections', () => {
    const labels = useAnnotationLabels()
    const selectedIds = [3]
    const task = [{ id: 3, name: 'polyp' }]
    labels.applyCatalog(catalog)
    labels.applyCatalog({
      ...catalog,
      labels: [{ id: 90, name: 'polyp', displayName: 'Updated', color: null }]
    })
    expect(labels.presentLabels(task)[0]).toMatchObject({ id: 3, displayName: 'Updated' })
    expect(selectedIds).toEqual([3])
  })
})
