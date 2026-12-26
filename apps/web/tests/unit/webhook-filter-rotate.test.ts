import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../src/services/auth', () => ({ getCurrentSession: () => ({ token: 'session-token' }) }))
const mocks = vi.hoisted(() => ({ audit: vi.fn(), projects: vi.fn() }))
vi.mock('../../src/services/workspaces', async () => {
  const actual = await vi.importActual<typeof import('../../src/services/workspaces')>('../../src/services/workspaces')
  return {
    ...actual,
    listWorkspaceAudit: (...args: unknown[]) => mocks.audit(...args),
    listWorkspaceMembers: async () => [{ id: 'user-2', full_name: 'Sam Designer', email: 's@example.test', role: 'admin', created_at: '2026-12-20T10:00:00.000Z' }],
    listProjects: (...args: unknown[]) => mocks.projects(...args)
  }
})

import {
  createWorkspaceWebhook, listWorkspaceWebhooks, rotateWorkspaceWebhookSecret, updateWorkspaceWebhook,
  type WorkspaceWebhook
} from '../../src/api/workspace-webhooks'
import WorkspaceWebhooksSection from '../../src/components/dashboard/WorkspaceWebhooksSection.vue'
import WorkspaceActivityPanel from '../../src/components/dashboard/WorkspaceActivityPanel.vue'
import { webhookMessages } from '../../src/services/webhook-messages'
import { dashboardMessages } from '../../src/services/dashboard-messages'
import { auditActionFilterLabel } from '../../src/services/workspace-audit'
import { WORKSPACE_AUDIT_ACTIONS } from '../../src/services/workspaces'
import { useToast } from '../../src/composables/useToast'
import { WEB_LOCALES, type WebLocale } from '../../src/services/locale'

const locales = WEB_LOCALES.map(locale => locale.tag as WebLocale)
const P1 = '11111111-1111-4111-8111-111111111111'
const P2 = '22222222-2222-4222-8222-222222222222'
const MISSING = '33333333-3333-4333-8333-333333333333'
const SECRET = 'whsec_rotated_unit_test_only'
const BASE = '/api/workspaces/ws-1/webhooks'
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const make = (extra: Partial<WorkspaceWebhook> = {}): WorkspaceWebhook => ({
  id: 'hook-1', name: 'Alerts', url: 'https://hooks.example.com/private', events: ['scan.completed'],
  projectIds: [], secretPrefix: 'whsec_old', enabled: true, lastTriggeredAt: null, lastStatusCode: null,
  createdAt: '2026-12-20T10:00:00.000Z', updatedAt: '2026-12-20T10:00:00.000Z', ...extra
})
const project = (id: string, name: string) => ({ id, name, description: '', created_at: '', updated_at: '' })
const delivery = {
  id: 'delivery-1', webhookId: 'hook-1', event: 'scan.completed', payload: {},
  delivered: true, statusCode: 200, durationMs: 12, error: null, createdAt: '2026-12-20T10:00:00.000Z'
}

let hooks: WorkspaceWebhook[]
let fetchMock: ReturnType<typeof vi.fn>
let wrappers: VueWrapper[] = []

