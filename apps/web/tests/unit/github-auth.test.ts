import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { defineComponent, h } from 'vue'
import AuthView from '../../src/views/AuthView.vue'
import { getCurrentSession, verifyOtp } from '../../src/services/auth'
import {
  consumeGithubSession,
  fetchGithubLoginEnabled,
  githubLoginConfig,
  githubStartUrl
} from '../../src/services/github-auth'
import { githubErrorKey, githubMessages } from '../../src/services/github-auth-messages'
import { WEB_LOCALES } from '../../src/services/locale'

const token = 'github_test-token_123'
const expiry = () => new Date(Date.now() + 60 * 60 * 1000).toISOString()
const fragment = (value = token, expiresAt = expiry()) =>
  '#github_session=' + encodeURIComponent(value) + '&expires_at=' + encodeURIComponent(expiresAt)

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

let wrapper: VueWrapper | undefined

beforeEach(() => {
  localStorage.clear()
  githubLoginConfig.value = null
  window.history.replaceState(null, '', '/en/auth')
  vi.stubGlobal('fetch', vi.fn(async () => json({ success: true, githubLogin: false })))
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
  window.history.replaceState(null, '', '/')
})

async function mountAuth(path = '/en/auth') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/:locale/auth/:view?', component: AuthView },
      { path: '/:locale/dashboard', component: defineComponent({ render: () => h('div') }) }
    ]
  })
  await router.push(path)
  await router.isReady()
  window.history.replaceState(null, '', path)
  wrapper = mount(AuthView, { global: { plugins: [router, createPinia()] } })
  await flushPromises()
  return wrapper
}

describe('GitHub sign-in configuration', () => {
  it('enables GitHub sign-in only when the API explicitly enables it', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(json({ success: true, githubLogin: true }))
    expect(await fetchGithubLoginEnabled()).toBe(true)
    expect(fetch).toHaveBeenCalledWith('/api/auth/config', expect.anything())

    for (const body of [{ success: true, githubLogin: false }, { success: false, githubLogin: true }, { success: true, githubLogin: 'true' }, null]) {
      vi.mocked(fetch).mockResolvedValueOnce(json(body))
      expect(await fetchGithubLoginEnabled()).toBe(false)
    }
    vi.mocked(fetch).mockResolvedValueOnce(json({ success: true, githubLogin: true }, 500))
    expect(await fetchGithubLoginEnabled()).toBe(false)
    vi.mocked(fetch).mockRejectedValueOnce(new Error('offline'))
    expect(await fetchGithubLoginEnabled()).toBe(false)
    vi.mocked(fetch).mockResolvedValueOnce(new Response('not json'))
    expect(await fetchGithubLoginEnabled()).toBe(false)
  })

  it('shows the GitHub link on login and signup when enabled', async () => {
    vi.mocked(fetch).mockResolvedValue(json({ success: true, githubLogin: true }))
    const page = await mountAuth('/en/auth?redirect=%2Fen%2Fw%2Facme')
    const link = page.get('[data-testid="github-login"]')
    expect(link.element.tagName).toBe('A')
    expect(link.text()).toBe('Continue with GitHub')
    expect(link.find('svg').exists()).toBe(true)
    expect(link.attributes('href')).toBe('/api/auth/github/start?return=%2Fen%2Fw%2Facme')
    wrapper?.unmount()
    wrapper = undefined
    const signup = await mountAuth('/ur/auth/signup')
    expect(signup.get('[data-testid="github-login"] bdi').text()).toBe('GitHub')
  })

  it.each(['disabled', 'error'])('hides the GitHub link when config is %s', async mode => {
    if (mode === 'error') vi.mocked(fetch).mockRejectedValue(new Error('offline'))
    const page = await mountAuth()
    expect(page.find('[data-testid="github-login"]').exists()).toBe(false)
  })

  it('builds safe same-origin return links', () => {
    const target = (redirect: unknown, invitation?: unknown) =>
      new URL(githubStartUrl('pt', redirect, invitation), 'https://atlasmith.test').searchParams.get('return')
    expect(target(undefined)).toBe('/pt/dashboard')
    expect(target('/pt/w/acme?tab=1')).toBe('/pt/w/acme?tab=1')
    expect(target(undefined, 'invite-1')).toBe('/pt/dashboard?invitation=invite-1')
    const unsafePaths = ['https://evil.test', '//evil.test', String.fromCharCode(47, 92) + 'evil.test', 'javascript:alert(1)', '/en/auth/login', '/%2F%2Fevil.test', '/%E0%A4%A', ['/en']]
    for (const unsafe of unsafePaths) {
      expect(target(unsafe)).toBe('/pt/dashboard')
    }
  })
})

