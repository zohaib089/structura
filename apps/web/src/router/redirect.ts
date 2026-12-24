import { WEB_LOCALES } from '../services/locale'

const localeTagSet = new Set<string>(WEB_LOCALES.map(locale => locale.tag))

/**
 * Validates an internal redirect target from query parameters (e.g. ?redirect=...).
 * Rejects protocol-relative URLs, external origins, backslashes, control characters,
 * dangerous schemes, and auth-page redirect loops.
 */
export function safeRedirectPath(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const value = raw.trim()
  if (!value || value.length > 2048) return null
  if (!value.startsWith('/')) return null
  if (value.startsWith('//')) return null
  if (value.includes('\\') || /[\u0000-\u001F\u007F]/.test(value)) return null

  let parsed: URL
  try {
    parsed = new URL(value, 'https://atlasmith.local')
  } catch {
    return null
  }

  if (parsed.origin !== 'https://atlasmith.local') return null
  if (parsed.protocol !== 'https:') return null

  // Prevent redirect loops back into /auth or /:locale/auth
  const segments = parsed.pathname.split('/').filter(Boolean)
  const firstSegment = segments[0] ?? ''
  const secondSegment = segments[1] ?? ''
  if (firstSegment === 'auth' || (localeTagSet.has(firstSegment) && secondSegment === 'auth')) {
    return null
  }

  return `${parsed.pathname}${parsed.search}${parsed.hash}`
}

/**
 * Returns a safe relative path to pass as ?redirect= when sending an unauthenticated user to auth.
 */
export function encodeAuthRedirect(fullPath: string): string | undefined {
  const safe = safeRedirectPath(fullPath)
  return safe ?? undefined
}
