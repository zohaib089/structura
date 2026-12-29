import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import pg from 'pg'
import { applyMigrations } from '../db/migrations.js'
import type { WorkspaceDatabase, WorkspaceQuery } from '../db/types.js'
import { registerGitHubOAuthRoutes, type GitHubFetch } from './github-oauth-routes.js'

/** Atlasmith Sign in with GitHub, on real PostgreSQL with GitHub mocked. */
const url = process.env.PG_SCAN_QUEUE_TEST_URL
const suite = url ? test : test.skip

interface GitHubUser { id: number; login: string; name?: string | null; emails: Array<{ email: string; primary: boolean; verified: boolean }> }

async function harness(enabled = true) {
  const admin = new pg.Client({ connectionString: url })
  await admin.connect()
  const name = `github_oauth_test_${process.pid}_${Math.random().toString(36).slice(2, 8)}`
  await admin.query(`CREATE DATABASE ${name}`)
  await admin.end()
  const target = new URL(url!)
  target.pathname = `/${name}`
  const pool = new pg.Pool({ connectionString: target.toString(), max: 4 })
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
  const db: WorkspaceDatabase = { query, transaction }
  await applyMigrations(query, transaction)

  const github = { user: null as GitHubUser | null, calls: [] as Array<{ url: string; init: RequestInit }> }
  const mockFetch: GitHubFetch = async (requestUrl, init) => {
    github.calls.push({ url: requestUrl, init })
    assert.equal(init.redirect, 'manual')
    assert.ok(init.signal)
    const user = github.user!
    if (requestUrl === 'https://github.com/login/oauth/access_token') {
      const body = new URLSearchParams(String(init.body))
      assert.equal(body.get('client_id'), 'client-id')
      assert.equal(body.get('client_secret'), 'client-secret')
      assert.ok(body.get('code_verifier'))
      assert.equal(body.get('redirect_uri'), 'https://app.atlasmith.test/api/auth/github/callback')
      return Response.json({ access_token: 'gho_secret_token', token_type: 'bearer' })
    }
    assert.equal((init.headers as Record<string, string>).Authorization, 'Bearer gho_secret_token')
    if (requestUrl === 'https://api.github.com/user') return Response.json({ id: user.id, login: user.login, name: user.name ?? null })
    if (requestUrl === 'https://api.github.com/user/emails') return Response.json(user.emails)
    throw new Error(`unexpected fetch ${requestUrl}`)
  }

  const app = Fastify({ logger: false })
  registerGitHubOAuthRoutes(app, db, {
    fetch: mockFetch,
    env: {
      NODE_ENV: 'production',
      FRONTEND_URL: 'https://app.atlasmith.test',
      ...(enabled ? { GITHUB_OAUTH_CLIENT_ID: 'client-id', GITHUB_OAUTH_CLIENT_SECRET: 'client-secret' } : {})
    }
  })

  const start = async (queryString = '') => {
    const res = await app.inject({ method: 'GET', url: `/api/auth/github/start${queryString}` })
    const setCookie = String(res.headers['set-cookie'] ?? '')
    const cookie = setCookie.split(';')[0] ?? ''
    const state = res.statusCode === 302 ? new URL(String(res.headers.location)).searchParams.get('state') : null
    return { res, setCookie, cookie, state }
  }
  const callback = (params: Record<string, string>, cookie?: string) =>
    app.inject({
      method: 'GET',
      url: `/api/auth/github/callback?${new URLSearchParams(params).toString()}`,
      headers: cookie ? { cookie } : {}
    })
  const login = async (user: GitHubUser, returnQuery = '') => {
    github.user = user
    const begun = await start(returnQuery)
    assert.equal(begun.res.statusCode, 302, begun.res.body)
    return callback({ code: 'oauth-code', state: begun.state! }, begun.cookie)
  }
  return {
    pool, app, github, start, callback, login,
    close: async () => {
      await app.close()
      await pool.end()
      const cleanup = new pg.Client({ connectionString: url })
      await cleanup.connect()
      await cleanup.query(`DROP DATABASE IF EXISTS ${name}`)
      await cleanup.end()
    }
  }
}