function server(input: string, init: RequestInit = {}): Promise<Response> {
  const method = init.method ?? 'GET'
  const path = String(input)
  if (path === BASE && method === 'GET') return Promise.resolve(json(200, { success: true, webhooks: hooks }))
  if (path === BASE && method === 'POST') {
    const created = make({ ...(JSON.parse(String(init.body)) as Partial<WorkspaceWebhook>), id: 'hook-new' })
    hooks = [created, ...hooks]
    return Promise.resolve(json(201, { success: true, webhook: { ...created, secret: 'whsec_created_unit_test' } }))
  }
  const current = hooks.find(item => item.id === path.split('/')[5])
  if (!current) return Promise.resolve(json(404, { success: false }))
  if (path.endsWith('/deliveries')) return Promise.resolve(json(200, { success: true, deliveries: [delivery] }))
  if (path.endsWith('/rotate-secret') && method === 'POST') {
    current.secretPrefix = 'whsec_rotated'
    return Promise.resolve(json(200, { success: true, webhook: { ...current }, signingSecret: SECRET }))
  }
  if (method === 'PATCH') {
    Object.assign(current, JSON.parse(String(init.body)))
    return Promise.resolve(json(200, { success: true, webhook: { ...current } }))
  }
  return Promise.resolve(json(404, { success: false }))
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  hooks = [make()]
  mocks.projects.mockReset().mockResolvedValue([project(P1, 'Payments API'), project(P2, 'Web storefront')])
  fetchMock = vi.fn(server)
  vi.stubGlobal('fetch', fetchMock)
  useToast().clear()
})
afterEach(() => {
  for (const wrapper of wrappers) wrapper.unmount()
  wrappers = []
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

const tid = (id: string) => `[data-testid="${id}"]`
async function render(role = 'owner', locale: WebLocale = 'en') {
  const wrapper = mount(WorkspaceWebhooksSection, { props: { workspaceId: 'ws-1', role, locale }, attachTo: document.body })
  wrappers.push(wrapper as unknown as VueWrapper)
  await flushPromises()
  return wrapper
}
const checked = (wrapper: VueWrapper | Awaited<ReturnType<typeof render>>, id: string) =>
  (wrapper.get(tid(id)).element as HTMLInputElement).checked
const calls = (method: string) => fetchMock.mock.calls.filter(call => (call[1] as RequestInit | undefined)?.method === method)
const toasts = () => useToast().toasts.map(item => item.title)
function storageText() {
  const dump = (storage: Storage) => Array.from({ length: storage.length }, (_, i) => {
    const key = storage.key(i) ?? ''
    return key + '=' + storage.getItem(key)
  }).join('\n')
  return dump(localStorage) + dump(sessionStorage)
}
async function fill(wrapper: Awaited<ReturnType<typeof render>>) {
  await wrapper.get(tid('webhook-name')).setValue('Scoped alerts')
  await wrapper.get(tid('webhook-url')).setValue('https://hooks.example.com/scoped')
}

describe('webhook project scope and rotation API', () => {
  it('reads and writes projectIds using the server contract', async () => {
    hooks = [make({ projectIds: [P1] })]
    expect((await listWorkspaceWebhooks('ws-1'))[0]!.projectIds).toEqual([P1])
    const input = { name: 'Scoped', url: 'https://hooks.example.com/a', events: ['scan.completed' as const], projectIds: [P1, P2] }
    expect((await createWorkspaceWebhook('ws-1', input)).webhook.projectIds).toEqual([P1, P2])
    expect(JSON.parse(String(fetchMock.mock.calls[1]![1].body))).toEqual(input)
    expect((await updateWorkspaceWebhook('ws-1', 'hook-1', { projectIds: [] })).projectIds).toEqual([])
    expect(fetchMock.mock.calls[2]![1]).toMatchObject({ method: 'PATCH', body: JSON.stringify({ projectIds: [] }) })
    const legacy: Partial<WorkspaceWebhook> = make()
    delete legacy.projectIds
    fetchMock.mockResolvedValueOnce(json(200, { success: true, webhooks: [legacy] }))
    expect((await listWorkspaceWebhooks('ws-1'))[0]!.projectIds).toEqual([])
  })

  it('reads the top-level signingSecret from rotation and rejects invalid responses', async () => {
    const result = await rotateWorkspaceWebhookSecret('ws-1', 'hook-1')
    expect(fetchMock.mock.calls[0]![0]).toBe(BASE + '/hook-1/rotate-secret')
    expect(fetchMock.mock.calls[0]![1].method).toBe('POST')
    expect(result.secret).toBe(SECRET)
    expect(result.webhook).not.toHaveProperty('signingSecret')
    for (const body of [
      { success: true, webhook: make() },
      { success: true, webhook: make(), signingSecret: '' },
      { success: true, webhook: make({ id: 'other' }), signingSecret: SECRET }
    ]) {
      fetchMock.mockResolvedValueOnce(json(200, body))
      await expect(rotateWorkspaceWebhookSecret('ws-1', 'hook-1')).rejects.toMatchObject({ code: 'INVALID_RESPONSE' })
    }
  })
})

describe('webhook project scope UI', () => {
  it('defaults to all projects and creates a webhook for selected projects', async () => {
    const wrapper = await render()
    expect(mocks.projects).toHaveBeenCalledWith('ws-1')
    expect(checked(wrapper, 'webhook-create-scope-all')).toBe(true)
    expect(wrapper.get(tid('webhook-scope')).text()).toContain('All projects')
    await fill(wrapper)
    await wrapper.get(tid('webhook-create-scope-project-' + P1)).setValue(true)
    await wrapper.get(tid('webhook-create-scope-project-' + P2)).setValue(true)
    expect(checked(wrapper, 'webhook-create-scope-all')).toBe(false)
    await wrapper.get(tid('webhook-form')).trigger('submit')
    await flushPromises()
    expect(JSON.parse(String(calls('POST')[0]![1].body))).toEqual({
      name: 'Scoped alerts', url: 'https://hooks.example.com/scoped', events: ['scan.completed'], projectIds: [P1, P2]
    })
    const first = wrapper.findAll(tid('webhook-row'))[0]!
    expect(first.findAll(tid('webhook-scope-project')).map(chip => chip.text())).toEqual(['Payments API', 'Web storefront'])
    expect(checked(wrapper, 'webhook-create-scope-all')).toBe(true)
  })

  it('edits scope inline, cancels changes, shows errors and restores all projects', async () => {
    hooks = [make({ projectIds: [P1, MISSING] })]
    const wrapper = await render('admin')
    const chips = wrapper.findAll(tid('webhook-scope-project'))
    expect(chips.map(chip => chip.text())).toEqual(['Payments API', MISSING])
    expect(chips[1]!.get('bdi').attributes('dir')).toBe('ltr')

    await wrapper.get(tid('webhook-edit-projects')).trigger('click')
    expect(checked(wrapper, 'webhook-edit-scope-project-' + P1)).toBe(true)
    await wrapper.get(tid('webhook-edit-scope-all')).setValue(true)
    await wrapper.get(tid('webhook-scope-cancel')).trigger('click')
    expect(calls('PATCH')).toHaveLength(0)
    expect(wrapper.findAll(tid('webhook-scope-project'))).toHaveLength(2)

    await wrapper.get(tid('webhook-edit-projects')).trigger('click')
    await wrapper.get(tid('webhook-edit-scope-project-' + P2)).setValue(true)
    fetchMock.mockResolvedValueOnce(json(404, { success: false, code: 'PROJECT_NOT_FOUND', message: 'Project not found.' }))
    await wrapper.get(tid('webhook-scope-save')).trigger('click')
    await flushPromises()
    expect(wrapper.get(tid('webhook-scope-error')).text()).toBe(webhookMessages('en').errProjectMissing)
    expect(wrapper.findAll(tid('webhook-scope-project'))).toHaveLength(2)

    let finish!: (response: Response) => void
    fetchMock.mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve }))
    await wrapper.get(tid('webhook-scope-save')).trigger('click')
    expect(wrapper.get(tid('webhook-scope-save')).find(tid('inline-spinner')).exists()).toBe(true)
    expect(wrapper.get(tid('webhook-scope-save')).attributes('disabled')).toBeDefined()
    expect(JSON.parse(String(calls('PATCH').at(-1)![1].body))).toEqual({ projectIds: [P1, MISSING, P2] })
    finish(json(200, { success: true, webhook: make({ projectIds: [P1, P2] }) }))
    await flushPromises()
    expect(wrapper.find(tid('webhook-scope-editor')).exists()).toBe(false)
    expect(wrapper.findAll(tid('webhook-scope-project')).map(chip => chip.text())).toEqual(['Payments API', 'Web storefront'])
    expect(toasts()).toContain('Webhook projects saved')

    await wrapper.get(tid('webhook-edit-projects')).trigger('click')
    await wrapper.get(tid('webhook-edit-scope-all')).setValue(true)
    await wrapper.get(tid('webhook-scope-save')).trigger('click')
    await flushPromises()
    expect(JSON.parse(String(calls('PATCH').at(-1)![1].body))).toEqual({ projectIds: [] })
    expect(wrapper.get(tid('webhook-scope-all')).text()).toBe('All projects')
  })

  it('keeps webhooks usable when projects fail to load and allows retrying', async () => {
    mocks.projects.mockRejectedValueOnce(new Error('offline'))
    hooks = [make({ projectIds: [P1] })]
    const wrapper = await render()
    expect(wrapper.get(tid('webhook-create-scope-error')).text()).toContain("Couldn't load projects.")
    expect(wrapper.get(tid('webhook-scope-project')).text()).toBe(P1)
    await wrapper.get(tid('webhook-create-scope-error')).get('button').trigger('click')
    await flushPromises()
    expect(wrapper.find(tid('webhook-create-scope-error')).exists()).toBe(false)
    expect(wrapper.get(tid('webhook-scope-project')).text()).toBe('Payments API')
  })
})

