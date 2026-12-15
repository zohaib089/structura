import assert from 'node:assert/strict'
import test from 'node:test'
import pg from 'pg'
import { applyMigrations } from '../db/migrations.js'
import type { WorkspaceQuery } from '../db/types.js'
import {
  claimScanJob,
  closeClaimedScanJob,
  closePendingScanJob,
  failExhaustedClaim,
  enqueueScanJob,
  failExhaustedScanJobs,
  finishScanJob,
  renewScanJobLease
} from './scan-queue.js'

/**
 * Runs against a real PostgreSQL when PG_SCAN_QUEUE_TEST_URL is set (for example
 * postgres://postgres@127.0.0.1:55440/postgres). Without it the suite is skipped: the in-memory route/worker
 * fakes cannot exercise row locks or SKIP LOCKED.
 */
const url = process.env.PG_SCAN_QUEUE_TEST_URL
const suite = url ? test : test.skip

interface Harness {
  pool: pg.Pool
  query: WorkspaceQuery
  close: () => Promise<void>
}

async function harness(): Promise<Harness> {
  const admin = new pg.Client({ connectionString: url })
  await admin.connect()
  const name = `scan_queue_test_${process.pid}_${Math.random().toString(36).slice(2, 8)}`
  await admin.query(`CREATE DATABASE ${name}`)
  await admin.end()
  const target = new URL(url!)
  target.pathname = `/${name}`
  const pool = new pg.Pool({ connectionString: target.toString(), max: 12 })
  const query: WorkspaceQuery = async (text, params = []) => {
    const result = await pool.query(text, params as unknown[])
    return { rows: result.rows, rowCount: result.rowCount }
  }
  await applyMigrations(query, async operation => {
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const result = await operation(async (text, params = []) => client.query(text, params as unknown[]))
      await client.query('COMMIT')
      return result
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    } finally {
      client.release()
    }
  })
  await pool.query(`INSERT INTO users (id, full_name, email, company, password, verified) VALUES ('u1', 'U', 'u1@example.test', 'C', 'x', true)`)
  await pool.query(`INSERT INTO workspaces (id, name, created_by) VALUES ('w1', 'W', 'u1')`)
  return {
    pool,
    query,
    close: async () => {
      await pool.end()
      const cleanup = new pg.Client({ connectionString: url })
      await cleanup.connect()
      await cleanup.query(`DROP DATABASE IF EXISTS ${name}`)
      await cleanup.end()
    }
  }
}

async function queuedScan(h: Harness, id: string): Promise<void> {
  await h.pool.query(
    `INSERT INTO workspace_scans (id, workspace_id, requested_by, source, source_url, status) VALUES ($1, 'w1', 'u1', 'git', 'https://github.com/o/r', 'queued')`,
    [id]
  )
  await enqueueScanJob(h.query, id)
}

const jobState = async (h: Harness, id: string) => (await h.pool.query('SELECT state, attempts, lease_owner FROM workspace_scan_jobs WHERE scan_id = $1', [id])).rows[0]

suite('migration 014 creates the queue and claims use SKIP LOCKED without double-claiming', async () => {
  const h = await harness()
  try {
    const versions = (await h.pool.query('SELECT version FROM schema_migrations ORDER BY version')).rows.map(row => row.version)
    assert.ok(versions.includes('014_workspace_scan_jobs'))
    for (let index = 0; index < 6; index += 1) await queuedScan(h, `s${index}`)
    await enqueueScanJob(h.query, 's0')
    assert.equal((await h.pool.query('SELECT count(*)::int AS n FROM workspace_scan_jobs')).rows[0].n, 6, 'enqueue is idempotent')

    const claims = await Promise.all(Array.from({ length: 12 }, (_, index) => claimScanJob(h.query, `w${index}`)))
    const ids = claims.filter(Boolean).map(claim => claim!.scanId)
    assert.equal(ids.length, 6)
    assert.equal(new Set(ids).size, 6, 'no job is claimed twice')
    assert.equal(await claimScanJob(h.query, 'late'), null)
  } finally {
    await h.close()
  }
})

