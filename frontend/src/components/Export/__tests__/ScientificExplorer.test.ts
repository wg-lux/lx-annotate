import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import ScientificExplorer from '../ScientificExplorer.vue'
import { describe as stats, readTable, numeric, histogram } from '../science'

describe('Scientific exports', () => {
  it('reads indexed logs and quoted delimiters, newlines and quotes', () => {
    expect(readTable('\uFEFF,hfmode,E_tot_J\r\n1,"a,b\n""c""",2\r\n', 'csv')).toEqual({
      columns: ['Index', 'hfmode', 'E_tot_J'],
      rows: [['1', 'a,b\n"c"', '2']]
    })
    expect(numeric(readTable('a;b\n1;1,20', 'csv').rows[0][1])).toBe(1.2)
    expect(readTable('a\tb\nx\t2', 'tsv').rows).toEqual([['x', '2']])
    expect(readTable('{"modes":[{"a":1,"b":null},{"b":4,"a":3}]}', 'json').rows).toEqual([
      ['1', ''],
      ['3', '4']
    ])
  })
  it.each(['a,a\nx,y', 'a,b\nx', 'a,b\n"broken,y', 'a,b\n"q"abc,2'])('rejects invalid CSV %s', (s) => {
    expect(() => readTable(s, 'csv')).toThrow()
  })
  it('rejects nested records and non-finite numbers', () => {
    expect(() => readTable('[{"a":[1]}]', 'json')).toThrow()
    expect(numeric('1e999')).toBeUndefined()
    expect(numeric('')).toBeUndefined()
  })
  it('interpolates quartiles and includes the rightmost observation once', () => {
    expect(stats([4, 3, 1, 2])).toMatchObject({ q1: 1.75, median: 2.5, q3: 3.25, sum: 10 })
    const points = [-1, 0, 1].map((y, index) => ({ x: 0, y, index, group: '' }))
    expect(histogram(points, 2).map((b) => b.count)).toEqual([1, 2])
    expect(histogram(points.slice(0, 1), 10)).toHaveLength(1)
  })
  it('plots all four charts, selects complete pairs and discards stale data', async () => {
    const wrapper = mount(ScientificExplorer, {
      props: {
        table: readTable('hfmode,duration_s,E_tot_J\na,,5\nb,2,7', 'csv'),
        context: 'test',
        seekable: true
      }
    })
    const buttons = wrapper.findAll('button')
    for (const i of [0, 2, 3, 1]) {
      await buttons[i].trigger('click')
      expect(wrapper.get('svg').html()).not.toMatch(/NaN|Infinity/)
    }
    await wrapper.findAll('button').at(-1)?.trigger('click')
    expect(wrapper.emitted('select')).toEqual([[1]])
    await wrapper.setProps({ table: readTable('a\ntext', 'csv') })
    expect(wrapper.find('svg').exists()).toBe(false)
    wrapper.unmount()
  })
  it('counts valid zeroes separately from filters and missing observations', async () => {
    const table = readTable('hfmode,E_tot_J\na,0\na,\nb,3', 'csv')
    const wrapper = mount(ScientificExplorer, { props: { table, context: 'test' } })
    await wrapper.findAll('select').at(-1)?.setValue('a')
    expect(wrapper.get('svg').text()).toContain('n = 1 / 3')
    expect(wrapper.get('svg').text()).toContain('Filter −1 · Ungültig −1')
    expect(wrapper.get('svg').html()).not.toContain('NaN')
    wrapper.unmount()
  })
})
