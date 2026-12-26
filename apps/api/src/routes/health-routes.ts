import { createHash } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type { WorkspaceDatabase } from '../db/types.js'
import { bearerApiToken, verifyWorkspaceApiToken } from '../services/workspace-api-tokens.js'
import { loadWorkspaceHealth } from '../services/workspace-health.js'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** GET /api/workspaces/:workspaceId/health: latest completed scan health for each accessible project. */
export function registerHealthRoutes(app: FastifyInstance, database: WorkspaceDatabase): void {
  app.get<{ Params: { workspaceId: string } }>('/api/workspaces/:workspaceId/health', async (request, reply) => {
    const { workspaceId } = request.params
    const authorization = request.headers.authorization
    const apiToken = bearerApiToken(authorization)
    let userId = ''
    let role = ''

    if (apiToken) {
      const verified = await verifyWorkspaceApiToken(database.query, apiToken, workspaceId, 'scans:read')
      if (!verified.ok) return reply.code(verified.status).send({ success: false, message: verified.message })
      role = 'owner'
    } else {
      const token = authorization?.startsWith('Bearer ') ? authorization.slice(7).trim() : ''
      const session = token
        ? await database.query('SELECT user_id FROM auth_sessions WHERE token_hash = $1 AND expires_at > NOW()', [createHash('sha256').update(token).digest('hex')])
        : null
      const id = session?.rows[0]?.user_id
      if (typeof id !== 'string') return reply.code(401).send({ success: false, message: 'Authentication required.' })
      userId = id
    }

    if (!UUID_RE.test(workspaceId)) {
      return reply.code(400).send({ success: false, code: 'INVALID_ID', message: 'workspaceId must be a UUID.' })
    }
    if (!apiToken) {
      const membership = await database.query('SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2', [workspaceId, userId])
      const memberRole = membership.rows[0]?.role
      if (typeof memberRole !== 'string') return reply.code(404).send({ success: false, message: 'Workspace not found.' })
      role = memberRole
    }
    return { success: true, ...await loadWorkspaceHealth(database.query, workspaceId, { userId, role }) }
  })
}