describe('webhook secret rotation UI', () => {
  it('requires inline confirmation, preserves delivery history and keeps the new secret in memory', async () => {
    const confirm = vi.spyOn(window, 'confirm')
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    const wrapper = await render()
    await wrapper.get(tid('webhook-history')).trigger('click')
    await flushPromises()

    await wrapper.get(tid('webhook-rotate')).trigger('click')
    expect(wrapper.get(tid('webhook-rotate-confirm')).text()).toContain('previous signing secret will stop working immediately')
    expect(calls('POST')).toHaveLength(0)
    await wrapper.get(tid('webhook-rotate-cancel')).trigger('click')
    expect(wrapper.find(tid('webhook-rotate-confirm')).exists()).toBe(false)
    expect(calls('POST')).toHaveLength(0)

    await wrapper.get(tid('webhook-rotate')).trigger('click')
    let finish!: (response: Response) => void
    fetchMock.mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve }))
    await wrapper.get(tid('webhook-rotate-yes')).trigger('click')
    expect(wrapper.get(tid('webhook-rotate-yes')).find(tid('inline-spinner')).exists()).toBe(true)
    expect(wrapper.get(tid('webhook-rotate-cancel')).attributes('disabled')).toBeDefined()
    finish(json(200, { success: true, webhook: make({ secretPrefix: 'whsec_rotated' }), signingSecret: SECRET }))
    await flushPromises()

    const banner = wrapper.get(tid('webhook-secret-banner'))
    expect(banner.text()).toContain('New signing secret')
    expect(banner.text()).toContain('shown once')
    expect(banner.get(tid('webhook-secret')).text()).toBe(SECRET)
    expect(banner.get('bdi[dir="ltr"]').text()).toBe(SECRET)
    expect(wrapper.findAll(tid('webhook-delivery-row'))).toHaveLength(1)
    expect(fetchMock.mock.calls.filter(call => call[0] === BASE + '/hook-1/deliveries')).toHaveLength(1)
    expect(wrapper.get(tid('webhook-rotate')).attributes('disabled')).toBeDefined()
    expect(toasts()).toContain('Signing secret rotated')
    await wrapper.get(tid('webhook-copy')).trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenCalledWith(SECRET)
    expect(storageText()).not.toContain(SECRET)
    await wrapper.get(tid('webhook-dismiss')).trigger('click')
    expect(wrapper.html()).not.toContain(SECRET)
    expect(wrapper.get(tid('webhook-rotate')).attributes('disabled')).toBeUndefined()
    expect(confirm).not.toHaveBeenCalled()
  })

  it('shows rotation errors inline and discards a late secret after switching workspaces', async () => {
    const wrapper = await render('admin')
    await wrapper.get(tid('webhook-rotate')).trigger('click')
    fetchMock.mockResolvedValueOnce(json(403, { success: false, code: 'FORBIDDEN' }))
    await wrapper.get(tid('webhook-rotate-yes')).trigger('click')
    await flushPromises()
    expect(wrapper.get(tid('webhook-rotate-error')).text()).toBe(webhookMessages('en').errForbidden)
    expect(wrapper.find(tid('webhook-secret-banner')).exists()).toBe(false)

    let finish!: (response: Response) => void
    fetchMock.mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve }))
    await wrapper.get(tid('webhook-rotate-yes')).trigger('click')
    await wrapper.setProps({ workspaceId: 'ws-2' })
    await flushPromises()
    finish(json(200, { success: true, webhook: make(), signingSecret: SECRET }))
    await flushPromises()
    expect(wrapper.html()).not.toContain(SECRET)
    expect(storageText()).not.toContain(SECRET)
  })

  it('hides management controls from members', async () => {
    const wrapper = await render('member')
    expect(wrapper.find(tid('webhooks-section')).exists()).toBe(false)
    expect(wrapper.find(tid('webhook-rotate')).exists()).toBe(false)
    expect(wrapper.find(tid('webhook-edit-projects')).exists()).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(mocks.projects).not.toHaveBeenCalled()
  })
})

