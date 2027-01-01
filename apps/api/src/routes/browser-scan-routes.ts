import { createHash, randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { serializeScan } from '../workers/scan-contracts.js'
import { canEditProject, hasProjectAccess } from '../services/project-access.js'
import { checkSavedBrowserScanCap } from '../services/entitlements.js'
import { generateBrowserScanReport } from '../services/browser-scan-report.js'
import {
  DEFAULT_WORKER_PARSE_THRESHOLD_BYTES,
  DEFAULT_WORKER_PARSE_TIMEOUT_MS,
  omitExtensions,
  parseBrowserGraph
} from '../services/browser-graph-worker.js'
import type { WorkspaceDatabase, WorkspaceQuery } from '../db/types.js'
import { recordScanCreated } from '../services/workspace-audit.js'
import { PROJECT_NOT_FOUND, projectBelongsToWorkspace } from '../services/project-ownership.js'
import { driftCountOf, notifyScanCompleted, type DeliveryDeps } from '../services/workspace-webhooks.js'
import {
  attestBrowserGraph,
  parseUploadedJson,
  readBrowserEnvelope,
  type AttestationFailure,
  type BrowserGraphExtras
} from '../services/browser-graph-attestation.js'
import { bearerApiToken, verifyWorkspaceApiToken } from '../services/workspace-api-tokens.js'

export { omitExtensions }

/**
 * Saves the result of a scan that ran in the user's browser as a finished workspace scan.
 *
 * The body is the graph.json document itself (Content-Type: application/json). It is untrusted input:
 *  - the body is capped by bytes while it streams in, before JSON parsing finishes (413);
 *  - it is validated with the engine's strict graph reader (closed schema: unknown fields are rejected;
 *    a newer minor schemaVersion is refused rather than stripped; semantic checks apply);
 *  - node and edge counts are capped (413).
 * Uploads are limited per user. Nothing from the body, and no token, is logged.
 */
export interface BrowserScanUploadLimits {
  maxBodyBytes: number
  maxNodes: number
  maxEdges: number
  /** Uploads allowed per user per window. */
  maxPerUser: number
  /** Uploads allowed per workspace per window. */
  maxPerWorkspace?: number
  windowMs: number
  /** TTL for Postgres-backed Idempotency-Key records (default 24h). */
  idempotencyTtlMs?: number
  /** Payloads at or above this size in UTF-8 bytes are parsed on a worker thread (default 256 KiB). */
  workerThresholdBytes?: number
  /** Timeout for worker-thread graph validation (default 10s). */
  workerTimeoutMs?: number
}

export const DEFAULT_BROWSER_SCAN_UPLOAD_LIMITS: BrowserScanUploadLimits = {
  maxBodyBytes: 32 * 1024 * 1024,
  maxNodes: 250_000,
  maxEdges: 1_000_000,
  maxPerUser: 20,
  maxPerWorkspace: 60,
  windowMs: 60 * 60 * 1000,
  idempotencyTtlMs: 24 * 60 * 60 * 1000,
  workerThresholdBytes: DEFAULT_WORKER_PARSE_THRESHOLD_BYTES,
  workerTimeoutMs: DEFAULT_WORKER_PARSE_TIMEOUT_MS
}

function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback
}

