import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import Fastify from 'fastify'
import pg from 'pg'
import {
  attachQuality, buildReceiptBody, finalizeReceipt, serializeGraph, sha256Hex, type Graph
} from '@atlasmith/engine'
import { applyMigrations } from '../db/migrations.js'
import type { WorkspaceDatabase, WorkspaceQuery } from '../db/types.js'
import { registerApiTokenRoutes } from './api-token-routes.js'
import { registerBrowserScanRoutes, DEFAULT_BROWSER_SCAN_UPLOAD_LIMITS } from './browser-scan-routes.js'

/** Atlasmith browser graph attestation, on real PostgreSQL. */
const url = process.env.PG_SCAN_QUEUE_TEST_URL
const suite = url ? test : test.skip
const GRAPH = readFileSync(join(process.cwd(), '../../packages/test-fixtures/esm-reexport/expected/graph.json'), 'utf8')
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const W1: string = randomUUID(), W2: string = randomUUID(), P1: string = randomUUID(), PR: string = randomUUID(), P2: string = randomUUID()
const SCAN: string = randomUUID(), RSCAN: string = randomUUID(), W2SCAN: string = randomUUID()

async function seeded() {
  const admin = new pg.Client({ connectionString: url })
  await admin.connect()
  const name = `browser_attestation_test_${process.pid}_${Math.random().toString(36).slice(2, 8)}`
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
  await pool.query("UPDATE workspaces SET plan = 'pro'")
  const app = Fastify({ logger: false })
  registerApiTokenRoutes(app, db)
  registerBrowserScanRoutes(app, db, { ...DEFAULT_BROWSER_SCAN_UPLOAD_LIMITS, maxPerUser: 100 }, undefined, undefined, undefined, { durable: true })
  const auth = (value: string | null) => (value ? { authorization: `Bearer ${value}` } : {})
  return {
    pool,
    app,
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
    read: (bearer: string | null, path: string) => app.inject({ method: 'GET', url: path, headers: auth(bearer) }),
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


// Test payloads are mutated into invalid shapes.
type AnyGraph = Record<string, any>

function receiptFor(g: unknown) {
  const text = serializeGraph(g as Graph)
  return finalizeReceipt(buildReceiptBody({
    engineVersion: '0.1.0',
    schemaVersion: (g as AnyGraph).schemaVersion,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    options: { include: [], respectGitignore: true, useDefaultIgnores: true, extraIgnorePatterns: [], docSummaries: false, configPath: null, limits: {} },
    architectureConfigHash: 'none',
    inputs: [],
    outputs: [{ name: 'graph.json', sha256: sha256Hex(text), bytes: Buffer.byteLength(text), reproducible: true }]
  }))
}

suite('browser graph attestation: persistence, rejection and RBAC', async () => {
  const h = await seeded()
  try {
    const upload = (payload: unknown, bearer: string | null = 's-u1', project = P1, ws = W1, extra: Record<string, string> = {}) =>
      h.app.inject({
        method: 'POST',
        url: `/api/workspaces/${ws}/scans/browser?project_id=${project}`,
        headers: { ...(bearer ? { authorization: `Bearer ${bearer}` } : {}), 'content-type': 'application/json', ...extra },
        payload: typeof payload === 'string' ? payload : JSON.stringify(payload)
      })
    const rows = async () => (await h.pool.query('SELECT id, graph_json, report_json, receipt_json, project_id FROM workspace_scans ORDER BY created_at, id')).rows

    const g = JSON.parse(GRAPH) as AnyGraph
    g.architecture = {
      config: 'atlasmith.yml',
      modules: [{ name: 'app', paths: ['**'] }],
      unassigned: [],
      findings: [{ from: 'app', to: 'lib', edgeKind: 'imports', file: 'index.ts', line: 1, rule: 'deny-list', provenance: 'EXTRACTED' }],
      summary: { violations: 1, unassignedFiles: 0 }
    }
    const valid = attachQuality(g as unknown as Graph) as unknown as AnyGraph
    const receipt = receiptFor(valid)

    const raw = await upload(GRAPH, 's-u1', P1, W1, { 'x-atlasmith-graph-sha256': sha256Hex(GRAPH), 'idempotency-key': 'raw-1' })
    assert.equal(raw.statusCode, 201, raw.body)
    const replay = await upload(GRAPH, 's-u1', P1, W1, { 'idempotency-key': 'raw-1' })
    assert.equal(replay.statusCode, 201, replay.body)
    assert.equal(replay.json().scan.id, raw.json().scan.id)

    const wrapped = await upload({
      graph: valid, receipt,
      stats: { nodeCount: 6, fileCount: 3, edgeCount: 8 },
      report: { qualityScore: valid.quality.project.score, findings: [] }
    })
    assert.equal(wrapped.statusCode, 201, wrapped.body)
    let saved = await rows()
    assert.equal(saved.length, 2)
    const stored = saved.find(r => r.id === wrapped.json().scan.id)
    assert.deepEqual(stored.graph_json.summary, valid.summary)
    assert.equal(stored.graph_json.architecture.summary.violations, 1)
    assert.equal(stored.graph_json.quality.project.score, valid.quality.project.score)
    assert.deepEqual(stored.receipt_json, receipt)
    assert.ok(Array.isArray(stored.report_json.findings))
    const rawStored = saved.find(r => r.id === raw.json().scan.id)
    assert.deepEqual(rawStored.graph_json, JSON.parse(GRAPH))
    assert.equal(rawStored.receipt_json, null)

    const changed = (mutate: (value: AnyGraph) => void) => {
      const value = structuredClone(valid)
      mutate(value)
      return value
    }
    const rejected: Array<[unknown, string]> = [
      [changed(v => { v.summary.nodes = 5 }), 'GRAPH_INTEGRITY_MISMATCH'],
      [changed(v => { v.summary.edges = 0 }), 'GRAPH_INTEGRITY_MISMATCH'],
      [changed(v => { v.architecture.summary.violations = 0 }), 'GRAPH_INTEGRITY_MISMATCH'],
      [changed(v => { v.quality.project.score = 101 }), 'GRAPH_INTEGRITY_MISMATCH'],
      [changed(v => { v.quality.project.breakdown.find((b: AnyGraph) => b.category === 'cycles').params.count = 3 }), 'GRAPH_INTEGRITY_MISMATCH'],
      [{ graph: valid, report: { qualityScore: 1 } }, 'GRAPH_INTEGRITY_MISMATCH'],
      [{ graph: valid, stats: { hotspotCount: 9 } }, 'GRAPH_INTEGRITY_MISMATCH'],
      [changed(v => { v.schemaVersion = 'bad' }), 'INVALID_GRAPH_ATTESTATION'],
      [changed(v => { v.schemaVersion = '2.0.0' }), 'INVALID_GRAPH_ATTESTATION'],
      [changed(v => { v.nodes = {} }), 'INVALID_GRAPH_ATTESTATION'],
      [changed(v => { v.edges[0].target = 'file:missing.ts' }), 'INVALID_GRAPH_ATTESTATION'],
      [{ graph: valid, receipt: { ...receipt, receiptHash: '0'.repeat(64) } }, 'GRAPH_INTEGRITY_MISMATCH'],
      [{ graph: changed(v => { v.nodes.find((n: AnyGraph) => n.id === 'file:lib.ts').lineCount = 4 }), receipt }, 'GRAPH_INTEGRITY_MISMATCH']
    ]
    for (const [payload, code] of rejected) {
      const res = await upload(payload, 's-u1', P1, W1, { 'idempotency-key': 'rejected-key' })
      assert.equal(res.statusCode, 400, res.body)
      assert.equal(res.json().success, false)
      assert.equal(res.json().code, code, res.body)
    }
    const badHeader = await upload(GRAPH, 's-u1', P1, W1, { 'x-atlasmith-graph-sha256': '0'.repeat(64) })
    assert.equal(badHeader.statusCode, 400, badHeader.body)
    assert.equal(badHeader.json().code, 'GRAPH_INTEGRITY_MISMATCH')
    assert.equal((await rows()).length, 2, 'rejected uploads persist nothing')
    assert.equal((await h.pool.query("SELECT 1 FROM browser_scan_idempotency_keys WHERE idempotency_key = 'rejected-key'")).rowCount, 0)

    assert.equal((await upload(GRAPH, null)).statusCode, 401)
    assert.equal((await upload(GRAPH, 's-u4')).statusCode, 404)
    assert.equal((await upload({ graph: valid }, 's-u3', PR)).statusCode, 404)
    assert.equal((await upload({ graph: valid }, 's-u1', P2)).statusCode, 404)

    const reader = (await h.create('u1', { label: 'Reader', scopes: ['scans:read'] })).json().apiToken
    const writer = (await h.create('u1', { label: 'Writer', scopes: ['scans:write'] })).json().apiToken
    const foreign = (await h.create('u4', { label: 'Foreign', scopes: ['scans:write'] }, W2)).json().apiToken
    assert.equal((await upload({ graph: valid }, reader.token)).statusCode, 403)
    assert.equal((await upload({ graph: valid }, foreign.token)).statusCode, 403)
    assert.equal((await rows()).length, 2)

    const tokenUpload = await upload({ graph: valid }, writer.token)
    assert.equal(tokenUpload.statusCode, 201, tokenUpload.body)
    await h.pool.query("INSERT INTO project_members (project_id, user_id) VALUES ($1, 'u3')", [PR])
    const granted = await upload(GRAPH, 's-u3', PR)
    assert.equal(granted.statusCode, 201, granted.body)
    saved = await rows()
    assert.equal(saved.length, 4)
  } finally {
    await h.close()
  }
})
