import { ref } from 'vue'
import { safeRedirectPath } from '../router/redirect'
import { saveGithubSession } from './auth'
import { isSupportedWebLocale, localizedPath, type WebLocale } from './locale'
import { getOAuthProvider, OAUTH_PROVIDERS, type OAuthProviderId } from './oauth-providers'

export type OAuthLoginConfig = Record<OAuthProviderId, boolean>
export type OAuthFailure = `${OAuthProviderId}_failed` | 'oauth_failed'

const disabledConfig = (): OAuthLoginConfig => ({ github: false, google: false, gitlab: false })

export function oauthStartUrl(providerId: OAuthProviderId, locale: WebLocale, redirect: unknown, invitation?: unknown): string {
  const fallbackQuery = typeof invitation === 'string' && invitation
    ? '?' + new URLSearchParams({ invitation }).toString()
    : ''
  const fallback = localizedPath(locale, '/dashboard') + fallbackQuery
  let target = safeRedirectPath(redirect) ?? fallback
  try {
    const parsed = new URL(target, 'https://atlasmith.invalid')
    const decoded = decodeURIComponent(parsed.pathname)
    if (decoded.startsWith('//') || decoded.includes('\\') || /^\/[^/]*:/.test(parsed.pathname)) target = fallback
  } catch {
    target = fallback
  }
  // The API reads the return destination from "return" (or "redirect").
  return getOAuthProvider(providerId).startRoute + '?' + new URLSearchParams({ return: target }).toString()
}

export function githubStartUrl(locale: WebLocale, redirect: unknown, invitation?: unknown): string {
  return oauthStartUrl('github', locale, redirect, invitation)
}

export async function fetchOAuthLoginConfig(): Promise<OAuthLoginConfig> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const timeout = new Promise<OAuthLoginConfig>(resolve => {
      timer = setTimeout(() => {
        controller.abort()
        resolve(disabledConfig())
      }, 1500)
    })
    const request = (async () => {
      try {
        const response = await fetch('/api/auth/config', {
          headers: { Accept: 'application/json' },
          signal: controller.signal
        })
        if (!response.ok) return disabledConfig()
        const data = await response.json() as Record<string, unknown> | null
        const config = disabledConfig()
        if (data?.success === true) {
          for (const provider of OAUTH_PROVIDERS) {
            config[provider.id] = data[provider.configFlag] === true
          }
        }
        return config
      } catch {
        return disabledConfig()
      }
    })()
    return await Promise.race([request, timeout])
  } catch {
    return disabledConfig()
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

export async function fetchGithubLoginEnabled(): Promise<boolean> {
  return (await fetchOAuthLoginConfig()).github
}

// Resolved by the router before the auth page renders, so the buttons do not shift the form.
export const oauthLoginConfig = ref<OAuthLoginConfig | null>(null)
export const githubLoginConfig = ref<boolean | null>(null)

export async function preloadGithubLoginConfig(): Promise<void> {
  const config = await fetchOAuthLoginConfig()
  oauthLoginConfig.value = config
  githubLoginConfig.value = config.github
}

let pendingGithubSession: Promise<boolean> | null = null
let sessionFailure: OAuthFailure = 'github_failed'

export function waitForGithubSession(): Promise<boolean> | null {
  return pendingGithubSession
}

export function getOAuthSessionFailure(): OAuthFailure {
  return sessionFailure
}

/** Consume the initial OAuth handoff before routing to the application. */
export async function takeGithubSessionFailure(): Promise<boolean> {
  const pending = pendingGithubSession
  if (!pending) return false
  const success = await pending
  if (pendingGithubSession !== pending) return false
  pendingGithubSession = null
  return !success
}

/** Consume any provider's callback fragment once, before the router's authentication guards run. */
export function consumeGithubSession(): boolean {
  const hash = window.location.hash
  if (!hash) return false
  const raw = hash.slice(1)
  const params = new URLSearchParams(raw)
  const present = OAUTH_PROVIDERS.filter(provider => params.has(provider.fragmentKey))
  const provider = present[0]
  if (!provider) return false

  const parts = raw.split('&')
  const index = parts.findIndex(part => {
    const values = new URLSearchParams(part)
    return present.some(item => values.has(item.fragmentKey))
  })
  const previousAnchor = index > 0 ? parts.slice(0, index).join('&') : ''

  try {
    window.history.replaceState(
      window.history.state,
      '',
      window.location.pathname + window.location.search + (previousAnchor ? '#' + previousAnchor : '')
    )
  } catch {
    return false
  }

  const failure: OAuthFailure = present.length > 1 ? 'oauth_failed' : `${provider.id}_failed`
  const reject = () => {
    sessionFailure = failure
    pendingGithubSession = Promise.resolve(false)
    try {
      window.history.replaceState(window.history.state, '', '/auth?error=' + failure)
    } catch {
      // The router guard still redirects to the sign-in error page.
    }
    return false
  }

  try {
    const token = params.get(provider.fragmentKey) ?? ''
    const expiresAt = params.get('expires_at') ?? ''
    const expiry = Date.parse(expiresAt)
    const valid =
      present.length === 1 &&
      params.getAll(provider.fragmentKey).length === 1 &&
      params.getAll('expires_at').length === 1 &&
      /^[A-Za-z0-9._~-]{1,512}$/.test(token) &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(expiresAt) &&
      Number.isFinite(expiry) &&
      expiry > Date.now()

    if (!valid) {
      // Preserve the existing GitHub behavior: discard an invalid GitHub-only fragment.
      if (present.length === 1 && provider.id === 'github') return false
      return reject()
    }

    sessionFailure = failure
    const loading = saveGithubSession(token, expiresAt)
    const pending = loading.then(success => {
      if (pendingGithubSession !== pending) return success
      if (!success) {
        try {
          window.history.replaceState(window.history.state, '', '/auth?error=' + failure)
        } catch {
          // The router guard still redirects to the sign-in error page.
        }
      }
      return success
    })
    pendingGithubSession = pending

    const segments = window.location.pathname.split('/').filter(Boolean)
    const hasLocale = isSupportedWebLocale(segments[0] ?? '')
    const first = hasLocale ? segments[1] : segments[0]
    if (!first || first === 'auth') {
      const dashboard = hasLocale ? '/' + segments[0] + '/dashboard' : '/dashboard'
      window.history.replaceState(window.history.state, '', dashboard)
    }
    return true
  } catch {
    if (!window.location.hash) {
      try {
        window.history.replaceState(window.history.state, '', '/auth?error=' + failure)
      } catch {
        // Leave the cleaned URL in place if history cannot be updated.
      }
    }
    return false
  }
}

export const consumeOAuthSession = consumeGithubSession
