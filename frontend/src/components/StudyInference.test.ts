import { reactive } from 'vue'
import { useStudyVocabularyStore } from '@/stores/studyVocabularyStore'
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import StudyInferenceEditor from './StudyInferenceEditor.vue'
import StudyRuleEditor from './StudyRuleEditor.vue'
import type { StudyAnalysisDefinition, StudyRule } from '@/api/studyCohortApi'

function definition(): StudyAnalysisDefinition {
  return {
    schemaVersion: '1',
    name: 'study',
    module: 'custom',
    version: '1.0.0',
    unitFinding: 'lesion',
    status: 'draft',
    unresolvedRequirements: [],
    inclusion: null,
    groups: [],
    endpoints: []
  }
}
describe('configured inference', () => {
  it('authors all methods and clears incompatible fields on method changes', async () => {
    useStudyVocabularyStore().groups = [
      {
        group: 'inference_method',
        options: ['paired_t_test', 'welch_t_test', 'linear_regression'].map(
          value => ({ value, de: value, en: value, selectable: true, aliases: [] })
        )
      }
    ]
    const model = definition()
    const wrapper = mount(StudyInferenceEditor, { props: { modelValue: reactive(model) } })
    await wrapper.get('[data-test="add-variable"]').trigger('click')
    const inputs = wrapper.get('[data-test="numeric-variable"]').findAll('input')
    await inputs[0].setValue('size')
    await inputs[1].setValue('size_classification')
    await inputs[2].setValue('mm')
    await wrapper.get('[data-test="add-inference"]').trigger('click')
    expect(model.variables?.[0]).toEqual({
      name: 'size',
      role: 'index',
      classification: 'size_classification',
      descriptor: 'mm'
    })
    expect(model.inference?.[0]).toMatchObject({
      method: 'welch_t_test',
      missing: 'error',
      alpha: 0.05
    })
    const config = model.inference?.[0]
    if (!config) throw new Error('Inference was not created')
    config.groups = ['a', 'b']
    await wrapper.get('[data-test="inference-method"]').setValue('paired_t_test')
    expect(config.groups).toEqual([])
    config.pairedVariable = 'before'
    await wrapper.get('[data-test="inference-method"]').setValue('linear_regression')
    expect(config.pairedVariable).toBeNull()
    expect(wrapper.text()).toContain('Prädiktoren')
    expect(model.inference?.[0].method).toBe('linear_regression')
  })
  it('clears an optional descriptor to null so the rule remains valid', async () => {
    const rule: StudyRule = {
      mode: 'all',
      predicates: [
        { role: 'index', classification: 'margin', descriptor: 'old', operator: 'eq', value: 'r0' }
      ]
    }
    const wrapper = mount(StudyRuleEditor, { props: { modelValue: reactive(rule), label: 'Rule' } })
    await wrapper.findAll('input')[1].setValue('')
    expect(rule.predicates[0].descriptor).toBeNull()
  })
})
