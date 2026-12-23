
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import DashboardView from '../../src/views/DashboardView.vue'
import WorkspaceDangerZone from '../../src/components/dashboard/WorkspaceDangerZone.vue'
import { WorkspaceApiError, deleteWorkspace, type Workspace } from '../../src/services/workspaces'
import { dashboardMessages } from '../../src/services/dashboard-messages'
import { WEB_LOCALES } from '../../src/services/locale'
import { clearToasts, useToast } from '../../src/composables/useToast'

vi.mock('../../src/services/auth', async () => {
  const actual = await vi.importActual<typeof import('../../src/services/auth')>('../../src/services/auth')
  return {
    ...actual,
    getCurrentSession: () => ({ token: 'session-token', user: { id: 'user-1' } })
  }
})

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const stamp = '2026-12-20T10:00:00.000Z'
const ws = (id: string, name: string, role: Workspace['role'] = 'owner'): Workspace => ({
  id, name, role, created_at: stamp, updated_at: stamp, plan: 'free', billing_status: null, seat_limit: null
})
const en = dashboardMessages('en')
const toast = useToast()

let fetchMock: ReturnType<typeof vi.fn>
beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  clearToasts()
})
afterEach(() => {
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

describe('deleteWorkspace client', () => {
  it('sends DELETE and returns the deleted id', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { success: true, deletedWorkspaceId: 'ws 1' }))
    await expect(deleteWorkspace('ws 1')).resolves.toBe('ws 1')
    expect(fetchMock.mock.calls[0][0]).toBe('/api/workspaces/ws%201')
    expect(fetchMock.mock.calls[0][1].method).toBe('DELETE')
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer session-token')
  })

  it.each([
    [403, 'FORBIDDEN'],
    [404, 'NOT_FOUND'],
    [409, 'LAST_WORKSPACE_CANNOT_BE_DELETED']
  ])('preserves status %i and code %s on errors', async (status, code) => {
    fetchMock.mockResolvedValueOnce(json(status as number, { success: false, code, message: 'nope' }))
    const error = await deleteWorkspace('ws-1').catch(cause => cause)
    expect(error).toBeInstanceOf(WorkspaceApiError)
    expect(error).toMatchObject({ status, code })
  })
})

async function makeRouter(path = '/en/w/workspace-1/settings'): Promise<Router> {
  const stub = { template: '<div />' }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/:locale/w/:workspace', name: 'workspace-projects', component: stub },
      { path: '/:locale/w/:workspace/settings', name: 'workspace-settings', component: stub },
      { path: '/:locale/w/:workspace/members', name: 'workspace-members', component: stub },
      { path: '/:locale/w/:workspace/billing', name: 'workspace-billing', component: stub }
    ]
  })
  await router.push(path)
  await router.isReady()
  return router
}

async function mountZone(workspaces: Workspace[], locale: 'en' | 'ur' = 'en') {
  const router = await makeRouter()
  const wrapper = mount(WorkspaceDangerZone, {
    props: { locale, workspace: workspaces[0], workspaces },
    global: { plugins: [router, createPinia()] },
    attachTo: document.body
  })
  return { wrapper, router }
}

async function openAndType(wrapper: Awaited<ReturnType<typeof mountZone>>['wrapper'], value: string) {
  await wrapper.get('[data-testid="settings-danger-delete"]').trigger('click')
  await flushPromises()
  await wrapper.get('[data-testid="settings-danger-confirm-input"]').setValue(value)
}

