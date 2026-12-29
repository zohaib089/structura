import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  scrypt as scryptCallback,
  timingSafeEqual
} from 'node:crypto'
import { promisify } from 'node:util'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { WorkspaceDatabase, WorkspaceQuery } from '../db/types.js'
import {
  oauthProviders,
  providerConfig,
  providerEndpoint,
  type OAuthConfig,
  type OAuthFetch,
  type OAuthProfile,
  type OAuthProvider
} from '../services/oauth-providers.js'

const scrypt = promisify(scryptCallback)

const STATE_TTL_SECONDS = 10 * 60
const SESSION_TTL_HOURS = 8
const FETCH_TIMEOUT_MS = 8_000
const DEFAULT_RETURN_PATH = '/dashboard'
const LOGIN_PATH = '/auth'

export type { OAuthFetch }

export interface OAuthOptions {
  env?: NodeJS.ProcessEnv
  fetch?: OAuthFetch
  now?: () => number
}

/** Same-origin relative path only: no scheme, no `//`, no backslash or control characters. */
export function safeReturnPath(raw: unknown): string {
  if (typeof raw !== 'string') return DEFAULT_RETURN_PATH
  const value = raw.trim()
  if (!value || value.length > 2048 || !value.startsWith('/') || value.startsWith('//')) return DEFAULT_RETURN_PATH
  if (value.includes('\\') || /[\u0000-\u001F\u007F]/.test(value)) return DEFAULT_RETURN_PATH
  try {
    const parsed = new URL(value, 'https://atlasmith.invalid')
    if (parsed.origin !== 'https://atlasmith.invalid') return DEFAULT_RETURN_PATH
    try {
      const decoded = decodeURIComponent(parsed.pathname)
      if (decoded.startsWith('//') || decoded.includes('\\')) return DEFAULT_RETURN_PATH
    } catch {
      return DEFAULT_RETURN_PATH
    }
    if (/^\/[^/]*:/.test(parsed.pathname)) return DEFAULT_RETURN_PATH
    return `${parsed.pathname}${parsed.search}${parsed.hash}`
  } catch {
    return DEFAULT_RETURN_PATH
  }
}

const b64url = (data: Buffer) => data.toString('base64url')

function sign(payload: string, secret: string, provider: string): string {
  return b64url(createHmac('sha256', secret).update(`${provider}-oauth-state:${payload}`).digest())
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left)
  const b = Buffer.from(right)
  return a.length === b.length && timingSafeEqual(a, b)
}

function readCookie(header: string | undefined, name: string): string | null {
  if (!header) return null
  for (const part of header.split(';')) {
    const index = part.indexOf('=')
    if (index < 0) continue
    if (part.slice(0, index).trim() === name) return part.slice(index + 1).trim()
  }
  return null
}

function cookie(value: string, maxAge: number, secure: boolean, provider: string): string {
  return `atlasmith_${provider}_oauth=${value}; Path=/api/auth/${provider}; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`
}

interface StatePayload { s: string; v: string; r: string; e: number; p?: string }

function openState(raw: string | null, secret: string, now: number, provider: string): StatePayload | null {
  if (!raw) return null
  const dot = raw.lastIndexOf('.')
  if (dot <= 0) return null
  const payload = raw.slice(0, dot)
  if (!safeEqual(sign(payload, secret, provider), raw.slice(dot + 1))) return null
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Partial<StatePayload>
    if (typeof parsed.s !== 'string' || typeof parsed.v !== 'string' || typeof parsed.r !== 'string' || typeof parsed.e !== 'number') return null
    if (parsed.e <= now) return null
    if (provider !== 'github' && parsed.p !== provider) return null
    return parsed as StatePayload
  } catch {
    return null
  }
}

async function readJson(response: Response): Promise<unknown> {
  if (!response.ok || (response.status >= 300 && response.status < 400)) return null
  try {
    return await response.json()
  } catch {
    return null
  }
}

const digest = (value: string) => createHash('sha256').update(value).digest('hex')

async function randomPasswordHash(): Promise<string> {
  const salt = randomBytes(16).toString('hex')
  const derived = await scrypt(randomBytes(32).toString('base64url'), salt, 64) as Buffer
  return `scrypt$${salt}$${derived.toString('hex')}`
}

type LinkResult = { userId: string; linked: boolean } | { conflict: true }

