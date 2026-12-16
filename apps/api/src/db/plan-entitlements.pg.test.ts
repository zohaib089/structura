import assert from 'node:assert/strict'
import test from 'node:test'
import pg from 'pg'
import { applyMigrations } from './migrations.js'
import { checkSavedBrowserScanCap, reserveServerScan, savedBrowserScans, serverScansUsed, workspacePlan } from '../services/entitlements.js'
import type { WorkspaceQuery } from './types.js'

/**
 * Real-PostgreSQL checks for migration 016 and the entitlement SQL (row locks, constraints, upserts).
 * Runs when PG_SCAN_QUEUE_TEST_URL is set; skipped otherwise.
 */
const url = process.env.PG_SCAN_QUEUE_TEST_URL
const suite = url ? test : test.skip

interface Harness { pool: pg.Pool; query: WorkspaceQuery; tx: <T>(op: (q: WorkspaceQuery) => Promise<T>) => Promise<T>; close: () => Promise<void> }

async function harness(): Promise<Harness> {
  const admin = new pg.Client({ connectionString: url })
  await admin.connect()
  const name = `plan_test_${process.pid}_${Math.random().toString(36).slice(2, 8)}`
  await admin.query(`CREATE DATABASE ${name}`)
  await admin.end()
  const target = new URL(url!)
  target.pathname = `/${name}`
  const pool = new pg.Pool({ connectionString: target.toString(), max: 16 })
  const wrap = (run: (text: string, params?: unknown[]) => Promise<pg.QueryResult>): WorkspaceQuery =>
    async (text, params = []) => {
      const result = await run(text, params)
      return { rows: result.rows, rowCount: result.rowCount }
    }
  const query = wrap((text, params) => pool.query(text, params as unknown[]))
  const tx = async <T>(op: (q: WorkspaceQuery) => Promise<T>): Promise<T> => {
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const result = await op(wrap((text, params) => client.query(text, params as unknown[])))
      await client.query('COMMIT')
      return result
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    } finally {
      client.release()
    }
  }
  await applyMigrations(query, tx)
  await pool.query(`INSERT INTO users (id, full_name, email, company, password, verified) VALUES ('u1', 'U', 'u1@example.test', 'C', 'x', true)`)
  await pool.query(`INSERT INTO workspaces (id, name, created_by) VALUES ('w1', 'W', 'u1')`)
  return {
    pool, query, tx,
    close: async () => {
      await pool.end()
      const cleanup = new pg.Client({ connectionString: url })
      await cleanup.connect()
      await cleanup.query(`DROP DATABASE IF EXISTS ${name}`)
      await cleanup.end()
    }
  }
}