const count = async (pool: pg.Pool, table: string) =>
  Number((await pool.query(`SELECT COUNT(*)::int AS n FROM ${table}`)).rows[0].n)

suite('github oauth: start redirect, PKCE cookie and public config', async () => {
  const h = await harness()
  try {
    assert.deepEqual((await h.app.inject({ method: 'GET', url: '/api/auth/config' })).json(), { success: true, githubLogin: true, googleLogin: false, gitlabLogin: false })
    const begun = await h.start('?return=%2Fw%2Facme%2Fscans')
    assert.equal(begun.res.statusCode, 302)
    const location = new URL(String(begun.res.headers.location))
    assert.equal(location.origin + location.pathname, 'https://github.com/login/oauth/authorize')
    assert.equal(location.searchParams.get('client_id'), 'client-id')
    assert.equal(location.searchParams.get('redirect_uri'), 'https://app.atlasmith.test/api/auth/github/callback')
    assert.equal(location.searchParams.get('scope'), 'read:user user:email')
    assert.equal(location.searchParams.get('code_challenge_method'), 'S256')
    assert.match(location.searchParams.get('code_challenge') ?? '', /^[A-Za-z0-9_-]{43}$/)
    assert.ok((begun.state ?? '').length >= 40)
    for (const flag of ['HttpOnly', 'SameSite=Lax', 'Secure', 'Max-Age=600', 'Path=/api/auth/github']) {
      assert.ok(begun.setCookie.includes(flag), `${flag}: ${begun.setCookie}`)
    }
    assert.ok(!begun.setCookie.includes('client-secret'))
  } finally {
    await h.close()
  }
})

suite('github oauth: new user, verified-email link, repeat login and return paths', async () => {
  const h = await harness()
  try {
    const created = await h.login({
      id: 101, login: 'octo', name: 'Octo Cat',
      emails: [{ email: 'Other@Example.test', primary: false, verified: true }, { email: 'Octo@Example.Test', primary: true, verified: true }]
    })
    assert.equal(created.statusCode, 302, created.body)
    assert.ok(String(created.headers['set-cookie']).includes('Max-Age=0'))
    const location = new URL(String(created.headers.location))
    assert.equal(location.origin, 'https://app.atlasmith.test')
    assert.equal(location.pathname, '/dashboard')
    const fragment = new URLSearchParams(location.hash.slice(1))
    const token = fragment.get('github_session') ?? ''
    assert.ok(token.length >= 40)
    assert.ok(!String(created.headers.location).includes('gho_secret_token'))

    const users = (await h.pool.query('SELECT id, email, full_name, verified FROM users')).rows
    assert.equal(users.length, 1)
    assert.deepEqual([users[0].email, users[0].full_name, users[0].verified], ['octo@example.test', 'Octo Cat', true])
    const session = (await h.pool.query('SELECT user_id FROM auth_sessions WHERE token_hash = $1', [createHash('sha256').update(token).digest('hex')])).rows
    assert.deepEqual(session, [{ user_id: users[0].id }])
    assert.deepEqual((await h.pool.query(`SELECT provider, provider_user_id, user_id FROM user_identities`)).rows,
      [{ provider: 'github', provider_user_id: '101', user_id: users[0].id }])
    assert.deepEqual((await h.pool.query('SELECT action FROM user_auth_events ORDER BY action')).rows.map(r => r.action),
      ['auth.github_login', 'auth.identity_linked'])

    // Repeated login reuses the link and the same user.
    const again = await h.login({ id: 101, login: 'octo', emails: [{ email: 'octo@example.test', primary: true, verified: true }] }, '?return=%2Fw%2Facme')
    assert.equal(new URL(String(again.headers.location)).pathname, '/w/acme')
    assert.equal(await count(h.pool, 'users'), 1)
    assert.equal(await count(h.pool, 'user_identities'), 1)
    assert.equal(await count(h.pool, 'auth_sessions'), 2)

    for (const unsafe of ['https://evil.test/', '//evil.test', '/\\evil.test', 'dashboard', '/%2F%2Fevil']) {
      const res = await h.login({ id: 101, login: 'octo', emails: [{ email: 'octo@example.test', primary: true, verified: true }] }, `?return=${encodeURIComponent(unsafe)}`)
      assert.equal(new URL(String(res.headers.location)).pathname, '/dashboard', unsafe)
      assert.equal(new URL(String(res.headers.location)).origin, 'https://app.atlasmith.test')
    }

    // Existing user with the same email (different case) is linked and marked verified.
    await h.pool.query(
      `INSERT INTO users (id, full_name, email, company, password, verified) VALUES ('existing', 'Existing', 'Dev@Example.test', 'C', 'x', false)`
    )
    const linked = await h.login({ id: 202, login: 'dev', emails: [{ email: 'dev@example.test', primary: true, verified: true }] })
    assert.equal(linked.statusCode, 302)
    assert.equal(new URL(String(linked.headers.location)).pathname, '/dashboard')
    assert.equal((await h.pool.query(`SELECT verified FROM users WHERE id = 'existing'`)).rows[0].verified, true)
    assert.equal((await h.pool.query(`SELECT user_id FROM user_identities WHERE provider_user_id = '202'`)).rows[0].user_id, 'existing')
    assert.equal(await count(h.pool, 'users'), 2)
  } finally {
    await h.close()
  }
})