describe('webhook scope, rotation and activity localization', () => {
  it('covers all ten locales', () => {
    expect([...locales].sort()).toEqual(['en', 'es', 'fr', 'hi', 'it', 'ja', 'nl', 'pt', 'ur', 'zh-Hans'].sort())
  })

  it.each(locales)('%s renders translated controls and rotation activity', async locale => {
    const m = webhookMessages(locale)
    const en = webhookMessages('en')
    const keys = [
      'projectsOptional', 'projects', 'allProjects', 'projectsHint', 'noProjects', 'projectsLoadError',
      'editProjects', 'saveProjects', 'savingProjects', 'projectsSaved', 'errProjectMissing', 'rotate',
      'rotateConfirm', 'confirmRotate', 'rotating', 'rotatedTitle', 'rotatedWarning', 'rotatedToast',
      'errRotateRate', 'secretPending', 'actRotated', 'sentRotated'
    ] as const
    for (const key of keys) {
      expect(m[key].trim().length).toBeGreaterThan(0)
      if (locale !== 'en') expect(m[key]).not.toBe(en[key])
    }
    expect(m.sentRotated).toContain('{actor}')

    hooks = [make({ projectIds: [P1] })]
    const wrapper = await render('owner', locale)
    expect(wrapper.get(tid('webhook-rotate')).text()).toBe(m.rotate)
    expect(wrapper.get(tid('webhook-edit-projects')).text()).toBe(m.editProjects)
    await wrapper.get(tid('webhook-rotate')).trigger('click')
    await wrapper.get(tid('webhook-rotate-yes')).trigger('click')
    await flushPromises()
    expect(wrapper.get(tid('webhook-secret-banner')).text()).toContain(m.rotatedWarning)
    expect(wrapper.get(tid('webhook-row-url')).attributes('dir')).toBe('ltr')

    mocks.audit.mockResolvedValue({
      events: [{ id: '1', actor_user_id: 'user-2', action: 'webhook.secret_rotated', target_type: 'webhook', target_id: 'hook-1', details: { secret_prefix: 'whsec_rotated' }, created_at: '2026-12-26T08:00:00.000Z' }],
      next_cursor: null
    })
    const activity = mount(WorkspaceActivityPanel, {
      global: { stubs: { RouterLink: true } },
      props: { locale, workspaceId: 'ws-1', workspaceName: 'Core', currentRole: 'owner' }
    })
    wrappers.push(activity as unknown as VueWrapper)
    await flushPromises()
    const row = activity.get('[data-action="webhook.secret_rotated"]')
    expect(row.text()).toContain(m.sentRotated.replace('{actor}', 'Sam Designer'))
    expect(row.text()).toContain(m.actRotated)
    expect(row.text()).not.toContain('webhook.secret_rotated')
    expect(row.get('svg').classes().some(name => name.includes('lucide-key-round'))).toBe(true)
    expect(WORKSPACE_AUDIT_ACTIONS).toContain('webhook.secret_rotated')
    expect(auditActionFilterLabel('webhook.secret_rotated', dashboardMessages(locale))).toBe(m.actRotated)
    const filter = activity.get(tid('activity-action-filter'))
    expect(filter.get('option[value="webhook.secret_rotated"]').text()).toBe(m.actRotated)
    await filter.setValue('webhook.secret_rotated')
    await flushPromises()
    expect(JSON.stringify(mocks.audit.mock.calls.at(-1))).toContain('webhook.secret_rotated')
  })
})
