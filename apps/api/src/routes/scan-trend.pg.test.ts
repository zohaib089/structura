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

/** Atlasmith GET .../projects/:projectId/scans/trend over HTTP on real PostgreSQL. Runs when PG_SCAN_QUEUE_TEST_URL is set. */
const url = process.env.PG_SCAN_QUEUE_TEST_URL
const suite = url ? test : test.skip
const GRAPH_TEXT = readFileSync(join(process.cwd(), '../../packages/test-fixtures/esm-reexport/expected/graph.json'), 'utf8')
const GRAPH = JSON.parse(GRAPH_TEXT) as { nodes: Array<{ kind: string }>; edges: unknown[] }
const FILES = GRAPH.nodes.filter(n => n.kind === 'file').length
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const W1 = randomUUID(), W2 = randomUUID(), P1 = randomUUID(), P2 = randomUUID(), PX = randomUUID(), PR = randomUUID(), PE = randomUUID()
const f = (rule: string, severity: string, section = 'graph') => ({ id: rule, section, severity, file: 'a.ts', message: rule, rule, provenance: 'INFERRED' })
const REPORT = { schemaVersion: '1', findings: [f('import-cycle', 'high'), f('unused-file', 'medium'), f('unused-export', 'low'), f('x', 'critical', 'cycles')] }

