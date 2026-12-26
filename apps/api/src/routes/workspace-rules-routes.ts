import { createHash } from 'node:crypto'
import type { FastifyInstance, FastifyReply } from 'fastify'
import type { WorkspaceDatabase } from '../db/types.js'
import { recordAuditEvent } from '../services/workspace-audit.js'
import { checkRulesYaml, toRulesResponse } from '../services/workspace-rules.js'
import { bearerApiToken } from '../services/workspace-api-tokens.js'
import { rulesTokenCaller, tokenAuditDetails, type RulesCaller } from './rules-token-auth.js'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function authenticatedUserId(authorization: string | undefined, database: WorkspaceDatabase) {
  const token = authorization?.startsWith('Bearer ') ? authorization.slice(7).trim() : ''
  if (!token) return null
  const result = await database.query(
    'SELECT user_id FROM auth_sessions WHERE token_hash = $1 AND expires_at > NOW()',
    [createHash('sha256').update(token).digest('hex')]
  )
  const userId = result.rows[0]?.user_id
  return typeof userId === 'string' ? userId : null
}

/** 401 -> 400 UUID -> 404 non-member/unknown -> (write) 403 member. */
async function caller(database: WorkspaceDatabase, workspaceId: string, authorization: string | undefined, reply: FastifyReply, write: boolean): Promise<RulesCaller | null> {
  const apiToken = bearerApiToken(authorization)
  if (apiToken) {
    const actor = await rulesTokenCaller(database, apiToken, workspaceId, reply, write)
    if (!actor) return null
    if (!UUID_RE.test(workspaceId)) {
      await reply.code(400).send({ success: false, message: 'workspaceId must be a UUID.' })
      return null
    }
    return actor
  }
  const userId = await authenticatedUserId(authorization, database)
  if (!userId) {
    await reply.code(401).send({ success: false, message: 'Authentication required.' })
    return null
  }
  if (!UUID_RE.test(workspaceId)) {
    await reply.code(400).send({ success: false, message: 'workspaceId must be a UUID.' })
    return null
  }
  const membership = await database.query('SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2', [workspaceId, userId])
  const role = membership.rows[0]?.role
  if (typeof role !== 'string') {
    await reply.code(404).send({ success: false, message: 'Workspace not found.' })
    return null
  }
  if (write && role !== 'owner' && role !== 'admin') {
    await reply.code(403).send({ success: false, code: 'FORBIDDEN', message: 'Only workspace owners and admins can change architecture rules.' })
    return null
  }
  return { userId }
}

export function registerWorkspaceRulesRoutes(app: FastifyInstance, database: WorkspaceDatabase): void {
  app.get<{ Params: { workspaceId: string } }>('/api/workspaces/:workspaceId/rules', async (request, reply) => {
    if (!(await caller(database, request.params.workspaceId, request.headers.authorization, reply, false))) return reply
    const row = (await database.query(
      'SELECT rules_yaml, updated_by, updated_at FROM workspace_architecture_rules WHERE workspace_id = $1',
      [request.params.workspaceId]
    )).rows[0]
    return { success: true, ...toRulesResponse(row) }
  })

  app.put<{ Params: { workspaceId: string } }>('/api/workspaces/:workspaceId/rules', async (request, reply) => {
    const actor = await caller(database, request.params.workspaceId, request.headers.authorization, reply, true)
    if (!actor) return reply
    const check = checkRulesYaml(request.body)
    if (!check.ok) return reply.code(400).send({ success: false, code: check.code, message: check.message })
    const row = await database.transaction(async query => {
      const result = await query(
        `INSERT INTO workspace_architecture_rules (workspace_id, rules_yaml, updated_by, updated_at)
         VALUES ($1, $2, $3, NOW())
         ON CONFLICT (workspace_id) DO UPDATE
         SET rules_yaml = EXCLUDED.rules_yaml, updated_by = EXCLUDED.updated_by, updated_at = NOW()
         RETURNING rules_yaml, updated_by, updated_at`,
        [request.params.workspaceId, check.rulesYaml, actor.userId]
      )
      await recordAuditEvent(query, {
        workspaceId: request.params.workspaceId,
        actorUserId: actor.userId,
        action: 'rules.updated',
        targetType: 'rules',
        targetId: request.params.workspaceId,
        details: { byteLength: check.byteLength, ...tokenAuditDetails(actor) }
      })
      return result.rows[0]
    })
    return { success: true, ...toRulesResponse(row) }
  })

  app.delete<{ Params: { workspaceId: string } }>('/api/workspaces/:workspaceId/rules', async (request, reply) => {
    const actor = await caller(database, request.params.workspaceId, request.headers.authorization, reply, true)
    if (!actor) return reply
    await database.transaction(async query => {
      const deleted = await query('DELETE FROM workspace_architecture_rules WHERE workspace_id = $1 RETURNING workspace_id', [request.params.workspaceId])
      if (deleted.rows.length > 0) {
        await recordAuditEvent(query, {
          workspaceId: request.params.workspaceId,
          actorUserId: actor.userId,
          action: 'rules.cleared',
          targetType: 'rules',
          targetId: request.params.workspaceId,
          ...(actor.apiTokenId ? { details: tokenAuditDetails(actor) } : {})
        })
      }
    })
    return { success: true }
  })
}
