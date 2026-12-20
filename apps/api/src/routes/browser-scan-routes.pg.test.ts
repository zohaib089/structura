import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import Fastify from 'fastify'
import pg from 'pg'
import { applyMigrations } from '../db/migrations.js'
import type { WorkspaceDatabase, WorkspaceQuery } from '../db/types.js'
import { registerBrowserScanRoutes, type BrowserScanRouteOptions, type BrowserScanUploadLimits } from './browser-scan-routes.js'
import { registerWorkspaceScanRoutes } from './scan-routes.js'
import { REPORT_SCHEMA_VERSION } from '@atlasmith/scan-analysis'

/**
 * Real-PostgreSQL integration tests for migration 018, durable per-workspace upload rate limiting,
 * and durable Idempotency-Key persistence (restarts, 24h TTL expiry, concurrent duplicate requests).
 * Runs when PG_SCAN_QUEUE_TEST_URL is set; skipped otherwise.
 */
const url = process.env.PG_SCAN_QUEUE_TEST_URL
const suite = url ? test : test.skip

const GRAPH = readFileSync(join(process.cwd(), '../../packages/test-fixtures/esm-reexport/expected/graph.json'), 'utf8')
const URL_ = '/api/workspaces/w1/scans/browser'
const hash = (token: string) => createHash('sha256').update(token).digest('hex')
const auth = (token = 's1') => ({ authorization: `Bearer ${token}`, 'content-type': 'application/json' })

interface Harness { pool: pg.Pool; db: WorkspaceDatabase; close: () => Promise<void> }

