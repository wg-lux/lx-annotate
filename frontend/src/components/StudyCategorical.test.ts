import { reactive } from 'vue'
import { useStudyVocabularyStore } from '@/stores/studyVocabularyStore'
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import StudyCategoricalEditor from './StudyCategoricalEditor.vue'
import type { StudyAnalysisDefinition } from '@/api/studyCohortApi'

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
    useStudyVocabularyStore().groups = [
      {
        group: 'categorical_method',
        options: ['fisher_exact', 'chi_square', 'diagnostic_accuracy'].map(
          value => ({ value, de: value, en: value, selectable: true, aliases: [] })
        )
      },
      {
        group: 'design',
        options: ['cohort', 'case_control'].map(
          value => ({ value, de: value, en: value, selectable: true, aliases: [] })
        )
      }
    ]
    const model = definition()
    const wrapper = mount(StudyCategoricalEditor, { props: { modelValue: reactive(model) } })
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
})
