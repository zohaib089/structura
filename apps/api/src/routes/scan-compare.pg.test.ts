import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import Fastify from 'fastify'
import pg from 'pg'
import { applyMigrations } from '../db/migrations.js'
import type { WorkspaceDatabase, WorkspaceQuery } from '../db/types.js'
import { registerWorkspaceScanRoutes } from './scan-routes.js'

/** Atlasmith GET .../projects/:projectId/scans/compare over HTTP on real PostgreSQL. Runs when PG_SCAN_QUEUE_TEST_URL is set. */
const url = process.env.PG_SCAN_QUEUE_TEST_URL
const suite = url ? test : test.skip
const GRAPH = JSON.parse(readFileSync(join(process.cwd(), '../../packages/test-fixtures/esm-reexport/expected/graph.json'), 'utf8')) as {
  nodes: Array<Record<string, unknown>>; edges: Array<Record<string, unknown>>
}
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const W1 = randomUUID(), W2 = randomUUID(), P1 = randomUUID(), P2 = randomUUID(), PX = randomUUID()
const BASE = randomUUID(), HEAD = randomUUID(), NOREPORT = randomUUID(), OTHER_PROJECT = randomUUID(), OTHER_WS = randomUUID()

const headGraph = () => {
  const g = structuredClone(GRAPH)
  g.nodes.push({ id: 'file:added.ts', kind: 'file', path: 'added.ts', label: 'added.ts' })
  return g
}
const report = (findings: unknown[]) => ({ schemaVersion: '1', findings })
const f = (rule: string, severity: string, file: string) => ({ id: rule + file, section: 'graph', severity, file, message: rule, rule, provenance: 'INFERRED' })

async function harness() {
  const admin = new pg.Client({ connectionString: url })
  await admin.connect()
  const name = `scan_compare_test_${process.pid}_${Math.random().toString(36).slice(2, 8)}`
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
  await pool.query(`INSERT INTO users (id, full_name, email, company, password, verified) VALUES ('u1', 'U', 'u1@example.test', 'C', 'x', true)`)
  await pool.query(`INSERT INTO auth_sessions (token_hash, user_id, expires_at) VALUES ($1, 'u1', NOW() + INTERVAL '1 day')`, [hash('s1')])
  await pool.query(`INSERT INTO workspaces (id, name, created_by, plan) VALUES ($1, 'W1', 'u1', 'pro'), ($2, 'W2', 'u1', 'pro')`, [W1, W2])
  await pool.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, 'u1', 'owner'), ($2, 'u1', 'owner')`, [W1, W2])
  await pool.query(`INSERT INTO projects (id, workspace_id, name, created_by) VALUES ($1, $2, 'P1', 'u1'), ($3, $2, 'P2', 'u1'), ($4, $5, 'PX', 'u1')`, [P1, W1, P2, PX, W2])
  const scan = (id: string, ws: string, project: string, graph: unknown, rep: unknown) => pool.query(
    `INSERT INTO workspace_scans (id, workspace_id, requested_by, source, project_id, status, graph_json, report_json, started_at, finished_at)
     VALUES ($1, $2, 'u1', 'browser', $3, 'succeeded', $4::jsonb, $5::jsonb, NOW(), NOW())`,
    [id, ws, project, JSON.stringify(graph), rep ? JSON.stringify(rep) : null]
  )
  await scan(BASE, W1, P1, GRAPH, report([f('import-cycle', 'high', 'a.ts'), f('unused-export', 'low', 'b.ts')]))
  await scan(HEAD, W1, P1, headGraph(), report([f('import-cycle', 'high', 'a.ts'), f('unused-file', 'medium', 'added.ts')]))
  await scan(NOREPORT, W1, P1, GRAPH, null)
  await scan(OTHER_PROJECT, W1, P2, GRAPH, null)
  await scan(OTHER_WS, W2, PX, GRAPH, null)
  const app = Fastify({ logger: false })
  registerWorkspaceScanRoutes(app, db)
  const get = (ws: string, project: string, qs: string) =>
    app.inject({ method: 'GET', url: `/api/workspaces/${ws}/projects/${project}/scans/compare${qs}`, headers: { authorization: 'Bearer s1' } })
  return {
    pool, get,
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

suite('scan compare: happy paths, 400/404 scoping, and archDiff plan gate', async () => {
  const h = await harness()
  try {
    const ok = await h.get(W1, P1, `?base=${BASE}&head=${HEAD}`)
    assert.equal(ok.statusCode, 200, ok.body)
    const body = ok.json()
    assert.equal(body.projectId, P1)
    assert.deepEqual(body.compare.graph.addedFiles, { items: ['added.ts'], total: 1, truncated: false })
    assert.equal(body.compare.graph.nodes.delta, 1)
    assert.deepEqual(body.compare.report.newFindings.items.map((x: { rule: string }) => x.rule), ['unused-file'])
    assert.deepEqual(body.compare.report.resolvedFindings.items.map((x: { rule: string }) => x.rule), ['unused-export'])
    assert.deepEqual(body.compare.report.cycles, { base: 1, head: 1, delta: 0 })

    const partial = await h.get(W1, P1, `?base=${BASE}&head=${NOREPORT}`)
    assert.equal(partial.statusCode, 200)
    assert.equal(partial.json().compare.report.head, false)
    assert.equal(partial.json().compare.report.newFindings, null)

    const defaults = await h.get(W1, P1, '')
    assert.equal(defaults.statusCode, 200, defaults.body)
    for (const qs of [`?base=${BASE}`, `?head=${HEAD}`, `?base=nope&head=${HEAD}`, `?base=${BASE}&head=${HEAD}x`]) {
      assert.equal((await h.get(W1, P1, qs)).statusCode, 400, qs)
    }
    assert.equal((await h.get('not-a-uuid', P1, `?base=${BASE}&head=${HEAD}`)).statusCode, 400)
    assert.equal((await h.get(W1, 'nope', `?base=${BASE}&head=${HEAD}`)).statusCode, 400)

    assert.equal((await h.get(W1, P1, `?base=${BASE}&head=${randomUUID()}`)).statusCode, 404)
    assert.equal((await h.get(W1, P1, `?base=${BASE}&head=${OTHER_PROJECT}`)).statusCode, 404)
    assert.equal((await h.get(W1, P1, `?base=${BASE}&head=${OTHER_WS}`)).statusCode, 404)
    assert.equal((await h.get(W1, PX, `?base=${BASE}&head=${HEAD}`)).statusCode, 404)
    assert.equal((await h.get(randomUUID(), P1, `?base=${BASE}&head=${HEAD}`)).statusCode, 404)

    await h.pool.query(`UPDATE workspaces SET plan = 'free' WHERE id = $1`, [W1])
    const gated = await h.get(W1, P1, `?base=${BASE}&head=${HEAD}`)
    assert.equal(gated.statusCode, 403)
    assert.equal(gated.json().code, 'PLAN_UPGRADE_REQUIRED')
    await h.pool.query(`UPDATE workspaces SET plan = 'team' WHERE id = $1`, [W1])
    assert.equal((await h.get(W1, P1, `?base=${BASE}&head=${HEAD}`)).statusCode, 200)
  } finally {
    await h.close()
  }
})
