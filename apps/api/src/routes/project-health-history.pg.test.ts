import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import pg from 'pg'
import { applyMigrations } from '../db/migrations.js'
import type { WorkspaceDatabase, WorkspaceQuery } from '../db/types.js'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { registerHealthRoutes } from './health-routes.js'
import { registerApiTokenRoutes } from './api-token-routes.js'
import { PROJECT_NOT_FOUND } from '../services/project-ownership.js'
import { hashApiToken } from '../services/workspace-api-tokens.js'

/** Atlasmith project architecture health history, on real PostgreSQL. */
const url = process.env.PG_SCAN_QUEUE_TEST_URL
const suite = url ? test : test.skip
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const W1: string = randomUUID(), W2: string = randomUUID(), P1: string = randomUUID(), PR: string = randomUUID(), P2: string = randomUUID()

async function seeded() {
  const admin = new pg.Client({ connectionString: url })
  await admin.connect()
  const name = `project_health_history_test_${process.pid}_${Math.random().toString(36).slice(2, 8)}`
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
  const app = Fastify({ logger: false })
  registerHealthRoutes(app, db)
  registerApiTokenRoutes(app, db)
  const auth = (value: string | null) => (value ? { authorization: `Bearer ${value}` } : {})
  return {
    pool,
    call: (bearer: string | null, path: string, method: 'GET' | 'POST' = 'GET', payload?: unknown) =>
      app.inject({ method, url: path, headers: auth(bearer), ...(payload !== undefined ? { payload: payload as object } : {}) }),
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

const GRAPH = JSON.parse(readFileSync(join(process.cwd(), '../../packages/test-fixtures/esm-reexport/expected/graph.json'), 'utf8'))

function graph(options: { violations?: number; score?: number; hotspots?: number } = {}) {
  const g = structuredClone(GRAPH)
  g.architecture = {
    config: 'atlasmith.yml',
    modules: [{ name: 'app', paths: ['**'] }],
    unassigned: [],
    summary: { violations: options.violations ?? 0, unassignedFiles: 0 }
  }
  g.hotspots = Array.from({ length: options.hotspots ?? 0 }, (_, i) => ({ path: `src/hot${i}.ts`, score: 90, why: 'Used by many files' }))
  g.hotspots.push({ path: 'src/normal.ts', score: 40, why: 'Normal file' })
  if (options.score === undefined) delete g.quality
  else {
    g.quality.project.score = options.score
    for (const b of g.quality.project.breakdown) if (b.category === 'cycles') b.params = { count: 0 }
  }
  return g
}

const finding = (rule: string, section: string) => ({ id: rule, section, severity: 'medium', file: 'src/a.ts', message: rule, rule, provenance: 'INFERRED' })

type Harness = Awaited<ReturnType<typeof seeded>>
type Options = { violations?: number; score?: number; hotspots?: number; cycles?: boolean }

function adder(h: Harness) {
  let n = 0
  return async (project: string | null, options: Options = {}, extra: { status?: string; ws?: string; branch?: string; at?: string; id?: string } = {}) => {
    const id = extra.id ?? randomUUID()
    const at = extra.at ?? new Date(Date.UTC(2026, 0, 1, 0, ++n)).toISOString()
    const g = graph(options)
    const report = { findings: options.cycles ? [finding('graph/import-cycle', 'badPractices')] : [] }
    const git = extra.branch !== undefined
    await h.pool.query(
      `INSERT INTO workspace_scans (id, workspace_id, requested_by, source, source_url, source_branch, upload_payload, project_id, status, graph_json, report_json, created_at)
       VALUES ($1, $2, 'u1', $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11)`,
      [id, extra.ws ?? W1, git ? 'git' : 'upload', git ? 'https://example.test/repo.git' : null, extra.branch ?? null,
        git ? null : 'x', project, extra.status ?? 'succeeded', JSON.stringify(g), JSON.stringify(report), at]
    )
    return { id, at }
  }
}

const pathFor = (ws = W1, project = P1, query = '') => `/api/workspaces/${ws}/projects/${project}/health-history${query}`

async function get(h: Harness, query = '', project = P1, bearer = 's-u1') {
  const res = await h.call(bearer, pathFor(W1, project, query))
  assert.equal(res.statusCode, 200, res.body)
  return res.json()
}

const ids = (body: { points: Array<{ scanId: string }> }) => body.points.map(p => p.scanId)

suite('project health history: empty and single-scan projects', async () => {
  const h = await seeded()
  try {
    const add = adder(h)
    await add(P1, {}, { status: 'failed' })
    assert.deepEqual(await get(h), { success: true, projectId: P1, points: [], direction: 'insufficient_data' })
    const one = await add(P1, { violations: 2, score: 60, hotspots: 1, cycles: true }, { branch: 'main' })
    assert.deepEqual(await get(h), {
      success: true, projectId: P1, direction: 'insufficient_data',
      points: [{
        scanId: one.id, createdAt: one.at, branch: 'main', commitSha: null,
        ruleBreaks: 2, circularLinks: 1, hotspots: 1, qualityScore: 60, healthStatus: 'critical'
      }]
    })
  } finally {
    await h.close()
  }
})

suite('project health history: chronological windows, limits and direction', async () => {
  const h = await seeded()
  try {
    const add = adder(h)
    const scans: Array<{ id: string; at: string }> = []
    for (let i = 0; i < 32; i++) scans.push(await add(P1, { violations: 32 - i, score: 50 }))
    for (const status of ['failed', 'queued', 'running', 'cancelled']) {
      await add(P1, { violations: 100 }, { status })
    }
    await add(PR, { violations: 100 })
    await add(null, { violations: 100 })
    // A mismatched workspace must never leak into this project's history.
    await add(P1, { violations: 100 }, { ws: W2 })

    const all = scans.map(s => s.id)
    const defaults = await get(h)
    assert.deepEqual(ids(defaults), all.slice(-10))
    assert.equal(defaults.direction, 'improving')
    assert.equal(defaults.points[0].branch, null)
    assert.equal(defaults.points[0].commitSha, null)
    assert.deepEqual(ids(await get(h, '?limit=1')), all.slice(-1))
    assert.equal((await get(h, '?limit=1')).direction, 'insufficient_data')
    assert.deepEqual(ids(await get(h, '?limit=3')), all.slice(-3))
    assert.deepEqual(ids(await get(h, '?limit=30')), all.slice(-30))

    for (const bad of ['0', '31', 'abc', '-1', '1.5', '', '1e1', 'Infinity', '2&limit=3']) {
      const res = await h.call('s-u1', pathFor(W1, P1, `?limit=${bad}`))
      assert.equal(res.statusCode, 400, `${bad}: ${res.body}`)
      assert.equal(res.json().code, 'INVALID_LIMIT')
    }

    await h.pool.query('DELETE FROM workspace_scans WHERE project_id = $1', [P1])
    const low = '00000000-0000-4000-8000-000000000001'
    const high = 'ffffffff-ffff-4fff-8fff-ffffffffffff'
    const tied = '2025-12-01T00:00:00.000Z'
    await add(P1, { score: 90 }, { at: tied, id: high })
    await add(P1, { score: 90 }, { at: tied, id: low })
    const stable = await get(h)
    assert.deepEqual(ids(stable), [low, high])
    assert.equal(stable.direction, 'stable')
    assert.deepEqual(ids(await get(h, '?limit=1')), [high])

    await add(P1, { hotspots: 1, score: 90 })
    const worse = await get(h)
    assert.equal(worse.direction, 'worsening')
    assert.equal(worse.points[2].healthStatus, 'attention')
    assert.equal(worse.points[0].healthStatus, 'healthy')

    await add(P1, { score: 95 })
    // Direction compares only the oldest and newest points of the selected window.
    assert.equal((await get(h, '?limit=2')).direction, 'improving')
    assert.equal((await get(h, '?limit=3')).direction, 'improving')

    await h.pool.query('DELETE FROM workspace_scans WHERE project_id = $1', [P1])
    await add(P1, { violations: 1 })
    await add(P1, { violations: 1 })
    assert.equal((await get(h)).direction, 'stable')
    await add(P1, { violations: 3, score: 100 })
    assert.equal((await get(h)).direction, 'worsening')
  } finally {
    await h.close()
  }
})

suite('project health history: session and token authorization and isolation', async () => {
  const h = await seeded()
  try {
    const add = adder(h)
    const hidden = await add(PR, { violations: 1 })
    const foreignScan = await add(P2, {}, { ws: W2 })
    const path = pathFor()

    assert.equal((await h.call(null, path)).statusCode, 401)
    assert.equal((await h.call('invalid-session', path)).statusCode, 401)
    for (const bad of [pathFor('nope', P1), pathFor(W1, 'nope')]) {
      const res = await h.call('s-u1', bad)
      assert.equal(res.statusCode, 400, res.body)
      assert.equal(res.json().code, 'INVALID_ID')
    }
    assert.equal((await h.call('s-u4', path)).statusCode, 404)
    assert.equal((await h.call('s-u1', pathFor(randomUUID(), P1))).statusCode, 404)

    const notFound = async (bearer: string, ws: string, project: string) => {
      const res = await h.call(bearer, pathFor(ws, project))
      assert.equal(res.statusCode, 404, res.body)
      assert.deepEqual(res.json(), PROJECT_NOT_FOUND)
    }
    await notFound('s-u1', W1, randomUUID())
    await notFound('s-u1', W1, P2)
    await notFound('s-u4', W2, P1)
    assert.deepEqual(ids((await h.call('s-u4', pathFor(W2, P2))).json()), [foreignScan.id])

    await notFound('s-u3', W1, PR)
    assert.deepEqual(ids(await get(h, '', PR, 's-u1')), [hidden.id])
    assert.deepEqual(ids(await get(h, '', PR, 's-u2')), [hidden.id])
    await h.pool.query(`INSERT INTO project_members (project_id, user_id) VALUES ($1, 'u3')`, [PR])
    assert.deepEqual(ids(await get(h, '', PR, 's-u3')), [hidden.id])

    const createToken = async (scopes: string[], ws = W1) => {
      const res = await h.call(ws === W1 ? 's-u1' : 's-u4', `/api/workspaces/${ws}/api-tokens`, 'POST', { label: 'CI', scopes })
      assert.equal(res.statusCode, 201, res.body)
      return res.json().apiToken as { id: string; token: string }
    }
    const reader = await createToken(['scans:read'])
    const writer = await createToken(['scans:write'])
    const foreign = await createToken(['scans:read'], W2)
    assert.deepEqual(await get(h, '', PR, reader.token), await get(h, '', PR))
    assert.equal((await h.call(writer.token, path)).statusCode, 403)
    assert.equal((await h.call(foreign.token, path)).statusCode, 403)
    await notFound(reader.token, W1, P2)
    await notFound(reader.token, W1, randomUUID())
    assert.equal((await h.call('atm_invalid', path)).statusCode, 401)

    await h.pool.query('UPDATE workspace_api_tokens SET revoked_at = NOW() WHERE token_hash = $1', [hashApiToken(reader.token)])
    assert.equal((await h.call(reader.token, path)).statusCode, 401)
    const expiring = await createToken(['scans:read'])
    await h.pool.query(`UPDATE workspace_api_tokens SET expires_at = NOW() - INTERVAL '1 minute' WHERE token_hash = $1`, [hashApiToken(expiring.token)])
    assert.equal((await h.call(expiring.token, path)).statusCode, 401)
  } finally {
    await h.close()
  }
})

const exportPath = (ws = W1, project = P1, query = '') => `/api/workspaces/${ws}/projects/${project}/health/export${query}`

suite('project health export: CSV and JSON downloads, limits and validation', async () => {
  const h = await seeded()
  try {
    const add = adder(h)
    await h.pool.query(`UPDATE projects SET name = $2 WHERE id = $1`, [P1, 'Billing API / "Core"'])
    const scans: Array<{ id: string; at: string }> = []
    for (let i = 0; i < 32; i++) scans.push(await add(P1, { violations: 32 - i, score: 50 }))
    const formula = await add(P1, { score: 0, hotspots: 1 }, { branch: `=cmd|' /C calc'!A0` })
    await add(P1, { violations: 100 }, { status: 'failed' })
    await add(P1, { violations: 100 }, { status: 'running' })

    const header = 'scanId,createdAt,branch,commitSha,healthStatus,qualityScore,ruleBreaks,circularLinks,hotspots'
    const row = (scan: { id: string; at: string }, i: number) =>
      `${scan.id},${scan.at},,,critical,50,${32 - i},0,0`
    const formulaRow = `${formula.id},${formula.at},'=cmd|' /C calc'!A0,,attention,0,0,0,1`

    for (const query of ['', '?format=csv']) {
      const res = await h.call('s-u3', exportPath(W1, P1, query))
      assert.equal(res.statusCode, 200, res.body)
      assert.equal(res.headers['content-type'], 'text/csv; charset=utf-8')
      assert.equal(res.headers['content-disposition'], 'attachment; filename="atlasmith-billing-api-core-health-history.csv"')
      const expected = [header, ...scans.slice(3).map((scan, i) => row(scan, i + 3)), formulaRow]
      assert.equal(res.body, expected.join('\r\n') + '\r\n')
    }

    const sliced = await h.call('s-u1', exportPath(W1, P1, '?format=csv&limit=2'))
    assert.equal(sliced.statusCode, 200, sliced.body)
    assert.equal(sliced.body, [header, row(scans[31]!, 31), formulaRow].join('\r\n') + '\r\n')
    const one = await h.call('s-u1', exportPath(W1, P1, '?limit=1'))
    assert.equal(one.body, [header, formulaRow].join('\r\n') + '\r\n')

    const before = Date.now()
    const json = await h.call('s-u3', exportPath(W1, P1, '?format=json&limit=3'))
    assert.equal(json.statusCode, 200, json.body)
    assert.equal(json.headers['content-type'], 'application/json; charset=utf-8')
    assert.equal(json.headers['content-disposition'], 'attachment; filename="atlasmith-billing-api-core-health-history.json"')
    assert.ok(json.body.startsWith('{\n  "exportedAt": '), json.body)
    const body = json.json()
    assert.equal(json.body, JSON.stringify(body, null, 2))
    assert.deepEqual(Object.keys(body), ['exportedAt', 'workspaceId', 'project', 'direction', 'points'])
    assert.equal(new Date(body.exportedAt).toISOString(), body.exportedAt)
    assert.ok(Date.parse(body.exportedAt) >= before && Date.parse(body.exportedAt) <= Date.now())
    assert.equal(body.workspaceId, W1)
    assert.deepEqual(body.project, { id: P1, name: 'Billing API / "Core"' })
    const history = await get(h, '?limit=3')
    assert.deepEqual(body.points, history.points)
    assert.equal(body.direction, history.direction)
    assert.deepEqual(ids(body), [scans[30]!.id, scans[31]!.id, formula.id])

    const empty = await h.call('s-u1', exportPath(W1, PR))
    assert.equal(empty.statusCode, 200, empty.body)
    assert.equal(empty.body, header + '\r\n')
    assert.equal(empty.headers['content-disposition'], 'attachment; filename="atlasmith-hidden-health-history.csv"')
    assert.equal((await h.call('s-u1', exportPath(W1, PR, '?format=json'))).json().direction, 'insufficient_data')

    await h.pool.query(`UPDATE projects SET name = $2 WHERE id = $1`, [PR, '日本語 "\r\n'])
    const fallback = await h.call('s-u1', exportPath(W1, PR, '?format=json'))
    assert.equal(fallback.headers['content-disposition'], `attachment; filename="atlasmith-${PR.toLowerCase()}-health-history.json"`)

    for (const bad of ['?format=xml', '?format=', '?format=CSV', '?format=csv&format=json']) {
      const res = await h.call('s-u1', exportPath(W1, P1, bad))
      assert.equal(res.statusCode, 400, `${bad}: ${res.body}`)
      assert.equal(res.json().success, false)
      assert.equal(res.json().code, 'INVALID_EXPORT_FORMAT')
      assert.equal(typeof res.json().message, 'string')
      assert.equal(res.headers['content-disposition'], undefined)
    }
    for (const bad of ['0', '31', 'abc', '-1', '1.5', '', '1e1', '2&limit=3']) {
      const res = await h.call('s-u1', exportPath(W1, P1, `?limit=${bad}`))
      assert.equal(res.statusCode, 400, `${bad}: ${res.body}`)
      assert.equal(res.json().code, 'INVALID_LIMIT')
    }
  } finally {
    await h.close()
  }
})

suite('project health export: session and token authorization and isolation', async () => {
  const h = await seeded()
  try {
    const add = adder(h)
    await add(PR, { violations: 1 })
    await add(P2, {}, { ws: W2 })
    const path = exportPath()

    assert.equal((await h.call(null, path)).statusCode, 401)
    for (const bad of [exportPath('nope', P1), exportPath(W1, 'nope')]) {
      const res = await h.call('s-u1', bad)
      assert.equal(res.statusCode, 400, res.body)
      assert.equal(res.json().code, 'INVALID_ID')
    }
    assert.equal((await h.call('s-u4', path)).statusCode, 404)

    const notFound = async (bearer: string, ws: string, project: string, query = '') => {
      const res = await h.call(bearer, exportPath(ws, project, query))
      assert.equal(res.statusCode, 404, res.body)
      assert.deepEqual(res.json(), PROJECT_NOT_FOUND)
    }
    await notFound('s-u1', W1, randomUUID())
    await notFound('s-u1', W1, P2, '?format=json')
    await notFound('s-u4', W2, P1)
    await notFound('s-u3', W1, PR)
    await notFound('s-u3', W1, PR, '?format=json')
    for (const [bearer, project] of [['s-u1', PR], ['s-u2', PR], ['s-u4', P2]] as const) {
      const res = await h.call(bearer, exportPath(bearer === 's-u4' ? W2 : W1, project))
      assert.equal(res.statusCode, 200, res.body)
    }
    await h.pool.query(`INSERT INTO project_members (project_id, user_id) VALUES ($1, 'u3')`, [PR])
    assert.equal((await h.call('s-u3', exportPath(W1, PR))).statusCode, 200)

    const createToken = async (scopes: string[], ws = W1) => {
      const res = await h.call(ws === W1 ? 's-u1' : 's-u4', `/api/workspaces/${ws}/api-tokens`, 'POST', { label: 'CI', scopes })
      assert.equal(res.statusCode, 201, res.body)
      return res.json().apiToken as { id: string; token: string }
    }
    const reader = await createToken(['scans:read'])
    const writer = await createToken(['scans:write'])
    const foreign = await createToken(['scans:read'], W2)
    for (const query of ['', '?format=json']) {
      const ok = await h.call(reader.token, exportPath(W1, PR, query))
      assert.equal(ok.statusCode, 200, ok.body)
      assert.equal((await h.call(writer.token, path + query)).statusCode, 403)
      assert.equal((await h.call(foreign.token, path + query)).statusCode, 403)
    }
    await notFound(reader.token, W1, P2)
    assert.equal((await h.call('atm_invalid', path)).statusCode, 401)
    await h.pool.query('UPDATE workspace_api_tokens SET revoked_at = NOW() WHERE token_hash = $1', [hashApiToken(reader.token)])
    assert.equal((await h.call(reader.token, path)).statusCode, 401)
  } finally {
    await h.close()
  }
})
