import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../src/services/auth', () => ({ getCurrentSession: () => ({ token: 'session-token' }) }))
const mocks = vi.hoisted(() => ({ audit: vi.fn() }))
vi.mock('../../src/services/workspaces', async () => {
  const actual = await vi.importActual<typeof import('../../src/services/workspaces')>('../../src/services/workspaces')
  return {
    ...actual,
    listWorkspaceAudit: (...args: unknown[]) => mocks.audit(...args),
    listWorkspaceMembers: async () => [{ id: 'user-2', full_name: 'Sam Designer', email: 's@example.test', role: 'admin', created_at: '2026-12-20T10:00:00.000Z' }],
    listProjects: async () => []
  }
})

import { rotateWorkspaceApiToken } from '../../src/api/api-tokens'
import ApiTokensSection from '../../src/components/dashboard/ApiTokensSection.vue'
import WorkspaceActivityPanel from '../../src/components/dashboard/WorkspaceActivityPanel.vue'
import { apiTokenMessages } from '../../src/services/api-token-messages'
import { dashboardMessages } from '../../src/services/dashboard-messages'
import { auditNameLookup, formatAuditSentence } from '../../src/services/workspace-audit'
import { WORKSPACE_AUDIT_ACTIONS } from '../../src/services/workspaces'
import { WEB_LOCALES, type WebLocale } from '../../src/services/locale'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const ID1 = '11111111-1111-4111-8111-111111111111'
const ID2 = '22222222-2222-4222-8222-222222222222'
const ID3 = '33333333-3333-4333-8333-333333333333'
const ID4 = '44444444-4444-4444-8444-444444444444'
const SECRET = 'atm_rotated_unit_test_only'
const row = (extra: Record<string, unknown> = {}) => ({
  id: ID1, label: 'GitHub Actions', tokenPrefix: 'atm_AbCdEfGh', scopes: ['scans:read', 'rules:read'],
  expiresAt: '2099-01-01T00:00:00.000Z', lastUsedAt: null, revokedAt: null, createdAt: '2026-12-20T10:00:00.000Z', status: 'active', ...extra
})
const replacement = () => row({ id: ID4, tokenPrefix: 'atm_rotated', createdAt: '2026-12-26T10:00:00.000Z' })
const success = () => ({ success: true, token: replacement(), plaintext: SECRET, rotatedFromTokenId: ID1 })
const initial = () => [
  row({ id: ID2, label: 'Nightly' }),
  row(),
  row({ id: ID3, label: 'Stale', expiresAt: '2020-01-01T00:00:00.000Z', status: 'expired' }),
  row({ id: 'revoked', label: 'Old', revokedAt: '2026-12-21T00:00:00.000Z', status: 'revoked' })
]
const en = apiTokenMessages('en')
const tid = (id: string) => '[data-testid="' + id + '"]'
let fetchMock: ReturnType<typeof vi.fn>
let wrappers: VueWrapper[] = []

beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function mountTokens(role = 'owner', locale: WebLocale = 'en') {
  fetchMock.mockResolvedValueOnce(json(200, { success: true, apiTokens: initial() }))
  const w = mount(ApiTokensSection, { props: { locale, workspaceId: 'ws', role }, attachTo: document.body })
  wrappers.push(w as unknown as VueWrapper)
  await flushPromises()
  return w
}
const tokenRow = (w: Awaited<ReturnType<typeof mountTokens>>, id: string) => w.get('[data-token-id="' + id + '"]')

describe('rotateWorkspaceApiToken', () => {
  it('posts to the rotation endpoint and reads the merged response contract', async () => {
    fetchMock.mockResolvedValueOnce(json(200, success()))
    const result = await rotateWorkspaceApiToken('ws 1', 'token/1')
    expect(fetchMock.mock.calls[0][0]).toBe('/api/workspaces/ws%201/api-tokens/token%2F1/rotate')
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'POST', cache: 'no-store', headers: { Authorization: 'Bearer session-token' } })
    expect(result.plaintext).toBe(SECRET)
    expect(result.rotatedFromTokenId).toBe(ID1)
    expect(result.token.id).toBe(ID4)
    expect(result.token).not.toHaveProperty('plaintext')
  })

  it.each([
    [409, 'TOKEN_REVOKED'], [409, 'TOKEN_EXPIRED'], [403, 'FORBIDDEN'], [400, 'INVALID_ID']
  ])('preserves structured errors (%i %s)', async (status, code) => {
    fetchMock.mockResolvedValueOnce(json(status, { success: false, code, message: 'Server message' }))
    await expect(rotateWorkspaceApiToken('ws', ID1)).rejects.toMatchObject({ name: 'ApiTokenError', status, code, message: 'Server message' })
  })

  it('rejects incomplete responses', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { success: true, token: replacement(), rotatedFromTokenId: ID1 }))
    await expect(rotateWorkspaceApiToken('ws', ID1)).rejects.toThrow('Unexpected response')
  })
})

