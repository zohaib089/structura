import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../src/services/auth', () => ({ getCurrentSession: () => ({ token: 'session-token' }) }))

const audit = vi.hoisted(() => ({ list: vi.fn() }))
vi.mock('../../src/services/workspaces', async () => {
  const actual = await vi.importActual<typeof import('../../src/services/workspaces')>('../../src/services/workspaces')
  return {
    ...actual,
    listWorkspaceAudit: (...args: unknown[]) => audit.list(...args),
    listWorkspaceMembers: async () => [{ id: 'user-2', full_name: 'Sam Designer', email: 's@example.test', role: 'admin', created_at: '2026-12-20T10:00:00.000Z' }],
    listProjects: async () => []
  }
})

import {
  createWorkspaceWebhook,
  deleteWorkspaceWebhook,
  listWebhookDeliveries,
  listWorkspaceWebhooks,
  redeliverWebhookDelivery,
  testWorkspaceWebhook,
  updateWorkspaceWebhook,
  WorkspaceWebhooksApiError,
  type WorkspaceWebhook
} from '../../src/api/workspace-webhooks'
import WorkspaceWebhooksSection from '../../src/components/dashboard/WorkspaceWebhooksSection.vue'
import WorkspaceActivityPanel from '../../src/components/dashboard/WorkspaceActivityPanel.vue'
import { webhookMessages } from '../../src/services/webhook-messages'
import { dashboardMessages } from '../../src/services/dashboard-messages'
import { useToast } from '../../src/composables/useToast'
import { WEB_LOCALES, type WebLocale } from '../../src/services/locale'

const locales = WEB_LOCALES.map(locale => locale.tag as WebLocale)
const SECRET = 'whsec_unit_test_only_signing_secret'
const BASE = '/api/workspaces/ws-1/webhooks'
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const hook = (extra: Partial<WorkspaceWebhook> = {}): WorkspaceWebhook => ({
  id: 'hook-1',
  name: 'Team notifications',
  url: 'https://hooks.example.com/private-token',
  events: ['scan.completed', 'rules.violation'],
  projectIds: [],
  secretPrefix: 'whsec_unit_t',
  enabled: true,
  lastTriggeredAt: null,
  lastStatusCode: null,
  createdAt: '2026-12-20T10:00:00.000Z',
  updatedAt: '2026-12-20T10:00:00.000Z',
  ...extra
})
const delivery = {
  id: 'delivery-1', webhookId: 'hook-1', event: 'scan.completed', payload: {},
  delivered: true, statusCode: 200, durationMs: 12, error: null, createdAt: '2026-12-20T10:00:00.000Z'
}

let fetchMock: ReturnType<typeof vi.fn>
let wrappers: VueWrapper[] = []
let hooks: WorkspaceWebhook[] = []
let limitReached = false
let failPatch = false
let testStatus = 200

