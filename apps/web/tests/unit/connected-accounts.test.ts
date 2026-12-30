import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'

const session = vi.hoisted(() => ({ token: 'session-token' as string | null }))
vi.mock('../../src/services/auth', () => ({
  getCurrentSession: () => session.token ? { token: session.token } : null
}))

// The routing test only checks redirects; don't load the whole dashboard to resolve them.
vi.mock('../../src/views/DashboardView.vue', () => ({ default: defineComponent({ render: () => null }) }))
vi.mock('../../src/views/dashboard/DashboardLayout.vue', () => ({ default: defineComponent({ render: () => null }) }))

import ConnectedAccountsSection from '../../src/components/dashboard/ConnectedAccountsSection.vue'
import {
  ConnectedAccountsError,
  accountLinkNavigation,
  fetchConnectedAccountConfig,
  listConnectedAccounts,
  startAccountLink,
  unlinkConnectedAccount,
  type ConnectedIdentity
} from '../../src/services/connected-accounts'
import { connectedAccountMessages, formatConnectedAccountMessage } from '../../src/services/connected-accounts-messages'
import { OAUTH_PROVIDERS } from '../../src/services/oauth-providers'
import { WEB_LOCALES } from '../../src/services/locale'
import { createAppRouter } from '../../src/router'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const github: ConnectedIdentity = { provider: 'github', login: 'octocat', email: 'octo@example.test', linkedAt: '2026-11-12T12:00:00.000Z' }
const google: ConnectedIdentity = { provider: 'google', login: null, email: 'taylor@example.test', linkedAt: '2026-12-03T12:00:00.000Z' }

let state: {
  identities: ConnectedIdentity[]
  canUnlink: Record<string, boolean>
  config: Record<string, unknown>
  startStatus: number
  authorizeUrl: string
  deleteStatus: number
  loadStatus: number
}
let fetchMock: ReturnType<typeof vi.fn>
let wrappers: VueWrapper[] = []
const en = connectedAccountMessages('en')

beforeEach(() => {
  localStorage.clear()
  session.token = 'session-token'
  state = {
    identities: [{ ...github }, { ...google }],
    canUnlink: { github: true, google: true },
    config: { success: true, githubLogin: true, googleLogin: true, gitlabLogin: true },
    startStatus: 200,
    authorizeUrl: 'https://gitlab.com/oauth/authorize?state=test',
    deleteStatus: 200,
    loadStatus: 200
  }
  fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    if (input === '/api/auth/config') return json(200, state.config)
    if (input === '/api/auth/identities' && init?.method !== 'DELETE') {
      return state.loadStatus === 200
        ? json(200, { success: true, identities: state.identities, canUnlink: state.canUnlink })
        : json(state.loadStatus, { success: false })
    }
    if (input.split('?')[0]?.endsWith('/link/start')) {
      return state.startStatus === 200
        ? json(200, { success: true, authorizeUrl: state.authorizeUrl })
        : json(state.startStatus, { success: false, message: 'Not found.' })
    }
    if (input.startsWith('/api/auth/identities/') && init?.method === 'DELETE') {
      if (state.deleteStatus === 409) return json(409, { success: false, code: 'LAST_SIGN_IN_METHOD', message: 'You cannot unlink your last sign-in method.' })
      if (state.deleteStatus !== 200) return json(state.deleteStatus, { success: false })
      const provider = input.split('/').pop()
      state.identities = state.identities.filter(identity => identity.provider !== provider)
      return json(200, { success: true, identities: state.identities, canUnlink: state.canUnlink })
    }
    throw new Error('Unexpected request: ' + input)
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  for (const wrapper of wrappers) wrapper.unmount()
  wrappers = []
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function render(path = '/en/w/workspace-1/settings', locale?: string) {
  const lang = locale ?? path.split('/')[1] ?? 'en'
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{
      path: '/:locale/w/:workspace/settings',
      meta: { dashboardSection: 'settings' },
      component: defineComponent({
        components: { ConnectedAccountsSection },
        setup: () => ({ lang }),
        template: '<ConnectedAccountsSection :locale="lang" />'
      })
    }]
  })
  await router.push(path)
  await router.isReady()
  const wrapper = mount(RouterView, { global: { plugins: [router] }, attachTo: document.body })
  wrappers.push(wrapper)
  await flushPromises()
  const get = (id: string) => wrapper.find(`[data-testid="${id}"]`)
  return { wrapper, router, get }
}

