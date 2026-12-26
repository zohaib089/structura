import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../src/services/auth', () => ({ getCurrentSession: () => ({ token: 'session-token' }) }))

import { ApiTokenError, createApiToken, deriveApiTokenStatus, listApiTokens, parseApiToken, revokeApiToken } from '../../src/api/api-tokens'
import ApiTokensSection from '../../src/components/dashboard/ApiTokensSection.vue'
import { apiTokenMessages } from '../../src/services/api-token-messages'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const ID1 = '11111111-1111-4111-8111-111111111111'
const ID2 = '22222222-2222-4222-8222-222222222222'
const row = (extra: Record<string, unknown> = {}) => ({
  id: ID1, label: 'GitHub Actions', tokenPrefix: 'atm_AbCdEfGh', scopes: ['scans:read', 'scans:write'],
  expiresAt: '2099-01-01T00:00:00.000Z', lastUsedAt: null, revokedAt: null, createdAt: '2026-12-20T10:00:00.000Z', status: 'active', ...extra
})
const en = apiTokenMessages('en')

let fetchMock: ReturnType<typeof vi.fn>
beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

describe('api tokens client', () => {
  it('lists tokens with the session header and normalizes rows', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { success: true, apiTokens: [row({ scopes: ['scans:read', 'bogus'], tokenHash: 'x' }), { nope: 1 }] }))
    const list = await listApiTokens('ws 1')
    expect(fetchMock.mock.calls[0][0]).toBe('/api/workspaces/ws%201/api-tokens')
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer session-token')
    expect(list).toHaveLength(1)
    expect(list[0].scopes).toEqual(['scans:read'])
    expect(list[0]).not.toHaveProperty('tokenHash')
  })

  it('creates with a trimmed label and canonical scope order, returning the raw token', async () => {
    fetchMock.mockResolvedValueOnce(json(201, { success: true, apiToken: { ...row(), token: 'atm_secret' } }))
    const created = await createApiToken('ws', { label: '  CI  ', expiresInDays: null, scopes: ['scans:write', 'scans:read'] })
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ label: 'CI', expiresInDays: null, scopes: ['scans:read', 'scans:write'] })
    expect(fetchMock.mock.calls[0][1].method).toBe('POST')
    expect(created.token).toBe('atm_secret')
  })

  it('rejects invalid input before calling the API', async () => {
    await expect(createApiToken('ws', { label: '  ', expiresInDays: 30, scopes: ['scans:read'] })).rejects.toBeInstanceOf(ApiTokenError)
    await expect(createApiToken('ws', { label: 'x'.repeat(121), expiresInDays: 30, scopes: ['scans:read'] })).rejects.toThrow()
    await expect(createApiToken('ws', { label: 'ok', expiresInDays: 30, scopes: [] })).rejects.toThrow('scope')
    await expect(createApiToken('ws', { label: 'ok', expiresInDays: 7 as never, scopes: ['scans:read'] })).rejects.toThrow()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('revokes via DELETE and surfaces server errors with status', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { success: true, apiToken: row({ revokedAt: '2026-12-22T00:00:00.000Z', status: 'revoked' }) }))
    const revoked = await revokeApiToken('ws', ID1)
    expect(fetchMock.mock.calls[0][1].method).toBe('DELETE')
    expect(fetchMock.mock.calls[0][0]).toBe(`/api/workspaces/ws/api-tokens/${ID1}`)
    expect(revoked.status).toBe('revoked')
    fetchMock.mockResolvedValueOnce(json(403, { success: false, message: 'Only workspace owners and admins can manage API tokens.' }))
    await expect(listApiTokens('ws')).rejects.toMatchObject({ status: 403 })
  })

  it('derives Active / Revoked / Expired', () => {
    const now = new Date('2026-12-22T00:00:00Z')
    expect(deriveApiTokenStatus({ revokedAt: null, expiresAt: null }, now)).toBe('active')
    expect(deriveApiTokenStatus({ revokedAt: null, expiresAt: '2026-12-21T00:00:00Z' }, now)).toBe('expired')
    expect(deriveApiTokenStatus({ revokedAt: '2026-12-01T00:00:00Z', expiresAt: '2026-12-21T00:00:00Z' }, now)).toBe('revoked')
    expect(parseApiToken(row({ status: 'active', expiresAt: '2020-01-01T00:00:00Z' }))?.status).toBe('expired')
  })
})

