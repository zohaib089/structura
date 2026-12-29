import assert from 'node:assert/strict'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import test, { after, before, beforeEach } from 'node:test'
import Fastify, { type FastifyInstance } from 'fastify'
import pg from 'pg'
import { applyMigrations } from '../db/migrations.js'
import type { WorkspaceDatabase, WorkspaceQuery } from '../db/types.js'
import { registerOAuthRoutes, type OAuthFetch } from './oauth-routes.js'

/** Atlasmith connected accounts, on real PostgreSQL with providers mocked. */
const url = process.env.PG_SCAN_QUEUE_TEST_URL
const suite = url ? test : test.skip
type Provider = 'github' | 'google' | 'gitlab'
const providers: Provider[] = ['github', 'google', 'gitlab']
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const dbName = `connected_test_${process.pid}_${Math.random().toString(36).slice(2, 8)}`
let pool: pg.Pool
let app: FastifyInstance
let env: NodeJS.ProcessEnv = {}
let calls: string[] = []
let profile = { id: 101, email: 'different@example.test' }
const logs: string[] = []
const accessToken = 'connected-provider-access-token'

function credentials(provider: Provider): NodeJS.ProcessEnv {
  const prefix = provider.toUpperCase()
  return { [`${prefix}_OAUTH_CLIENT_ID`]: `${provider}-client`, [`${prefix}_OAUTH_CLIENT_SECRET`]: `${provider}-secret` }
}

const mockFetch: OAuthFetch = async (requestUrl, init) => {
  calls.push(requestUrl)
  assert.equal(init.redirect, 'manual')
  assert.ok(init.signal)
  if (['https://github.com/login/oauth/access_token', 'https://oauth2.googleapis.com/token', 'https://gitlab.com/oauth/token'].includes(requestUrl)) {
    const body = new URLSearchParams(String(init.body))
    assert.equal(body.get('code'), 'link-code')
    assert.ok(body.get('code_verifier'))
    return Response.json({ access_token: accessToken })
  }
  assert.equal((init.headers as Record<string, string>).Authorization, `Bearer ${accessToken}`)
  if (requestUrl === 'https://api.github.com/user') return Response.json({ id: profile.id, login: `gh-${profile.id}`, name: 'GitHub User' })
  if (requestUrl === 'https://api.github.com/user/emails') return Response.json([{ email: profile.email, primary: true, verified: true }])
  if (requestUrl === 'https://openidconnect.googleapis.com/v1/userinfo') {
    return Response.json({ sub: `google-${profile.id}`, email: profile.email, email_verified: true, name: 'Google User' })
  }
  if (requestUrl === 'https://gitlab.com/api/v4/user') {
    return Response.json({ id: profile.id, username: `gl-${profile.id}`, email: profile.email, confirmed_at: '2026-01-01T00:00:00Z', name: 'GitLab User' })
  }
  throw new Error(`unexpected fetch ${requestUrl}`)
}

if (url) {
  before(async () => {
    const admin = new pg.Client({ connectionString: url })
    await admin.connect()
    await admin.query(`CREATE DATABASE ${dbName}`)
    await admin.end()
    const target = new URL(url)
    target.pathname = `/${dbName}`
    pool = new pg.Pool({ connectionString: target.toString(), max: 4 })
    const wrap = (run: (text: string, params?: unknown[]) => Promise<pg.QueryResult>): WorkspaceQuery =>
      async (text, params = []) => {
        const result = await run(text, params)
        return { rows: result.rows, rowCount: result.rowCount }
      }
    const query = wrap((text, params) => pool.query(text, params as unknown[]))
    const transaction: WorkspaceDatabase['transaction'] = async operation => {
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        const result = await operation(wrap((text, params) => client.query(text, params as unknown[])))
        await client.query('COMMIT')
        return result
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      } finally {
        client.release()
      }
    }
    await applyMigrations(query, transaction)
    app = Fastify({ logger: { level: 'trace', stream: { write: (line: string) => { logs.push(line) } } } })
    registerOAuthRoutes(app, { query, transaction }, { env, fetch: mockFetch })
  })

  beforeEach(async () => {
    await pool.query('TRUNCATE TABLE user_auth_events, user_identities, auth_sessions, users CASCADE')
    calls = []
    profile = { id: 101, email: 'different@example.test' }
      for (const key of Object.keys(env)) delete env[key]
    Object.assign(env, { NODE_ENV: 'production', FRONTEND_URL: 'https://app.atlasmith.test' }, credentials('github'), credentials('google'), credentials('gitlab'))
  })

  after(async () => {
    await app?.close()
    await pool?.end()
    const cleanup = new pg.Client({ connectionString: url })
    await cleanup.connect()
    await cleanup.query(`DROP DATABASE IF EXISTS ${dbName}`)
    await cleanup.end()
  })
}