describe('connected accounts service', () => {
  it('reads enabled providers and lists identities with the session token', async () => {
    state.config.gitlabLogin = false
    expect(await fetchConnectedAccountConfig()).toEqual({ github: true, google: true, gitlab: false })
    expect(await listConnectedAccounts()).toEqual({
      identities: [github, google],
      canUnlink: { github: true, google: true, gitlab: false }
    })
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/identities', expect.objectContaining({
      headers: { Authorization: 'Bearer session-token' }
    }))
  })

  it('starts linking with bearer credentials and accepts HTTPS or same-origin URLs', async () => {
    const returnPath = '/en/w/workspace-1/settings?tab=account#security'
    expect(await startAccountLink('gitlab', returnPath)).toBe(state.authorizeUrl)
    expect(fetchMock).toHaveBeenCalledWith(`/api/auth/gitlab/link/start?${new URLSearchParams({ return: returnPath })}`, {
      headers: { Authorization: 'Bearer session-token' },
      credentials: 'include'
    })
    state.authorizeUrl = window.location.origin + '/mock-authorize'
    expect(await startAccountLink('gitlab')).toBe(state.authorizeUrl)
  })

  it.each([
    'javascript:alert(1)',
    'data:text/html,hello',
    'http://untrusted.example/authorize',
    'https://user:password@example.test/',
    'https://[invalid'
  ])('rejects unsafe authorization URL %s', async url => {
    state.authorizeUrl = url
    await expect(startAccountLink('gitlab')).rejects.toBeInstanceOf(ConnectedAccountsError)
  })

  it('unlinks with DELETE and returns remaining identities and unlink permissions', async () => {
    state.canUnlink.google = false
    expect(await unlinkConnectedAccount('github')).toEqual({
      identities: [google],
      canUnlink: { github: true, google: false, gitlab: false }
    })
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/identities/github', expect.objectContaining({
      method: 'DELETE',
      headers: { Authorization: 'Bearer session-token' }
    }))
  })

  it('preserves API error status and code and does not request without a session', async () => {
    state.deleteStatus = 409
    await expect(unlinkConnectedAccount('github')).rejects.toMatchObject({ status: 409, code: 'LAST_SIGN_IN_METHOD' })
    state.startStatus = 404
    await expect(startAccountLink('gitlab')).rejects.toMatchObject({ status: 404 })
    fetchMock.mockClear()
    session.token = null
    await expect(listConnectedAccounts()).rejects.toMatchObject({ status: 401 })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('ConnectedAccountsSection', () => {
  it('lists providers in order with brand marks and localized dates', async () => {
    const { wrapper, get } = await render()
    expect(wrapper.findAll('.connected__row').map(row => row.attributes('data-testid')))
      .toEqual(['connected-github', 'connected-google', 'connected-gitlab'])
    expect(get('connected-github').text()).toContain('octocat')
    expect(get('connected-google').text()).toContain('taylor@example.test')
    expect(get('connected-gitlab').text()).toContain('Not connected')
    expect(get('connected-github').find('svg').exists()).toBe(true)
    expect(get('connected-github').find('bdi').text()).toBe('GitHub')
    expect(get('connected-github-unlink').attributes('aria-label')).toBe('Unlink GitHub')
    expect(get('connected-gitlab-link').attributes('aria-label')).toBe('Link GitLab')
    expect(get('connected-github').find('time').text()).toBe(
      new Intl.DateTimeFormat('en', { dateStyle: 'medium' }).format(new Date(github.linkedAt))
    )
    const ur = await render('/ur/w/workspace-1/settings')
    expect(ur.get('connected-github').find('time').text()).toBe(
      new Intl.DateTimeFormat('ur', { dateStyle: 'medium' }).format(new Date(github.linkedAt))
    )
  })

  it('shows Linked when an older identity has neither login nor email', async () => {
    state.identities = [{ ...github, login: null, email: null }]
    const { get } = await render()
    expect(get('connected-github').find('.connected__account').text()).toBe('Linked')
  })

  it('hides disabled providers and hides the card when none are enabled', async () => {
    state.config = { success: true, githubLogin: false, googleLogin: true, gitlabLogin: false }
    const first = await render()
    expect(first.wrapper.findAll('.connected__row').map(row => row.attributes('data-testid'))).toEqual(['connected-google'])
    state.config = { success: true, githubLogin: false, googleLogin: false, gitlabLogin: false }
    fetchMock.mockClear()
    const second = await render()
    expect(second.get('connected-accounts').isVisible()).toBe(false)
    expect(fetchMock.mock.calls.map(call => call[0])).toEqual(['/api/auth/config'])
  })

  it('shows loading while starting a link and redirects to the provider', async () => {
    const navigate = vi.spyOn(accountLinkNavigation, 'assign').mockImplementation(() => {})
    const { get } = await render()
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const original = fetchMock.getMockImplementation() as (input: string, init?: RequestInit) => Promise<Response>
    fetchMock.mockImplementation(async (input: string, init?: RequestInit) => {
      if (input.split('?')[0]?.endsWith('/link/start')) await gate
      return original(input, init)
    })
    await get('connected-gitlab-link').trigger('click')
    expect(get('connected-gitlab-link').attributes('aria-busy')).toBe('true')
    expect(get('connected-gitlab-link').text()).toContain(en.linking)
    release()
    await flushPromises()
    expect(navigate).toHaveBeenCalledWith(state.authorizeUrl)
    expect(fetchMock.mock.calls.map(call => call[0])).toContain(
      '/api/auth/gitlab/link/start?' + new URLSearchParams({ return: '/en/w/workspace-1/settings' }).toString()
    )
  })

  it.each([404, 500])('shows an inline error when linking fails with %s', async status => {
    state.startStatus = status
    const navigate = vi.spyOn(accountLinkNavigation, 'assign').mockImplementation(() => {})
    const { get } = await render()
    await get('connected-gitlab-link').trigger('click')
    await flushPromises()
    expect(get('connected-gitlab-error').text()).toBe(
      formatConnectedAccountMessage(status === 404 ? en.unavailable : en.startError, 'GitLab')
    )
    expect(get('connected-gitlab-error').attributes('role')).toBe('alert')
    expect(navigate).not.toHaveBeenCalled()
    expect(get('connected-gitlab-link').attributes('aria-busy')).toBe('false')
  })

  it('requires inline confirmation, supports cancellation and updates after unlinking', async () => {
    const { get } = await render()
    const deletes = () => fetchMock.mock.calls.filter(call => (call[1] as RequestInit | undefined)?.method === 'DELETE')
    await get('connected-github-unlink').trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(get('connected-github-cancel').element)
    expect(deletes()).toHaveLength(0)

    await get('connected-github-cancel').trigger('click')
    await flushPromises()
    expect(get('connected-github-confirmation').exists()).toBe(false)
    expect(document.activeElement).toBe(get('connected-github-unlink').element)

    await get('connected-github-unlink').trigger('click')
    await get('connected-github-confirmation').trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(get('connected-github-confirmation').exists()).toBe(false)
    expect(deletes()).toHaveLength(0)

    state.canUnlink.google = false
    await get('connected-github-unlink').trigger('click')
    await get('connected-github-confirm').trigger('click')
    await flushPromises()
    expect(deletes()).toHaveLength(1)
    expect(fetchMock.mock.calls.filter(call => call[0] === '/api/auth/identities')).toHaveLength(1)
    expect(get('connected-github').text()).toContain('Not connected')
    expect(get('connected-success').text()).toBe('GitHub has been unlinked.')
    expect(get('connected-google-unlink').attributes('disabled')).toBeDefined()
  })

  it('disables unlinking the last sign-in method and describes why', async () => {
    state.identities = [{ ...github }]
    state.canUnlink = { github: false }
    const { wrapper, get } = await render()
    const button = get('connected-github-unlink')
    expect(button.attributes('disabled')).toBeDefined()
    const description = button.attributes('aria-describedby')
    expect(wrapper.find(`[id="${description}"]`).text()).toBe(en.lastMethod)
    await button.trigger('click')
    expect(get('connected-github-confirmation').exists()).toBe(false)
  })

  it('shows the last-method message when the server refuses unlinking', async () => {
    state.deleteStatus = 409
    const { get } = await render()
    await get('connected-google-unlink').trigger('click')
    await get('connected-google-confirm').trigger('click')
    await flushPromises()
    expect(get('connected-error').text()).toBe(en.lastMethod)
    expect(get('connected-google').text()).toContain('taylor@example.test')
    expect(get('connected-google-unlink').attributes('disabled')).toBeDefined()
  })

  it('shows the linked banner and removes only callback parameters', async () => {
    const { wrapper, router, get } = await render('/en/w/workspace-1/settings?linked=google&tab=account#security')
    expect(get('connected-success').text()).toBe('Google is now connected.')
    expect(wrapper.find('[role="status"][aria-live="polite"]').exists()).toBe(true)
    expect(router.currentRoute.value.path).toBe('/en/w/workspace-1/settings')
    expect(router.currentRoute.value.query).toEqual({ tab: 'account' })
    expect(router.currentRoute.value.hash).toBe('#security')
  })

  const codes = [
    'link_session', 'account_conflict', 'already_linked', 'state',
    'denied', 'exchange_failed', 'profile_failed', 'unverified_email', 'failed'
  ] as const
  const cases = OAUTH_PROVIDERS.flatMap(provider => codes.map(code => ({ provider, code })))

  it.each(cases)('maps $provider.id $code callback errors', async ({ provider, code }) => {
    const { router, get } = await render(`/en/w/workspace-1/settings?error=${provider.id}_${code}&keep=1`)
    expect(get('connected-error').text()).toBe(formatConnectedAccountMessage(en[code], provider.name))
    expect(router.currentRoute.value.query).toEqual({ keep: '1' })
  })

  it('uses a generic fallback for unknown callback errors', async () => {
    const { router, get } = await render('/en/w/workspace-1/settings?error=unknown_problem')
    expect(get('connected-error').text()).toBe(en.genericError)
    expect(router.currentRoute.value.query).toEqual({})
  })

  it('retries after a loading failure', async () => {
    state.loadStatus = 500
    const { get } = await render()
    expect(get('connected-load-error').text()).toContain(en.loadError)
    state.loadStatus = 200
    await get('connected-load-error').find('button').trigger('click')
    await flushPromises()
    expect(get('connected-github').exists()).toBe(true)
  })

  it('has matching translations in all ten locales', () => {
    for (const { tag } of WEB_LOCALES) {
      const messages = connectedAccountMessages(tag)
      expect(Object.keys(messages).sort()).toEqual(Object.keys(en).sort())
      for (const value of Object.values(messages)) expect(value.trim()).not.toBe('')
    }
  })

  it('routes unprefixed and localized callbacks to workspace settings', async () => {
    localStorage.setItem('atlasmith-locale', 'ur')
    const preferred = createAppRouter(createMemoryHistory())
    await preferred.push('/dashboard/settings?linked=github&tab=account')
    expect(preferred.currentRoute.value.fullPath).toBe('/ur/w/pending/settings?linked=github&tab=account')

    const localized = createAppRouter(createMemoryHistory())
    await localized.push('/fr/dashboard/settings?error=google_denied')
    expect(localized.currentRoute.value.fullPath).toBe('/fr/w/pending/settings?error=google_denied')
  })
})
