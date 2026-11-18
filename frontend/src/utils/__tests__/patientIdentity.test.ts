import { describe, expect, it } from 'vitest'
import { media_file_name, patient_display_name } from '../patientIdentity'

describe('persisted patient and media labels', () => {
  it('keeps canonical pseudonyms ahead of stale legacy aliases', () => {
    expect(
      patient_display_name({
        id: 7,
        firstName: ' Ada ',
        lastName: ' Beispiel ',
        pseudonymFirstName: 'Old',
        pseudonymLastName: 'Alias',
        isRealPerson: false
      })
    ).toBe('Ada Beispiel')
  })
  it('does not expose explicitly real-person names as a pseudonym', () => {
    expect(
      patient_display_name({ id: 7, firstName: 'Private', lastName: 'Name', isRealPerson: true })
    ).toBe('Patient #7')
    expect(
      patient_display_name({
        id: 7,
        firstName: 'Private',
        lastName: 'Name',
        isRealPerson: true,
        pseudonymFirstName: 'Ada',
        pseudonymLastName: 'Beispiel'
      })
    ).toBe('Ada Beispiel')
  })
  it('never mixes partial legacy pseudonyms with canonical name parts', () => {
    expect(patient_display_name({ id: 7, pseudonymFirstName: 'Partial' })).toBe('Patient #7')
    expect(patient_display_name()).toBe('Nicht zugeordnet')
  })
  it.each([
    ['report-7.pdf', 'pdf', 7, 'report-7'],
    ['report-7', 'pdf', 7, 'report-7'],
    ['video-7', 'video', 7, 'video-7'],
    ['Video 7', 'video', 7, 'video-7'],
    [null, 'pdf', 7, 'report-7'],
    [null, 'video', 7, 'video-7'],
    [null, 'full_report', 7, 'full-report-7'],
    [null, 'text_report', 7, 'text-report-7'],
    [' safe-title.pdf ', 'pdf', 7, 'safe-title.pdf']
  ] as const)('presents %s consistently', (filename, kind, id, expected) => {
    expect(media_file_name(filename, kind, id)).toBe(expected)
  })
  it.each(['/storage/private.mp4', 'C:\\storage\\private.pdf'])(
    'rejects a storage path instead of presenting it',
    (filename) => {
      expect(() => media_file_name(filename, 'video', 7)).toThrow('display filename')
    }
  )
})
