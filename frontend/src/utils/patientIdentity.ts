type PatientIdentity = {
  id?: number | null
  isRealPerson?: boolean
  firstName?: string | null
  lastName?: string | null
  pseudonymFirstName?: string | null
  pseudonymLastName?: string | null
}

function joined_name(first?: string | null, last?: string | null): string {
  return [first?.trim(), last?.trim()].filter(Boolean).join(' ')
}

function legacy_pseudonym(patient: PatientIdentity): string {
  const first = patient.pseudonymFirstName?.trim()
  const last = patient.pseudonymLastName?.trim()
  return first && last ? `${first} ${last}` : ''
}

/** Present persisted identity only; matching and pseudonym creation belong to the backend. */
export function patient_display_name(patient?: PatientIdentity | null): string {
  if (!patient) return 'Nicht zugeordnet'
  const name = patient.isRealPerson === true ? '' : joined_name(patient.firstName, patient.lastName)
  return (
    name ||
    legacy_pseudonym(patient) ||
    (patient.id ? `Patient #${String(patient.id)}` : 'Nicht zugeordnet')
  )
}

const media_kinds: Record<string, string> = {
  video: 'video',
  pdf: 'report',
  full_report: 'full-report',
  text_report: 'text-report'
}

/** Callers supply the safe display filename from the media API, never a storage path. */
export function media_file_name(
  filename: string | null | undefined,
  media_type: string,
  id: number
): string {
  const label = filename?.trim() || ''
  if (/[\\/]/.test(label)) throw new TypeError('Expected a display filename, not a storage path')
  const canonical = `${media_kinds[media_type] || 'report'}-${String(id)}`
  if (media_type === 'video' && label === `Video ${String(id)}`) return canonical
  if (media_type === 'pdf' && label === `${canonical}.pdf`) return canonical
  return label || canonical
}

export function media_document_name(item: {
  id: number
  mediaType: string
  fileName?: string | null
  rawPdfId?: number | null
}): string {
  return media_file_name(
    item.mediaType === 'full_report' ? null : item.fileName,
    item.rawPdfId ? 'pdf' : item.mediaType,
    item.rawPdfId ?? item.id
  )
}
