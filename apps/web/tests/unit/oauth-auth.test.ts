import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { defineComponent, h } from 'vue'
import AuthView from '../../src/views/AuthView.vue'
import { createAppRouter } from '../../src/router'
import { getCurrentSession, verifyOtp } from '../../src/services/auth'
import {
  consumeOAuthSession,
  fetchOAuthLoginConfig,
  githubLoginConfig,
  oauthLoginConfig,
  oauthStartUrl,
  preloadGithubLoginConfig,
  takeGithubSessionFailure,
  waitForGithubSession
} from '../../src/services/oauth-auth'
import { OAUTH_ERROR_CODES, OAUTH_PROVIDERS } from '../../src/services/oauth-providers'
import { oauthErrorKey, oauthMessages } from '../../src/services/oauth-auth-messages'
import { githubMessages } from '../../src/services/github-auth-messages'
import { WEB_LOCALES } from '../../src/services/locale'

const token = 'oauth_test-token_123'
const expiry = () => new Date(Date.now() + 60 * 60 * 1000).toISOString()
const fragment = (id: string, value = token, expiresAt = expiry()) =>
  id + '_session=' + encodeURIComponent(value) + '&expires_at=' + encodeURIComponent(expiresAt)

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

const profile = {
  id: 'u1',
  fullName: 'Taylor',
  email: 't@example.test',
  company: 'Acme Engineering',
  accountType: 'enterprise' as const,
  verified: true,
  createdAt: '2026-01-01T00:00:00.000Z'
}

let wrapper: VueWrapper | undefined
let config: Record<string, unknown>
let meFails = false

beforeEach(() => {
  localStorage.clear()
  githubLoginConfig.value = null
  oauthLoginConfig.value = null
  config = { success: true, githubLogin: false, googleLogin: false, gitlabLogin: false }
  meFails = false
  window.history.replaceState(null, '', '/en/auth')
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    if (input === '/api/auth/me') return meFails ? json({ success: false }, 401) : json({ success: true, user: profile })
    return json(config)
  }))
})

