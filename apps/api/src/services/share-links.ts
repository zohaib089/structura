import { createHash, randomBytes } from 'node:crypto'

/**
 * Atlasmith shareable read-only scan links. Tokens are 32 random bytes (base64url, 43 chars) returned once;
 * only their SHA-256 hex digest is stored. Never log a token or its hash.
 */
export const SHARE_LABEL_MAX = 120
export const SHARE_EXPIRES_MIN_DAYS = 1
export const SHARE_EXPIRES_MAX_DAYS = 90
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/

export function generateShareToken(): string {
  return randomBytes(32).toString('base64url')
}

export function hashShareToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

/** Format check before hashing: exactly what generateShareToken produces. */
export function isShareTokenFormat(token: unknown): token is string {
  return typeof token === 'string' && TOKEN_RE.test(token)
}

export type ShareLinkInput = { ok: true; label: string | null; expiresInDays: number | null } | { ok: false; message: string }

export function parseShareLinkInput(body: unknown): ShareLinkInput {
  const record = body !== null && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : {}
  if (body !== undefined && body !== null && (typeof body !== 'object' || Array.isArray(body))) {
    return { ok: false, message: 'Body must be a JSON object.' }
  }
  let label: string | null = null
  if (record.label !== undefined && record.label !== null) {
    if (typeof record.label !== 'string') return { ok: false, message: 'label must be a string.' }
    const trimmed = record.label.trim()
    if (trimmed.length > SHARE_LABEL_MAX) return { ok: false, message: `label must be ${SHARE_LABEL_MAX} characters or fewer.` }
    label = trimmed || null
  }
  let expiresInDays: number | null = null
  if (record.expiresInDays !== undefined && record.expiresInDays !== null) {
    const days = record.expiresInDays
    if (typeof days !== 'number' || !Number.isInteger(days) || days < SHARE_EXPIRES_MIN_DAYS || days > SHARE_EXPIRES_MAX_DAYS) {
      return { ok: false, message: `expiresInDays must be an integer from ${SHARE_EXPIRES_MIN_DAYS} to ${SHARE_EXPIRES_MAX_DAYS}.` }
    }
    expiresInDays = days
  }
  return { ok: true, label, expiresInDays }
}

const iso = (value: unknown): string | null =>
  value instanceof Date ? value.toISOString() : typeof value === 'string' ? value : null

/** Management listing row: never token, token_hash, or user emails (createdBy is the creator's user id). */
export function toShareLinkSummary(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    label: typeof row.label === 'string' ? row.label : null,
    expiresAt: iso(row.expires_at),
    revokedAt: iso(row.revoked_at),
    createdAt: iso(row.created_at),
    createdBy: typeof row.created_by === 'string' ? row.created_by : null,
    viewCount: Number(row.view_count ?? 0),
    lastAccessedAt: iso(row.last_accessed_at)
  }
}

/** Public payload: scan id/date, link label, project name, stored graph/report. No user/workspace identifiers. */
export function toSharedScan(row: Record<string, unknown>) {
  return {
    success: true as const,
    scan: {
      id: String(row.scan_id),
      createdAt: iso(row.scan_created_at),
      label: typeof row.label === 'string' ? row.label : null,
      projectName: typeof row.project_name === 'string' ? row.project_name : null
    },
    graph: row.graph_json ?? null,
    report: row.report_json ?? null
  }
}
