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
import { decryptWebhookSecret, deliverWebhookEvent, dispatchWorkspaceWebhooks } from '../services/workspace-webhooks.js'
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
  const transport = {
    dnsLookup: async (host: string) => [{ address: host === 'rebind.example.com' ? '10.0.0.5' : '8.8.8.8' }],
    fetchImpl: (async (url: string, init: RequestInit) => {
      deliveries.push({ url: String(url), headers: init.headers as Record<string, string>, body: String(init.body), redirect: init.redirect })
      return new Response('{}', { status: respondStatus })
    }) as typeof fetch
  }
  registerWebhookRoutes(app, db, { ...transport, testLimiter: new UserRateLimiter(2, 60 * 60 * 1000) })
  registerShareLinkRoutes(app, db)
  registerWorkspaceScanRoutes(app, db)
  registerBrowserScanRoutes(app, db, DEFAULT_BROWSER_SCAN_UPLOAD_LIMITS, undefined, undefined, undefined, { durable: true, webhookDelivery: transport })
  const auth = (value: string | null) => (value ? { authorization: `Bearer ${value}` } : {})
  return {
    pool,
    query,
    transport,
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
    app,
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

suite('webhook deliveries: history, retention, RBAC and redelivery', async () => {
  const h = await seeded()
  try {
    const base = `/api/workspaces/${W1}/webhooks`
    const good = { name: 'CI', url: 'https://hooks.example.com/atlasmith', events: ['scan.completed', 'rules.violation'] }
    const w = (await h.call('u1', 'POST', base, good)).json().webhook
    const other = (await h.call('u1', 'POST', base, { ...good, name: 'Other' })).json().webhook
    const list = `${base}/${w.id}/deliveries`

    assert.equal((await h.call(null, 'GET', list)).statusCode, 401)
    const member = await h.call('u3', 'GET', list)
    assert.equal(member.statusCode, 403)
    assert.equal(member.json().code, 'FORBIDDEN')
    assert.equal((await h.call('u4', 'GET', list)).statusCode, 404)
    assert.equal((await h.call('u4', 'GET', `/api/workspaces/${W2}/webhooks/${w.id}/deliveries`)).statusCode, 404)
    assert.equal((await h.call('u1', 'GET', `${base}/nope/deliveries`)).statusCode, 400)
    for (const bad of ['0', '51', 'abc', '-1', '1.5', '']) {
      assert.equal((await h.call('u1', 'GET', `${list}?limit=${bad}`)).statusCode, 400, bad)
    }
    assert.deepEqual((await h.call('u1', 'GET', list)).json(), { success: true, deliveries: [] })

    assert.equal((await h.call('u1', 'POST', `${base}/${w.id}/test`)).statusCode, 200)
    const first = (await h.call('u2', 'GET', list)).json().deliveries
    assert.equal(first.length, 1)
    const original = first[0]
    assert.deepEqual(Object.keys(original).sort(), ['createdAt', 'delivered', 'durationMs', 'error', 'event', 'id', 'payload', 'statusCode', 'webhookId'])
    assert.deepEqual([original.webhookId, original.event, original.statusCode, original.delivered, original.error], [w.id, 'webhook.test', 200, true, null])
    assert.ok(Number.isInteger(original.durationMs) && original.durationMs >= 0)
    assert.deepEqual(original.payload, JSON.parse(h.deliveries[0].body))

    const redeliver = `${list}/${original.id}/redeliver`
    assert.equal((await h.call(null, 'POST', redeliver)).statusCode, 401)
    assert.equal((await h.call('u3', 'POST', redeliver)).statusCode, 403)
    h.setStatus(202)
    const re = await h.call('u1', 'POST', redeliver)
    assert.equal(re.statusCode, 200, re.body)
    const again = re.json().delivery
    assert.notEqual(again.id, original.id)
    assert.deepEqual([again.event, again.payload, again.statusCode, again.delivered], [original.event, original.payload, 202, true])
    const sent = h.deliveries.at(-1)!
    assert.equal(sent.headers['x-atlasmith-event'], 'webhook.test')
    assert.equal(sent.headers['x-atlasmith-signature'], `sha256=${createHmac('sha256', w.secret).update(sent.body).digest('hex')}`)
    assert.deepEqual(JSON.parse(sent.body), original.payload)
    assert.equal(sent.redirect, 'manual')
    const hook = (await h.pool.query('SELECT last_triggered_at, last_status_code FROM workspace_webhooks WHERE id = $1', [w.id])).rows[0]
    assert.ok(hook.last_triggered_at)
    assert.equal(hook.last_status_code, 202)

    // Shared limiter: u1 used one test + one redelivery.
    const limited = await h.call('u1', 'POST', redeliver)
    assert.equal(limited.statusCode, 429)
    assert.ok(limited.headers['retry-after'])
    assert.equal((await h.call('u1', 'POST', `${base}/${w.id}/test`)).statusCode, 429)

    assert.equal((await h.call('u4', 'POST', `/api/workspaces/${W2}/webhooks/${w.id}/deliveries/${original.id}/redeliver`)).statusCode, 404)
    assert.equal((await h.call('u2', 'POST', `${base}/${other.id}/deliveries/${original.id}/redeliver`)).statusCode, 404)
    assert.equal((await h.call('u2', 'POST', `${list}/${randomUUID()}/redeliver`)).statusCode, 404)

    // Retention: keep the latest 50 per webhook.
    await h.pool.query(
      `INSERT INTO workspace_webhook_deliveries (id, webhook_id, workspace_id, event, payload_json, status_code, delivered, duration_ms, created_at)
       SELECT gen_random_uuid()::text, $1, $2, 'scan.completed', '{}'::jsonb, 200, true, 1, NOW() - (n * INTERVAL '1 minute')
       FROM generate_series(1, 55) AS n`, [w.id, W1])
    h.setStatus(500)
    // u2 has used both limiter slots; use a direct delivery to trigger pruning.
    const stored = (await h.pool.query('SELECT id, url, secret_ciphertext FROM workspace_webhooks WHERE id = $1', [w.id])).rows[0]
    await deliverWebhookEvent(
      async (text, params = []) => {
        const result = await h.pool.query(text, params as unknown[])
        return { rows: result.rows, rowCount: result.rowCount }
      },
      stored, 'scan.completed', { event: 'scan.completed' },
      { dnsLookup: async () => [{ address: '8.8.8.8' }], fetchImpl: (async () => new Response('', { status: 500 })) as typeof fetch }
    )
    assert.equal((await h.pool.query('SELECT COUNT(*)::int AS n FROM workspace_webhook_deliveries WHERE webhook_id = $1', [w.id])).rows[0].n, 50)
    const all = await h.call('u1', 'GET', `${list}?limit=50`)
    assert.equal(all.statusCode, 200)
    const items = all.json().deliveries as Array<{ id: string; createdAt: string; statusCode: number; delivered: boolean; error: string | null }>
    assert.equal(items.length, 50)
    assert.deepEqual([items[0].statusCode, items[0].delivered, items[0].error], [500, false, 'Endpoint responded with HTTP 500.'])
    assert.deepEqual([items[1].id, items[2].id], [again.id, original.id])
    const times = items.map(i => Date.parse(i.createdAt))
    assert.deepEqual(times, [...times].sort((a, b) => b - a))
    assert.equal((await h.call('u1', 'GET', list)).json().deliveries.length, 20)
    assert.equal((await h.call('u1', 'GET', `${list}?limit=1`)).json().deliveries.length, 1)
    assert.ok(!all.body.includes(w.secret) && !all.body.includes('sha256='))

    assert.equal((await h.call('u1', 'DELETE', `${base}/${w.id}`)).statusCode, 200)
    assert.equal((await h.pool.query('SELECT 1 FROM workspace_webhook_deliveries WHERE webhook_id = $1', [w.id])).rowCount, 0)
  } finally {
    await h.close()
  }
})

suite('browser scan completion delivers scan.completed and rules.violation once; idempotent replay does not', async () => {
  const h = await seeded()
  try {
    const base = `/api/workspaces/${W1}/webhooks`
    const w = (await h.call('u1', 'POST', base, {
      name: 'Scans', url: 'https://hooks.example.com/scans', events: ['scan.completed', 'rules.violation']
    })).json().webhook
    const graph = JSON.parse(GRAPH)
    graph.architecture = {
      config: 'atlasmith.yml',
      modules: [{ name: 'app', paths: ['**'] }],
      unassigned: [],
      summary: { violations: 1, unassignedFiles: 0 }
    }
    const upload = () => h.app.inject({
      method: 'POST',
      url: `/api/workspaces/${W1}/scans/browser?project_id=${P1}`,
      headers: { authorization: 'Bearer s-u1', 'content-type': 'application/json', 'idempotency-key': 'webhook-scan-1' },
      payload: JSON.stringify(graph)
    })
    const rows = async () => (await h.pool.query(
      'SELECT event, payload_json, delivered, status_code FROM workspace_webhook_deliveries WHERE webhook_id = $1 ORDER BY event', [w.id]
    )).rows

    const first = await upload()
    assert.equal(first.statusCode, 201, first.body)
    const scanId = first.json().scan.id
    for (let i = 0; i < 100 && (await rows()).length < 2; i++) await new Promise(resolve => setTimeout(resolve, 20))
    const recorded = await rows()
    assert.deepEqual(recorded.map(r => r.event), ['rules.violation', 'scan.completed'])
    for (const row of recorded) {
      assert.equal(row.delivered, true)
      assert.equal(row.status_code, 200)
      assert.deepEqual(
        [row.payload_json.workspaceId, row.payload_json.scanId, row.payload_json.projectId, row.payload_json.source, row.payload_json.driftCount],
        [W1, scanId, P1, 'browser', 1]
      )
    }
    assert.deepEqual(h.deliveries.map(d => d.headers['x-atlasmith-event']).sort(), ['rules.violation', 'scan.completed'])
    for (const d of h.deliveries) {
      assert.equal(d.headers['x-atlasmith-signature'], `sha256=${createHmac('sha256', w.secret).update(d.body).digest('hex')}`)
    }

    const replay = await upload()
    assert.equal(replay.statusCode, 201, replay.body)
    assert.equal(replay.json().scan.id, scanId)
    await new Promise(resolve => setTimeout(resolve, 100))
    assert.equal(h.deliveries.length, 2)
    assert.equal((await rows()).length, 2)
  } finally {
    await h.close()
  }
})

function driftGraph(): string {
  const graph = JSON.parse(GRAPH)
  graph.architecture = {
    config: 'atlasmith.yml',
    modules: [{ name: 'app', paths: ['**'] }],
    unassigned: [],
    summary: { violations: 1, unassignedFiles: 0 }
  }
  return JSON.stringify(graph)
}

suite('workspace webhooks: project filter CRUD, validation and scan dispatch', async () => {
  const h = await seeded()
  try {
    const base = `/api/workspaces/${W1}/webhooks`
    const good = { name: 'Scoped', url: 'https://hooks.example.com/scoped', events: ['scan.completed', 'rules.violation'] }
    const stored = async (id: string) => (await h.pool.query('SELECT project_ids FROM workspace_webhooks WHERE id = $1', [id])).rows[0].project_ids

    const created = await h.call('u1', 'POST', base, { ...good, projectIds: [PR, P1, PR, P1] })
    assert.equal(created.statusCode, 201, created.body)
    const scoped = created.json().webhook
    assert.deepEqual(scoped.projectIds, [PR, P1])
    assert.deepEqual(await stored(scoped.id), [PR, P1])

    const patch = async (payload: unknown) => {
      const res = await h.call('u2', 'PATCH', `${base}/${scoped.id}`, payload)
      assert.equal(res.statusCode, 200, res.body)
      return res.json().webhook.projectIds
    }
    assert.deepEqual(await patch({ name: 'Still scoped' }), [PR, P1])
    assert.deepEqual(await patch({ projectIds: [] }), [])
    assert.equal(await stored(scoped.id), null)
    assert.deepEqual(await patch({ projectIds: [P1, P1] }), [P1])
    assert.deepEqual(await patch({ projectIds: null }), [])
    assert.equal(await stored(scoped.id), null)

    for (const projectIds of [undefined, null, []]) {
      const res = await h.call('u1', 'POST', base, { ...good, name: 'Unfiltered', ...(projectIds !== undefined ? { projectIds } : {}) })
      assert.equal(res.statusCode, 201, res.body)
      assert.deepEqual(res.json().webhook.projectIds, [])
      assert.equal(await stored(res.json().webhook.id), null)
      assert.equal((await h.call('u1', 'DELETE', `${base}/${res.json().webhook.id}`)).statusCode, 200)
    }

    assert.deepEqual(await patch({ projectIds: [P1] }), [P1])
    for (const projectIds of ['x', P1, {}, 1, true, [1], [null], ['nope'], [P1, 'nope']]) {
      assert.equal((await h.call('u1', 'POST', base, { ...good, projectIds })).statusCode, 400, JSON.stringify(projectIds))
      assert.equal((await h.call('u1', 'PATCH', `${base}/${scoped.id}`, { projectIds })).statusCode, 400, JSON.stringify(projectIds))
    }
    for (const missing of [P2, randomUUID()]) {
      for (const res of [
        await h.call('u1', 'POST', base, { ...good, projectIds: [P1, missing] }),
        await h.call('u1', 'PATCH', `${base}/${scoped.id}`, { name: 'Should not change', projectIds: [missing] })
      ]) {
        assert.equal(res.statusCode, 404, res.body)
        assert.deepEqual(res.json(), { success: false, code: 'PROJECT_NOT_FOUND', message: 'Project not found.' })
      }
    }
    assert.deepEqual(await stored(scoped.id), [P1])

    const all = (await h.call('u1', 'POST', base, { ...good, name: 'All', url: 'https://hooks.example.com/all' })).json().webhook
    const empty = (await h.call('u1', 'POST', base, { ...good, name: 'Empty', url: 'https://hooks.example.com/empty' })).json().webhook
    await h.pool.query(`UPDATE workspace_webhooks SET project_ids = '{}' WHERE id = $1`, [empty.id])
    const listed = (await h.call('u1', 'GET', base)).json().webhooks as Array<{ id: string; name: string; projectIds: string[] }>
    assert.equal(listed.length, 3)
    assert.deepEqual(listed.find(w => w.id === scoped.id)?.projectIds, [P1])
    assert.equal(listed.find(w => w.id === scoped.id)?.name, 'Still scoped')
    assert.deepEqual(listed.find(w => w.id === all.id)?.projectIds, [])
    assert.deepEqual(listed.find(w => w.id === empty.id)?.projectIds, [])

    // Free the seeded scans so the three uploads fit within the plan limit.
    await h.pool.query('DELETE FROM workspace_scans WHERE workspace_id = $1', [W1])
    const run = async (project: string | null, expectedHooks: string[]) => {
      const res = await h.app.inject({
        method: 'POST',
        url: `/api/workspaces/${W1}/scans/browser${project ? `?project_id=${project}` : ''}`,
        headers: { authorization: 'Bearer s-u1', 'content-type': 'application/json' },
        payload: driftGraph()
      })
      assert.equal(res.statusCode, 201, res.body)
      const scanId = res.json().scan.id
      const rows = async () => (await h.pool.query(
        `SELECT webhook_id, event FROM workspace_webhook_deliveries WHERE payload_json->>'scanId' = $1`, [scanId]
      )).rows.map(r => `${r.webhook_id}:${r.event}`).sort()
      const expected = expectedHooks.flatMap(id => [`${id}:rules.violation`, `${id}:scan.completed`]).sort()
      for (let i = 0; i < 100 && (await rows()).length < expected.length; i++) await new Promise(resolve => setTimeout(resolve, 20))
      await new Promise(resolve => setTimeout(resolve, 100))
      assert.deepEqual(await rows(), expected, `project ${project}`)
    }
    await run(P1, [scoped.id, all.id, empty.id])
    await run(PR, [all.id, empty.id])
    await run(null, [all.id, empty.id])

    // Manual test deliveries are not scan events and still reach a scoped webhook.
    const manual = await h.call('u1', 'POST', `${base}/${scoped.id}/test`)
    assert.equal(manual.statusCode, 200, manual.body)
    assert.equal(manual.json().delivered, true)
  } finally {
    await h.close()
  }
})

suite('workspace webhooks: rotate signing secret with RBAC, audit and preserved history', async () => {
  const h = await seeded()
  try {
    const base = `/api/workspaces/${W1}/webhooks`
    const w = (await h.call('u1', 'POST', base, {
      name: 'Rotate', url: 'https://hooks.example.com/rotate', events: ['scan.completed', 'rules.violation'], projectIds: [P1]
    })).json().webhook
    const foreign = (await h.call('u4', 'POST', `/api/workspaces/${W2}/webhooks`, {
      name: 'Foreign', url: 'https://hooks.example.com/foreign', events: ['scan.completed']
    })).json().webhook
    const rotate = `${base}/${w.id}/rotate-secret`
    const signature = (secret: string, body: string) => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`

    assert.equal((await h.call('u1', 'POST', `${base}/${w.id}/test`)).statusCode, 200)
    const history = async () => (await h.pool.query('SELECT * FROM workspace_webhook_deliveries WHERE webhook_id = $1 ORDER BY created_at, id', [w.id])).rows
    const before = await history()
    assert.equal(before.length, 1)
    await h.pool.query(`UPDATE workspace_webhooks SET updated_at = NOW() - INTERVAL '1 day' WHERE id = $1`, [w.id])
    const original = (await h.pool.query('SELECT * FROM workspace_webhooks WHERE id = $1', [w.id])).rows[0]

    assert.equal((await h.call(null, 'POST', rotate)).statusCode, 401)
    assert.equal((await h.call('u1', 'POST', `${base}/nope/rotate-secret`)).statusCode, 400)
    assert.equal((await h.call('u1', 'POST', `/api/workspaces/nope/webhooks/${w.id}/rotate-secret`)).statusCode, 400)
    const member = await h.call('u3', 'POST', rotate)
    assert.equal(member.statusCode, 403)
    assert.equal(member.json().code, 'FORBIDDEN')
    for (const [user, path] of [
      ['u4', rotate],
      ['u1', `${base}/${foreign.id}/rotate-secret`],
      ['u1', `${base}/${randomUUID()}/rotate-secret`],
      ['u1', `/api/workspaces/${randomUUID()}/webhooks/${w.id}/rotate-secret`]
    ]) assert.equal((await h.call(user!, 'POST', path!)).statusCode, 404)
    assert.equal((await h.pool.query('SELECT secret_hash FROM workspace_webhooks WHERE id = $1', [w.id])).rows[0].secret_hash, original.secret_hash)

    const rotated = await h.call('u1', 'POST', rotate)
    assert.equal(rotated.statusCode, 200, rotated.body)
    const body = rotated.json()
    const secret: string = body.signingSecret
    assert.deepEqual(Object.keys(body).sort(), ['signingSecret', 'success', 'webhook'])
    assert.equal(body.success, true)
    assert.match(secret, /^whsec_[A-Za-z0-9_-]{43}$/)
    assert.notEqual(secret, w.secret)
    assert.equal(body.webhook.id, w.id)
    assert.equal(body.webhook.secretPrefix, secret.slice(0, 12))
    assert.deepEqual(body.webhook.projectIds, [P1])
    assert.ok(!('secret' in body.webhook))
    assert.equal(rotated.body.split(secret).length - 1, 1)

    const current = (await h.pool.query('SELECT * FROM workspace_webhooks WHERE id = $1', [w.id])).rows[0]
    assert.equal(current.secret_hash, hash(secret))
    assert.equal(current.secret_prefix, secret.slice(0, 12))
    assert.equal(decryptWebhookSecret(current.secret_ciphertext), secret)
    assert.notEqual(current.secret_ciphertext, original.secret_ciphertext)
    assert.ok(new Date(current.updated_at).getTime() > new Date(original.updated_at).getTime())
    assert.deepEqual(await history(), before)

    h.deliveries.length = 0
    const t = await h.call('u1', 'POST', `${base}/${w.id}/test`)
    assert.equal(t.statusCode, 200, t.body)
    const payload = { workspaceId: W1, scanId: SCAN, projectId: P1, source: 'upload', driftCount: 1, completedAt: new Date().toISOString() }
    await dispatchWorkspaceWebhooks(h.query, W1, 'scan.completed', { event: 'scan.completed', ...payload }, h.transport)
    const redelivery = await h.call('u2', 'POST', `${base}/${w.id}/deliveries/${before[0].id}/redeliver`)
    assert.equal(redelivery.statusCode, 200, redelivery.body)
    assert.deepEqual(h.deliveries.map(d => d.headers['x-atlasmith-event']), ['webhook.test', 'scan.completed', 'webhook.test'])
    for (const d of h.deliveries) {
      assert.equal(d.headers['x-atlasmith-signature'], signature(secret, d.body))
      assert.notEqual(d.headers['x-atlasmith-signature'], signature(w.secret, d.body))
    }

    const admin = await h.call('u2', 'POST', rotate)
    assert.equal(admin.statusCode, 200, admin.body)
    const adminSecret: string = admin.json().signingSecret
    assert.match(adminSecret, /^whsec_/)
    assert.ok(adminSecret !== secret && adminSecret !== w.secret)
    assert.equal(admin.json().webhook.secretPrefix, adminSecret.slice(0, 12))

    const list = await h.call('u1', 'GET', base)
    for (const value of [w.secret, secret, adminSecret, 'signingSecret']) assert.ok(!list.body.includes(value))

    const audit = (await h.pool.query(
      `SELECT actor_user_id, target_type, target_id, details FROM audit_events WHERE workspace_id = $1 AND action = 'webhook.secret_rotated' ORDER BY created_at, id`,
      [W1]
    )).rows
    assert.equal(audit.length, 2)
    assert.deepEqual(audit.map(a => [a.actor_user_id, a.target_type, a.target_id]), [['u1', 'webhook', w.id], ['u2', 'webhook', w.id]])
    assert.deepEqual(audit[0].details, { secret_prefix: secret.slice(0, 12) })
    for (const value of [w.secret, secret, adminSecret, current.secret_hash, current.secret_ciphertext]) {
      assert.ok(!JSON.stringify(audit).includes(value))
    }
  } finally {
    await h.close()
  }
})