function server(input: string, init: RequestInit = {}): Promise<Response> {
  const method = init.method ?? 'GET'
  const path = String(input)
  if (path === BASE && method === 'GET') return Promise.resolve(json(200, { success: true, webhooks: hooks }))
  if (path === BASE && method === 'POST') {
    if (limitReached) return Promise.resolve(json(409, { success: false, code: 'WEBHOOK_LIMIT_REACHED', message: 'Limit reached.' }))
    const created = hook({ ...(JSON.parse(String(init.body)) as Partial<WorkspaceWebhook>), id: 'hook-new' })
    hooks = [created, ...hooks]
    return Promise.resolve(json(201, { success: true, webhook: { ...created, secret: SECRET } }))
  }
  const id = path.split('/')[5]
  const current = hooks.find(item => item.id === id)
  if (!current) return Promise.resolve(json(404, { success: false, message: 'Webhook not found.' }))
  if (method === 'PATCH') {
    if (failPatch) return Promise.resolve(json(403, { success: false, code: 'FORBIDDEN', message: 'Forbidden.' }))
    Object.assign(current, JSON.parse(String(init.body)))
    return Promise.resolve(json(200, { success: true, webhook: current }))
  }
  if (method === 'DELETE') {
    hooks = hooks.filter(item => item.id !== id)
    return Promise.resolve(json(200, { success: true }))
  }
  if (method === 'POST' && path.endsWith('/test')) {
    current.lastStatusCode = testStatus
    current.lastTriggeredAt = '2026-12-26T08:00:00.000Z'
    return Promise.resolve(json(200, { success: true, delivered: testStatus === 200, statusCode: testStatus, error: testStatus === 200 ? null : 'Failed.' }))
  }
  return Promise.resolve(json(404, { success: false, message: 'Not found.' }))
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  hooks = [hook()]
  limitReached = false
  failPatch = false
  testStatus = 200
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
async function fill(wrapper: Awaited<ReturnType<typeof render>>, url = 'https://hooks.example.com/atlasmith') {
  await wrapper.get(tid('webhook-name')).setValue('  Alerts  ')
  await wrapper.get(tid('webhook-url')).setValue(url)
}
function storageText() {
  const dump = (storage: Storage) => Array.from({ length: storage.length }, (_, i) => {
    const key = storage.key(i) ?? ''
    return key + '=' + storage.getItem(key)
  }).join('\n')
  return dump(localStorage) + dump(sessionStorage)
}
const toastTitles = () => useToast().toasts.map(item => item.title)

describe('workspace webhooks API client', () => {
  it('lists, creates, updates, tests and deletes with the server contract', async () => {
    const list = await listWorkspaceWebhooks('ws-1')
    expect(list).toHaveLength(1)
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer session-token')

    const input = { name: 'Alerts', url: 'https://hooks.example.com/a', events: ['scan.completed' as const] }
    const created = await createWorkspaceWebhook('ws-1', input)
    expect(created.secret).toBe(SECRET)
    expect(created.webhook).not.toHaveProperty('secret')
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: 'POST', body: JSON.stringify(input) })

    const updated = await updateWorkspaceWebhook('ws-1', 'hook-1', { enabled: false })
    expect(updated.enabled).toBe(false)
    expect(fetchMock.mock.calls[2][0]).toBe(BASE + '/hook-1')
    expect(fetchMock.mock.calls[2][1]).toMatchObject({ method: 'PATCH', body: JSON.stringify({ enabled: false }) })

    expect(await testWorkspaceWebhook('ws-1', 'hook-1')).toEqual({ delivered: true, statusCode: 200, error: null })
    expect(fetchMock.mock.calls[3][0]).toBe(BASE + '/hook-1/test')
    expect(fetchMock.mock.calls[3][1].method).toBe('POST')

    await deleteWorkspaceWebhook('ws-1', 'hook-1')
    expect(fetchMock.mock.calls[4][0]).toBe(BASE + '/hook-1')
    expect(fetchMock.mock.calls[4][1].method).toBe('DELETE')
  })

  it('reads and redelivers deliveries and tolerates unavailable delivery endpoints', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { success: true, deliveries: [delivery] }))
    expect(await listWebhookDeliveries('ws-1', 'hook-1')).toEqual([delivery])
    expect(fetchMock.mock.calls[0][0]).toBe(BASE + '/hook-1/deliveries')

    fetchMock.mockResolvedValueOnce(json(200, { success: true, delivery }))
    expect(await redeliverWebhookDelivery('ws-1', 'hook-1', 'delivery-1')).toEqual(delivery)
    expect(fetchMock.mock.calls[1][0]).toBe(BASE + '/hook-1/deliveries/delivery-1/redeliver')
    expect(fetchMock.mock.calls[1][1].method).toBe('POST')

    fetchMock.mockResolvedValueOnce(json(404, { success: false }))
    expect(await listWebhookDeliveries('ws-1', 'hook-1')).toEqual([])
    fetchMock.mockResolvedValueOnce(json(404, { success: false }))
    expect(await redeliverWebhookDelivery('ws-1', 'hook-1', 'delivery-1')).toBeNull()

    fetchMock.mockResolvedValueOnce(json(500, { success: false, message: 'Server error' }))
    await expect(listWebhookDeliveries('ws-1', 'hook-1')).rejects.toMatchObject({ status: 500 })
  })

  it.each([
    [409, { code: 'WEBHOOK_LIMIT_REACHED', message: 'Limit reached.' }, 'WEBHOOK_LIMIT_REACHED'],
    [400, { message: 'url must use https.' }, 'INVALID_WEBHOOK_URL'],
    [400, { message: 'name must be 1 to 120 characters.' }, 'INVALID_WEBHOOK_NAME'],
    [400, { message: 'events must be a non-empty subset.' }, 'INVALID_WEBHOOK_EVENTS'],
    [403, { code: 'FORBIDDEN', message: 'Forbidden.' }, 'FORBIDDEN'],
    [429, { message: 'Too many webhook tests.' }, 'RATE_LIMITED']
  ])('preserves structured errors for status %s', async (status, body, code) => {
    fetchMock.mockResolvedValueOnce(json(status, { success: false, ...body }))
    const error = await listWorkspaceWebhooks('ws-1').catch((cause: unknown) => cause)
    expect(error).toBeInstanceOf(WorkspaceWebhooksApiError)
    expect(error).toMatchObject({ status, code, message: body.message })
  })

  it('reports network failures', async () => {
    fetchMock.mockRejectedValueOnce(new Error('offline'))
    await expect(listWorkspaceWebhooks('ws-1')).rejects.toMatchObject({ status: 0, code: 'NETWORK' })
  })
})