afterEach(async () => {
  await takeGithubSessionFailure()
  wrapper?.unmount()
  wrapper = undefined
  vi.useRealTimers()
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

describe('OAuth provider registry and configuration', () => {
  it('registers GitHub, Google and GitLab in a stable order', () => {
    expect(OAUTH_PROVIDERS.map(({ id, configFlag, startRoute, fragmentKey, labelKey, name }) =>
      ({ id, configFlag, startRoute, fragmentKey, labelKey, name })
    )).toEqual([
      { id: 'github', configFlag: 'githubLogin', startRoute: '/api/auth/github/start', fragmentKey: 'github_session', labelKey: 'github_continue', name: 'GitHub' },
      { id: 'google', configFlag: 'googleLogin', startRoute: '/api/auth/google/start', fragmentKey: 'google_session', labelKey: 'google_continue', name: 'Google' },
      { id: 'gitlab', configFlag: 'gitlabLogin', startRoute: '/api/auth/gitlab/start', fragmentKey: 'gitlab_session', labelKey: 'gitlab_continue', name: 'GitLab' }
    ])
    for (const provider of OAUTH_PROVIDERS) expect(provider.brand.paths.length).toBeGreaterThan(0)
  })

  const combinations = [0, 1, 2, 3, 4, 5, 6, 7]
  it.each(combinations)('shows only enabled providers in order for configuration %i', async mask => {
    const enabled = OAUTH_PROVIDERS.filter((_, index) => (mask & (1 << index)) !== 0)
    config = { success: true }
    for (const provider of OAUTH_PROVIDERS) config[provider.configFlag] = enabled.includes(provider)
    for (const path of ['/en/auth/login?redirect=%2Fen%2Fw%2Facme', '/en/auth/signup?redirect=%2Fen%2Fw%2Facme']) {
      githubLoginConfig.value = null
      oauthLoginConfig.value = null
      const page = await mountAuth(path)
      const links = page.findAll('[data-testid="oauth-login-list"] a')
      expect(links.map(link => link.attributes('data-testid'))).toEqual(enabled.map(p => p.id + '-login'))
      expect(links.map(link => link.text())).toEqual(enabled.map(p => 'Continue with ' + p.name))
      expect(links.map(link => link.attributes('href'))).toEqual(enabled.map(p => p.startRoute + '?return=%2Fen%2Fw%2Facme'))
      for (const link of links) {
        expect(link.element.tagName).toBe('A')
        expect(link.find('svg').exists()).toBe(true)
        expect(link.find('img').exists()).toBe(false)
      }
      wrapper?.unmount()
      wrapper = undefined
    }
  })

  it('preloads all providers with one request in the router guard', async () => {
    config = { success: true, githubLogin: false, googleLogin: true, gitlabLogin: true }
    const router = createAppRouter(createMemoryHistory())
    await router.push('/en/auth/login')
    await router.isReady()
    expect(oauthLoginConfig.value).toEqual({ github: false, google: true, gitlab: true })
    expect(vi.mocked(fetch).mock.calls.filter(([input]) => input === '/api/auth/config')).toHaveLength(1)
  })

  it('fails closed for unsuccessful, malformed or unavailable configuration', async () => {
    const off = { github: false, google: false, gitlab: false }
    for (const body of [
      { success: false, githubLogin: true, googleLogin: true, gitlabLogin: true },
      { success: true, githubLogin: 'true', googleLogin: 1, gitlabLogin: null },
      { success: true },
      null
    ]) {
      vi.mocked(fetch).mockResolvedValueOnce(json(body))
      expect(await fetchOAuthLoginConfig()).toEqual(off)
    }
    vi.mocked(fetch).mockResolvedValueOnce(json({ success: true, googleLogin: true }, 500))
    expect(await fetchOAuthLoginConfig()).toEqual(off)
    vi.mocked(fetch).mockRejectedValueOnce(new Error('offline'))
    expect(await fetchOAuthLoginConfig()).toEqual(off)
    vi.mocked(fetch).mockResolvedValueOnce(new Response('not json'))
    expect(await fetchOAuthLoginConfig()).toEqual(off)

    config = { success: true, googleLogin: true }
    await preloadGithubLoginConfig()
    expect(oauthLoginConfig.value?.google).toBe(true)
    vi.mocked(fetch).mockRejectedValueOnce(new Error('offline'))
    await preloadGithubLoginConfig()
    expect(oauthLoginConfig.value).toEqual(off)
  })

  it('times out with all providers disabled', async () => {
    vi.useFakeTimers()
    vi.mocked(fetch).mockImplementationOnce(() => new Promise(() => {}))
    const pending = fetchOAuthLoginConfig()
    await vi.advanceTimersByTimeAsync(1500)
    expect(await pending).toEqual({ github: false, google: false, gitlab: false })
  })

  it.each(OAUTH_PROVIDERS)('builds safe return links for $name', provider => {
    const target = (redirect: unknown, invitation?: unknown) => {
      const url = new URL(oauthStartUrl(provider.id, 'pt', redirect, invitation), 'https://atlasmith.test')
      expect(url.pathname).toBe(provider.startRoute)
      return url.searchParams.get('return')
    }
    expect(target(undefined)).toBe('/pt/dashboard')
    expect(target('/pt/w/acme?tab=1')).toBe('/pt/w/acme?tab=1')
    expect(target(undefined, 'invite-1')).toBe('/pt/dashboard?invitation=invite-1')
    for (const unsafe of ['https://evil.test', '//evil.test', 'javascript:alert(1)', '/%2F%2Fevil.test']) {
      expect(target(unsafe)).toBe('/pt/dashboard')
    }
  })
})

describe('OAuth session handoff', () => {
  it.each(OAUTH_PROVIDERS)('stores $name sessions like email-code login and clears the fragment', async provider => {
    const expiresAt = expiry()
    vi.mocked(fetch).mockResolvedValueOnce(json({ success: true, message: '', token: 'email-token', expiresAt, user: profile }))
    await verifyOtp('t@example.test', '123456')
    const emailSession = getCurrentSession()
    const emailKeys = Object.keys(localStorage)
    localStorage.clear()
    vi.mocked(fetch).mockClear()

    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map(method =>
      vi.spyOn(console, method).mockImplementation(() => {})
    )
    let storedBeforeFetch: ReturnType<typeof getCurrentSession> = null
    vi.mocked(fetch).mockImplementationOnce(async () => {
      storedBeforeFetch = getCurrentSession()
      expect(window.location.hash).toBe('')
      return json({ success: true, user: profile })
    })

    window.history.replaceState(null, '', '/ur#' + fragment(provider.id, token, expiresAt))
    const replace = vi.spyOn(window.history, 'replaceState')
    expect(consumeOAuthSession()).toBe(true)
    expect(replace).toHaveBeenCalled()
    expect(window.location.pathname + window.location.hash).toBe('/ur/dashboard')
    expect(await waitForGithubSession()).toBe(true)
    expect(storedBeforeFetch).toMatchObject({ token, expiresAt })
    expect(Object.keys(localStorage)).toEqual(emailKeys)
    expect(Object.keys(getCurrentSession() ?? {}).sort()).toEqual(Object.keys(emailSession ?? {}).sort())
    expect(getCurrentSession()).toEqual({ user: profile, token, expiresAt })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledWith('/api/auth/me', expect.objectContaining({
      headers: { Accept: 'application/json', Authorization: 'Bearer ' + token }
    }))
    expect(consumeOAuthSession()).toBe(false)
    for (const spy of spies) expect(spy).not.toHaveBeenCalled()

    window.history.replaceState(null, '', '/en/w/acme?tab=1#billing&' + fragment(provider.id))
    expect(consumeOAuthSession()).toBe(true)
    expect(window.location.pathname + window.location.search + window.location.hash).toBe('/en/w/acme?tab=1#billing')
    await waitForGithubSession()
  })

  it.each(OAUTH_PROVIDERS)('redirects to the $name error when the profile request fails', async provider => {
    meFails = true
    window.history.replaceState(null, '', '/en/dashboard#' + fragment(provider.id))
    consumeOAuthSession()
    const router = createAppRouter(createMemoryHistory())
    await router.push('/en/dashboard')
    await router.isReady()
    expect(router.currentRoute.value.path).toBe('/en/auth')
    expect(router.currentRoute.value.query).toEqual({ error: provider.id + '_failed' })
    expect(getCurrentSession()).toBeNull()
  })

  const invalidCases = OAUTH_PROVIDERS.flatMap(provider => {
    const key = provider.fragmentKey
    const future = '&expires_at=2099-01-01T00:00:00.000Z'
    return [
      '#' + key,
      '#' + key + '=' + future,
      '#' + key + '=abc',
      '#' + key + '=abc&expires_at=invalid',
      '#' + key + '=abc&expires_at=2000-01-01T00:00:00.000Z',
      '#' + key + '=%3Cscript%3E' + future,
      '#' + key + '=%E0%A4%A' + future,
      '#' + key + '=' + 'a'.repeat(513) + future,
      '#' + key + '=secret-a&' + key + '=secret-b' + future,
      '#' + key + '=secret-a' + future + future
    ].map(hash => ({ id: provider.id, hash }))
  })

  it.each(invalidCases)('rejects malformed or duplicated $id fragment $hash', async ({ id, hash }) => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map(method =>
      vi.spyOn(console, method).mockImplementation(() => {})
    )
    window.history.replaceState(null, '', '/en/dashboard#' + hash.slice(1))
    expect(consumeOAuthSession()).toBe(false)
    expect(window.location.hash).toBe('')
    expect(getCurrentSession()).toBeNull()
    expect(fetch).not.toHaveBeenCalled()
    expect(window.location.href).not.toContain('secret-')
    if (id === 'github') {
      // Existing GitHub behavior discards invalid fragments without adding an error.
      expect(window.location.pathname + window.location.search).toBe('/en/dashboard')
    } else {
      expect(window.location.pathname + window.location.search).toBe('/auth?error=' + id + '_failed')
      const router = createAppRouter(createMemoryHistory())
      await router.push('/en/dashboard')
      await router.isReady()
      expect(router.currentRoute.value.query).toEqual({ error: id + '_failed' })
    }
    for (const spy of spies) expect(spy).not.toHaveBeenCalled()
  })

  it.each([
    'github_session=secret-a&google_session=secret-b',
    'google_session=secret-a&gitlab_session=secret-b',
    'gitlab_session=secret-a&github_session=secret-b',
    'github_session=secret-a&google_session=secret-b&gitlab_session=secret-c'
  ])('rejects multiple provider fragments: %s', async value => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    window.history.replaceState(null, '', '/en/dashboard#billing&' + value + '&expires_at=2099-01-01T00:00:00.000Z')
    expect(consumeOAuthSession()).toBe(false)
    expect(getCurrentSession()).toBeNull()
    expect(fetch).not.toHaveBeenCalled()
    expect(window.location.pathname + window.location.search + window.location.hash).toBe('/auth?error=oauth_failed')
    const router = createAppRouter(createMemoryHistory())
    await router.push('/en/dashboard')
    await router.isReady()
    expect(router.currentRoute.value.query).toEqual({ error: 'oauth_failed' })
    expect(log).not.toHaveBeenCalled()
  })

  it('leaves unrelated fragments untouched', () => {
    for (const hash of ['', '#billing', '#expires_at=2099-01-01T00:00:00.000Z', '#other_session=abc']) {
      window.history.replaceState(null, '', '/en/dashboard' + hash)
      expect(consumeOAuthSession()).toBe(false)
      expect(window.location.hash).toBe(hash)
    }
  })

  it.each(OAUTH_PROVIDERS)('handles unavailable storage for $name without exposing the token', provider => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('storage unavailable') })
    window.history.replaceState(null, '', '/dashboard#' + fragment(provider.id))
    expect(consumeOAuthSession()).toBe(false)
    expect(window.location.pathname + window.location.search).toBe('/auth?error=' + provider.id + '_failed')
    expect(window.location.href).not.toContain(token)
  })
})

