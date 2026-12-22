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

/** Atlasmith scan deletion + activity audit events (project/scan created/deleted), on real PostgreSQL. */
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
  const name = `activity_test_${process.pid}_${Math.random().toString(36).slice(2, 8)}`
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

suite('scan deletion (owner/admin) and activity audit events', async () => {
  const h = await seeded()
  try {
    await h.pool.query(`UPDATE workspaces SET plan = 'team' WHERE id = $1`, [W1])
    const created = await h.req('u1', 'POST', `/api/workspaces/${W1}/projects`, { name: 'Activity <P>' })
    assert.equal(created.statusCode, 201, created.body)
    const projectId = created.json().project.id as string

    const upload = await h.upload('s-u2', W1, 'activity-1')
    assert.equal(upload.statusCode, 201, upload.body)
    const browserScan = upload.json().scan.id as string
    assert.equal((await h.upload('s-u2', W1, 'activity-1')).json().scan.id, browserScan)
    const git = await h.req('u1', 'POST', `/api/workspaces/${W1}/scans`, { source: 'git', url: 'https://github.com/atlasmith/example.git', branch: 'main', project_id: P1 })
    assert.equal(git.statusCode, 202, git.body)
    const gitScan = git.json().scan.id as string

    const link = await h.req('u1', 'POST', `/api/workspaces/${W1}/scans/${browserScan}/share-links`, {})
    assert.equal(link.statusCode, 201, link.body)

    const del = `/api/workspaces/${W1}/scans/${browserScan}`
    assert.equal((await h.req(null, 'DELETE', del)).statusCode, 401)
    assert.equal((await h.req('u1', 'DELETE', `/api/workspaces/${W1}/scans/nope`)).statusCode, 400)
    assert.equal((await h.req('u3', 'DELETE', del)).statusCode, 403)
    assert.equal((await h.req('u4', 'DELETE', `/api/workspaces/${W2}/scans/${browserScan}`)).statusCode, 404, 'cross-workspace')
    assert.equal((await h.req('u1', 'DELETE', `/api/workspaces/${W1}/scans/${W2SCAN}`)).statusCode, 404, 'other workspace scan')
    assert.equal((await h.req('u1', 'DELETE', `/api/workspaces/${W1}/scans/${randomUUID()}`)).statusCode, 404)
    const ok = await h.req('u2', 'DELETE', del)
    assert.equal(ok.statusCode, 200, ok.body)
    assert.equal((await h.req('u1', 'GET', del)).statusCode, 404)
    assert.equal((await h.req('u1', 'DELETE', del)).statusCode, 404)
    assert.equal((await h.pool.query('SELECT 1 FROM scan_share_links WHERE scan_id = $1', [browserScan])).rowCount, 0)
    assert.equal((await h.req('u1', 'DELETE', `/api/workspaces/${W1}/scans/${gitScan}`)).statusCode, 200)

    assert.equal((await h.req('u3', 'DELETE', `/api/workspaces/${W1}/projects/${projectId}`)).statusCode, 403)
    assert.equal((await h.req('u1', 'DELETE', `/api/workspaces/${W1}/projects/${projectId}`)).statusCode, 200)
    assert.equal((await h.req('u1', 'DELETE', `/api/workspaces/${W1}/projects/${projectId}`)).statusCode, 404)

    const audit = await h.req('u1', 'GET', `/api/workspaces/${W1}/audit?limit=100`)
    assert.equal(audit.statusCode, 200, audit.body)
    const events = audit.json().events as Array<{ action: string; target_type?: string; targetType?: string; target_id?: string; targetId?: string; details: Record<string, unknown> }>
    const find = (action: string, id: string) => events.find(e => e.action === action && (e.targetId ?? e.target_id) === id)
    assert.deepEqual(find('project.created', projectId)?.details, { projectId, name: 'Activity <P>' })
    assert.equal(find('project.deleted', projectId)?.details.name, 'Activity <P>')
    assert.deepEqual(find('scan.created', browserScan)?.details, { scanId: browserScan, projectId: P1, source: 'browser', branch: null, repoLabel: null })
    assert.equal(events.filter(e => e.action === 'scan.created' && (e.targetId ?? e.target_id) === browserScan).length, 1, 'replay not audited')
    assert.deepEqual(find('scan.created', gitScan)?.details, { scanId: gitScan, projectId: P1, source: 'git', branch: 'main', repoLabel: 'github.com/atlasmith/example' })
    assert.equal(find('scan.deleted', browserScan)?.details.projectId, P1)
    assert.equal(find('scan.deleted', gitScan)?.details.repoLabel, 'github.com/atlasmith/example')
    for (const action of ['project.created', 'project.deleted', 'scan.created', 'scan.deleted']) {
      const filtered = await h.req('u1', 'GET', `/api/workspaces/${W1}/audit?action=${action}`)
      assert.equal(filtered.statusCode, 200)
      assert.ok(filtered.json().events.length > 0 && filtered.json().events.every((e: { action: string }) => e.action === action), action)
    }
  } finally {
    await h.close()
  }
})

suite('audit activity: owners/admins read it on Free and Pro; members get 403 FORBIDDEN', async () => {
  const h = await seeded()
  try {
    const created = await h.req('u1', 'POST', `/api/workspaces/${W1}/projects`, { name: 'Free project' })
    assert.equal(created.statusCode, 201, created.body)
    for (const plan of ['free', 'pro']) {
      await h.pool.query(`UPDATE workspaces SET plan = $2 WHERE id = $1`, [W1, plan])
      for (const user of ['u1', 'u2']) {
        const res = await h.req(user, 'GET', `/api/workspaces/${W1}/audit`)
        assert.equal(res.statusCode, 200, `${plan} ${user}: ${res.body}`)
        assert.ok(res.json().events.some((e: { action: string }) => e.action === 'project.created'), `${plan} ${user}`)
      }
      const member = await h.req('u3', 'GET', `/api/workspaces/${W1}/audit`)
      assert.equal(member.statusCode, 403)
      assert.equal(member.json().code, 'FORBIDDEN')
    }
  } finally {
    await h.close()
  }
})
