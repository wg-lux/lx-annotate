import {
  comparatorOptions,
  conditionLanguage,
  isMembership,
  isNumeric
} from '../reportConditionText'
import { mount } from '@vue/test-utils'
import { toRaw } from 'vue'
import { describe, expect, it } from 'vitest'
import type {
  ReportTemplateBuilderFinding,
  ReportTemplateBuilderSection
} from '@/api/reportTemplateBuilderApi'
import ReportTemplateSectionsEditor from '../ReportTemplateSectionsEditor.vue'
import ReportTemplateFindingEditor from '../ReportTemplateFindingEditor.vue'

function section(id: string): ReportTemplateBuilderSection {
  return { id, sectionType: 'patient_info', name: id, description: '', fields: [], findings: [] }
}

function finding(): ReportTemplateBuilderFinding {
  return {
    finding: 'polyp',
    required: false,
    multipleAllowed: false,
    classifications: [],
    validator: {
      enabled: true,
      name: 'rule',
      operator: 'condition',
      condition: {
        classification: 'size',
        comparator: 'eq',
        value: '5',
        thenRequires: ['size']
      }
    }
  }
}

function required<T>(value: T | undefined): T {
  if (value === undefined) {
    throw new Error('Expected editor control or emitted update')
  }
  return value
}

const options = [
  { name: 'size', label: 'Größe' },
  { name: 'location', label: 'Lokalisation' }
]

