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
import { registerWebhookRoutes } from './webhook-routes.js'
import { UserRateLimiter } from './browser-scan-routes.js'
import { createHmac } from 'node:crypto'
import { registerBrowserScanRoutes, DEFAULT_BROWSER_SCAN_UPLOAD_LIMITS } from './browser-scan-routes.js'

/** Atlasmith workspace notification webhooks, on real PostgreSQL. Was rules persistence, on real PostgreSQL. Was DELETE /api/workspaces/:workspaceId (owner-only), on real PostgreSQL. */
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
  const name = `webhooks_test_${process.pid}_${Math.random().toString(36).slice(2, 8)}`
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
  const deliveries: Array<{ url: string; headers: Record<string, string>; body: string; redirect?: string }> = []
  let respondStatus = 200
  registerWebhookRoutes(app, db, {
    testLimiter: new UserRateLimiter(2, 60 * 60 * 1000),
    dnsLookup: async host => [{ address: host === 'rebind.example.com' ? '10.0.0.5' : '8.8.8.8' }],
    fetchImpl: (async (url: string, init: RequestInit) => {
      deliveries.push({ url: String(url), headers: init.headers as Record<string, string>, body: String(init.body), redirect: init.redirect })
      return new Response('{}', { status: respondStatus })
    }) as typeof fetch
  })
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
    call: (user: string | null, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, payload?: unknown) =>
      app.inject({ method, url: path, headers: auth(user && `s-${user}`), ...(payload !== undefined ? { payload: payload as object } : {}) }),
    deliveries,
    setStatus: (s: number) => { respondStatus = s },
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