suite('a locked job is skipped instead of waited for', async () => {
  const h = await harness()
  const locker = await h.pool.connect()
  try {
    await queuedScan(h, 'a')
    await queuedScan(h, 'b')
    await locker.query('BEGIN')
    const locked = await locker.query(`SELECT scan_id FROM workspace_scan_jobs ORDER BY scan_id LIMIT 1 FOR UPDATE`)
    const claim = await Promise.race([
      claimScanJob(h.query, 'other'),
      new Promise<'blocked'>(resolve => setTimeout(() => resolve('blocked'), 3000))
    ])
    assert.notEqual(claim, 'blocked', 'claim waited on a locked row')
    assert.notEqual((claim as { scanId: string }).scanId, locked.rows[0].scan_id)
    await locker.query('ROLLBACK')
  } finally {
    locker.release()
    await h.close()
  }
})

suite('an expired lease is re-claimed with the attempt counted; a live lease is not', async () => {
  const h = await harness()
  try {
    await queuedScan(h, 'a')
    const first = await claimScanJob(h.query, 'worker-1', { leaseMs: 60_000, maxAttempts: 3 })
    assert.equal(first?.attempts, 1)
    assert.equal(first?.scanStatus, 'queued')
    await h.pool.query(`UPDATE workspace_scans SET status = 'running' WHERE id = 'a'`)
    assert.equal(await claimScanJob(h.query, 'worker-2'), null, 'a live lease is not stolen')
    assert.equal(await renewScanJobLease(h.query, first!), true)

    await h.pool.query(`UPDATE workspace_scan_jobs SET lease_expires_at = NOW() - INTERVAL '1 second' WHERE scan_id = 'a'`)
    const second = await claimScanJob(h.query, 'worker-2')
    assert.equal(second?.scanId, 'a')
    assert.equal(second?.attempts, 2)
    assert.equal(second?.scanStatus, 'running')

    // Fencing: the crashed worker cannot renew or finish the new holder's claim.
    assert.equal(await renewScanJobLease(h.query, first!), false)
    assert.equal(await finishScanJob(h.query, first!), false)
    assert.equal((await jobState(h, 'a')).lease_owner, second!.leaseOwner)
    assert.equal(await finishScanJob(h.query, second!), true)
    assert.equal((await jobState(h, 'a')).state, 'done')
  } finally {
    await h.close()
  }
})

suite('a job that used all its attempts is failed instead of retried; cancelled scans are not claimed', async () => {
  const h = await harness()
  try {
    await queuedScan(h, 'a')
    await h.pool.query(`UPDATE workspace_scans SET status = 'running' WHERE id = 'a'`)
    await h.pool.query(`UPDATE workspace_scan_jobs SET state = 'claimed', attempts = 3, lease_expires_at = NOW() - INTERVAL '1 second' WHERE scan_id = 'a'`)
    assert.deepEqual(await failExhaustedScanJobs(h.query, new Date()), ['a'])
    const scan = (await h.pool.query(`SELECT status, error_message FROM workspace_scans WHERE id = 'a'`)).rows[0]
    assert.equal(scan.status, 'failed')
    assert.match(scan.error_message, /repeated interrupted attempts/)
    assert.equal(await claimScanJob(h.query, 'w'), null)

    await queuedScan(h, 'c')
    await h.pool.query(`UPDATE workspace_scans SET status = 'cancelled' WHERE id = 'c'`)
    await closePendingScanJob(h.query, 'c')
    assert.equal(await claimScanJob(h.query, 'w'), null)
  } finally {
    await h.close()
  }
})