describe('WorkspaceDangerZone', () => {
  const two = [ws('workspace-1', 'Platform team'), ws('workspace-2', 'Side project')]

  it('opens an inline confirmation that names the workspace', async () => {
    const { wrapper } = await mountZone(two)
    expect(wrapper.find('[data-testid="settings-danger-confirm"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="settings-danger-action"]').attributes('href')).toContain('/w/workspace-1/members')
    expect(wrapper.find('[data-testid="settings-danger-only-note"]').exists()).toBe(false)
    await wrapper.get('[data-testid="settings-danger-delete"]').trigger('click')
    const prompt = wrapper.get('[data-testid="settings-danger-prompt"]')
    expect(prompt.text()).toBe('Type "Platform team" to confirm')
    expect(prompt.get('bdi').text()).toBe('Platform team')
  })

  it('shows a helpful note when this is the only owned workspace', async () => {
    const { wrapper } = await mountZone([ws('workspace-1', 'Platform team'), ws('workspace-2', 'Shared', 'member')])
    expect(wrapper.get('[data-testid="settings-danger-only-note"]').text()).toBe(en.dangerZoneLastWorkspaceNote)
  })

  it('keeps the final delete disabled until the exact workspace name is typed', async () => {
    const { wrapper } = await mountZone(two)
    await openAndType(wrapper, 'platform team')
    const button = wrapper.get('[data-testid="settings-danger-confirm-delete"]')
    expect(button.attributes('disabled')).toBeDefined()
    await wrapper.get('[data-testid="settings-danger-confirm-input"]').setValue('Platform team ')
    expect(button.attributes('disabled')).toBeDefined()
    await wrapper.get('[data-testid="settings-danger-confirm-input"]').setValue('Platform team')
    expect(button.attributes('disabled')).toBeUndefined()
    await wrapper.get('[data-testid="settings-danger-cancel"]').trigger('click')
    expect(wrapper.find('[data-testid="settings-danger-confirm"]').exists()).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('deletes, refreshes the list, shows a success toast and navigates to the next workspace', async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === 'DELETE') return json(200, { success: true, deletedWorkspaceId: 'workspace-1' })
      if (url === '/api/workspaces') return json(200, { success: true, workspaces: [two[1]] })
      return json(200, { success: true })
    })
    const { wrapper, router } = await mountZone(two)
    await openAndType(wrapper, 'Platform team')
    await wrapper.get('[data-testid="settings-danger-confirm"]').trigger('submit')
    await flushPromises()
    await flushPromises()
    const del = fetchMock.mock.calls.find(call => call[1]?.method === 'DELETE')
    expect(del?.[0]).toBe('/api/workspaces/workspace-1')
    expect(wrapper.emitted('refreshed')?.[0]?.[0]).toEqual([two[1]])
    expect(toast.toasts.some(t => t.variant === 'success' && t.title === en.dangerZoneDeleted)).toBe(true)
    expect(router.currentRoute.value.path).toBe('/en/w/workspace-2')
  })

  it('shows a busy spinner and disables the buttons while the DELETE is in flight', async () => {
    let resolveDelete: (value: Response) => void = () => {}
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'DELETE') return new Promise<Response>(resolve => { resolveDelete = resolve })
      return json(200, { success: true, workspaces: [two[1]] })
    })
    const { wrapper } = await mountZone(two)
    await openAndType(wrapper, 'Platform team')
    await wrapper.get('[data-testid="settings-danger-confirm"]').trigger('submit')
    await flushPromises()
    const button = wrapper.get('[data-testid="settings-danger-confirm-delete"]')
    expect(button.attributes('disabled')).toBeDefined()
    expect(button.attributes('aria-busy')).toBe('true')
    expect(button.find('[data-testid="inline-spinner"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="settings-danger-cancel"]').attributes('disabled')).toBeDefined()
    resolveDelete(json(200, { success: true, deletedWorkspaceId: 'workspace-1' }))
    await flushPromises()
  })

  it('renders a friendly inline banner and error toast on 409 LAST_WORKSPACE_CANNOT_BE_DELETED', async () => {
    fetchMock.mockResolvedValueOnce(json(409, { success: false, code: 'LAST_WORKSPACE_CANNOT_BE_DELETED', message: 'You cannot delete your only workspace. Create another workspace first.' }))
    const { wrapper, router } = await mountZone([two[0]])
    await openAndType(wrapper, 'Platform team')
    await wrapper.get('[data-testid="settings-danger-confirm"]').trigger('submit')
    await flushPromises()
    const banner = wrapper.get('[data-testid="settings-danger-error"]')
    expect(banner.attributes('role')).toBe('alert')
    expect(banner.text()).toBe(en.dangerZoneLastWorkspace)
    expect(toast.toasts.some(t => t.variant === 'error' && t.body === en.dangerZoneLastWorkspace)).toBe(true)
    expect(wrapper.find('[data-testid="settings-danger-confirm"]').exists()).toBe(true)
    expect(router.currentRoute.value.path).toBe('/en/w/workspace-1/settings')
  })

  it('handles 403 FORBIDDEN and generic failures without leaving the page', async () => {
    fetchMock.mockResolvedValueOnce(json(403, { success: false, code: 'FORBIDDEN', message: 'Only the workspace owner can delete a workspace.' }))
    const { wrapper, router } = await mountZone(two)
    await openAndType(wrapper, 'Platform team')
    await wrapper.get('[data-testid="settings-danger-confirm"]').trigger('submit')
    await flushPromises()
    expect(wrapper.get('[data-testid="settings-danger-error"]').text()).toBe(en.dangerZoneForbidden)
    expect(toast.toasts.some(t => t.variant === 'error' && t.body === en.dangerZoneForbidden)).toBe(true)

    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await wrapper.get('[data-testid="settings-danger-confirm"]').trigger('submit')
    await flushPromises()
    expect(wrapper.get('[data-testid="settings-danger-error"]').text()).toBe(en.dangerZoneDeleteError)
    expect(router.currentRoute.value.path).toBe('/en/w/workspace-1/settings')
    expect(wrapper.emitted('refreshed')).toBeUndefined()
  })

  it('renders the confirmation prompt in Urdu with an isolated workspace name', async () => {
    const { wrapper } = await mountZone(two, 'ur')
    await wrapper.get('[data-testid="settings-danger-delete"]').trigger('click')
    expect(wrapper.get('[data-testid="settings-danger-delete"]').text()).toBe(dashboardMessages('ur').dangerZoneDelete)
    expect(wrapper.get('[data-testid="settings-danger-prompt"] bdi').text()).toBe('Platform team')
  })
})

