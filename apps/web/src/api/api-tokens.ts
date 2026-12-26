import { getCurrentSession } from '../services/auth'

/** Atlasmith workspace CI/API tokens (API contract from PRs #223 and #263). The raw token is only ever returned once, on create. */
export const API_TOKEN_SCOPES = ['scans:read', 'scans:write', 'rules:read', 'rules:write'] as const
export type ApiTokenScope = typeof API_TOKEN_SCOPES[number]
export const API_TOKEN_EXPIRY_PRESETS = [30, 90, 365, null] as const
export type ApiTokenExpiry = typeof API_TOKEN_EXPIRY_PRESETS[number]
export type ApiTokenStatus = 'active' | 'revoked' | 'expired'
export const API_TOKEN_LABEL_MAX = 120

export interface ApiTokenSummary {
  id: string
  label: string
  tokenPrefix: string
  scopes: ApiTokenScope[]
  expiresAt: string | null
  lastUsedAt: string | null
  revokedAt: string | null
  createdAt: string | null
  status: ApiTokenStatus
}
export interface CreatedApiToken extends ApiTokenSummary {
  token: string
}
export interface CreateApiTokenInput {
  label: string
  expiresInDays: ApiTokenExpiry
  scopes: ApiTokenScope[]
}

export interface RotatedApiToken {
  token: ApiTokenSummary
  plaintext: string
  rotatedFromTokenId: string
}

export class ApiTokenError extends Error {
  readonly status: number
  readonly code: string | null
  constructor(message: string, status: number, code: string | null = null) {
    super(message)
    this.status = status
    this.code = code
    this.name = 'ApiTokenError'
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
const str = (value: unknown): string | null => (typeof value === 'string' ? value : null)

/** Mirrors the server's apiTokenStatus: revoked wins, then expiry in the past, else active. */
export function deriveApiTokenStatus(token: { revokedAt: string | null; expiresAt: string | null }, now: Date = new Date()): ApiTokenStatus {
  if (token.revokedAt) return 'revoked'
  if (token.expiresAt) {
    const t = Date.parse(token.expiresAt)
    if (!Number.isNaN(t) && t <= now.getTime()) return 'expired'
  }
  return 'active'
}

export function parseApiToken(value: unknown, now: Date = new Date()): ApiTokenSummary | null {
  if (!isRecord(value) || typeof value.id !== 'string') return null
  const scopes = Array.isArray(value.scopes) ? API_TOKEN_SCOPES.filter(s => (value.scopes as unknown[]).includes(s)) : []
  const base = {
    id: value.id,
    label: str(value.label) ?? '',
    tokenPrefix: str(value.tokenPrefix) ?? '',
    scopes,
    expiresAt: str(value.expiresAt),
    lastUsedAt: str(value.lastUsedAt),
    revokedAt: str(value.revokedAt),
    createdAt: str(value.createdAt)
  }
  const derived = deriveApiTokenStatus(base, now)
  const server = value.status === 'active' || value.status === 'revoked' || value.status === 'expired' ? value.status : null
  // Client clock can move a token from active to expired between list and render; never downgrade revoked/expired.
  return { ...base, status: server && server !== 'active' ? server : derived }
}

async function readBody(response: Response): Promise<Record<string, unknown>> {
  try {
    const body: unknown = await response.json()
    return isRecord(body) ? body : {}
  } catch {
    return {}
  }
}

async function request(path: string, init: RequestInit = {}): Promise<Record<string, unknown>> {
  const session = getCurrentSession()
  if (!session) throw new ApiTokenError('Your session has expired. Please sign in again.', 401)
  const headers: Record<string, string> = { Authorization: `Bearer ${session.token}`, Accept: 'application/json' }
  if (init.body !== undefined) headers['Content-Type'] = 'application/json'
  const response = await fetch(path, { ...init, headers })
  const body = await readBody(response)
  if (!response.ok || body.success !== true) {
    throw new ApiTokenError(str(body.message) ?? `Request failed (${response.status}).`, response.status, str(body.code))
  }
  return body
}

const base = (workspaceId: string) => `/api/workspaces/${encodeURIComponent(workspaceId)}/api-tokens`

export async function listApiTokens(workspaceId: string): Promise<ApiTokenSummary[]> {
  const body = await request(base(workspaceId))
  return Array.isArray(body.apiTokens)
    ? body.apiTokens.map(t => parseApiToken(t)).filter((t): t is ApiTokenSummary => t !== null)
    : []
}

/** POST { label 1..120 trimmed, expiresInDays 30|90|365|null, scopes non-empty }: validated client-side like the server. */
export async function createApiToken(workspaceId: string, input: CreateApiTokenInput): Promise<CreatedApiToken> {
  const label = typeof input.label === 'string' ? input.label.trim() : ''
  if (!label || label.length > API_TOKEN_LABEL_MAX) throw new ApiTokenError('label is required and must be 1 to 120 characters.', 400)
  if (!(API_TOKEN_EXPIRY_PRESETS as readonly unknown[]).includes(input.expiresInDays)) throw new ApiTokenError('Invalid expiry.', 400)
  const scopes = API_TOKEN_SCOPES.filter(s => input.scopes.includes(s))
  if (scopes.length === 0) throw new ApiTokenError('Select at least one scope.', 400)
  const body = await request(base(workspaceId), {
    method: 'POST',
    body: JSON.stringify({ label, expiresInDays: input.expiresInDays, scopes })
  })
  const raw = isRecord(body.apiToken) ? body.apiToken : {}
  const parsed = parseApiToken(raw)
  const token = str(raw.token)
  if (!parsed || !token) throw new ApiTokenError('Unexpected response from the server.', 500)
  return { ...parsed, token }
}

export async function revokeApiToken(workspaceId: string, tokenId: string): Promise<ApiTokenSummary> {
  const body = await request(`${base(workspaceId)}/${encodeURIComponent(tokenId)}`, { method: 'DELETE' })
  const parsed = parseApiToken(body.apiToken)
  if (!parsed) throw new ApiTokenError('Unexpected response from the server.', 500)
  return parsed
}

/** POST .../rotate: 200 { success, token, plaintext, rotatedFromTokenId }. The plaintext is returned only once. */
export async function rotateWorkspaceApiToken(workspaceId: string, tokenId: string): Promise<RotatedApiToken> {
  const body = await request(`${base(workspaceId)}/${encodeURIComponent(tokenId)}/rotate`, { method: 'POST', cache: 'no-store' })
  const token = parseApiToken(body.token)
  const plaintext = str(body.plaintext)
  const rotatedFromTokenId = str(body.rotatedFromTokenId)
  if (!token || !plaintext || !rotatedFromTokenId) throw new ApiTokenError('Unexpected response from the server.', 500)
  return { token, plaintext, rotatedFromTokenId }
}
