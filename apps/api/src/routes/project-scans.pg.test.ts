import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import Fastify, { type InjectOptions } from 'fastify'
import pg from 'pg'
import { applyMigrations } from '../db/migrations.js'
import type { WorkspaceDatabase, WorkspaceQuery } from '../db/types.js'
import { registerApiTokenRoutes } from './api-token-routes.js'
import { registerWorkspaceRoutes } from './workspace-routes.js'
import { registerShareLinkRoutes } from './share-link-routes.js'
import { stopScanQueuePolling } from '../workers/scan-worker.js'
import { registerWorkspaceScanRoutes } from './scan-routes.js'
import multipart from '@fastify/multipart'
import { registerBrowserScanRoutes, DEFAULT_BROWSER_SCAN_UPLOAD_LIMITS } from './browser-scan-routes.js'

/** Atlasmith project-scoped scans, project_id validation and project scan stats, on real PostgreSQL. Was DELETE /api/workspaces/:workspaceId (owner-only), on real PostgreSQL. */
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
  const name = `projscans_test_${process.pid}_${Math.random().toString(36).slice(2, 8)}`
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
  void app.register(multipart, { limits: { files: 1 } })
  registerApiTokenRoutes(app, db)
  registerWorkspaceRoutes(app, db)
  void 0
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
    raw: (opts: InjectOptions) => app.inject(opts),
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