describe('Settings Danger Zone visibility', () => {
  async function mountSettings(role: Workspace['role']) {
    const list = [ws('workspace-1', 'Platform team', role), ws('workspace-2', 'Side project')]
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/workspaces') return json(200, { success: true, workspaces: list })
      if (url.endsWith('/projects')) return json(200, { success: true, projects: [] })
      return json(200, { success: true, apiTokens: [], members: [], invitations: [], events: [] })
    })
    const router = await makeRouter()
    router.currentRoute.value.meta.dashboardSection = 'settings'
    const wrapper = mount(DashboardView, {
      global: { plugins: [router, createPinia()], stubs: { WeeklyDigestSection: true, ApiTokensSection: true } },
      attachTo: document.body
    })
    await flushPromises()
    await flushPromises()
    return wrapper
  }

  it('is shown to the workspace owner', async () => {
    const wrapper = await mountSettings('owner')
    expect(wrapper.find('[data-testid="settings-danger-zone"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="settings-danger-delete"]').exists()).toBe(true)
  })

  it.each(['admin', 'member'] as const)('is hidden from %s', async role => {
    const wrapper = await mountSettings(role)
    expect(wrapper.find('[data-testid="settings-section"], .settings-section').exists()).toBe(true)
    expect(wrapper.find('[data-testid="settings-danger-zone"]').exists()).toBe(false)
  })
})

describe('danger zone i18n', () => {
  const keys = ['dangerZoneDeleteBody', 'dangerZoneDelete', 'dangerZoneConfirmPrompt', 'dangerZoneConfirmButton', 'dangerZoneDeleting', 'dangerZoneDeleted', 'dangerZoneLastWorkspace', 'dangerZoneLastWorkspaceNote', 'dangerZoneForbidden', 'dangerZoneNotFound', 'dangerZoneDeleteError'] as const
  it('has every new key translated in all 10 locales', () => {
    expect(WEB_LOCALES).toHaveLength(10)
    for (const locale of WEB_LOCALES) {
      const messages = dashboardMessages(locale.tag) as unknown as Record<string, string>
      for (const key of keys) {
        expect(messages[key], locale + ' ' + key).toBeTruthy()
        if (locale.tag !== 'en') expect(messages[key], locale + ' ' + key).not.toBe((en as unknown as Record<string, string>)[key])
      }
      expect(messages.dangerZoneConfirmPrompt).toContain('{name}')
    }
  })
})
