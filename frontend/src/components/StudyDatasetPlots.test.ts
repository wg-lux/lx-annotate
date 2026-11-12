import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import type { StudyPlotResult } from '@/api/studyCohortApi'
import StudyDatasetPlots from './StudyDatasetPlots.vue'
import StudyForestPlot from './StudyForestPlot.vue'
import { plotDomain, plotPosition } from './studyPlots'

function plots(): StudyPlotResult {
  return {
    labels: [
      { name: 'Margin', source: 'endpoint', reference: 'margin' },
      { name: 'Polyp image', source: 'image_annotation', reference: 'polyp' },
      { name: 'Polyp video', source: 'video_annotation', reference: 'polyp' }
    ],
    variables: ['size', 'duration'],
    total: 12,
    omitted: 10,
    independent: true,
    confidence: 0.95,
    points: [
      {
        group: 'A',
        values: [
          { name: 'size', value: 1 },
          { name: 'duration', value: 3 }
        ],
        labels: [
          { name: 'Margin', state: 'positive' },
          { name: 'Polyp image', state: 'negative' },
          { name: 'Polyp video', state: 'missing' }
        ]
      },
      {
        group: 'B',
        values: [
          { name: 'size', value: 2 },
          { name: 'duration', value: null }
        ],
        labels: [{ name: 'Margin', state: 'missing' }]
      }
    ],
    rates: [
      {
        group: 'A',
        label: 'Margin',
        positive: 2,
        negative: 3,
        unknown: 1,
        rate: 0.4,
        low: 0.1,
        high: 0.8
      },
      {
        group: 'B',
        label: 'Margin',
        positive: 1,
        negative: 4,
        unknown: 1,
        rate: 0.2,
        low: 0.01,
        high: 0.6
      },
      {
        group: 'A',
        label: 'Polyp image',
        positive: 0,
        negative: 1,
        unknown: 5,
        rate: 0,
        low: 0,
        high: 0.79
      }
    ]
  }
}
describe('YAML-defined study plots', () => {
  it('selects endpoint, image and video labels without inventing negatives', async () => {
    const wrapper = mount(StudyDatasetPlots, { props: { plots: plots() } })
    expect(wrapper.findAll('[data-test="scatter-point"]')).toHaveLength(1)
    expect(wrapper.get('[data-test="scatter-point"]').attributes('data-state')).toBe('positive')
    expect(wrapper.text()).toContain('1 mit fehlenden Achsenwerten')
    expect(wrapper.text()).toContain('10 wegen des YAML-Punktlimits')
    expect(wrapper.findAll('[data-test="forest-row"]')).toHaveLength(2)
    await wrapper.get('[data-test="plot-source"]').setValue('image_annotation')
    expect(wrapper.get('[data-test="plot-label"]').text()).toBe('Polyp image')
    expect(wrapper.get('[data-test="scatter-point"]').attributes('data-state')).toBe('negative')
    await wrapper.get('[data-test="plot-source"]').setValue('video_annotation')
    expect(wrapper.get('[data-test="scatter-point"]').attributes('data-state')).toBe('missing')
  })
  it('changes axes and groups and explains empty scatter results', async () => {
    const wrapper = mount(StudyDatasetPlots, { props: { plots: plots() } })
    await wrapper.get('[data-test="plot-group"]').setValue('B')
    expect(wrapper.find('[data-test="scatter-empty"]').exists()).toBe(true)
    await wrapper.get('[data-test="plot-y"]').setValue('size')
    expect(wrapper.findAll('[data-test="scatter-point"]')).toHaveLength(1)
    expect(wrapper.get('[data-test="scatter-point"]').attributes('data-state')).toBe('missing')
    expect(wrapper.findAll('[data-test="forest-row"]')).toHaveLength(1)
  })
  it('handles constant axes and empty domains without invalid SVG coordinates', () => {
    const domain = plotDomain([5, 5])
    expect(plotPosition(5, domain, 0, 100)).toBeCloseTo(50)
    expect(plotDomain([])).toEqual([0, 1])
  })
  it('renders unavailable intervals without drawing a false confidence bar', () => {
    const wrapper = mount(StudyForestPlot, {
      props: {
        title: 'Labels',
        rows: [
          { label: 'Missing', value: null, low: null, high: null, detail: 'No observations' },
          {
            label: 'Repeated patient',
            value: 0.5,
            low: null,
            high: null,
            detail: 'Descriptive only'
          }
        ]
      }
    })
    expect(wrapper.findAll('[data-test="confidence-interval"]')).toHaveLength(0)
    expect(wrapper.text()).toContain('Nicht bestimmbar')
    expect(wrapper.findAll('circle')).toHaveLength(1)
    expect(wrapper.get('svg').attributes('aria-label')).toBe('Labels')
  })
})