async function harness(): Promise<Harness> {
  const admin = new pg.Client({ connectionString: url })
  await admin.connect()
  const name = `browser_durability_test_${process.pid}_${Math.random().toString(36).slice(2, 8)}`
  await admin.query(`CREATE DATABASE ${name}`)
  await admin.end()
  const target = new URL(url!)
  target.pathname = `/${name}`
  const pool = new pg.Pool({ connectionString: target.toString(), max: 16 })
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
  await pool.query(`INSERT INTO users (id, full_name, email, company, password, verified) VALUES ('u1', 'U1', 'u1@example.test', 'C', 'x', true), ('u2', 'U2', 'u2@example.test', 'C', 'x', true)`)
  await pool.query(`INSERT INTO workspaces (id, name, created_by, plan) VALUES ('w1', 'W1', 'u1', 'pro')`)
  await pool.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ('w1', 'u1', 'owner'), ('w1', 'u2', 'member')`)
  await pool.query(
    `INSERT INTO auth_sessions (token_hash, user_id, expires_at) VALUES ($1, 'u1', NOW() + INTERVAL '1 day'), ($2, 'u2', NOW() + INTERVAL '1 day')`,
    [hash('s1'), hash('s2')]
  )
  return {
    pool,
    db: { query, transaction },
    close: async () => {
      await pool.end()
      const cleanup = new pg.Client({ connectionString: url })
      await cleanup.connect()
      await cleanup.query(`DROP DATABASE IF EXISTS ${name}`)
      await cleanup.end()
    }
  }
}

function buildApp(db: WorkspaceDatabase, limits: Partial<BrowserScanUploadLimits> = {}, options: BrowserScanRouteOptions = {}) {
  const app = Fastify({ logger: false })
  registerBrowserScanRoutes(
    app,
    db,
    { maxBodyBytes: 1024 * 1024, maxNodes: 1000, maxEdges: 1000, maxPerUser: 20, maxPerWorkspace: 60, windowMs: 3_600_000, ...limits },
    undefined,
    undefined,
    undefined,
    { durable: true, ...options }
  )
  return app
}

suite('migration 018: browser scan index and idempotency table exist and re-running is a no-op', async () => {
  const h = await harness()
  try {
    assert.equal((await h.pool.query(`SELECT 1 FROM schema_migrations WHERE version = '018_browser_scan_durability'`)).rowCount, 1)
    assert.equal((await h.pool.query(`SELECT 1 FROM pg_indexes WHERE indexname = 'workspace_scans_browser_workspace_created_idx'`)).rowCount, 1)
    assert.equal((await h.pool.query(`SELECT 1 FROM pg_indexes WHERE indexname = 'browser_scan_idempotency_keys_created_idx'`)).rowCount, 1)
    assert.deepEqual(await applyMigrations(h.db.query, h.db.transaction), [])
  } finally {
    await h.close()
  }
})

suite('durable per-workspace 1-hour upload rate limit survives Fastify restart and expires after window', async () => {
  const h = await harness()
  const app1 = buildApp(h.db, { maxPerWorkspace: 2, maxPerUser: 20 })
  const app2 = buildApp(h.db, { maxPerWorkspace: 2, maxPerUser: 20 })
  try {
    assert.equal((await app1.inject({ method: 'POST', url: URL_, headers: auth('s1'), payload: GRAPH })).statusCode, 201)
    assert.equal((await app1.inject({ method: 'POST', url: URL_, headers: auth('s2'), payload: GRAPH })).statusCode, 201)
    // New Fastify instance sees the 2 recent browser scans in Postgres and rejects with 429.
    const limited = await app2.inject({ method: 'POST', url: URL_, headers: auth('s2'), payload: GRAPH })
    assert.equal(limited.statusCode, 429)
    assert.ok(Number(limited.headers['retry-after']) > 0)

    // Backdating one scan past the 1-hour window frees a slot.
    await h.pool.query(`UPDATE workspace_scans SET created_at = NOW() - INTERVAL '2 hours' WHERE id = (SELECT id FROM workspace_scans ORDER BY created_at ASC LIMIT 1)`)
    assert.equal((await app2.inject({ method: 'POST', url: URL_, headers: auth('s2'), payload: GRAPH })).statusCode, 201)
  } finally {
    await app1.close()
    await app2.close()
    await h.close()
  }
})

suite('durable Idempotency-Key persists across restarts, handles concurrent duplicates, and expires after 24h', async () => {
  const h = await harness()
  const app1 = buildApp(h.db)
  const app2 = buildApp(h.db)
  try {
    // Concurrent duplicate requests with the same key create only one scan.
    const concurrent = await Promise.all(Array.from({ length: 6 }, () =>
      app1.inject({ method: 'POST', url: URL_, headers: { ...auth('s1'), 'idempotency-key': 'race-key' }, payload: GRAPH })
    ))
    for (const res of concurrent) assert.equal(res.statusCode, 201, res.body)
    const firstId = concurrent[0]!.json().scan.id
    for (const res of concurrent) assert.equal(res.json().scan.id, firstId)
    assert.equal((await h.pool.query(`SELECT COUNT(*)::int AS n FROM workspace_scans WHERE workspace_id = 'w1'`)).rows[0].n, 1)

    // Replay on a fresh Fastify instance returns the same scan without inserting a duplicate.
    const replay = await app2.inject({ method: 'POST', url: URL_, headers: { ...auth('s1'), 'idempotency-key': 'race-key' }, payload: GRAPH })
    assert.equal(replay.statusCode, 201)
    assert.equal(replay.json().scan.id, firstId)
    assert.equal((await h.pool.query(`SELECT COUNT(*)::int AS n FROM workspace_scans WHERE workspace_id = 'w1'`)).rows[0].n, 1)

    // After 24h TTL expiry, the same key creates a new scan and updates the stored key row.
    await h.pool.query(`UPDATE browser_scan_idempotency_keys SET created_at = NOW() - INTERVAL '25 hours' WHERE workspace_id = 'w1' AND idempotency_key = 'race-key'`)
    const fresh = await app2.inject({ method: 'POST', url: URL_, headers: { ...auth('s1'), 'idempotency-key': 'race-key' }, payload: GRAPH })
    assert.equal(fresh.statusCode, 201, fresh.body)
    assert.notEqual(fresh.json().scan.id, firstId)
    assert.equal((await h.pool.query(`SELECT COUNT(*)::int AS n FROM workspace_scans WHERE workspace_id = 'w1'`)).rows[0].n, 2)
  } finally {
    await app1.close()
    await app2.close()
    await h.close()
  }
})

suite('browser upload persists graph-derived report_json and GET /report returns report.json v1', async () => {
  const h = await harness()
  const app = buildApp(h.db)
  registerWorkspaceScanRoutes(app, h.db)
  try {
    const created = await app.inject({ method: 'POST', url: URL_, headers: auth('s1'), payload: GRAPH })
    assert.equal(created.statusCode, 201, created.body)
    const scanId = created.json().scan.id as string
    const row = (await h.pool.query('SELECT graph_json, report_json FROM workspace_scans WHERE id = $1', [scanId])).rows[0]
    assert.ok(row.graph_json)
    assert.equal(row.report_json.schemaVersion, REPORT_SCHEMA_VERSION)
    assert.equal(row.report_json.analysers['graph-heuristics'].status, 'ran')
    assert.equal(row.report_json.analysers.eslint.status, 'skipped')

    const report = await app.inject({ method: 'GET', url: `/api/workspaces/w1/scans/${scanId}/report`, headers: auth('s1') })
    assert.equal(report.statusCode, 200, report.body)
    const body = report.json().report
    assert.deepEqual(body, row.report_json)
    assert.ok(Array.isArray(body.findings) && body.findings.length > 0)
    assert.ok(Array.isArray(body.improvements))
  } finally {
    await app.close()
    await h.close()
  }
})

suite('report generation failure still saves graph_json with report_json NULL', async () => {
  const h = await harness()
  const warnings: string[] = []
  const app = buildApp(h.db, {}, {
    generateReport: async (_graph, options) => { options.log?.('Browser scan report generation failed; saving graph without report.'); return null },
    log: message => warnings.push(message)
  })
  registerWorkspaceScanRoutes(app, h.db)
  try {
    const created = await app.inject({ method: 'POST', url: URL_, headers: auth('s1'), payload: GRAPH })
    assert.equal(created.statusCode, 201, created.body)
    const row = (await h.pool.query('SELECT graph_json, report_json FROM workspace_scans WHERE id = $1', [created.json().scan.id])).rows[0]
    assert.ok(row.graph_json)
    assert.equal(row.report_json, null)
    assert.deepEqual(warnings, ['Browser scan report generation failed; saving graph without report.'])
    const report = await app.inject({ method: 'GET', url: `/api/workspaces/w1/scans/${created.json().scan.id}/report`, headers: auth('s1') })
    assert.equal(report.statusCode, 404)
  } finally {
    await app.close()
    await h.close()
  }
})
