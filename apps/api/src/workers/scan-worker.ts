import { ENV_PREFIX, createReceiptSigner, sanitizeDocSummary, scanRepository } from '@atlasmith/engine'
import { runScanAnalysis } from '@atlasmith/scan-analysis'
import {
  assertAllowlistedGitHttpsUrl,
  createTempWorkspace,
  extractArchiveToDirectory,
  limitsFromEnv,
  redactKnownToken,
  redactSecrets,
  shallowCloneRepository,
  type SourceIngestLimits
} from '@atlasmith/source-ingest'
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { access } from 'node:fs/promises'
import { join } from 'node:path'
import type { ScanStatus, ScanStep, WorkspaceScanRecord } from './scan-contracts.js'
import { replaceScanFileMeta } from '../services/scan-file-meta.js'
import type { WorkspaceQuery } from '../db/types.js'
import { prepareWorkspaceRulesConfig, type WorkspaceRulesScanConfig } from '../services/workspace-rules-scan.js'
import { driftCountOf, notifyScanCompleted } from '../services/workspace-webhooks.js'
import {
  claimScanJob,
  closeClaimedScanJob,
  closePendingScanJob,
  failExhaustedClaim,
  DEFAULT_SCAN_QUEUE_OPTIONS,
  enqueueScanJob,
  failExhaustedScanJobs,
  finishScanJob,
  renewScanJobLease,
  type ScanJobClaim,
  type ScanQueueOptions
} from './scan-queue.js'

export interface ScanWorkerDependencies {
  query: WorkspaceQuery
  /** Lease length and attempt cap of the Postgres queue. */
  queue?: Partial<ScanQueueOptions>
  /** Identifies this process in lease tokens (default: random per process). */
  workerId?: string
  limits?: SourceIngestLimits
  now?: () => Date
  runScan?: typeof scanRepository
  runAnalysis?: typeof runScanAnalysis
  cloneRepository?: typeof shallowCloneRepository
  extractArchive?: typeof extractArchiveToDirectory
}

const runningAbortControllers = new Map<string, AbortController>()
const drainingDependencies = new Set<ScanWorkerDependencies>()
const processWorkerId = randomUUID()
/** The claim of the job being run in this async context; every scan write is fenced by its lease token. */
const currentClaim = new AsyncLocalStorage<ScanJobClaim>()
let pollTimer: NodeJS.Timeout | undefined

function queueOptions(dependencies: ScanWorkerDependencies): ScanQueueOptions {
  return { ...DEFAULT_SCAN_QUEUE_OPTIONS, ...dependencies.queue }
}

/**
 * Records the scan in the Postgres queue (`workspace_scan_jobs`) and wakes this process's drain loop.
 * Idempotent: a scan has at most one job. Terminal scan rows clear `step`; in-flight running scans expose the current phase.
 */
export function enqueueWorkspaceScan(scanId: string, dependencies: ScanWorkerDependencies): void {
  void (async () => {
    await enqueueScanJob(dependencies.query, scanId, queueOptions(dependencies).maxAttempts)
    startScanQueuePolling(dependencies)
    await drainScanQueue(dependencies)
  })().catch(error => {
    logScanWorkerError('scan queue enqueue failed', error)
  })
}

export function abortRunningWorkspaceScan(scanId: string): boolean {
  const controller = runningAbortControllers.get(scanId)
  if (!controller) return false
  controller.abort()
  return true
}

/** Claims and runs jobs one at a time until none is runnable. Safe to call concurrently: claims are exclusive. */
async function drainScanQueue(dependencies: ScanWorkerDependencies): Promise<void> {
  if (drainingDependencies.has(dependencies)) return
  drainingDependencies.add(dependencies)
  try {
    for (;;) {
      const claim = await claimScanJob(dependencies.query, dependencies.workerId ?? processWorkerId, queueOptions(dependencies))
      if (!claim) break
      try {
        await runClaimedScan(claim, dependencies)
      } catch (error) {
        logScanWorkerError(`scan ${claim.scanId} failed unexpectedly`, error)
      }
    }
  } finally {
    drainingDependencies.delete(dependencies)
  }
}