async function createUser(id: string, email = `${id}@example.test`, verified = true): Promise<string> {
  await pool.query(
    `INSERT INTO users (id, full_name, email, company, password, verified) VALUES ($1, $1, $2, '', 'x', $3)`,
    [id, email, verified]
  )
  const token = randomBytes(32).toString('base64url')
  await pool.query(
    `INSERT INTO auth_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, NOW() + INTERVAL '8 hours')`,
    [digest(token), id]
  )
  return token
}

function providerId(provider: Provider, id = profile.id) {
  return provider === 'google' ? `google-${id}` : String(id)
}

async function addIdentity(userId: string, provider: Provider, id = profile.id) {
  await pool.query(
    'INSERT INTO user_identities (id, provider, provider_user_id, user_id) VALUES ($1, $2, $3, $4)',
    [`${userId}-${provider}-${id}`, provider, providerId(provider, id), userId]
  )
}

const bearer = (token?: string) => token ? { authorization: `Bearer ${token}` } : {}

async function linkStart(provider: Provider, token: string) {
  const res = await app.inject({ method: 'GET', url: `/api/auth/${provider}/link/start`, headers: bearer(token) })
  assert.equal(res.statusCode, 200, res.body)
  const body = res.json() as { success: boolean; authorizeUrl: string }
  assert.equal(body.success, true)
  const authorize = new URL(body.authorizeUrl)
  const setCookie = String(res.headers['set-cookie'] ?? '')
  const cookie = setCookie.split(';')[0] ?? ''
  const value = cookie.slice(cookie.indexOf('=') + 1)
  const payload = JSON.parse(Buffer.from(value.slice(0, value.lastIndexOf('.')), 'base64url').toString('utf8')) as Record<string, unknown>
  return { res, authorize, setCookie, cookie, payload, state: authorize.searchParams.get('state') ?? '' }
}

async function callback(provider: Provider, started: { cookie: string; state: string }, state = started.state) {
  const res = await app.inject({
    method: 'GET',
    url: `/api/auth/${provider}/callback?${new URLSearchParams({ code: 'link-code', state }).toString()}`,
    headers: { cookie: started.cookie }
  })
  assert.equal(res.statusCode, 302, res.body)
  assert.ok(String(res.headers['set-cookie']).includes('Max-Age=0'))
  return String(res.headers.location)
}

async function link(provider: Provider, token: string) {
  return callback(provider, await linkStart(provider, token))
}

const settings = (query: string) => `https://app.atlasmith.test/dashboard/settings?${query}`

async function list(token: string) {
  return app.inject({ method: 'GET', url: '/api/auth/identities', headers: bearer(token) })
}

async function unlink(provider: string, token?: string) {
  return app.inject({ method: 'DELETE', url: `/api/auth/identities/${provider}`, headers: bearer(token) })
}

