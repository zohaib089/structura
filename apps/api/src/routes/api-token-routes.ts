import { createHash, randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyReply } from 'fastify'
import type { WorkspaceDatabase } from '../db/types.js'
import { recordAuditEvent } from '../services/workspace-audit.js'
import { generateApiToken, parseApiTokenInput, toApiTokenSummary } from '../services/workspace-api-tokens.js'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const COLUMNS = 'id, label, token_prefix, scopes, expires_at, last_used_at, revoked_at, created_at'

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

/** 401 session -> 400 UUID -> 404 non-member -> 403 member. Returns the caller id or null after replying. */
async function manager(database: WorkspaceDatabase, workspaceId: string, authorization: string | undefined, reply: FastifyReply, withCodes = false) {
  const userId = await authenticatedUserId(authorization, database)
  if (!userId) {
    await reply.code(401).send({ success: false, message: 'An active session is required.' })
    return null
  }
  if (!UUID_RE.test(workspaceId)) {
    await reply.code(400).send({ success: false, ...(withCodes ? { code: 'INVALID_ID' } : {}), message: 'workspaceId must be a UUID.' })
    return null
  }
  const membership = await database.query('SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2', [workspaceId, userId])
  const role = membership.rows[0]?.role
  if (typeof role !== 'string') {
    await reply.code(404).send({ success: false, message: 'Workspace not found.' })
    return null
  }
  if (role !== 'owner' && role !== 'admin') {
    await reply.code(403).send({ success: false, ...(withCodes ? { code: 'FORBIDDEN' } : {}), message: 'Only workspace owners and admins can manage API tokens.' })
    return null
  }
  return userId
}