suite('project_id ownership validation on git, upload and browser scan creation', async () => {
  const h = await seeded()
  try {
    await h.pool.query(`UPDATE workspaces SET plan = 'team' WHERE id = $1`, [W1])
    const count = async () => Number((await h.pool.query('SELECT COUNT(*)::int AS n FROM workspace_scans')).rows[0].n)
    const jobs = async () => Number((await h.pool.query('SELECT COUNT(*)::int AS n FROM workspace_scan_jobs')).rows[0].n)
    const git = (user: string, project: string) =>
      h.req(user, 'POST', `/api/workspaces/${W1}/scans`, { source: 'git', url: 'https://github.com/atlasmith/example.git', project_id: project })
    const upload = (user: string, project: string) => {
      const b = 'psboundary'
      const payload = [
        `--${b}`, 'Content-Disposition: form-data; name="source"', '', 'upload',
        `--${b}`, 'Content-Disposition: form-data; name="project_id"', '', project,
        `--${b}`, 'Content-Disposition: form-data; name="file"; filename="repo.zip"', 'Content-Type: application/zip', '', 'PK-not-a-real-zip',
        `--${b}--`, ''
      ].join('\r\n')
      return app_inject(user, payload, b)
    }
    const app_inject = (user: string, payload: string, b: string) =>
      h.raw({ method: 'POST', url: `/api/workspaces/${W1}/scans`, headers: { authorization: `Bearer s-${user}`, 'content-type': `multipart/form-data; boundary=${b}` }, payload })
    const browser = (bearer: string, project: string) =>
      h.raw({ method: 'POST', url: `/api/workspaces/${W1}/scans/browser?project_id=${project}`, headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' }, payload: GRAPH })

    const before = await count(), jobsBefore = await jobs()
    for (const project of [P2, randomUUID()]) {
      for (const [name, call] of [['git', () => git('u1', project)], ['upload', () => upload('u1', project)], ['browser', () => browser('s-u1', project)]] as const) {
        const res = await call()
        assert.equal(res.statusCode, 404, `${name} ${project}: ${res.body}`)
        assert.equal(res.json().code, 'PROJECT_NOT_FOUND', name)
      }
    }
    const writer = (await h.create('u1', { label: 'ci', scopes: ['scans:write'] })).json().apiToken.token as string
    const tokenOther = await browser(writer, P2)
    assert.equal(tokenOther.statusCode, 404)
    assert.equal(tokenOther.json().code, 'PROJECT_NOT_FOUND')
    assert.equal(await count(), before, 'no scans created')
    assert.equal(await jobs(), jobsBefore, 'no queue jobs created')

    // Restricted project PR: member u3 is not listed -> denied (existing 404 convention).
    for (const res of [await git('u3', PR), await upload('u3', PR), await browser('s-u3', PR)]) {
      assert.equal(res.statusCode, 404, res.body)
    }
    assert.equal(await count(), before)
    // Workspace-scoped write token may target the restricted project in its own workspace.
    assert.equal((await browser(writer, PR)).statusCode, 201)
    // Valid project succeeds for git.
    assert.equal((await git('u1', P1)).statusCode, 202)
  } finally {
    await h.close()
  }
})

suite('GET projects/:projectId/scans isolation, ordering, limit and RBAC; project scan stats', async () => {
  const h = await seeded()
  try {
    const PB: string = randomUUID(), P0: string = randomUUID()
    await h.pool.query(`INSERT INTO projects (id, workspace_id, name, created_by) VALUES ($1, $2, 'B', 'u1'), ($3, $2, 'Zero', 'u1')`, [PB, W1, P0])
    const mk = async (project: string | null, minutesAgo: number, ws = W1) => {
      const id: string = randomUUID()
      await h.pool.query(
        `INSERT INTO workspace_scans (id, workspace_id, requested_by, source, project_id, status, created_at)
         VALUES ($1, $2, 'u1', 'browser', $3, 'succeeded', NOW() - ($4 * INTERVAL '1 minute'))`, [id, ws, project, minutesAgo])
      return id
    }
    const a1 = await mk(P1, 30), a2 = await mk(P1, 20), a3 = await mk(P1, 10)
    const b1 = await mk(PB, 5)
    await mk(null, 1)
    const list = (user: string | null, project: string, q = '', ws = W1) => h.req(user, 'GET', `/api/workspaces/${ws}/projects/${project}/scans${q}`)
    const ids = (res: { json: () => { scans: Array<{ id: string }> } }) => res.json().scans.map(s => s.id)

    const a = await list('u1', P1)
    assert.equal(a.statusCode, 200, a.body)
    // Seeded SCAN/RSCAN exist; SCAN belongs to P1 and is older? It was created at seed time (now), so it is newest.
    const aIds = ids(a)
    assert.ok(aIds.includes(SCAN) && [a1, a2, a3].every(id => aIds.includes(id)))
    assert.ok(!aIds.includes(b1) && !aIds.includes(RSCAN))
    const times = a.json().scans.map((s: { createdAt?: string; created_at?: string }) => Date.parse(String(s.createdAt ?? s.created_at)))
    assert.deepEqual(times, [...times].sort((x, y) => y - x), 'newest first')
    assert.ok(!a.body.includes('graph_json') && !a.body.includes('graphJson'))
    assert.deepEqual(ids(await list('u1', PB)), [b1])
    assert.deepEqual(ids(await list('u1', P0)), [])
    assert.equal(ids(await list('u1', P1, '?limit=2')).length, 2)
    for (const bad of ['0', '101', 'abc', '-1']) assert.equal((await list('u1', P1, `?limit=${bad}`)).statusCode, 400, bad)
    assert.equal((await list(null, P1)).statusCode, 401)
    assert.equal((await list('u1', 'nope')).statusCode, 400)
    assert.equal((await list('u4', P1)).statusCode, 404, 'non-member')
    assert.equal((await list('u1', P2)).statusCode, 404, 'other workspace project')
    assert.equal((await list('u3', PR)).statusCode, 404, 'restricted project, unlisted member')
    assert.equal((await list('u1', PR)).statusCode, 200)

    const projects = await h.req('u1', 'GET', `/api/workspaces/${W1}/projects`)
    assert.equal(projects.statusCode, 200)
    const byId = new Map(projects.json().projects.map((p: { id: string }) => [p.id, p])) as Map<string, Record<string, unknown>>
    assert.equal(byId.get(P0)!.scanCount, 0)
    assert.equal(byId.get(P0)!.latestScanId, null)
    assert.equal(byId.get(P0)!.latestScanAt, null)
    assert.equal(byId.get(PB)!.scanCount, 1)
    assert.equal(byId.get(PB)!.latestScanId, b1)
    assert.equal(typeof byId.get(PB)!.latestScanAt, 'string')
    assert.equal(byId.get(P1)!.scanCount, 4)
    assert.equal(byId.get(P1)!.latestScanId, SCAN)
    assert.ok('name' in byId.get(P1)!)
    // Other workspace scans never counted: W2 project P2 has its one seeded scan.
    const w2 = (await h.req('u4', 'GET', `/api/workspaces/${W2}/projects`)).json().projects
    assert.deepEqual(w2.map((p: { scanCount: number }) => p.scanCount), [1])
  } finally {
    await h.close()
  }
})