suite('jobs survive a restart: they live in the table, and a new connection claims what the old process left', async () => {
  const h = await harness()
  try {
    await queuedScan(h, 'a')
    await queuedScan(h, 'b')
    const claimed = await claimScanJob(h.query, 'before-restart')
    await h.pool.query(`UPDATE workspace_scans SET status = 'running' WHERE id = $1`, [claimed!.scanId])
    const database = (await h.pool.query('SELECT current_database() AS db')).rows[0].db as string
    await h.pool.end() // the process that held the claim is gone

    const target = new URL(url!)
    target.pathname = `/${database}`
    const pool = new pg.Pool({ connectionString: target.toString(), max: 2 })
    const query: WorkspaceQuery = async (text, params = []) => {
      const result = await pool.query(text, params as unknown[])
      return { rows: result.rows, rowCount: result.rowCount }
    }
    try {
      const other = claimed!.scanId === 'a' ? 'b' : 'a'
      const pending = await claimScanJob(query, 'after-restart')
      assert.equal(pending?.scanId, other, 'the queued job is still there')
      assert.equal(await claimScanJob(query, 'after-restart'), null, 'the crashed claim is still leased')
      await pool.query(`UPDATE workspace_scan_jobs SET lease_expires_at = NOW() - INTERVAL '1 second' WHERE scan_id = $1`, [claimed!.scanId])
      const reclaimed = await claimScanJob(query, 'after-restart')
      assert.equal(reclaimed?.scanId, claimed!.scanId)
      assert.equal(reclaimed?.attempts, 2)
    } finally {
      await pool.end()
    }
    // Reopen so the harness cleanup can drop the database.
    h.pool = new pg.Pool({ connectionString: target.toString(), max: 1 })
  } finally {
    await h.close().catch(() => undefined)
  }
})

const state = async (h: Harness, id: string) => (await h.pool.query(
  `SELECT s.status, s.error_message, s.upload_payload, j.state AS job_state, j.attempts, j.lease_owner,
          (j.lease_expires_at > NOW()) AS lease_live
   FROM workspace_scans s JOIN workspace_scan_jobs j ON j.scan_id = s.id WHERE s.id = $1`, [id]
)).rows[0]
const expire = (h: Harness, id: string) => h.pool.query(`UPDATE workspace_scan_jobs SET lease_expires_at = NOW() - INTERVAL '1 second' WHERE scan_id = $1`, [id])

suite('review finding 1: an exhausted job is never re-leased, and is failed terminally even when a drain runs first', async () => {
  const h = await harness()
  try {
    await h.pool.query(
      `INSERT INTO workspace_scans (id, workspace_id, requested_by, source, upload_payload, status) VALUES ('ex', 'w1', 'u1', 'upload', 'cGF5bG9hZA==', 'queued')`
    )
    await enqueueScanJob(h.query, 'ex')
    for (let index = 0; index < 3; index += 1) {
      const claim = await claimScanJob(h.query, 'w')
      assert.equal(claim?.attempts, index + 1)
      if (index === 0) await h.pool.query(`UPDATE workspace_scans SET status = 'running' WHERE id = 'ex'`)
      await expire(h, 'ex')
    }
    let before = await state(h, 'ex')
    assert.equal(before.job_state, 'claimed')
    assert.equal(before.attempts, 3)

    // A drain (for example from enqueueWorkspaceScan) before maintenance: the exhausted job is not handed out.
    assert.equal(await claimScanJob(h.query, 'drain-from-enqueue'), null)
    before = await state(h, 'ex')
    assert.equal(before.attempts, 3)
    assert.equal(before.lease_live, false, 'no fresh lease')

    assert.deepEqual(await failExhaustedScanJobs(h.query, new Date()), ['ex'])
    const after = await state(h, 'ex')
    assert.equal(after.status, 'failed')
    assert.equal(after.job_state, 'done')
    assert.equal(after.upload_payload, null, 'the archive is dropped with the terminal state')
    assert.match(after.error_message, /repeated interrupted attempts/)
  } finally {
    await h.close()
  }
})

suite('review finding 1: failExhaustedClaim fails the scan and closes the job under the claim token only', async () => {
  const h = await harness()
  try {
    await queuedScan(h, 'fz')
    const first = await claimScanJob(h.query, 'a')
    await expire(h, 'fz')
    const second = await claimScanJob(h.query, 'b')
    assert.equal(await failExhaustedClaim(h.query, first!, new Date()), false, 'a stale token changes nothing')
    assert.equal((await state(h, 'fz')).job_state, 'claimed')
    assert.equal(await failExhaustedClaim(h.query, second!, new Date()), true)
    const after = await state(h, 'fz')
    assert.equal(after.status, 'failed')
    assert.equal(after.job_state, 'done')
  } finally {
    await h.close()
  }
})

