import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../src/services/auth', () => ({ getCurrentSession: () => ({ token: 'session-token' }) }))

import { API_TOKEN_SCOPES, createApiToken, listApiTokens, type ApiTokenScope } from '../../src/api/api-tokens'
import ApiTokensSection from '../../src/components/dashboard/ApiTokensSection.vue'
import { apiTokenMessages } from '../../src/services/api-token-messages'
import type { WebLocale } from '../../src/services/locale'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const row = (scopes: string[], id = 'token-1') => ({
  id, label: 'Rules automation', tokenPrefix: 'atm_AbCdEfGh', scopes,
  expiresAt: null, lastUsedAt: null, revokedAt: null, createdAt: '2026-12-20T10:00:00.000Z', status: 'active'
})
const locales: WebLocale[] = ['en', 'pt', 'it', 'fr', 'nl', 'es', 'ja', 'zh-Hans', 'hi', 'ur']
let fetchMock: ReturnType<typeof vi.fn>
beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

const combinations: ApiTokenScope[][] = []
for (let mask = 1; mask < 16; mask++) combinations.push(API_TOKEN_SCOPES.filter((_, i) => mask & (1 << i)))

describe('API token architecture rules scopes', () => {
  it('supports every non-empty combination and preserves rules scopes in responses', async () => {
    expect(API_TOKEN_SCOPES).toEqual(['scans:read', 'scans:write', 'rules:read', 'rules:write'])
    for (const scopes of combinations) {
      fetchMock.mockResolvedValueOnce(json(201, { success: true, apiToken: { ...row(scopes), token: 'atm_rulesSecret' } }))
      const created = await createApiToken('ws', { label: 'Rules automation', expiresInDays: 90, scopes: [...scopes].reverse() })
      expect(JSON.parse(fetchMock.mock.calls[fetchMock.mock.calls.length - 1][1].body)).toEqual({ label: 'Rules automation', expiresInDays: 90, scopes })
      expect(created.scopes).toEqual(scopes)
    }
    fetchMock.mockResolvedValueOnce(json(200, { success: true, apiTokens: [row(['rules:write', 'unknown', 'rules:read'])] }))
    expect((await listApiTokens('ws'))[0].scopes).toEqual(['rules:read', 'rules:write'])
  })

  it.each(['owner', 'admin'])('%s defaults to scans:read and creates a rules-only token', async role => {
    fetchMock.mockResolvedValueOnce(json(200, { success: true, apiTokens: [] }))
    const wrapper = mount(ApiTokensSection, { props: { locale: 'en', workspaceId: 'ws', role } })
    await flushPromises()
    const box = (scope: string) => wrapper.get('[data-testid="api-token-scope-' + scope.replace(':', '-') + '"]')
    const checked = () => API_TOKEN_SCOPES.filter(s => (box(s).element as HTMLInputElement).checked)
    expect(checked()).toEqual(['scans:read'])
    expect(wrapper.findAll('input[type="checkbox"]')).toHaveLength(4)

    await wrapper.get('[data-testid="api-token-label"]').setValue('Rules automation')
    await box('scans:read').setValue(false)
    expect(wrapper.get('[data-testid="api-token-create"]').attributes('disabled')).toBeDefined()
    await box('rules:write').setValue(true)
    await box('rules:read').setValue(true)
    expect(checked()).toEqual(['rules:read', 'rules:write'])

    fetchMock.mockResolvedValueOnce(json(201, { success: true, apiToken: { ...row(['rules:read', 'rules:write']), token: 'atm_rulesSecret' } }))
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ label: 'Rules automation', expiresInDays: 90, scopes: ['rules:read', 'rules:write'] })
    const badges = wrapper.findAll('[data-testid="api-token-row"] [data-testid="api-token-scope"]')
    expect(badges.map(b => b.text())).toEqual(['Read architecture rules rules:read', 'Change architecture rules rules:write'])
    expect(badges.map(b => b.get('bdi').attributes('dir'))).toEqual(['ltr', 'ltr'])
    expect(wrapper.get('[data-testid="api-token-raw"] bdi').text()).toBe('atm_rulesSecret')
    expect(JSON.stringify({ ...localStorage })).not.toContain('atm_rulesSecret')
    expect(JSON.stringify({ ...sessionStorage })).not.toContain('atm_rulesSecret')
    wrapper.unmount()
  })

  it.each(locales)('renders translated rules scopes and isolated codes in %s', async locale => {
    fetchMock.mockResolvedValueOnce(json(200, { success: true, apiTokens: [row([...API_TOKEN_SCOPES])] }))
    const wrapper = mount(ApiTokensSection, { props: { locale, workspaceId: 'ws', role: 'owner' } })
    await flushPromises()
    const m = apiTokenMessages(locale)
    const en = apiTokenMessages('en')
    expect(Object.keys(m).sort()).toEqual(Object.keys(en).sort())
    for (const key of ['scopeRulesRead', 'scopeRulesWrite', 'scopeRulesReadDescription', 'scopeRulesWriteDescription'] as const) {
      expect(m[key].trim().length).toBeGreaterThan(0)
      if (locale !== 'en') expect(m[key]).not.toBe(en[key])
      expect(wrapper.get('form').text()).toContain(m[key])
    }
    const formCodes = wrapper.findAll('form .tokens__code')
    const rowBadges = wrapper.findAll('[data-testid="api-token-row"] [data-testid="api-token-scope"]')
    expect(formCodes.map(c => c.text())).toEqual([...API_TOKEN_SCOPES])
    expect(rowBadges.map(b => b.get('bdi').text())).toEqual([...API_TOKEN_SCOPES])
    for (const code of [...formCodes, ...rowBadges.map(b => b.get('bdi'))]) expect(code.attributes('dir')).toBe('ltr')
    expect(rowBadges[2].text()).toContain(m.scopeRulesRead)
    expect(rowBadges[3].text()).toContain(m.scopeRulesWrite)
    wrapper.unmount()
  })
})