describe('Report template draft editor boundary', () => {
  it('emits reordered sections without mutating parent order or section identity', async () => {
    const sections = [section('first'), section('second')]
    const wrapper = mount(ReportTemplateSectionsEditor, {
      props: { modelValue: sections, findingOptions: [], classificationOptions: options }
    })
    await required(wrapper.findAll('button').find((button) => button.text() === 'Runter')).trigger(
      'click'
    )
    const next = required(
      wrapper.emitted<[ReportTemplateBuilderSection[]]>('update:modelValue')
    )[0][0]
    expect(sections.map((entry) => entry.id)).toEqual(['first', 'second'])
    expect(next).toEqual([sections[1], sections[0]])
    expect(toRaw(next[0])).toBe(sections[1])
    await wrapper.setProps({ modelValue: next })
    expect(wrapper.find('strong').text()).toBe('second')
  })

  it('offers the examination indication field in the patient information preset', async () => {
    const wrapper = mount(ReportTemplateSectionsEditor, {
      props: { modelValue: [], findingOptions: [], classificationOptions: options }
    })
    await wrapper.find('select').setValue('patient_info')
    await required(
      wrapper.findAll('button').find((button) => button.text() === 'Sektion hinzufügen')
    ).trigger('click')
    const next = required(
      wrapper.emitted<[ReportTemplateBuilderSection[]]>('update:modelValue')
    )[0][0]
    expect(next[0].fields).toContainEqual({
      key: 'indication',
      label: 'Indikation',
      source: 'patient_examination',
      required: false
    })
  })

  it('adds the medication section once as a reference to the shared section', async () => {
    const wrapper = mount(ReportTemplateSectionsEditor, {
      props: { modelValue: [], findingOptions: [], classificationOptions: options }
    })
    await wrapper.find('select').setValue('medications')
    await required(
      wrapper.findAll('button').find((button) => button.text() === 'Sektion hinzufügen')
    ).trigger('click')
    const next = required(
      wrapper.emitted<[ReportTemplateBuilderSection[]]>('update:modelValue')
    )[0][0]
    expect(next[0]).toMatchObject({
      sectionType: 'medications',
      name: 'report_medications',
      fields: [],
      findings: []
    })
    await wrapper.setProps({ modelValue: next })
    expect(wrapper.find('option[value="medications"]').exists()).toBe(false)
  })

  it('emits field edits without changing the supplied section draft', async () => {
    const original = section('patient')
    const wrapper = mount(ReportTemplateSectionsEditor, {
      props: { modelValue: [original], findingOptions: [], classificationOptions: options }
    })
    await wrapper.find('input').setValue('Renamed')
    const next = required(
      wrapper.emitted<[ReportTemplateBuilderSection[]]>('update:modelValue')
    )[0][0]
    expect(original.name).toBe('patient')
    expect(next[0]).toEqual({ ...original, name: 'Renamed' })
    expect(next[0].id).toBe(original.id)
  })

  it('updates nested condition requirements immutably and rejects duplicates', async () => {
    const original = finding()
    original.classifications = [{ classification: 'size', required: true }]
    const wrapper = mount(ReportTemplateFindingEditor, {
      props: {
        modelValue: original,
        findingOptions: [{ name: 'polyp', label: 'Polyp' }],
        classificationOptions: options
      }
    })
    const requirementSelect = required(wrapper.findAll('select').at(-1))
    expect(wrapper.get('[data-concept-kind="finding"]').text()).toContain('Befund')
    expect(wrapper.get('[data-concept-kind="classification"]').text()).toContain('Klassifikation')
    await requirementSelect.setValue('size')
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    await requirementSelect.setValue('location')
    const next = required(
      wrapper.emitted<[ReportTemplateBuilderFinding]>('update:modelValue')
    )[0][0]
    expect(original.validator.condition.thenRequires).toEqual(['size'])
    expect(next.validator.condition.thenRequires).toEqual(['size', 'location'])
    expect(next.validator.name).toBe('rule')
    expect(next.finding).toBe('polyp')
    await wrapper.setProps({ modelValue: next })
    expect(wrapper.findAll('.badge').map((badge) => badge.text())).toEqual([
      'Größe ×',
      'Lokalisation ×'
    ])
    await wrapper.get('[aria-label="Lokalisation aus Anforderungen entfernen"]').trigger('click')
    expect(
      wrapper.emitted<[ReportTemplateBuilderFinding]>('update:modelValue')?.at(-1)?.[0].validator
        .condition.thenRequires
    ).toEqual(['size'])
    await required(
      wrapper.findAll('button').find((button) => button.text() === 'Entfernen')
    ).trigger('click')
    expect(wrapper.emitted('remove')).toHaveLength(1)
  })

  it('constructs membership conditions as a list of choice identifiers', async () => {
    const original = finding()
    original.validator.condition.comparator = 'in'
    const wrapper = mount(ReportTemplateFindingEditor, {
      props: {
        modelValue: original,
        findingOptions: [],
        classificationOptions: options
      }
    })
    await wrapper.get('[data-testid="validator-values"]').setValue('snare_hot\nsnare_both')
    expect(
      wrapper.emitted<[ReportTemplateBuilderFinding]>('update:modelValue')?.at(-1)?.[0].validator
        .condition.values
    ).toEqual(['snare_hot', 'snare_both'])
    expect(original.validator.condition.values).toBeUndefined()
  })
})

