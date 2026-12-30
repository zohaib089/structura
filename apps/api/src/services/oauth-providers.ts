export type OAuthProviderName = 'github' | 'google' | 'gitlab'
export type OAuthFetch = (url: string, init: RequestInit) => Promise<Response>
export type OAuthProfileRequest = (url: string, headers: Record<string, string>) => Promise<unknown>

export interface OAuthProfile {
  providerUserId: string
  email: unknown
  emailVerified: boolean
  name: string
  avatarUrl?: string
  providerLogin?: string | null
}

export interface OAuthConfig {
  clientId: string
  clientSecret: string
  redirectUri: string
  frontendUrl: string
  secureCookies: boolean
  baseUrl?: string
}

export interface OAuthProvider {
  name: OAuthProviderName
  envPrefix: string
  authorizeUrl: string | ((config: OAuthConfig) => string)
  tokenUrl: string | ((config: OAuthConfig) => string)
  scopes: string
  includeGrantType: boolean
  maxCodeLength: number
  baseUrl?: (env: NodeJS.ProcessEnv) => string | null
  fetchProfile: (accessToken: string, request: OAuthProfileRequest, config: OAuthConfig) => Promise<OAuthProfile>
}

type Json = Record<string, unknown>
const record = (value: unknown): Json | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Json : null

function displayName(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 200)
  }
  return ''
}

function providerLogin(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function avatar(value: unknown): { avatarUrl?: string } {
  return typeof value === 'string' && value ? { avatarUrl: value } : {}
}

function gitlabBaseUrl(env: NodeJS.ProcessEnv): string | null {
  const raw = env.GITLAB_OAUTH_BASE_URL
  if (raw === undefined) return 'https://gitlab.com'
  if (!raw.startsWith('https://') || !/^https:\/\/[^/?#@\\\s]+\/?$/.test(raw) || /[\u0000-\u001F\u007F]/.test(raw)) return null
  try {
    const parsed = new URL(raw)
    if (parsed.protocol !== 'https:' || !parsed.hostname || parsed.username || parsed.password) return null
    return parsed.origin
  } catch {
    return null
  }
}

export const oauthProviders: Record<OAuthProviderName, OAuthProvider> = {
  github: {
    name: 'github',
    envPrefix: 'GITHUB_OAUTH',
    authorizeUrl: 'https://github.com/login/oauth/authorize',
    tokenUrl: 'https://github.com/login/oauth/access_token',
    scopes: 'read:user user:email',
    includeGrantType: false,
    maxCodeLength: 512,
    async fetchProfile(accessToken, request) {
      const headers = { Authorization: `Bearer ${accessToken}`, Accept: 'application/vnd.github+json', 'User-Agent': 'Atlasmith' }
      const profile = await request('https://api.github.com/user', headers) as Record<string, unknown> | null
      const emails = await request('https://api.github.com/user/emails', headers)
      const providerUserId = typeof profile?.id === 'number' || typeof profile?.id === 'string' ? String(profile.id) : ''
      if (!providerUserId) throw new Error('Unable to load the provider profile.')
      const primary = Array.isArray(emails)
        ? (emails as Array<{ email?: unknown; primary?: unknown; verified?: unknown }>).find(item => item && item.primary === true)
        : undefined
      return {
        providerUserId,
        providerLogin: providerLogin(profile?.login),
        email: primary?.email,
        emailVerified: Boolean(primary && primary.verified === true),
        name: displayName(profile?.name, profile?.login),
        ...avatar(profile?.avatar_url)
      }
    }
  },
  google: {
    name: 'google',
    envPrefix: 'GOOGLE_OAUTH',
    authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scopes: 'openid email profile',
    includeGrantType: true,
    maxCodeLength: 4096,
    async fetchProfile(accessToken, request) {
      const profile = record(await request('https://openidconnect.googleapis.com/v1/userinfo', {
        Authorization: `Bearer ${accessToken}`, Accept: 'application/json', 'User-Agent': 'Atlasmith'
      }))
      if (!profile || typeof profile.sub !== 'string' || !profile.sub) throw new Error('Unable to load the provider profile.')
      return {
        providerUserId: profile.sub,
        providerLogin: providerLogin(profile.email),
        email: profile.email,
        emailVerified: profile.email_verified === true,
        name: displayName(profile.name),
        ...avatar(profile.picture)
      }
    }
  },
  gitlab: {
    name: 'gitlab',
    envPrefix: 'GITLAB_OAUTH',
    baseUrl: gitlabBaseUrl,
    authorizeUrl: config => `${config.baseUrl}/oauth/authorize`,
    tokenUrl: config => `${config.baseUrl}/oauth/token`,
    scopes: 'read_user',
    includeGrantType: true,
    maxCodeLength: 4096,
    async fetchProfile(accessToken, request, config) {
      const profile = record(await request(`${config.baseUrl}/api/v4/user`, {
        Authorization: `Bearer ${accessToken}`, Accept: 'application/json', 'User-Agent': 'Atlasmith'
      }))
      if (!profile || typeof profile.id !== 'number' || !Number.isSafeInteger(profile.id) || profile.id <= 0) {
        throw new Error('Unable to load the provider profile.')
      }
      return {
        providerUserId: String(profile.id),
        providerLogin: providerLogin(profile.username),
        email: profile.email,
        emailVerified: typeof profile.confirmed_at === 'string' && profile.confirmed_at.trim() !== ''
          && typeof profile.email === 'string' && profile.email.trim() !== '',
        name: displayName(profile.name, profile.username),
        ...avatar(profile.avatar_url)
      }
    }
  }
}

export function providerConfig(provider: OAuthProvider, env: NodeJS.ProcessEnv): OAuthConfig | null {
  const clientId = env[`${provider.envPrefix}_CLIENT_ID`]?.trim() ?? ''
  const clientSecret = env[`${provider.envPrefix}_CLIENT_SECRET`]?.trim() ?? ''
  if (!clientId || !clientSecret) return null
  const frontendUrl = (env.FRONTEND_URL?.trim() || 'http://localhost:5173').replace(/\/+$/, '')
  const redirectUri = env[`${provider.envPrefix}_REDIRECT_URI`]?.trim() || `${frontendUrl}/api/auth/${provider.name}/callback`
  const config: OAuthConfig = { clientId, clientSecret, redirectUri, frontendUrl, secureCookies: env.NODE_ENV === 'production' }
  if (provider.baseUrl) {
    const baseUrl = provider.baseUrl(env)
    if (!baseUrl) return null
    config.baseUrl = baseUrl
  }
  return config
}

export function providerEndpoint(endpoint: OAuthProvider['authorizeUrl'], config: OAuthConfig): string {
  return typeof endpoint === 'function' ? endpoint(config) : endpoint
}
