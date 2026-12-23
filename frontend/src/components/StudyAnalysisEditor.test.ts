import { reactive } from 'vue'
import { useStudyVocabularyStore } from '@/stores/studyVocabularyStore'
import { createPinia, setActivePinia } from 'pinia'
import { useTerminologyStore } from '@/stores/terminologyStore'
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import StudyMetadataEditor from '@/components/StudyMetadataEditor.vue'
import StudyRuleEditor from '@/components/StudyRuleEditor.vue'
import {
  emptyStudyMetadata,
  type StudyAnalysisDefinition,
  type StudyRule
} from '@/api/studyCohortApi'
import { normalizeCoreConceptCollection } from '@/api/coreConcepts'
import { fetchKnowledgeBaseGraphSnapshot } from '@/api/knowledgeBaseGraphApi'
import { clearStudyTerminologyConceptCache } from '@/composables/useStudyTerminologyConcepts'
import StudyInferenceEditor from '@/components/StudyInferenceEditor.vue'

vi.mock('@/api/knowledgeBaseGraphApi', () => ({
  fetchKnowledgeBaseGraphSnapshot: vi.fn()
}))

describe('study analysis authoring', () => {
  beforeEach(() => {
    clearStudyTerminologyConceptCache()
    setActivePinia(createPinia())
    const groups = {
      profession: ['medical_student', 'physician'],
      role: ['index', 'polyp'],
      operator: ['eq', 'ge', 'present', 'in'],
      value_type: ['boolean', 'string', 'number'],
      boolean: ['true', 'false']
    }
    useStudyVocabularyStore().groups = Object.entries(groups).map(([group, values]) => ({
      group,
      options: values.map(value => ({
        value, de: value === 'medical_student' ? 'Studierende der Studie' : value,
        en: value, selectable: true, aliases: []
      }))
    }))
    const store = useTerminologyStore()
    store.registryRevision = 'test-revision'
    const bundle = {
      moduleName: 'custom',
      version: '1.2.3',
      medicalField: null,
      isActive: true
    }
    store.bundles = [bundle]
    store.registryActiveBundle = bundle
  })
  it('lets each study prefer a German-labelled self-declared profession', async () => {
    const metadata = emptyStudyMetadata()
    const wrapper = mount(StudyMetadataEditor, { props: { modelValue: reactive(metadata) } })
    const select = wrapper.get('[data-test="preferred-report-profession"]')
    expect(select.findAll('option').map((option) => option.text())).toEqual([
      'Gespeicherte Untersuchungsdaten',
      'Studierende der Studie',
      'physician'
    ])
    await select.setValue('medical_student')
    expect(metadata.preferredReportProfession).toBe('medical_student')
    expect(wrapper.text()).toContain('Selbstauskunft')
  })
  it('adds a draft analysis to legacy metadata without analysis definitions', async () => {
    vi.mocked(fetchKnowledgeBaseGraphSnapshot).mockResolvedValue({
      contractVersion: 'knowledge_base_graph_v1',
      identity: { knowledgeBaseModule: 'custom', knowledgeBaseVersion: '1.2.3' },
      snapshotId: 'test',
      declaringModules: ['custom'],
      concepts: normalizeCoreConceptCollection({ finding: [{ name: 'polyp', name_de: 'Polyp' }] }),
      reportTemplates: [],
      edges: []
    })
    const metadata = emptyStudyMetadata()
    const wrapper = mount(StudyMetadataEditor, { props: { modelValue: reactive(metadata) } })
    await wrapper.get('[data-test="add-analysis"]').trigger('click')
    await flushPromises()
    expect(metadata.analysisDefinitions).toEqual([
      expect.objectContaining({
        status: 'draft',
        schemaVersion: '1',
        endpoints: [],
        module: 'custom',
        version: '1.2.3'
      })
    ])
    await wrapper.get('select:has(option[value="polyp"])').setValue('polyp')
    expect(metadata.analysisDefinitions?.[0].unitFinding).toBe('polyp')
  })
  it('authors boolean and numeric equality without converting them to strings', async () => {
    const rule: StudyRule = {
      mode: 'all',
      predicates: [
        {
          role: 'index',
          classification: 'outcome',
          descriptor: 'success',
          operator: 'eq',
          value: ''
        }
      ]
    }
    const wrapper = mount(StudyRuleEditor, { props: { modelValue: reactive(rule), label: 'Equality' } })
    await wrapper.findAll('select')[3].setValue('boolean')
    expect(rule.predicates[0].value).toBe(false)
    await wrapper.findAll('select')[4].setValue('true')
    expect(rule.predicates[0].value).toBe(true)
    await wrapper.findAll('select')[3].setValue('number')
    await wrapper.get('input[type="number"]').setValue('0')
    expect(rule.predicates[0].value).toBe(0)
  })
  it('keeps numeric thresholds numeric and clears values for presence rules', async () => {
    const rule: StudyRule = {
      mode: 'all',
      predicates: [
        { role: 'index', classification: 'size', descriptor: 'mm', operator: 'eq', value: '' }
      ]
    }
    const wrapper = mount(StudyRuleEditor, { props: { modelValue: reactive(rule), label: 'Threshold' } })
    await wrapper.findAll('select')[2].setValue('ge')
    await wrapper.get('input[type="number"]').setValue('20')
    expect(rule.predicates[0].value).toBe(20)
    await wrapper.findAll('select')[2].setValue('present')
    expect(rule.predicates[0].value).toBeNull()
  })

  it('uses the index finding, classification, and descriptor to offer the valid identifiers', async () => {
    const vocabulary = normalizeCoreConceptCollection({
      finding: [{ name: 'polyp', classifications: ['appearance'] }],
      classification: [
        { name: 'appearance', name_de: 'Aussehen', classification_choices: ['flat', 'raised'] },
        { name: 'unrelated', classification_choices: [] }
      ],
      classification_choice: [
        { name: 'flat', name_de: 'Flach', classification_choice_descriptors: ['size', 'location'] },
        { name: 'raised', name_de: 'Erhaben' }
      ],
      classification_choice_descriptor: [
        { name: 'size', classification_choice_descriptor_type: 'numeric' },
        {
          name: 'location',
          classification_choice_descriptor_type: 'selection',
          selection_options: ['left', 'right']
        },
        { name: 'other', classification_choice_descriptor_type: 'numeric' }
      ]
    })
    const rule: StudyRule = {
      mode: 'all',
      predicates: [
        { role: 'index', classification: '', descriptor: null, operator: 'eq', value: '' }
      ]
    }
    const wrapper = mount(StudyRuleEditor, {
      props: { modelValue: reactive(rule), label: 'Inclusion', vocabulary, unitFinding: 'polyp' }
    })
    const classification = wrapper.get('[data-concept-kind="classification"] select')
    expect(classification.text()).toContain('Aussehen')
    expect(classification.text()).not.toContain('unrelated')
    await classification.setValue('appearance')
    const options = wrapper.get('select:has(option[value="flat"])')
    await options.setValue('flat')
    expect(rule.predicates[0].value).toBe('flat')

    const descriptor = wrapper.get('[data-concept-kind="descriptor"] select')
    expect(descriptor.text()).not.toContain('other')
    await descriptor.setValue('location')
    await wrapper.get('select:has(option[value="in"])').setValue('in')
    await wrapper.get('select[multiple]').setValue(['left', 'right'])
    expect(rule.predicates[0].value).toEqual(['left', 'right'])

    const definition: StudyAnalysisDefinition = {
      name: 'Analysis',
      module: 'custom',
      version: '1.2.3',
      unitFinding: 'polyp',
      schemaVersion: '1',
      status: 'draft',
      unresolvedRequirements: [],
      inclusion: null,
      groups: [],
      endpoints: [],
      variables: [{ name: 'Size', role: 'index', classification: 'appearance', descriptor: '' }]
    }
    const inference = mount(StudyInferenceEditor, { props: { modelValue: reactive(definition), vocabulary } })
    const numericDescriptors = inference.get('select:has(option[value="size"])')
    expect(numericDescriptors.text()).not.toContain('location')
    await numericDescriptors.setValue('size')
    expect(definition.variables?.[0].descriptor).toBe('size')
  })
})
