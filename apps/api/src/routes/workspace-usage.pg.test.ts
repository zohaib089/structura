import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import Fastify from 'fastify'
import pg from 'pg'
import { applyMigrations } from '../db/migrations.js'
import type { WorkspaceDatabase, WorkspaceQuery } from '../db/types.js'
import { registerApiTokenRoutes } from './api-token-routes.js'
import { registerWorkspaceRoutes } from './workspace-routes.js'
import { registerShareLinkRoutes } from './share-link-routes.js'
import { stopScanQueuePolling } from '../workers/scan-worker.js'
import { registerWorkspaceScanRoutes } from './scan-routes.js'
import { registerUsageRoutes } from './usage-routes.js'
import { registerBrowserScanRoutes, DEFAULT_BROWSER_SCAN_UPLOAD_LIMITS } from './browser-scan-routes.js'

/** Atlasmith DELETE /api/workspaces/:workspaceId (owner-only), on real PostgreSQL. */
const url = process.env.PG_SCAN_QUEUE_TEST_URL
const suite = url ? test : test.skip
const GRAPH = readFileSync(join(process.cwd(), '../../packages/test-fixtures/esm-reexport/expected/graph.json'), 'utf8')
const REPORT = JSON.stringify({ schemaVersion: '1', findings: [{ id: 'f', section: 'security', severity: 'high', file: 'a.ts', message: 'm', rule: 'r', provenance: 'EXTRACTED' }] })
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const W1: string = randomUUID(), W2: string = randomUUID(), P1: string = randomUUID(), PR: string = randomUUID(), P2: string = randomUUID()
const SCAN: string = randomUUID(), RSCAN: string = randomUUID(), W2SCAN: string = randomUUID()