async function runClaimedScan(claim: ScanJobClaim, dependencies: ScanWorkerDependencies): Promise<void> {
  const options = queueOptions(dependencies)
  const now = dependencies.now ?? (() => new Date())
  if (claim.attempts > claim.maxAttempts) {
    // Defensive: the claim query never hands out an exhausted job. Fail it terminally under this claim's token.
    await failExhaustedClaim(dependencies.query, claim, now())
    return
  }
  let lost = false
  const heartbeat = setInterval(() => {
    renewScanJobLease(dependencies.query, claim, options.leaseMs)
      .then(held => {
        // Another worker took the job over after our lease lapsed: stop, and never write over its result.
        if (!held && !lost) {
          lost = true
          runningAbortControllers.get(claim.scanId)?.abort()
        }
      })
      .catch(error => logScanWorkerError(`could not renew the lease of scan ${claim.scanId}`, error))
  }, Math.max(50, Math.floor(options.leaseMs / 3)))
  heartbeat.unref()
  try {
    await currentClaim.run(claim, () => runWorkspaceScan(claim.scanId, dependencies, { reclaim: claim.scanStatus === 'running' }))
  } finally {
    clearInterval(heartbeat)
    if (!lost) {
      await finishScanJob(dependencies.query, claim).catch(error => {
        logScanWorkerError(`could not finish the queue job of scan ${claim.scanId}`, error)
      })
    }
  }
}

/**
 * Periodically picks up jobs other processes enqueued, leases that expired after a crash, and jobs whose
 * attempts are exhausted. Runs unref'd so it never keeps the process alive.
 */
export function startScanQueuePolling(dependencies: ScanWorkerDependencies, intervalMs = 5_000): void {
  if (pollTimer) return
  pollTimer = setInterval(() => {
    void maintainScanQueue(dependencies).catch(error => logScanWorkerError('scan queue maintenance failed', error))
  }, intervalMs)
  pollTimer.unref()
}

export function stopScanQueuePolling(): void {
  if (pollTimer) clearInterval(pollTimer)
  pollTimer = undefined
}

export async function maintainScanQueue(dependencies: ScanWorkerDependencies): Promise<void> {
  await failExhaustedScanJobs(dependencies.query, (dependencies.now ?? (() => new Date()))())
  await drainScanQueue(dependencies)
}

