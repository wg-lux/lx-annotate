import axiosInstance, { r } from '@/api/axiosInstance'

import type { components as EndoregComponents } from '@/types/generated/endoreg-api'
import type { Camelize } from '@/types/api/openapi'

export type AnnotationLabelCatalog = Camelize<
  EndoregComponents['schemas']['StudyAnnotationLabelCatalog']
>
export type AnnotationLabelScope = AnnotationLabelCatalog['scopes'][number]
type CatalogLabel = AnnotationLabelCatalog['labels'][number]
/** Existing task payloads may contain identity only until presentation is loaded. */
export type AnnotationLabel = Pick<CatalogLabel, 'id' | 'name'> &
  Partial<Pick<CatalogLabel, 'displayName' | 'color'>>

export async function fetchAnnotationLabelCatalog(
  studyCohortId: number | null = null
): Promise<AnnotationLabelCatalog> {
  const { data } = await axiosInstance.get<AnnotationLabelCatalog | null>(
    r('media/videos/labels/catalog/'),
    { params: studyCohortId === null ? {} : { study_cohort_id: studyCohortId } }
  )
  if (!data || !Array.isArray(data.labels) || !Array.isArray(data.scopes)) {
    throw new TypeError('Invalid annotation label catalog response')
  }
  return data
}
