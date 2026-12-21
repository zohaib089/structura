import { createHash, randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyReply } from 'fastify'
import type { WorkspaceDatabase } from '../db/types.js'
import { canAccessProjectScan } from '../services/project-access.js'
import { recordAuditEvent } from '../services/workspace-audit.js'
import {
  generateShareToken,
  hashShareToken,
  isShareTokenFormat,
  parseShareLinkInput,
  toShareLinkSummary,
  toSharedScan
} from '../services/share-links.js'
import { UserRateLimiter } from './browser-scan-routes.js'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MANAGER_ROLES = new Set(['owner', 'admin'])
const NOT_FOUND = { success: false, message: 'Shared scan not found.' }

export interface ShareLinkRouteOptions {
  /** Public GET /api/shared/:token requests per IP per window (default 60/min). */
  publicLimiter?: UserRateLimiter
}

async function authenticatedUserId(authorization: string | undefined, database: WorkspaceDatabase) {
  if (!authorization?.startsWith('Bearer ')) return null
  const token = authorization.slice(7).trim()
  if (!token) return null
  const result = await database.query(
    'SELECT user_id FROM auth_sessions WHERE token_hash = $1 AND expires_at > NOW()',
    [createHash('sha256').update(token).digest('hex')]
  )
  const userId = result.rows[0]?.user_id
  return typeof userId === 'string' ? userId : null
}

type Params = { workspaceId: string; scanId: string }

/**
 * Shared guard for the management endpoints: 401 session, 400 UUIDs, 404 non-member, 403 member role,
 * 404 scan missing / other workspace / restricted project. Returns the caller and scan row, or null after replying.
 */
async function authorize(database: WorkspaceDatabase, params: Params, authorization: string | undefined, reply: FastifyReply) {
  const userId = await authenticatedUserId(authorization, database)
  if (!userId) {
    await reply.code(401).send({ success: false, message: 'An active session is required.' })
    return null
  }
  if (!UUID_RE.test(params.workspaceId) || !UUID_RE.test(params.scanId)) {
    await reply.code(400).send({ success: false, message: 'workspaceId and scanId must be UUIDs.' })
    return null
  }
  const membership = await database.query(
    'SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2',
    [params.workspaceId, userId]
  )
  const role = membership.rows[0]?.role
  if (typeof role !== 'string') {
    await reply.code(404).send({ success: false, message: 'Workspace not found.' })
    return null
  }
  if (!MANAGER_ROLES.has(role)) {
    await reply.code(403).send({ success: false, message: 'Only workspace owners and admins can manage share links.' })
    return null
  }
  const scanResult = await database.query(
    `SELECT s.id, s.status, s.project_id, (s.graph_json IS NOT NULL) AS has_graph,
            p.access_restricted AS project_access_restricted,
            EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = s.project_id AND pm.user_id = $3) AS project_is_listed
     FROM workspace_scans s LEFT JOIN projects p ON p.id = s.project_id
     WHERE s.workspace_id = $1 AND s.id = $2`,
    [params.workspaceId, params.scanId, userId]
  )
  const scan = scanResult.rows[0]
  if (!scan || !canAccessProjectScan(role, scan.project_id, scan.project_access_restricted, scan.project_is_listed)) {
    await reply.code(404).send({ success: false, message: 'Scan not found.' })
    return null
  }
  return { userId, scan }
}