async function runWorkspaceScan(scanId: string, dependencies: ScanWorkerDependencies, run: { reclaim?: boolean } = {}): Promise<void> {
  const limits = dependencies.limits ?? limitsFromEnv()
  const now = dependencies.now ?? (() => new Date())
  const runScan = dependencies.runScan ?? scanRepository
  const runAnalysis = dependencies.runAnalysis ?? runScanAnalysis
  const cloneRepository = dependencies.cloneRepository ?? shallowCloneRepository
  const extractArchive = dependencies.extractArchive ?? extractArchiveToDirectory

  const scan = await loadScan(dependencies.query, scanId)
  // A re-claim after an expired lease finds the scan `running`: the earlier attempt crashed or stalled.
  const runnable = scan?.status === 'queued' || (run.reclaim === true && scan?.status === 'running')
  if (!scan || !runnable) {
    // Only this claim's job is closed. A stale worker that finds the scan running under a newer claim leaves it.
    const claim = currentClaim.getStore()
    if (claim && claim.scanId === scanId) await closeClaimedScanJob(dependencies.query, claim).catch(() => undefined)
    return
  }

  const uploadPayload = scan.upload_payload
  const abortController = new AbortController()
  runningAbortControllers.set(scanId, abortController)
  const { signal } = abortController

  try {
    await updateScan(dependencies.query, scanId, {
      status: 'running',
      step: 'fetching',
      started_at: now(),
      error_message: null
    })
  } catch (error) {
    await failScanSafely(dependencies.query, scanId, error, now)
    return
  }

  let cleanupSource: (() => Promise<void>) | undefined
  let workspaceRules: WorkspaceRulesScanConfig | undefined

  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Scan timed out.')), limits.timeoutMs)
      void (async () => {
        try {
          let sourceRoot: string
          checkAbort(signal)
          if (scan.source === 'git') {
            const parsed = assertAllowlistedGitHttpsUrl(String(scan.source_url))
            const clone = await cloneRepository({
              url: parsed,
              branch: scan.source_branch ?? undefined,
              limits,
              githubToken: process.env.GITHUB_TOKEN,
              gitlabToken: process.env.GITLAB_TOKEN
            })
            sourceRoot = clone.directory
            cleanupSource = clone.cleanup
          } else {
            const workspace = await createTempWorkspace('structura-upload-')
            const archivePath = join(workspace.directory, 'upload.archive')
            if (!uploadPayload) throw new Error('Upload scan is missing its payload.')
            await writeFile(archivePath, Buffer.from(uploadPayload, 'base64'))
            const extracted = await extractArchive(archivePath, join(workspace.directory, 'root'), { limits })
            sourceRoot = extracted.rootDir
            cleanupSource = workspace.cleanup
          }

          await setScanStep(dependencies.query, scanId, 'scanning', signal)
          // The receipt (hashes only, no contents) is kept in the database, never written next to the clone.
          // It is signed only when the operator sets the receipt key; the key is never stored or logged.
          const receiptKey = process.env[`${ENV_PREFIX}RECEIPT_KEY`]
          // Workspace atlasmith.yml rules apply only when the repo has no root config of its own.
          workspaceRules = await prepareWorkspaceRulesConfig(
            dependencies.query, String(scan.workspace_id), scanId, sourceRoot, undefined,
            typeof scan.project_id === 'string' ? scan.project_id : null
          )
          const output = await runScan(sourceRoot, {
            ...(workspaceRules.configPath ? { configPath: workspaceRules.configPath } : {}),
            noCache: true,
            limits: { jobs: 1 },
            docSummaries: false,
            receiptPath: null,
            computeReceipt: true,
            receiptSigner: receiptKey && receiptKey.trim() ? createReceiptSigner(receiptKey) : undefined
          })
          const graph = omitDocSummaries(JSON.parse(output.graphJson) as unknown)

          await setScanStep(dependencies.query, scanId, 'analysing', signal)
          const hasGit =
            scan.source === 'git' ||
            (await access(join(sourceRoot, '.git')).then(() => true).catch(() => false))
          const report = await runAnalysis({
            rootDir: sourceRoot,
            graph,
            hasGit,
            limits: { allowNetwork: Boolean(process.env.SCAN_ANALYSIS_ALLOW_NETWORK) }
          })

          await setScanStep(dependencies.query, scanId, 'saving', signal)
          const fileMetaEntries = Object.entries(output.fileSummaries).map(([path, summary]) => ({
            path,
            summary: sanitizeDocSummary(summary) ?? null
          }))
          await replaceScanFileMetaFenced(dependencies.query, scanId, fileMetaEntries)
          await updateScan(
            dependencies.query,
            scanId,
            {
              status: 'succeeded',
              step: null,
              graph_json: graph,
              report_json: report,
              receipt_json: output.receipt ?? null,
              finished_at: now(),
              error_message: null
            },
            { onlyIfRunning: true }
          )
          notifyScanCompleted(dependencies.query, {
            workspaceId: String(scan.workspace_id),
            scanId,
            projectId: typeof scan.project_id === 'string' ? scan.project_id : null,
            source: typeof scan.source === 'string' ? scan.source : null,
            driftCount: driftCountOf(graph),
            completedAt: new Date().toISOString()
          })
          resolve()
        } catch (error) {
          reject(error)
        } finally {
          clearTimeout(timer)
        }
      })()
    })
  } catch (error) {
    await failScanSafely(dependencies.query, scanId, error, now)
  } finally {
    runningAbortControllers.delete(scanId)
    await workspaceRules?.cleanup()
    await cleanupSource?.()
  }
}

/**
 * API scans never persist `docSummary`, even if a caller or a scan implementation
 * asked for or returned one.
 */
