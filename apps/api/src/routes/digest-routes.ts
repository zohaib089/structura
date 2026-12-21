import { createHash } from 'node:crypto'
import type { FastifyInstance, FastifyReply } from 'fastify'
import type { WorkspaceDatabase } from '../db/types.js'
import { recordAuditEvent } from '../services/workspace-audit.js'
import { DEFAULT_DIGEST_SETTINGS, loadWorkspaceDigest, parseDigestSettings } from '../services/weekly-digest.js'
import { digestEmail, type DigestMailer } from '../services/weekly-digest-runner.js'
import { UserRateLimiter } from './browser-scan-routes.js'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface DigestRouteOptions {
  now?: () => Date
  /** Mailer for send-test; defaults to an unconfigured mailer (sent: false). */
  mailer?: DigestMailer
  /** send-test limit per workspace+user (default 5 per hour). */
  testLimiter?: UserRateLimiter
}

const UNCONFIGURED_MAILER: DigestMailer = { configured: false, send: async () => {} }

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

/** 401 session -> 400 UUID -> 404 non-member. Returns the caller, workspace name and role, or null after replying. */
async function member(database: WorkspaceDatabase, workspaceId: string, authorization: string | undefined, reply: FastifyReply) {
  const userId = await authenticatedUserId(authorization, database)
  if (!userId) {
    await reply.code(401).send({ success: false, message: 'An active session is required.' })
    return null
  }
  if (!UUID_RE.test(workspaceId)) {
    await reply.code(400).send({ success: false, message: 'workspaceId must be a UUID.' })
    return null
  }
  const result = await database.query(
    `SELECT wm.role, w.name, u.email FROM workspace_members wm
     JOIN workspaces w ON w.id = wm.workspace_id JOIN users u ON u.id = wm.user_id
     WHERE wm.workspace_id = $1 AND wm.user_id = $2`,
    [workspaceId, userId]
  )
  const row = result.rows[0]
  if (typeof row?.role !== 'string') {
    await reply.code(404).send({ success: false, message: 'Workspace not found.' })
    return null
  }
  return { userId, role: row.role, workspaceName: String(row.name ?? ''), email: typeof row.email === 'string' ? row.email : '' }
}

const iso = (value: unknown) => (value instanceof Date ? value.toISOString() : typeof value === 'string' ? value : null)

function toSettings(workspaceId: string, row: Record<string, unknown> | undefined) {
  if (!row) return { workspaceId, ...DEFAULT_DIGEST_SETTINGS, updatedBy: null, updatedAt: null }
  return {
    workspaceId,
    enabled: row.enabled === true,
    dayOfWeek: Number(row.day_of_week),
    hourUtc: Number(row.hour_utc),
    updatedBy: typeof row.updated_by === 'string' ? row.updated_by : null,
    updatedAt: iso(row.updated_at)
  }
}

export function registerDigestRoutes(app: FastifyInstance, database: WorkspaceDatabase, options: DigestRouteOptions = {}): void {
  const now = options.now ?? (() => new Date())
  const mailer = options.mailer ?? UNCONFIGURED_MAILER
  const testLimiter = options.testLimiter ?? new UserRateLimiter(5, 60 * 60 * 1000)

  app.get<{ Params: { workspaceId: string } }>('/api/workspaces/:workspaceId/digest-settings', async (request, reply) => {
    const caller = await member(database, request.params.workspaceId, request.headers.authorization, reply)
    if (!caller) return reply
    const result = await database.query(
      'SELECT enabled, day_of_week, hour_utc, updated_by, updated_at FROM workspace_digest_settings WHERE workspace_id = $1',
      [request.params.workspaceId]
    )
    return { success: true, settings: toSettings(request.params.workspaceId, result.rows[0]) }
  })

  app.put<{ Params: { workspaceId: string } }>('/api/workspaces/:workspaceId/digest-settings', async (request, reply) => {
    const caller = await member(database, request.params.workspaceId, request.headers.authorization, reply)
    if (!caller) return reply
    if (caller.role !== 'owner' && caller.role !== 'admin') {
      return reply.code(403).send({ success: false, message: 'Only workspace owners and admins can change digest settings.' })
    }
    const input = parseDigestSettings(request.body)
    if (!input.ok) return reply.code(400).send({ success: false, message: input.message })
    const row = await database.transaction(async query => {
      const result = await query(
        `INSERT INTO workspace_digest_settings (workspace_id, enabled, day_of_week, hour_utc, updated_by, updated_at)
         VALUES ($1, $2, $3, $4, $5, NOW())
         ON CONFLICT (workspace_id) DO UPDATE
         SET enabled = EXCLUDED.enabled, day_of_week = EXCLUDED.day_of_week, hour_utc = EXCLUDED.hour_utc,
             updated_by = EXCLUDED.updated_by, updated_at = NOW()
         RETURNING enabled, day_of_week, hour_utc, updated_by, updated_at`,
        [request.params.workspaceId, input.enabled, input.dayOfWeek, input.hourUtc, caller.userId]
      )
      await recordAuditEvent(query, {
        workspaceId: request.params.workspaceId,
        actorUserId: caller.userId,
        action: 'digest_settings.updated',
        targetType: 'digest_settings',
        targetId: request.params.workspaceId,
        details: { enabled: input.enabled, day_of_week: input.dayOfWeek, hour_utc: input.hourUtc }
      })
      return result.rows[0]
    })
    return { success: true, settings: toSettings(request.params.workspaceId, row) }
  })

  app.get<{ Params: { workspaceId: string } }>('/api/workspaces/:workspaceId/digest/preview', async (request, reply) => {
    const caller = await member(database, request.params.workspaceId, request.headers.authorization, reply)
    if (!caller) return reply
    const digest = await loadWorkspaceDigest(database.query, request.params.workspaceId, caller.workspaceName, caller, now())
    return { success: true, ...digest }
  })

  app.post<{ Params: { workspaceId: string } }>('/api/workspaces/:workspaceId/digest/send-test', async (request, reply) => {
    const caller = await member(database, request.params.workspaceId, request.headers.authorization, reply)
    if (!caller) return reply
    if (caller.role !== 'owner' && caller.role !== 'admin') {
      return reply.code(403).send({ success: false, message: 'Only workspace owners and admins can send a test digest.' })
    }
    const decision = testLimiter.consume(`${request.params.workspaceId}:${caller.userId}`)
    if (!decision.allowed) {
      void reply.header('retry-after', String(decision.retryAfterSeconds))
      return reply.code(429).send({ success: false, message: 'Too many test digests. Try again later.' })
    }
    // Recipient is always the caller's own account email; the request body is ignored.
    const deliveredTo = caller.email
    const preview = await loadWorkspaceDigest(database.query, request.params.workspaceId, caller.workspaceName, caller, now())
    let sent = false
    if (mailer.configured && deliveredTo) {
      try {
        await mailer.send(deliveredTo, digestEmail(preview, caller.workspaceName, true))
        sent = true
      } catch {
        request.log.warn({ workspaceId: request.params.workspaceId }, 'Test digest delivery failed.')
      }
    }
    await recordAuditEvent(database.query, {
      workspaceId: request.params.workspaceId,
      actorUserId: caller.userId,
      action: 'digest.test_sent',
      targetType: 'digest_settings',
      targetId: request.params.workspaceId,
      details: { sent, mailer_configured: mailer.configured }
    })
    return { success: true, sent, deliveredTo, mailerConfigured: mailer.configured, preview }
  })
}