async function addMembers(h: Harness, count: number) {
  for (let i = 1; i <= count; i++) {
    const id = `m${i}`
    await h.pool.query(`INSERT INTO users (id, full_name, email, company, password, verified) VALUES ($1, 'M', $2, 'C', 'x', true) ON CONFLICT DO NOTHING`, [id, `${id}@example.test`])
    await h.pool.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ('w1', $1, 'member')`, [id])
  }
}

suite('migration 016: plan defaults to free, is constrained, usage table enforces month format', async () => {
  const h = await harness()
  try {
    const versions = await h.pool.query(`SELECT version FROM schema_migrations WHERE version = '016_workspace_plans_and_usage'`)
    assert.equal(versions.rowCount, 1)
    assert.equal(await workspacePlan(h.query, 'w1'), 'free')
    await assert.rejects(h.pool.query(`UPDATE workspaces SET plan = 'enterprise' WHERE id = 'w1'`), /workspaces_plan_check/)
    for (const plan of ['pro', 'team', 'free']) await h.pool.query(`UPDATE workspaces SET plan = $1 WHERE id = 'w1'`, [plan])
    await h.pool.query(`INSERT INTO workspaces (id, name, created_by) VALUES ('w2', 'W2', 'u1')`)
    assert.equal((await h.pool.query(`SELECT plan FROM workspaces WHERE id = 'w2'`)).rows[0].plan, 'free')
    await assert.rejects(
      h.pool.query(`INSERT INTO workspace_server_scan_usage (workspace_id, month) VALUES ('w1', '2026-13')`),
      /check/
    )
    // Re-applying migrations is a no-op.
    assert.deepEqual(await applyMigrations(h.query, h.tx), [])
  } finally {
    await h.close()
  }
})

suite('reserveServerScan: free blocked, pro capped at 100, team pooled per seat', async () => {
  const h = await harness()
  try {
    const now = new Date('2026-12-16T00:00:00Z')
    const free = await h.tx(q => reserveServerScan(q, 'w1', now))
    assert.equal(free.ok, false)
    assert.equal(!free.ok && free.error.code, 'PLAN_UPGRADE_REQUIRED')

    await h.pool.query(`UPDATE workspaces SET plan = 'pro' WHERE id = 'w1'`)
    await h.pool.query(`INSERT INTO workspace_server_scan_usage (workspace_id, month, server_scans) VALUES ('w1', '2026-12', 99), ('w1', '2026-11', 100)`)
    assert.equal((await h.tx(q => reserveServerScan(q, 'w1', now))).ok, true)
    const over = await h.tx(q => reserveServerScan(q, 'w1', now))
    assert.equal(!over.ok && over.error.code, 'PLAN_LIMIT_REACHED')
    assert.equal(await serverScansUsed(h.query, 'w1', '2026-12'), 100)
    // Next UTC month starts from zero.
    assert.equal((await h.tx(q => reserveServerScan(q, 'w1', new Date('2027-01-01T00:00:00Z')))).ok, true)

    await h.pool.query(`UPDATE workspaces SET plan = 'team' WHERE id = 'w1'`)
    await addMembers(h, 2)
    await h.pool.query(`UPDATE workspace_server_scan_usage SET server_scans = 499 WHERE workspace_id = 'w1' AND month = '2026-12'`)
    assert.equal((await h.tx(q => reserveServerScan(q, 'w1', now))).ok, true)
    const teamOver = await h.tx(q => reserveServerScan(q, 'w1', now))
    assert.equal(!teamOver.ok && teamOver.error.code, 'PLAN_LIMIT_REACHED')
    assert.equal(!teamOver.ok && teamOver.error.limit, 500)
  } finally {
    await h.close()
  }
})

suite('reserveServerScan: concurrent reservations never exceed the monthly cap', async () => {
  const h = await harness()
  try {
    const now = new Date('2026-12-16T00:00:00Z')
    await h.pool.query(`UPDATE workspaces SET plan = 'pro' WHERE id = 'w1'`)
    await h.pool.query(`INSERT INTO workspace_server_scan_usage (workspace_id, month, server_scans) VALUES ('w1', '2026-12', 90)`)
    const results = await Promise.all(Array.from({ length: 25 }, () => h.tx(q => reserveServerScan(q, 'w1', now))))
    assert.equal(results.filter(r => r.ok).length, 10)
    assert.equal(await serverScansUsed(h.query, 'w1', '2026-12'), 100)
  } finally {
    await h.close()
  }
})

suite('checkSavedBrowserScanCap: free stops at 3 saved browser scans, paid plans unlimited', async () => {
  const h = await harness()
  try {
    const save = (id: string) => h.pool.query(
      `INSERT INTO workspace_scans (id, workspace_id, requested_by, source, status) VALUES ($1, 'w1', 'u1', 'browser', 'succeeded')`, [id]
    )
    for (const id of ['b1', 'b2', 'b3']) {
      assert.equal((await h.tx(q => checkSavedBrowserScanCap(q, 'w1'))).ok, true)
      await save(id)
    }
    await h.pool.query(`INSERT INTO workspace_scans (id, workspace_id, requested_by, source, source_url, status) VALUES ('g1', 'w1', 'u1', 'git', 'https://github.com/o/r', 'queued')`)
    assert.equal(await savedBrowserScans(h.query, 'w1'), 3)
    const capped = await h.tx(q => checkSavedBrowserScanCap(q, 'w1'))
    assert.equal(!capped.ok && capped.error.code, 'PLAN_LIMIT_REACHED')
    await h.pool.query(`UPDATE workspaces SET plan = 'pro' WHERE id = 'w1'`)
    assert.equal((await h.tx(q => checkSavedBrowserScanCap(q, 'w1'))).ok, true)
  } finally {
    await h.close()
  }
})
