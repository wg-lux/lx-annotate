import { mount, RouterLinkStub } from '@vue/test-utils'
import { computed, reactive, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'

import ReportBuilderPage from '../ReportBuilderPage.vue'
import { reportBuilderContextKey, type ReportBuilderStage } from '../reportBuilderContext'

const route = reactive({ path: '/reporting/314/report-editor' })

vi.mock('vue-router', () => ({
  RouterLink: { name: 'RouterLink' },
  RouterView: { name: 'RouterView', template: '<section data-testid="stage-content" />' },
  useRoute: () => route
}))

function stage(label: string, path: string, overrides: Partial<ReportBuilderStage> = {}) {
  return { label, path, target: { path }, disabled: false, status: 'Bereit', ...overrides }
}

function mountBuilder(stages: ReportBuilderStage[]) {
  return mount(ReportBuilderPage, {
    global: {
      provide: { [reportBuilderContextKey]: { stages: computed(() => ref(stages).value) } },
      stubs: { RouterLink: RouterLinkStub }
    }
  })
}

describe('ReportBuilderPage', () => {
  it('shows all stages, marks the current one and offers a back link without duplicating the header action', () => {
    route.path = '/reporting/314/report-editor'
    const wrapper = mountBuilder([
      stage('Befunde', '/reporting/314/findings'),
      stage('Bericht schreiben', '/reporting/314/report-editor', { status: 'Aktuell' }),
      stage('Bilder auswählen', '/reporting/314/frame-selector')
    ])

    const stages = wrapper.findAll('[data-testid="report-builder-stage"]')
    expect(stages.map((item) => item.text())).toEqual([
      '1BefundeBereit',
      '2Bericht schreibenAktuell',
      '3Bilder auswählenBereit'
    ])
    expect(stages[1].attributes('aria-current')).toBe('step')
    expect(wrapper.find('[data-testid="stage-content"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="report-builder-previous"]').text()).toBe('← Zurück: Befunde')
    expect(wrapper.find('[data-testid="report-builder-next"]').exists()).toBe(false)
  })

  it('explains why the next stage is blocked instead of linking to it', () => {
    route.path = '/reporting/314/findings'
    const wrapper = mountBuilder([
      stage('Befunde', '/reporting/314/findings', { status: 'Aktuell' }),
      stage('Bericht schreiben', '/reporting/314/report-editor', {
        disabled: true,
        status: 'Verifizierte Vorlage erforderlich'
      })
    ])

    expect(wrapper.find('[data-testid="report-builder-previous"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="report-builder-next"]').exists()).toBe(false)

    const blocked = wrapper.findAll('[data-testid="report-builder-stage"]')[1]
    expect(blocked.attributes('aria-disabled')).toBe('true')
    expect(blocked.findComponent(RouterLinkStub).exists()).toBe(false)
  })

  it('refuses to render outside the reporting shell', () => {
    expect(() => mount(ReportBuilderPage)).toThrow('inside the reporting shell')
  })
})