describe('GitHub session handoff', () => {
  it('stores the token and expiry in the same session as email-code login and clears the hash', async () => {
    const expiresAt = expiry()
    vi.mocked(fetch).mockResolvedValueOnce(json({
      success: true,
      message: '',
      token: 'email-token',
      expiresAt,
      user: { id: 'u1', fullName: 'Taylor', email: 't@example.test', company: '', accountType: 'individual', verified: true, createdAt: '' }
    }))
    await verifyOtp('t@example.test', '123456')
    const emailSession = getCurrentSession()
    const emailKeys = Object.keys(localStorage)
    localStorage.clear()

    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map(method =>
      vi.spyOn(console, method).mockImplementation(() => {})
    )
    vi.mocked(fetch).mockClear()
    window.history.replaceState(null, '', '/en/dashboard?tab=projects' + fragment(token, expiresAt))
    const replace = vi.spyOn(window.history, 'replaceState')

    expect(consumeGithubSession()).toBe(true)
    expect(replace).toHaveBeenCalledTimes(1)
    expect(window.location.pathname + window.location.search + window.location.hash).toBe('/en/dashboard?tab=projects')
    const session = getCurrentSession()
    expect(Object.keys(localStorage)).toEqual(emailKeys)
    expect(Object.keys(session ?? {}).sort()).toEqual(Object.keys(emailSession ?? {}).sort())
    expect(session?.token).toBe(token)
    expect(session?.expiresAt).toBe(expiresAt)
    expect(fetch).not.toHaveBeenCalled()

    localStorage.clear()
    expect(consumeGithubSession()).toBe(false)
    expect(getCurrentSession()).toBeNull()

    for (const spy of spies) expect(spy).not.toHaveBeenCalled()
  })

  it.each([
    '',
    '#billing',
    '#github_session=',
    '#github_session',
    '#github_session=abc',
    '#github_session=abc&expires_at=invalid',
    '#github_session=abc&expires_at=2000-01-01T00:00:00.000Z',
    '#github_session=%3Cscript%3E&expires_at=2099-01-01T00:00:00.000Z',
    '#github_session=%E0%A4%A&expires_at=2099-01-01T00:00:00.000Z',
    '#github_session=a&github_session=b&expires_at=2099-01-01T00:00:00.000Z'
  ])('ignores empty, unrelated, or malformed fragment %s', hash => {
    window.history.replaceState(null, '', '/en/dashboard?x=1' + hash)
    expect(() => consumeGithubSession()).not.toThrow()
    expect(getCurrentSession()).toBeNull()
    expect(window.location.pathname + window.location.search).toBe('/en/dashboard?x=1')
    expect(window.location.hash).toBe(hash === '#billing' ? '#billing' : '')
  })

  it('preserves an original anchor and sends other landing pages to the dashboard', () => {
    window.history.replaceState(null, '', '/en/w/acme/settings#billing' + fragment().replace('#', '&'))
    expect(consumeGithubSession()).toBe(true)
    expect(window.location.hash).toBe('#billing')

    window.history.replaceState(null, '', '/' + fragment())
    expect(consumeGithubSession()).toBe(true)
    expect(window.location.pathname).toBe('/dashboard')

    window.history.replaceState(null, '', '/dashboard' + fragment('second'))
    expect(consumeGithubSession()).toBe(true)
    expect(getCurrentSession()?.token).toBe('second')
  })

  it('handles unavailable browser storage without exposing the token', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('storage unavailable') })
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    window.history.replaceState(null, '', '/dashboard' + fragment())
    expect(consumeGithubSession()).toBe(false)
    expect(window.location.pathname + window.location.search).toBe('/auth?error=github_failed')
    expect(window.location.href).not.toContain(token)
    expect(error).not.toHaveBeenCalled()
  })
})

describe('GitHub sign-in errors', () => {
  const codes = [
    'github_state',
    'github_denied',
    'github_unverified_email',
    'github_exchange_failed',
    'github_profile_failed',
    'github_account_conflict',
    'github_failed'
  ] as const

  it.each(codes)('shows an accessible message for %s and removes the query parameter', async code => {
    expect(githubErrorKey(code)).toBe(code)
    const page = await mountAuth('/en/auth?error=' + code + '&redirect=%2Fen%2Fdashboard')
    const alert = page.get('[data-testid="github-auth-error"]')
    expect(alert.attributes('role')).toBe('alert')
    expect(alert.text()).toBe(githubMessages('en')[code])
    expect(window.location.search).toBe('?redirect=%2Fen%2Fdashboard')
  })

  it('uses a generic fallback for unknown errors without rendering the supplied value', async () => {
    for (const unknown of ['unexpected', '__proto__', 'constructor', 'continue', ['github_denied'], null]) {
      expect(githubErrorKey(unknown)).toBe('github_failed')
    }
    const page = await mountAuth('/en/auth?error=%3Cscript%3Ealert(1)%3C%2Fscript%3E')
    const alert = page.get('[data-testid="github-auth-error"]')
    expect(alert.text()).toBe(githubMessages('en').github_failed)
    expect(alert.find('script').exists()).toBe(false)
  })

  it('provides every message in all supported locales', () => {
    for (const { tag } of WEB_LOCALES) {
      const copy = githubMessages(tag)
      expect(Object.keys(copy).sort()).toEqual(Object.keys(githubMessages('en')).sort())
      for (const value of Object.values(copy)) expect(value.trim().length).toBeGreaterThan(0)
    }
  })
})