async function resolveUser(
  query: WorkspaceQuery,
  provider: string,
  providerUserId: string,
  email: string,
  fullName: string
): Promise<LinkResult> {
  const identity = await query(
    `SELECT user_id FROM user_identities WHERE provider = $1 AND provider_user_id = $2`,
    [provider, providerUserId]
  )
  if (typeof identity.rows[0]?.user_id === 'string') return { userId: identity.rows[0].user_id, linked: false }

  const existing = await query(
    'SELECT id FROM users WHERE lower(email) = $1 ORDER BY created_at, id LIMIT 1',
    [email]
  )
  let userId = typeof existing.rows[0]?.id === 'string' ? existing.rows[0].id as string : null
  if (userId) {
    await query('UPDATE users SET verified = true WHERE id = $1 AND verified IS NOT TRUE', [userId])
  } else {
    userId = randomUUID()
    const inserted = await query(
      `INSERT INTO users (id, full_name, email, company, account_type, password, verified)
       VALUES ($1, $2, $3, '', 'individual', $4, true)
       ON CONFLICT (email) DO NOTHING
       RETURNING id`,
      [userId, fullName, email, await randomPasswordHash()]
    )
    if (!inserted.rows[0]) {
      const raced = await query('SELECT id FROM users WHERE lower(email) = $1 LIMIT 1', [email])
      if (typeof raced.rows[0]?.id !== 'string') return { conflict: true }
      userId = raced.rows[0].id
    }
  }

  const link = await query(
    `INSERT INTO user_identities (id, provider, provider_user_id, user_id)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (provider, provider_user_id) DO NOTHING
     RETURNING user_id`,
    [randomUUID(), provider, providerUserId, userId]
  )
  if (link.rows[0]) return { userId, linked: true }
  // A concurrent callback linked this provider account first.
  const winner = await query(
    `SELECT user_id FROM user_identities WHERE provider = $1 AND provider_user_id = $2`,
    [provider, providerUserId]
  )
  return typeof winner.rows[0]?.user_id === 'string' ? { userId: winner.rows[0].user_id, linked: false } : { conflict: true }
}

async function recordAuthEvent(query: WorkspaceQuery, userId: string, action: string, provider: string) {
  await query(
    `INSERT INTO user_auth_events (id, user_id, action, provider) VALUES ($1, $2, $3, $4)`,
    [randomUUID(), userId, action, provider]
  )
}