suite('review finding 2: a stale worker cannot close the job of the new holder', async () => {
  const h = await harness()
  try {
    await queuedScan(h, 'st')
    const a = await claimScanJob(h.query, 'A') // scan still queued; A stalls before setting running
    await expire(h, 'st')
    const b = await claimScanJob(h.query, 'B')
    assert.equal(a?.scanStatus, 'queued')
    assert.equal(b?.scanStatus, 'queued')
    await h.pool.query(`UPDATE workspace_scans SET status = 'running' WHERE id = 'st'`)
    // A resumes, sees running with reclaim=false, and closes its own claim only.
    assert.equal(await closeClaimedScanJob(h.query, a!), false)
    const held = await state(h, 'st')
    assert.equal(held.job_state, 'claimed')
    assert.equal(held.lease_owner, b!.leaseOwner)
    const bWrite = await h.pool.query(
      `UPDATE workspace_scans SET status = 'succeeded' WHERE id = 'st' AND status = 'running' AND EXISTS (SELECT 1 FROM workspace_scan_jobs j WHERE j.scan_id = workspace_scans.id AND j.lease_owner = $1 AND j.state = 'claimed')`,
      [b!.leaseOwner]
    )
    assert.equal(bWrite.rowCount, 1, "B's fenced success write still applies")
    assert.equal(await finishScanJob(h.query, b!), true)
  } finally {
    await h.close()
  }
})

suite('review finding 3: cancelling a queued scan closes only an unclaimed job', async () => {
  const h = await harness()
  try {
    await queuedScan(h, 'cq')
    const claimed = await claimScanJob(h.query, 'worker')
    await h.pool.query(`UPDATE workspace_scans SET status = 'running' WHERE id = 'cq'`)
    // The cancel handler's conditional update finds the scan no longer queued, so the job is left to its worker.
    const cancelled = await h.pool.query(`UPDATE workspace_scans SET status = 'cancelled' WHERE id = 'cq' AND status = 'queued' RETURNING id`)
    assert.equal(cancelled.rowCount, 0)
    await closePendingScanJob(h.query, 'cq')
    assert.equal((await state(h, 'cq')).lease_owner, claimed!.leaseOwner)

    await queuedScan(h, 'cp')
    await h.pool.query(`UPDATE workspace_scans SET status = 'cancelled' WHERE id = 'cp' AND status = 'queued'`)
    await closePendingScanJob(h.query, 'cp')
    assert.equal((await state(h, 'cp')).job_state, 'done')
  } finally {
    await h.close()
  }
})

suite('review finding 4: fenced writes lock the job row, so a re-claim skips the job until they finish', async () => {
  const h = await harness()
  const writer = await h.pool.connect()
  try {
    await queuedScan(h, 'lk')
    const claim = await claimScanJob(h.query, 'holder')
    await expire(h, 'lk')
    await writer.query('BEGIN')
    // The fenced update's CTE locks the job row FOR SHARE until the statement's transaction ends.
    await writer.query(
      `WITH held AS MATERIALIZED (
         SELECT scan_id FROM workspace_scan_jobs WHERE scan_id = $1 AND lease_owner = $2 AND state = 'claimed' FOR SHARE
       )
       UPDATE workspace_scans SET step = 'saving' WHERE id = $1 AND EXISTS (SELECT 1 FROM held)`,
      ['lk', claim!.leaseOwner]
    )
    // A claim uses SKIP LOCKED, so it skips the locked job instead of taking it over.
    assert.equal(await claimScanJob(h.query, 'other'), null, 'the re-claim cannot take a job whose fenced write holds it')
    await writer.query('COMMIT')
    const after = await claimScanJob(h.query, 'other')
    assert.equal(after?.scanId, 'lk')
  } finally {
    writer.release()
    await h.close()
  }
})