export function registerApiTokenRoutes(app: FastifyInstance, database: WorkspaceDatabase): void {
  app.post<{ Params: { workspaceId: string } }>('/api/workspaces/:workspaceId/api-tokens', async (request, reply) => {
    const userId = await manager(database, request.params.workspaceId, request.headers.authorization, reply)
    if (!userId) return reply
    const input = parseApiTokenInput(request.body)
    if (!input.ok) return reply.code(400).send({ success: false, message: input.message })
    const { token, tokenPrefix, tokenHash } = generateApiToken()
    const id = randomUUID()
    const row = await database.transaction(async query => {
      const created = await query(
        `INSERT INTO workspace_api_tokens (id, workspace_id, created_by, label, token_prefix, token_hash, scopes, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7::text[], CASE WHEN $8::int IS NULL THEN NULL ELSE NOW() + ($8::int * INTERVAL '1 day') END)
         RETURNING ${COLUMNS}`,
        [id, request.params.workspaceId, userId, input.label, tokenPrefix, tokenHash, input.scopes, input.expiresInDays]
      )
      await recordAuditEvent(query, {
        workspaceId: request.params.workspaceId,
        actorUserId: userId,
        action: 'api_token.created',
        targetType: 'api_token',
        targetId: id,
        details: { label: input.label, token_prefix: tokenPrefix, scopes: input.scopes, expires_in_days: input.expiresInDays }
      })
      return created.rows[0]
    })
    return reply.code(201).send({ success: true, apiToken: { ...toApiTokenSummary(row), token } })
  })

  app.get<{ Params: { workspaceId: string } }>('/api/workspaces/:workspaceId/api-tokens', async (request, reply) => {
    const userId = await manager(database, request.params.workspaceId, request.headers.authorization, reply)
    if (!userId) return reply
    const result = await database.query(
      `SELECT ${COLUMNS} FROM workspace_api_tokens WHERE workspace_id = $1 ORDER BY created_at DESC, id DESC`,
      [request.params.workspaceId]
    )
    const now = new Date()
    return { success: true, apiTokens: result.rows.map(row => toApiTokenSummary(row, now)) }
  })

  /**
   * Atomically replaces an active token. The replacement keeps the label, scopes and original lifetime.
   * 200 { success: true, token: <public token summary>, plaintext: 'atm_...', rotatedFromTokenId }.
   * The plaintext is returned only once.
   */
  app.post<{ Params: { workspaceId: string; tokenId: string } }>(
    '/api/workspaces/:workspaceId/api-tokens/:tokenId/rotate',
    async (request, reply) => {
      const { workspaceId, tokenId } = request.params
      const userId = await manager(database, workspaceId, request.headers.authorization, reply, true)
      if (!userId) return reply
      if (!UUID_RE.test(tokenId)) {
        return reply.code(400).send({ success: false, code: 'INVALID_ID', message: 'tokenId must be a UUID.' })
      }
      const generated = generateApiToken()
      const newId = randomUUID()
      const result = await database.transaction(async query => {
        const old = (await query(
          `SELECT id, label, scopes, revoked_at, (expires_at IS NOT NULL AND expires_at <= NOW()) AS expired
           FROM workspace_api_tokens WHERE id = $1 AND workspace_id = $2 FOR UPDATE`,
          [tokenId, workspaceId]
        )).rows[0]
        if (!old) return { status: 404 as const, body: { success: false, message: 'API token not found.' } }
        if (old.revoked_at != null) {
          return { status: 409 as const, body: { success: false, code: 'TOKEN_REVOKED', message: 'Revoked API tokens cannot be rotated.' } }
        }
        if (old.expired === true) {
          return { status: 409 as const, body: { success: false, code: 'TOKEN_EXPIRED', message: 'Expired API tokens cannot be rotated.' } }
        }
        await query('UPDATE workspace_api_tokens SET revoked_at = NOW() WHERE id = $1 AND workspace_id = $2', [tokenId, workspaceId])
        const created = (await query(
          `INSERT INTO workspace_api_tokens (id, workspace_id, created_by, label, token_prefix, token_hash, scopes, expires_at, created_at)
           SELECT $3, workspace_id, $4, label, $5, $6, scopes,
                  CASE WHEN expires_at IS NULL THEN NULL
                       ELSE NOW() + GREATEST(expires_at - created_at, INTERVAL '0 seconds') END,
                  NOW()
           FROM workspace_api_tokens WHERE id = $1 AND workspace_id = $2
           RETURNING ${COLUMNS}`,
          [tokenId, workspaceId, newId, userId, generated.tokenPrefix, generated.tokenHash]
        )).rows[0]
        if (!created) throw new Error('API token rotation failed.')
        await recordAuditEvent(query, {
          workspaceId, actorUserId: userId, action: 'api_token.rotated', targetType: 'api_token', targetId: newId,
          details: {
            previousTokenId: tokenId, newTokenId: newId, name: String(old.label),
            scopes: Array.isArray(old.scopes) ? old.scopes.map(String) : [], tokenPrefix: generated.tokenPrefix
          }
        })
        return { status: 200 as const, body: { success: true, token: toApiTokenSummary(created), plaintext: generated.token, rotatedFromTokenId: tokenId } }
      })
      void reply.header('cache-control', 'no-store')
      return reply.code(result.status).send(result.body)
    }
  )

  app.delete<{ Params: { workspaceId: string; tokenId: string } }>(
    '/api/workspaces/:workspaceId/api-tokens/:tokenId',
    async (request, reply) => {
      const userId = await manager(database, request.params.workspaceId, request.headers.authorization, reply)
      if (!userId) return reply
      if (!UUID_RE.test(request.params.tokenId)) return reply.code(400).send({ success: false, message: 'tokenId must be a UUID.' })
      const row = await database.transaction(async query => {
        // Revoking an already revoked token keeps the original revoked_at; each call is audited.
        const result = await query(
          `UPDATE workspace_api_tokens SET revoked_at = COALESCE(revoked_at, NOW())
           WHERE id = $1 AND workspace_id = $2
           RETURNING ${COLUMNS}`,
          [request.params.tokenId, request.params.workspaceId]
        )
        const updated = result.rows[0]
        if (!updated) return null
        await recordAuditEvent(query, {
          workspaceId: request.params.workspaceId,
          actorUserId: userId,
          action: 'api_token.revoked',
          targetType: 'api_token',
          targetId: request.params.tokenId,
          details: { token_prefix: updated.token_prefix }
        })
        return updated
      })
      if (!row) return reply.code(404).send({ success: false, message: 'API token not found.' })
      return { success: true, apiToken: toApiTokenSummary(row) }
    }
  )
}
