import { createMemoryHistory } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { encodeAuthRedirect, safeRedirectPath } from '../../src/router/redirect'
import { authRedesignMessages } from '../../src/services/auth-redesign-messages'
import { fallbackMessages } from '../../src/services/fallback-messages'
import { landingRedesignMessages } from '../../src/services/landing-redesign-messages'
import { LOCALE_PREFERENCE_KEY, WEB_LOCALES } from '../../src/services/locale'

const { getCurrentSession } = vi.hoisted(() => ({
  getCurrentSession: vi.fn()
}))

vi.mock('../../src/services/auth', () => ({ getCurrentSession }))

import { createAppRouter } from '../../src/router'

describe('safeRedirectPath', () => {
  it('accepts safe relative workspace paths with query and hash', () => {
    expect(safeRedirectPath('/en/w/ws-1/scans?filter=recent#top')).toBe('/en/w/ws-1/scans?filter=recent#top')
    expect(safeRedirectPath('/ur/pricing')).toBe('/ur/pricing')
  })

  it('rejects external URLs, protocol-relative paths, backslashes, schemes, and auth loops', () => {
    const bad = [
      '',
      '   ',
      'https://evil.example/phish',
      'http://evil.example',
      '//evil.example/path',
      '/\\evil.example',
      'javascript:alert(1)',
      '/en/auth',
      '/en/auth/login',
      '/ur/auth/signup?foo=1',
      '/auth',
      '/en/w/ws-1\nLocation: https://evil.example',
      null,
      undefined,
      123
    ]
    for (const candidate of bad) {
      expect(safeRedirectPath(candidate), String(candidate)).toBeNull()
    }
    expect(encodeAuthRedirect('/en/auth/login')).toBeUndefined()
    expect(encodeAuthRedirect('/en/w/ws-1/scans')).toBe('/en/w/ws-1/scans')
  })
})

describe('auth guards and 404 fallback routes', () => {
  beforeEach(() => {
    localStorage.clear()
    getCurrentSession.mockReturnValue(null)
  })

  it('redirects unauthenticated /w/* and /:locale/w/* to /:locale/auth?redirect=...', async () => {
    localStorage.setItem(LOCALE_PREFERENCE_KEY, 'en')
    const router = createAppRouter(createMemoryHistory())

    await router.push('/w/ws-42/scans?view=all')
    expect(router.currentRoute.value.path).toBe('/en/auth')
    expect(router.currentRoute.value.query.redirect).toBe('/en/w/ws-42/scans?view=all')
  })

  it('redirects authenticated /:locale/auth to validated ?redirect= target or workspace fallback', async () => {
    getCurrentSession.mockReturnValue({ token: 'active-session' })
    const router = createAppRouter(createMemoryHistory())

    await router.push('/en/auth?redirect=%2Fen%2Fw%2Fws-9%2Fmembers')
    expect(router.currentRoute.value.fullPath).toBe('/en/w/ws-9/members')

    await router.push('/en/auth?redirect=https%3A%2F%2Fevil.example')
    expect(router.currentRoute.value.path).toBe('/en/w/pending')
  })

  it('routes unknown localized and unlocalized paths to the branded 404 not-found view', async () => {
    localStorage.setItem(LOCALE_PREFERENCE_KEY, 'en')
    const router = createAppRouter(createMemoryHistory())

    await router.push('/en/no-such-route')
    expect(router.currentRoute.value.name).toBe('not-found')

    await router.push('/totally-unknown/path')
    expect(router.currentRoute.value.name).toBe('not-found')
    expect(router.currentRoute.value.path).toBe('/en/totally-unknown/path')
  })
})

describe('redesign PR 1 localization parity across all 10 locales', () => {
  it('provides non-empty localized copy and zero legacy product name mentions in every locale', () => {
    for (const { tag } of WEB_LOCALES) {
      const fb = fallbackMessages(tag)
      const lr = landingRedesignMessages(tag)
      const ar = authRedesignMessages(tag)
      const combined = JSON.stringify({ fb, lr, ar })
      expect(combined.toLowerCase(), tag).not.toContain('structura')
      expect(fb.notFoundTitle.trim().length, tag).toBeGreaterThan(0)
      expect(lr.steps).toHaveLength(3)
      expect(lr.privacyPills).toHaveLength(3)
      expect(ar.values).toHaveLength(3)
    }
  })
})
