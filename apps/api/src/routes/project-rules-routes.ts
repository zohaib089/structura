import { createHash } from 'node:crypto'
import type { FastifyInstance, FastifyReply } from 'fastify'
import type { WorkspaceDatabase, WorkspaceQuery } from '../db/types.js'
import { hasProjectAccess, isProjectRole } from '../services/project-access.js'
import { PROJECT_NOT_FOUND, PROJECT_UUID_RE } from '../services/project-ownership.js'
import { recordAuditEvent } from '../services/workspace-audit.js'
import { checkRulesYaml, toRulesResponse } from '../services/workspace-rules.js'
import { bearerApiToken } from '../services/workspace-api-tokens.js'
import { rulesTokenCaller, tokenAuditDetails, type RulesCaller } from './rules-token-auth.js'

type Params = { workspaceId: string; projectId: string }
const PATH = '/api/workspaces/:workspaceId/projects/:projectId/rules'

/** 401 -> 400 UUID -> 404 workspace -> 404 project (missing, other workspace, restricted) -> (write) 403 member. */
async function caller(database: WorkspaceDatabase, params: Params, authorization: string | undefined, reply: FastifyReply, write: boolean): Promise<RulesCaller | null> {
  const apiToken = bearerApiToken(authorization)
  let actor: RulesCaller
  if (apiToken) {
    const verified = await rulesTokenCaller(database, apiToken, params.workspaceId, reply, write)
    if (!verified) return null
    actor = verified
  } else {
    const token = authorization?.startsWith('Bearer ') ? authorization.slice(7).trim() : ''
    const session = token
      ? await database.query('SELECT user_id FROM auth_sessions WHERE token_hash = $1 AND expires_at > NOW()', [createHash('sha256').update(token).digest('hex')])
      : null
    const userId = session?.rows[0]?.user_id
    if (typeof userId !== 'string') {
      await reply.code(401).send({ success: false, message: 'Authentication required.' })
      return null
    }
    actor = { userId }
  }
  if (!PROJECT_UUID_RE.test(params.workspaceId) || !PROJECT_UUID_RE.test(params.projectId)) {
    await reply.code(400).send({ success: false, code: 'INVALID_ID', message: 'workspaceId and projectId must be UUIDs.' })
    return null
  }
  // Workspace API tokens have owner-equivalent visibility within their own workspace.
  const role = actor.apiTokenId
    ? 'owner'
    : (await database.query('SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2', [params.workspaceId, actor.userId])).rows[0]?.role
  if (typeof role !== 'string') {
    await reply.code(404).send({ success: false, message: 'Workspace not found.' })
    return null
  }
  const project = (await database.query(
    `SELECT p.access_restricted,
            (pm.user_id IS NOT NULL) AS is_listed,
            pm.role AS project_role
     FROM projects p
     LEFT JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = $3
     WHERE p.id = $1 AND p.workspace_id = $2`,
    [params.projectId, params.workspaceId, actor.userId ?? '']
  )).rows[0]
  if (!project || !hasProjectAccess(role, project.access_restricted, project.is_listed)) {
    await reply.code(404).send(PROJECT_NOT_FOUND)
    return null
  }
  const isExplicitProjectEditor = isProjectRole(project.project_role) && project.project_role === 'editor'
  if (write && role !== 'owner' && role !== 'admin' && !isExplicitProjectEditor) {
    await reply.code(403).send({ success: false, code: 'FORBIDDEN', message: 'Project editor or workspace admin access is required to change project architecture rules.' })
    return null
  }
  return actor
}

function resolved(source: 'project' | 'workspace', row: Record<string, unknown>) {
  const r = toRulesResponse(row)
  return { success: true, source, rulesYaml: r.rulesYaml, updatedAt: r.updatedAt, hasProjectOverride: source === 'project' }
}

