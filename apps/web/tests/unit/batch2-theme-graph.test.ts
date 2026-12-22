import { describe, expect, it, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { defineComponent, h } from 'vue'
import { EDGE_LABEL_ZOOM_THRESHOLD, shouldShowEdgeLabel } from '../../src/viewer/edge-trim'
import { RADIAL_MIN_ARC, RADIAL_RING_GAP } from '../../src/viewer/overview'
import { MIN_DUAL_PANEL_CANVAS_WIDTH, shouldAutoCollapseOppositePanel } from '../../src/viewer/panel-layout'
import AuthView from '../../src/views/AuthView.vue'
import ViewerApp from '../../src/viewer/ViewerApp.vue'

describe('Batch 2: Graph viewer defaults, edge label visibility, and panel mutual exclusion', () => {
  it('uses generous radial spacing defaults to declutter the initial overview', () => {
    expect(RADIAL_RING_GAP).toBeGreaterThanOrEqual(260)
    expect(RADIAL_MIN_ARC).toBeGreaterThanOrEqual(260)
  })

  it('hides edge labels below zoom threshold unless hovered, selected, or emphasized', () => {
    expect(shouldShowEdgeLabel({ zoom: EDGE_LABEL_ZOOM_THRESHOLD - 0.1 })).toBe(false)
    expect(shouldShowEdgeLabel({ zoom: 0.5, hovered: true })).toBe(true)
    expect(shouldShowEdgeLabel({ zoom: 0.5, selected: true })).toBe(true)
    expect(shouldShowEdgeLabel({ zoom: 0.5, emphasized: true })).toBe(true)
    expect(shouldShowEdgeLabel({ zoom: EDGE_LABEL_ZOOM_THRESHOLD })).toBe(true)
    expect(shouldShowEdgeLabel({ zoom: 1.2 })).toBe(true)
  })

  it('auto-collapses opposite panel when both panels would squeeze the canvas', () => {
    // 1280 - 260 - 360 = 660 < MIN_DUAL_PANEL_CANVAS_WIDTH (760)
    expect(shouldAutoCollapseOppositePanel(1280, 260, 360)).toBe(true)
    expect(shouldAutoCollapseOppositePanel(1024, 260, 360)).toBe(true)
    // Ultra-wide monitor: 1600 - 260 - 360 = 980 >= 760
    expect(shouldAutoCollapseOppositePanel(1600, 260, 360)).toBe(false)
    expect(MIN_DUAL_PANEL_CANVAS_WIDTH).toBeGreaterThanOrEqual(700)
  })
})

describe('Batch 2: Theme non-leakage in ViewerApp', () => {
  beforeEach(() => {
    document.documentElement.dataset.theme = 'light'
  })

  it('does not overwrite document data-theme when shellTheme is provided and emits toggleTheme instead', async () => {
    const wrapper = mount(ViewerApp, {
      props: {
        locale: 'en',
        shellTheme: 'light'
      },
      global: {
        stubs: {
          GraphCanvas: { template: '<div data-testid="canvas-stub" />' },
          ToastStack: { template: '<div />' }
        }
      }
    })
    await flushPromises()
    expect(document.documentElement.dataset.theme).toBe('light')

    const themeBtn = wrapper.find('header button[aria-label]')
    if (themeBtn.exists()) {
      await themeBtn.trigger('click')
      expect(wrapper.emitted('toggleTheme')).toBeTruthy()
      expect(document.documentElement.dataset.theme).toBe('light')
    }
    wrapper.unmount()
  })
})

describe('Batch 2: Auth validation error banner', () => {
  it('renders a styled inline alert banner with icon and role="alert" on empty login submit', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/:locale/auth/:view', component: AuthView },
        { path: '/:locale', component: defineComponent({ render: () => h('div') }) },
        { path: '/:locale/scan', component: defineComponent({ render: () => h('div') }) },
        { path: '/:locale/dashboard', component: defineComponent({ render: () => h('div') }) }
      ]
    })
    await router.push('/en/auth/login')
    await router.isReady()

    const wrapper = mount(AuthView, {
      global: { plugins: [router, createPinia()] }
    })
    await wrapper.get('form.auth-form').trigger('submit')
    await flushPromises()

    const alert = wrapper.get('[data-testid="auth-form-error"]')
    expect(alert.attributes('role')).toBe('alert')
    expect(alert.find('svg.alert__icon').exists()).toBe(true)
    expect(alert.text().trim().length).toBeGreaterThan(0)
    wrapper.unmount()
  })
})