describe('OAuth errors and translations', () => {
  const errors = OAUTH_PROVIDERS.flatMap(provider => OAUTH_ERROR_CODES.map(code => ({ provider, code, key: provider.id + '_' + code })))

  it.each(errors)('maps and displays $key', async ({ provider, code, key }) => {
    const expected = githubMessages('en')[('github_' + code) as keyof ReturnType<typeof githubMessages>].replaceAll('GitHub', provider.name)
    expect(oauthErrorKey(key)).toBe(key)
    const page = await mountAuth('/en/auth?error=' + key)
    const alert = page.get('[data-testid="github-auth-error"]')
    expect(alert.attributes('role')).toBe('alert')
    expect(alert.text()).toBe(expected)
    expect(alert.get('bdi').text()).toBe(provider.name)
    expect(window.location.search).toBe('')
  })

  it('maps unknown errors to the existing fallback and supports a generic failure', async () => {
    for (const unknown of ['unexpected', 'google_continue', 'gitlab_continue', 'google_unknown', '__proto__', 'constructor', ['google_denied'], null]) {
      expect(oauthErrorKey(unknown)).toBe('github_failed')
    }
    const unknownPage = await mountAuth('/en/auth?error=' + encodeURIComponent('<script>alert(1)<\/script>'))
    expect(unknownPage.get('[data-testid="github-auth-error"]').text()).toBe(githubMessages('en').github_failed)
    expect(unknownPage.find('[data-testid="github-auth-error"] script').exists()).toBe(false)
    wrapper?.unmount()
    wrapper = undefined
    const generic = await mountAuth('/en/auth?error=oauth_failed')
    expect(generic.get('[data-testid="github-auth-error"]').text()).toBe(oauthMessages('en').oauth_failed)
  })

  it('provides all provider messages in every locale', () => {
    expect(WEB_LOCALES).toHaveLength(10)
    for (const { tag } of WEB_LOCALES) {
      const copy = oauthMessages(tag)
      expect(Object.keys(copy).sort()).toEqual(Object.keys(oauthMessages('en')).sort())
      expect(Object.keys(copy)).toHaveLength(25)
      for (const value of Object.values(copy)) expect(value.trim()).not.toBe('')
      for (const provider of OAUTH_PROVIDERS) {
        expect(copy[provider.labelKey]).toContain(provider.name)
        for (const code of OAUTH_ERROR_CODES) expect(copy[provider.id + '_' + code as keyof typeof copy]).toContain(provider.name)
      }
      if (tag !== 'en') expect(copy.oauth_failed).not.toBe(oauthMessages('en').oauth_failed)
    }
  })

  it.each(['ur', 'hi'])('isolates brand names in %s', async locale => {
    config = { success: true, githubLogin: true, googleLogin: true, gitlabLogin: true }
    const page = await mountAuth('/' + locale + '/auth')
    expect(page.findAll('[data-testid="oauth-login-list"] bdi').map(b => [b.text(), b.attributes('dir')]))
      .toEqual([['GitHub', 'ltr'], ['Google', 'ltr'], ['GitLab', 'ltr']])
  })
})