export function registerShareLinkRoutes(app: FastifyInstance, database: WorkspaceDatabase, options: ShareLinkRouteOptions = {}): void {
  const publicLimiter = options.publicLimiter ?? new UserRateLimiter(60, 60_000)

  app.post<{ Params: Params }>('/api/workspaces/:workspaceId/scans/:scanId/share-links', async (request, reply) => {
    const auth = await authorize(database, request.params, request.headers.authorization, reply)
    if (!auth) return reply
    const input = parseShareLinkInput(request.body)
    if (!input.ok) return reply.code(400).send({ success: false, message: input.message })
    // Only completed scans with a graph can be shared: 409 while queued/running or when failed/without a graph.
    if (auth.scan.status !== 'succeeded' || auth.scan.has_graph !== true) {
      return reply.code(409).send({ success: false, message: 'Only completed scans with a graph can be shared.' })
    }
    const token = generateShareToken()
    const id = randomUUID()
    const created = await database.transaction(async query => {
      const result = await query(
        `INSERT INTO scan_share_links (id, workspace_id, scan_id, token_hash, label, created_by, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $7::int IS NULL THEN NULL ELSE NOW() + ($7::int * INTERVAL '1 day') END)
         RETURNING id, label, expires_at, created_at, view_count, last_accessed_at`,
        [id, request.params.workspaceId, request.params.scanId, hashShareToken(token), input.label, auth.userId, input.expiresInDays]
      )
      await recordAuditEvent(query, {
        workspaceId: request.params.workspaceId,
        actorUserId: auth.userId,
        action: 'share_link.created',
        targetType: 'share_link',
        targetId: id,
        details: { scan_id: request.params.scanId, label: input.label, expires_in_days: input.expiresInDays }
      })
      return result.rows[0]
    })
    const summary = toShareLinkSummary(created)
    return reply.code(201).send({
      success: true,
      shareLink: {
        id: summary.id, token, label: summary.label, expiresAt: summary.expiresAt, createdAt: summary.createdAt,
        viewCount: summary.viewCount, lastAccessedAt: summary.lastAccessedAt
      }
    })
  })

  app.get<{ Params: Params }>('/api/workspaces/:workspaceId/scans/:scanId/share-links', async (request, reply) => {
    const auth = await authorize(database, request.params, request.headers.authorization, reply)
    if (!auth) return reply
    const result = await database.query(
      `SELECT id, label, expires_at, revoked_at, created_at, created_by, view_count, last_accessed_at FROM scan_share_links
       WHERE workspace_id = $1 AND scan_id = $2 ORDER BY created_at DESC, id DESC`,
      [request.params.workspaceId, request.params.scanId]
    )
    return { success: true, shareLinks: result.rows.map(toShareLinkSummary) }
  })

  app.delete<{ Params: Params & { linkId: string } }>(
    '/api/workspaces/:workspaceId/scans/:scanId/share-links/:linkId',
    async (request, reply) => {
      const auth = await authorize(database, request.params, request.headers.authorization, reply)
      if (!auth) return reply
      if (!UUID_RE.test(request.params.linkId)) {
        return reply.code(400).send({ success: false, message: 'linkId must be a UUID.' })
      }
      // Not idempotent by design: a second revoke (or an unknown link) is 404.
      const revoked = await database.transaction(async query => {
        const result = await query(
          `UPDATE scan_share_links SET revoked_at = NOW()
           WHERE id = $1 AND workspace_id = $2 AND scan_id = $3 AND revoked_at IS NULL
           RETURNING id, label, expires_at, revoked_at, created_at, created_by, view_count, last_accessed_at`,
          [request.params.linkId, request.params.workspaceId, request.params.scanId]
        )
        if (result.rows.length === 0) return null
        await recordAuditEvent(query, {
          workspaceId: request.params.workspaceId,
          actorUserId: auth.userId,
          action: 'share_link.revoked',
          targetType: 'share_link',
          targetId: request.params.linkId,
          details: { scan_id: request.params.scanId }
        })
        return result.rows[0]
      })
      if (!revoked) return reply.code(404).send({ success: false, message: 'Share link not found.' })
      return { success: true, shareLink: toShareLinkSummary(revoked) }
    }
  )

  app.get<{ Params: { token: string } }>('/api/shared/:token', async (request, reply) => {
    void reply
      .header('cache-control', 'no-store')
      .header('referrer-policy', 'no-referrer')
      .header('x-content-type-options', 'nosniff')
    const decision = publicLimiter.consume(`ip:${request.ip}`)
    if (!decision.allowed) {
      void reply.header('retry-after', String(decision.retryAfterSeconds))
      return reply.code(429).send({ success: false, message: 'Too many requests. Try again later.' })
    }
    // Invalid, unknown, expired and revoked tokens all get the same 404.
    if (!isShareTokenFormat(request.params.token)) return reply.code(404).send(NOT_FOUND)
    // One atomic statement: the counter moves only when the link is active and its scan is still viewable.
    const result = await database.query(
      `WITH viewed AS (
         UPDATE scan_share_links l
         SET view_count = l.view_count + 1, last_accessed_at = NOW()
         FROM workspace_scans s
         WHERE l.token_hash = $1 AND l.revoked_at IS NULL AND (l.expires_at IS NULL OR l.expires_at > NOW())
           AND s.id = l.scan_id AND s.workspace_id = l.workspace_id
           AND s.status = 'succeeded' AND s.graph_json IS NOT NULL
         RETURNING l.label, s.id AS scan_id, s.created_at AS scan_created_at, s.graph_json, s.report_json, s.project_id
       )
       SELECT v.label, v.scan_id, v.scan_created_at, v.graph_json, v.report_json, p.name AS project_name
       FROM viewed v LEFT JOIN projects p ON p.id = v.project_id`,
      [hashShareToken(request.params.token)]
    )
    const row = result.rows[0]
    if (!row) return reply.code(404).send(NOT_FOUND)
    return toSharedScan(row)
  })
}