async function resolveRules(query: WorkspaceQuery, params: Params) {
  const project = (await query(
    'SELECT rules_yaml, updated_by, updated_at FROM project_architecture_rules WHERE project_id = $1 AND workspace_id = $2',
    [params.projectId, params.workspaceId]
  )).rows[0]
  if (project) return resolved('project', project)
  const workspace = (await query(
    'SELECT rules_yaml, updated_by, updated_at FROM workspace_architecture_rules WHERE workspace_id = $1',
    [params.workspaceId]
  )).rows[0]
  if (workspace) return resolved('workspace', workspace)
  return { success: true, source: 'none' as const, rulesYaml: null, updatedAt: null, hasProjectOverride: false }
}

/**
 * Project architecture rules at /api/workspaces/:workspaceId/projects/:projectId/rules.
 * GET, PUT { rulesYaml } and DELETE all return 200
 * { success: true, source: 'project' | 'workspace' | 'none', rulesYaml: string | null,
 *   updatedAt: string | null, hasProjectOverride: boolean }.
 * GET resolves project override, then workspace rules, then none.
 * PUT and DELETE require a workspace owner or admin, or an API token with rules:write (GET requires rules:read). DELETE is idempotent and returns the fallback state.
 */
export function registerProjectRulesRoutes(app: FastifyInstance, database: WorkspaceDatabase): void {
  app.get<{ Params: Params }>(PATH, async (request, reply) => {
    if (!(await caller(database, request.params, request.headers.authorization, reply, false))) return reply
    return resolveRules(database.query, request.params)
  })

  app.put<{ Params: Params }>(PATH, async (request, reply) => {
    const actor = await caller(database, request.params, request.headers.authorization, reply, true)
    if (!actor) return reply
    const check = checkRulesYaml(request.body)
    if (!check.ok) {
      return reply.code(check.code === 'RULES_YAML_TOO_LARGE' ? 413 : 400).send({ success: false, code: check.code, message: check.message })
    }
    const { workspaceId, projectId } = request.params
    const row = await database.transaction(async query => {
      const exists = await query('SELECT id FROM projects WHERE id = $1 AND workspace_id = $2 FOR KEY SHARE', [projectId, workspaceId])
      if (!exists.rows[0]) return null
      const result = await query(
        `INSERT INTO project_architecture_rules (project_id, workspace_id, rules_yaml, updated_by, updated_at)
         VALUES ($1, $2, $3, $4, NOW())
         ON CONFLICT (project_id) DO UPDATE
         SET rules_yaml = EXCLUDED.rules_yaml, updated_by = EXCLUDED.updated_by, updated_at = NOW()
         RETURNING rules_yaml, updated_by, updated_at`,
        [projectId, workspaceId, check.rulesYaml, actor.userId]
      )
      await recordAuditEvent(query, {
        workspaceId, actorUserId: actor.userId, action: 'project.rules.updated', targetType: 'project', targetId: projectId,
        details: { projectId, byteLength: check.byteLength, ...tokenAuditDetails(actor) }
      })
      return result.rows[0]
    })
    if (!row) return reply.code(404).send(PROJECT_NOT_FOUND)
    return resolved('project', row)
  })

  app.delete<{ Params: Params }>(PATH, async (request, reply) => {
    const actor = await caller(database, request.params, request.headers.authorization, reply, true)
    if (!actor) return reply
    const { workspaceId, projectId } = request.params
    return database.transaction(async query => {
      const deleted = await query(
        'DELETE FROM project_architecture_rules WHERE project_id = $1 AND workspace_id = $2 RETURNING project_id',
        [projectId, workspaceId]
      )
      if (deleted.rows.length > 0) {
        await recordAuditEvent(query, {
          workspaceId, actorUserId: actor.userId, action: 'project.rules.cleared', targetType: 'project', targetId: projectId,
          details: { projectId, ...tokenAuditDetails(actor) }
        })
      }
      return resolveRules(query, request.params)
    })
  })
}
