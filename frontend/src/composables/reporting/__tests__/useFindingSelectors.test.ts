import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { normalizeFinding } from '@/api/findings.contract'
import { findingsApi } from '@/api/findingsApi'
import { useFindingSelectors } from '../useFindingSelectors'

const row = normalizeFinding({
  id: 1,
  name: 'Polyp',
  classifications: [],
  locationClassifications: [],
  morphologyClassifications: []
})
const context = { moduleName: 'endoreg_reference', moduleVersion: '2.0.0', patientExaminationId: 1 }
const next = { ...context, patientExaminationId: 2 }

describe('finding catalogue scope', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('clears previous entries on a failed case switch and allows retry', async () => {
    const fetch = vi.spyOn(findingsApi, 'getExaminationFindings')
      .mockResolvedValueOnce([row])
      .mockRejectedValueOnce(new Error('Unavailable'))
      .mockResolvedValueOnce([])
    const selectors = useFindingSelectors()
    await selectors.ensureCatalogLoaded(3, context)
    expect(selectors.getFindingById(1)).toEqual(row)
    expect(useFindingSelectors().catalogFindings.value).toEqual([])
    await expect(selectors.ensureCatalogLoaded(3, next)).rejects.toThrow('Unavailable')
    expect(selectors.catalogFindings.value).toEqual([])
    expect(selectors.getFindingById(1)).toBeUndefined()
    await selectors.ensureCatalogLoaded(3, next)
    await selectors.ensureCatalogLoaded(3, next)
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it('ignores a late response from the previous case', async () => {
    let finish!: (rows: (typeof row)[]) => void
    const pending = new Promise<(typeof row)[]>((resolve) => {
      finish = resolve
    })
    vi.spyOn(findingsApi, 'getExaminationFindings')
      .mockReturnValueOnce(pending)
      .mockResolvedValueOnce([])
    const selectors = useFindingSelectors()
    const first = selectors.ensureCatalogLoaded(3, context)
    await selectors.ensureCatalogLoaded(3, next)
    finish([row])
    await expect(first).resolves.toEqual([])
    expect(selectors.catalogFindings.value).toEqual([])
    expect(selectors.loading.value).toBe(false)
  })
})
