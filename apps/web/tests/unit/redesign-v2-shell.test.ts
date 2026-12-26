import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { WEB_LOCALES } from '../../src/services/locale'
import { sidebarShellMessages } from '../../src/services/sidebar-shell-messages'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import DashboardLayout from '../../src/views/dashboard/DashboardLayout.vue'
import type { Workspace } from '../../src/services/workspaces'

const listWorkspaces = vi.fn()

vi.mock('../../src/services/workspaces', async () => {
  const actual = await vi.importActual<typeof import('../../src/services/workspaces')>(
    '../../src/services/workspaces'
  )
  return {
    ...actual,
    listWorkspaces: (...args: unknown[]) => listWorkspaces(...args)
  }
})

const workspace: Workspace = {
  id: 'workspace-1',
  name: 'Platform team',
  role: 'owner',
  created_at: '2026-01-15T00:00:00.000Z',
  updated_at: '2026-11-22T00:00:00.000Z'
}

async function mountShell(path = '/en/w/workspace-1') {
  const stub = { template: '<div data-testid="child-route" />' }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/:locale/w/:workspace', name: 'workspace-projects', component: stub },
      { path: '/:locale/w/:workspace/new', name: 'open-project', component: stub },
      { path: '/:locale/w/:workspace/scans', name: 'workspace-scans', component: stub },
      { path: '/:locale/w/:workspace/rules', name: 'workspace-rules', component: stub },
      { path: '/:locale/w/:workspace/members', name: 'workspace-members', component: stub },
      { path: '/:locale/w/:workspace/activity', name: 'workspace-activity', component: stub },
      { path: '/:locale/w/:workspace/settings', name: 'workspace-settings', component: stub },
      { path: '/:locale/w/:workspace/projects/:projectId/graph', name: 'project-graph', component: stub },
      { path: '/:locale/w/:workspace/projects/:projectId/scans/:scanId/:tab?', name: 'scan-report', component: stub },
      { path: '/:locale/w/:workspace/projects/:projectId/scans/:scanId/compare', name: 'scan-compare', component: stub },
      { path: '/:locale/w/:workspace/billing', name: 'workspace-billing', component: stub }
    ]
  })
  await router.push(path)
  await router.isReady()
  const wrapper = mount(DashboardLayout, {
    global: { plugins: [router, createPinia()], stubs: { transition: false } },
    attachTo: document.body
  })
  await flushPromises()
  return { wrapper, router }
}

describe('Redesign v2 dashboard shell', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    listWorkspaces.mockResolvedValue([workspace])
  })

  afterEach(() => {
    document.body.innerHTML = ''
    document.documentElement.removeAttribute('dir')
    document.documentElement.removeAttribute('lang')
    localStorage.clear()
  })

  it('starts expanded on Home and as a rail in project workspaces, with independent toggles', async () => {
    const { wrapper, router } = await mountShell()
    const sidebar = () => wrapper.get('[data-testid="dashboard-sidebar"]')
    const toggle = () => wrapper.get('[data-testid="sidebar-collapse-toggle"]')

    expect(sidebar().attributes('data-sidebar-mode')).toBe('expanded')
    expect(wrapper.get('[data-testid="sidebar-work-group"]').findAll('a').map(a => a.attributes('data-testid')))
      .toEqual(['nav-projects', 'nav-scan-codebase', 'nav-scans', 'nav-rules'])
    expect(wrapper.get('[data-testid="sidebar-manage-group"]').findAll('a').map(a => a.attributes('data-testid')))
      .toEqual(['nav-members', 'nav-activity', 'nav-billing', 'nav-settings'])

    await router.push('/en/w/workspace-1/projects/p1/graph')
    await flushPromises()
    expect(sidebar().attributes('data-sidebar-mode')).toBe('rail')
    expect(toggle().attributes('aria-expanded')).toBe('false')
    expect(wrapper.get('[data-testid="nav-projects"]').attributes('aria-label')).toBe('Projects')

    await toggle().trigger('click')
    expect(sidebar().attributes('data-sidebar-mode')).toBe('expanded')
    await router.push('/en/w/workspace-1/projects/p1/scans/s1/findings')
    await flushPromises()
    expect(sidebar().attributes('data-sidebar-mode')).toBe('expanded')

    await router.push('/en/w/workspace-1')
    await flushPromises()
    expect(sidebar().attributes('data-sidebar-mode')).toBe('expanded')
    await toggle().trigger('click')
    expect(sidebar().attributes('data-sidebar-mode')).toBe('rail')
    expect(localStorage.getItem('atlasmith-dashboard-sidebar-collapsed')).toBe('1')

    for (const path of [
      '/en/w/workspace-1/projects/p1/scans/s1/history',
      '/en/w/workspace-1/projects/p1/scans/s1/compare'
    ]) {
      await router.push(path)
      await flushPromises()
      expect(sidebar().attributes('data-sidebar-mode')).toBe('rail')
      await toggle().trigger('click')
      expect(sidebar().attributes('data-sidebar-mode')).toBe('expanded')
      await router.push('/en/w/workspace-1')
      await flushPromises()
      expect(sidebar().attributes('data-sidebar-mode')).toBe('rail')
    }
    await toggle().trigger('click')
    expect(sidebar().attributes('data-sidebar-mode')).toBe('expanded')
    wrapper.unmount()
  })

  it('shows localized Urdu groups and a mirrored rail tooltip', async () => {
    document.documentElement.setAttribute('dir', 'rtl')
    document.documentElement.setAttribute('lang', 'ur')
    const { wrapper } = await mountShell('/ur/w/workspace-1')
    expect(wrapper.get('[data-testid="sidebar-work-group"]').text()).toContain('کام')
    expect(wrapper.get('[data-testid="sidebar-manage-group"]').text()).toContain('انتظام')
    await wrapper.get('[data-testid="sidebar-collapse-toggle"]').trigger('click')
    await wrapper.get('[data-testid="nav-projects"]').trigger('focusin')
    const tip = document.body.querySelector('[data-testid="sidebar-rail-tooltip"]') as HTMLElement
    expect(tip).not.toBeNull()
    expect(tip.getAttribute('dir')).toBe('rtl')
    expect(tip.style.right).not.toBe('')
    expect(tip.style.left).toBe('')
    wrapper.unmount()
  })

  it('provides sidebar labels in all ten locales', () => {
    expect(WEB_LOCALES).toHaveLength(10)
    const keys = Object.keys(sidebarShellMessages('en')).sort()
    for (const locale of WEB_LOCALES) {
      const copy = sidebarShellMessages(locale.tag)
      expect(Object.keys(copy).sort()).toEqual(keys)
      for (const value of Object.values(copy)) {
        expect(value.trim().length).toBeGreaterThan(0)
        expect(value).not.toMatch(/structura/i)
      }
    }
  })

  it('defines both themes, sidebar widths and reduced-motion behavior', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/styles/redesign-v2.css'), 'utf8')
    expect(css).toContain('--v2-sidebar-width: 220px')
    expect(css).toContain('--v2-sidebar-rail-width: 68px')
    expect(css).toContain("[data-theme='light']")
    expect(css).toContain('backdrop-filter: var(--v2-blur)')
    expect(css).toContain('@media (prefers-reduced-motion: reduce)')
    expect(css).toContain("html[dir='rtl']")
  })
})
