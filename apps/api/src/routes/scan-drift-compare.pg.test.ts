import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import pg from 'pg'
import { applyMigrations } from '../db/migrations.js'
import type { WorkspaceDatabase, WorkspaceQuery } from '../db/types.js'
import { registerWorkspaceScanRoutes } from './scan-routes.js'
import { registerApiTokenRoutes } from './api-token-routes.js'
import { stopScanQueuePolling } from '../workers/scan-worker.js'

/** Atlasmith project scan drift comparison, on real PostgreSQL. */
const url = process.env.PG_SCAN_QUEUE_TEST_URL
const suite = url ? test : test.skip
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const W1: string = randomUUID(), W2: string = randomUUID(), P1: string = randomUUID(), PR: string = randomUUID(), P2: string = randomUUID()

async function seeded() {
  const admin = new pg.Client({ connectionString: url })
  await admin.connect()
  const name = `scan_drift_compare_test_${process.pid}_${Math.random().toString(36).slice(2, 8)}`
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
  await pool.query(`INSERT INTO workspaces (id, name, created_by, plan) VALUES ($1, 'W1', 'u1', 'pro'), ($2, 'W2', 'u4', 'pro')`, [W1, W2])
  await pool.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, 'u1', 'owner'), ($1, 'u2', 'admin'), ($1, 'u3', 'member'), ($2, 'u4', 'owner')`, [W1, W2])
  await pool.query(`INSERT INTO projects (id, workspace_id, name, created_by) VALUES ($1, $2, 'P1', 'u1'), ($3, $4, 'P2', 'u4')`, [P1, W1, P2, W2])
  await pool.query(`INSERT INTO projects (id, workspace_id, name, created_by, access_restricted) VALUES ($1, $2, 'Hidden', 'u1', true)`, [PR, W1])
  const app = Fastify({ logger: false })
  registerWorkspaceScanRoutes(app, db)
  registerApiTokenRoutes(app, db)
  const auth = (value: string | null) => (value ? { authorization: `Bearer ${value}` } : {})
  return {
    pool,
    call: (bearer: string | null, path: string, method: 'GET' | 'POST' = 'GET', payload?: unknown) =>
      app.inject({ method, url: path, headers: auth(bearer), ...(payload !== undefined ? { payload: payload as object } : {}) }),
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

interface Spec {
  rules?: Array<[string, string, string]>
  cycles?: string[][]
  hotspots?: number
  score?: number | null
  extraNodes?: number
  noReport?: boolean
}

function data(spec: Spec = {}) {
  const rules = spec.rules ?? []
  const cycles = spec.cycles ?? []
  const names = [...new Set(['a', 'b', 'c', 'd', 'e', 'f', ...cycles.flat()])]
  for (let i = 0; i < (spec.extraNodes ?? 0); i++) names.push(`extra${i}`)
  const edges: Array<Record<string, unknown>> = []
  for (const cycle of cycles) {
    for (let i = 0; i < cycle.length; i++) {
      edges.push({ source: `file:${cycle[i]}`, target: `file:${cycle[(i + 1) % cycle.length]}`, type: 'imports' })
    }
  }
  const graph: Record<string, unknown> = {
    nodes: names.map(n => ({ id: `file:${n}`, kind: 'file', path: n })),
    edges,
    architecture: {
      config: 'atlasmith.yml',
      modules: [],
      unassigned: [],
      findings: rules.map(([rule, from, to]) => ({ rule, from, to, edgeKind: 'imports', file: 'a', line: 1, provenance: 'EXTRACTED' })),
      summary: { violations: rules.length, unassignedFiles: 0 }
    },
    hotspots: Array.from({ length: spec.hotspots ?? 0 }, (_, i) => ({ path: `hot${i}`, score: 90, why: 'hot' }))
  }
  if (spec.score !== null) graph.quality = { project: { score: spec.score ?? 80, grade: 'B', breakdown: [] } }
  const report = spec.noReport ? null : {
    schemaVersion: '1.3.0',
    history: null,
    findings: cycles.map(c => ({
      id: c.join('-'), section: 'badPractices', severity: 'medium', file: c[0],
      rule: 'graph/import-cycle', message: `Import cycle: ${[...c, c[0]].join(' → ')}`, provenance: 'INFERRED'
    }))
  }
  return { graph, report }
}

suite('scan drift compare: defaults, explicit scans, trends, isolation and auth', async () => {
  const h = await seeded()
  try {
    let n = 0
    const add = async (spec: Spec = {}, status = 'succeeded', project = P1, ws = W1) => {
      const id = randomUUID()
      const at = new Date(Date.UTC(2026, 0, 1, 0, ++n)).toISOString()
      const { graph, report } = data(spec)
      await h.pool.query(
        `INSERT INTO workspace_scans (id, workspace_id, requested_by, source, project_id, status, graph_json, report_json, created_at)
         VALUES ($1, $2, 'u1', 'browser', $3, $4, $5::jsonb, $6::jsonb, $7)`,
        [id, ws, project, status, JSON.stringify(graph), report ? JSON.stringify(report) : null, at]
      )
      return { id, at }
    }
    const path = (qs = '', project = P1, ws = W1) => `/api/workspaces/${ws}/projects/${project}/scans/compare${qs}`
    const get = async (qs = '', bearer = 's-u1', project = P1) => {
      const res = await h.call(bearer, path(qs, project))
      assert.equal(res.statusCode, 200, res.body)
      return res.json()
    }

    const empty = await h.call('s-u1', path())
    assert.equal(empty.statusCode, 409, empty.body)
    assert.equal(empty.json().code, 'INSUFFICIENT_SCANS')

    const firstSpec: Spec = {
      rules: [['deny-list', 'web', 'db'], ['allow-list', 'api', 'ui']],
      cycles: [['a', 'b'], ['d', 'e']],
      hotspots: 1,
      score: 70
    }
    const first = await add(firstSpec)
    await add({}, 'failed')
    const one = await h.call('s-u1', path())
    assert.equal(one.statusCode, 409, one.body)
    assert.equal(one.json().code, 'INSUFFICIENT_SCANS')

    const worseSpec: Spec = {
      rules: [['deny-list', 'web', 'db'], ['deny-undeclared', 'ui', 'db'], ['allow-list', 'ui', 'api']],
      cycles: [['b', 'a'], ['c', 'f']],
      hotspots: 2,
      score: 60.5,
      extraNodes: 1
    }
    const worse = await add(worseSpec)
    const failed = await add({}, 'failed')
    const queued = await add({}, 'queued')
    const running = await add({}, 'running')

    const regressed = await get()
    assert.deepEqual(regressed.base, {
      scanId: first.id, createdAt: first.at, ruleBreaks: 2, circularLinks: 2, hotspots: 1,
      qualityScore: 70, nodeCount: 6, edgeCount: 4
    })
    assert.deepEqual(regressed.head, {
      scanId: worse.id, createdAt: worse.at, ruleBreaks: 3, circularLinks: 2, hotspots: 2,
      qualityScore: 60.5, nodeCount: 7, edgeCount: 4
    })
    assert.deepEqual(regressed.delta, { ruleBreaks: 1, circularLinks: 0, hotspots: 1, qualityScore: -9.5, nodeCount: 1, edgeCount: 0 })
    assert.equal(regressed.trend, 'regressed')
    assert.deepEqual(regressed.newRuleBreaks.map((r: { rule: string; source: string; target: string }) => [r.rule, r.source, r.target]),
      [['allow-list', 'ui', 'api'], ['deny-undeclared', 'ui', 'db']])
    assert.deepEqual(regressed.resolvedRuleBreaks, [{
      key: JSON.stringify(['allow-list', 'api', 'ui']), rule: 'allow-list', source: 'api', target: 'ui', message: 'api -> ui (allow-list)'
    }])
    assert.deepEqual(regressed.newCycles, [{ key: JSON.stringify(['c', 'f']), nodes: ['c', 'f'] }])
    assert.deepEqual(regressed.resolvedCycles, [{ key: JSON.stringify(['d', 'e']), nodes: ['d', 'e'] }])
    assert.equal(regressed.compare.graph.nodes.delta, 1, 'existing compare payload is preserved')

    const better = await add({ ...firstSpec, rules: [], cycles: [['e', 'd']], score: 90 })
    const improved = await get()
    assert.deepEqual([improved.base.scanId, improved.head.scanId, improved.trend], [worse.id, better.id, 'improved'])
    assert.equal(improved.delta.ruleBreaks, -3)
    assert.equal(improved.resolvedRuleBreaks.length, 3)

    const same = await add({ ...firstSpec, rules: [], cycles: [['d', 'e']], score: 90 })
    const unchanged = await get()
    assert.deepEqual([unchanged.base.scanId, unchanged.head.scanId, unchanged.trend], [better.id, same.id, 'unchanged'])
    assert.deepEqual([unchanged.newRuleBreaks, unchanged.resolvedRuleBreaks, unchanged.newCycles, unchanged.resolvedCycles], [[], [], [], []])

    const explicit = await get(`?base=${first.id}&head=${same.id}`)
    assert.deepEqual([explicit.base.scanId, explicit.head.scanId, explicit.trend], [first.id, same.id, 'improved'])
    const reverse = await get(`?base=${same.id}&head=${first.id}`)
    assert.equal(reverse.trend, 'regressed')

    // Without reports, cycles are derived from the stored graph.
    const noReport = await add({ cycles: [['c', 'd']], score: null, noReport: true })
    const fallback = await get()
    assert.equal(fallback.head.scanId, noReport.id)
    assert.equal(fallback.head.qualityScore, null)
    assert.equal(fallback.delta.qualityScore, null)
    assert.deepEqual(fallback.newCycles, [{ key: JSON.stringify(['c', 'd']), nodes: ['c', 'd'] }])
    assert.deepEqual(fallback.resolvedCycles, [{ key: JSON.stringify(['d', 'e']), nodes: ['d', 'e'] }])

    for (const qs of [`?base=${first.id}`, `?head=${same.id}`, `?base=nope&head=${same.id}`, `?base=${first.id}&head=nope`, '?base=&head=']) {
      assert.equal((await h.call('s-u1', path(qs))).statusCode, 400, qs)
    }

    const otherProject = await add({}, 'succeeded', PR)
    await add({}, 'succeeded', PR)
    const otherWs = await add({}, 'succeeded', P2, W2)
    for (const id of [otherProject.id, otherWs.id, failed.id, queued.id, running.id, randomUUID()]) {
      for (const qs of [`?base=${id}&head=${first.id}`, `?base=${first.id}&head=${id}`]) {
        const res = await h.call('s-u1', path(qs))
        assert.equal(res.statusCode, 404, res.body)
        assert.deepEqual(res.json(), { success: false, message: 'Scan not found.' })
      }
    }

    assert.equal((await h.call(null, path())).statusCode, 401)
    assert.equal((await h.call('s-u4', path())).statusCode, 404)
    assert.equal((await h.call('s-u1', path('', P2))).statusCode, 404)
    assert.equal((await h.call('s-u3', path('', PR))).statusCode, 404)
    await get('', 's-u1', PR)
    await get('', 's-u2', PR)
    await h.pool.query(`INSERT INTO project_members (project_id, user_id) VALUES ($1, 'u3')`, [PR])
    await get('', 's-u3', PR)
    await h.pool.query(`DELETE FROM project_members WHERE project_id = $1 AND user_id = 'u3'`, [PR])

    const token = async (scopes: string[], ws = W1) => {
      const res = await h.call(ws === W1 ? 's-u1' : 's-u4', `/api/workspaces/${ws}/api-tokens`, 'POST', { label: 'CI', scopes })
      assert.equal(res.statusCode, 201, res.body)
      return res.json().apiToken as { id: string; token: string }
    }
    const reader = await token(['scans:read'])
    const writer = await token(['scans:write'])
    const foreign = await token(['scans:read'], W2)
    assert.deepEqual(await get('', reader.token), fallback)
    await get('', reader.token, PR)
    assert.equal((await h.call(writer.token, path())).statusCode, 403)
    assert.equal((await h.call(foreign.token, path())).statusCode, 403)
    await h.pool.query('UPDATE workspace_api_tokens SET revoked_at = NOW() WHERE id = $1', [reader.id])
    assert.equal((await h.call(reader.token, path())).statusCode, 401)
  } finally {
    await h.close()
  }
})