describe('ApiTokensSection rotation', () => {
  it.each(['owner', 'admin'])('lets %s confirm inline, reveals once and updates the list in place', async role => {
    const confirm = vi.fn()
    vi.stubGlobal('confirm', confirm)
    const w = await mountTokens(role)
    expect(tokenRow(w, ID3).find(tid('api-token-rotate')).exists()).toBe(false)
    expect(tokenRow(w, 'revoked').find(tid('api-token-rotate')).exists()).toBe(false)
    await tokenRow(w, ID1).get(tid('api-token-rotate')).trigger('click')
    expect(tokenRow(w, ID1).get(tid('api-token-rotate-confirm')).text()).toContain(en.rotateConfirm)
    await w.get(tid('api-token-rotate-cancel')).trigger('click')
    expect(w.find(tid('api-token-rotate-confirm')).exists()).toBe(false)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    await tokenRow(w, ID1).get(tid('api-token-rotate')).trigger('click')
    let finish!: (r: Response) => void
    fetchMock.mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve }))
    await w.get(tid('api-token-rotate-yes')).trigger('click')
    expect(w.get(tid('api-token-rotate-yes')).attributes('aria-busy')).toBe('true')
    expect(w.get(tid('api-token-rotate-yes')).find(tid('inline-spinner')).exists()).toBe(true)
    await w.get(tid('api-token-rotate-yes')).trigger('click')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    finish(json(200, success()))
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(w.findAll(tid('api-token-row')).map(r => r.attributes('data-token-id'))).toEqual([ID4, ID2, ID1, ID3, 'revoked'])
    expect(tokenRow(w, ID4).attributes('data-status')).toBe('active')
    expect(tokenRow(w, ID1).attributes('data-status')).toBe('revoked')
    expect(tokenRow(w, ID1).get(tid('api-token-revoked-at')).text()).not.toBe('—')
    expect(tokenRow(w, ID1).find(tid('api-token-rotate')).exists()).toBe(false)
    const banner = w.get(tid('api-token-created'))
    expect(banner.text()).toContain(en.rotatedTitle)
    expect(banner.text()).toContain(en.rotatedWarning)
    expect(banner.get(tid('api-token-raw')).text()).toBe(SECRET)
    expect(w.get(tid('api-token-list')).text()).not.toContain(SECRET)
    expect(JSON.stringify([localStorage, sessionStorage])).not.toContain(SECRET)
    const storage = (s: Storage) => Array.from({ length: s.length }, (_, i) => s.getItem(s.key(i) ?? '')).join(' ')
    expect(storage(localStorage) + storage(sessionStorage)).not.toContain(SECRET)

    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    await banner.get(tid('api-token-copy')).trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenCalledWith(SECRET)
    await banner.get(tid('api-token-dismiss')).trigger('click')
    expect(w.html()).not.toContain(SECRET)
    expect(confirm).not.toHaveBeenCalled()
  })

  it('hides rotation from members', async () => {
    const w = mount(ApiTokensSection, { props: { locale: 'en', workspaceId: 'ws', role: 'member' } })
    wrappers.push(w as unknown as VueWrapper)
    await flushPromises()
    expect(w.find(tid('api-token-rotate')).exists()).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    ['TOKEN_REVOKED', 'revoked', 'rotateRevokedError'],
    ['TOKEN_EXPIRED', 'expired', 'rotateExpiredError']
  ] as const)('shows a localized error and refreshes after 409 %s', async (code, status, key) => {
    const w = await mountTokens('admin', 'ur')
    await tokenRow(w, ID1).get(tid('api-token-rotate')).trigger('click')
    fetchMock.mockResolvedValueOnce(json(409, { success: false, code, message: 'English server message' }))
    const latest = initial().map(t => t.id === ID1 ? { ...t, status, revokedAt: status === 'revoked' ? '2026-12-26T09:00:00.000Z' : null } : t)
    fetchMock.mockResolvedValueOnce(json(200, { success: true, apiTokens: latest }))
    await w.get(tid('api-token-rotate-yes')).trigger('click')
    await flushPromises()
    expect(tokenRow(w, ID1).get(tid('api-token-rotate-error')).text()).toBe(apiTokenMessages('ur')[key])
    expect(tokenRow(w, ID1).attributes('data-status')).toBe(status)
    expect(tokenRow(w, ID1).find(tid('api-token-rotate')).exists()).toBe(false)
    expect(w.find(tid('api-token-created')).exists()).toBe(false)
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('keeps the conflict state when refreshing fails and allows retry after other errors', async () => {
    const w = await mountTokens()
    await tokenRow(w, ID1).get(tid('api-token-rotate')).trigger('click')
    fetchMock.mockRejectedValueOnce(new Error('offline'))
    await w.get(tid('api-token-rotate-yes')).trigger('click')
    await flushPromises()
    expect(w.get(tid('api-token-rotate-error')).text()).toBe(en.rotateError)
    expect(w.get(tid('api-token-rotate-yes')).attributes('disabled')).toBeUndefined()

    fetchMock.mockResolvedValueOnce(json(409, { success: false, code: 'TOKEN_EXPIRED', message: 'Expired' }))
    fetchMock.mockRejectedValueOnce(new Error('offline'))
    await w.get(tid('api-token-rotate-yes')).trigger('click')
    await flushPromises()
    expect(tokenRow(w, ID1).attributes('data-status')).toBe('expired')
    expect(w.get(tid('api-token-rotate-error')).text()).toBe(en.rotateExpiredError)
  })

  it('does not reveal a rotated token after switching workspaces', async () => {
    const w = await mountTokens()
    await tokenRow(w, ID1).get(tid('api-token-rotate')).trigger('click')
    let finish!: (r: Response) => void
    fetchMock.mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve }))
    await w.get(tid('api-token-rotate-yes')).trigger('click')
    fetchMock.mockResolvedValueOnce(json(200, { success: true, apiTokens: [] }))
    await w.setProps({ workspaceId: 'other' })
    await flushPromises()
    finish(json(200, success()))
    await flushPromises()
    expect(w.html()).not.toContain(SECRET)
    expect(w.findAll(tid('api-token-row'))).toHaveLength(0)
  })
})