suite('github oauth: unverified email and bad state are refused without creating users', async () => {
  const h = await harness()
  try {
    const unverified = await h.login({ id: 303, login: 'nope', emails: [{ email: 'nope@example.test', primary: true, verified: false }] })
    assert.equal(unverified.statusCode, 302)
    assert.equal(String(unverified.headers.location), 'https://app.atlasmith.test/auth?error=github_unverified_email')
    const secondaryOnly = await h.login({ id: 304, login: 'sec', emails: [{ email: 'sec@example.test', primary: false, verified: true }] })
    assert.equal(String(secondaryOnly.headers.location), 'https://app.atlasmith.test/auth?error=github_unverified_email')

    const begun = await h.start()
    const wrong = await h.callback({ code: 'oauth-code', state: 'wrong-state' }, begun.cookie)
    assert.equal(String(wrong.headers.location), 'https://app.atlasmith.test/auth?error=github_state')
    assert.ok(String(wrong.headers['set-cookie']).includes('Max-Age=0'))
    const missing = await h.callback({ code: 'oauth-code', state: begun.state! })
    assert.equal(String(missing.headers.location), 'https://app.atlasmith.test/auth?error=github_state')
    const tampered = await h.callback({ code: 'oauth-code', state: begun.state! }, `${begun.cookie}x`)
    assert.equal(String(tampered.headers.location), 'https://app.atlasmith.test/auth?error=github_state')

    assert.equal(await count(h.pool, 'users'), 0)
    assert.equal(await count(h.pool, 'user_identities'), 0)
    assert.equal(await count(h.pool, 'auth_sessions'), 0)
  } finally {
    await h.close()
  }
})

suite('github oauth: disabled when credentials are missing', async () => {
  const h = await harness(false)
  try {
    assert.equal((await h.app.inject({ method: 'GET', url: '/api/auth/github/start' })).statusCode, 404)
    assert.equal((await h.app.inject({ method: 'GET', url: '/api/auth/github/callback?code=x&state=y' })).statusCode, 404)
    assert.deepEqual((await h.app.inject({ method: 'GET', url: '/api/auth/config' })).json(), { success: true, githubLogin: false, googleLogin: false, gitlabLogin: false })
  } finally {
    await h.close()
  }
})
