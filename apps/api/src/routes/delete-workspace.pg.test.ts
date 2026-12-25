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
  const name = `delete_ws_test_${process.pid}_${Math.random().toString(36).slice(2, 8)}`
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

suite('delete workspace: owner-only, cascade, last-workspace guard and errors', async () => {
  const h = await seeded()
  try {
    const W3: string = randomUUID(), W4: string = randomUUID()
    await h.pool.query(`INSERT INTO workspaces (id, name, created_by) VALUES ($1, 'W3', 'u1'), ($2, 'W4', 'u1')`, [W3, W4])
    await h.pool.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, 'u1', 'owner'), ($1, 'u2', 'admin'), ($1, 'u3', 'member'), ($2, 'u1', 'owner')`, [W3, W4])
    await h.pool.query(`INSERT INTO projects (id, workspace_id, name, created_by) VALUES ($1, $2, 'P3', 'u1')`, [randomUUID(), W3])
    const path = (ws: string) => `/api/workspaces/${ws}`

    assert.equal((await h.req(null, 'DELETE', path(W3))).statusCode, 401)
    const bad = await h.req('u1', 'DELETE', path('nope'))
    assert.equal(bad.statusCode, 400)
    for (const user of ['u2', 'u3']) {
      const res = await h.req(user, 'DELETE', path(W3))
      assert.equal(res.statusCode, 403)
      assert.equal(res.json().code, 'FORBIDDEN')
    }
    assert.equal((await h.req('u4', 'DELETE', path(W3))).statusCode, 404, 'non-member')
    assert.equal((await h.req('u1', 'DELETE', path(randomUUID()))).statusCode, 404, 'unknown')
    assert.equal((await h.pool.query('SELECT 1 FROM workspaces WHERE id = $1', [W3])).rowCount, 1)

    await h.pool.query(`INSERT INTO workspace_api_tokens (id, workspace_id, created_by, label, token_prefix, token_hash) VALUES ($1, $2, 'u1', 'T', 'atm_x', $3)`, [randomUUID(), W3, `hash-${W3}`])
    await h.pool.query(`INSERT INTO workspace_scans (id, workspace_id, requested_by, source, status) VALUES ($1, $2, 'u1', 'browser', 'succeeded')`, [randomUUID(), W3])
    await h.pool.query(`INSERT INTO workspace_digest_settings (workspace_id) VALUES ($1)`, [W3])
    assert.ok((await h.pool.query('SELECT 1 FROM audit_events WHERE workspace_id = $1', [W3])).rowCount! >= 0)
    await h.pool.query(`INSERT INTO audit_events (id, workspace_id, actor_user_id, action, target_type, target_id, details) VALUES ($1, $2, 'u1', 'project.created', 'project', 'p', '{}')`, [randomUUID(), W3])

    const ok = await h.req('u1', 'DELETE', path(W3))
    assert.equal(ok.statusCode, 200, ok.body)
    assert.deepEqual(ok.json(), { success: true, deletedWorkspaceId: W3 })
    for (const table of ['workspaces', 'workspace_members', 'projects', 'workspace_scans', 'workspace_api_tokens', 'workspace_digest_settings', 'audit_events']) {
      const col = table === 'workspaces' ? 'id' : 'workspace_id'
      assert.equal((await h.pool.query(`SELECT 1 FROM ${table} WHERE ${col} = $1`, [W3])).rowCount, 0, table)
    }
    assert.equal((await h.req('u1', 'GET', path(W3))).statusCode, 404)
    assert.equal((await h.req('u1', 'DELETE', path(W3))).statusCode, 404)

    // u1 now owns W1 and W4; delete down to the last owned workspace.
    assert.equal((await h.req('u1', 'DELETE', path(W4))).statusCode, 200)
    const last = await h.req('u1', 'DELETE', path(W1))
    assert.equal(last.statusCode, 409, last.body)
    assert.equal(last.json().code, 'LAST_WORKSPACE_CANNOT_BE_DELETED')
    assert.equal((await h.pool.query('SELECT 1 FROM workspaces WHERE id = $1', [W1])).rowCount, 1)
  } finally {
    await h.close()
  }
})

suite('delete workspace: live Stripe subscriptions block deletion with 409 ACTIVE_SUBSCRIPTION', async () => {
  const h = await seeded()
  try {
    const path = (ws: string) => `/api/workspaces/${ws}`
    const cases: Array<[string | null, boolean, string | null]> = [
      ['active', true, 'sub'], ['trialing', true, 'sub'], ['past_due', true, 'sub'], ['unpaid', true, 'sub'],
      ['canceled', false, 'sub'], ['incomplete_expired', false, 'sub'], [null, false, 'sub'], ['active', false, null]
    ]
    for (const [status, blocked, sub] of cases) {
      const ws: string = randomUUID()
      await h.pool.query(
        `INSERT INTO workspaces (id, name, created_by, plan, stripe_subscription_id, billing_status) VALUES ($1, 'B', 'u1', $2, $3, $4)`,
        [ws, sub ? 'pro' : 'free', sub ? `sub_${ws}` : null, status]
      )
      await h.pool.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, 'u1', 'owner')`, [ws])
      const res = await h.req('u1', 'DELETE', path(ws))
      const label = `${status}/${sub}`
      if (blocked) {
        assert.equal(res.statusCode, 409, `${label}: ${res.body}`)
        assert.deepEqual(res.json(), {
          success: false,
          code: 'ACTIVE_SUBSCRIPTION',
          message: "Cancel this workspace's active subscription in Plan & billing before deleting the workspace."
        })
        assert.equal((await h.pool.query('SELECT 1 FROM workspaces WHERE id = $1', [ws])).rowCount, 1, label)
        assert.equal((await h.pool.query('SELECT 1 FROM workspace_members WHERE workspace_id = $1', [ws])).rowCount, 1, label)
      } else {
        assert.equal(res.statusCode, 200, `${label}: ${res.body}`)
        assert.equal((await h.pool.query('SELECT 1 FROM workspaces WHERE id = $1', [ws])).rowCount, 0, label)
      }
    }
  } finally {
    await h.close()
  }
})
