import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import StudyCategoricalEditor from './StudyCategoricalEditor.vue'
import StudyCategoricalResults from './StudyCategoricalResults.vue'
import StudyForestPlot from './StudyForestPlot.vue'
import type { StudyAnalysisDefinition, StudyCategoricalResult } from '@/api/studyCohortApi'

function definition(): StudyAnalysisDefinition {
  const rule = { mode: 'all' as const, predicates: [] }
  return {
    schemaVersion: '1',
    name: 'study',
    module: 'custom',
    version: '1.0.0',
    unitFinding: 'lesion',
    status: 'draft',
    unresolvedRequirements: [],
    inclusion: null,
    groups: ['treated', 'control'].map((name) => ({ name, rule })),
    endpoints: ['test', 'reference'].map((name) => ({ name, positive: rule, negative: rule }))
  }
}

describe('categorical study evaluation', () => {
  it('authors endpoint comparisons and clears incompatible diagnostic fields', async () => {
    const model = definition()
    const wrapper = mount(StudyCategoricalEditor, { props: { modelValue: model } })
    await wrapper.get('[data-test="add-categorical"]').trigger('click')
    await wrapper.get('[data-test="categorical-endpoint"]').setValue('test')
    const config = model.categorical?.[0]
    if (!config) throw new Error('Missing configuration')
    expect(config).toMatchObject({
      method: 'fisher_exact',
      endpoint: 'test',
      design: 'cohort',
      missing: 'error'
    })
    await wrapper.get('[data-test="categorical-design"]').setValue('case_control')
    expect(config.design).toBe('case_control')
    config.groups = ['treated', 'control']
    await wrapper.get('[data-test="categorical-method"]').setValue('diagnostic_accuracy')
    expect(config.groups).toEqual([])
    expect(config.design).toBeNull()
    expect(wrapper.find('[data-test="categorical-design"]').exists()).toBe(false)
    await wrapper.get('[data-test="categorical-reference"]').setValue('reference')
    expect(config.reference).toBe('reference')
    expect(wrapper.get('[data-test="categorical-reference"]').text()).not.toContain('test')
    await wrapper.get('[data-test="categorical-method"]').setValue('chi_square')
    expect(config.reference).toBeNull()
    expect(config.design).toBe('cohort')
  })
  it('renders oriented counts, exclusions, uncertainty and a ratio reference of one', () => {
    const result: StudyCategoricalResult = {
      name: 'comparison',
      method: 'fisher_exact',
      endpoint: 'disease',
      reference: null,
      design: 'cohort',
      alpha: 0.05,
      observations: 100,
      excluded: 3,
      rows: ['treated', 'control'],
      columns: ['positive', 'negative'],
      table: [
        [30, 20],
        [10, 40]
      ],
      statistic: null,
      p: 0.001,
      df: null,
      estimates: [
        { term: 'risk_ratio', value: 3, low: 1.5, high: 6, interval: 'katz_log', note: '' }
      ]
    }
    const wrapper = mount(StudyCategoricalResults, { props: { results: [result] } })
    expect(wrapper.text()).toContain('Ausgeschlossen: 3')
    expect(wrapper.text()).toContain('0.001')
    expect(wrapper.get('table[aria-label="Kontingenztabelle"]').text()).toContain('treated3020')
    expect(wrapper.findComponent(StudyForestPlot).props('reference')).toBe(1)
    expect(wrapper.text()).toContain('Katz-Log-Intervall')
  })
  it('shows undefined denominators without inventing diagnostic p-values', () => {
    const result: StudyCategoricalResult = {
      name: 'diagnosis',
      method: 'diagnostic_accuracy',
      endpoint: 'test',
      reference: 'reference',
      design: null,
      alpha: 0.05,
      observations: 10,
      excluded: 0,
      rows: ['test: positive', 'test: negative'],
      columns: ['reference: positive', 'reference: negative'],
      table: [
        [0, 5],
        [0, 5]
      ],
      statistic: null,
      p: null,
      df: null,
      estimates: [
        {
          term: 'sensitivity',
          value: null,
          low: null,
          high: null,
          interval: 'wilson',
          note: 'Undefined: denominator is zero'
        }
      ]
    }
    const wrapper = mount(StudyCategoricalResults, { props: { results: [result] } })
    expect(wrapper.text()).toContain('Undefined: denominator is zero')
    expect(wrapper.text()).not.toContain('p-Wert:')
    expect(wrapper.findComponent(StudyForestPlot).props('bounds')).toEqual([0, 1])
  })
})
