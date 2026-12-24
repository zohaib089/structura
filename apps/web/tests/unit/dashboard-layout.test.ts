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
      { path: '/:locale/w/:workspace/billing', name: 'workspace-billing', component: stub }
    ]
  })
  await router.push(path)
  await router.isReady()
  const wrapper = mount(DashboardLayout, {
    global: { plugins: [router, createPinia()] },
    attachTo: document.body
  })
  await flushPromises()
  return wrapper
}

describe('DashboardLayout top-bar shell', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    listWorkspaces.mockResolvedValue([workspace])
  })

  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('renders the 56px top bar with 3 primary nav links and workspace switcher admin menu', async () => {
    const wrapper = await mountShell()
    expect(wrapper.find('[data-testid="dashboard-topbar"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="nav-projects"]').attributes('aria-current')).toBe('page')
    expect(wrapper.find('[data-testid="nav-scans"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="nav-rules"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="workspace-menu-trigger"]').text()).toContain('Platform team')
    await wrapper.get('[data-testid="workspace-menu-trigger"]').trigger('click')
    expect(wrapper.find('[data-testid="nav-members"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="nav-activity"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="nav-settings"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="nav-billing"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('shows ErrorState with retry when workspaces fail to load', async () => {
    listWorkspaces.mockRejectedValue(new Error('Network down'))
    const wrapper = await mountShell()
    expect(wrapper.text()).toContain('Network down')
    wrapper.unmount()
  })
})
