import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import pg from 'pg'
import { applyMigrations } from '../db/migrations.js'
import type { WorkspaceDatabase, WorkspaceQuery } from '../db/types.js'
import { registerWorkspaceInvitationRoutes, registerWorkspaceRoutes } from './workspace-routes.js'

/** Atlasmith seat_limit enforcement against real PostgreSQL (FOR UPDATE). Runs when PG_SCAN_QUEUE_TEST_URL is set. */
const url = process.env.PG_SCAN_QUEUE_TEST_URL
const suite = url ? test : test.skip
const hash = (value: string) => createHash('sha256').update(value).digest('hex')

async function harness() {
  const admin = new pg.Client({ connectionString: url })
  await admin.connect()
  const name = `seat_limit_test_${process.pid}_${Math.random().toString(36).slice(2, 8)}`
  await admin.query(`CREATE DATABASE ${name}`)
  await admin.end()
  const target = new URL(url!)
  target.pathname = `/${name}`
  const pool = new pg.Pool({ connectionString: target.toString(), max: 10 })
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
  for (const n of [1, 2, 3, 4, 5]) {
    await pool.query(
      `INSERT INTO users (id, full_name, email, company, password, verified) VALUES ($1, $2, $3, 'C', 'x', true)`,
      [`u${n}`, `User ${n}`, `u${n}@example.test`]
    )
    await pool.query(`INSERT INTO auth_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, NOW() + INTERVAL '1 day')`, [hash(`s${n}`), `u${n}`])
  }
  await pool.query(`INSERT INTO workspaces (id, name, created_by, plan, seat_limit) VALUES ('w1', 'W', 'u1', 'team', 2)`)
  await pool.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ('w1', 'u1', 'owner')`)

  const app = Fastify({ logger: false })
  registerWorkspaceRoutes(app, db)
  registerWorkspaceInvitationRoutes(app, db, {
    frontendUrl: 'https://app.atlasmith.test', deliverInvitation: async () => {}, onDeliveryFailure: () => {}
  })
  const as = (n: number) => ({ authorization: `Bearer s${n}` })
  /** Seeds a pending invitation directly so accept can be exercised without the delivered token. */
  const seedInvite = async (n: number) => {
    await pool.query(
      `INSERT INTO workspace_invitations (id, workspace_id, email, token_hash, created_by, expires_at)
       VALUES ($1, 'w1', $2, $3, 'u1', NOW() + INTERVAL '7 days')`,
      [`inv-${n}`, `u${n}@example.test`, hash(`token-for-user-${n}-`.padEnd(40, 'x'))]
    )
  }
  const accept = (n: number) => app.inject({
    method: 'POST', url: '/api/workspace-invitations/accept', headers: as(n),
    payload: { token: `token-for-user-${n}-`.padEnd(40, 'x') }
  })
  const invite = (email: string) => app.inject({ method: 'POST', url: '/api/workspaces/w1/invitations', headers: as(1), payload: { email } })
  const members = async () => Number((await pool.query(`SELECT COUNT(*)::int AS c FROM workspace_members WHERE workspace_id = 'w1'`)).rows[0].c)
  return {
    pool, app, seedInvite, accept, invite, members,
    remove: (n: number) => app.inject({ method: 'DELETE', url: `/api/workspaces/w1/members/u${n}`, headers: as(1) }),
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

suite('seat_limit: full workspace rejects invites and accepts; removing a member and raising seat_limit free seats', async () => {
  const h = await harness()
  try {
    await h.seedInvite(2)
    assert.equal((await h.accept(2)).statusCode, 200)
    assert.equal(await h.members(), 2)

    const blockedInvite = await h.invite('u3@example.test')
    assert.equal(blockedInvite.statusCode, 403, blockedInvite.body)
    assert.deepEqual(blockedInvite.json().error, {
      code: 'SEAT_LIMIT_REACHED', message: blockedInvite.json().error.message, seatLimit: 2, currentSeats: 2, requiredPlan: 'team'
    })

    await h.seedInvite(3)
    const blockedAccept = await h.accept(3)
    assert.equal(blockedAccept.statusCode, 403)
    assert.equal(blockedAccept.json().error.code, 'SEAT_LIMIT_REACHED')
    const pending = await h.pool.query(`SELECT accepted_at FROM workspace_invitations WHERE id = 'inv-3'`)
    assert.equal(pending.rows[0].accepted_at, null, 'rolled back: invitation stays acceptable')

    assert.equal((await h.remove(2)).statusCode, 200)
    assert.equal((await h.accept(3)).statusCode, 200, 'removing a member frees a seat')
    assert.equal(await h.members(), 2)

    assert.equal((await h.invite('u4@example.test')).statusCode, 403)
    await h.pool.query(`UPDATE workspaces SET seat_limit = 4 WHERE id = 'w1'`)
    const unlocked = await h.invite('u4@example.test')
    assert.ok(unlocked.statusCode < 300, unlocked.body)
  } finally {
    await h.close()
  }
})

suite('seat_limit: concurrent accepts cannot exceed the limit under FOR UPDATE', async () => {
  const h = await harness()
  try {
    for (const n of [2, 3, 4, 5]) await h.seedInvite(n)
    const results = await Promise.all([2, 3, 4, 5].map(n => h.accept(n)))
    const codes = results.map(r => r.statusCode).sort()
    assert.deepEqual(codes, [200, 403, 403, 403])
    assert.equal(await h.members(), 2)
  } finally {
    await h.close()
  }
})
