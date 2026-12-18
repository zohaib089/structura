import { createHash, randomUUID } from 'node:crypto'
import { GraphReadError, readGraph, serializeGraph, GRAPH_SCHEMA_VERSION } from '@atlasmith/engine'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { serializeScan } from '../workers/scan-contracts.js'
import { omitDocSummaries } from '../workers/scan-worker.js'
import { hasProjectAccess } from '../services/project-access.js'
import { checkSavedBrowserScanCap } from '../services/entitlements.js'
import type { WorkspaceDatabase, WorkspaceQuery } from '../db/types.js'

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
}

export const DEFAULT_BROWSER_SCAN_UPLOAD_LIMITS: BrowserScanUploadLimits = {
  maxBodyBytes: 32 * 1024 * 1024,
  maxNodes: 250_000,
  maxEdges: 1_000_000,
  maxPerUser: 20,
  maxPerWorkspace: 60,
  windowMs: 60 * 60 * 1000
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
    windowMs: DEFAULT_BROWSER_SCAN_UPLOAD_LIMITS.windowMs
  }
}

/** Strips arbitrary `extensions` bags from uploaded graphs so unattested uploads cannot store arbitrary JSON. */
export function omitExtensions(value: unknown): unknown {
  if (Array.isArray(value)) {
    for (const item of value) omitExtensions(item)
    return value
  }
  if (value !== null && typeof value === 'object') {
    delete (value as Record<string, unknown>).extensions
    for (const child of Object.values(value as Record<string, unknown>)) omitExtensions(child)
  }
  return value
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

async function projectAccessible(query: WorkspaceQuery, workspaceId: string, projectId: string, userId: string, role: string): Promise<boolean> {
  const result = await query(
    `SELECT p.access_restricted,
            EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = p.id AND pm.user_id = $3) AS is_listed
     FROM projects p
     WHERE p.id = $1 AND p.workspace_id = $2`,
    [projectId, workspaceId, userId]
  )
  const project = result.rows[0]
  return Boolean(project) && hasProjectAccess(role, project!.access_restricted, project!.is_listed)
}

const SCAN_COLUMNS = `id, workspace_id, requested_by, source, source_url, source_branch, status, step,
                error_message, created_at, updated_at, started_at, finished_at, project_id`

function fail(reply: FastifyReply, code: number, message: string, extra: Record<string, unknown> = {}) {
  return reply.code(code).send({ success: false, message, ...extra })
}

export function registerBrowserScanRoutes(
  app: FastifyInstance,
  database: WorkspaceDatabase,
  limits: BrowserScanUploadLimits = browserScanUploadLimitsFromEnv(),
  limiter: UserRateLimiter = new UserRateLimiter(limits.maxPerUser, limits.windowMs),
  workspaceLimiter: UserRateLimiter = new UserRateLimiter(limits.maxPerWorkspace ?? 60, limits.windowMs),
  idempotencyCache: BrowserScanIdempotencyCache = new BrowserScanIdempotencyCache()
): void {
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
        const userId = await authenticatedUserId(request.headers.authorization, database)
        if (!userId) return fail(reply, 401, 'Authentication required.')
        const role = await membershipRole(database, request.params.workspaceId, userId)
        if (!role) return fail(reply, 404, 'Workspace not found.')
        const rawIdempotencyKey = request.headers['idempotency-key']
        let idempotencyKey: string | undefined
        if (rawIdempotencyKey !== undefined) {
          if (typeof rawIdempotencyKey !== 'string' || !IDEMPOTENCY_KEY_RE.test(rawIdempotencyKey)) {
            return fail(reply, 400, 'Idempotency-Key must be 1 to 128 printable ASCII characters.')
          }
          idempotencyKey = `${request.params.workspaceId}:${userId}:${rawIdempotencyKey}`
          const cached = idempotencyCache.get(idempotencyKey)
          if (cached) return reply.code(201).send({ success: true, scan: cached })
        }
        const decision = limiter.consume(userId)
        if (!decision.allowed) {
          void reply.header('retry-after', String(decision.retryAfterSeconds))
          return fail(reply, 429, 'Too many browser scan uploads. Try again later.')
        }
        const workspaceDecision = workspaceLimiter.consume(request.params.workspaceId)
        if (!workspaceDecision.allowed) {
          void reply.header('retry-after', String(workspaceDecision.retryAfterSeconds))
          return fail(reply, 429, 'Too many browser scan uploads for this workspace. Try again later.')
        }
        ;(request as FastifyRequest & { browserScanUser?: { userId: string; role: string; idempotencyKey?: string } }).browserScanUser = {
          userId,
          role,
          idempotencyKey
        }
      }
    },
    async (request, reply) => {
      const { userId, role, idempotencyKey } = (
        request as FastifyRequest & { browserScanUser: { userId: string; role: string; idempotencyKey?: string } }
      ).browserScanUser
      const workspaceId = request.params.workspaceId
      const text = request.body
      if (typeof text !== 'string') return fail(reply, 415, 'Send the graph.json document as application/json.')

      let graph
      try {
        const read = readGraph(text, { maxLength: limits.maxBodyBytes })
        if (read.newerMinor) {
          return fail(reply, 400, `schemaVersion ${read.version} is newer than this server supports (${GRAPH_SCHEMA_VERSION}).`)
        }
        graph = read.graph
      } catch (error) {
        if (error instanceof GraphReadError) {
          return fail(reply, 400, 'The uploaded graph is not a valid graph.json document.', {
            issues: error.issues.map(issue => ({ path: issue.path, message: issue.message }))
          })
        }
        throw error
      }
      if (graph.nodes.length > limits.maxNodes) return fail(reply, 413, `The graph has more than ${limits.maxNodes} nodes.`)
      if (graph.edges.length > limits.maxEdges) return fail(reply, 413, `The graph has more than ${limits.maxEdges} edges.`)

      const projectIdRaw = request.query.project_id
      const projectId = typeof projectIdRaw === 'string' && projectIdRaw.trim() ? projectIdRaw.trim() : null
      const id = randomUUID()
      const finishedAt = new Date()
      // Store the canonical serialization, so the stored graph is exactly what the engine would write.
      // Same privacy rule as hosted scans: docSummary (source-comment text) and arbitrary extensions are never stored.
      const stored = omitExtensions(omitDocSummaries(JSON.parse(serializeGraph(graph)) as unknown))
      const inserted = await database.transaction(async query => {
        if (projectId && !(await projectAccessible(query, workspaceId, projectId, userId, role))) return null
        const cap = await checkSavedBrowserScanCap(query, workspaceId)
        if (!cap.ok) return { planError: cap.error }
        return query(
          `INSERT INTO workspace_scans (
             id, workspace_id, requested_by, source, project_id, status, graph_json, started_at, finished_at
           ) VALUES ($1, $2, $3, 'browser', $4, 'succeeded', $5::jsonb, $6, $6)
           RETURNING ${SCAN_COLUMNS}`,
          [id, workspaceId, userId, projectId, JSON.stringify(stored), finishedAt]
        )
      })
      if (!inserted) return fail(reply, 404, 'Project not found.')
      if ('planError' in inserted) return reply.code(403).send(inserted.planError)
      const scan = serializeScan(inserted.rows[0] as never)
      if (idempotencyKey) idempotencyCache.set(idempotencyKey, scan)
      return reply.code(201).send({ success: true, scan })
    }
  )
  })
}