export function omitDocSummaries(graph: unknown): unknown {
  if (graph === null || typeof graph !== 'object') return graph
  const nodes = (graph as { nodes?: unknown }).nodes
  if (!Array.isArray(nodes)) return graph
  for (const node of nodes) {
    if (node !== null && typeof node === 'object' && 'docSummary' in node) {
      delete (node as { docSummary?: string }).docSummary
    }
  }
  return graph
}

function checkAbort(signal: AbortSignal): void {
  if (signal.aborted) {
    throw new Error('Scan cancelled.')
  }
}

async function setScanStep(
  query: WorkspaceQuery,
  scanId: string,
  step: ScanStep,
  signal: AbortSignal
): Promise<void> {
  checkAbort(signal)
  await updateScan(query, scanId, { step }, { onlyIfRunning: true })
}

async function failScanSafely(
  query: WorkspaceQuery,
  scanId: string,
  error: unknown,
  now: () => Date
): Promise<void> {
  const message = redactFailureMessage(error)
  try {
    await updateScan(
      query,
      scanId,
      {
        status: 'failed',
        step: null,
        finished_at: now(),
        error_message: message,
        graph_json: null,
        report_json: null,
        receipt_json: null
      },
      { onlyIfRunning: true }
    )
  } catch (updateError) {
    logScanWorkerError(`could not mark scan ${scanId} as failed`, updateError)
  }
}

function logScanWorkerError(context: string, error: unknown): void {
  console.error(`[scan-worker] ${context}: ${redactFailureMessage(error)}`)
}

function redactFailureMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return redactKnownToken(redactSecrets(message), process.env.GITHUB_TOKEN)
    .slice(0, 2000)
}

export async function recoverWorkspaceScansOnStartup(dependencies: ScanWorkerDependencies): Promise<void> {
  // Running scans are not failed here: their queue lease expires and another worker re-claims them, up to
  // the attempt cap. A scan that is still leased by a live worker of another process is left alone.
  const now = dependencies.now ?? (() => new Date())
  await failExhaustedScanJobs(dependencies.query, now())
  const result = await dependencies.query(
    `SELECT id, source, source_url, upload_payload, status
     FROM workspace_scans
     WHERE status = 'queued'`
  )

  for (const row of result.rows) {
    const id = String(row.id)
    const source = String(row.source)
    const sourceUrl = row.source_url
    const uploadPayload = row.upload_payload

    const queuedAndRunnable =
      (source === 'git' && typeof sourceUrl === 'string' && sourceUrl.length > 0) ||
      (source === 'upload' && typeof uploadPayload === 'string' && uploadPayload.length > 0)

    if (!queuedAndRunnable) {
      await failScanSafely(
        dependencies.query,
        id,
        new Error('Scan could not be resumed because required source data is missing.'),
        dependencies.now ?? (() => new Date())
      )
      continue
    }

    await enqueueScanJob(dependencies.query, id, queueOptions(dependencies).maxAttempts)
  }
  // A running scan with no job (for example from before the queue existed) gets an expired claim to re-run from.
  await dependencies.query(
    `INSERT INTO workspace_scan_jobs (scan_id, state, lease_expires_at)
     SELECT id, 'claimed', NOW() FROM workspace_scans WHERE status = 'running'
     ON CONFLICT (scan_id) DO NOTHING`
  )
  startScanQueuePolling(dependencies)
  await drainScanQueue(dependencies)
}

async function loadScan(query: WorkspaceQuery, scanId: string): Promise<(WorkspaceScanRecord & { upload_payload?: string | null }) | null> {
  const result = await query(
    `SELECT id, workspace_id, requested_by, source, source_url, source_branch, upload_payload, status, step, error_message,
            graph_json, report_json, created_at, updated_at, started_at, finished_at, project_id
     FROM workspace_scans
     WHERE id = $1`,
    [scanId]
  )
  const row = result.rows[0]
  if (!row) return null
  return row as unknown as WorkspaceScanRecord & { upload_payload?: string | null }
}

/**
 * Replaces file meta only while this run holds the job. One statement: the job row is locked FOR SHARE first, so a
 * concurrent re-claim (which updates that row) waits until the delete and insert are done. Runs outside the queue
 * use the plain replace.
 */
