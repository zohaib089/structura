import { getCurrentSession } from './auth'
import type { OAuthLoginConfig } from './oauth-auth'
import { OAUTH_PROVIDERS, type OAuthProviderId } from './oauth-providers'
import type { ConnectedAccountMessageKey } from './connected-accounts-messages'

export interface ConnectedIdentity {
  provider: OAuthProviderId
  login: string | null
  email: string | null
  linkedAt: string
}

export interface ConnectedAccounts {
  identities: ConnectedIdentity[]
  canUnlink: Partial<Record<OAuthProviderId, boolean>>
}

export const LINK_ERROR_CODES = [
  'link_session', 'account_conflict', 'already_linked', 'state',
  'denied', 'exchange_failed', 'profile_failed', 'unverified_email', 'failed'
] as const

export class ConnectedAccountsError extends Error {
  readonly status: number
  readonly code: string

  constructor(status: number, code = '') {
    super('Connected accounts request failed.')
    this.name = 'ConnectedAccountsError'
    this.status = status
    this.code = code
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

export function findConnectedProvider(value: unknown) {
  return OAUTH_PROVIDERS.find(provider => provider.id === value)
}

function identitiesFrom(data: Record<string, unknown>): ConnectedIdentity[] {
  if (!Array.isArray(data.identities)) throw new ConnectedAccountsError(200)
  return data.identities.map((item: unknown) => {
    const row = record(item)
    if (!row || typeof row.provider !== 'string') throw new ConnectedAccountsError(200)
    return {
      provider: row.provider as OAuthProviderId,
      login: typeof row.login === 'string' ? row.login : null,
      email: typeof row.email === 'string' ? row.email : null,
      linkedAt: typeof row.linkedAt === 'string' ? row.linkedAt : ''
    }
  })
}

async function decode(response: Response): Promise<Record<string, unknown>> {
  let data: Record<string, unknown> | null = null
  try {
    data = record(await response.json())
  } catch {
    // Handle an empty or invalid response below.
  }
  if (!response.ok || !data || data.success === false) {
    throw new ConnectedAccountsError(response.status, typeof data?.code === 'string' ? data.code : '')
  }
  return data
}

async function authorized(path: string, method: 'GET' | 'DELETE' = 'GET', linking = false) {
  const token = getCurrentSession()?.token
  if (!token) throw new ConnectedAccountsError(401)
  const response = await fetch(path, {
    ...(method === 'DELETE' ? { method } : {}),
    headers: { Authorization: `Bearer ${token}` },
    ...(linking ? { credentials: 'include' as const } : { cache: 'no-store' as const })
  })
  return decode(response)
}

export async function fetchConnectedAccountConfig(): Promise<OAuthLoginConfig> {
  const data = await decode(await fetch('/api/auth/config', {
    headers: { Accept: 'application/json' },
    cache: 'no-store'
  }))
  return {
    github: data.githubLogin === true,
    google: data.googleLogin === true,
    gitlab: data.gitlabLogin === true
  }
}

export async function listConnectedAccounts(): Promise<ConnectedAccounts> {
  return accountsFrom(await authorized('/api/auth/identities'))
}

function accountsFrom(data: Record<string, unknown>): ConnectedAccounts {
  const allowed = record(data.canUnlink)
  const canUnlink: ConnectedAccounts['canUnlink'] = {}
  for (const provider of OAUTH_PROVIDERS) {
    canUnlink[provider.id] = allowed?.[provider.id] === true
  }
  return { identities: identitiesFrom(data), canUnlink }
}

/** Only HTTPS provider pages and same-origin destinations are allowed. */
export function safeAuthorizationUrl(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || /[\u0000-\u001F\u007F\\]/.test(value)) {
    throw new ConnectedAccountsError(200)
  }
  let url: URL
  try {
    url = new URL(value, window.location.origin)
  } catch {
    throw new ConnectedAccountsError(200)
  }
  const sameOrigin = url.origin === window.location.origin &&
    (url.protocol === 'http:' || url.protocol === 'https:')
  if ((url.protocol !== 'https:' && !sameOrigin) || url.username || url.password) {
    throw new ConnectedAccountsError(200)
  }
  return url.href
}

export async function startAccountLink(provider: OAuthProviderId, returnPath?: string): Promise<string> {
  const query = returnPath ? `?${new URLSearchParams({ return: returnPath }).toString()}` : ''
  const data = await authorized(`/api/auth/${encodeURIComponent(provider)}/link/start${query}`, 'GET', true)
  return safeAuthorizationUrl(data.authorizeUrl)
}

export const accountLinkNavigation = {
  assign(url: string) {
    window.location.assign(url)
  }
}

export async function unlinkConnectedAccount(provider: OAuthProviderId): Promise<ConnectedAccounts> {
  return accountsFrom(await authorized(`/api/auth/identities/${encodeURIComponent(provider)}`, 'DELETE'))
}

export interface ConnectedAccountNotice {
  kind: 'success' | 'error'
  key: ConnectedAccountMessageKey
  provider?: OAuthProviderId
}

export function connectedAccountError(value: unknown): ConnectedAccountNotice {
  if (typeof value === 'string') {
    for (const provider of OAUTH_PROVIDERS) {
      for (const code of LINK_ERROR_CODES) {
        if (value === `${provider.id}_${code}`) {
          return { kind: 'error', key: code, provider: provider.id }
        }
      }
    }
  }
  return { kind: 'error', key: 'genericError' }
}