describe('ApiTokensSection', () => {
  const mountIt = (role: string) => mount(ApiTokensSection, { props: { locale: 'en', workspaceId: 'ws', role } })

  it('is hidden for regular members and makes no API calls', async () => {
    const wrapper = mountIt('member')
    await flushPromises()
    expect(wrapper.find('[data-testid="api-tokens-section"]').exists()).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('shows the empty state, validates label and scopes, creates, copies and lists', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { success: true, apiTokens: [] }))
    const wrapper = mountIt('owner')
    await flushPromises()
    expect(wrapper.get('[data-testid="api-token-empty"]').text()).toBe(en.empty)
    const button = wrapper.get('[data-testid="api-token-create"]')
    expect(button.attributes('disabled')).toBeDefined()
    await wrapper.get('[data-testid="api-token-label"]').setValue('  Deploy CI ')
    await wrapper.get('[data-testid="api-token-scope-scans-read"]').setValue(false)
    expect(wrapper.get('[data-testid="api-token-scope-error"]').text()).toBe(en.scopeRequired)
    expect(button.attributes('disabled')).toBeDefined()
    await wrapper.get('[data-testid="api-token-scope-scans-write"]').setValue(true)
    await wrapper.get('[data-testid="api-token-expiry"]').setValue('365')
    fetchMock.mockResolvedValueOnce(json(201, { success: true, apiToken: { ...row({ id: ID2, label: 'Deploy CI', scopes: ['scans:write'] }), token: 'atm_rawSecretValue' } }))
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ label: 'Deploy CI', expiresInDays: 365, scopes: ['scans:write'] })
    const banner = wrapper.get('[data-testid="api-token-created"]')
    expect(banner.text()).toContain(en.createdWarning)
    expect(banner.get('bdi').attributes('dir')).toBe('ltr')
    expect(banner.get('bdi').text()).toBe('atm_rawSecretValue')
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    await wrapper.get('[data-testid="api-token-copy"]').trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenCalledWith('atm_rawSecretValue')
    expect(wrapper.get('[data-testid="api-token-copy"]').text()).toBe(en.copied)
    expect(wrapper.findAll('[data-testid="api-token-row"]')).toHaveLength(1)
    expect(wrapper.html()).not.toContain('atm_rawSecretValue</bdi></code></div></li>')
  })

  it('shows label validation after blur', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { success: true, apiTokens: [] }))
    const wrapper = mountIt('admin')
    await flushPromises()
    await wrapper.get('[data-testid="api-token-label"]').trigger('blur')
    expect(wrapper.get('[data-testid="api-token-label-error"]').text()).toBe(en.labelRequired)
  })

  it('renders status, Never used vs last used, and revokes after inline confirmation', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { success: true, apiTokens: [
      row(),
      row({ id: ID2, label: 'Old', lastUsedAt: '2026-12-01T00:00:00.000Z', revokedAt: '2026-12-02T00:00:00.000Z', status: 'revoked', expiresAt: null }),
      row({ id: '33333333-3333-4333-8333-333333333333', label: 'Stale', expiresAt: '2020-01-01T00:00:00.000Z' })
    ] }))
    const wrapper = mountIt('owner')
    await flushPromises()
    const rows = wrapper.findAll('[data-testid="api-token-row"]')
    expect(rows.map(r => r.get('[data-testid="api-token-status"]').text())).toEqual([en.statusActive, en.statusRevoked, en.statusExpired])
    expect(rows[0].get('[data-testid="api-token-prefix"] bdi').attributes('dir')).toBe('ltr')
    expect(rows[0].get('[data-testid="api-token-last-used"]').text()).toBe(en.neverUsed)
    expect(rows[1].get('[data-testid="api-token-last-used"]').text()).not.toBe(en.neverUsed)
    expect(rows[1].get('[data-testid="api-token-expires"]').text()).toBe(en.noExpiry)
    expect(rows[0].findAll('[data-testid="api-token-scope"]').map(p => p.text())).toEqual([en.scopeRead + ' scans:read', en.scopeWrite + ' scans:write'])
    expect(rows[1].find('[data-testid="api-token-revoke"]').exists()).toBe(false)
    expect(rows[2].find('[data-testid="api-token-revoke"]').exists()).toBe(false)
    await rows[0].get('[data-testid="api-token-revoke"]').trigger('click')
    expect(rows[0].get('[data-testid="api-token-revoke-confirm"]').text()).toBe(en.revokeConfirm)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    fetchMock.mockResolvedValueOnce(json(200, { success: true, apiToken: row({ revokedAt: '2026-12-22T00:00:00.000Z', status: 'revoked' }) }))
    await rows[0].get('[data-testid="api-token-revoke-yes"]').trigger('click')
    await flushPromises()
    expect(fetchMock.mock.calls[1][1].method).toBe('DELETE')
    expect(wrapper.findAll('[data-testid="api-token-status"]')[0].text()).toBe(en.statusRevoked)
  })

  it('never renders server strings as HTML', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { success: true, apiTokens: [row({ label: '<img src=x onerror=alert(1)>' })] }))
    const wrapper = mountIt('owner')
    await flushPromises()
    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.text()).toContain('<img src=x onerror=alert(1)>')
  })

  it('uses Atlasmith (never Structura) in every locale', () => {
    for (const locale of ['en', 'pt', 'it', 'fr', 'nl', 'es', 'ja', 'zh-Hans', 'hi', 'ur'] as const) {
      const text = JSON.stringify(apiTokenMessages(locale))
      expect(text).toContain('Atlasmith')
      expect(text).not.toMatch(/structura/i)
    }
  })
})