export function browserScanUploadLimitsFromEnv(env: NodeJS.ProcessEnv = process.env): BrowserScanUploadLimits {
  return {
    maxBodyBytes: positiveInt(env.BROWSER_SCAN_MAX_BODY_BYTES, DEFAULT_BROWSER_SCAN_UPLOAD_LIMITS.maxBodyBytes),
    maxNodes: positiveInt(env.BROWSER_SCAN_MAX_NODES, DEFAULT_BROWSER_SCAN_UPLOAD_LIMITS.maxNodes),
    maxEdges: positiveInt(env.BROWSER_SCAN_MAX_EDGES, DEFAULT_BROWSER_SCAN_UPLOAD_LIMITS.maxEdges),
    maxPerUser: positiveInt(env.BROWSER_SCAN_MAX_UPLOADS_PER_HOUR, DEFAULT_BROWSER_SCAN_UPLOAD_LIMITS.maxPerUser),
    maxPerWorkspace: positiveInt(
      env.BROWSER_SCAN_MAX_WORKSPACE_UPLOADS_PER_HOUR,
      DEFAULT_BROWSER_SCAN_UPLOAD_LIMITS.maxPerWorkspace ?? 60
    ),
    windowMs: DEFAULT_BROWSER_SCAN_UPLOAD_LIMITS.windowMs,
    workerThresholdBytes: positiveInt(
      env.BROWSER_SCAN_WORKER_THRESHOLD_BYTES,
      DEFAULT_WORKER_PARSE_THRESHOLD_BYTES
    ),
    workerTimeoutMs: positiveInt(
      env.BROWSER_SCAN_WORKER_TIMEOUT_MS,
      DEFAULT_WORKER_PARSE_TIMEOUT_MS
    )
  }
}

const IDEMPOTENCY_KEY_RE = /^[!-~]{1,128}$/

/** Bounded in-process cache for optional `Idempotency-Key` replays on browser scan uploads. */
export class BrowserScanIdempotencyCache {
  private readonly entries = new Map<string, { scan: ReturnType<typeof serializeScan>; expiresAt: number }>()

  constructor(
    private readonly ttlMs = 15 * 60 * 1000,
    private readonly now: () => number = Date.now,
    private readonly maxEntries = 10_000
  ) {}

  get(key: string): ReturnType<typeof serializeScan> | null {
    const entry = this.entries.get(key)
    if (!entry) return null
    if (entry.expiresAt <= this.now()) {
      this.entries.delete(key)
      return null
    }
    return entry.scan
  }

  set(key: string, scan: ReturnType<typeof serializeScan>): void {
    const now = this.now()
    if (this.entries.size >= this.maxEntries) {
      for (const [k, v] of this.entries) if (v.expiresAt <= now) this.entries.delete(k)
      if (this.entries.size >= this.maxEntries) this.entries.delete(this.entries.keys().next().value as string)
    }
    this.entries.set(key, { scan, expiresAt: now + this.ttlMs })
  }
}

/** Fixed-window counter per key, bounded in size. Per process, like the auth rate limiter. */
export class UserRateLimiter {
  private readonly buckets = new Map<string, { count: number; resetAt: number }>()

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
    private readonly maxTrackedKeys = 50_000
  ) {}

  consume(userId: string): { allowed: boolean; retryAfterSeconds: number } {
    const now = this.now()
    let bucket = this.buckets.get(userId)
    if (!bucket || bucket.resetAt <= now) {
      if (this.buckets.size >= this.maxTrackedKeys) {
        for (const [key, value] of this.buckets) if (value.resetAt <= now) this.buckets.delete(key)
        if (this.buckets.size >= this.maxTrackedKeys) this.buckets.delete(this.buckets.keys().next().value as string)
      }
      bucket = { count: 0, resetAt: now + this.windowMs }
      this.buckets.set(userId, bucket)
    }
    bucket.count += 1
    if (bucket.count > this.limit) return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)) }
    return { allowed: true, retryAfterSeconds: 0 }
  }
}

async function authenticatedUserId(authorization: string | undefined, database: WorkspaceDatabase): Promise<string | null> {
  const token = authorization?.startsWith('Bearer ') ? authorization.slice(7).trim() : ''
  if (!token) return null
  const tokenHash = createHash('sha256').update(token).digest('hex')
  const result = await database.query(
    'SELECT user_id FROM auth_sessions WHERE token_hash = $1 AND expires_at > NOW()',
    [tokenHash]
  )
  const userId = result.rows[0]?.user_id
  return typeof userId === 'string' ? userId : null
}

async function membershipRole(database: WorkspaceDatabase, workspaceId: string, userId: string): Promise<string | null> {
  const result = await database.query(
    'SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2',
    [workspaceId, userId]
  )
  const role = result.rows[0]?.role
  return typeof role === 'string' && role.length > 0 ? role : null
}

