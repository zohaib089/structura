import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import Fastify from 'fastify'
import pg from 'pg'
import { applyMigrations } from '../db/migrations.js'
import type { WorkspaceDatabase, WorkspaceQuery } from '../db/types.js'
import { registerDigestRoutes, type DigestRouteOptions } from './digest-routes.js'
import { UserRateLimiter } from './browser-scan-routes.js'
import { runDueWeeklyDigests, type DigestMailer } from '../services/weekly-digest-runner.js'

/** Atlasmith weekly digest settings + preview over HTTP on real PostgreSQL. Runs when PG_SCAN_QUEUE_TEST_URL is set. */
const url = process.env.PG_SCAN_QUEUE_TEST_URL
const suite = url ? test : test.skip
const GRAPH = readFileSync(join(process.cwd(), '../../packages/test-fixtures/esm-reexport/expected/graph.json'), 'utf8')
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const W1: string = randomUUID(), W2: string = randomUUID(), P1: string = randomUUID(), PR: string = randomUUID()
const EVIL = '<script>alert("x")</script>'
const f = (severity: string, rule = 'unused') => ({ id: rule + severity, section: 'removals', severity, file: 'a.ts', message: rule, rule, provenance: 'INFERRED' })

async function seeded(routeOptions: DigestRouteOptions = {}) {
  const admin = new pg.Client({ connectionString: url })
  await admin.connect()
  const name = `digest_test_${process.pid}_${Math.random().toString(36).slice(2, 8)}`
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
  await pool.query(`INSERT INTO workspaces (id, name, created_by) VALUES ($1, $3, 'u1'), ($2, 'Empty', 'u4')`, [W1, W2, `Team ${EVIL}`])
  await pool.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, 'u1', 'owner'), ($1, 'u2', 'admin'), ($1, 'u3', 'member'), ($2, 'u4', 'owner')`, [W1, W2])
  await pool.query(`INSERT INTO projects (id, workspace_id, name, created_by) VALUES ($1, $2, $3, 'u1')`, [P1, W1, `App ${EVIL}`])
  await pool.query(`INSERT INTO projects (id, workspace_id, name, created_by, access_restricted) VALUES ($1, $2, 'Hidden', 'u1', true)`, [PR, W1])
  const scan = (project: string, daysAgo: number, findings: unknown[] | null, status = 'succeeded') => pool.query(
    `INSERT INTO workspace_scans (id, workspace_id, requested_by, source, project_id, status, graph_json, report_json, created_at)
     VALUES ($1, $2, 'u1', 'browser', $3, $4, $5::jsonb, $6::jsonb, NOW() - ($7 * INTERVAL '1 day'))`,
    [randomUUID(), W1, project, status, GRAPH, findings ? JSON.stringify({ schemaVersion: '1', findings }) : null, daysAgo]
  )
  // P1: prior 3 days ago (critical + high + cycle), latest 1 day ago (one low): improving. Newer failed scan ignored.
  await scan(P1, 3, [f('critical'), f('high'), f('medium', 'import-cycle')])
  await scan(P1, 1, [f('low')])
  await scan(P1, 0, null, 'failed')
  await scan(PR, 1, [f('critical')])
  const app = Fastify({ logger: false })
  registerDigestRoutes(app, db, { now: () => new Date('2026-12-21T09:00:00.000Z'), ...routeOptions })
  const as = (user: string | null) => (user ? { authorization: `Bearer s-${user}` } : {})
  return {
    pool, db,
    sendTest: (user: string | null, payload: unknown = {}, ws = W1) =>
      app.inject({ method: 'POST', url: `/api/workspaces/${ws}/digest/send-test`, headers: as(user), payload: payload as object }),
    settings: (user: string | null, ws = W1) => app.inject({ method: 'GET', url: `/api/workspaces/${ws}/digest-settings`, headers: as(user) }),
    put: (user: string | null, payload: unknown, ws = W1) =>
      app.inject({ method: 'PUT', url: `/api/workspaces/${ws}/digest-settings`, headers: as(user), payload: payload as object }),
    preview: (user: string | null, ws = W1) => app.inject({ method: 'GET', url: `/api/workspaces/${ws}/digest/preview`, headers: as(user) }),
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

suite('digest settings: defaults, validation, upsert, audit and RBAC', async () => {
  const h = await seeded()
  try {
    assert.equal((await h.pool.query(`SELECT 1 FROM schema_migrations WHERE version = '021_workspace_digest_settings'`)).rowCount, 1)
    const defaults = await h.settings('u3')
    assert.equal(defaults.statusCode, 200)
    assert.deepEqual(defaults.json().settings, { workspaceId: W1, enabled: false, dayOfWeek: 1, hourUtc: 9, updatedBy: null, updatedAt: null })

    for (const bad of [{}, { enabled: 'yes', dayOfWeek: 1, hourUtc: 9 }, { enabled: true, dayOfWeek: 7, hourUtc: 9 }, { enabled: true, dayOfWeek: 1, hourUtc: 24 }]) {
      assert.equal((await h.put('u1', bad)).statusCode, 400, JSON.stringify(bad))
    }
    const saved = await h.put('u1', { enabled: true, dayOfWeek: 5, hourUtc: 14 })
    assert.equal(saved.statusCode, 200, saved.body)
    assert.equal(saved.json().settings.enabled, true)
    assert.equal(saved.json().settings.updatedBy, 'u1')
    const updated = await h.put('u2', { enabled: false, dayOfWeek: 0, hourUtc: 0 })
    assert.equal(updated.statusCode, 200)
    const read = (await h.settings('u3')).json().settings
    assert.deepEqual([read.enabled, read.dayOfWeek, read.hourUtc, read.updatedBy], [false, 0, 0, 'u2'])
    assert.equal((await h.pool.query('SELECT COUNT(*)::int AS c FROM workspace_digest_settings')).rows[0].c, 1)
    const audit = await h.pool.query(`SELECT actor_user_id, target_type, details FROM audit_events WHERE action = 'digest_settings.updated' ORDER BY created_at`)
    assert.deepEqual(audit.rows.map(r => r.actor_user_id), ['u1', 'u2'])
    assert.deepEqual(audit.rows[0].details, { enabled: true, day_of_week: 5, hour_utc: 14 })

    assert.equal((await h.put('u3', { enabled: true, dayOfWeek: 1, hourUtc: 9 })).statusCode, 403)
    assert.equal((await h.put('u4', { enabled: true, dayOfWeek: 1, hourUtc: 9 })).statusCode, 404)
    assert.equal((await h.settings('u4')).statusCode, 404)
    assert.equal((await h.settings(null)).statusCode, 401)
    assert.equal((await h.settings('u1', 'nope')).statusCode, 400)
    assert.equal((await h.put('u1', {}, 'nope')).statusCode, 400)
  } finally {
    await h.close()
  }
})

suite('digest preview: project-access scoping, health direction, empty workspace and HTML escaping', async () => {
  const h = await seeded()
  try {
    const owner = await h.preview('u1')
    assert.equal(owner.statusCode, 200, owner.body)
    const body = owner.json()
    assert.equal(body.windowDays, 7)
    assert.equal(body.generatedAt, '2026-12-21T09:00:00.000Z')
    assert.deepEqual(body.projects.map((p: { projectName: string }) => p.projectName), [`App ${EVIL}`, 'Hidden'])
    const app = body.projects[0]
    assert.equal(app.healthDirection, 'improving')
    assert.deepEqual(app.findingCounts, { total: 1, critical: 0, high: 0, medium: 0, low: 1, info: 0 })
    assert.equal(app.driftCount, 0)
    assert.equal(app.delta.totalFindings, -2)
    assert.equal(app.delta.driftCount, -1)
    assert.ok(app.priorScanId)
    assert.equal(body.summary.projectCount, 2)
    assert.equal(body.summary.criticalCount, 1)
    assert.equal(body.summary.improvingCount, 1)
    assert.equal(body.summary.baselineCount, 1)
    assert.ok(!body.html.includes('<script>'))
    assert.ok(body.html.includes('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;'))
    assert.ok(!owner.body.includes('@secret-mail.test'))

    const memberView = await h.preview('u3')
    assert.equal(memberView.statusCode, 200)
    assert.deepEqual(memberView.json().projects.map((p: { projectId: string }) => p.projectId), [P1], 'restricted project hidden from unlisted member')
    assert.equal(memberView.json().summary.criticalCount, 0)

    const empty = await h.preview('u4', W2)
    assert.equal(empty.statusCode, 200)
    assert.equal(empty.json().summary.projectCount, 0)
    assert.match(empty.json().text, /No projects yet/)

    assert.equal((await h.preview('u4')).statusCode, 404)
    assert.equal((await h.preview(null)).statusCode, 401)
    assert.equal((await h.preview('u1', 'nope')).statusCode, 400)
  } finally {
    await h.close()
  }
})

const recorder = (configured = true) => {
  const sent: Array<{ to: string; subject: string; html: string }> = []
  const mailer: DigestMailer = { configured, send: async (to, email) => { sent.push({ to, subject: email.subject, html: email.html }) } }
  return { mailer, sent }
}

suite('runDueWeeklyDigests: delivers to verified owners/admins once per 6 days and skips when unconfigured', async () => {
  const h = await seeded()
  try {
    assert.equal((await h.pool.query(`SELECT 1 FROM schema_migrations WHERE version = '022_workspace_digest_last_sent_at'`)).rowCount, 1)
    await h.pool.query(`UPDATE users SET verified = FALSE WHERE id = 'u2'`)
    await h.pool.query(`INSERT INTO workspace_digest_settings (workspace_id, enabled, day_of_week, hour_utc) VALUES ($1, TRUE, 1, 9), ($2, FALSE, 1, 9)`, [W1, W2])
    const monday = new Date('2026-12-21T09:15:00.000Z')

    const off = recorder(false)
    const skipped = await runDueWeeklyDigests({ db: h.db, mailer: off.mailer, now: monday })
    assert.deepEqual(skipped, { evaluated: 1, sentWorkspaces: 0, sentEmails: 0, skippedUnconfigured: 1, failedWorkspaces: 0 })
    assert.equal((await h.pool.query('SELECT last_sent_at FROM workspace_digest_settings WHERE workspace_id = $1', [W1])).rows[0].last_sent_at, null)

    assert.equal((await runDueWeeklyDigests({ db: h.db, mailer: recorder().mailer, now: new Date('2026-12-21T10:15:00.000Z') })).evaluated, 0, 'wrong hour')

    const on = recorder()
    const [a, b] = await Promise.all([
      runDueWeeklyDigests({ db: h.db, mailer: on.mailer, now: monday }),
      runDueWeeklyDigests({ db: h.db, mailer: on.mailer, now: monday })
    ])
    assert.equal(a.sentWorkspaces + b.sentWorkspaces, 1, 'concurrent runs send once')
    assert.deepEqual(on.sent.map(m => m.to), ['u1@secret-mail.test'], 'verified owner only (admin u2 unverified, member excluded)')
    assert.match(on.sent[0].subject, /Atlasmith weekly health digest/)
    assert.ok(!on.sent[0].html.includes('<script>'))
    const stamped = (await h.pool.query('SELECT last_sent_at FROM workspace_digest_settings WHERE workspace_id = $1', [W1])).rows[0].last_sent_at
    assert.equal(new Date(stamped).toISOString(), monday.toISOString())

    const retry = recorder()
    assert.equal((await runDueWeeklyDigests({ db: h.db, mailer: retry.mailer, now: new Date('2026-12-21T09:45:00.000Z') })).sentWorkspaces, 0)
    assert.equal(retry.sent.length, 0)

    const nextWeek = recorder()
    const again = await runDueWeeklyDigests({ db: h.db, mailer: nextWeek.mailer, now: new Date('2026-12-28T09:05:00.000Z') })
    assert.equal(again.sentWorkspaces, 1)
    assert.equal(nextWeek.sent.length, 1)
  } finally {
    await h.close()
  }
})

suite('POST digest/send-test: own email only, audit, RBAC, unconfigured mailer and rate limit', async () => {
  const on = recorder()
  const h = await seeded({ mailer: on.mailer, testLimiter: new UserRateLimiter(2, 60 * 60 * 1000) })
  try {
    const res = await h.sendTest('u2', { to: 'attacker@evil.test' })
    assert.equal(res.statusCode, 200, res.body)
    const body = res.json()
    assert.equal(body.sent, true)
    assert.equal(body.mailerConfigured, true)
    assert.equal(body.deliveredTo, 'u2@secret-mail.test')
    assert.equal(body.preview.windowDays, 7)
    assert.deepEqual(on.sent.map(m => m.to), ['u2@secret-mail.test'])
    assert.match(on.sent[0].subject, /^\[Test\] /)
    const audit = await h.pool.query(`SELECT actor_user_id, target_type, details FROM audit_events WHERE action = 'digest.test_sent'`)
    assert.equal(audit.rows.length, 1)
    assert.equal(audit.rows[0].target_type, 'digest_settings')
    assert.deepEqual(audit.rows[0].details, { sent: true, mailer_configured: true })
    assert.ok(!JSON.stringify(audit.rows).includes('@'))

    assert.equal((await h.sendTest('u3')).statusCode, 403)
    assert.equal((await h.sendTest('u4')).statusCode, 404)
    assert.equal((await h.sendTest(null)).statusCode, 401)
    assert.equal((await h.sendTest('u1', {}, 'nope')).statusCode, 400)

    assert.equal((await h.sendTest('u2')).statusCode, 200)
    const limited = await h.sendTest('u2')
    assert.equal(limited.statusCode, 429)
    assert.ok(Number(limited.headers['retry-after']) > 0)
  } finally {
    await h.close()
  }
  const h2 = await seeded()
  try {
    const res = await h2.sendTest('u1')
    assert.equal(res.statusCode, 200)
    assert.deepEqual([res.json().sent, res.json().mailerConfigured, res.json().deliveredTo], [false, false, 'u1@secret-mail.test'])
  } finally {
    await h2.close()
  }
})