describe('WorkspaceWebhooksSection', () => {
  it('creates a webhook and keeps its one-time secret only in memory', async () => {
    hooks = []
    const write = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: write } })
    const wrapper = await render()
    expect(wrapper.find(tid('webhook-empty')).exists()).toBe(true)
    await fill(wrapper)
    await wrapper.get(tid('webhook-event-rules.violation')).setValue(true)
    await wrapper.get(tid('webhook-form')).trigger('submit')
    await flushPromises()

    const post = fetchMock.mock.calls.find(call => call[1]?.method === 'POST')!
    expect(JSON.parse(post[1].body)).toEqual({
      name: 'Alerts', url: 'https://hooks.example.com/atlasmith', events: ['scan.completed', 'rules.violation']
    })
    expect(wrapper.get(tid('webhook-secret')).text()).toBe(SECRET)
    expect(wrapper.get(tid('webhook-secret-banner')).text()).toContain('Shown once')
    expect(wrapper.get(tid('webhook-secret')).element.closest('bdi')?.getAttribute('dir')).toBe('ltr')
    expect(storageText()).not.toContain(SECRET)
    expect(wrapper.get(tid('webhook-row-url')).text()).toBe('https://hooks.example.com/••••••')

    await wrapper.get(tid('webhook-copy')).trigger('click')
    await flushPromises()
    expect(write).toHaveBeenCalledWith(SECRET)
    expect(wrapper.get(tid('webhook-copy')).text()).toContain('Copied')

    await wrapper.get(tid('webhook-dismiss')).trigger('click')
    expect(wrapper.html()).not.toContain(SECRET)
    expect(storageText()).not.toContain(SECRET)
  })

  it('clears the secret when the workspace changes', async () => {
    const wrapper = await render('admin')
    await fill(wrapper)
    await wrapper.get(tid('webhook-form')).trigger('submit')
    await flushPromises()
    expect(wrapper.find(tid('webhook-secret')).exists()).toBe(true)
    hooks = []
    fetchMock.mockImplementationOnce(() => Promise.resolve(json(200, { success: true, webhooks: [] })))
    await wrapper.setProps({ workspaceId: 'ws-2' })
    await flushPromises()
    expect(wrapper.html()).not.toContain(SECRET)
  })

  it('shows inline client validation and server limit errors', async () => {
    const wrapper = await render()
    await fill(wrapper, 'http://hooks.example.com/insecure')
    await wrapper.get(tid('webhook-event-scan.completed')).setValue(false)
    await wrapper.get(tid('webhook-form')).trigger('submit')
    await flushPromises()
    const errors = wrapper.get(tid('webhook-create-error')).text()
    expect(errors).toContain(webhookMessages('en').errUrl)
    expect(errors).toContain(webhookMessages('en').errEvents)
    expect(fetchMock.mock.calls.some(call => call[1]?.method === 'POST')).toBe(false)

    limitReached = true
    await fill(wrapper)
    await wrapper.get(tid('webhook-event-scan.completed')).setValue(true)
    await wrapper.get(tid('webhook-form')).trigger('submit')
    await flushPromises()
    expect(wrapper.get(tid('webhook-create-error')).text()).toContain(webhookMessages('en').errLimit)
    expect(wrapper.find(tid('webhook-secret')).exists()).toBe(false)
  })

  it('toggles optimistically and rolls back a failed update', async () => {
    const wrapper = await render()
    await wrapper.get(tid('webhook-toggle')).trigger('click')
    await flushPromises()
    expect(wrapper.get(tid('webhook-toggle')).attributes('aria-checked')).toBe('false')
    expect(toastTitles()).toContain('Webhook paused')

    failPatch = true
    await wrapper.get(tid('webhook-toggle')).trigger('click')
    await flushPromises()
    expect(wrapper.get(tid('webhook-toggle')).attributes('aria-checked')).toBe('false')
    expect(wrapper.get(tid('webhook-action-error')).text()).toContain(webhookMessages('en').errForbidden)
  })

  it('sends tests and updates the delivery badge for success and failure', async () => {
    const wrapper = await render()
    expect(wrapper.get(tid('webhook-delivery')).text()).toContain('Never triggered')
    await wrapper.get(tid('webhook-test')).trigger('click')
    await flushPromises()
    expect(wrapper.get(tid('webhook-status')).text()).toBe('200 OK')
    expect(wrapper.get(tid('webhook-status')).classes()).toContain('hooks__badge--ok')
    expect(toastTitles()).toContain('Test delivery succeeded')

    testStatus = 500
    await wrapper.get(tid('webhook-test')).trigger('click')
    await flushPromises()
    expect(wrapper.get(tid('webhook-status')).text()).toBe('500')
    expect(wrapper.get(tid('webhook-status')).classes()).toContain('hooks__badge--fail')
    expect(toastTitles()).toContain('Test delivery failed')
  })

  it('deletes only after inline confirmation', async () => {
    const confirm = vi.fn()
    vi.stubGlobal('confirm', confirm)
    const wrapper = await render()
    await wrapper.get(tid('webhook-delete')).trigger('click')
    await wrapper.get(tid('webhook-delete-cancel')).trigger('click')
    expect(wrapper.find(tid('webhook-delete-confirm')).exists()).toBe(false)
    expect(hooks).toHaveLength(1)

    await wrapper.get(tid('webhook-delete')).trigger('click')
    await wrapper.get(tid('webhook-delete-yes')).trigger('click')
    await flushPromises()
    expect(wrapper.find(tid('webhook-empty')).exists()).toBe(true)
    expect(toastTitles()).toContain('Webhook deleted')
    expect(confirm).not.toHaveBeenCalled()
  })

  it('shows an empty delivery history when the endpoint is unavailable', async () => {
    const wrapper = await render()
    await wrapper.get(tid('webhook-history')).trigger('click')
    await flushPromises()
    expect(wrapper.get(tid('webhook-history-panel')).text()).toContain('No deliveries yet.')
  })

  it.each(['member', ''])('hides webhook management from non-admin role "%s"', async role => {
    const wrapper = await render(role)
    expect(wrapper.find(tid('webhooks-section')).exists()).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('isolates URLs and status codes in Urdu', async () => {
    hooks = [hook({ lastStatusCode: 200, lastTriggeredAt: '2026-12-26T08:00:00.000Z' })]
    const wrapper = await render('owner', 'ur')
    expect(wrapper.get(tid('webhook-url')).attributes('dir')).toBe('ltr')
    expect(wrapper.get(tid('webhook-row-url')).attributes('dir')).toBe('ltr')
    expect(wrapper.get(tid('webhook-status')).get('bdi').attributes('dir')).toBe('ltr')
  })
})