async function seeded() {
  const admin = new pg.Client({ connectionString: url })
  await admin.connect()
  const name = `usage_test_${process.pid}_${Math.random().toString(36).slice(2, 8)}`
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
  for (const id of ['u1', 'u2', 'u3', 'u4']) {
    await pool.query(`INSERT INTO users (id, full_name, email, company, password, verified) VALUES ($1, $1, $2, 'C', 'x', true)`, [id, `${id}@example.test`])
    await pool.query(`INSERT INTO auth_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, NOW() + INTERVAL '1 day')`, [hash(`s-${id}`), id])
  }
  await pool.query(`INSERT INTO workspaces (id, name, created_by) VALUES ($1, 'W1', 'u1'), ($2, 'W2', 'u4')`, [W1, W2])
  await pool.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, 'u1', 'owner'), ($1, 'u2', 'admin'), ($1, 'u3', 'member'), ($2, 'u4', 'owner')`, [W1, W2])
  await pool.query(`INSERT INTO projects (id, workspace_id, name, created_by) VALUES ($1, $2, 'P1', 'u1'), ($3, $4, 'P2', 'u4')`, [P1, W1, P2, W2])
  await pool.query(`INSERT INTO projects (id, workspace_id, name, created_by, access_restricted) VALUES ($1, $2, 'Hidden', 'u1', true)`, [PR, W1])
  const scan = (id: string, ws: string, project: string) => pool.query(
    `INSERT INTO workspace_scans (id, workspace_id, requested_by, source, project_id, status, graph_json, report_json)
     VALUES ($1, $2, 'u1', 'browser', $3, 'succeeded', $4::jsonb, $5::jsonb)`, [id, ws, project, GRAPH, REPORT])
  await scan(SCAN, W1, P1)
  await scan(RSCAN, W1, PR)
  await pool.query(`UPDATE workspace_scans SET requested_by = 'u4' WHERE id = $1`, [RSCAN])
  await pool.query(
    `INSERT INTO workspace_scans (id, workspace_id, requested_by, source, project_id, status, graph_json, report_json)
     VALUES ($1, $2, 'u4', 'browser', $3, 'succeeded', $4::jsonb, $5::jsonb)`, [W2SCAN, W2, P2, GRAPH, REPORT])
  const app = Fastify({ logger: false })
  registerApiTokenRoutes(app, db)
  registerWorkspaceRoutes(app, db)
  registerUsageRoutes(app, db)
  registerShareLinkRoutes(app, db)
  registerWorkspaceScanRoutes(app, db)
  registerBrowserScanRoutes(app, db, DEFAULT_BROWSER_SCAN_UPLOAD_LIMITS, undefined, undefined, undefined, { durable: true })
  const auth = (value: string | null) => (value ? { authorization: `Bearer ${value}` } : {})
  return {
    pool,
    create: (user: string | null, payload: unknown, ws = W1) =>
      app.inject({ method: 'POST', url: `/api/workspaces/${ws}/api-tokens`, headers: auth(user && `s-${user}`), payload: payload as object }),
    list: (user: string | null, ws = W1) => app.inject({ method: 'GET', url: `/api/workspaces/${ws}/api-tokens`, headers: auth(user && `s-${user}`) }),
    revoke: (user: string | null, id: string, ws = W1) =>
      app.inject({ method: 'DELETE', url: `/api/workspaces/${ws}/api-tokens/${id}`, headers: auth(user && `s-${user}`) }),
    upload: (bearer: string | null, ws = W1, key?: string) => app.inject({
      method: 'POST',
      url: `/api/workspaces/${ws}/scans/browser?project_id=${ws === W1 ? P1 : P2}`,
      headers: { ...auth(bearer), 'content-type': 'application/json', ...(key ? { 'idempotency-key': key } : {}) },
      payload: GRAPH
    }),
    req: (user: string | null, method: 'GET' | 'POST' | 'DELETE', path: string, payload?: object) =>
      app.inject({ method, url: path, headers: auth(user && `s-${user}`), ...(payload ? { payload } : {}) }),
    read: (bearer: string | null, path: string) => app.inject({ method: 'GET', url: path, headers: auth(bearer) }),
    close: async () => {
      stopScanQueuePolling()
      await app.close()
      await pool.end()
      const cleanup = new pg.Client({ connectionString: url })
      await cleanup.connect()
      await cleanup.query(`DROP DATABASE IF EXISTS ${name}`)
      await cleanup.end()
    }
  }
}

suite('workspace usage summary: RBAC, counts, limits and workspace isolation', async () => {
  const h = await seeded()
  try {
    const usage = (ws: string) => `/api/workspaces/${ws}/usage`
    assert.equal((await h.req(null, 'GET', usage(W1))).statusCode, 401)
    assert.equal((await h.req('u1', 'GET', usage('nope'))).statusCode, 400)
    assert.equal((await h.req('u4', 'GET', usage(W1))).statusCode, 404, 'non-member')
    assert.equal((await h.req('u1', 'GET', usage(randomUUID()))).statusCode, 404, 'unknown')

    // W1 seed: members u1 owner, u2 admin, u3 member; projects P1 + PR; scans SCAN (P1) + RSCAN (PR).
    await h.pool.query(`UPDATE workspaces SET seat_limit = 5 WHERE id = $1`, [W1])
    await h.pool.query(`UPDATE workspace_scans SET created_at = NOW() - INTERVAL '40 days' WHERE id = $1`, [RSCAN])
    // A pending invitation must not count as a seat (seats.ts counts workspace_members only).
    await h.pool.query(`INSERT INTO workspace_invitations (id, workspace_id, email, token_hash, created_by, expires_at)
      VALUES ($1, $2, 'pending@example.test', $3, 'u1', NOW() + INTERVAL '2 days')`, [randomUUID(), W1, `inv-${W1}`])
    const token = (label: string, extra: string, ws = W1) => h.pool.query(
      `INSERT INTO workspace_api_tokens (id, workspace_id, created_by, label, token_prefix, token_hash, revoked_at, expires_at)
       VALUES ($1, $2, 'u1', $3, 'atm_x', $4, ${extra})`, [randomUUID(), ws, label, `h-${label}-${ws}`])
    await token('active', 'NULL, NULL')
    await token('revoked', 'NOW(), NULL')
    await token('expired', "NULL, NOW() - INTERVAL '1 day'")
    await token('other', 'NULL, NULL', W2)
    const link = (n: string, extra: string, ws = W1, scan = SCAN) => h.pool.query(
      `INSERT INTO scan_share_links (id, workspace_id, scan_id, token_hash, revoked_at, expires_at)
       VALUES ($1, $2, $3, $4, ${extra})`, [randomUUID(), ws, scan, `l-${n}-${ws}`])
    await link('a', 'NULL, NULL')
    await link('b', 'NULL, NOW() + INTERVAL ' + "'3 days'")
    await link('c', 'NOW(), NULL')
    await link('d', "NULL, NOW() - INTERVAL '1 day'")
    await link('e', 'NULL, NULL', W2, W2SCAN)

    const bodies = []
    for (const user of ['u1', 'u2', 'u3']) {
      const res = await h.req(user, 'GET', usage(W1))
      assert.equal(res.statusCode, 200, `${user}: ${res.body}`)
      bodies.push(res.json())
      for (const leak of ['@example.test', 'token_hash', 'h-active']) assert.ok(!res.body.includes(leak), leak)
    }
    assert.deepEqual(bodies[0], bodies[2])
    assert.deepEqual(bodies[0], {
      success: true,
      plan: { tier: 'free', billingStatus: null },
      seats: { used: 3, limit: 5 },
      projects: { used: 2, limit: null },
      scans: { total: 2, last30Days: 1, savedBrowserScans: 2, savedBrowserScansLimit: 3 },
      apiTokens: { active: 1 },
      shareLinks: { active: 2 }
    })
    const w2 = (await h.req('u4', 'GET', usage(W2))).json()
    assert.deepEqual([w2.seats, w2.projects.used, w2.scans.total, w2.apiTokens.active, w2.shareLinks.active], [{ used: 1, limit: null }, 1, 1, 1, 1])

    await h.pool.query(`UPDATE workspaces SET plan = 'pro', billing_status = 'active', seat_limit = NULL WHERE id = $1`, [W1])
    const pro = (await h.req('u1', 'GET', usage(W1))).json()
    assert.deepEqual([pro.plan, pro.seats.limit, pro.scans.savedBrowserScansLimit], [{ tier: 'pro', billingStatus: 'active' }, null, null])
  } finally {
    await h.close()
  }
})
