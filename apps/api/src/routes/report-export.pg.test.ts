import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import pg from 'pg'
import { applyMigrations } from '../db/migrations.js'
import type { WorkspaceDatabase, WorkspaceQuery } from '../db/types.js'
import { registerWorkspaceScanRoutes } from './scan-routes.js'

/** Atlasmith GET .../scans/:scanId/export over HTTP on real PostgreSQL. Runs when PG_SCAN_QUEUE_TEST_URL is set. */
const url = process.env.PG_SCAN_QUEUE_TEST_URL
const suite = url ? test : test.skip
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const W1 = randomUUID(), W2 = randomUUID(), P1 = randomUUID(), PR = randomUUID()
const SCAN = randomUUID(), NOREPORT = randomUUID(), RESTRICTED = randomUUID(), OTHER_WS = randomUUID()
const REPORT = { schemaVersion: '1', findings: [{ id: 'f1', section: 'security', severity: 'high', file: 'src/a.ts', line: 4, message: '@cmd leak', rule: 'secret', provenance: 'EXTRACTED' }] }

async function harness() {
  const admin = new pg.Client({ connectionString: url })
  await admin.connect()
  const name = `report_export_test_${process.pid}_${Math.random().toString(36).slice(2, 8)}`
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
  await pool.query(`INSERT INTO users (id, full_name, email, company, password, verified) VALUES ('u1', 'U1', 'u1@example.test', 'C', 'x', true), ('u2', 'U2', 'u2@example.test', 'C', 'x', true)`)
  await pool.query(`INSERT INTO auth_sessions (token_hash, user_id, expires_at) VALUES ($1, 'u1', NOW() + INTERVAL '1 day'), ($2, 'u2', NOW() + INTERVAL '1 day')`, [hash('s1'), hash('s2')])
  await pool.query(`INSERT INTO workspaces (id, name, created_by) VALUES ($1, 'W1', 'u1'), ($2, 'W2', 'u1')`, [W1, W2])
  await pool.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, 'u1', 'owner'), ($1, 'u2', 'member'), ($2, 'u1', 'owner')`, [W1, W2])
  await pool.query(`INSERT INTO projects (id, workspace_id, name, created_by) VALUES ($1, $2, 'P1', 'u1')`, [P1, W1])
  await pool.query(`INSERT INTO projects (id, workspace_id, name, created_by, access_restricted) VALUES ($1, $2, 'Restricted', 'u1', true)`, [PR, W1])
  const scan = (id: string, ws: string, project: string | null, report: unknown) => pool.query(
    `INSERT INTO workspace_scans (id, workspace_id, requested_by, source, project_id, status, graph_json, report_json)
     VALUES ($1, $2, 'u1', 'browser', $3, 'succeeded', '{}'::jsonb, $4::jsonb)`,
    [id, ws, project, report ? JSON.stringify(report) : null]
  )
  await scan(SCAN, W1, P1, REPORT)
  await scan(NOREPORT, W1, P1, null)
  await scan(RESTRICTED, W1, PR, REPORT)
  await scan(OTHER_WS, W2, null, REPORT)
  const app = Fastify({ logger: false })
  registerWorkspaceScanRoutes(app, db)
  const get = (ws: string, id: string, qs: string, session: string | null = 's1') => app.inject({
    method: 'GET', url: `/api/workspaces/${ws}/scans/${id}/export${qs}`,
    headers: session ? { authorization: `Bearer ${session}` } : {}
  })
  return {
    get,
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

suite('findings export: csv and sarif downloads, validation and isolation', async () => {
  const h = await harness()
  try {
    const csv = await h.get(W1, SCAN, '?format=csv')
    assert.equal(csv.statusCode, 200, csv.body)
    assert.equal(csv.headers['content-type'], 'text/csv; charset=utf-8')
    assert.equal(csv.headers['content-disposition'], `attachment; filename="atlasmith-findings-${SCAN}.csv"`)
    assert.equal(csv.headers['x-content-type-options'], 'nosniff')
    assert.equal(csv.body, `section,severity,rule,title,file,line,message\r\nsecurity,high,secret,secret,src/a.ts,4,'@cmd leak\r\n`)

    const sarif = await h.get(W1, SCAN, '?format=sarif')
    assert.equal(sarif.statusCode, 200)
    assert.equal(sarif.headers['content-type'], 'application/sarif+json; charset=utf-8')
    assert.equal(sarif.headers['content-disposition'], `attachment; filename="atlasmith-findings-${SCAN}.sarif.json"`)
    assert.equal(sarif.headers['x-content-type-options'], 'nosniff')
    const doc = sarif.json()
    assert.equal(doc.version, '2.1.0')
    assert.equal(doc.runs[0].tool.driver.name, 'Atlasmith')
    assert.equal(doc.runs[0].results[0].level, 'error')
    assert.deepEqual(doc.runs[0].results[0].locations[0].physicalLocation, { artifactLocation: { uri: 'src/a.ts' }, region: { startLine: 4 } })

    assert.equal((await h.get(W1, NOREPORT, '?format=csv')).statusCode, 404)
    for (const qs of ['', '?format=pdf', '?format=CSV', '?format=']) assert.equal((await h.get(W1, SCAN, qs)).statusCode, 400, qs)
    assert.equal((await h.get('nope', SCAN, '?format=csv')).statusCode, 400)
    assert.equal((await h.get(W1, 'nope', '?format=csv')).statusCode, 400)
    assert.equal((await h.get(W1, SCAN, '?format=csv', null)).statusCode, 401)
    assert.equal((await h.get(W1, OTHER_WS, '?format=csv')).statusCode, 404, 'scan from another workspace')
    assert.equal((await h.get(randomUUID(), SCAN, '?format=csv')).statusCode, 404)
    assert.equal((await h.get(W1, randomUUID(), '?format=csv')).statusCode, 404)
    assert.equal((await h.get(W1, RESTRICTED, '?format=csv', 's2')).statusCode, 404, 'restricted project for unlisted member')
    assert.equal((await h.get(W1, RESTRICTED, '?format=csv', 's1')).statusCode, 200, 'owner sees restricted project')
  } finally {
    await h.close()
  }
})