suite('workspace webhooks: RBAC, SSRF, cap, CRUD, signed test delivery, rate limit, audit, cascade', async () => {
  const h = await seeded()
  try {
    const base = `/api/workspaces/${W1}/webhooks`
    const good = { name: 'CI', url: 'https://hooks.example.com/atlasmith', events: ['scan.completed', 'rules.violation'] }
    assert.equal((await h.call(null, 'GET', base)).statusCode, 401)
    assert.equal((await h.call('u1', 'GET', '/api/workspaces/nope/webhooks')).statusCode, 400)
    assert.equal((await h.call('u4', 'GET', base)).statusCode, 404)
    assert.equal((await h.call('u1', 'GET', `/api/workspaces/${randomUUID()}/webhooks`)).statusCode, 404)
    for (const [m, p] of [['GET', base], ['POST', base]] as const) {
      const res = await h.call('u3', m, p, m === 'POST' ? good : undefined)
      assert.equal(res.statusCode, 403)
      assert.equal(res.json().code, 'FORBIDDEN')
    }

    for (const url of ['http://hooks.example.com/x', 'https://localhost/x', 'https://127.0.0.1/x', 'https://169.254.169.254/', 'https://[::1]/', 'https://u:p@hooks.example.com/', 'https://svc.internal/x']) {
      assert.equal((await h.call('u1', 'POST', base, { ...good, url })).statusCode, 400, url)
    }
    for (const bad of [{ ...good, name: '' }, { ...good, events: [] }, { ...good, events: ['scan.deleted'] }, { ...good, enabled: 'yes' }]) {
      assert.equal((await h.call('u1', 'POST', base, bad)).statusCode, 400, JSON.stringify(bad))
    }

    const created = await h.call('u1', 'POST', base, good)
    assert.equal(created.statusCode, 201, created.body)
    const w = created.json().webhook
    assert.match(w.secret, /^whsec_/)
    assert.equal(w.secretPrefix, w.secret.slice(0, 12))
    assert.deepEqual([w.enabled, w.lastTriggeredAt, w.lastStatusCode], [true, null, null])
    const stored = (await h.pool.query('SELECT * FROM workspace_webhooks WHERE id = $1', [w.id])).rows[0]
    assert.ok(!JSON.stringify(stored).includes(w.secret), 'raw secret not stored')
    assert.equal(stored.secret_hash, createHash('sha256').update(w.secret).digest('hex'))

    const list = await h.call('u2', 'GET', base)
    assert.equal(list.statusCode, 200)
    assert.equal(list.json().webhooks.length, 1)
    for (const leak of [w.secret, stored.secret_hash, stored.secret_ciphertext, 'secret_hash', 'secret_ciphertext']) assert.ok(!list.body.includes(leak), leak)

    const patched = await h.call('u2', 'PATCH', `${base}/${w.id}`, { name: 'Renamed', enabled: false })
    assert.equal(patched.statusCode, 200, patched.body)
    assert.deepEqual([patched.json().webhook.name, patched.json().webhook.enabled], ['Renamed', false])
    assert.ok(!patched.body.includes(w.secret) && !('secret' in patched.json().webhook))
    assert.equal((await h.call('u1', 'PATCH', `${base}/${w.id}`, { url: 'https://10.0.0.1/x' })).statusCode, 400)
    assert.equal((await h.call('u3', 'PATCH', `${base}/${w.id}`, { name: 'x' })).statusCode, 403)
    assert.equal((await h.call('u1', 'PATCH', `${base}/${randomUUID()}`, { name: 'x' })).statusCode, 404)
    assert.equal((await h.call('u4', 'PATCH', `/api/workspaces/${W2}/webhooks/${w.id}`, { name: 'x' })).statusCode, 404, 'not in that workspace')
    await h.call('u1', 'PATCH', `${base}/${w.id}`, { enabled: true })

    // Signed test delivery
    const t1 = await h.call('u1', 'POST', `${base}/${w.id}/test`)
    assert.equal(t1.statusCode, 200, t1.body)
    assert.deepEqual(t1.json(), { success: true, delivered: true, statusCode: 200, error: null })
    const d = h.deliveries.at(-1)!
    assert.equal(d.headers['x-atlasmith-event'], 'webhook.test')
    assert.equal(d.headers['x-atlasmith-signature'], `sha256=${createHmac('sha256', w.secret).update(d.body).digest('hex')}`)
    assert.equal(d.headers['user-agent'], 'Atlasmith-Webhooks/1.0')
    assert.equal(d.redirect, 'manual')
    let row = (await h.pool.query('SELECT last_triggered_at, last_status_code FROM workspace_webhooks WHERE id = $1', [w.id])).rows[0]
    assert.ok(row.last_triggered_at)
    assert.equal(row.last_status_code, 200)

    h.setStatus(500)
    const t2 = await h.call('u2', 'POST', `${base}/${w.id}/test`)
    assert.deepEqual([t2.json().delivered, t2.json().statusCode], [false, 500])
    h.setStatus(200)
    assert.equal((await h.call('u1', 'POST', `${base}/${w.id}/test`)).statusCode, 200, 'u1 second test within limit 2')
    const t3 = await h.call('u1', 'POST', `${base}/${w.id}/test`)
    assert.equal(t3.statusCode, 429, 'limit 2 per workspace+user')
    assert.ok(t3.headers['retry-after'])

    // DNS rebinding to private address is refused at delivery.
    const rebind = (await h.call('u1', 'POST', base, { ...good, url: 'https://rebind.example.com/h' })).json().webhook
    const rt = await h.call('u2', 'POST', `${base}/${rebind.id}/test`)
    assert.equal(rt.json().delivered, false)
    assert.equal(rt.json().statusCode, null)
    row = (await h.pool.query('SELECT last_status_code FROM workspace_webhooks WHERE id = $1', [rebind.id])).rows[0]
    assert.equal(row.last_status_code, null)

    for (let i = 0; i < 8; i++) assert.equal((await h.call('u1', 'POST', base, { ...good, name: `n${i}` })).statusCode, 201)
    const capped = await h.call('u1', 'POST', base, good)
    assert.equal(capped.statusCode, 409)
    assert.equal(capped.json().code, 'WEBHOOK_LIMIT_REACHED')

    assert.equal((await h.call('u3', 'DELETE', `${base}/${w.id}`)).statusCode, 403)
    assert.deepEqual((await h.call('u1', 'DELETE', `${base}/${w.id}`)).json(), { success: true })
    assert.equal((await h.call('u1', 'DELETE', `${base}/${w.id}`)).statusCode, 404)

    const audit = (await h.pool.query(`SELECT action, details FROM audit_events WHERE workspace_id = $1 AND target_type = 'webhook' ORDER BY created_at, id`, [W1])).rows
    const actions = audit.map(r => r.action)
    assert.equal(actions.filter(a => a === 'webhook.created').length, 10)
    assert.ok(actions.includes('webhook.updated') && actions.includes('webhook.deleted'))
    assert.ok(!JSON.stringify(audit).includes(w.secret))

    await h.pool.query('DELETE FROM workspaces WHERE id = $1', [W1])
    assert.equal((await h.pool.query('SELECT 1 FROM workspace_webhooks WHERE workspace_id = $1', [W1])).rowCount, 0)
  } finally {
    await h.close()
  }
})
