import { randomUUID } from 'node:crypto'
import type { WorkspaceQuery } from '../db/types.js'

/**
 * Postgres-backed scan queue (`workspace_scan_jobs`, migration 014).
 *
 * A job is claimed with `SELECT ... FOR UPDATE SKIP LOCKED`, so any number of API processes can drain the queue
 * and no two hold the same job. A claim is a lease: the worker extends it while it runs. When a worker crashes or
 * stalls, the lease expires and another worker re-claims the job, counting the attempt. After `max_attempts`
 * claims the scan is failed instead of retried.
 *
 * Every job change is fenced by the lease token (`lease_owner`), so a worker whose lease was taken over cannot
 * finish, renew or release the new holder's claim.
 */
export interface ScanQueueOptions {
  /** How long a claim stays valid without a renewal. */
  leaseMs: number
  /** Claims allowed per job before the scan is failed. */
  maxAttempts: number
}

export const DEFAULT_SCAN_QUEUE_OPTIONS: ScanQueueOptions = {
  leaseMs: 60_000,
  maxAttempts: 3
}

export interface ScanJobClaim {
  scanId: string
  attempts: number
  maxAttempts: number
  /** Fencing token of this claim. */
  leaseOwner: string
  /** Scan status when claimed: `queued` for a first run, `running` for a re-claim after an expired lease. */
  scanStatus: string
}

/** Adds a job for a queued scan. Idempotent: a scan has at most one job, and re-adding never resets it. */
export async function enqueueScanJob(query: WorkspaceQuery, scanId: string, maxAttempts = DEFAULT_SCAN_QUEUE_OPTIONS.maxAttempts): Promise<void> {
  await query(
    `INSERT INTO workspace_scan_jobs (scan_id, max_attempts)
     VALUES ($1, $2)
     ON CONFLICT (scan_id) DO NOTHING`,
    [scanId, maxAttempts]
  )
}

/**
 * Claims the oldest runnable job: a pending job, or a claimed job whose lease expired. Returns null when none.
 * Jobs whose scan is no longer queued or running (cancelled, finished) are never claimed.
 */
export async function claimScanJob(
  query: WorkspaceQuery,
  workerId: string,
  options: ScanQueueOptions = DEFAULT_SCAN_QUEUE_OPTIONS
): Promise<ScanJobClaim | null> {
  const leaseOwner = `${workerId}:${randomUUID()}`
  const result = await query(
    `WITH candidate AS (
       SELECT j.scan_id
       FROM workspace_scan_jobs j
       JOIN workspace_scans s ON s.id = j.scan_id
       WHERE s.status IN ('queued', 'running')
         AND ((j.state = 'pending' AND j.available_at <= NOW())
           OR (j.state = 'claimed' AND j.lease_expires_at <= NOW() AND j.attempts < j.max_attempts))
       ORDER BY j.available_at, j.created_at, j.scan_id
       FOR UPDATE OF j SKIP LOCKED
       LIMIT 1
     ), claimed AS (
       UPDATE workspace_scan_jobs j
       SET state = 'claimed',
           attempts = j.attempts + 1,
           lease_owner = $1,
           lease_expires_at = NOW() + ($2::double precision * INTERVAL '1 millisecond'),
           updated_at = NOW()
       FROM candidate c
       WHERE j.scan_id = c.scan_id
       RETURNING j.scan_id, j.attempts, j.max_attempts, j.lease_owner
     )
     SELECT claimed.scan_id, claimed.attempts, claimed.max_attempts, claimed.lease_owner, s.status AS scan_status
     FROM claimed
     JOIN workspace_scans s ON s.id = claimed.scan_id`,
    [leaseOwner, options.leaseMs]
  )
  const row = result.rows[0]
  if (!row) return null
  return {
    scanId: String(row.scan_id),
    attempts: Number(row.attempts),
    maxAttempts: Number(row.max_attempts),
    leaseOwner: String(row.lease_owner),
    scanStatus: String(row.scan_status)
  }
}

/** Extends this claim's lease. False means the claim was lost (lease expired and taken over, or the job ended). */
export async function renewScanJobLease(
  query: WorkspaceQuery,
  claim: ScanJobClaim,
  leaseMs = DEFAULT_SCAN_QUEUE_OPTIONS.leaseMs
): Promise<boolean> {
  const result = await query(
    `UPDATE workspace_scan_jobs
     SET lease_expires_at = NOW() + ($3::double precision * INTERVAL '1 millisecond'), updated_at = NOW()
     WHERE scan_id = $1 AND lease_owner = $2 AND state = 'claimed'
     RETURNING scan_id`,
    [claim.scanId, claim.leaseOwner, leaseMs]
  )
  return result.rows.length > 0
}