describe('Conditional rule text', () => {
  const localized = [
    { ...options[0], englishLabel: 'Polyp size' },
    { ...options[1], englishLabel: 'Location' }
  ]
  it.each(['de', 'en'] as const)(
    'round trips every %s comparison and ordered requirements',
    (language) => {
      const { format, parse } = conditionLanguage(language, localized)
      for (const comparator of comparatorOptions) {
        const condition = {
          classification: 'size',
          comparator,
          value: isNumeric(comparator) ? -1.25 : isMembership(comparator) ? '' : '005',
          ...(isMembership(comparator) && { values: ['A "quoted" value', 'and oder', '1'] }),
          thenRequires: ['location', 'size']
        }
        expect(parse(format(condition))).toEqual(condition)
      }
    }
  )

  it('translates coded values within their classification and rejects unknown codes', () => {
    const terms = [
      {
        name: 'side',
        label: 'Seite',
        englishLabel: 'Side',
        choices: [
          { name: 'L', label: 'Links', englishLabel: 'Left' },
          { name: 'R', label: 'Rechts', englishLabel: 'Right' }
        ]
      },
      ...localized
    ]
    const de = conditionLanguage('de', terms)
    const en = conditionLanguage('en', terms)
    const rule = de.parse('Wenn Seite einer der Werte Links oder Rechts ist, dann verlange Größe')
    expect(rule?.values).toEqual(['L', 'R'])
    const sentence = en.format(required(rule ?? undefined))
    expect(sentence).toBe('If "Side" is one of "Left" or "Right" then require "Polyp size".')
    expect(en.parse(sentence)).toEqual(rule)
    expect(en.parse('If Side is equal to Unknown then require size')).toBeNull()
  })

  it('uses identifiers for ambiguous labels and rejects ambiguous input', () => {
    const { parse, format } = conditionLanguage(
      'de',
      options.map((option) => ({ ...option, label: 'Merkmal' }))
    )
    expect(parse('Wenn Merkmal gleich 5 ist, dann verlange size')).toBeNull()
    expect(parse(format(finding().validator.condition))).toEqual(finding().validator.condition)
  })

  it.each([
    'Then require location if size is equal to 5',
    'Si size est égal à 5 alors exiger location',
    'If size ist gleich 5 then require location',
    'If size is greater than 1e999 then require location',
    'If size is less than five then require location',
    'If size is one of "" then require location',
    'If unknown is equal to 5 then require location',
    'If size is equal to 5 then require location and location',
    'If size is equal to 5 then require location extra',
    'If size is equal to 5 then require'
  ])('rejects %s', (input) => {
    expect(conditionLanguage('en', localized).parse(input)).toBeNull()
  })

  it('translates dropdowns and only applies a valid sentence as a complete replacement', async () => {
    const original = finding()
    original.validator.condition.values = ['stale']
    const wrapper = mount(ReportTemplateFindingEditor, {
      props: { modelValue: original, findingOptions: [], classificationOptions: localized }
    })
    expect(wrapper.get('textarea').element.value).toBe(
      'Wenn "Größe" gleich "5" ist, dann verlange "Größe".'
    )
    await wrapper.get('select:has(option[value="en"])').setValue('en')
    const input = wrapper.get('textarea')
    expect(input.element.value).toBe('If "Polyp size" is equal to "5" then require "Polyp size".')
    await input.setValue('If size is greater than 2 then require unknown')
    const apply = required(
      wrapper.findAll('button').find((button) => button.text() === 'Text übernehmen')
    )
    await apply.trigger('click')
    expect(wrapper.find('[role="alert"]').exists()).toBe(true)
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    await input.setValue('If "Polyp size" is greater than or equal to 2.5 then require Location')
    await apply.trigger('click')
    const next = required(
      wrapper.emitted<[ReportTemplateBuilderFinding]>('update:modelValue')
    )[0][0]
    expect(next.validator.condition).toEqual({
      classification: 'size',
      comparator: 'gte',
      value: 2.5,
      thenRequires: ['location']
    })
    await wrapper.setProps({ modelValue: next })
    expect(wrapper.get('input[type="number"]').element).toHaveProperty('value', '2.5')
    expect(wrapper.get('.badge').text()).toContain('Lokalisation')
    expect(original.validator.condition.value).toBe('5')
    await wrapper.get('select:has(option[value="gte"])').setValue('in')
    const membership = required(
      wrapper.emitted<[ReportTemplateBuilderFinding]>('update:modelValue')
    )[1][0]
    expect(membership.validator.condition).toEqual({
      classification: 'size',
      comparator: 'in',
      value: '',
      thenRequires: ['location']
    })
    await wrapper.setProps({ modelValue: membership })
    expect(input.element.value).toBe('If "Polyp size" is one of "" then require "Location".')
  })
})
