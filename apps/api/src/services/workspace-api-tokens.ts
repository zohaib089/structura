import { createHash, randomBytes } from 'node:crypto'
import type { WorkspaceQuery } from '../db/types.js'

/**
 * Atlasmith workspace CI/API tokens: `atm_` + 32 random bytes (base64url). Only the 12-char prefix and the
 * SHA-256 hex digest are stored; the raw token is returned once at creation and never logged.
 */
export const API_TOKEN_PREFIX = 'atm_'
export const API_TOKEN_SCOPES = ['scans:read', 'scans:write', 'rules:read', 'rules:write'] as const
export type ApiTokenScope = typeof API_TOKEN_SCOPES[number]
export const API_TOKEN_EXPIRY_DAYS = [30, 90, 365] as const
const TOKEN_RE = /^atm_[A-Za-z0-9_-]{43}$/

export function generateApiToken(): { token: string; tokenPrefix: string; tokenHash: string } {
  const token = `${API_TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`
  return { token, tokenPrefix: token.slice(0, 12), tokenHash: hashApiToken(token) }
}

export function hashApiToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export function isApiTokenFormat(token: unknown): token is string {
  return typeof token === 'string' && TOKEN_RE.test(token)
}

/** Raw `atm_` token from `Authorization: Bearer atm_...`, or null when the header is not an API token. */
export function bearerApiToken(authorization: string | undefined): string | null {
  if (!authorization?.startsWith('Bearer ')) return null
  const value = authorization.slice(7).trim()
  return value.startsWith(API_TOKEN_PREFIX) ? value : null
}

export type ApiTokenInput =
  | { ok: true; label: string; expiresInDays: number | null; scopes: ApiTokenScope[] }
  | { ok: false; message: string }

export function parseApiTokenInput(body: unknown): ApiTokenInput {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return { ok: false, message: 'Body must be a JSON object.' }
  const { label, expiresInDays, scopes } = body as Record<string, unknown>
  if (typeof label !== 'string' || !label.trim() || label.trim().length > 120) {
    return { ok: false, message: 'label is required and must be 1 to 120 characters.' }
  }
  if (expiresInDays !== undefined && expiresInDays !== null && !(API_TOKEN_EXPIRY_DAYS as readonly unknown[]).includes(expiresInDays)) {
    return { ok: false, message: 'expiresInDays must be 30, 90, 365 or null.' }
  }
  let parsedScopes: ApiTokenScope[] = ['scans:read']
  if (scopes !== undefined) {
    if (!Array.isArray(scopes) || scopes.length === 0 || !scopes.every(s => (API_TOKEN_SCOPES as readonly unknown[]).includes(s))) {
      return { ok: false, message: `scopes must be a non-empty subset of ${API_TOKEN_SCOPES.join(', ')}.` }
    }
    parsedScopes = API_TOKEN_SCOPES.filter(s => scopes.includes(s))
  }
  return { ok: true, label: label.trim(), expiresInDays: (expiresInDays as number | null | undefined) ?? null, scopes: parsedScopes }
}

const iso = (value: unknown) => (value instanceof Date ? value.toISOString() : typeof value === 'string' ? value : null)

export type ApiTokenStatus = 'active' | 'revoked' | 'expired'

export function apiTokenStatus(row: { revoked_at?: unknown; expires_at?: unknown }, now: Date = new Date()): ApiTokenStatus {
  if (row.revoked_at) return 'revoked'
  const expires = iso(row.expires_at)
  if (expires && Date.parse(expires) <= now.getTime()) return 'expired'
  return 'active'
}

/** Public projection: never token_hash or the raw token. */
export function toApiTokenSummary(row: Record<string, unknown>, now: Date = new Date()) {
  return {
    id: String(row.id),
    label: String(row.label ?? ''),
    tokenPrefix: String(row.token_prefix ?? ''),
    scopes: Array.isArray(row.scopes) ? row.scopes.map(String) : [],
    expiresAt: iso(row.expires_at),
    lastUsedAt: iso(row.last_used_at),
    revokedAt: iso(row.revoked_at),
    createdAt: iso(row.created_at),
    status: apiTokenStatus(row, now)
  }
}

export type VerifyApiTokenResult =
  | { ok: true; tokenId: string; workspaceId: string; scopes: string[]; createdBy: string | null }
  | { ok: false; status: 401 | 403; message: string }

/**
 * Malformed, unknown, revoked or expired -> 401; another workspace or missing scope -> 403.
 * On success last_used_at is set to NOW().
 */
export async function verifyWorkspaceApiToken(
  query: WorkspaceQuery,
  rawToken: string,
  workspaceId: string,
  requiredScope: ApiTokenScope
): Promise<VerifyApiTokenResult> {
  const invalid = { ok: false as const, status: 401 as const, message: 'API token is invalid, revoked or expired.' }
  if (!isApiTokenFormat(rawToken)) return invalid
  const found = await query(
    `SELECT id, workspace_id, scopes, created_by FROM workspace_api_tokens
     WHERE token_hash = $1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > NOW())`,
    [hashApiToken(rawToken)]
  )
  const row = found.rows[0]
  if (!row) return invalid
  if (row.workspace_id !== workspaceId) return { ok: false, status: 403, message: 'API token does not belong to this workspace.' }
  const scopes = Array.isArray(row.scopes) ? row.scopes.map(String) : []
  if (!scopes.includes(requiredScope)) return { ok: false, status: 403, message: `API token is missing the ${requiredScope} scope.` }
  await query('UPDATE workspace_api_tokens SET last_used_at = NOW() WHERE id = $1', [row.id])
  return {
    ok: true,
    tokenId: String(row.id),
    workspaceId: String(row.workspace_id),
    scopes,
    createdBy: typeof row.created_by === 'string' ? row.created_by : null
  }
}