/** Marks the job finished. Fenced: does nothing if this claim no longer holds the job. */
export async function finishScanJob(query: WorkspaceQuery, claim: ScanJobClaim): Promise<boolean> {
  const result = await query(
    `UPDATE workspace_scan_jobs
     SET state = 'done', lease_owner = NULL, lease_expires_at = NULL, updated_at = NOW()
     WHERE scan_id = $1 AND lease_owner = $2 AND state = 'claimed'
     RETURNING scan_id`,
    [claim.scanId, claim.leaseOwner]
  )
  return result.rows.length > 0
}

/**
 * Ends this claim's job when the scan is not runnable for it (cancelled, finished, or running under another
 * claim). Fenced by the lease token: if another worker took the job over, its claim is left alone.
 */
export async function closeClaimedScanJob(query: WorkspaceQuery, claim: ScanJobClaim): Promise<boolean> {
  const result = await query(
    `UPDATE workspace_scan_jobs
     SET state = 'done', lease_owner = NULL, lease_expires_at = NULL, updated_at = NOW()
     WHERE scan_id = $1 AND lease_owner = $2 AND state = 'claimed'
     RETURNING scan_id`,
    [claim.scanId, claim.leaseOwner]
  )
  return result.rows.length > 0
}

/**
 * Ends the job of a scan the user cancelled while it was still queued. Only a job no worker holds is closed:
 * a claimed job belongs to its worker, which sees the cancelled status and finishes its own claim.
 */
export async function closePendingScanJob(query: WorkspaceQuery, scanId: string): Promise<void> {
  await query(
    `UPDATE workspace_scan_jobs
     SET state = 'done', lease_owner = NULL, lease_expires_at = NULL, updated_at = NOW()
     WHERE scan_id = (
       SELECT scan_id FROM workspace_scan_jobs
       WHERE scan_id = $1 AND state = 'pending'
       FOR UPDATE SKIP LOCKED
     )`,
    [scanId]
  )
}

/**
 * Fails the scan of this claim and ends the job, in one statement fenced by the lease token. Used when the
 * claim is past `max_attempts`. Returns false if this claim no longer holds the job.
 */
export async function failExhaustedClaim(query: WorkspaceQuery, claim: ScanJobClaim, now: Date): Promise<boolean> {
  const result = await query(
    `WITH closed AS (
       UPDATE workspace_scan_jobs
       SET state = 'done', lease_owner = NULL, lease_expires_at = NULL, updated_at = NOW()
       WHERE scan_id = $1 AND lease_owner = $2 AND state = 'claimed'
       RETURNING scan_id
     )
     UPDATE workspace_scans s
     SET status = 'failed', step = NULL, finished_at = $3, updated_at = NOW(),
         error_message = 'Scan failed after repeated interrupted attempts.',
         graph_json = NULL, report_json = NULL, receipt_json = NULL, upload_payload = NULL
     FROM closed c
     WHERE s.id = c.scan_id AND s.status IN ('queued', 'running')
     RETURNING s.id`,
    [claim.scanId, claim.leaseOwner, now]
  )
  return result.rows.length > 0
}

/**
 * Fails scans that are still queued or running, have used all their attempts, and whose lease expired
 * (the last attempt crashed or stalled). Returns the failed scan ids.
 */
export async function failExhaustedScanJobs(query: WorkspaceQuery, now: Date): Promise<string[]> {
  const result = await query(
    `WITH exhausted AS (
       UPDATE workspace_scan_jobs j
       SET state = 'done', lease_owner = NULL, lease_expires_at = NULL, updated_at = NOW()
       FROM workspace_scans s
       WHERE s.id = j.scan_id
         AND j.state = 'claimed'
         AND j.lease_expires_at <= NOW()
         AND j.attempts >= j.max_attempts
       RETURNING j.scan_id
     )
     UPDATE workspace_scans s
     SET status = 'failed', step = NULL, finished_at = $1, updated_at = NOW(),
         error_message = 'Scan failed after repeated interrupted attempts.',
         graph_json = NULL, report_json = NULL, receipt_json = NULL, upload_payload = NULL
     FROM exhausted e
     WHERE s.id = e.scan_id AND s.status IN ('queued', 'running')
     RETURNING s.id`,
    [now]
  )
  return result.rows.map(row => String(row.id))
}