for (const provider of providers) {
  suite(`connected accounts: links ${provider} to the current user despite a different email`, async () => {
    const token = await createUser('alice')
    await createUser('bob', 'different@example.test')
    const started = await linkStart(provider, token)
    for (const flag of [`atlasmith_${provider}_oauth=`, `Path=/api/auth/${provider}`, 'HttpOnly', 'SameSite=Lax', 'Secure']) {
      assert.ok(started.setCookie.includes(flag), flag)
    }
    assert.equal(started.res.headers['cache-control'], 'no-store')
    assert.equal(started.payload.intent, 'link')
    assert.equal(started.payload.userId, 'alice')
    assert.equal(started.payload.sessionHash, digest(token))
    assert.equal(started.authorize.searchParams.get('code_challenge_method'), 'S256')
    assert.equal(
      createHash('sha256').update(String(started.payload.v)).digest('base64url'),
      started.authorize.searchParams.get('code_challenge')
    )
    assert.ok(!JSON.stringify(started.payload).includes(token))

    assert.equal(await callback(provider, started), settings(`linked=${provider}`))
    const rows = (await pool.query('SELECT provider, provider_user_id, user_id, provider_login, provider_email FROM user_identities')).rows
    const login = provider === 'github' ? 'gh-101' : provider === 'gitlab' ? 'gl-101' : 'different@example.test'
    assert.deepEqual(rows, [{
      provider, provider_user_id: providerId(provider), user_id: 'alice', provider_login: login, provider_email: 'different@example.test'
    }])
    assert.equal(Number((await pool.query('SELECT COUNT(*)::int AS n FROM auth_sessions')).rows[0].n), 2)
    assert.deepEqual((await pool.query('SELECT user_id, action, provider FROM user_auth_events')).rows,
      [{ user_id: 'alice', action: 'auth.identity_linked', provider }])

    // Linking the same identity again succeeds; a different identity for the same provider is refused.
    assert.equal(await link(provider, token), settings(`linked=${provider}`))
    profile = { id: 202, email: 'another@example.test' }
    assert.equal(await link(provider, token), settings(`error=${provider}_already_linked`))
    assert.equal(Number((await pool.query('SELECT COUNT(*)::int AS n FROM user_identities')).rows[0].n), 1)
  })
}

suite('connected accounts: lists only the current user identities without tokens or provider IDs', async () => {
  const token = await createUser('alice', 'alice@example.test', false)
  await createUser('bob')
  await addIdentity('alice', 'google', 901)
  await addIdentity('bob', 'gitlab', 902)
  assert.equal(await link('github', token), settings('linked=github'))

  const res = await list(token)
  assert.equal(res.statusCode, 200, res.body)
  assert.equal(res.headers['cache-control'], 'no-store')
  const body = res.json()
  assert.deepEqual(Object.keys(body).sort(), ['canUnlink', 'identities', 'success'])
  assert.equal(body.success, true)
  assert.equal(body.identities.length, 2)
  for (const identity of body.identities) {
    assert.deepEqual(Object.keys(identity).sort(), ['email', 'linkedAt', 'login', 'provider'])
    assert.ok(!Number.isNaN(Date.parse(identity.linkedAt)))
    delete identity.linkedAt
  }
  assert.deepEqual(body.identities, [
    { provider: 'github', login: 'gh-101', email: 'different@example.test' },
    { provider: 'google', login: null, email: null }
  ])
  assert.deepEqual(body.canUnlink, { github: true, google: true })
  for (const secret of [token, digest(token), accessToken, 'google-901', 'provider_user_id', 'sessionHash']) {
    assert.ok(!res.body.includes(secret), secret)
  }
})

suite('connected accounts: normal sign-in refreshes the provider display details', async () => {
  const started = await app.inject({ method: 'GET', url: '/api/auth/github/start' })
  const cookie = String(started.headers['set-cookie']).split(';')[0] ?? ''
  const state = new URL(String(started.headers.location)).searchParams.get('state') ?? ''
  const location = new URL(await callback('github', { cookie, state }))
  assert.equal(location.pathname, '/dashboard')
  assert.ok(new URLSearchParams(location.hash.slice(1)).get('github_session'))

  await pool.query('UPDATE user_identities SET provider_login = NULL, provider_email = NULL')
  const again = await app.inject({ method: 'GET', url: '/api/auth/github/start' })
  await callback('github', {
    cookie: String(again.headers['set-cookie']).split(';')[0] ?? '',
    state: new URL(String(again.headers.location)).searchParams.get('state') ?? ''
  })
  assert.deepEqual((await pool.query('SELECT provider_login, provider_email FROM user_identities')).rows,
    [{ provider_login: 'gh-101', provider_email: 'different@example.test' }])
})

suite('connected accounts: refuses an identity that belongs to another user', async () => {
  const token = await createUser('alice')
  await createUser('bob')
  await addIdentity('bob', 'github')
  assert.equal(await link('github', token), settings('error=github_account_conflict'))
  assert.deepEqual((await pool.query('SELECT user_id FROM user_identities')).rows, [{ user_id: 'bob' }])
  assert.equal(Number((await pool.query('SELECT COUNT(*)::int AS n FROM user_auth_events')).rows[0].n), 0)
})

