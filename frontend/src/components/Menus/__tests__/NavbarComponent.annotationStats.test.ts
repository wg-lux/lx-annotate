import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import NavbarComponent from '../NavbarComponent.vue'
import { useAnnotationStatsStore } from '@/stores/annotationStats'

const fixtures = vi.hoisted(() => ({
  route: { name: 'Dashboard' },
  auth: {
    isAuthenticated: false,
    user: null,
    login: vi.fn(),
    logout: vi.fn()
  }
}))

vi.mock('vue-router', () => ({
  useRoute: () => fixtures.route
}))

vi.mock('@/stores/auth_kc', () => ({
  useAuthKcStore: () => fixtures.auth
}))

function mountNavbar(props: { isSidebarOpen?: boolean } = {}) {
  return mount(NavbarComponent, {
    props,
    global: {
      stubs: {
        RouterLink: {
          props: ['to'],
          template: '<a><slot /></a>'
        }
      }
    }
  })
}

describe('NavbarComponent annotation statistics status', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
  })

  it('applies night mode globally and remembers the switch across mounts', async () => {
    vi.spyOn(useAnnotationStatsStore(), 'fetchAnnotationStats').mockResolvedValue(undefined)
    const key = 'lx-annotate.night-mode'
    const root = document.documentElement
    const selector = 'input[role="switch"][aria-label="Nachtmodus"]'
    localStorage.removeItem(key)
    let wrapper = mountNavbar()
    try {
      expect(root.hasAttribute('data-night-mode')).toBe(false)
      await wrapper.get(selector).setValue(true)
      expect(root.hasAttribute('data-night-mode')).toBe(true)
      wrapper.unmount()
      expect(root.hasAttribute('data-night-mode')).toBe(false)
      wrapper = mountNavbar()
      expect(wrapper.get<HTMLInputElement>(selector).element.checked).toBe(true)
      expect(root.hasAttribute('data-night-mode')).toBe(true)
      await wrapper.get(selector).setValue(false)
      expect(root.hasAttribute('data-night-mode')).toBe(false)
      expect(localStorage.getItem(key)).toBe('false')
    } finally {
      wrapper.unmount()
      localStorage.removeItem(key)
    }
  })

  it('uses the same logout action as the route guard', async () => {
    fixtures.auth.isAuthenticated = true
    vi.spyOn(useAnnotationStatsStore(), 'fetchAnnotationStats').mockResolvedValue(undefined)
    const wrapper = mountNavbar()
    try {
      await wrapper.get('button.account-action').trigger('click')
      expect(fixtures.auth.logout).toHaveBeenCalledOnce()
      expect(fixtures.auth.login).not.toHaveBeenCalled()
    } finally {
      wrapper.unmount()
      fixtures.auth.isAuthenticated = false
    }
  })

  it('hides a preserved pending count and surfaces an unavailable state after failure', async () => {
    const store = useAnnotationStatsStore()
    store.stats.totalPending = 7
    store.error = 'Refresh failed'
    vi.spyOn(store, 'fetchAnnotationStats').mockResolvedValue(undefined)

    const wrapper = mountNavbar()
    await flushPromises()

    expect(wrapper.get('[data-test="annotation-stats-unavailable"]').text()).toBe('!')
    expect(wrapper.find('[data-test="annotation-pending-count"]').exists()).toBe(false)
    expect(wrapper.get('.btn-outline-primary').attributes('title')).toBe(
      'Annotationsstatistik ist derzeit nicht verfügbar'
    )
  })

  it('shows the pending count only for a successful idle state', async () => {
    const store = useAnnotationStatsStore()
    store.stats.totalPending = 7
    store.error = null
    store.loading = false
    vi.spyOn(store, 'fetchAnnotationStats').mockResolvedValue(undefined)

    const wrapper = mountNavbar()
    await flushPromises()

    expect(wrapper.get('[data-test="annotation-pending-count"]').text()).toBe('7')
    expect(wrapper.find('[data-test="annotation-stats-unavailable"]').exists()).toBe(false)
  })

  it('stops the periodic refresh when the navbar unmounts', async () => {
    const store = useAnnotationStatsStore()
    vi.spyOn(store, 'fetchAnnotationStats').mockResolvedValue(undefined)

    const wrapper = mountNavbar()
    await flushPromises()

    expect(vi.getTimerCount()).toBe(1)
    wrapper.unmount()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does not start the periodic refresh when unmounted during the initial fetch', async () => {
    const store = useAnnotationStatsStore()
    let finishFetch: (() => void) | undefined
    vi.spyOn(store, 'fetchAnnotationStats').mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finishFetch = resolve
        })
    )

    const wrapper = mountNavbar()
    wrapper.unmount()
    finishFetch?.()
    await flushPromises()

    expect(vi.getTimerCount()).toBe(0)
  })

  it('reports the responsive sidebar state and emits the toggle request', async () => {
    const store = useAnnotationStatsStore()
    vi.spyOn(store, 'fetchAnnotationStats').mockResolvedValue(undefined)

    const wrapper = mountNavbar({ isSidebarOpen: true })
    await flushPromises()

    const toggle = wrapper.get('.app-topbar-menu')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    await toggle.trigger('click')
    expect(wrapper.emitted('toggleSidebar')).toHaveLength(1)
  })
})
