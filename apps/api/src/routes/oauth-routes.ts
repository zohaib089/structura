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
import { authenticatedUserId } from './workspace-routes.js'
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
export function safeReturnPath(raw: unknown, fallback = DEFAULT_RETURN_PATH): string {
  if (typeof raw !== 'string') return fallback
  const value = raw.trim()
  if (!value || value.length > 2048 || !value.startsWith('/') || value.startsWith('//')) return fallback
  if (value.includes('\\') || /[\u0000-\u001F\u007F]/.test(value)) return fallback
  try {
    const parsed = new URL(value, 'https://atlasmith.invalid')
    if (parsed.origin !== 'https://atlasmith.invalid') return fallback
    try {
      const decoded = decodeURIComponent(parsed.pathname)
      if (decoded.startsWith('//') || decoded.includes('\\')) return fallback
    } catch {
      return fallback
    }
    if (/^\/[^/]*:/.test(parsed.pathname)) return fallback
    return `${parsed.pathname}${parsed.search}${parsed.hash}`
  } catch {
    return fallback
  }
}

const DEFAULT_LINK_RETURN = '/dashboard/settings'
const LINK_STATE_PREFIX = 'link.'

function linkRedirectPath(raw: unknown, key: 'linked' | 'error', value: string): string {
  const path = safeReturnPath(raw, DEFAULT_LINK_RETURN)
  const parsed = new URL(path, 'https://atlasmith.invalid')
  const parameter = new URLSearchParams({ [key]: value }).toString()
  let search: string
  if (!parsed.search) search = `?${parameter}`
  else if (parsed.search.endsWith('&')) search = `${parsed.search}${parameter}`
  else search = `${parsed.search}&${parameter}`
  return `${parsed.pathname}${search}${parsed.hash}`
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

interface StatePayload {
  s: string
  v: string
  r: string
  e: number
  p?: string
  intent?: string
  userId?: string
  sessionHash?: string
}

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

async function saveProfileDetails(query: WorkspaceQuery, userId: string, provider: string, profile: OAuthProfile, email: string) {
  const login = provider === 'google' ? email : profile.providerLogin ?? null
  await query(
    `UPDATE user_identities SET provider_login = $1, provider_email = $2
     WHERE provider = $3 AND provider_user_id = $4 AND user_id = $5`,
    [login, email, provider, profile.providerUserId, userId]
  )
}

interface ConnectedIdentity {
  provider: string
  login: string | null
  email: string | null
  linkedAt: string
}

async function listIdentities(query: WorkspaceQuery, userId: string, lock = false) {
  const user = await query(
    `SELECT email, verified FROM users WHERE id = $1${lock ? ' FOR NO KEY UPDATE' : ''}`,
    [userId]
  )
  const rows = await query(
    `SELECT id, provider, provider_login, provider_email, created_at
     FROM user_identities WHERE user_id = $1 ORDER BY provider, created_at, id${lock ? ' FOR UPDATE' : ''}`,
    [userId]
  )
  if (!user.rows[0]) return null
  const email = user.rows[0].email
  const emailLogin = user.rows[0].verified === true && typeof email === 'string' && email.trim() !== ''
  const identities: ConnectedIdentity[] = rows.rows.map(row => ({
    provider: String(row.provider),
    login: typeof row.provider_login === 'string' ? row.provider_login : null,
    email: typeof row.provider_email === 'string' ? row.provider_email : null,
    linkedAt: new Date(row.created_at as string | Date).toISOString()
  }))
  const canUnlink: Record<string, boolean> = {}
  for (const identity of identities) {
    canUnlink[identity.provider] = emailLogin || identities.some(other => other.provider !== identity.provider)
  }
  return { identities, canUnlink }
}

async function linkSessionActive(query: WorkspaceQuery, stored: StatePayload, lock = false): Promise<boolean> {
  if (typeof stored.userId !== 'string' || !stored.userId || typeof stored.sessionHash !== 'string' || !stored.sessionHash) return false
  const result = await query(
    `SELECT user_id FROM auth_sessions
     WHERE token_hash = $1 AND user_id = $2 AND expires_at > NOW()${lock ? ' FOR SHARE' : ''}`,
    [stored.sessionHash, stored.userId]
  )
  return result.rows[0]?.user_id === stored.userId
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

  const beginAuthorization = (
    reply: FastifyReply,
    cfg: OAuthConfig,
    returnPath: string,
    link?: { userId: string; sessionHash: string }
  ): string => {
    const state = `${link ? LINK_STATE_PREFIX : ''}${b64url(randomBytes(32))}`
    const verifier = b64url(randomBytes(48))
    const challenge = b64url(createHash('sha256').update(verifier).digest())
    const stateData = { s: state, v: verifier, r: returnPath, e: now() + STATE_TTL_SECONDS * 1000 }
    const data = name === 'github' ? stateData : { ...stateData, p: name }
    const payload = b64url(Buffer.from(JSON.stringify(link
      ? { ...data, intent: 'link', userId: link.userId, sessionHash: link.sessionHash }
      : data)))
    const authorize = new URL(providerEndpoint(provider.authorizeUrl, cfg))
    authorize.searchParams.set('client_id', cfg.clientId)
    authorize.searchParams.set('redirect_uri', cfg.redirectUri)
    authorize.searchParams.set('scope', provider.scopes)
    if (provider.includeGrantType) authorize.searchParams.set('response_type', 'code')
    authorize.searchParams.set('state', state)
    authorize.searchParams.set('code_challenge', challenge)
    authorize.searchParams.set('code_challenge_method', 'S256')
    reply
      .header('Set-Cookie', cookie(`${payload}.${sign(payload, cfg.clientSecret, name)}`, STATE_TTL_SECONDS, cfg.secureCookies, name))
      .header('Cache-Control', 'no-store')
    return authorize.toString()
  }

  app.get<{ Querystring: { return?: string; redirect?: string } }>(`/api/auth/${name}/start`, async (request, reply) => {
    const cfg = providerConfig(provider, env)
    if (!cfg) return reply.code(404).send({ success: false, message: 'Not found.' })
    const returnPath = safeReturnPath(request.query.return ?? request.query.redirect)
    return reply.redirect(beginAuthorization(reply, cfg, returnPath), 302)
  })

  app.get<{ Querystring: { return?: unknown } }>(`/api/auth/${name}/link/start`, async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    const userId = await authenticatedUserId(request.headers.authorization, database)
    if (!userId) return reply.code(401).send({ success: false, message: 'An active session is required.' })
    const cfg = providerConfig(provider, env)
    if (!cfg) return reply.code(404).send({ success: false, message: 'Not found.' })
    const token = request.headers.authorization!.slice(7).trim()
    const authorizeUrl = beginAuthorization(reply, cfg, safeReturnPath(request.query.return, DEFAULT_LINK_RETURN), { userId, sessionHash: digest(token) })
    return reply.send({ success: true, authorizeUrl })
  })

  app.get<{ Querystring: { code?: string; state?: string; error?: string } }>(`/api/auth/${name}/callback`, async (request: FastifyRequest<{ Querystring: { code?: string; state?: string; error?: string } }>, reply) => {
    const cfg = providerConfig(provider, env)
    if (!cfg) return reply.code(404).send({ success: false, message: 'Not found.' })
    const stored = openState(readCookie(request.headers.cookie, `atlasmith_${name}_oauth`), cfg.clientSecret, now(), name)
    reply.header('Set-Cookie', cookie('', 0, cfg.secureCookies, name))

    const linking = stored?.intent !== undefined
    const state = request.query.state
    const markedLink = typeof state === 'string' && state.startsWith(LINK_STATE_PREFIX)
    const failFlow = linking
      ? (target: FastifyReply, config: OAuthConfig | null, code: string) =>
          frontendRedirect(target, config, linkRedirectPath(stored?.r, 'error', code))
      : failTo

    const sameMode = stored !== null && (linking
      ? stored.intent === 'link' && markedLink && stored.s.startsWith(LINK_STATE_PREFIX)
      : !markedLink)
    if (!stored || typeof state !== 'string' || !safeEqual(stored.s, state) || !sameMode) {
      if (markedLink || linking) {
        return frontendRedirect(reply, cfg, linkRedirectPath(DEFAULT_LINK_RETURN, 'error', `${name}_state`))
      }
      return failTo(reply, cfg, `${name}_state`)
    }

    if (linking) {
      if (stored.intent !== 'link') return failFlow(reply, cfg, `${name}_state`)
      try {
        if (!await linkSessionActive(database.query, stored)) return failFlow(reply, cfg, `${name}_link_session`)
      } catch {
        return failFlow(reply, cfg, `${name}_failed`)
      }
    }
    const code = request.query.code
    if (request.query.error || typeof code !== 'string' || !code || code.length > provider.maxCodeLength) return failFlow(reply, cfg, `${name}_denied`)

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
      if (typeof tokenBody?.access_token !== 'string' || !tokenBody.access_token) return failFlow(reply, cfg, `${name}_exchange_failed`)
      accessToken = tokenBody.access_token
    } catch {
      return failFlow(reply, cfg, `${name}_exchange_failed`)
    }

    let profile: OAuthProfile
    try {
      profile = await provider.fetchProfile(
        accessToken,
        async (url, headers) => readJson(await oauthFetch(url, requestInit({ headers }))),
        cfg
      )
    } catch {
      return failFlow(reply, cfg, `${name}_profile_failed`)
    } finally {
      accessToken = ''
    }

    const providerUserId = profile.providerUserId
    if (!providerUserId) return failFlow(reply, cfg, `${name}_profile_failed`)
    if (!profile.emailVerified || typeof profile.email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(profile.email.trim())) {
      return failFlow(reply, cfg, `${name}_unverified_email`)
    }
    const email = profile.email.trim().toLowerCase()

    if (linking) {
      try {
        const error = await database.transaction(async query => {
          const userId = stored.userId!
          const user = await query('SELECT id FROM users WHERE id = $1 FOR NO KEY UPDATE', [userId])
          if (!user.rows[0] || !await linkSessionActive(query, stored, true)) return `${name}_link_session`
          const existing = await query(
            `SELECT id, provider_user_id FROM user_identities
             WHERE user_id = $1 AND provider = $2 FOR UPDATE`,
            [userId, name]
          )
          const owner = await query(
            'SELECT user_id FROM user_identities WHERE provider = $1 AND provider_user_id = $2 FOR UPDATE',
            [name, providerUserId]
          )
          const ownerId = owner.rows[0]?.user_id
          if (ownerId !== undefined && ownerId !== userId) return `${name}_account_conflict`
          if (ownerId === userId) {
            await saveProfileDetails(query, userId, name, profile, email)
            await recordAuthEvent(query, userId, 'auth.identity_linked', name)
            return null
          }
          if (existing.rows.length > 0) return `${name}_already_linked`
          const inserted = await query(
            `INSERT INTO user_identities (id, provider, provider_user_id, user_id, provider_login, provider_email)
             VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT (provider, provider_user_id) DO NOTHING
             RETURNING user_id`,
            [randomUUID(), name, providerUserId, userId, name === 'google' ? email : profile.providerLogin ?? null, email]
          )
          if (!inserted.rows[0]) return `${name}_account_conflict`
          await recordAuthEvent(query, userId, 'auth.identity_linked', name)
          return null
        })
        if (error) return failFlow(reply, cfg, error)
        return frontendRedirect(reply, cfg, linkRedirectPath(stored.r, 'linked', name))
      } catch {
        return failFlow(reply, cfg, `${name}_failed`)
      }
    }

    const fullName = profile.name || email

    try {
      const session = await database.transaction(async query => {
        const linked = await resolveUser(query, name, providerUserId, email, fullName)
        if ('conflict' in linked) return null
        await saveProfileDetails(query, linked.userId, name, profile, email)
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
  const unauthorized = (reply: FastifyReply) =>
    reply.code(401).send({ success: false, message: 'An active session is required.' })

  app.get('/api/auth/identities', async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    const userId = await authenticatedUserId(request.headers.authorization, database)
    if (!userId) return unauthorized(reply)
    const result = await listIdentities(database.query, userId)
    if (!result) return unauthorized(reply)
    return { success: true, ...result }
  })

  app.delete<{ Params: { provider: string } }>('/api/auth/identities/:provider', async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    const userId = await authenticatedUserId(request.headers.authorization, database)
    if (!userId) return unauthorized(reply)
    const provider = request.params.provider
    if (!Object.prototype.hasOwnProperty.call(oauthProviders, provider)) {
      return reply.code(400).send({ success: false, message: 'Unknown identity provider.' })
    }
    const result = await database.transaction(async query => {
      const current = await listIdentities(query, userId, true)
      if (!current) return { status: 401 as const }
      if (!current.identities.some(identity => identity.provider === provider)) return { status: 404 as const }
      if (!current.canUnlink[provider]) return { status: 409 as const }
      await query('DELETE FROM user_identities WHERE user_id = $1 AND provider = $2', [userId, provider])
      await recordAuthEvent(query, userId, 'auth.identity_unlinked', provider)
      const remaining = await listIdentities(query, userId)
      return { status: 200 as const, identities: remaining?.identities ?? [], canUnlink: remaining?.canUnlink ?? {} }
    })
    if (result.status === 401) return unauthorized(reply)
    if (result.status === 404) return reply.code(404).send({ success: false, message: 'This provider is not linked.' })
    if (result.status === 409) {
      return reply.code(409).send({
        success: false,
        code: 'LAST_SIGN_IN_METHOD',
        message: 'You cannot unlink your last sign-in method.'
      })
    }
    return { success: true, identities: result.identities, canUnlink: result.canUnlink }
  })

  for (const provider of Object.values(oauthProviders)) registerProviderRoutes(app, database, provider, options)
}
