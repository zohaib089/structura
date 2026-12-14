import { BROWSER_SCAN_LIMITS } from './limits'

export type PathCheck = { ok: true; path: string } | { ok: false; reason: 'absolute' | 'traversal' | 'drive-letter' | 'empty' | 'control-character' | 'too-long' | 'too-deep' }

/**
 * Checks one path from a zip or a picked folder and returns it as a clean relative POSIX path.
 * Rejects absolute paths, drive letters (C:\\, C:/, C:), `..` segments, control characters, and paths that are
 * very long or very deep. Backslashes count as separators, as Windows zip tools write them.
 */
export function checkEntryPath(raw: string): PathCheck {
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(raw)) return { ok: false, reason: 'control-character' }
  const slashed = raw.replace(/\\/g, '/')
  if (/^[a-zA-Z]:/.test(slashed)) return { ok: false, reason: 'drive-letter' }
  if (slashed.startsWith('/') || slashed.startsWith('//')) return { ok: false, reason: 'absolute' }
  const segments: string[] = []
  for (const segment of slashed.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') return { ok: false, reason: 'traversal' }
    segments.push(segment)
  }
  if (segments.length === 0) return { ok: false, reason: 'empty' }
  if (segments.length > BROWSER_SCAN_LIMITS.maxPathDepth) return { ok: false, reason: 'too-deep' }
  const path = segments.join('/')
  if (path.length > BROWSER_SCAN_LIMITS.maxPathLength) return { ok: false, reason: 'too-long' }
  return { ok: true, path }
}
