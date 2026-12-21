import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import Fastify from 'fastify'
import pg from 'pg'
import { applyMigrations } from '../db/migrations.js'
import type { WorkspaceDatabase, WorkspaceQuery } from '../db/types.js'
import { UserRateLimiter } from './browser-scan-routes.js'
import { registerShareLinkRoutes } from './share-link-routes.js'

/** Atlasmith share links over HTTP on real PostgreSQL. Runs when PG_SCAN_QUEUE_TEST_URL is set. */
const url = process.env.PG_SCAN_QUEUE_TEST_URL
const suite = url ? test : test.skip
const GRAPH = readFileSync(join(process.cwd(), '../../packages/test-fixtures/esm-reexport/expected/graph.json'), 'utf8')
const REPORT = JSON.stringify({ schemaVersion: '1', findings: [] })
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const W1: string = randomUUID(), W2: string = randomUUID(), P1: string = randomUUID(), PR: string = randomUUID()
const SCAN: string = randomUUID(), RUNNING: string = randomUUID(), RESTRICTED: string = randomUUID(), OTHER_WS: string = randomUUID()

async function seeded(limit = 1000) {
  const admin = new pg.Client({ connectionString: url })
  await admin.connect()
  const name = `share_links_test_${process.pid}_${Math.random().toString(36).slice(2, 8)}`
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
    await pool.query(`INSERT INTO users (id, full_name, email, company, password, verified) VALUES ($1, $1, $2, 'C', 'x', true)`, [id, `${id}@secret-mail.test`])
    await pool.query(`INSERT INTO auth_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, NOW() + INTERVAL '1 day')`, [hash(`s-${id}`), id])
  }
  await pool.query(`INSERT INTO workspaces (id, name, created_by) VALUES ($1, 'W1', 'u1'), ($2, 'W2', 'u4')`, [W1, W2])
  await pool.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, 'u1', 'owner'), ($1, 'u2', 'admin'), ($1, 'u3', 'member'), ($2, 'u4', 'owner')`, [W1, W2])
  await pool.query(`INSERT INTO projects (id, workspace_id, name, created_by) VALUES ($1, $2, 'Atlas Demo', 'u1')`, [P1, W1])
  await pool.query(`INSERT INTO projects (id, workspace_id, name, created_by, access_restricted) VALUES ($1, $2, 'Hidden', 'u1', true)`, [PR, W1])
  const scan = (id: string, ws: string, project: string | null, status: string, graph: string | null, by: string) => pool.query(
    `INSERT INTO workspace_scans (id, workspace_id, requested_by, source, project_id, status, graph_json, report_json)
     VALUES ($1, $2, $6, 'browser', $3, $4, $5::jsonb, $7::jsonb)`,
    [id, ws, project, status, graph, by, graph ? REPORT : null]
  )
  await scan(SCAN, W1, P1, 'succeeded', GRAPH, 'u1')
  await scan(RUNNING, W1, P1, 'running', null, 'u1')
  await scan(RESTRICTED, W1, PR, 'succeeded', GRAPH, 'u1')
  await scan(OTHER_WS, W2, null, 'succeeded', GRAPH, 'u4')
  const app = Fastify({ logger: false })
  registerShareLinkRoutes(app, db, { publicLimiter: new UserRateLimiter(limit, 60_000) })
  const as = (user: string | null) => (user ? { authorization: `Bearer s-${user}` } : {})
  const base = (ws = W1, scanId = SCAN) => `/api/workspaces/${ws}/scans/${scanId}/share-links`
  return {
    pool, app,
    create: (user: string | null, payload: unknown = {}, ws = W1, scanId = SCAN) =>
      app.inject({ method: 'POST', url: base(ws, scanId), headers: as(user), payload: payload as object }),
    list: (user: string | null, ws = W1, scanId = SCAN) => app.inject({ method: 'GET', url: base(ws, scanId), headers: as(user) }),
    revoke: (user: string | null, linkId: string) => app.inject({ method: 'DELETE', url: `${base()}/${linkId}`, headers: as(user) }),
    shared: (token: string) => app.inject({ method: 'GET', url: `/api/shared/${encodeURIComponent(token)}` }),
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

suite('share links: create/list/revoke, RBAC, public read, isolation and audit', async () => {
  const h = await seeded()
  try {
    assert.equal((await h.pool.query(`SELECT 1 FROM schema_migrations WHERE version = '020_scan_share_links'`)).rowCount, 1)

    const created = await h.create('u1', { label: ' Demo ', expiresInDays: 7 })
    assert.equal(created.statusCode, 201, created.body)
    const link = created.json().shareLink
    assert.match(link.token, /^[A-Za-z0-9_-]{43}$/)
    assert.equal(link.label, 'Demo')
    assert.ok(Date.parse(link.expiresAt) > Date.now() + 6 * 86_400_000)
    const stored = (await h.pool.query('SELECT * FROM scan_share_links WHERE id = $1', [link.id])).rows[0]
    assert.equal(stored.token_hash, hash(link.token))
    assert.ok(!JSON.stringify(stored).includes(link.token), 'only the hash is stored')

    // Public read: exact, read-only payload with security headers and no leaks.
    const pub = await h.shared(link.token)
    assert.equal(pub.statusCode, 200, pub.body)
    assert.equal(pub.headers['cache-control'], 'no-store')
    assert.equal(pub.headers['referrer-policy'], 'no-referrer')
    assert.equal(pub.headers['x-content-type-options'], 'nosniff')
    const body = pub.json()
    assert.deepEqual(Object.keys(body).sort(), ['graph', 'report', 'scan', 'success'])
    assert.deepEqual(body.scan, { id: SCAN, createdAt: body.scan.createdAt, label: 'Demo', projectName: 'Atlas Demo' })
    assert.deepEqual(body.graph, JSON.parse(GRAPH))
    for (const secret of ['@secret-mail.test', link.token, stored.token_hash, W1, 'u1', 'workspace_id', 'token', 'sourceText', 'docSummary']) {
      assert.ok(!pub.body.includes(`"${secret}"`) && !pub.body.includes(secret === 'u1' ? '"u1"' : secret), `leaked ${secret}`)
    }

    // Admin can create; list never exposes tokens/hashes/emails.
    const second = (await h.create('u2', {})).json().shareLink
    assert.equal(second.label, null)
    assert.equal(second.expiresAt, null)
    const list = await h.list('u2')
    assert.equal(list.statusCode, 200)
    assert.deepEqual(list.json().shareLinks.map((l: { id: string }) => l.id), [second.id, link.id])
    assert.deepEqual(Object.keys(list.json().shareLinks[0]).sort(), ['createdAt', 'createdBy', 'expiresAt', 'id', 'label', 'lastAccessedAt', 'revokedAt', 'viewCount'])
    for (const leak of [link.token, second.token, stored.token_hash, '@secret-mail.test']) assert.ok(!list.body.includes(leak))

    // RBAC + validation.
    assert.equal((await h.create(null)).statusCode, 401)
    assert.equal((await h.create('u3')).statusCode, 403)
    assert.equal((await h.list('u3')).statusCode, 403)
    assert.equal((await h.create('u4')).statusCode, 404, 'non-member')
    assert.equal((await h.create('u1', {}, 'nope')).statusCode, 400)
    assert.equal((await h.create('u1', {}, W1, 'nope')).statusCode, 400)
    assert.equal((await h.create('u1', { label: 'x'.repeat(121) })).statusCode, 400)
    assert.equal((await h.create('u1', { expiresInDays: 91 })).statusCode, 400)
    assert.equal((await h.create('u1', {}, W1, OTHER_WS)).statusCode, 404, 'scan from another workspace')
    assert.equal((await h.create('u1', {}, W1, randomUUID())).statusCode, 404)
    assert.equal((await h.create('u1', {}, W1, RUNNING)).statusCode, 409, 'scan not ready')
    assert.equal((await h.create('u2', {}, W1, RESTRICTED)).statusCode, 201, 'admins see restricted projects')

    // Revoke: then public 404; second revoke 404; member forbidden.
    assert.equal((await h.revoke('u3', link.id)).statusCode, 403)
    const revoked = await h.revoke('u1', link.id)
    assert.equal(revoked.statusCode, 200)
    assert.ok(revoked.json().shareLink.revokedAt)
    assert.equal((await h.revoke('u1', link.id)).statusCode, 404)
    assert.equal((await h.revoke('u1', randomUUID())).statusCode, 404)
    assert.equal((await h.revoke('u1', 'nope')).statusCode, 400)
    const gone = await h.shared(link.token)
    assert.equal(gone.statusCode, 404)

    // Expired, unknown and malformed tokens: identical 404.
    await h.pool.query(`UPDATE scan_share_links SET expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1`, [second.id])
    const expired = await h.shared(second.token)
    for (const res of [expired, await h.shared('A'.repeat(43)), await h.shared('not-a-token'), await h.shared('x'.repeat(90))]) {
      assert.equal(res.statusCode, 404)
      assert.equal(res.body, gone.body)
    }

    // Audit: created x3 (incl. restricted) + revoked x1, details never contain token or hash.
    const audit = await h.pool.query(`SELECT action, target_type, target_id, details FROM audit_events WHERE workspace_id = $1 ORDER BY created_at`, [W1])
    assert.deepEqual(audit.rows.map(r => r.action).sort(), ['share_link.created', 'share_link.created', 'share_link.created', 'share_link.revoked'])
    assert.ok(audit.rows.every(r => r.target_type === 'share_link'))
    const auditText = JSON.stringify(audit.rows)
    for (const leak of [link.token, second.token, stored.token_hash]) assert.ok(!auditText.includes(leak))
  } finally {
    await h.close()
  }
})

suite('public share endpoint is rate limited per IP (429)', async () => {
  const h = await seeded(3)
  try {
    const token = (await h.create('u1')).json().shareLink.token as string
    for (let i = 0; i < 3; i++) assert.equal((await h.shared(token)).statusCode, 200)
    const limited = await h.shared(token)
    assert.equal(limited.statusCode, 429)
    assert.ok(Number(limited.headers['retry-after']) > 0)
    assert.equal(limited.headers['cache-control'], 'no-store')
  } finally {
    await h.close()
  }
})

suite('share link view stats: active views count atomically; revoked/expired/unknown/unviewable do not', async () => {
  const h = await seeded()
  try {
    const created = (await h.create('u1')).json().shareLink
    assert.equal(created.viewCount, 0)
    assert.equal(created.lastAccessedAt, null)
    const stats = async (id: string) => {
      const link = (await h.list('u1')).json().shareLinks.find((l: { id: string }) => l.id === id)
      return { viewCount: link.viewCount as number, lastAccessedAt: link.lastAccessedAt as string | null }
    }

    const views = await Promise.all(Array.from({ length: 5 }, () => h.shared(created.token)))
    assert.ok(views.every(v => v.statusCode === 200))
    assert.ok(!views[0].body.includes('viewCount') && !views[0].body.includes('last_accessed'))
    const after = await stats(created.id)
    assert.equal(after.viewCount, 5, 'concurrent views all counted')
    assert.ok(after.lastAccessedAt && Date.parse(after.lastAccessedAt) <= Date.now())

    // Scan no longer viewable: 404, no increment.
    await h.pool.query(`UPDATE workspace_scans SET graph_json = NULL WHERE id = $1`, [SCAN])
    assert.equal((await h.shared(created.token)).statusCode, 404)
    assert.deepEqual(await stats(created.id), after)
    await h.pool.query(`UPDATE workspace_scans SET graph_json = '{}'::jsonb WHERE id = $1`, [SCAN])

    // Expired: 404, unchanged.
    const expiring = (await h.create('u1')).json().shareLink
    await h.pool.query(`UPDATE scan_share_links SET expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1`, [expiring.id])
    assert.equal((await h.shared(expiring.token)).statusCode, 404)
    assert.deepEqual(await stats(expiring.id), { viewCount: 0, lastAccessedAt: null })

    // Revoked: 404, unchanged.
    assert.equal((await h.revoke('u1', created.id)).statusCode, 200)
    assert.equal((await h.shared(created.token)).statusCode, 404)
    assert.deepEqual(await stats(created.id), after)

    // Unknown and malformed tokens touch nothing.
    assert.equal((await h.shared('B'.repeat(43))).statusCode, 404)
    assert.equal((await h.shared('bad')).statusCode, 404)
    const total = await h.pool.query('SELECT SUM(view_count)::int AS n FROM scan_share_links')
    assert.equal(total.rows[0].n, 5)
  } finally {
    await h.close()
  }
})
