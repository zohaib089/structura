import { createHash } from 'node:crypto'
import type { FastifyInstance, FastifyReply } from 'fastify'
import type { WorkspaceDatabase } from '../db/types.js'
import { bearerApiToken, verifyWorkspaceApiToken } from '../services/workspace-api-tokens.js'
import { formatProjectHealthHistoryCsv, formatWorkspaceHealthCsv, loadProjectHealthHistory, loadWorkspaceHealth, projectHealthExportSlug } from '../services/workspace-health.js'
import { hasProjectAccess } from '../services/project-access.js'
import { PROJECT_NOT_FOUND } from '../services/project-ownership.js'

async function healthViewer(database: WorkspaceDatabase, authorization: string | undefined, workspaceId: string, reply: FastifyReply, projectId?: string) {
  const apiToken = bearerApiToken(authorization)
  let userId = ''
  let role = ''

  if (apiToken) {
    const verified = await verifyWorkspaceApiToken(database.query, apiToken, workspaceId, 'scans:read')
    if (!verified.ok) {
      await reply.code(verified.status).send({ success: false, message: verified.message })
      return null
    }
    role = 'owner'
  } else {
    const token = authorization?.startsWith('Bearer ') ? authorization.slice(7).trim() : ''
    const session = token
      ? await database.query('SELECT user_id FROM auth_sessions WHERE token_hash = $1 AND expires_at > NOW()', [createHash('sha256').update(token).digest('hex')])
      : null
    const id = session?.rows[0]?.user_id
    if (typeof id !== 'string') {
      await reply.code(401).send({ success: false, message: 'Authentication required.' })
      return null
    }
    userId = id
  }

  if (!UUID_RE.test(workspaceId) || (projectId !== undefined && !UUID_RE.test(projectId))) {
    await reply.code(400).send({
      success: false, code: 'INVALID_ID',
      message: projectId !== undefined ? 'workspaceId and projectId must be UUIDs.' : 'workspaceId must be a UUID.'
    })
    return null
  }
  if (!apiToken) {
    const membership = await database.query('SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2', [workspaceId, userId])
    const memberRole = membership.rows[0]?.role
    if (typeof memberRole !== 'string') {
      await reply.code(404).send({ success: false, message: 'Workspace not found.' })
      return null
    }
    role = memberRole
  }
  return { userId, role }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** GET /api/workspaces/:workspaceId/health: latest completed scan health for each accessible project. */
export function registerHealthRoutes(app: FastifyInstance, database: WorkspaceDatabase): void {
  app.get<{ Params: { workspaceId: string } }>('/api/workspaces/:workspaceId/health', async (request, reply) => {
    const { workspaceId } = request.params
    const viewer = await healthViewer(database, request.headers.authorization, workspaceId, reply)
    if (!viewer) return reply
    return { success: true, ...await loadWorkspaceHealth(database.query, workspaceId, viewer) }
  })

  /** GET /api/workspaces/:workspaceId/health/export?format=csv|json (default csv). */
  app.get<{ Params: { workspaceId: string }; Querystring: { format?: string } }>('/api/workspaces/:workspaceId/health/export', async (request, reply) => {
    const { workspaceId } = request.params
    const viewer = await healthViewer(database, request.headers.authorization, workspaceId, reply)
    if (!viewer) return reply
    const format = request.query.format === undefined ? 'csv' : request.query.format
    if (format !== 'csv' && format !== 'json') {
      return reply.code(400).send({ success: false, code: 'INVALID_FORMAT', message: 'format must be csv or json.' })
    }
    const health = await loadWorkspaceHealth(database.query, workspaceId, viewer)
    reply.header('Content-Disposition', `attachment; filename="atlasmith-workspace-health.${format}"`)
    if (format === 'json') {
      return reply
        .header('Content-Type', 'application/json; charset=utf-8')
        .send(JSON.stringify({ exportedAt: new Date().toISOString(), workspaceId, totals: health.totals, projects: health.projects }))
    }
    return reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .send(formatWorkspaceHealthCsv(health.projects))
  })

  /** GET .../projects/:projectId/health/export?format=csv|json (default csv)&limit=1..30 (default 30). */
  app.get<{ Params: { workspaceId: string; projectId: string }; Querystring: { format?: string; limit?: string } }>(
    '/api/workspaces/:workspaceId/projects/:projectId/health/export',
    async (request, reply) => {
      const { workspaceId, projectId } = request.params
      const viewer = await healthViewer(database, request.headers.authorization, workspaceId, reply, projectId)
      if (!viewer) return reply
      const project = (await database.query(
        `SELECT p.name, p.access_restricted,
                EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = p.id AND pm.user_id = $3) AS is_listed
         FROM projects p WHERE p.id = $1 AND p.workspace_id = $2`,
        [projectId, workspaceId, viewer.userId]
      )).rows[0]
      if (!project || !hasProjectAccess(viewer.role, project.access_restricted, project.is_listed)) {
        return reply.code(404).send(PROJECT_NOT_FOUND)
      }
      const format = request.query.format === undefined ? 'csv' : request.query.format
      if (format !== 'csv' && format !== 'json') {
        return reply.code(400).send({ success: false, code: 'INVALID_EXPORT_FORMAT', message: 'format must be csv or json.' })
      }
      const raw = request.query.limit
      let limit = 30
      if (raw !== undefined) {
        if (typeof raw !== 'string' || !/^[0-9]+$/.test(raw) || Number(raw) < 1 || Number(raw) > 30) {
          return reply.code(400).send({ success: false, code: 'INVALID_LIMIT', message: 'limit must be an integer from 1 to 30.' })
        }
        limit = Number(raw)
      }
      const history = await loadProjectHealthHistory(database.query, workspaceId, projectId, limit)
      const projectName = String(project.name ?? '')
      const slug = projectHealthExportSlug(projectName, projectId)
      reply.header('Content-Disposition', `attachment; filename="atlasmith-${slug}-health-history.${format}"`)
      if (format === 'json') {
        return reply
          .header('Content-Type', 'application/json; charset=utf-8')
          .send(JSON.stringify({
            exportedAt: new Date().toISOString(),
            workspaceId,
            project: { id: projectId, name: projectName },
            direction: history.direction,
            points: history.points
          }, null, 2))
      }
      return reply
        .header('Content-Type', 'text/csv; charset=utf-8')
        .send(formatProjectHealthHistoryCsv(history.points))
    }
  )

  /** GET .../projects/:projectId/health-history?limit=1..30 (default 10): succeeded scans, oldest to newest. */
  app.get<{ Params: { workspaceId: string; projectId: string }; Querystring: { limit?: string } }>(
    '/api/workspaces/:workspaceId/projects/:projectId/health-history',
    async (request, reply) => {
      const { workspaceId, projectId } = request.params
      const viewer = await healthViewer(database, request.headers.authorization, workspaceId, reply, projectId)
      if (!viewer) return reply
      const project = (await database.query(
        `SELECT p.access_restricted,
                EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = p.id AND pm.user_id = $3) AS is_listed
         FROM projects p WHERE p.id = $1 AND p.workspace_id = $2`,
        [projectId, workspaceId, viewer.userId]
      )).rows[0]
      if (!project || !hasProjectAccess(viewer.role, project.access_restricted, project.is_listed)) {
        return reply.code(404).send(PROJECT_NOT_FOUND)
      }
      const raw = request.query.limit
      let limit = 10
      if (raw !== undefined) {
        if (typeof raw !== 'string' || !/^[0-9]+$/.test(raw) || Number(raw) < 1 || Number(raw) > 30) {
          return reply.code(400).send({ success: false, code: 'INVALID_LIMIT', message: 'limit must be an integer from 1 to 30.' })
        }
        limit = Number(raw)
      }
      return { success: true, projectId, ...await loadProjectHealthHistory(database.query, workspaceId, projectId, limit) }
    }
  )
}