describe('API token rotation activity and translations', () => {
  const locales = WEB_LOCALES.map(locale => locale.tag as WebLocale)
  it('covers all ten locales', () => {
    expect([...locales].sort()).toEqual(['en', 'es', 'fr', 'hi', 'it', 'ja', 'nl', 'pt', 'ur', 'zh-Hans'].sort())
  })

  it.each(locales)('renders and filters api_token.rotated in %s', async locale => {
    const m = apiTokenMessages(locale)
    const keys = ['rotate', 'rotateConfirm', 'rotateConfirmButton', 'rotating', 'rotatedTitle', 'rotatedWarning', 'rotateError', 'rotateRevokedError', 'rotateExpiredError', 'activityApiTokenRotated', 'activityApiTokenRotatedNamed', 'activityActionApiTokenRotated'] as const
    for (const key of keys) {
      expect(m[key].trim()).not.toBe('')
      if (locale !== 'en') expect(m[key]).not.toBe(en[key])
    }
    expect(m.activityApiTokenRotated).toContain('{actor}')
    expect(m.activityApiTokenRotatedNamed).toContain('{actor}')
    expect(m.activityApiTokenRotatedNamed).toContain('{name}')

    const event = { id: '1', actor_user_id: 'user-2', action: 'api_token.rotated', target_type: 'api_token', target_id: ID4, details: { previousTokenId: ID1, newTokenId: ID4, name: 'GitHub Actions', scopes: ['scans:read'], tokenPrefix: 'atm_rotated' }, created_at: '2026-12-26T08:00:00.000Z' }
    mocks.audit.mockResolvedValue({ events: [event], next_cursor: null })
    const activity = mount(WorkspaceActivityPanel, {
      global: { stubs: { RouterLink: true } },
      props: { locale, workspaceId: 'ws', workspaceName: 'Core', currentRole: 'owner' }
    })
    wrappers.push(activity as unknown as VueWrapper)
    await flushPromises()
    const r = activity.get('[data-action="api_token.rotated"]')
    expect(r.text()).toContain('Sam Designer')
    expect(r.text()).toContain('GitHub Actions')
    expect(r.text()).not.toContain('{')
    expect(r.text()).not.toContain('api_token.rotated')
    expect(r.get(tid('activity-category')).text()).toBe(m.activityActionApiTokenRotated)
    expect(r.get('svg').classes().some(name => name.includes('lucide-refresh-cw'))).toBe(true)
    expect(WORKSPACE_AUDIT_ACTIONS).toContain('api_token.rotated')
    const filter = activity.get(tid('activity-action-filter'))
    expect(filter.get('option[value="api_token.rotated"]').text()).toBe(m.activityActionApiTokenRotated)
    await filter.setValue('api_token.rotated')
    await flushPromises()
    expect(JSON.stringify(mocks.audit.mock.calls.at(-1))).toContain('api_token.rotated')

    const messages = dashboardMessages(locale)
    const fallback = formatAuditSentence({ ...event, details: {} }, messages, auditNameLookup([], []))
    expect(fallback).toBe(m.activityApiTokenRotated.replace('{actor}', () => messages.activitySomeone))
  })
})
