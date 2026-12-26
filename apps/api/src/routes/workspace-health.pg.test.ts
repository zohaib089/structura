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
import { formatWorkspaceHealthCsv } from '../services/workspace-health.js'
import { registerWorkspaceRoutes } from './workspace-routes.js'
import { registerApiTokenRoutes } from './api-token-routes.js'
import { buildBrowserScanReport } from '../services/browser-scan-report.js'
import { hashApiToken } from '../services/workspace-api-tokens.js'

/** Atlasmith workspace architecture health summary, on real PostgreSQL. */
const url = process.env.PG_SCAN_QUEUE_TEST_URL
const suite = url ? test : test.skip
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const W1: string = randomUUID(), W2: string = randomUUID(), P1: string = randomUUID(), PR: string = randomUUID(), P2: string = randomUUID()

async function seeded() {
  const admin = new pg.Client({ connectionString: url })
  await admin.connect()
  const name = `workspace_health_test_${process.pid}_${Math.random().toString(36).slice(2, 8)}`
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
  registerWorkspaceRoutes(app, db)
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

suite('workspace health: empty workspace and authentication errors', async () => {
  const h = await seeded()
  try {
    const path = `/api/workspaces/${W2}/health`
    assert.equal((await h.call(null, path)).statusCode, 401)
    assert.equal((await h.call('s-u1', path)).statusCode, 404)
    assert.equal((await h.call('s-u1', `/api/workspaces/${randomUUID()}/health`)).statusCode, 404)
    const bad = await h.call('s-u1', '/api/workspaces/nope/health')
    assert.equal(bad.statusCode, 400)
    assert.equal(bad.json().code, 'INVALID_ID')

    await h.pool.query('DELETE FROM projects WHERE workspace_id = $1', [W2])
    const empty = await h.call('s-u4', path)
    assert.equal(empty.statusCode, 200, empty.body)
    assert.deepEqual(empty.json(), {
      success: true,
      totals: {
        totalProjects: 0, projectsWithScans: 0, totalScans: 0, latestScanAt: null,
        totalRuleBreaks: 0, totalCircularLinks: 0, totalHotspots: 0, averageQualityScore: null
      },
      projects: []
    })
  } finally {
    await h.close()
  }
})

suite('workspace health: latest completed scans, RBAC and API tokens', async () => {
  const h = await seeded()
  try {
    const path = `/api/workspaces/${W1}/health`
    const healthy = randomUUID(), attention = randomUUID(), unscanned = randomUUID()
    await h.pool.query(
      `INSERT INTO projects (id, workspace_id, name, created_by) VALUES ($1, $4, 'A healthy', 'u1'), ($2, $4, 'B attention', 'u1'), ($3, $4, 'C unscanned', 'u1')`,
      [healthy, attention, unscanned, W1]
    )
    let n = 0
    const add = async (project: string | null, status: string, g: unknown, report: unknown, source = 'upload', ws = W1) => {
      const id = randomUUID()
      const at = new Date(Date.UTC(2026, 0, 1, 0, ++n)).toISOString()
      await h.pool.query(
        `INSERT INTO workspace_scans (id, workspace_id, requested_by, source, upload_payload, project_id, status, graph_json, report_json, created_at)
         VALUES ($1, $2, 'u1', $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9)`,
        [id, ws, source, source === 'upload' ? 'x' : null, project, status,
          g === null ? null : JSON.stringify(g), report === null ? null : JSON.stringify(report), at]
      )
      return { id, at }
    }

    const bad = graph({ violations: 9, score: 1, hotspots: 3 })
    await add(P1, 'succeeded', bad, { findings: [] })

    // Server scan: architecture and quality in graph_json; cycles and git hotspots in report_json.
    const serverGraph = graph({ violations: 2, score: 60 })
    delete serverGraph.hotspots
    const server = await add(P1, 'succeeded', serverGraph, {
      schemaVersion: '1.3.0',
      history: { hotspots: [{ path: 'src/a.ts', score: 10 }, { path: 'src/b.ts', score: 5 }] },
      findings: [finding('graph/import-cycle', 'badPractices'), finding('history/hotspot', 'history')]
    })
    await add(P1, 'failed', bad, { findings: [finding('graph/import-cycle', 'badPractices')] })
    await add(P1, 'queued', bad, null)
    await add(P1, 'running', bad, null)

    const healthyGraph = graph({ score: 91 })
    const healthyReport = await buildBrowserScanReport(healthyGraph, new Date('2026-01-01T00:00:00Z'))
    const healthyScan = await add(healthy, 'succeeded', healthyGraph, healthyReport, 'browser')

    // Browser scan: no git history; hotspots come from the uploaded graph.
    const attentionGraph = graph({ score: 80, hotspots: 1 })
    const files = attentionGraph.nodes.filter((node: { kind: string }) => node.kind === 'file') as Array<{ id: string }>
    for (let i = 0; i < files.length; i++) {
      attentionGraph.edges.push({ source: files[i]!.id, target: files[(i + 1) % files.length]!.id, type: 'imports', specifier: './x' })
    }
    const attentionReport = await buildBrowserScanReport(attentionGraph, new Date('2026-01-01T00:00:00Z'))
    const cycleCount = attentionReport.findings.filter(f => f.rule === 'graph/import-cycle').length
    assert.ok(cycleCount > 0, 'browser report contains a cycle')
    const attentionScan = await add(attention, 'succeeded', attentionGraph, attentionReport, 'browser')

    const restricted = await add(PR, 'succeeded', graph({ violations: 4, score: 30, hotspots: 2 }), { findings: [] }, 'browser')
    await add(unscanned, 'failed', bad, null)
    await add(unscanned, 'queued', null, null)
    await add(null, 'succeeded', bad, null)
    await add(P2, 'succeeded', bad, null, 'upload', W2)

    const get = async (bearer: string) => {
      const res = await h.call(bearer, path)
      assert.equal(res.statusCode, 200, res.body)
      return res.json()
    }
    const member = await get('s-u3')
    const byId = (body: { projects: Array<{ projectId: string }> }, id: string) => body.projects.find(p => p.projectId === id)
    assert.equal(member.projects.length, 4)
    assert.deepEqual(byId(member, P1), {
      projectId: P1, projectName: 'P1', latestScanId: server.id, latestScanAt: server.at, scanCount: 5,
      ruleBreaks: 2, circularLinks: 1, hotspots: 2, qualityScore: 60, healthStatus: 'critical'
    })
    assert.deepEqual(byId(member, healthy), {
      projectId: healthy, projectName: 'A healthy', latestScanId: healthyScan.id, latestScanAt: healthyScan.at, scanCount: 1,
      ruleBreaks: 0, circularLinks: 0, hotspots: 0, qualityScore: 91, healthStatus: 'healthy'
    })
    assert.deepEqual(byId(member, attention), {
      projectId: attention, projectName: 'B attention', latestScanId: attentionScan.id, latestScanAt: attentionScan.at, scanCount: 1,
      ruleBreaks: 0, circularLinks: cycleCount, hotspots: 1, qualityScore: 80, healthStatus: 'attention'
    })
    assert.deepEqual(byId(member, unscanned), {
      projectId: unscanned, projectName: 'C unscanned', latestScanId: null, latestScanAt: null, scanCount: 2,
      ruleBreaks: 0, circularLinks: 0, hotspots: 0, qualityScore: null, healthStatus: 'unscanned'
    })
    assert.deepEqual(member.totals, {
      totalProjects: 4, projectsWithScans: 3, totalScans: 9, latestScanAt: attentionScan.at,
      totalRuleBreaks: 2, totalCircularLinks: 1 + cycleCount, totalHotspots: 3, averageQualityScore: 77
    })

    const owner = await get('s-u1')
    assert.deepEqual(await get('s-u2'), owner)
    assert.equal(owner.projects.length, 5)
    assert.deepEqual(byId(owner, PR), {
      projectId: PR, projectName: 'Hidden', latestScanId: restricted.id, latestScanAt: restricted.at, scanCount: 1,
      ruleBreaks: 4, circularLinks: 0, hotspots: 2, qualityScore: 30, healthStatus: 'critical'
    })
    assert.deepEqual(owner.totals, {
      totalProjects: 5, projectsWithScans: 4, totalScans: 10, latestScanAt: restricted.at,
      totalRuleBreaks: 6, totalCircularLinks: 1 + cycleCount, totalHotspots: 5, averageQualityScore: 65.3
    })
    await h.pool.query(`INSERT INTO project_members (project_id, user_id) VALUES ($1, 'u3')`, [PR])
    assert.deepEqual(await get('s-u3'), owner)
    await h.pool.query(`DELETE FROM project_members WHERE project_id = $1 AND user_id = 'u3'`, [PR])

    const listed = (await h.call('s-u1', `/api/workspaces/${W1}/projects`)).json().projects as Array<{ id: string; scanCount: number }>
    for (const p of owner.projects) assert.equal(p.scanCount, listed.find(l => l.id === p.projectId)?.scanCount)

    const createToken = async (scopes: string[], ws = W1) => {
      const res = await h.call(ws === W1 ? 's-u1' : 's-u4', `/api/workspaces/${ws}/api-tokens`, 'POST', { label: 'CI', scopes })
      assert.equal(res.statusCode, 201, res.body)
      return res.json().apiToken as { id: string; token: string }
    }
    const reader = await createToken(['scans:read'])
    const writer = await createToken(['scans:write'])
    const foreign = await createToken(['scans:read'], W2)
    assert.deepEqual(await get(reader.token), owner)
    const denied = await h.call(writer.token, path)
    assert.equal(denied.statusCode, 403)
    assert.deepEqual(denied.json(), { success: false, message: 'API token is missing the scans:read scope.' })
    const cross = await h.call(foreign.token, path)
    assert.equal(cross.statusCode, 403)
    assert.deepEqual(cross.json(), { success: false, message: 'API token does not belong to this workspace.' })
    await h.pool.query('UPDATE workspace_api_tokens SET revoked_at = NOW() WHERE token_hash = $1', [hashApiToken(reader.token)])
    assert.equal((await h.call(reader.token, path)).statusCode, 401)

    // Malformed stored JSON never causes a cast error.
    await add(healthy, 'succeeded', {
      architecture: { summary: { violations: 'many' }, findings: 'none' },
      hotspots: [null, 'x', { score: 'high' }, { score: 1e100 }],
      quality: { project: { score: 'good', breakdown: [null, { category: 'cycles', params: { count: '3' } }] } }
    }, { findings: [null, 1, 'x'], history: { hotspots: 'none' } })
    const malformed = await get('s-u1')
    const m = malformed.projects.find((p: { projectId: string }) => p.projectId === healthy)
    assert.deepEqual([m.ruleBreaks, m.circularLinks, m.hotspots, m.qualityScore, m.healthStatus], [0, 0, 0, null, 'healthy'])

    await add(healthy, 'succeeded', null, { findings: 'bad' })
    const missing = (await get('s-u1')).projects.find((p: { projectId: string }) => p.projectId === healthy)
    assert.deepEqual([missing.ruleBreaks, missing.circularLinks, missing.hotspots, missing.qualityScore], [0, 0, 0, null])
  } finally {
    await h.close()
  }
})

suite('workspace health export: CSV and JSON downloads, RBAC and API tokens', async () => {
  const h = await seeded()
  try {
    const path = `/api/workspaces/${W1}/health/export`
    const formula = randomUUID(), quoted = randomUUID()
    const formulaName = `=cmd|' /C calc'!A0`
    const quotedName = 'Quoted, "name"\nsecond line'
    await h.pool.query(
      `INSERT INTO projects (id, workspace_id, name, created_by) VALUES ($1, $3, $4, 'u1'), ($2, $3, $5, 'u1')`,
      [formula, quoted, W1, formulaName, quotedName]
    )
    const add = async (ws: string, project: string, g: unknown) => {
      const id = randomUUID()
      await h.pool.query(
        `INSERT INTO workspace_scans (id, workspace_id, requested_by, source, upload_payload, project_id, status, graph_json, report_json, created_at)
         VALUES ($1, $2, 'u1', 'upload', 'x', $3, 'succeeded', $4::jsonb, $5::jsonb, $6)`,
        [id, ws, project, JSON.stringify(g), JSON.stringify({ findings: [] }), '2026-01-01T00:00:00.000Z']
      )
      return id
    }
    const scan = await add(W1, P1, graph({ violations: 2, score: 0, hotspots: 1 }))
    await add(W1, PR, graph({ violations: 5, score: 40 }))
    await add(W2, P2, graph({ violations: 9, score: 10 }))

    const header = 'projectId,projectName,healthStatus,qualityScore,ruleBreaks,circularLinks,hotspots,scanCount,latestScanId,latestScanAt'
    for (const query of ['', '?format=csv']) {
      const res = await h.call('s-u3', path + query)
      assert.equal(res.statusCode, 200, res.body)
      assert.equal(res.headers['content-type'], 'text/csv; charset=utf-8')
      assert.equal(res.headers['content-disposition'], 'attachment; filename="atlasmith-workspace-health.csv"')
      const rows = [
        header,
        `${formula},'${formulaName},unscanned,,0,0,0,0,,`,
        `${P1},P1,critical,0,2,0,1,1,${scan},2026-01-01T00:00:00.000Z`,
        `${quoted},"Quoted, ""name""\nsecond line",unscanned,,0,0,0,0,,`
      ]
      assert.equal(res.body, rows.join('\r\n') + '\r\n')
      assert.ok(!res.body.includes(PR))
      assert.ok(!res.body.includes(P2))
    }

    const health = (await h.call('s-u3', `/api/workspaces/${W1}/health`)).json()
    const base = health.projects.find((p: { projectId: string }) => p.projectId === P1)
    for (const prefix of ['=', '+', '-', '@', '\t', '\r']) {
      const csv = formatWorkspaceHealthCsv([{ ...base, projectName: `${prefix}x` }])
      const cell = prefix === '\r' ? `"'${prefix}x"` : `'${prefix}x`
      assert.equal(csv.split('\r\n')[1], `${P1},${cell},critical,0,2,0,1,1,${scan},2026-01-01T00:00:00.000Z`)
    }
    assert.equal(
      formatWorkspaceHealthCsv([{ ...base, projectName: '', qualityScore: null }]).split('\r\n')[1],
      `${P1},,critical,,2,0,1,1,${scan},2026-01-01T00:00:00.000Z`
    )

    const before = Date.now()
    const json = await h.call('s-u3', path + '?format=json')
    assert.equal(json.statusCode, 200, json.body)
    assert.equal(json.headers['content-type'], 'application/json; charset=utf-8')
    assert.equal(json.headers['content-disposition'], 'attachment; filename="atlasmith-workspace-health.json"')
    const body = json.json()
    assert.deepEqual(Object.keys(body).sort(), ['exportedAt', 'projects', 'totals', 'workspaceId'])
    assert.equal(new Date(body.exportedAt).toISOString(), body.exportedAt)
    assert.ok(Date.parse(body.exportedAt) >= before && Date.parse(body.exportedAt) <= Date.now())
    assert.equal(body.workspaceId, W1)
    assert.deepEqual(body.totals, health.totals)
    assert.deepEqual(body.projects, health.projects)
    assert.equal(body.totals.totalProjects, 3)
    assert.equal(body.totals.totalRuleBreaks, 2)
    assert.ok(!body.projects.some((p: { projectId: string }) => p.projectId === PR || p.projectId === P2))

    for (const owner of ['s-u1', 's-u2']) {
      const ownerJson = (await h.call(owner, path + '?format=json')).json()
      assert.equal(ownerJson.totals.totalProjects, 4)
      assert.ok(ownerJson.projects.some((p: { projectId: string }) => p.projectId === PR))
      assert.ok((await h.call(owner, path)).body.includes(PR))
    }
    await h.pool.query(`INSERT INTO project_members (project_id, user_id) VALUES ($1, 'u3')`, [PR])
    assert.ok((await h.call('s-u3', path)).body.includes(PR))
    assert.equal((await h.call('s-u3', path + '?format=json')).json().totals.totalProjects, 4)
    await h.pool.query(`DELETE FROM project_members WHERE project_id = $1 AND user_id = 'u3'`, [PR])

    for (const bad of ['?format=xml', '?format=', '?format', '?format=CSV', '?format=csv&format=json']) {
      const res = await h.call('s-u1', path + bad)
      assert.equal(res.statusCode, 400, `${bad}: ${res.body}`)
      assert.equal(res.json().success, false)
      assert.equal(res.json().code, 'INVALID_FORMAT')
      assert.equal(typeof res.json().message, 'string')
      assert.equal(res.headers['content-disposition'], undefined)
    }

    assert.equal((await h.call(null, path)).statusCode, 401)
    assert.equal((await h.call('s-u4', path)).statusCode, 404)
    assert.equal((await h.call('s-u4', path + '?format=json')).statusCode, 404)
    assert.equal((await h.call('s-u1', `/api/workspaces/${randomUUID()}/health/export`)).statusCode, 404)
    const badId = await h.call('s-u1', '/api/workspaces/nope/health/export')
    assert.equal(badId.statusCode, 400)
    assert.equal(badId.json().code, 'INVALID_ID')

    const createToken = async (scopes: string[], ws = W1) => {
      const res = await h.call(ws === W1 ? 's-u1' : 's-u4', `/api/workspaces/${ws}/api-tokens`, 'POST', { label: 'CI', scopes })
      assert.equal(res.statusCode, 201, res.body)
      return res.json().apiToken as { id: string; token: string }
    }
    const reader = await createToken(['scans:read'])
    const writer = await createToken(['scans:write'])
    const foreign = await createToken(['scans:read'], W2)
    for (const query of ['', '?format=json']) {
      const ok = await h.call(reader.token, path + query)
      assert.equal(ok.statusCode, 200, ok.body)
      assert.ok(ok.body.includes(PR))
      assert.ok(!ok.body.includes(P2))
      assert.equal((await h.call(writer.token, path + query)).statusCode, 403)
      assert.equal((await h.call(foreign.token, path + query)).statusCode, 403)
    }
    await h.pool.query('UPDATE workspace_api_tokens SET revoked_at = NOW() WHERE token_hash = $1', [hashApiToken(reader.token)])
    assert.equal((await h.call(reader.token, path)).statusCode, 401)
  } finally {
    await h.close()
  }
})