async function projectWriteAccess(
  query: WorkspaceQuery,
  workspaceId: string,
  projectId: string,
  userId: string,
  role: string
): Promise<'ok' | 'not-found' | 'forbidden'> {
  const result = await query(
    `SELECT p.access_restricted,
            (pm.user_id IS NOT NULL) AS is_listed,
            pm.role AS project_role
     FROM projects p
     LEFT JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = $3
     WHERE p.id = $1 AND p.workspace_id = $2`,
    [projectId, workspaceId, userId]
  )
  const project = result.rows[0]
  if (!project || !hasProjectAccess(role, project.access_restricted, project.is_listed)) return 'not-found'
  if (!canEditProject(role, project.access_restricted, project.project_role ?? (project.is_listed ? 'editor' : null))) return 'forbidden'
  return 'ok'
}

const SCAN_COLUMNS = `id, workspace_id, requested_by, source, source_url, source_branch, status, step,
                error_message, created_at, updated_at, started_at, finished_at, project_id`

function fail(reply: FastifyReply, code: number, message: string, extra: Record<string, unknown> = {}) {
  return reply.code(code).send({ success: false, message, ...extra })
}

export interface BrowserScanRouteOptions {
  /** Use Postgres for workspace rate-limit counts and 24h Idempotency-Key persistence. */
  durable?: boolean
  /** Graph-derived report.json v1 generation (best-effort; null keeps report_json NULL). Overridable in tests. */
  generateReport?: typeof generateBrowserScanReport
  /** Warning sink for report generation fallbacks (fixed messages only). */
  log?: (message: string) => void
  /** Overridable webhook delivery transport (tests). */
  webhookDelivery?: DeliveryDeps
}

const PREFIXED_SCAN_COLUMNS = `s.id, s.workspace_id, s.requested_by, s.source, s.source_url, s.source_branch, s.status, s.step,
                s.error_message, s.created_at, s.updated_at, s.started_at, s.finished_at, s.project_id`

async function findDurableIdempotentScan(
  query: WorkspaceQuery,
  workspaceId: string,
  idempotencyKey: string,
  ttlMs: number
): Promise<Record<string, unknown> | null> {
  const result = await query(
    `SELECT ${PREFIXED_SCAN_COLUMNS}
     FROM browser_scan_idempotency_keys k
     JOIN workspace_scans s ON s.id = k.scan_id
     WHERE k.workspace_id = $1
       AND k.idempotency_key = $2
       AND k.created_at > NOW() - ($3 * INTERVAL '1 millisecond')`,
    [workspaceId, idempotencyKey, ttlMs]
  )
  return result.rows[0] ?? null
}

async function checkDurableWorkspaceRateLimit(
  query: WorkspaceQuery,
  workspaceId: string,
  maxPerWorkspace: number,
  windowMs: number
): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  const result = await query(
    `SELECT COUNT(*)::int AS upload_count, MIN(created_at) AS oldest_created_at
     FROM workspace_scans
     WHERE workspace_id = $1
       AND source = 'browser'
       AND created_at > NOW() - ($2 * INTERVAL '1 millisecond')`,
    [workspaceId, windowMs]
  )
  const count = Number(result.rows[0]?.upload_count ?? 0)
  if (count < maxPerWorkspace) return { allowed: true, retryAfterSeconds: 0 }
  const oldestRaw = result.rows[0]?.oldest_created_at
  const oldestMs = oldestRaw instanceof Date ? oldestRaw.getTime() : typeof oldestRaw === 'string' ? Date.parse(oldestRaw) : Number.NaN
  const remainingMs = Number.isFinite(oldestMs) ? oldestMs + windowMs - Date.now() : windowMs
  return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(remainingMs / 1000)) }
}

