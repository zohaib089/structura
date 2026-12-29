import { ref } from 'vue'
import { safeRedirectPath } from '../router/redirect'
import { saveGithubSession } from './auth'
import { isSupportedWebLocale, localizedPath, type WebLocale } from './locale'

export function githubStartUrl(locale: WebLocale, redirect: unknown, invitation?: unknown): string {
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
  return '/api/auth/github/start?' + new URLSearchParams({ return: target }).toString()
}

export async function fetchGithubLoginEnabled(): Promise<boolean> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const timeout = new Promise<boolean>(resolve => {
      timer = setTimeout(() => {
        controller.abort()
        resolve(false)
      }, 1500)
    })
    const request = (async () => {
      try {
        const response = await fetch('/api/auth/config', {
          headers: { Accept: 'application/json' },
          signal: controller.signal
        })
        if (!response.ok) return false
        const data = await response.json() as { success?: unknown; githubLogin?: unknown } | null
        return data?.success === true && data.githubLogin === true
      } catch {
        return false
      }
    })()
    return await Promise.race([request, timeout])
  } catch {
    return false
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

// Resolved by the router before the auth page renders, so the button does not shift the form.
export const githubLoginConfig = ref<boolean | null>(null)

export async function preloadGithubLoginConfig(): Promise<void> {
  githubLoginConfig.value = await fetchGithubLoginEnabled()
}

let pendingGithubSession: Promise<boolean> | null = null

export function waitForGithubSession(): Promise<boolean> | null {
  return pendingGithubSession
}

/** Consume the initial GitHub handoff before routing to the application. */
export async function takeGithubSessionFailure(): Promise<boolean> {
  const pending = pendingGithubSession
  if (!pending) return false
  const success = await pending
  if (pendingGithubSession !== pending) return false
  pendingGithubSession = null
  return !success
}

/** Consume the callback fragment once, before the router's authentication guards run. */
export function consumeGithubSession(): boolean {
  const hash = window.location.hash
  if (!hash) return false
  const raw = hash.slice(1)
  const params = new URLSearchParams(raw)
  if (!params.has('github_session')) return false

  const parts = raw.split('&')
  const index = parts.findIndex(part => new URLSearchParams(part).has('github_session'))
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

  try {
    const token = params.get('github_session') ?? ''
    const expiresAt = params.get('expires_at') ?? ''
    if (params.getAll('github_session').length !== 1 || params.getAll('expires_at').length !== 1) return false
    if (!/^[A-Za-z0-9._~-]{1,512}$/.test(token)) return false
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(expiresAt)) return false
    const expiry = Date.parse(expiresAt)
    if (!Number.isFinite(expiry) || expiry <= Date.now()) return false

    const loading = saveGithubSession(token, expiresAt)
    const pending = loading.then(success => {
      if (pendingGithubSession !== pending) return success
      if (!success) {
        try {
          window.history.replaceState(window.history.state, '', '/auth?error=github_failed')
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
        window.history.replaceState(window.history.state, '', '/auth?error=github_failed')
      } catch {
        // Leave the cleaned URL in place if history cannot be updated.
      }
    }
    return false
  }
}