suite('connected accounts: refuses linking when the bound session is revoked or expired', async () => {
  const token = await createUser('alice')
  const revoked = await linkStart('github', token)
  await pool.query('DELETE FROM auth_sessions WHERE token_hash = $1', [digest(token)])
  assert.equal(await callback('github', revoked), settings('error=github_link_session'))

  const bob = await createUser('bob')
  const expired = await linkStart('google', bob)
  await pool.query(`UPDATE auth_sessions SET expires_at = NOW() - INTERVAL '1 minute' WHERE token_hash = $1`, [digest(bob)])
  assert.equal(await callback('google', expired), settings('error=google_link_session'))

  const carol = await createUser('carol')
  const changed = await linkStart('gitlab', carol)
  await pool.query(`UPDATE auth_sessions SET user_id = 'alice' WHERE token_hash = $1`, [digest(carol)])
  assert.equal(await callback('gitlab', changed), settings('error=gitlab_link_session'))

  assert.equal(calls.length, 0)
  assert.equal(Number((await pool.query('SELECT COUNT(*)::int AS n FROM user_identities')).rows[0].n), 0)

  const dave = await createUser('dave')
  const bad = await linkStart('github', dave)
  assert.equal(await callback('github', bad, 'wrong-state'), settings('error=github_state'))
})

suite('connected accounts: unlinks an identity and records the event', async () => {
  const token = await createUser('alice', '', false)
  await addIdentity('alice', 'github')
  await addIdentity('alice', 'google')
  const res = await unlink('github', token)
  assert.equal(res.statusCode, 200, res.body)
  assert.equal(res.json().success, true)
  assert.deepEqual(res.json().identities.map((identity: { provider: string }) => identity.provider), ['google'])
  assert.deepEqual((await pool.query('SELECT user_id, action, provider FROM user_auth_events')).rows,
    [{ user_id: 'alice', action: 'auth.identity_unlinked', provider: 'github' }])
  assert.equal((await unlink('github', token)).statusCode, 404)
  assert.equal((await unlink('unknown', token)).statusCode, 400)
  assert.equal((await unlink('constructor', token)).statusCode, 400)
})

suite('connected accounts: refuses to unlink the last sign-in method', async () => {
  for (const [id, email, verified] of [
    ['unverified', 'unverified@example.test', false],
    ['empty', '', true]
  ] as const) {
    const token = await createUser(id, email, verified)
    await addIdentity(id, 'github', id === 'empty' ? 2 : 1)
    assert.deepEqual((await list(token)).json().canUnlink, { github: false })
    const res = await unlink('github', token)
    assert.equal(res.statusCode, 409, res.body)
    assert.equal(res.json().success, false)
    assert.equal(res.json().code, 'LAST_SIGN_IN_METHOD')
    assert.equal(typeof res.json().message, 'string')
    assert.equal(Number((await pool.query('SELECT COUNT(*)::int AS n FROM user_identities WHERE user_id = $1', [id])).rows[0].n), 1)
  }
  assert.equal(Number((await pool.query('SELECT COUNT(*)::int AS n FROM user_auth_events')).rows[0].n), 0)
})

suite('connected accounts: concurrent unlinks leave one sign-in method', async () => {
  const token = await createUser('alice', 'alice@example.test', false)
  await addIdentity('alice', 'github')
  await addIdentity('alice', 'google')
  const results = await Promise.all([unlink('github', token), unlink('google', token)])
  assert.deepEqual(results.map(res => res.statusCode).sort(), [200, 409])
  assert.equal(Number((await pool.query('SELECT COUNT(*)::int AS n FROM user_identities')).rows[0].n), 1)
})

suite('connected accounts: allows unlinking the only identity when the user has a verified email', async () => {
  const token = await createUser('alice', 'alice@example.test', true)
  await addIdentity('alice', 'gitlab')
  const res = await unlink('gitlab', token)
  assert.equal(res.statusCode, 200, res.body)
  assert.deepEqual(res.json(), { success: true, identities: [], canUnlink: {} })
})

suite('connected accounts: DELETE returns unlink permissions for the remaining identities', async () => {
  const token = await createUser('alice', 'alice@example.test', false)
  await addIdentity('alice', 'github')
  await addIdentity('alice', 'google')
  await addIdentity('alice', 'gitlab')
  const first = await unlink('github', token)
  assert.equal(first.statusCode, 200, first.body)
  assert.deepEqual(first.json().canUnlink, { google: true, gitlab: true })

  const second = await unlink('google', token)
  assert.equal(second.statusCode, 200, second.body)
  assert.deepEqual(Object.keys(second.json()).sort(), ['canUnlink', 'identities', 'success'])
  assert.deepEqual(second.json().canUnlink, { gitlab: false })
  assert.deepEqual(second.json().identities.map((identity: { provider: string }) => identity.provider), ['gitlab'])
})

