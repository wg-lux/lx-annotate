import { describe, expect, it } from 'vitest'

import {
  normalizeReportingIndicationOptions,
  normalizeReportingIndicationSelections
} from '../reportingIndicationContract'

describe('reporting indication contract', () => {
  it('reads selected indication and choice IDs from the examination detail response', () => {
    expect(
      normalizeReportingIndicationSelections({
        indications: [
          { examination_indication_id: 7, indication_choice_id: 88 },
          { examinationIndicationId: 8, indicationChoiceId: null }
        ]
      })
    ).toEqual([
      { examinationIndicationId: 7, indicationChoiceId: 88 },
      { examinationIndicationId: 8, indicationChoiceId: null }
    ])
  })

  it('supports older responses and rejects malformed persisted selections', () => {
    expect(normalizeReportingIndicationSelections({})).toEqual([
      { examinationIndicationId: null, indicationChoiceId: null }
    ])
    expect(() => normalizeReportingIndicationSelections({ indications: [{ id: 0 }] })).toThrow(
      'ungültig'
    )
  })

  it('merges indication options and linked choices without creating choice-shaped indications', () => {
    expect(
      normalizeReportingIndicationOptions([
        {
          examination_indications: [{ id: 7, name_de: 'Vorsorge' }],
          indication_choices: [{ id: 88, examination_indication_id: 7, name_de: 'Routine' }]
        },
        {
          indicationOptions: {
            7: { label: 'Vorsorgekoloskopie', choices: [{ id: 89, label: 'Nachsorge' }] }
          }
        }
      ])
    ).toEqual([
      {
        id: 7,
        label: 'Vorsorge',
        choices: [
          { id: 89, label: 'Nachsorge' },
          { id: 88, label: 'Routine' }
        ]
      }
    ])
  })

  it('supports classification-backed and mapping-backed choices', () => {
    expect(
      normalizeReportingIndicationOptions([
        {
          indications: [
            {
              id: 7,
              label: 'Screening',
              classifications: [{ choices: [{ id: 88, label: 'Routine' }] }]
            }
          ],
          indicationChoices: { 7: [{ id: 89, label: 'Kontrolle' }] }
        }
      ])[0]
    ).toMatchObject({
      id: 7,
      choices: [
        { id: 88, label: 'Routine' },
        { id: 89, label: 'Kontrolle' }
      ]
    })
  })

  it('normalizes a bare snake-case indication catalog array with flat classifications', () => {
    const backendCatalog = [
      {
        id: 7,
        name: 'preventive_colonoscopy',
        name_de: 'Vorsorgekoloskopie',
        classifications: [
          {
            id: 88,
            name: 'statutory_screening',
            name_de: 'Gesetzliche Vorsorge'
          },
          {
            id: 89,
            name: 'family_history',
            name_de: 'Positive Familienanamnese'
          }
        ]
      }
    ]

    expect(normalizeReportingIndicationOptions([backendCatalog])).toEqual([
      {
        id: 7,
        label: 'Vorsorgekoloskopie',
        choices: [
          { id: 88, label: 'Gesetzliche Vorsorge' },
          { id: 89, label: 'Positive Familienanamnese' }
        ]
      }
    ])
  })

  it('keeps nested classification choice payloads compatible', () => {
    expect(
      normalizeReportingIndicationOptions([
        [
          {
            id: 7,
            name_de: 'Vorsorgekoloskopie',
            classifications: [
              {
                id: 500,
                name_de: 'Klassifikation',
                classification_choices: [{ id: 88, name: 'routine', name_de: 'Regelvorsorge' }]
              }
            ]
          }
        ]
      ])
    ).toEqual([
      {
        id: 7,
        label: 'Vorsorgekoloskopie',
        choices: [{ id: 88, label: 'Regelvorsorge' }]
      }
    ])
  })

  it('prefers canonical German labels over stable semantic names', () => {
    expect(
      normalizeReportingIndicationOptions([
        {
          examinationIndications: [
            {
              id: 7,
              name: 'screening_colonoscopy',
              nameDe: 'Vorsorgekoloskopie',
              indicationChoices: [{ id: 88, name: 'routine_screening', name_de: 'Regelvorsorge' }]
            }
          ]
        }
      ])
    ).toEqual([
      {
        id: 7,
        label: 'Vorsorgekoloskopie',
        choices: [{ id: 88, label: 'Regelvorsorge' }]
      }
    ])
  })

  it('does not expose numerical identifiers as selectable clinical labels', () => {
    expect(
      normalizeReportingIndicationOptions([
        {
          indications: [7, { id: 8 }],
          indication_choices: [{ id: 88, examination_indication_id: 8 }]
        }
      ])
    ).toEqual([])
  })
})
