import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { describe, expect, it, beforeEach } from 'vitest'
import { WEB_LOCALES } from '../../src/services/locale'
import { dashboardHomeMessages } from '../../src/services/dashboard-home-messages'
import DashboardSidebar from '../../src/components/dashboard/DashboardSidebar.vue'
import DashboardTopBar from '../../src/components/dashboard/DashboardTopBar.vue'

describe('Redesign PR 2 — i18n parity & typography', () => {
  it('provides complete, non-empty, brand-clean dashboard home messages for all 10 locales', () => {
    expect(WEB_LOCALES).toHaveLength(10)
    const enKeys = Object.keys(dashboardHomeMessages('en')).sort()
    for (const loc of WEB_LOCALES) {
      const msg = dashboardHomeMessages(loc.tag)
      expect(Object.keys(msg).sort()).toEqual(enKeys)
      for (const [key, val] of Object.entries(msg)) {
        const rendered =
          typeof val === 'function'
            ? (val as (...args: unknown[]) => string)('Zohaib', 1)
            : String(val)
        expect(rendered.trim().length, `${loc.tag}.${key}`).toBeGreaterThan(0)
        expect(rendered.toLowerCase(), `${loc.tag}.${key}`).not.toMatch(/\bstructura\b/)
      }
    }
  })

  it('defines zero letter-spacing and generous line-height rules for Urdu and Hindi', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/styles/i18n-typography.css'), 'utf8')
    expect(css).toContain(":root[lang='ur']")
    expect(css).toContain(":root[lang='hi']")
    expect(css).toContain('letter-spacing: 0 !important;')
    expect(css).toContain('text-transform: none !important;')
    expect(css).toContain('Noto Sans Arabic')
    expect(css).toContain('Noto Sans Devanagari')
  })
})

describe('DashboardSidebar & DashboardTopBar', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('renders persistent sidebar navigation, workspace switcher, and top bar avatar/search', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/:p(.*)*', component: { template: '<div />' } }]
    })
    await router.push('/en/w/ws-1')
    await router.isReady()

    const sidebar = mount(DashboardSidebar, {
      props: {
        locale: 'en',
        homeTo: '/en/w/ws-1',
        primaryNav: [
          { id: 'projects', label: 'Projects', to: '/en/w/ws-1', active: true },
          { id: 'scans', label: 'Scans', to: '/en/w/ws-1/scans', active: false },
          { id: 'rules', label: 'Rules', to: '/en/w/ws-1/rules', active: false }
        ],
        adminNav: {
          members: { label: 'Members', to: '/en/w/ws-1/members', active: false },
          activity: { label: 'Activity', to: '/en/w/ws-1/activity', active: false },
          settings: { label: 'Settings', to: '/en/w/ws-1/settings', active: false },
          billing: { label: 'Plan & billing', to: '/en/w/ws-1/billing', active: false }
        },
        workspaceName: 'Acme workspace',
        workspacePlan: 'Free',
        workspacePlanId: 'free',
        upgradeHref: '/en/w/ws-1/billing',
        workspaces: [{ id: 'ws-1', name: 'Acme workspace', to: '/en/w/ws-1', roleLabel: 'Owner' }],
        currentWorkspaceId: 'ws-1',
        collapsed: false,
        mobileOpen: false,
        userName: 'Zohaib',
        userEmail: 'zohaib@example.test'
      },
      global: { plugins: [router] }
    })

    expect(sidebar.get('[data-testid="nav-projects"]').text()).toBe('Projects')
    expect(sidebar.get('[data-testid="nav-scans"]').text()).toBe('Scans')
    expect(sidebar.get('[data-testid="nav-rules"]').text()).toBe('Rules')
    expect(sidebar.get('[data-testid="nav-members"]').attributes('href')).toBe('/en/w/ws-1/members')
    expect(sidebar.get('[data-testid="nav-activity"]').attributes('href')).toBe('/en/w/ws-1/activity')
    expect(sidebar.get('[data-testid="nav-settings"]').attributes('href')).toBe('/en/w/ws-1/settings')
    expect(sidebar.get('[data-testid="nav-billing"]').attributes('href')).toBe('/en/w/ws-1/billing')
    expect(sidebar.get('[data-testid="workspace-plan-badge"]').text()).toBe('Free')

    await sidebar.get('[data-testid="workspace-menu-trigger"]').trigger('click')
    expect(sidebar.find('[data-testid="workspace-menu-panel"]').exists()).toBe(true)
    sidebar.unmount()

    const topbar = mount(DashboardTopBar, {
      props: {
        locale: 'en',
        homeTo: '/en/w/ws-1',
        scanTo: '/en/w/ws-1/new',
        workspaceName: 'Acme workspace',
        currentSectionLabel: 'Projects',
        mobileOpen: false,
        userName: 'Zohaib',
        userEmail: 'zohaib@example.test',
        searchQuery: ''
      },
      global: { plugins: [router] }
    })

    await topbar.get('[data-testid="avatar-menu-trigger"]').trigger('click')
    expect(topbar.find('[data-testid="avatar-menu-panel"]').exists()).toBe(true)
    expect(topbar.findAll('[data-testid="avatar-locale-select"] option')).toHaveLength(10)

    await topbar.get('[data-testid="topbar-search"]').setValue('shop')
    expect(topbar.emitted('update:searchQuery')?.[0]).toEqual(['shop'])
    topbar.unmount()
  })
})
