import { createHash } from 'node:crypto'
import type { FastifyInstance, FastifyReply } from 'fastify'
import type { WorkspaceDatabase } from '../db/types.js'
import { hasProjectAccess } from '../services/project-access.js'
import { recordAuditEvent } from '../services/workspace-audit.js'
import { buildDigest, DEFAULT_DIGEST_SETTINGS, DIGEST_SCANS_SQL, parseDigestSettings } from '../services/weekly-digest.js'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface DigestRouteOptions {
  now?: () => Date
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
    `SELECT wm.role, w.name FROM workspace_members wm JOIN workspaces w ON w.id = wm.workspace_id
     WHERE wm.workspace_id = $1 AND wm.user_id = $2`,
    [workspaceId, userId]
  )
  const row = result.rows[0]
  if (typeof row?.role !== 'string') {
    await reply.code(404).send({ success: false, message: 'Workspace not found.' })
    return null
  }
  return { userId, role: row.role, workspaceName: String(row.name ?? '') }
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
    const projectRows = await database.query(
      `SELECT p.id, p.name, p.access_restricted,
              EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = p.id AND pm.user_id = $2) AS is_listed
       FROM projects p WHERE p.workspace_id = $1`,
      [request.params.workspaceId, caller.userId]
    )
    const projects = projectRows.rows
      .filter(row => hasProjectAccess(caller.role, row.access_restricted, row.is_listed))
      .map(row => ({ id: String(row.id), name: String(row.name ?? '') }))
    const visible = new Set(projects.map(p => p.id))
    const scans = (await database.query(DIGEST_SCANS_SQL, [request.params.workspaceId])).rows
      .filter(row => visible.has(String(row.project_id)))
    return { success: true, ...buildDigest({ workspaceName: caller.workspaceName, projects, scans, generatedAt: now() }) }
  })
}