function registerProviderRoutes(app: FastifyInstance, database: WorkspaceDatabase, provider: OAuthProvider, options: OAuthOptions): void {
  const name = provider.name
  const env = options.env ?? process.env
  const oauthFetch: OAuthFetch = options.fetch ?? ((url, init) => fetch(url, init))
  const now = options.now ?? Date.now

  const frontendRedirect = (reply: FastifyReply, cfg: OAuthConfig | null, path: string) => {
    const base = cfg?.frontendUrl ?? (env.FRONTEND_URL?.trim() || 'http://localhost:5173').replace(/\/+$/, '')
    return reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer').redirect(`${base}${path}`, 302)
  }
  const failTo = (reply: FastifyReply, cfg: OAuthConfig | null, code: string) =>
    frontendRedirect(reply, cfg, `${LOGIN_PATH}?error=${code}`)

  app.get<{ Querystring: { return?: string; redirect?: string } }>(`/api/auth/${name}/start`, async (request, reply) => {
    const cfg = providerConfig(provider, env)
    if (!cfg) return reply.code(404).send({ success: false, message: 'Not found.' })
    const state = b64url(randomBytes(32))
    const verifier = b64url(randomBytes(48))
    const challenge = b64url(createHash('sha256').update(verifier).digest())
    const returnPath = safeReturnPath(request.query.return ?? request.query.redirect)
    const stateData = { s: state, v: verifier, r: returnPath, e: now() + STATE_TTL_SECONDS * 1000 }
    const payload = b64url(Buffer.from(JSON.stringify(name === 'github' ? stateData : { ...stateData, p: name })))
    const authorize = new URL(providerEndpoint(provider.authorizeUrl, cfg))
    authorize.searchParams.set('client_id', cfg.clientId)
    authorize.searchParams.set('redirect_uri', cfg.redirectUri)
    authorize.searchParams.set('scope', provider.scopes)
    if (provider.includeGrantType) authorize.searchParams.set('response_type', 'code')
    authorize.searchParams.set('state', state)
    authorize.searchParams.set('code_challenge', challenge)
    authorize.searchParams.set('code_challenge_method', 'S256')
    return reply
      .header('Set-Cookie', cookie(`${payload}.${sign(payload, cfg.clientSecret, name)}`, STATE_TTL_SECONDS, cfg.secureCookies, name))
      .header('Cache-Control', 'no-store')
      .redirect(authorize.toString(), 302)
  })

  app.get<{ Querystring: { code?: string; state?: string; error?: string } }>(`/api/auth/${name}/callback`, async (request: FastifyRequest<{ Querystring: { code?: string; state?: string; error?: string } }>, reply) => {
    const cfg = providerConfig(provider, env)
    if (!cfg) return reply.code(404).send({ success: false, message: 'Not found.' })
    const stored = openState(readCookie(request.headers.cookie, `atlasmith_${name}_oauth`), cfg.clientSecret, now(), name)
    reply.header('Set-Cookie', cookie('', 0, cfg.secureCookies, name))

    const state = request.query.state
    if (!stored || typeof state !== 'string' || !safeEqual(stored.s, state)) return failTo(reply, cfg, `${name}_state`)
    const code = request.query.code
    if (request.query.error || typeof code !== 'string' || !code || code.length > provider.maxCodeLength) return failTo(reply, cfg, `${name}_denied`)

    const requestInit = (init: RequestInit): RequestInit => ({
      ...init,
      redirect: 'manual',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
    })

    let accessToken = ''
    try {
      const body = new URLSearchParams({
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        code,
        redirect_uri: cfg.redirectUri,
        code_verifier: stored.v
      })
      if (provider.includeGrantType) body.set('grant_type', 'authorization_code')
      const tokenResponse = await oauthFetch(providerEndpoint(provider.tokenUrl, cfg), requestInit({
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString()
      }))
      const tokenBody = await readJson(tokenResponse) as { access_token?: unknown } | null
      if (typeof tokenBody?.access_token !== 'string' || !tokenBody.access_token) return failTo(reply, cfg, `${name}_exchange_failed`)
      accessToken = tokenBody.access_token
    } catch {
      return failTo(reply, cfg, `${name}_exchange_failed`)
    }

    let profile: OAuthProfile
    try {
      profile = await provider.fetchProfile(
        accessToken,
        async (url, headers) => readJson(await oauthFetch(url, requestInit({ headers }))),
        cfg
      )
    } catch {
      return failTo(reply, cfg, `${name}_profile_failed`)
    } finally {
      accessToken = ''
    }

    const providerUserId = profile.providerUserId
    if (!providerUserId) return failTo(reply, cfg, `${name}_profile_failed`)
    if (!profile.emailVerified || typeof profile.email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(profile.email.trim())) {
      return failTo(reply, cfg, `${name}_unverified_email`)
    }
    const email = profile.email.trim().toLowerCase()
    const fullName = profile.name || email

    try {
      const session = await database.transaction(async query => {
        const linked = await resolveUser(query, name, providerUserId, email, fullName)
        if ('conflict' in linked) return null
        if (linked.linked) await recordAuthEvent(query, linked.userId, 'auth.identity_linked', name)
        await recordAuthEvent(query, linked.userId, `auth.${name}_login`, name)
        const token = randomBytes(32).toString('base64url')
        const expiresAt = new Date(now() + SESSION_TTL_HOURS * 60 * 60 * 1000)
        await query(
          'INSERT INTO auth_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)',
          [digest(token), linked.userId, expiresAt]
        )
        return { token, expiresAt: expiresAt.toISOString() }
      })
      if (!session) return failTo(reply, cfg, `${name}_account_conflict`)
      const returnPath = safeReturnPath(stored.r)
      const fragment = new URLSearchParams({ [`${name}_session`]: session.token, expires_at: session.expiresAt }).toString()
      return frontendRedirect(reply, cfg, `${returnPath}${returnPath.includes('#') ? '&' : '#'}${fragment}`)
    } catch {
      return failTo(reply, cfg, `${name}_failed`)
    }
  })
}

export function registerOAuthRoutes(app: FastifyInstance, database: WorkspaceDatabase, options: OAuthOptions = {}): void {
  const env = options.env ?? process.env
  app.get('/api/auth/config', async () => ({
    success: true,
    githubLogin: providerConfig(oauthProviders.github, env) !== null,
    googleLogin: providerConfig(oauthProviders.google, env) !== null,
    gitlabLogin: providerConfig(oauthProviders.gitlab, env) !== null
  }))
  for (const provider of Object.values(oauthProviders)) registerProviderRoutes(app, database, provider, options)
}