suite('connected accounts: link start returns 404 when the provider is off', async () => {
  const token = await createUser('alice')
  for (const provider of providers) {
    delete env[`${provider.toUpperCase()}_OAUTH_CLIENT_SECRET`]
    const res = await app.inject({ method: 'GET', url: `/api/auth/${provider}/link/start`, headers: bearer(token) })
    assert.equal(res.statusCode, 404)
    assert.equal(res.headers['set-cookie'], undefined)
  }
})

suite('connected accounts: all new routes reject missing, expired and revoked sessions', async () => {
  const expired = await createUser('alice')
  await pool.query(`UPDATE auth_sessions SET expires_at = NOW() - INTERVAL '1 minute' WHERE token_hash = $1`, [digest(expired)])
  const revoked = await createUser('bob')
  await pool.query('DELETE FROM auth_sessions WHERE token_hash = $1', [digest(revoked)])

  for (const token of [undefined, 'invalid', expired, revoked]) {
    const requests = [
      { method: 'GET' as const, url: '/api/auth/identities' },
      { method: 'DELETE' as const, url: '/api/auth/identities/github' },
      ...providers.map(provider => ({ method: 'GET' as const, url: `/api/auth/${provider}/link/start` }))
    ]
    for (const request of requests) {
      const res = await app.inject({ ...request, headers: bearer(token) })
      assert.equal(res.statusCode, 401, `${request.method} ${request.url}: ${res.body}`)
      assert.equal(res.headers['cache-control'], 'no-store')
    }
  }
  const output = logs.join('')
  for (const secret of [expired, revoked, accessToken]) assert.ok(!output.includes(secret))
})

async function customLinkStart(provider: Provider, token: string, query: URLSearchParams) {
  const res = await app.inject({
    method: 'GET',
    url: `/api/auth/${provider}/link/start?${query.toString()}`,
    headers: bearer(token)
  })
  assert.equal(res.statusCode, 200, res.body)
  const cookie = String(res.headers['set-cookie']).split(';')[0] ?? ''
  const value = cookie.slice(cookie.indexOf('=') + 1)
  const payload = JSON.parse(Buffer.from(value.slice(0, value.lastIndexOf('.')), 'base64url').toString('utf8')) as Record<string, unknown>
  return {
    cookie,
    payload,
    state: new URL(res.json().authorizeUrl).searchParams.get('state') ?? ''
  }
}

async function loginStart(provider: Provider) {
  const res = await app.inject({ method: 'GET', url: `/api/auth/${provider}/start` })
  assert.equal(res.statusCode, 302, res.body)
  return {
    cookie: String(res.headers['set-cookie']).split(';')[0] ?? '',
    state: new URL(String(res.headers.location)).searchParams.get('state') ?? ''
  }
}

async function rawCallback(provider: Provider, state: string, cookie?: string, extra: Record<string, string> = {}) {
  const res = await app.inject({
    method: 'GET',
    url: `/api/auth/${provider}/callback?${new URLSearchParams({ code: 'link-code', state, ...extra }).toString()}`,
    headers: cookie ? { cookie } : {}
  })
  assert.equal(res.statusCode, 302, res.body)
  assert.ok(String(res.headers['set-cookie']).includes('Max-Age=0'))
  return String(res.headers.location)
}

suite('connected accounts: returns to a custom path after linking succeeds or fails', async () => {
  const token = await createUser('alice')
  const returnPath = '/fr/w/workspace-2/settings'
  const started = await customLinkStart('github', token, new URLSearchParams({ return: returnPath }))
  assert.equal(started.payload.r, returnPath)
  assert.match(started.state, /^link\.[A-Za-z0-9_-]+$/)
  assert.equal(await callback('github', started), `https://app.atlasmith.test${returnPath}?linked=github`)

  const failed = await customLinkStart('google', token, new URLSearchParams({
    return: `${returnPath}?tab=account#security`
  }))
  assert.equal(failed.payload.r, `${returnPath}?tab=account#security`)
  assert.equal(
    await rawCallback('google', failed.state, failed.cookie, { error: 'access_denied' }),
    `https://app.atlasmith.test${returnPath}?tab=account&error=google_denied#security`
  )

  const queried = await customLinkStart('gitlab', token, new URLSearchParams({ return: `${returnPath}?tab=account` }))
  assert.equal(await callback('gitlab', queried), `https://app.atlasmith.test${returnPath}?tab=account&linked=gitlab`)
})

