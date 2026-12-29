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

const scrypt = promisify(scryptCallback)

const STATE_COOKIE = 'atlasmith_github_oauth'
const STATE_TTL_SECONDS = 10 * 60
const SESSION_TTL_HOURS = 8
const FETCH_TIMEOUT_MS = 8_000
const DEFAULT_RETURN_PATH = '/dashboard'
const LOGIN_PATH = '/auth'
const CALLBACK_PATH = '/api/auth/github/callback'

export type GitHubFetch = (url: string, init: RequestInit) => Promise<Response>

export interface GitHubOAuthOptions {
  env?: NodeJS.ProcessEnv
  fetch?: GitHubFetch
  now?: () => number
}

interface GitHubConfig {
  clientId: string
  clientSecret: string
  redirectUri: string
  frontendUrl: string
  secureCookies: boolean
}

function githubConfig(env: NodeJS.ProcessEnv): GitHubConfig | null {
  const clientId = env.GITHUB_OAUTH_CLIENT_ID?.trim() ?? ''
  const clientSecret = env.GITHUB_OAUTH_CLIENT_SECRET?.trim() ?? ''
  if (!clientId || !clientSecret) return null
  const frontendUrl = (env.FRONTEND_URL?.trim() || 'http://localhost:5173').replace(/\/+$/, '')
  const redirectUri = env.GITHUB_OAUTH_REDIRECT_URI?.trim() || `${frontendUrl}${CALLBACK_PATH}`
  return { clientId, clientSecret, redirectUri, frontendUrl, secureCookies: env.NODE_ENV === 'production' }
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

function sign(payload: string, secret: string): string {
  return b64url(createHmac('sha256', secret).update(`github-oauth-state:${payload}`).digest())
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

function cookie(value: string, maxAge: number, secure: boolean): string {
  return `${STATE_COOKIE}=${value}; Path=/api/auth/github; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`
}

interface StatePayload { s: string; v: string; r: string; e: number }

function openState(raw: string | null, secret: string, now: number): StatePayload | null {
  if (!raw) return null
  const dot = raw.lastIndexOf('.')
  if (dot <= 0) return null
  const payload = raw.slice(0, dot)
  if (!safeEqual(sign(payload, secret), raw.slice(dot + 1))) return null
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Partial<StatePayload>
    if (typeof parsed.s !== 'string' || typeof parsed.v !== 'string' || typeof parsed.r !== 'string' || typeof parsed.e !== 'number') return null
    if (parsed.e <= now) return null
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
  providerUserId: string,
  email: string,
  fullName: string
): Promise<LinkResult> {
  const identity = await query(
    `SELECT user_id FROM user_identities WHERE provider = 'github' AND provider_user_id = $1`,
    [providerUserId]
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
     VALUES ($1, 'github', $2, $3)
     ON CONFLICT (provider, provider_user_id) DO NOTHING
     RETURNING user_id`,
    [randomUUID(), providerUserId, userId]
  )
  if (link.rows[0]) return { userId, linked: true }
  // A concurrent callback linked this GitHub account first.
  const winner = await query(
    `SELECT user_id FROM user_identities WHERE provider = 'github' AND provider_user_id = $1`,
    [providerUserId]
  )
  return typeof winner.rows[0]?.user_id === 'string' ? { userId: winner.rows[0].user_id, linked: false } : { conflict: true }
}

async function recordAuthEvent(query: WorkspaceQuery, userId: string, action: 'auth.github_login' | 'auth.identity_linked') {
  await query(
    `INSERT INTO user_auth_events (id, user_id, action, provider) VALUES ($1, $2, $3, 'github')`,
    [randomUUID(), userId, action]
  )
}

export function registerGitHubOAuthRoutes(app: FastifyInstance, database: WorkspaceDatabase, options: GitHubOAuthOptions = {}): void {
  const env = options.env ?? process.env
  const githubFetch: GitHubFetch = options.fetch ?? ((url, init) => fetch(url, init))
  const now = options.now ?? Date.now

  const frontendRedirect = (reply: FastifyReply, cfg: GitHubConfig | null, path: string) => {
    const base = cfg?.frontendUrl ?? (env.FRONTEND_URL?.trim() || 'http://localhost:5173').replace(/\/+$/, '')
    return reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer').redirect(`${base}${path}`, 302)
  }
  const failTo = (reply: FastifyReply, cfg: GitHubConfig | null, code: string) =>
    frontendRedirect(reply, cfg, `${LOGIN_PATH}?error=${code}`)

  app.get('/api/auth/config', async () => ({ success: true, githubLogin: githubConfig(env) !== null }))

  app.get<{ Querystring: { return?: string; redirect?: string } }>('/api/auth/github/start', async (request, reply) => {
    const cfg = githubConfig(env)
    if (!cfg) return reply.code(404).send({ success: false, message: 'Not found.' })
    const state = b64url(randomBytes(32))
    const verifier = b64url(randomBytes(48))
    const challenge = b64url(createHash('sha256').update(verifier).digest())
    const returnPath = safeReturnPath(request.query.return ?? request.query.redirect)
    const payload = b64url(Buffer.from(JSON.stringify({ s: state, v: verifier, r: returnPath, e: now() + STATE_TTL_SECONDS * 1000 })))
    const authorize = new URL('https://github.com/login/oauth/authorize')
    authorize.searchParams.set('client_id', cfg.clientId)
    authorize.searchParams.set('redirect_uri', cfg.redirectUri)
    authorize.searchParams.set('scope', 'read:user user:email')
    authorize.searchParams.set('state', state)
    authorize.searchParams.set('code_challenge', challenge)
    authorize.searchParams.set('code_challenge_method', 'S256')
    return reply
      .header('Set-Cookie', cookie(`${payload}.${sign(payload, cfg.clientSecret)}`, STATE_TTL_SECONDS, cfg.secureCookies))
      .header('Cache-Control', 'no-store')
      .redirect(authorize.toString(), 302)
  })

  app.get<{ Querystring: { code?: string; state?: string; error?: string } }>('/api/auth/github/callback', async (request: FastifyRequest<{ Querystring: { code?: string; state?: string; error?: string } }>, reply) => {
    const cfg = githubConfig(env)
    if (!cfg) return reply.code(404).send({ success: false, message: 'Not found.' })
    const stored = openState(readCookie(request.headers.cookie, STATE_COOKIE), cfg.clientSecret, now())
    reply.header('Set-Cookie', cookie('', 0, cfg.secureCookies))

    const state = request.query.state
    if (!stored || typeof state !== 'string' || !safeEqual(stored.s, state)) return failTo(reply, cfg, 'github_state')
    const code = request.query.code
    if (request.query.error || typeof code !== 'string' || !code || code.length > 512) return failTo(reply, cfg, 'github_denied')

    const requestInit = (init: RequestInit): RequestInit => ({
      ...init,
      redirect: 'manual',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
    })

    let accessToken = ''
    try {
      const tokenResponse = await githubFetch('https://github.com/login/oauth/access_token', requestInit({
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: cfg.clientId,
          client_secret: cfg.clientSecret,
          code,
          redirect_uri: cfg.redirectUri,
          code_verifier: stored.v
        }).toString()
      }))
      const tokenBody = await readJson(tokenResponse) as { access_token?: unknown } | null
      if (typeof tokenBody?.access_token !== 'string' || !tokenBody.access_token) return failTo(reply, cfg, 'github_exchange_failed')
      accessToken = tokenBody.access_token
    } catch {
      return failTo(reply, cfg, 'github_exchange_failed')
    }

    let profile: Record<string, unknown> | null = null
    let emails: unknown = null
    try {
      const headers = { Authorization: `Bearer ${accessToken}`, Accept: 'application/vnd.github+json', 'User-Agent': 'Atlasmith' }
      profile = await readJson(await githubFetch('https://api.github.com/user', requestInit({ headers }))) as Record<string, unknown> | null
      emails = await readJson(await githubFetch('https://api.github.com/user/emails', requestInit({ headers })))
    } catch {
      return failTo(reply, cfg, 'github_profile_failed')
    } finally {
      accessToken = ''
    }

    const providerUserId = typeof profile?.id === 'number' || typeof profile?.id === 'string' ? String(profile.id) : ''
    if (!providerUserId) return failTo(reply, cfg, 'github_profile_failed')
    const primary = Array.isArray(emails)
      ? (emails as Array<{ email?: unknown; primary?: unknown; verified?: unknown }>).find(item => item && item.primary === true)
      : undefined
    if (!primary || primary.verified !== true || typeof primary.email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(primary.email.trim())) {
      return failTo(reply, cfg, 'github_unverified_email')
    }
    const email = primary.email.trim().toLowerCase()
    const name = typeof profile?.name === 'string' && profile.name.trim() ? profile.name.trim().slice(0, 200)
      : typeof profile?.login === 'string' && profile.login.trim() ? profile.login.trim().slice(0, 200) : email

    try {
      const session = await database.transaction(async query => {
        const linked = await resolveUser(query, providerUserId, email, name)
        if ('conflict' in linked) return null
        if (linked.linked) await recordAuthEvent(query, linked.userId, 'auth.identity_linked')
        await recordAuthEvent(query, linked.userId, 'auth.github_login')
        const token = randomBytes(32).toString('base64url')
        const expiresAt = new Date(now() + SESSION_TTL_HOURS * 60 * 60 * 1000)
        await query(
          'INSERT INTO auth_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)',
          [digest(token), linked.userId, expiresAt]
        )
        return { token, expiresAt: expiresAt.toISOString() }
      })
      if (!session) return failTo(reply, cfg, 'github_account_conflict')
      const returnPath = safeReturnPath(stored.r)
      const fragment = new URLSearchParams({ github_session: session.token, expires_at: session.expiresAt }).toString()
      return frontendRedirect(reply, cfg, `${returnPath}${returnPath.includes('#') ? '&' : '#'}${fragment}`)
    } catch {
      return failTo(reply, cfg, 'github_failed')
    }
  })
}
