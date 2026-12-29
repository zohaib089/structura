import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test, { after, before, beforeEach } from 'node:test'
import Fastify, { type FastifyInstance } from 'fastify'
import pg from 'pg'
import { applyMigrations } from '../db/migrations.js'
import type { WorkspaceDatabase, WorkspaceQuery } from '../db/types.js'
import { registerOAuthRoutes, type OAuthFetch } from './oauth-routes.js'

/** Atlasmith Sign in with Google and GitLab, on real PostgreSQL with providers mocked. */
const url = process.env.PG_SCAN_QUEUE_TEST_URL
const suite = url ? test : test.skip
type Provider = 'google' | 'gitlab'

const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const dbName = `oauth_test_${process.pid}_${Math.random().toString(36).slice(2, 8)}`
let pool: pg.Pool
let app: FastifyInstance
let env: NodeJS.ProcessEnv = {}
let profile: Record<string, unknown>
let calls: Array<{ url: string; init: RequestInit }> = []
let failMode: '' | 'token redirect' | 'profile redirect' | 'timeout' = ''
const logs: string[] = []
const secrets = new Set<string>()

const providerAccessToken = 'provider-access-token-secret'
const authorizationCode = 'provider-authorization-code'

function credentials(provider: 'github' | Provider): NodeJS.ProcessEnv {
  const prefix = provider.toUpperCase()
  return {
    [`${prefix}_OAUTH_CLIENT_ID`]: `${provider}-client`,
    // Identical secrets prove that cookie signatures themselves are provider-bound.
    [`${prefix}_OAUTH_CLIENT_SECRET`]: 'shared-client-secret'
  }
}

function setProfile(provider: Provider, id: number, email: string, verified = true) {
  profile = provider === 'google'
    ? { sub: `google-${id}`, email, email_verified: verified, name: 'OAuth User', picture: 'https://images.example.test/a.png' }
    : { id, email, confirmed_at: verified ? '2026-01-01T00:00:00Z' : null, name: 'OAuth User', username: 'oauthuser', avatar_url: 'https://images.example.test/a.png' }
}

