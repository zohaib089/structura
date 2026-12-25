import { createHash } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type { WorkspaceDatabase } from '../db/types.js'
import { toWorkspaceUsage, WORKSPACE_USAGE_SQL } from '../services/workspace-usage.js'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function authenticatedUserId(authorization: string | undefined, database: WorkspaceDatabase): Promise<string | null> {
  const token = authorization?.startsWith('Bearer ') ? authorization.slice(7).trim() : ''
  if (!token) return null
  const result = await database.query(
    'SELECT user_id FROM auth_sessions WHERE token_hash = $1 AND expires_at > NOW()',
    [createHash('sha256').update(token).digest('hex')]
  )
  const userId = result.rows[0]?.user_id
  return typeof userId === 'string' ? userId : null
}

/** `GET /api/workspaces/:workspaceId/usage`: usage and quota summary for any workspace member. */
export function registerUsageRoutes(app: FastifyInstance, database: WorkspaceDatabase): void {
  app.get<{ Params: { workspaceId: string } }>('/api/workspaces/:workspaceId/usage', async (request, reply) => {
    const userId = await authenticatedUserId(request.headers.authorization, database)
    if (!userId) return reply.code(401).send({ success: false, message: 'Authentication required.' })
    const { workspaceId } = request.params
    if (!UUID_PATTERN.test(workspaceId)) {
      return reply.code(400).send({ success: false, message: 'workspaceId must be a UUID.' })
    }
    const membership = await database.query(
      'SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2',
      [workspaceId, userId]
    )
    if (typeof membership.rows[0]?.role !== 'string') {
      return reply.code(404).send({ success: false, message: 'Workspace not found.' })
    }
    const row = (await database.query(WORKSPACE_USAGE_SQL, [workspaceId])).rows[0]
    if (!row) return reply.code(404).send({ success: false, message: 'Workspace not found.' })
    return { success: true, ...toWorkspaceUsage(row) }
  })
}