async function harness() {
  const admin = new pg.Client({ connectionString: url })
  await admin.connect()
  const name = `scan_trend_test_${process.pid}_${Math.random().toString(36).slice(2, 8)}`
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
  await pool.query(`INSERT INTO workspaces (id, name, created_by) VALUES ($1, 'W1', 'u1'), ($2, 'W2', 'u1')`, [W1, W2])
  await pool.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, 'u1', 'owner'), ($2, 'u1', 'owner')`, [W1, W2])
  await pool.query(`INSERT INTO projects (id, workspace_id, name, created_by) VALUES ($1, $2, 'P1', 'u1'), ($3, $2, 'P2', 'u1'), ($4, $5, 'PX', 'u1')`, [P1, W1, P2, PX, W2])
  const ids: string[] = []
  // 25 succeeded scans in P1, one per minute; even ones carry a report.
  for (let i = 0; i < 25; i++) {
    const id = randomUUID()
    ids.push(id)
    await pool.query(
      `INSERT INTO workspace_scans (id, workspace_id, requested_by, source, project_id, status, graph_json, report_json, created_at, started_at, finished_at)
       VALUES ($1, $2, 'u1', 'browser', $3, 'succeeded', $4::jsonb, $5::jsonb, NOW() - ($6 * INTERVAL '1 minute'), NOW(), NOW())`,
      [id, W1, P1, GRAPH_TEXT, i % 2 === 0 ? JSON.stringify(REPORT) : null, 100 - i]
    )
    if (i === 24) await pool.query(`UPDATE workspace_scans SET source = 'git', source_url = 'https://github.com/a/b', source_branch = 'release/1.2' WHERE id = $1`, [id])
  }
  // Newer non-completed scans must be ignored; other project/workspace scans must not leak.
  for (const status of ['queued', 'running', 'failed']) {
    await pool.query(
      `INSERT INTO workspace_scans (id, workspace_id, requested_by, source, project_id, status, created_at) VALUES ($1, $2, 'u1', 'browser', $3, $4, NOW())`,
      [randomUUID(), W1, P1, status]
    )
  }
  await pool.query(`INSERT INTO workspace_scans (id, workspace_id, requested_by, source, project_id, status, graph_json) VALUES ($1, $2, 'u1', 'browser', $3, 'succeeded', $4::jsonb)`, [randomUUID(), W1, P2, GRAPH_TEXT])
  await pool.query(`INSERT INTO workspace_scans (id, workspace_id, requested_by, source, project_id, status, graph_json) VALUES ($1, $2, 'u1', 'browser', $3, 'succeeded', $4::jsonb)`, [randomUUID(), W2, PX, GRAPH_TEXT])
  await pool.query(`INSERT INTO users (id, full_name, email, company, password, verified) VALUES ('u2', 'U2', 'u2@example.test', 'C', 'x', true)`)
  await pool.query(`INSERT INTO auth_sessions (token_hash, user_id, expires_at) VALUES ($1, 'u2', NOW() + INTERVAL '1 day')`, [hash('s2')])
  await pool.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, 'u2', 'member')`, [W1])
  await pool.query(`INSERT INTO projects (id, workspace_id, name, created_by, access_restricted) VALUES ($1, $2, 'Restricted', 'u1', true), ($3, $2, 'Empty', 'u1', false)`, [PR, W1, PE])
  await pool.query(`INSERT INTO workspace_scans (id, workspace_id, requested_by, source, project_id, status, graph_json) VALUES ($1, $2, 'u1', 'browser', $3, 'succeeded', $4::jsonb)`, [randomUUID(), W1, PR, GRAPH_TEXT])
  await pool.query(`INSERT INTO workspace_scans (id, workspace_id, requested_by, source, project_id, status) VALUES ($1, $2, 'u1', 'browser', $3, 'succeeded')`, [randomUUID(), W1, PE])
  const app = Fastify({ logger: false })
  registerWorkspaceScanRoutes(app, db)
  const get = (ws: string, project: string, qs = '', auth = true) => app.inject({
    method: 'GET', url: `/api/workspaces/${ws}/projects/${project}/scans/trend${qs}`,
    headers: auth ? { authorization: 'Bearer s1' } : {}
  })
  const latest = (ws: string, project: string, session: string | null = 's1') => app.inject({
    method: 'GET', url: `/api/workspaces/${ws}/projects/${project}/scans/latest`,
    headers: session ? { authorization: `Bearer ${session}` } : {}
  })
  return {
    ids, get, latest,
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

suite('scan trend: ordering, limits, report counts, validation and isolation', async () => {
  const h = await harness()
  try {
    const def = await h.get(W1, P1)
    assert.equal(def.statusCode, 200, def.body)
    const points = def.json().points as Array<Record<string, unknown>>
    assert.equal(def.json().projectId, P1)
    assert.deepEqual(points.map(p => p.scanId), h.ids.slice(5), 'default 20 most recent succeeded, oldest -> newest')
    assert.ok(!('graph_json' in points[0]) && !('report_json' in points[0]))

    const three = (await h.get(W1, P1, '?limit=3')).json().points as Array<Record<string, unknown>>
    assert.deepEqual(three.map(p => p.scanId), h.ids.slice(22))
    const withReport = three.find(p => p.scanId === h.ids[22])!
    assert.deepEqual(withReport, {
      scanId: h.ids[22], createdAt: withReport.createdAt, source: 'browser', fileCount: FILES, edgeCount: GRAPH.edges.length,
      hasReport: true, cycleCount: 2, findingCounts: { total: 4, critical: 1, high: 1, medium: 1, low: 1, info: 0 }
    })
    const noReport = three.find(p => p.scanId === h.ids[23])!
    assert.equal(noReport.hasReport, false)
    assert.equal(noReport.cycleCount, null)
    assert.equal(noReport.findingCounts, null)
    assert.equal((await h.get(W1, P1, '?limit=50')).json().points.length, 25)

    for (const qs of ['?limit=0', '?limit=-1', '?limit=51', '?limit=abc']) assert.equal((await h.get(W1, P1, qs)).statusCode, 400, qs)
    assert.equal((await h.get('nope', P1)).statusCode, 400)
    assert.equal((await h.get(W1, 'nope')).statusCode, 400)
    assert.equal((await h.get(W1, P1, '', false)).statusCode, 401)

    assert.equal((await h.get(W1, PX)).statusCode, 404, 'project from another workspace')
    assert.equal((await h.get(randomUUID(), P1)).statusCode, 404)
    assert.equal((await h.get(W1, randomUUID())).statusCode, 404)
    const p2 = await h.get(W1, P2)
    assert.equal(p2.json().points.length, 1, 'other project scans do not leak')
  } finally {
    await h.close()
  }
})

suite('latest scan: newest succeeded summary with branch, 404 when none, validation and isolation', async () => {
  const h = await harness()
  try {
    const res = await h.latest(W1, P1)
    assert.equal(res.statusCode, 200, res.body)
    const { projectId, scan } = res.json()
    assert.equal(projectId, P1)
    assert.deepEqual(scan, {
      scanId: h.ids[24], createdAt: scan.createdAt, source: 'git', branch: 'release/1.2', commitSha: null,
      fileCount: FILES, edgeCount: GRAPH.edges.length, hasReport: true, cycleCount: 2,
      findingCounts: { total: 4, critical: 1, high: 1, medium: 1, low: 1, info: 0 }
    }, 'newer queued/running/failed scans are ignored')
    assert.ok(!('graph_json' in scan) && !('report_json' in scan))

    assert.equal((await h.latest(W1, PE)).statusCode, 404, 'no succeeded scan with graph_json')
    assert.equal((await h.latest('nope', P1)).statusCode, 400)
    assert.equal((await h.latest(W1, 'nope')).statusCode, 400)
    assert.equal((await h.latest(W1, P1, null)).statusCode, 401)
    assert.equal((await h.latest(W1, PX)).statusCode, 404, 'project from another workspace')
    assert.equal((await h.latest(W1, randomUUID())).statusCode, 404)
    assert.equal((await h.latest(W1, PR, 's2')).statusCode, 404, 'restricted project for unlisted member')
    assert.equal((await h.latest(W1, PR, 's1')).statusCode, 200, 'owner sees restricted project')
  } finally {
    await h.close()
  }
})
