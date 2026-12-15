import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import type { ReportTemplateRuntimeValidationResult } from '@/types/reportTemplate'

import ReportTemplateValidationPanel from '../ReportTemplateValidationPanel.vue'

function buildRuntimeResult(): ReportTemplateRuntimeValidationResult {
  return {
    templateName: 'upper_gi_polyp_template',
    ok: false,
    evaluatedFindingsCount: 1,
    issues: [
      {
        code: 'missing_data_requirement',
        level: 'warning',
        message:
          'Validator size_mm_unit_when_large cannot evaluate its condition because required source data is missing: size_mm.',
        validatorName: 'size_mm_unit_when_large',
        validatorKind: 'unit_validator',
        details: {
          occurrenceIndex: 0,
          missingConditionClassifications: ['size_mm']
        }
      },
      {
        code: 'missing_required_intervention',
        level: 'error',
        message:
          "Validator biopsy_required_when_large requires intervention 'biopsy' when condition is met.",
        validatorName: 'biopsy_required_when_large',
        validatorKind: 'intervention_validator'
      }
    ],
    classificationValidators: [
      {
        name: 'lst_required_when_large',
        ok: false,
        operator: 'condition',
        finding: 'esophagus_polyp',
        classification: 'lst',
        precedence: 'required',
        matchedOccurrences: 1,
        triggeredOccurrences: 1,
        hint: {},
        issues: []
      }
    ],
    interventionValidators: [
      {
        name: 'biopsy_required_when_large',
        ok: false,
        operator: 'condition',
        finding: 'esophagus_polyp',
        intervention: 'biopsy',
        precedence: 'required',
        matchedOccurrences: 1,
        triggeredOccurrences: 1,
        hint: {},
        issues: []
      }
    ],
    findingsValidators: [
      {
        name: 'polyp_has_lst_if_large',
        ok: false,
        operator: 'condition',
        finding: 'esophagus_polyp',
        matchedOccurrences: 1,
        triggeredOccurrences: 1,
        missingRequiredClassifications: ['lst'],
        issues: []
      }
    ],
    examinationValidators: [
      {
        name: 'minimum_polyp_documentation',
        ok: false,
        findingValidatorStatus: [{ name: 'polyp_has_lst_if_large', ok: false }],
        examinationValidatorStatus: [],
        issues: []
      }
    ],
    unitValidators: [
      {
        name: 'size_mm_unit_when_large',
        ok: false,
        operator: 'condition',
        finding: 'esophagus_polyp',
        classification: 'size_mm',
        unit: 'mm',
        precedence: 'required',
        matchedOccurrences: 1,
        triggeredOccurrences: 0,
        hint: {},
        issues: []
      }
    ]
  }
}

describe('ReportTemplateValidationPanel', () => {
  it('renders runtime validation categories and separates pending data issues', () => {
    const wrapper = mount(ReportTemplateValidationPanel, {
      props: {
        result: buildRuntimeResult(),
        findingAnchors: {
          esophagus_polyp: 'finding-esophagus_polyp'
        }
      }
    })

    const text = wrapper.text()
    expect(text).toContain('1 Befund(e) bewertet')
    expect(text).toContain('Klassifikationsregeln')
    expect(text).toContain('Interventionsregeln')
    expect(text).toContain('Befundregeln')
    expect(text).toContain('Untersuchungsregeln')
    expect(text).toContain('Einheitenregeln')
    expect(text).toContain('Ausstehende Daten')
    expect(text).toContain('1 Pflichtangabe(n) fehlen noch')
    expect(text).toContain('1 Vorlagenregel(n) benötigen Ihre Aufmerksamkeit')
    expect(text).toContain('Nachzutragen: size_mm')
    expect(text).not.toContain('missing_required_intervention')
    expect(text).toContain('zum Befund')
    expect(text).not.toContain('missing_data_requirement')
    expect(wrapper.find('a[href="#finding-esophagus_polyp"]').exists()).toBe(true)
    expect(
      wrapper.get('[data-testid="validation-technical-details"]').attributes('open')
    ).toBeUndefined()
  })
  it('uses readable concept labels and keeps rule identifiers out of headings', () => {
    const result = buildRuntimeResult()
    result.issues = []
    const wrapper = mount(ReportTemplateValidationPanel, {
      props: {
        result,
        displayLabels: {
          esophagus_polyp: 'Ösophaguspolyp',
          size_mm: 'Größe',
          lst: 'Wuchsform',
          biopsy: 'Biopsie'
        }
      }
    })
    expect(wrapper.text()).toContain('Ösophaguspolyp')
    expect(wrapper.text()).toContain('Biopsie')
    expect(wrapper.text()).toContain('Fehlende Pflicht-Klassifikationen: Wuchsform')
    for (const name of [
      'esophagus_polyp',
      'size_mm',
      'biopsy_required_when_large',
      'minimum_polyp_documentation',
      'polyp_has_lst_if_large'
    ]) {
      expect(wrapper.text()).not.toContain(name)
    }
  })
  it('shows the localised backend message instead of composing text from identifiers', () => {
    const result = buildRuntimeResult()
    result.issues = [
      {
        code: 'missing_data_requirement',
        level: 'warning',
        message: 'Für „Ösophaguspolyp“ fehlt die Angabe „Größe“.',
        validatorName: 'size_mm_unit_when_large',
        validatorKind: 'unit_validator',
        details: { missingConditionClassifications: ['size_mm'] }
      },
      {
        code: 'missing_required_intervention',
        level: 'error',
        message: 'Für „Ösophaguspolyp“ ist die Intervention „Biopsie“ erforderlich.',
        validatorName: 'biopsy_required_when_large',
        validatorKind: 'intervention_validator'
      }
    ]
    const wrapper = mount(ReportTemplateValidationPanel, {
      props: {
        result,
        displayLabels: { esophagus_polyp: 'Ösophaguspolyp', size_mm: 'Größe', biopsy: 'Biopsie' }
      }
    })
    const text = wrapper.text()
    expect(text).toContain('Für „Ösophaguspolyp“ fehlt die Angabe „Größe“.')
    expect(text).toContain('Für „Ösophaguspolyp“ ist die Intervention „Biopsie“ erforderlich.')
    expect(text).toContain('Nachzutragen: Größe')
    expect(text).toContain('Interventionsregel: Ösophaguspolyp')
    expect(text).not.toContain('Interventionsregel: Interventionsregel')
    for (const name of ['size_mm', 'biopsy_required_when_large', 'esophagus_polyp']) {
      expect(text).not.toContain(name)
    }
  })
})