const mockFetch: OAuthFetch = async (requestUrl, init) => {
  calls.push({ url: requestUrl, init })
  assert.equal(init.redirect, 'manual')
  assert.ok(init.signal)
  const gitlab = env.GITLAB_OAUTH_BASE_URL?.replace(/\/$/, '') ?? 'https://gitlab.com'
  if (requestUrl === 'https://oauth2.googleapis.com/token' || requestUrl === `${gitlab}/oauth/token`) {
    if (failMode === 'timeout') throw new Error(`timeout ${providerAccessToken}`)
    if (failMode === 'token redirect') return new Response(null, { status: 302, headers: { Location: 'https://elsewhere.example.test' } })
    const body = new URLSearchParams(String(init.body))
    const provider = requestUrl === 'https://oauth2.googleapis.com/token' ? 'google' : 'gitlab'
    assert.equal(init.method, 'POST')
    assert.equal(body.get('grant_type'), 'authorization_code')
    assert.equal(body.get('client_id'), `${provider}-client`)
    assert.equal(body.get('client_secret'), 'shared-client-secret')
    assert.equal(body.get('code'), authorizationCode)
    assert.ok(body.get('code_verifier'))
    secrets.add(body.get('code_verifier')!)
    return Response.json({ access_token: providerAccessToken, token_type: 'Bearer' })
  }
  if (requestUrl === 'https://openidconnect.googleapis.com/v1/userinfo' || requestUrl === `${gitlab}/api/v4/user`) {
    assert.equal((init.headers as Record<string, string>).Authorization, `Bearer ${providerAccessToken}`)
    if (failMode === 'profile redirect') return new Response(null, { status: 302, headers: { Location: 'https://elsewhere.example.test' } })
    return Response.json(profile)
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
    failMode = ''
    for (const key of Object.keys(env)) delete env[key]
    Object.assign(env, { NODE_ENV: 'production', FRONTEND_URL: 'https://app.atlasmith.test' }, credentials('google'), credentials('gitlab'))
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

const count = async (table: string) =>
  Number((await pool.query(`SELECT COUNT(*)::int AS n FROM ${table}`)).rows[0].n)

async function start(provider: 'github' | Provider, queryString = '') {
  const res = await app.inject({ method: 'GET', url: `/api/auth/${provider}/start${queryString}` })
  assert.equal(res.statusCode, 302, res.body)
  const setCookie = String(res.headers['set-cookie'] ?? '')
  const authorize = new URL(String(res.headers.location))
  return { setCookie, cookie: setCookie.split(';')[0] ?? '', state: authorize.searchParams.get('state') ?? '', authorize }
}

async function callback(provider: Provider, params: Record<string, string>, cookie?: string) {
  const res = await app.inject({
    method: 'GET',
    url: `/api/auth/${provider}/callback?${new URLSearchParams(params).toString()}`,
    headers: cookie ? { cookie } : {}
  })
  if (res.statusCode !== 404) {
    assert.equal(res.statusCode, 302, res.body)
    const cleared = String(res.headers['set-cookie'] ?? '')
    assert.ok(cleared.startsWith(`atlasmith_${provider}_oauth=;`), cleared)
    assert.ok(cleared.includes('Max-Age=0'), cleared)
  }
  return res
}

async function login(provider: Provider, returnQuery = '') {
  const begun = await start(provider, returnQuery)
  return callback(provider, { code: authorizationCode, state: begun.state }, begun.cookie)
}

function sessionToken(provider: Provider, res: { headers: Record<string, unknown> }) {
  const location = new URL(String(res.headers.location))
  assert.equal(location.origin, 'https://app.atlasmith.test')
  const fragment = new URLSearchParams(location.hash.slice(1))
  const token = fragment.get(`${provider}_session`) ?? ''
  assert.ok(token.length >= 40, location.toString())
  const ttl = Date.parse(fragment.get('expires_at') ?? '') - Date.now()
  assert.ok(ttl > 7.9 * 60 * 60 * 1000 && ttl <= 8 * 60 * 60 * 1000)
  return token
}

function assertError(res: { headers: Record<string, unknown> }, code: string) {
  assert.equal(String(res.headers.location), `https://app.atlasmith.test/auth?error=${code}`)
}

async function config() {
  return (await app.inject({ method: 'GET', url: '/api/auth/config' })).json()
}

async function assertNothingCreated() {
  for (const table of ['users', 'user_identities', 'user_auth_events', 'auth_sessions']) {
    assert.equal(await count(table), 0, table)
  }
}

for (const provider of ['google', 'gitlab'] as const) {
  const other: Provider = provider === 'google' ? 'gitlab' : 'google'
  const providerId = provider === 'google' ? 'google-101' : '101'

  suite(`${provider} oauth: creates and links a new user, then reuses the identity`, async () => {
    setProfile(provider, 101, 'New.User@Example.Test')
    const begun = await start(provider, '?return=%2Fw%2Facme')
    const expectedAuthorize = provider === 'google'
      ? 'https://accounts.google.com/o/oauth2/v2/auth'
      : 'https://gitlab.com/oauth/authorize'
    assert.equal(begun.authorize.origin + begun.authorize.pathname, expectedAuthorize)
    const params = begun.authorize.searchParams
    assert.equal(params.get('client_id'), `${provider}-client`)
    assert.equal(params.get('response_type'), 'code')
    assert.equal(params.get('scope'), provider === 'google' ? 'openid email profile' : 'read_user')
    assert.equal(params.get('redirect_uri'), `https://app.atlasmith.test/api/auth/${provider}/callback`)
    assert.equal(params.get('code_challenge_method'), 'S256')
    for (const flag of [`atlasmith_${provider}_oauth=`, `Path=/api/auth/${provider}`, 'HttpOnly', 'SameSite=Lax', 'Secure']) {
      assert.ok(begun.setCookie.includes(flag), `${flag}: ${begun.setCookie}`)
    }

    const res = await callback(provider, { code: authorizationCode, state: begun.state }, begun.cookie)
    assert.equal(new URL(String(res.headers.location)).pathname, '/w/acme')
    const token = sessionToken(provider, res)
    const exchange = new URLSearchParams(String(calls[0]!.init.body))
    assert.equal(exchange.get('redirect_uri'), `https://app.atlasmith.test/api/auth/${provider}/callback`)
    assert.equal(createHash('sha256').update(exchange.get('code_verifier')!).digest('base64url'), params.get('code_challenge'))

    const users = (await pool.query('SELECT id, email, full_name, verified FROM users')).rows
    assert.equal(users.length, 1)
    assert.deepEqual([users[0].email, users[0].full_name, users[0].verified], ['new.user@example.test', 'OAuth User', true])
    assert.deepEqual((await pool.query('SELECT provider, provider_user_id, user_id FROM user_identities')).rows,
      [{ provider, provider_user_id: providerId, user_id: users[0].id }])
    assert.deepEqual((await pool.query('SELECT action, provider FROM user_auth_events ORDER BY action')).rows,
      [{ action: `auth.${provider}_login`, provider }, { action: 'auth.identity_linked', provider }].sort((a, b) => a.action.localeCompare(b.action)))
    assert.deepEqual((await pool.query('SELECT user_id FROM auth_sessions WHERE token_hash = $1', [digest(token)])).rows,
      [{ user_id: users[0].id }])

    // An existing identity remains linked even if the provider email changes.
    setProfile(provider, 101, 'changed@example.test')
    sessionToken(provider, await login(provider, '?return=https%3A%2F%2Fevil.example.test'))
    assert.equal(await count('users'), 1)
    assert.equal(await count('user_identities'), 1)
    assert.equal(await count('auth_sessions'), 2)

    const stored = JSON.stringify([
      (await pool.query('SELECT * FROM users')).rows,
      (await pool.query('SELECT * FROM user_identities')).rows,
      (await pool.query('SELECT * FROM user_auth_events')).rows,
      (await pool.query('SELECT * FROM auth_sessions')).rows
    ])
    for (const secret of [providerAccessToken, authorizationCode, token, ...secrets]) {
      assert.ok(!stored.includes(secret))
    }
  })

  suite(`${provider} oauth: links an existing user by verified email`, async () => {
    await pool.query(
      `INSERT INTO users (id, full_name, email, company, password, verified)
       VALUES ('existing', 'Existing', 'Dev@Example.test', 'C', 'x', false)`
    )
    await pool.query(
      `INSERT INTO user_identities (id, provider, provider_user_id, user_id) VALUES ('other-id', $1, 'other-provider-id', 'existing')`,
      [other]
    )
    setProfile(provider, 202, 'dev@EXAMPLE.test')
    const redirected = `https://api.atlasmith.test/custom/${provider}`
    env[`${provider.toUpperCase()}_OAUTH_REDIRECT_URI`] = redirected
    const begun = await start(provider)
    assert.equal(begun.authorize.searchParams.get('redirect_uri'), redirected)
    const res = await callback(provider, { code: authorizationCode, state: begun.state }, begun.cookie)
    sessionToken(provider, res)
    assert.equal(new URLSearchParams(String(calls[0]!.init.body)).get('redirect_uri'), redirected)
    assert.deepEqual((await pool.query('SELECT id, full_name, verified FROM users')).rows,
      [{ id: 'existing', full_name: 'Existing', verified: true }])
    const identity = (await pool.query('SELECT user_id FROM user_identities WHERE provider = $1', [provider])).rows
    assert.deepEqual(identity, [{ user_id: 'existing' }])
  })

  suite(`${provider} oauth: refuses an unverified email without creating anything`, async () => {
    setProfile(provider, 303, 'unverified@example.test', false)
    assertError(await login(provider), `${provider}_unverified_email`)
    if (provider === 'google') {
      profile.email_verified = 'true'
    } else {
      profile.confirmed_at = '2026-01-01T00:00:00Z'
      profile.email = ''
    }
    assertError(await login(provider), `${provider}_unverified_email`)
    await assertNothingCreated()
  })

  suite(`${provider} oauth: refuses bad state and clears the cookie`, async () => {
    setProfile(provider, 404, 'state@example.test')
    const begun = await start(provider)
    assertError(await callback(provider, { code: authorizationCode, state: 'wrong' }, begun.cookie), `${provider}_state`)
    assertError(await callback(provider, { code: authorizationCode, state: begun.state }), `${provider}_state`)
    assertError(await callback(provider, { code: authorizationCode, state: begun.state }, `${begun.cookie}x`), `${provider}_state`)
    assert.equal(calls.length, 0)
    assertError(await callback(provider, { error: 'access_denied', state: begun.state }, begun.cookie), `${provider}_denied`)
    await assertNothingCreated()
  })

  suite(`${provider} oauth: does not follow redirects and handles provider failures`, async () => {
    setProfile(provider, 505, 'failure@example.test')
    failMode = 'token redirect'
    assertError(await login(provider), `${provider}_exchange_failed`)
    assert.equal(calls.length, 1)
    failMode = 'timeout'
    assertError(await login(provider), `${provider}_exchange_failed`)
    failMode = 'profile redirect'
    assertError(await login(provider), `${provider}_profile_failed`)
    assert.equal(calls.length, 4)
    await assertNothingCreated()
  })

  suite(`${provider} oauth: disabled when either credential is missing`, async () => {
    const prefix = provider.toUpperCase()
    for (const suffix of ['CLIENT_ID', 'CLIENT_SECRET']) {
      const key = `${prefix}_OAUTH_${suffix}`
      const saved = env[key]
      delete env[key]
      assert.equal((await app.inject({ method: 'GET', url: `/api/auth/${provider}/start` })).statusCode, 404)
      assert.equal((await callback(provider, { code: 'x', state: 'y' })).statusCode, 404)
      assert.deepEqual(await config(), {
        success: true,
        githubLogin: false,
        googleLogin: provider !== 'google',
        gitlabLogin: provider !== 'gitlab'
      })
      env[key] = saved
    }
    assert.equal(calls.length, 0)
  })
}

suite('gitlab oauth: uses a configured custom base URL', async () => {
  env.GITLAB_OAUTH_BASE_URL = 'https://gitlab.example.test:8443'
  setProfile('gitlab', 606, 'custom@example.test')
  const begun = await start('gitlab')
  assert.equal(begun.authorize.origin + begun.authorize.pathname, 'https://gitlab.example.test:8443/oauth/authorize')
  sessionToken('gitlab', await callback('gitlab', { code: authorizationCode, state: begun.state }, begun.cookie))
  assert.deepEqual(calls.map(call => call.url), [
    'https://gitlab.example.test:8443/oauth/token',
    'https://gitlab.example.test:8443/api/v4/user'
  ])
})

suite('gitlab oauth: disabled for an invalid base URL', async () => {
  for (const invalid of [
    '', 'not a url', 'http://gitlab.example.test', 'https://gitlab.example.test/gitlab',
    'https://gitlab.example.test?x=1', 'https://gitlab.example.test?',
    'https://gitlab.example.test#fragment', 'https://user:pass@gitlab.example.test',
    'https://@gitlab.example.test', 'ftp://gitlab.example.test', 'https:\\\\gitlab.example.test'
  ]) {
    env.GITLAB_OAUTH_BASE_URL = invalid
    assert.equal((await app.inject({ method: 'GET', url: '/api/auth/gitlab/start' })).statusCode, 404, invalid)
    assert.equal((await callback('gitlab', { code: 'x', state: 'y' })).statusCode, 404, invalid)
    assert.deepEqual(await config(), { success: true, githubLogin: false, googleLogin: true, gitlabLogin: false }, invalid)
  }
  assert.equal(calls.length, 0)
})

suite('oauth: a GitHub-issued cookie cannot complete a Google callback', async () => {
  Object.assign(env, credentials('github'))
  setProfile('google', 707, 'cross@example.test')
  const github = await start('github')
  const value = github.cookie.slice(github.cookie.indexOf('=') + 1)
  assertError(await callback('google', { code: authorizationCode, state: github.state }, github.cookie), 'google_state')
  assertError(await callback('google', { code: authorizationCode, state: github.state }, `atlasmith_google_oauth=${value}`), 'google_state')
  assert.equal(calls.length, 0)
  await assertNothingCreated()

  const output = logs.join('')
  for (const secret of [providerAccessToken, 'shared-client-secret', ...secrets]) {
    assert.ok(!output.includes(secret), 'OAuth secret appeared in logs')
  }
})

suite('oauth: config reports all three provider flags independently', async () => {
  for (let mask = 0; mask < 8; mask++) {
    for (const key of Object.keys(env)) if (key.includes('_OAUTH_')) delete env[key]
    if (mask & 1) Object.assign(env, credentials('github'))
    if (mask & 2) Object.assign(env, credentials('google'))
    if (mask & 4) Object.assign(env, credentials('gitlab'))
    assert.deepEqual(await config(), {
      success: true,
      githubLogin: Boolean(mask & 1),
      googleLogin: Boolean(mask & 2),
      gitlabLogin: Boolean(mask & 4)
    })
  }
})
