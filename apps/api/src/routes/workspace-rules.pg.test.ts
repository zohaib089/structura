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
import { registerWorkspaceRulesRoutes } from './workspace-rules-routes.js'
import { registerBrowserScanRoutes, DEFAULT_BROWSER_SCAN_UPLOAD_LIMITS } from './browser-scan-routes.js'

/** Atlasmith workspace architecture rules persistence, on real PostgreSQL. Was DELETE /api/workspaces/:workspaceId (owner-only), on real PostgreSQL. */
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
  const name = `rules_test_${process.pid}_${Math.random().toString(36).slice(2, 8)}`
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
  registerWorkspaceRulesRoutes(app, db)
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
    put: (user: string | null, payload: unknown, ws = W1) =>
      app.inject({ method: 'PUT', url: `/api/workspaces/${ws}/rules`, headers: auth(user && `s-${user}`), payload: payload as object }),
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

const RULES = 'architecture:\n  modules:\n    - name: web\n      paths:\n        - apps/web/**\n    - name: api\n      paths:\n        - apps/api/**\n      allow:\n        - web\n'
const RULES2 = 'layers:\n  - name: web\n    paths:\n      - apps/web/**\n'

suite('workspace rules: read/save/update/clear, RBAC, validation, audit and cascade', async () => {
  const h = await seeded()
  try {
    const path = (ws: string) => `/api/workspaces/${ws}/rules`
    const initial = await h.req('u3', 'GET', path(W1))
    assert.equal(initial.statusCode, 200, initial.body)
    assert.deepEqual(initial.json(), { success: true, rulesYaml: null, updatedAt: null, updatedBy: null })

    assert.equal((await h.req(null, 'GET', path(W1))).statusCode, 401)
    assert.equal((await h.put(null, { rulesYaml: RULES })).statusCode, 401)
    assert.equal((await h.req(null, 'DELETE', path(W1))).statusCode, 401)
    assert.equal((await h.req('u1', 'GET', path('nope'))).statusCode, 400)
    assert.equal((await h.put('u1', { rulesYaml: RULES }, 'nope')).statusCode, 400)
    assert.equal((await h.req('u4', 'GET', path(W1))).statusCode, 404)
    assert.equal((await h.put('u4', { rulesYaml: RULES })).statusCode, 404)
    assert.equal((await h.req('u1', 'DELETE', path(randomUUID()))).statusCode, 404)
    for (const res of [await h.put('u3', { rulesYaml: RULES }), await h.req('u3', 'DELETE', path(W1))]) {
      assert.equal(res.statusCode, 403)
      assert.equal(res.json().code, 'FORBIDDEN')
    }

    const saved = await h.put('u1', { rulesYaml: RULES })
    assert.equal(saved.statusCode, 200, saved.body)
    assert.equal(saved.json().rulesYaml, RULES)
    assert.equal(saved.json().updatedBy, 'u1')
    assert.equal(typeof saved.json().updatedAt, 'string')
    const updated = await h.put('u2', { rulesYaml: RULES2 })
    assert.equal(updated.statusCode, 200, updated.body)
    assert.equal(updated.json().updatedBy, 'u2')
    assert.equal((await h.pool.query('SELECT COUNT(*)::int AS n FROM workspace_architecture_rules WHERE workspace_id = $1', [W1])).rows[0].n, 1)
    const read = (await h.req('u3', 'GET', path(W1))).json()
    assert.deepEqual([read.rulesYaml, read.updatedBy, read.updatedAt], [RULES2, 'u2', updated.json().updatedAt])

    for (const bad of [{}, { rulesYaml: 5 }, { rulesYaml: '   ' }, { rulesYaml: 'architecture: [' }, { rulesYaml: 'architecture:\n  modules:\n    - name: "bad name"\n      paths: [a/**]\n' }, { rulesYaml: 'foo: bar\n' }, { rulesYaml: 'architecture:\n  modules: []\n' }]) {
      const res = await h.put('u1', bad)
      assert.equal(res.statusCode, 400, JSON.stringify(bad) + res.body)
      assert.equal(res.json().code, 'INVALID_RULES_YAML')
    }
    const big = await h.put('u1', { rulesYaml: `${RULES}# ${'x'.repeat(70 * 1024)}\n` })
    assert.equal(big.statusCode, 400)
    assert.equal(big.json().code, 'RULES_YAML_TOO_LARGE')
    assert.equal((await h.req('u1', 'GET', path(W1))).json().rulesYaml, RULES2, 'failed writes leave rules unchanged')

    const audit = async () => (await h.pool.query(`SELECT action, target_type, details FROM audit_events WHERE workspace_id = $1 AND target_type = 'rules' ORDER BY created_at, id`, [W1])).rows
    assert.deepEqual((await audit()).map(r => r.action), ['rules.updated', 'rules.updated'])
    assert.equal((await audit())[0].details.byteLength, Buffer.byteLength(RULES))
    assert.ok(!JSON.stringify(await audit()).includes('modules'))

    const cleared = await h.req('u2', 'DELETE', path(W1))
    assert.equal(cleared.statusCode, 200)
    assert.deepEqual(cleared.json(), { success: true })
    assert.deepEqual((await h.req('u1', 'GET', path(W1))).json(), { success: true, rulesYaml: null, updatedAt: null, updatedBy: null })
    assert.equal((await h.req('u1', 'DELETE', path(W1))).statusCode, 200)
    assert.deepEqual((await audit()).map(r => r.action), ['rules.updated', 'rules.updated', 'rules.cleared'])

    assert.equal((await h.put('u1', { rulesYaml: RULES })).statusCode, 200)
    await h.pool.query('DELETE FROM workspaces WHERE id = $1', [W1])
    assert.equal((await h.pool.query('SELECT 1 FROM workspace_architecture_rules WHERE workspace_id = $1', [W1])).rowCount, 0)
  } finally {
    await h.close()
  }
})