describe('webhook localization and activity', () => {
  it('provides complete translations in all ten locales', () => {
    expect([...locales].sort()).toEqual(['en', 'es', 'fr', 'hi', 'it', 'ja', 'nl', 'pt', 'ur', 'zh-Hans'].sort())
    const en = webhookMessages('en')
    for (const locale of locales) {
      const messages = webhookMessages(locale)
      expect(Object.keys(messages).sort()).toEqual(Object.keys(en).sort())
      for (const value of Object.values(messages)) {
        expect(value.trim().length).toBeGreaterThan(0)
        expect(value).not.toMatch(/Structura/i)
      }
      for (const key of ['sentCreated', 'sentUpdated', 'sentDeleted', 'sentCreatedNamed'] as const) {
        expect(messages[key]).toContain('{actor}')
      }
      expect(messages.sentCreatedNamed).toContain('{name}')
      if (locale !== 'en') {
        expect(messages.intro).not.toBe(en.intro)
        expect(messages.secretWarning).not.toBe(en.secretWarning)
      }
    }
  })

  it.each(locales)('%s renders localized webhook activity and filters', async locale => {
    audit.list.mockResolvedValue({
      events: [
        { id: '1', actor_user_id: 'user-2', action: 'webhook.created', target_type: 'webhook', target_id: 'h1', details: { name: 'Alerts' }, created_at: '2026-12-26T08:00:00.000Z' },
        { id: '2', actor_user_id: 'user-2', action: 'webhook.updated', target_type: 'webhook', target_id: 'h1', details: { fields: ['enabled'] }, created_at: '2026-12-26T07:00:00.000Z' },
        { id: '3', actor_user_id: 'user-2', action: 'webhook.deleted', target_type: 'webhook', target_id: 'h1', details: {}, created_at: '2026-12-26T06:00:00.000Z' }
      ],
      next_cursor: null
    })
    const wrapper = mount(WorkspaceActivityPanel, {
      global: { stubs: { RouterLink: true } },
      props: { locale, workspaceId: 'ws-1', workspaceName: 'Core', currentRole: 'owner' }
    })
    wrappers.push(wrapper as unknown as VueWrapper)
    await flushPromises()
    const d = dashboardMessages(locale)
    const expected = [
      ['webhook.created', d.activityWebhookCreated('Sam Designer', '\u2068Alerts\u2069'), d.activityActionWebhookCreated, 'lucide-webhook'],
      ['webhook.updated', d.activityWebhookUpdated('Sam Designer'), d.activityActionWebhookUpdated, 'lucide-settings-2'],
      ['webhook.deleted', d.activityWebhookDeleted('Sam Designer'), d.activityActionWebhookDeleted, 'lucide-trash']
    ]
    for (const [action, sentence, badge, icon] of expected) {
      const row = wrapper.get(`[data-action="${action}"]`)
      expect(row.text()).toContain(sentence)
      expect(row.text()).toContain(badge)
      expect(row.get('svg').classes().some(name => name.includes(icon))).toBe(true)
      expect(wrapper.get(`${tid('activity-action-filter')} option[value="${action}"]`).text()).toBe(badge)
      expect(row.text()).not.toContain(action)
    }
  })
})