export function registerBrowserScanRoutes(
  app: FastifyInstance,
  database: WorkspaceDatabase,
  limits: BrowserScanUploadLimits = browserScanUploadLimitsFromEnv(),
  limiter: UserRateLimiter = new UserRateLimiter(limits.maxPerUser, limits.windowMs),
  workspaceLimiter: UserRateLimiter = new UserRateLimiter(limits.maxPerWorkspace ?? 60, limits.windowMs),
  idempotencyCache: BrowserScanIdempotencyCache = new BrowserScanIdempotencyCache(),
  options: BrowserScanRouteOptions = {}
): void {
  const durable = options.durable === true
  const maxPerWorkspace = limits.maxPerWorkspace ?? DEFAULT_BROWSER_SCAN_UPLOAD_LIMITS.maxPerWorkspace ?? 60
  const idempotencyTtlMs = limits.idempotencyTtlMs ?? DEFAULT_BROWSER_SCAN_UPLOAD_LIMITS.idempotencyTtlMs ?? 24 * 60 * 60 * 1000
  // Keep the body as text inside this plugin only, so the engine reader parses it itself (depth limit,
  // forbidden keys such as __proto__) instead of Fastify's JSON parser.
  void app.register(async scope => {
  scope.removeContentTypeParser('application/json')
  scope.addContentTypeParser('application/json', { parseAs: 'string', bodyLimit: limits.maxBodyBytes }, (_request, body, done) => {
    done(null, body)
  })
  scope.post<{ Params: { workspaceId: string }; Querystring: { project_id?: string } }>(
    '/api/workspaces/:workspaceId/scans/browser',
    {
      bodyLimit: limits.maxBodyBytes,
      // Runs before the body is read: unauthenticated or over-limit callers never make the server buffer it.
      onRequest: async (request, reply) => {
        // `Bearer atm_...` workspace API tokens (scans:write) upload as the token's creator with workspace-level
        // project visibility; every other Authorization header keeps session auth.
        const apiToken = bearerApiToken(request.headers.authorization)
        let userId: string | null
        let role: string | null
        if (apiToken) {
          const verified = await verifyWorkspaceApiToken(database.query, apiToken, request.params.workspaceId, 'scans:write')
          if (!verified.ok) return fail(reply, verified.status, verified.message)
          // workspace_scans.requested_by is NOT NULL, so a token whose creator was deleted cannot upload.
          if (!verified.createdBy) return fail(reply, 403, 'API token creator no longer exists. Create a new token.')
          userId = verified.createdBy
          role = 'owner'
        } else {
          userId = await authenticatedUserId(request.headers.authorization, database)
          if (!userId) return fail(reply, 401, 'Authentication required.')
          role = await membershipRole(database, request.params.workspaceId, userId)
          if (!role) return fail(reply, 404, 'Workspace not found.')
        }
        const rawIdempotencyKey = request.headers['idempotency-key']
        let idempotencyKey: string | undefined
        let rawKey: string | undefined
        if (rawIdempotencyKey !== undefined) {
          if (typeof rawIdempotencyKey !== 'string' || !IDEMPOTENCY_KEY_RE.test(rawIdempotencyKey)) {
            return fail(reply, 400, 'Idempotency-Key must be 1 to 128 printable ASCII characters.')
          }
          rawKey = rawIdempotencyKey
          if (durable) {
            const existing = await findDurableIdempotentScan(database.query, request.params.workspaceId, rawKey, idempotencyTtlMs)
            if (existing) return reply.code(201).send({ success: true, scan: serializeScan(existing as never) })
          } else {
            idempotencyKey = `${request.params.workspaceId}:${userId}:${rawKey}`
            const cached = idempotencyCache.get(idempotencyKey)
            if (cached) return reply.code(201).send({ success: true, scan: cached })
          }
        }
        const decision = limiter.consume(userId)
        if (!decision.allowed) {
          void reply.header('retry-after', String(decision.retryAfterSeconds))
          return fail(reply, 429, 'Too many browser scan uploads. Try again later.')
        }
        const workspaceDecision = durable
          ? await checkDurableWorkspaceRateLimit(database.query, request.params.workspaceId, maxPerWorkspace, limits.windowMs)
          : workspaceLimiter.consume(request.params.workspaceId)
        if (!workspaceDecision.allowed) {
          void reply.header('retry-after', String(workspaceDecision.retryAfterSeconds))
          return fail(reply, 429, 'Too many browser scan uploads for this workspace. Try again later.')
        }
        ;(request as FastifyRequest & { browserScanUser?: { userId: string; role: string; idempotencyKey?: string; rawKey?: string } }).browserScanUser = {
          userId,
          role,
          idempotencyKey,
          rawKey
        }
      }
    },
    async (request, reply) => {
      const { userId, role, idempotencyKey, rawKey } = (
        request as FastifyRequest & { browserScanUser: { userId: string; role: string; idempotencyKey?: string; rawKey?: string } }
      ).browserScanUser
      const workspaceId = request.params.workspaceId
      const text = request.body
      if (typeof text !== 'string') return fail(reply, 415, 'Send the graph.json document as application/json.')

      const parseOptions = {
        maxLength: limits.maxBodyBytes,
        maxNodes: limits.maxNodes,
        maxEdges: limits.maxEdges,
        workerThresholdBytes: limits.workerThresholdBytes,
        workerTimeoutMs: limits.workerTimeoutMs
      }
      const rejectAttestation = (failure: AttestationFailure, extra: Record<string, unknown> = {}) =>
        fail(reply, 400, failure.message, { code: failure.code, details: failure.details, ...extra })

      let graphText = text
      let extras: BrowserGraphExtras = {}
      let wrapped = false
      let parsed = await parseBrowserGraph(text, parseOptions)
      // A raw graph.json remains the normal body. An envelope is only considered when the body is not a graph.
      if (!parsed.ok && parsed.status === 400 && parsed.issues) {
        const envelope = readBrowserEnvelope(text)
        if (envelope.kind === 'invalid') return rejectAttestation(envelope.failure)
        if (envelope.kind === 'envelope') {
          graphText = envelope.graphText
          extras = envelope.extras
          wrapped = true
          parsed = await parseBrowserGraph(graphText, parseOptions)
        }
      }

      const hashHeader = request.headers['x-atlasmith-graph-sha256']
      if (hashHeader !== undefined) {
        if (extras.graphSha256 !== undefined && extras.graphSha256 !== hashHeader) {
          return rejectAttestation({
            ok: false,
            code: 'GRAPH_INTEGRITY_MISMATCH',
            message: 'X-Atlasmith-Graph-Sha256 does not match graphSha256.',
            details: { field: '/graphSha256' }
          })
        }
        extras = { ...extras, graphSha256: hashHeader }
      }

      const needsOriginal = wrapped || hashHeader !== undefined
      if (!parsed.ok) {
        if (parsed.status === 400) {
          // Keep the engine's messages and issues, and add a structured attestation code.
          const document = parseUploadedJson(graphText)
          const checked = document !== undefined && typeof document === 'object' && document !== null && !Array.isArray(document)
            ? attestBrowserGraph(document, extras)
            : null
          if (checked && !checked.ok) {
            return fail(reply, 400, parsed.message, {
              code: checked.code,
              details: checked.details,
              ...(parsed.issues ? { issues: parsed.issues } : {})
            })
          }
          return fail(reply, parsed.status, parsed.message, {
            code: 'INVALID_GRAPH_ATTESTATION',
            ...(parsed.issues ? { issues: parsed.issues } : {})
          })
        }
        return fail(reply, parsed.status, parsed.message, parsed.issues ? { issues: parsed.issues } : {})
      }

      const attestation = attestBrowserGraph(parsed.stored, extras, needsOriginal
        ? { rawGraph: graphText, originalGraph: parseUploadedJson(graphText) }
        : {})
      if (!attestation.ok) return rejectAttestation(attestation)

      const projectIdRaw = request.query.project_id
      const projectId = typeof projectIdRaw === 'string' && projectIdRaw.trim() ? projectIdRaw.trim() : null
      const id = randomUUID()
      const finishedAt = new Date()
      const stored = attestation.graph
      const storedText = JSON.stringify(stored)
      const report = await (options.generateReport ?? generateBrowserScanReport)(stored, {
        generatedAt: finishedAt,
        serializedBytes: Buffer.byteLength(storedText, 'utf8'),
        workerThresholdBytes: limits.workerThresholdBytes,
        timeoutMs: limits.workerTimeoutMs,
        log: options.log ?? (message => request.log.warn(message))
      })
      const inserted = await database.transaction(async query => {
        if (projectId && !(await projectBelongsToWorkspace(query, workspaceId, projectId))) return 'not-found' as const
        if (projectId) {
          const access = await projectWriteAccess(query, workspaceId, projectId, userId, role)
          if (access === 'not-found') return null
          if (access === 'forbidden') return 'forbidden' as const
        }
        if (durable && rawKey) {
          // Lock the workspace row so concurrent duplicate Idempotency-Key requests serialize cleanly.
          await query('SELECT id FROM workspaces WHERE id = $1 FOR UPDATE', [workspaceId])
          const existing = await findDurableIdempotentScan(query, workspaceId, rawKey, idempotencyTtlMs)
          if (existing) return { rows: [existing] }
        }
        const cap = await checkSavedBrowserScanCap(query, workspaceId)
        if (!cap.ok) return { planError: cap.error }
        const created = attestation.receipt
          ? await query(
            `INSERT INTO workspace_scans (
               id, workspace_id, requested_by, source, project_id, status, graph_json, started_at, finished_at, report_json, receipt_json
             ) VALUES ($1, $2, $3, 'browser', $4, 'succeeded', $5::jsonb, $6, $6, $7::jsonb, $8::jsonb)
             RETURNING ${SCAN_COLUMNS}`,
            [id, workspaceId, userId, projectId, storedText, finishedAt, report ? JSON.stringify(report) : null, JSON.stringify(attestation.receipt)]
          )
          : await query(
            `INSERT INTO workspace_scans (
               id, workspace_id, requested_by, source, project_id, status, graph_json, started_at, finished_at, report_json
             ) VALUES ($1, $2, $3, 'browser', $4, 'succeeded', $5::jsonb, $6, $6, $7::jsonb)
             RETURNING ${SCAN_COLUMNS}`,
            [id, workspaceId, userId, projectId, storedText, finishedAt, report ? JSON.stringify(report) : null]
          )
        // userId is the session user or, for API-token CI uploads, the token's (non-null) creator.
        await recordScanCreated(query, userId, created.rows[0] as Record<string, unknown>)
        if (durable && rawKey) {
          await query(
            `INSERT INTO browser_scan_idempotency_keys (workspace_id, idempotency_key, scan_id, created_at)
             VALUES ($1, $2, $3, NOW())
             ON CONFLICT (workspace_id, idempotency_key)
             DO UPDATE SET scan_id = EXCLUDED.scan_id, created_at = NOW()`,
            [workspaceId, rawKey, id]
          )
          await query(
            `DELETE FROM browser_scan_idempotency_keys
             WHERE workspace_id = $1 AND created_at <= NOW() - ($2 * INTERVAL '1 millisecond')`,
            [workspaceId, idempotencyTtlMs]
          )
        }
        return created
      })
      if (inserted === 'not-found') return reply.code(404).send(PROJECT_NOT_FOUND)
      if (inserted === 'forbidden') return reply.code(403).send({ success: false, code: 'FORBIDDEN', message: 'Project editor access is required to save scans.' })
      if (!inserted) return fail(reply, 404, 'Project not found.')
      if ('planError' in inserted) return reply.code(403).send(inserted.planError)
      const scan = serializeScan(inserted.rows[0] as never)
      // Only newly saved scans notify; durable idempotent replays return the earlier scan id.
      const savedRow = inserted.rows[0] as Record<string, unknown>
      if (String(savedRow.id) === id) {
        notifyScanCompleted(database.query, {
          workspaceId,
          scanId: id,
          projectId: typeof savedRow.project_id === 'string' ? savedRow.project_id : null,
          source: 'browser',
          driftCount: driftCountOf(parsed.stored),
          completedAt: finishedAt.toISOString()
        }, options.webhookDelivery)
      }
      if (idempotencyKey) idempotencyCache.set(idempotencyKey, scan)
      return reply.code(201).send({ success: true, scan })
    }
  )
  })
}
