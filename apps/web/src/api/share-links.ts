import { getCurrentSession } from '../services/auth'

/** Atlasmith shareable read-only scan links (API contract from PR #211). */
export interface ShareLink {
  id: string
  label: string | null
  expiresAt: string | null
  revokedAt: string | null
  createdAt: string | null
  createdBy: string | null
  /** PR #219: successful public views of this link. */
  viewCount: number
  lastAccessedAt: string | null
}

/** Returned once by POST: the only time the raw token is visible. */
export interface CreatedShareLink {
  id: string
  token: string
  label: string | null
  expiresAt: string | null
  createdAt: string | null
}

export interface SharedScan {
  scan: { id: string; createdAt: string | null; label: string | null; projectName: string | null }
  graph: unknown
  report: unknown
}

export type ShareExpiryPreset = 7 | 30 | 90 | null
export const SHARE_EXPIRY_PRESETS: readonly ShareExpiryPreset[] = [7, 30, 90, null]
export const SHARE_LABEL_MAX = 120

export class ShareLinkApiError extends Error {
  readonly status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
    this.name = 'ShareLinkApiError'
  }
}

/** Invalid, unknown, expired and revoked tokens all share one 404 on the public endpoint. */
export class SharedScanNotFoundError extends Error {
  constructor() {
    super('Shared scan not found.')
    this.name = 'SharedScanNotFoundError'
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
const str = (value: unknown): string | null => (typeof value === 'string' ? value : null)

const viewCountOf = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0

export function parseShareLink(value: unknown): ShareLink | null {
  if (!isRecord(value) || typeof value.id !== 'string') return null
  return {
    id: value.id,
    label: str(value.label),
    expiresAt: str(value.expiresAt),
    revokedAt: str(value.revokedAt),
    createdAt: str(value.createdAt),
    createdBy: str(value.createdBy),
    viewCount: viewCountOf(value.viewCount),
    lastAccessedAt: str(value.lastAccessedAt)
  }
}

export type ShareLinkStatus = 'active' | 'revoked' | 'expired'
export function shareLinkStatus(link: Pick<ShareLink, 'revokedAt' | 'expiresAt'>, now = Date.now()): ShareLinkStatus {
  if (link.revokedAt) return 'revoked'
  if (link.expiresAt && Date.parse(link.expiresAt) <= now) return 'expired'
  return 'active'
}

/** Picks the singular/plural template for a view count using the locale's plural rules. */
export function shareViewCountTemplate(count: number, locale: string, text: { one: string; other: string }): string {
  let rule: string
  try {
    rule = new Intl.PluralRules(locale).select(count)
  } catch {
    rule = count === 1 ? 'one' : 'other'
  }
  return rule === 'one' ? text.one : text.other
}

export function sharedScanUrl(token: string, origin = window.location.origin): string {
  return `${origin}/shared/${encodeURIComponent(token)}`
}

async function readBody(response: Response): Promise<Record<string, unknown>> {
  try {
    const body: unknown = await response.json()
    return isRecord(body) ? body : {}
  } catch {
    return {}
  }
}

async function managed(path: string, init: RequestInit = {}): Promise<Record<string, unknown>> {
  const session = getCurrentSession()
  if (!session) throw new ShareLinkApiError('Your session has expired. Please sign in again.', 401)
  const headers: Record<string, string> = { Authorization: `Bearer ${session.token}` }
  if (init.body !== undefined) headers['Content-Type'] = 'application/json'
  const response = await fetch(path, { ...init, headers })
  const body = await readBody(response)
  if (!response.ok || body.success !== true) {
    throw new ShareLinkApiError(str(body.message) ?? `Request failed (${response.status}).`, response.status)
  }
  return body
}

const base = (workspaceId: string, scanId: string) =>
  `/api/workspaces/${encodeURIComponent(workspaceId)}/scans/${encodeURIComponent(scanId)}/share-links`

/** POST: body { label?: string|null, expiresInDays?: 1..90|null }. 201 with the raw token once. */
export async function createShareLink(
  workspaceId: string,
  scanId: string,
  input: { label?: string | null; expiresInDays?: ShareExpiryPreset }
): Promise<CreatedShareLink> {
  const label = input.label?.trim() ? input.label.trim().slice(0, SHARE_LABEL_MAX) : null
  const body = await managed(base(workspaceId, scanId), {
    method: 'POST',
    body: JSON.stringify({ label, expiresInDays: input.expiresInDays ?? null })
  })
  const link = body.shareLink
  if (!isRecord(link) || typeof link.id !== 'string' || typeof link.token !== 'string') {
    throw new ShareLinkApiError('The share link response was invalid.', 500)
  }
  return { id: link.id, token: link.token, label: str(link.label), expiresAt: str(link.expiresAt), createdAt: str(link.createdAt) }
}

export async function listShareLinks(workspaceId: string, scanId: string): Promise<ShareLink[]> {
  const body = await managed(base(workspaceId, scanId))
  if (!Array.isArray(body.shareLinks)) return []
  return body.shareLinks.map(parseShareLink).filter((link): link is ShareLink => link !== null)
}

export async function revokeShareLink(workspaceId: string, scanId: string, linkId: string): Promise<ShareLink | null> {
  const body = await managed(`${base(workspaceId, scanId)}/${encodeURIComponent(linkId)}`, { method: 'DELETE' })
  return parseShareLink(body.shareLink)
}

/** Public, unauthenticated: never sends a session header and never redirects to sign-in. */
export async function getSharedScan(token: string, options: { signal?: AbortSignal } = {}): Promise<SharedScan> {
  const response = await fetch(`/api/shared/${encodeURIComponent(token)}`, { signal: options.signal, credentials: 'omit' })
  if (response.status === 404) throw new SharedScanNotFoundError()
  const body = await readBody(response)
  if (!response.ok || body.success !== true || !isRecord(body.scan)) {
    throw new ShareLinkApiError(str(body.message) ?? `Request failed (${response.status}).`, response.status)
  }
  const scan = body.scan
  return {
    scan: { id: String(scan.id ?? ''), createdAt: str(scan.createdAt), label: str(scan.label), projectName: str(scan.projectName) },
    graph: body.graph ?? null,
    report: body.report ?? null
  }
}