describe('webhook delivery history and redelivery', () => {
  const failed = { ...delivery, id: 'delivery-2', event: 'rules.violation', delivered: false, statusCode: 502, durationMs: 340, error: 'Endpoint responded with HTTP 502.', createdAt: '2026-12-19T10:00:00.000Z' }
  const network = { ...delivery, id: 'delivery-3', event: 'webhook.test', delivered: false, statusCode: null, durationMs: 0, error: 'Delivery timed out.', createdAt: '2026-12-18T10:00:00.000Z' }

  function historyServer(initial: Array<Record<string, unknown>>, redeliver: () => Promise<Response>) {
    fetchMock.mockImplementation((input: string, init: RequestInit = {}) => {
      if (input === BASE + '/hook-1/deliveries') return Promise.resolve(json(200, { success: true, deliveries: initial }))
      if (input.endsWith('/redeliver')) return redeliver()
      return server(input, init)
    })
  }

  it('maps the delivery contract and rate-limit response', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { success: true, deliveries: [delivery, failed, network] }))
    expect(await listWebhookDeliveries('ws-1', 'hook-1', 50)).toEqual([delivery, failed, network])
    expect(fetchMock.mock.calls[0][0]).toBe(BASE + '/hook-1/deliveries?limit=50')
    await expect(listWebhookDeliveries('ws-1', 'hook-1', 51)).rejects.toBeInstanceOf(RangeError)

    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ success: false, message: 'Too many webhook tests. Try again later.' }), {
      status: 429, headers: { 'content-type': 'application/json', 'retry-after': '120' }
    }))
    await expect(redeliverWebhookDelivery('ws-1', 'hook-1', 'delivery-1')).rejects.toMatchObject({
      status: 429, code: 'RATE_LIMITED', retryAfterSeconds: 120
    })

    fetchMock.mockResolvedValueOnce(json(200, { success: true, delivery: { ...delivery, webhookId: 'other-hook' } }))
    await expect(redeliverWebhookDelivery('ws-1', 'hook-1', 'delivery-1')).rejects.toMatchObject({ code: 'INVALID_RESPONSE' })
    fetchMock.mockResolvedValueOnce(json(500, { success: false, message: 'Webhook redelivery could not be recorded.' }))
    await expect(redeliverWebhookDelivery('ws-1', 'hook-1', 'delivery-1')).rejects.toMatchObject({ status: 500 })
  })

  it('renders deliveries and prepends a redelivery without reloading history', async () => {
    let finish!: (response: Response) => void
    historyServer([delivery, failed, network], () => new Promise<Response>(resolve => { finish = resolve }))
    const wrapper = await render()
    await wrapper.get(tid('webhook-history')).trigger('click')
    await flushPromises()
    const rows = () => wrapper.findAll(tid('webhook-delivery-row'))
    expect(rows().map(row => row.get(tid('delivery-event')).text())).toEqual(['Scan completed', 'Architecture rule violation', 'Test ping'])
    expect(rows()[0]!.get(tid('delivery-status')).classes()).toContain('hooks__badge--ok')
    expect(rows()[1]!.get(tid('delivery-status')).text()).toBe('502')
    expect(rows()[1]!.get(tid('delivery-status')).classes()).toContain('hooks__badge--fail')
    expect(rows()[1]!.get(tid('delivery-error')).text()).toBe('Delivery failed')
    expect(rows()[1]!.get(tid('delivery-duration')).text()).toBe('340 ms')
    expect(rows()[2]!.get(tid('delivery-status')).text()).toBe('Network error')
    expect(rows()[2]!.get(tid('delivery-duration')).text()).toBe('0 ms')
    expect(rows()[2]!.get(tid('delivery-error')).text()).toBe('Delivery timed out.')
    expect(rows()[0]!.get('time').attributes('datetime')).toBe(delivery.createdAt)

    await rows()[1]!.get(tid('webhook-redeliver')).trigger('click')
    expect(rows()[1]!.get(tid('webhook-redeliver')).attributes('disabled')).toBeDefined()
    expect(rows()[1]!.get(tid('webhook-redeliver')).find(tid('inline-spinner')).exists()).toBe(true)
    expect(rows()[0]!.get(tid('webhook-redeliver')).find(tid('inline-spinner')).exists()).toBe(false)

    finish(json(200, { success: true, delivery: { ...delivery, id: 'delivery-new', event: 'rules.violation', createdAt: '2026-12-26T09:00:00.000Z' } }))
    await flushPromises()
    expect(rows().map(row => row.attributes('data-delivery-id'))).toEqual(['delivery-new', 'delivery-1', 'delivery-2', 'delivery-3'])
    expect(wrapper.get(tid('webhook-status')).text()).toBe('200 OK')
    expect(wrapper.get(tid('webhook-delivery')).get('time').attributes('datetime')).toBe('2026-12-26T09:00:00.000Z')
    expect(toastTitles()).toContain('Delivery resent')
    expect(fetchMock.mock.calls.filter(call => call[0] === BASE + '/hook-1/deliveries')).toHaveLength(1)
  })

  it('shows an inline error and toast when redelivery is rate limited', async () => {
    historyServer([delivery], async () => json(429, { success: false, message: 'Too many webhook tests. Try again later.' }))
    const wrapper = await render()
    await wrapper.get(tid('webhook-history')).trigger('click')
    await flushPromises()
    await wrapper.get(tid('webhook-redeliver')).trigger('click')
    await flushPromises()
    const message = webhookMessages('en').errRedeliverRate
    expect(wrapper.get(tid('webhook-redeliver-error')).text()).toBe(message)
    expect(toastTitles()).toContain(message)
    expect(wrapper.findAll(tid('webhook-delivery-row'))).toHaveLength(1)
    expect(wrapper.get(tid('webhook-redeliver')).attributes('disabled')).toBeUndefined()
  })

  it('shows a clean empty history', async () => {
    historyServer([], async () => json(500, { success: false }))
    const wrapper = await render()
    await wrapper.get(tid('webhook-history')).trigger('click')
    await flushPromises()
    expect(wrapper.get(tid('webhook-history-empty')).text()).toBe('No deliveries yet.')
  })

  it.each(locales)('%s localizes delivery history and isolates technical values', async locale => {
    historyServer([
      delivery,
      { ...failed, event: 'architecture.rule_violation' },
      { ...network, event: 'test', statusCode: 0 }
    ], async () => json(429, { success: false, message: 'Too many webhook tests. Try again later.' }))
    const wrapper = await render('owner', locale)
    await wrapper.get(tid('webhook-history')).trigger('click')
    await flushPromises()
    const m = webhookMessages(locale)
    const rows = wrapper.findAll(tid('webhook-delivery-row'))
    expect(rows.map(row => row.get(tid('delivery-event')).text())).toEqual([m.scanCompleted, m.violation, m.testPing])
    expect(rows[0]!.get(tid('delivery-status')).get('bdi').attributes('dir')).toBe('ltr')
    expect(rows[0]!.get(tid('delivery-duration')).get('bdi').attributes('dir')).toBe('ltr')
    expect(rows[2]!.get(tid('delivery-status')).text()).toBe(m.networkError)
    if (locale !== 'en') {
      for (const key of ['testPing', 'networkError', 'redelivering', 'errRedeliverRate', 'errTimeout', 'noHistory'] as const) {
        expect(m[key]).not.toBe(webhookMessages('en')[key])
      }
    }
    expect(m.errRedeliverRate.length).toBeLessThanOrEqual(60)
  })
})