suite('connected accounts: unsafe or missing link return paths fall back to dashboard settings', async () => {
  const token = await createUser('alice')
  const queries = [
    new URLSearchParams(),
    ...['', 'https://evil.example.test/settings', '//evil.example.test', '/\\evil.example.test',
      '/%2F%2Fevil.example.test', 'javascript:alert(1)', '/en/settings\r\nX-Test: 1', `/${'a'.repeat(2048)}`]
      .map(value => new URLSearchParams({ return: value })),
    new URLSearchParams([['return', '/one'], ['return', '/two']])
  ]
  for (const query of queries) {
    const started = await customLinkStart('github', token, query)
    assert.equal(started.payload.r, '/dashboard/settings', query.toString())
    assert.equal(await callback('github', started), settings('linked=github'))
  }
  const failed = await customLinkStart('google', token, new URLSearchParams({ return: 'https://evil.example.test' }))
  assert.equal(await rawCallback('google', failed.state, failed.cookie, { error: 'access_denied' }), settings('error=google_denied'))
})

suite('connected accounts: missing link cookie redirects to default settings', async () => {
  const token = await createUser('alice')
  for (const provider of providers) {
    const started = await customLinkStart(provider, token, new URLSearchParams({ return: '/en/w/workspace-1/settings' }))
    assert.equal(await rawCallback(provider, started.state), settings(`error=${provider}_state`))
    assert.equal(await rawCallback(provider, started.state, `${started.cookie}x`), settings(`error=${provider}_state`))
    assert.equal(await rawCallback(provider, `${started.state}x`, started.cookie), settings(`error=${provider}_state`))
  }
  assert.equal(calls.length, 0)
  assert.equal(Number((await pool.query('SELECT COUNT(*)::int AS n FROM user_identities')).rows[0].n), 0)
})

suite('connected accounts: normal sign-in with a missing cookie still redirects to auth', async () => {
  for (const provider of providers) {
    const started = await loginStart(provider)
    assert.match(started.state, /^[A-Za-z0-9_-]+$/)
    assert.equal(await rawCallback(provider, started.state), `https://app.atlasmith.test/auth?error=${provider}_state`)
  }
  assert.equal(calls.length, 0)
})

suite('connected accounts: rejects states used with the opposite OAuth flow', async () => {
  const token = await createUser('alice')
  for (const provider of providers) {
    const linking = await linkStart(provider, token)
    const login = await loginStart(provider)

    assert.equal(await rawCallback(provider, linking.state, login.cookie), settings(`error=${provider}_state`))
    assert.equal(await rawCallback(provider, login.state, linking.cookie), settings(`error=${provider}_state`))
    assert.equal(await rawCallback(provider, linking.state.slice('link.'.length), linking.cookie), settings(`error=${provider}_state`))

    // Even a matching signed state must agree with the cookie's flow.
    const signed = (payload: Record<string, unknown>) => {
      const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url')
      const signature = createHmac('sha256', `${provider}-secret`).update(`${provider}-oauth-state:${encoded}`).digest('base64url')
      return `atlasmith_${provider}_oauth=${encoded}.${signature}`
    }
    const loginPayload = { ...linking.payload }
    delete loginPayload.intent
    delete loginPayload.userId
    delete loginPayload.sessionHash
    assert.equal(
      await rawCallback(provider, linking.state, signed(loginPayload)),
      settings(`error=${provider}_state`)
    )
    assert.equal(
      await rawCallback(provider, login.state, signed({ ...linking.payload, s: login.state })),
      settings(`error=${provider}_state`)
    )
  }
  assert.equal(calls.length, 0)
  assert.equal(Number((await pool.query('SELECT COUNT(*)::int AS n FROM user_identities')).rows[0].n), 0)
  assert.equal(Number((await pool.query('SELECT COUNT(*)::int AS n FROM auth_sessions')).rows[0].n), 1)
})