async function replaceScanFileMetaFenced(
  query: WorkspaceQuery,
  scanId: string,
  entries: ReadonlyArray<{ path: string; summary: string | null }>
): Promise<void> {
  const claim = currentClaim.getStore()
  if (!claim || claim.scanId !== scanId) {
    await replaceScanFileMeta(query, scanId, entries)
    return
  }
  await query(
    `WITH held AS MATERIALIZED (
       SELECT scan_id FROM workspace_scan_jobs
       WHERE scan_id = $1 AND lease_owner = $2 AND state = 'claimed'
       FOR SHARE
     ), cleared AS (
       DELETE FROM workspace_scan_file_meta
       WHERE scan_id = $1 AND EXISTS (SELECT 1 FROM held)
     )
     INSERT INTO workspace_scan_file_meta (scan_id, path, summary)
     SELECT $1, path, summary
     FROM UNNEST($3::text[], $4::text[]) AS rows(path, summary)
     WHERE EXISTS (SELECT 1 FROM held)`,
    [scanId, claim.leaseOwner, entries.map(entry => entry.path), entries.map(entry => entry.summary)]
  )
}

async function updateScan(
  query: WorkspaceQuery,
  scanId: string,
  patch: Partial<{
    status: ScanStatus
    step: ScanStep | null
    error_message: string | null
    graph_json: unknown
    report_json: unknown
    receipt_json: unknown
    started_at: Date
    finished_at: Date
    upload_payload: null
  }>,
  options?: { onlyIfRunning?: boolean }
): Promise<void> {
  const fields: string[] = ['updated_at = NOW()']
  const params: unknown[] = []
  let index = 1

  if (patch.status !== undefined) {
    fields.push(`status = $${index++}`)
    params.push(patch.status)
  }
  if (patch.step !== undefined) {
    fields.push(`step = $${index++}`)
    params.push(patch.step)
  }
  if (patch.error_message !== undefined) {
    fields.push(`error_message = $${index++}`)
    params.push(patch.error_message)
  }
  if (patch.graph_json !== undefined) {
    fields.push(`graph_json = $${index++}`)
    params.push(patch.graph_json)
  }
  if (patch.report_json !== undefined) {
    fields.push(`report_json = $${index++}`)
    params.push(patch.report_json)
  }
  if (patch.receipt_json !== undefined) {
    fields.push(`receipt_json = $${index++}`)
    params.push(patch.receipt_json)
  }
  if (patch.started_at !== undefined) {
    fields.push(`started_at = $${index++}`)
    params.push(patch.started_at)
  }
  if (patch.finished_at !== undefined) {
    fields.push(`finished_at = $${index++}`)
    params.push(patch.finished_at)
  }
  // The upload archive is only needed while the scan can still run (or be retried); terminal rows drop it.
  if (patch.upload_payload === null || patch.status === 'succeeded' || patch.status === 'failed') {
    fields.push('upload_payload = NULL')
  }

  params.push(scanId)
  const scanIdParam = index
  let where = `WHERE id = $${index}`
  if (options?.onlyIfRunning) {
    index++
    params.push('running')
    where += ` AND status = $${index}`
  }
  const claim = currentClaim.getStore()
  if (claim && claim.scanId === scanId) {
    index++
    params.push(claim.leaseOwner)
    // FOR SHARE locks the job row for this statement, so a concurrent re-claim waits until the update is done.
    where = `WITH held AS MATERIALIZED (
      SELECT scan_id FROM workspace_scan_jobs
      WHERE scan_id = $${scanIdParam} AND lease_owner = $${index} AND state = 'claimed'
      FOR SHARE
    )
    UPDATE workspace_scans SET ${fields.join(', ')} ${where} AND EXISTS (SELECT 1 FROM held)`
    await query(where, params)
    return
  }

  await query(`UPDATE workspace_scans SET ${fields.join(', ')} ${where}`, params)
}

export function encodeUploadPayload(payload: Buffer): string {
  return payload.toString('base64')
}

export { runWorkspaceScan }
