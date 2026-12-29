import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import pg from 'pg'
import { applyMigrations } from '../db/migrations.js'
import type { WorkspaceDatabase, WorkspaceQuery } from '../db/types.js'
import { AuthRateLimiter } from '../services/auth-rate-limit.js'
import { registerAuthRoutes, type AuthQuery } from './auth-routes.js'

/** Atlasmith current-user endpoint, on real PostgreSQL. */
const url = process.env.PG_SCAN_QUEUE_TEST_URL
const suite = url ? test : test.skip

function digest(value: string) {
  return createHash('sha256').update(value).digest('hex')
}

suite('auth me: current user for active sessions only', async t => {
  const admin = new pg.Client({ connectionString: url })
  await admin.connect()
  const name = `auth_me_test_${process.pid}_${Math.random().toString(36).slice(2, 8)}`
  await admin.query(`CREATE DATABASE ${name}`)
  await admin.end()
  const target = new URL(url!)
  target.pathname = `/${name}`
  const pool = new pg.Pool({ connectionString: target.toString(), max: 4 })
  const logs: string[] = []
  const app = Fastify({
    logger: { level: 'trace', stream: { write: (line: string) => { logs.push(line) } } }
  })
  const tokens: string[] = []

  try {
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
    registerAuthRoutes(app, {
      query: wrap((text, params) => pool.query(text, params as unknown[])) as AuthQuery,
      sendAuthEmail: async () => {},
      frontendUrl: 'https://app.atlasmith.test',
      authRateLimiter: new AuthRateLimiter()
    })

    const userId = randomUUID()
    const otherId = randomUUID()
    await pool.query(
      `INSERT INTO users (id, full_name, email, company, account_type, password, verified)
       VALUES ($1, 'Octo Cat', 'octo@example.test', 'Acme Engineering', 'enterprise', 'private-password-hash', true),
              ($2, 'Other User', 'other@example.test', 'Other', 'individual', 'other-password-hash', true)`,
      [userId, otherId]
    )

    const login = async () => {
      await pool.query(
        `UPDATE users SET otp_code = $1, otp_expires_at = NOW() + INTERVAL '10 minutes' WHERE id = $2`,
        [digest('123456'), userId]
      )
      const res = await app.inject({
        method: 'POST', url: '/api/auth/otp/verify',
        payload: { email: 'octo@example.test', code: '123456' }
      })
      assert.equal(res.statusCode, 200, res.body)
      const body = res.json() as { token: string; user: Record<string, unknown> }
      tokens.push(body.token)
      return body
    }

    const me = (authorization?: string) =>
      app.inject({
        method: 'GET',
        url: '/api/auth/me',
        headers: authorization === undefined ? {} : { authorization }
      })
    const unauthorized = (res: { statusCode: number; body: string; json: () => unknown }) => {
      assert.equal(res.statusCode, 401, res.body)
      assert.deepEqual(res.json(), { success: false, message: 'An active session is required.' })
    }

    await t.test('returns the same user as email-code login for a valid session', async () => {
      const session = await login()
      const res = await me(`Bearer ${session.token}`)
      assert.equal(res.statusCode, 200, res.body)
      assert.deepEqual(res.json(), { success: true, user: session.user })
      assert.deepEqual(Object.keys(res.json().user).sort(),
        ['accountType', 'company', 'createdAt', 'email', 'fullName', 'id', 'verified'])
      assert.equal(res.json().user.id, userId)
      assert.equal(res.json().user.fullName, 'Octo Cat')
      assert.equal(res.json().user.email, 'octo@example.test')
      assert.equal(res.json().user.company, 'Acme Engineering')
      assert.equal(res.headers['cache-control'], 'no-store')
      assert.ok(!res.body.includes('private-password-hash'))
    })

    await t.test('returns 401 for an expired session', async () => {
      const session = await login()
      await pool.query(`UPDATE auth_sessions SET expires_at = NOW() - INTERVAL '1 minute' WHERE token_hash = $1`,
        [digest(session.token)])
      unauthorized(await me(`Bearer ${session.token}`))
    })

    await t.test('returns 401 for a revoked session', async () => {
      const session = await login()
      assert.equal((await me(`Bearer ${session.token}`)).statusCode, 200)
      const logout = await app.inject({
        method: 'POST', url: '/api/auth/logout',
        headers: { authorization: `Bearer ${session.token}` }
      })
      assert.equal(logout.statusCode, 200, logout.body)
      unauthorized(await me(`Bearer ${session.token}`))
    })

    await t.test('returns 401 for a missing session', async () => {
      unauthorized(await me())
    })

    await t.test('returns 401 for malformed or unknown sessions', async () => {
      const session = await login()
      for (const header of ['', 'Bearer', 'Bearer ', 'Bearer    ', session.token, `Basic ${session.token}`, 'Bearer unknown-token']) {
        unauthorized(await me(header))
      }
    })

    const output = logs.join('')
    for (const token of tokens) assert.ok(!output.includes(token), 'session token appeared in logs')
  } finally {
    await app.close()
    await pool.end()
    const cleanup = new pg.Client({ connectionString: url })
    await cleanup.connect()
    await cleanup.query(`DROP DATABASE IF EXISTS ${name}`)
    await cleanup.end()
  }
})
