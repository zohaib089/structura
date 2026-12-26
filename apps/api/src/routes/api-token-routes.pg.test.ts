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
import { registerWorkspaceRulesRoutes } from './workspace-rules-routes.js'
import { registerWorkspaceScanRoutes } from './scan-routes.js'
import { registerBrowserScanRoutes, DEFAULT_BROWSER_SCAN_UPLOAD_LIMITS } from './browser-scan-routes.js'

/** Atlasmith workspace API tokens + Bearer atm_ auth on scan read endpoints, on real PostgreSQL. */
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
  const name = `api_tokens_test_${process.pid}_${Math.random().toString(36).slice(2, 8)}`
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
  registerWorkspaceRulesRoutes(app, db)
  registerWorkspaceScanRoutes(app, db)
  registerBrowserScanRoutes(app, db, DEFAULT_BROWSER_SCAN_UPLOAD_LIMITS, undefined, undefined, undefined, { durable: true })
  const auth = (value: string | null) => (value ? { authorization: `Bearer ${value}` } : {})
  return {
    pool,
    app,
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
    read: (bearer: string | null, path: string) => app.inject({ method: 'GET', url: path, headers: auth(bearer) }),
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

suite('api tokens: create/list/revoke, one-time token, no hash leak, validation, status and RBAC', async () => {
  const h = await seeded()
  try {
    assert.equal((await h.pool.query(`SELECT 1 FROM schema_migrations WHERE version = '024_workspace_api_tokens'`)).rowCount, 1)
    const created = await h.create('u1', { label: ' CI ', expiresInDays: 30 })
    assert.equal(created.statusCode, 201, created.body)
    const t = created.json().apiToken
    assert.match(t.token, /^atm_/)
    assert.equal(t.tokenPrefix, t.token.slice(0, 12))
    assert.deepEqual([t.label, t.scopes, t.status, t.lastUsedAt, t.revokedAt], ['CI', ['scans:read'], 'active', null, null])
    assert.ok(Date.parse(t.expiresAt) > Date.now() + 29 * 86_400_000)
    const stored = (await h.pool.query('SELECT * FROM workspace_api_tokens WHERE id = $1', [t.id])).rows[0]
    assert.equal(stored.token_hash, hash(t.token))
    assert.ok(!JSON.stringify(stored).includes(t.token))

    const admin = (await h.create('u2', { label: 'Writer', scopes: ['scans:write'] })).json().apiToken
    const list = await h.list('u2')
    assert.equal(list.statusCode, 200)
    assert.deepEqual(list.json().apiTokens.map((x: { id: string }) => x.id), [admin.id, t.id])
    for (const leak of [t.token, admin.token, stored.token_hash, 'token_hash', '"token"']) assert.ok(!list.body.includes(leak), leak)

    for (const bad of [{}, { label: '' }, { label: 'x'.repeat(121) }, { label: 'a', expiresInDays: 7 }, { label: 'a', scopes: ['admin'] }, { label: 'a', scopes: [] }]) {
      assert.equal((await h.create('u1', bad)).statusCode, 400, JSON.stringify(bad))
    }
    assert.equal((await h.create(null, { label: 'x' })).statusCode, 401)
    assert.equal((await h.create('u3', { label: 'x' })).statusCode, 403)
    assert.equal((await h.list('u3')).statusCode, 403)
    assert.equal((await h.create('u4', { label: 'x' })).statusCode, 404)
    assert.equal((await h.create('u1', { label: 'x' }, 'nope')).statusCode, 400)

    assert.equal((await h.revoke('u3', t.id)).statusCode, 403)
    const revoked = await h.revoke('u1', t.id)
    assert.equal(revoked.statusCode, 200)
    assert.equal(revoked.json().apiToken.status, 'revoked')
    assert.equal((await h.revoke('u1', randomUUID())).statusCode, 404)
    assert.equal((await h.revoke('u4', t.id, W2)).statusCode, 404, 'token not in that workspace')
    await h.pool.query(`UPDATE workspace_api_tokens SET expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1`, [admin.id])
    const statuses = (await h.list('u1')).json().apiTokens.map((x: { status: string }) => x.status)
    assert.deepEqual(statuses, ['expired', 'revoked'])

    const audit = await h.pool.query(`SELECT action, target_type, details FROM audit_events WHERE target_type = 'api_token' ORDER BY created_at`)
    assert.deepEqual(audit.rows.map(r => r.action), ['api_token.created', 'api_token.created', 'api_token.revoked'])
    const auditText = JSON.stringify(audit.rows)
    for (const leak of [t.token, admin.token, stored.token_hash]) assert.ok(!auditText.includes(leak))
  } finally {
    await h.close()
  }
})

suite('Bearer atm_ tokens on /scans/latest, /scans/trend and /scans/:scanId/export', async () => {
  const h = await seeded()
  try {
    const read = (await h.create('u1', { label: 'CI read' })).json().apiToken.token as string
    const writeOnly = (await h.create('u1', { label: 'CI write', scopes: ['scans:write'] })).json().apiToken.token as string
    const otherWs = (await h.create('u4', { label: 'W2' }, W2)).json().apiToken.token as string
    const latest = `/api/workspaces/${W1}/projects/${P1}/scans/latest`
    const trend = `/api/workspaces/${W1}/projects/${P1}/scans/trend`
    const exportCsv = `/api/workspaces/${W1}/scans/${SCAN}/export?format=csv`

    for (const path of [latest, trend, exportCsv]) {
      const res = await h.read(read, path)
      assert.equal(res.statusCode, 200, `${path} ${res.body}`)
    }
    assert.equal((await h.read(read, latest)).json().scan.scanId, SCAN)
    assert.match((await h.read(read, exportCsv)).body, /^section,severity/)
    const used = (await h.pool.query(`SELECT last_used_at FROM workspace_api_tokens WHERE label = 'CI read'`)).rows[0].last_used_at
    assert.ok(used && Date.now() - new Date(used).getTime() < 60_000)
    // Workspace-level token reads restricted projects of its own workspace.
    assert.equal((await h.read(read, `/api/workspaces/${W1}/projects/${PR}/scans/latest`)).statusCode, 200)

    for (const path of [latest, trend, exportCsv]) {
      assert.equal((await h.read(otherWs, path)).statusCode, 403, 'wrong workspace')
      assert.equal((await h.read(writeOnly, path)).statusCode, 403, 'missing scans:read')
      assert.equal((await h.read('atm_invalid', path)).statusCode, 401)
      assert.equal((await h.read(`atm_${'A'.repeat(43)}`, path)).statusCode, 401)
    }
    // No cross-workspace leak even with a valid token for W1 pointed at W2 data under W1's path.
    assert.equal((await h.read(read, `/api/workspaces/${W1}/projects/${P2}/scans/latest`)).statusCode, 404)
    assert.equal((await h.read(read, `/api/workspaces/${W1}/scans/${W2SCAN}/export?format=csv`)).statusCode, 404)
    assert.equal((await h.read(read, `/api/workspaces/${W2}/scans/${W2SCAN}/export?format=csv`)).statusCode, 403)

    await h.pool.query(`UPDATE workspace_api_tokens SET expires_at = NOW() - INTERVAL '1 second' WHERE label = 'CI read'`)
    assert.equal((await h.read(read, latest)).statusCode, 401, 'expired')
    await h.pool.query(`UPDATE workspace_api_tokens SET expires_at = NULL, revoked_at = NOW() WHERE label = 'CI read'`)
    assert.equal((await h.read(read, trend)).statusCode, 401, 'revoked')

    // Session auth still works without an atm_ bearer.
    assert.equal((await h.read('s-u1', latest)).statusCode, 200)
    assert.equal((await h.read(null, latest)).statusCode, 401)
    assert.equal((await h.read('s-u3', `/api/workspaces/${W1}/projects/${PR}/scans/latest`)).statusCode, 404, 'session member still scoped')
  } finally {
    await h.close()
  }
})

suite('Bearer atm_ tokens: scans:write browser upload and scans:read compare', async () => {
  const h = await seeded()
  try {
    const mk = async (user: string, body: object, ws = W1) => (await h.create(user, body, ws)).json().apiToken.token as string
    const writer = await mk('u2', { label: 'CI upload', scopes: ['scans:write'] })
    const reader = await mk('u1', { label: 'CI read' })
    const otherWs = await mk('u4', { label: 'W2 writer', scopes: ['scans:read', 'scans:write'] }, W2)

    const first = await h.upload(writer, W1, 'ci-run-1')
    assert.equal(first.statusCode, 201, first.body)
    const scanId = first.json().scan.id
    const row = (await h.pool.query('SELECT requested_by, project_id, report_json IS NOT NULL AS has_report FROM workspace_scans WHERE id = $1', [scanId])).rows[0]
    assert.deepEqual([row.requested_by, row.project_id, row.has_report], ['u2', P1, true])
    const again = await h.upload(writer, W1, 'ci-run-1')
    assert.equal(again.json().scan.id, scanId, 'Idempotency-Key preserved')
    const used = (await h.pool.query(`SELECT last_used_at FROM workspace_api_tokens WHERE label = 'CI upload'`)).rows[0].last_used_at
    assert.ok(used && Date.now() - new Date(used).getTime() < 60_000)

    assert.equal((await h.upload(reader)).statusCode, 403, 'scans:read only')
    assert.equal((await h.upload(otherWs, W1)).statusCode, 403, 'wrong workspace')
    assert.equal((await h.upload('atm_invalid')).statusCode, 401)
    const capped = await h.upload(writer)
    assert.equal(capped.statusCode, 403, 'free plan saved-scan cap still applies to token uploads')
    assert.equal(capped.json().code, 'PLAN_LIMIT_REACHED')

    const compare = `/api/workspaces/${W1}/projects/${P1}/scans/compare?base=${SCAN}&head=${scanId}`
    assert.equal((await h.read(reader, compare)).statusCode, 403, 'free plan gate preserved')
    assert.equal((await h.read(reader, compare)).json().code, 'PLAN_UPGRADE_REQUIRED')
    await h.pool.query(`UPDATE workspaces SET plan = 'pro' WHERE id = $1`, [W1])
    const ok = await h.read(reader, compare)
    assert.equal(ok.statusCode, 200, ok.body)
    assert.equal((await h.read(writer, compare)).statusCode, 403, 'scans:write only')
    assert.equal((await h.read(otherWs, compare)).statusCode, 403, 'wrong workspace')
    assert.equal((await h.read('s-u1', compare)).statusCode, 200, 'session compare unchanged')
    assert.equal((await h.upload('s-u1')).statusCode, 201, 'session upload unchanged')
    assert.equal((await h.upload(writer)).statusCode, 201, 'token upload after upgrade')

    await h.pool.query(`UPDATE workspace_api_tokens SET expires_at = NOW() - INTERVAL '1 second' WHERE label IN ('CI upload', 'CI read')`)
    assert.equal((await h.upload(writer)).statusCode, 401, 'expired upload')
    assert.equal((await h.read(reader, compare)).statusCode, 401, 'expired compare')
    await h.pool.query(`UPDATE workspace_api_tokens SET expires_at = NULL, revoked_at = NOW() WHERE label IN ('CI upload', 'CI read')`)
    assert.equal((await h.upload(writer)).statusCode, 401, 'revoked upload')
    assert.equal((await h.read(reader, compare)).statusCode, 401, 'revoked compare')

    // Creator deleted -> created_by NULL; requested_by is NOT NULL so the upload is refused cleanly.
    const orphan = await mk('u2', { label: 'Orphan', scopes: ['scans:write'] })
    await h.pool.query(`UPDATE workspace_api_tokens SET created_by = NULL WHERE label = 'Orphan'`)
    assert.equal((await h.upload(orphan)).statusCode, 403)
  } finally {
    await h.close()
  }
})

suite('api token rotation: preserves settings, revokes old token, audits, and enforces RBAC', async () => {
  const h = await seeded()
  try {
    const rotate = (user: string | null, id: string, ws = W1) => h.app.inject({
      method: 'POST',
      url: `/api/workspaces/${ws}/api-tokens/${id}/rotate`,
      headers: user ? { authorization: `Bearer s-${user}` } : {}
    })
    const rules = `/api/workspaces/${W1}/rules`
    const latest = `/api/workspaces/${W1}/projects/${P1}/scans/latest`
    const created = await h.create('u1', { label: 'CI deploy', scopes: ['scans:read', 'rules:read'], expiresInDays: 30 })
    assert.equal(created.statusCode, 201, created.body)
    const original = created.json().apiToken
    // Simulate a token that has already used part of its lifetime.
    await h.pool.query(
      `UPDATE workspace_api_tokens SET created_at = created_at - INTERVAL '10 days', expires_at = expires_at - INTERVAL '10 days' WHERE id = $1`,
      [original.id]
    )
    assert.equal((await h.read(original.token, rules)).statusCode, 200)

    assert.equal((await rotate(null, original.id)).statusCode, 401)
    const member = await rotate('u3', original.id)
    assert.equal(member.statusCode, 403)
    assert.equal(member.json().code, 'FORBIDDEN')
    for (const res of [await rotate('u1', 'nope'), await rotate('u1', original.id, 'nope')]) {
      assert.equal(res.statusCode, 400)
      assert.equal(res.json().code, 'INVALID_ID')
    }
    assert.equal((await rotate('u4', original.id)).statusCode, 404)
    assert.equal((await rotate('u1', randomUUID())).statusCode, 404)
    const foreign = (await h.create('u4', { label: 'Foreign' }, W2)).json().apiToken
    assert.equal((await rotate('u1', foreign.id)).statusCode, 404)

    const first = await rotate('u1', original.id)
    assert.equal(first.statusCode, 200, first.body)
    const a = first.json()
    assert.deepEqual(Object.keys(a).sort(), ['plaintext', 'rotatedFromTokenId', 'success', 'token'])
    assert.equal(a.success, true)
    assert.equal(a.rotatedFromTokenId, original.id)
    assert.match(a.plaintext, /^atm_[A-Za-z0-9_-]{43}$/)
    assert.notEqual(a.plaintext, original.token)
    assert.notEqual(a.token.id, original.id)
    assert.deepEqual([a.token.label, a.token.scopes, a.token.status], ['CI deploy', ['scans:read', 'rules:read'], 'active'])
    assert.equal(a.token.tokenPrefix, a.plaintext.slice(0, 12))
    assert.equal(Date.parse(a.token.expiresAt) - Date.parse(a.token.createdAt), 30 * 86_400_000)
    assert.ok(Date.parse(a.token.expiresAt) > Date.now() + 29 * 86_400_000)

    assert.equal((await h.read(original.token, rules)).statusCode, 401)
    assert.equal((await h.read(original.token, latest)).statusCode, 401)
    assert.equal((await h.read(a.plaintext, rules)).statusCode, 200)
    assert.equal((await h.read(a.plaintext, latest)).statusCode, 200)
    const write = await h.app.inject({
      method: 'PUT', url: rules, headers: { authorization: `Bearer ${a.plaintext}` }, payload: { rulesYaml: 'layers: []' }
    })
    assert.equal(write.statusCode, 403, 'rotation does not add scopes')

    const again = await rotate('u1', original.id)
    assert.equal(again.statusCode, 409)
    assert.equal(again.json().code, 'TOKEN_REVOKED')

    const second = await rotate('u2', a.token.id)
    assert.equal(second.statusCode, 200, second.body)
    const b = second.json()
    assert.equal(b.rotatedFromTokenId, a.token.id)
    assert.equal((await h.read(a.plaintext, rules)).statusCode, 401)
    assert.equal((await h.read(b.plaintext, rules)).statusCode, 200)
    assert.equal((await h.pool.query('SELECT created_by FROM workspace_api_tokens WHERE id = $1', [b.token.id])).rows[0].created_by, 'u2')

    const forever = (await h.create('u1', { label: 'No expiry', scopes: ['rules:read'], expiresInDays: null })).json().apiToken
    assert.equal(forever.expiresAt, null)
    const rotatedForever = await rotate('u2', forever.id)
    assert.equal(rotatedForever.statusCode, 200, rotatedForever.body)
    assert.equal(rotatedForever.json().token.expiresAt, null)
    assert.equal(rotatedForever.json().token.label, 'No expiry')

    const expired = (await h.create('u1', { label: 'Expired', expiresInDays: 30 })).json().apiToken
    await h.pool.query(
      `UPDATE workspace_api_tokens SET created_at = NOW() - INTERVAL '31 days', expires_at = NOW() - INTERVAL '1 day' WHERE id = $1`,
      [expired.id]
    )
    const expiredRes = await rotate('u1', expired.id)
    assert.equal(expiredRes.statusCode, 409)
    assert.equal(expiredRes.json().code, 'TOKEN_EXPIRED')

    // Concurrent rotations of one token produce exactly one replacement.
    const concurrent = await Promise.all([rotate('u1', b.token.id), rotate('u2', b.token.id)])
    assert.deepEqual(concurrent.map(r => r.statusCode).sort(), [200, 409])
    const winner = concurrent.find(r => r.statusCode === 200)!.json()

    const audit = (await h.pool.query(
      `SELECT actor_user_id, target_type, target_id, details FROM audit_events
       WHERE workspace_id = $1 AND action = 'api_token.rotated' ORDER BY created_at, id`, [W1]
    )).rows
    assert.equal(audit.length, 4)
    assert.deepEqual(audit[0], {
      actor_user_id: 'u1', target_type: 'api_token', target_id: a.token.id,
      details: {
        previousTokenId: original.id, newTokenId: a.token.id, name: 'CI deploy',
        scopes: ['scans:read', 'rules:read'], tokenPrefix: a.plaintext.slice(0, 12)
      }
    })
    assert.equal(audit[1].actor_user_id, 'u2')
    const auditText = JSON.stringify(audit)
    const list = await h.list('u1')
    for (const secret of [original.token, a.plaintext, b.plaintext, rotatedForever.json().plaintext, winner.plaintext]) {
      assert.ok(!auditText.includes(secret))
      assert.ok(!auditText.includes(hash(secret)))
      assert.ok(!list.body.includes(secret))
    }
  } finally {
    await h.close()
  }
})
