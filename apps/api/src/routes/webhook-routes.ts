import { createHash, randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyReply } from 'fastify'
import type { WorkspaceDatabase } from '../db/types.js'
import { recordAuditEvent } from '../services/workspace-audit.js'
import { UserRateLimiter } from './browser-scan-routes.js'
import {
  deliverWebhookEvent,
  generateWebhookSecret,
  parseWebhookInput,
  toWebhookSummary,
  WEBHOOK_LIMIT_PER_WORKSPACE,
  type DeliveryDeps
} from '../services/workspace-webhooks.js'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const COLUMNS = 'id, name, url, events, secret_prefix, enabled, last_triggered_at, last_status_code, created_at, updated_at'

export interface WebhookRouteOptions extends DeliveryDeps {
  testLimiter?: UserRateLimiter
}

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

/** 401 -> 400 UUID -> 404 unknown/non-member -> 403 member. */
async function manager(database: WorkspaceDatabase, workspaceId: string, authorization: string | undefined, reply: FastifyReply) {
  const userId = await authenticatedUserId(authorization, database)
  if (!userId) {
    await reply.code(401).send({ success: false, message: 'Authentication required.' })
    return null
  }
  if (!UUID_RE.test(workspaceId)) {
    await reply.code(400).send({ success: false, message: 'workspaceId must be a UUID.' })
    return null
  }
  const role = (await database.query('SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2', [workspaceId, userId])).rows[0]?.role
  if (typeof role !== 'string') {
    await reply.code(404).send({ success: false, message: 'Workspace not found.' })
    return null
  }
  if (role !== 'owner' && role !== 'admin') {
    await reply.code(403).send({ success: false, code: 'FORBIDDEN', message: 'Only workspace owners and admins can manage webhooks.' })
    return null
  }
  return userId
}

export function registerWebhookRoutes(app: FastifyInstance, database: WorkspaceDatabase, options: WebhookRouteOptions = {}): void {
  const testLimiter = options.testLimiter ?? new UserRateLimiter(10, 60 * 60 * 1000)

  app.get<{ Params: { workspaceId: string } }>('/api/workspaces/:workspaceId/webhooks', async (request, reply) => {
    if (!(await manager(database, request.params.workspaceId, request.headers.authorization, reply))) return reply
    const rows = (await database.query(
      `SELECT ${COLUMNS} FROM workspace_webhooks WHERE workspace_id = $1 ORDER BY created_at DESC, id DESC`,
      [request.params.workspaceId]
    )).rows
    return { success: true, webhooks: rows.map(toWebhookSummary) }
  })

  app.post<{ Params: { workspaceId: string } }>('/api/workspaces/:workspaceId/webhooks', async (request, reply) => {
    const userId = await manager(database, request.params.workspaceId, request.headers.authorization, reply)
    if (!userId) return reply
    const input = parseWebhookInput(request.body, false)
    if (!input.ok) return reply.code(400).send({ success: false, message: input.message })
    const generated = generateWebhookSecret()
    const id = randomUUID()
    const row = await database.transaction(async query => {
      await query('SELECT id FROM workspaces WHERE id = $1 FOR UPDATE', [request.params.workspaceId])
      const count = Number((await query('SELECT COUNT(*)::int AS n FROM workspace_webhooks WHERE workspace_id = $1', [request.params.workspaceId])).rows[0]?.n ?? 0)
      if (count >= WEBHOOK_LIMIT_PER_WORKSPACE) return null
      const created = await query(
        `INSERT INTO workspace_webhooks (id, workspace_id, name, url, events, secret_hash, secret_prefix, secret_ciphertext, enabled, created_by)
         VALUES ($1, $2, $3, $4, $5::text[], $6, $7, $8, $9, $10) RETURNING ${COLUMNS}`,
        [id, request.params.workspaceId, input.value.name, input.value.url, input.value.events, generated.secretHash,
          generated.secretPrefix, generated.secretCiphertext, input.value.enabled ?? true, userId]
      )
      await recordAuditEvent(query, {
        workspaceId: request.params.workspaceId, actorUserId: userId, action: 'webhook.created', targetType: 'webhook', targetId: id,
        details: { name: input.value.name, events: input.value.events, secret_prefix: generated.secretPrefix }
      })
      return created.rows[0]
    })
    if (!row) {
      return reply.code(409).send({ success: false, code: 'WEBHOOK_LIMIT_REACHED', message: `A workspace can have at most ${WEBHOOK_LIMIT_PER_WORKSPACE} webhooks.` })
    }
    return reply.code(201).send({ success: true, webhook: { ...toWebhookSummary(row), secret: generated.secret } })
  })

  app.patch<{ Params: { workspaceId: string; webhookId: string } }>('/api/workspaces/:workspaceId/webhooks/:webhookId', async (request, reply) => {
    const userId = await manager(database, request.params.workspaceId, request.headers.authorization, reply)
    if (!userId) return reply
    if (!UUID_RE.test(request.params.webhookId)) return reply.code(400).send({ success: false, message: 'webhookId must be a UUID.' })
    const input = parseWebhookInput(request.body, true)
    if (!input.ok) return reply.code(400).send({ success: false, message: input.message })
    const v = input.value
    const row = await database.transaction(async query => {
      const updated = await query(
        `UPDATE workspace_webhooks SET name = COALESCE($3, name), url = COALESCE($4, url), events = COALESCE($5::text[], events),
           enabled = COALESCE($6, enabled), updated_at = NOW()
         WHERE id = $1 AND workspace_id = $2 RETURNING ${COLUMNS}`,
        [request.params.webhookId, request.params.workspaceId, v.name ?? null, v.url ?? null, v.events ?? null, v.enabled ?? null]
      )
      if (!updated.rows[0]) return null
      await recordAuditEvent(query, {
        workspaceId: request.params.workspaceId, actorUserId: userId, action: 'webhook.updated', targetType: 'webhook',
        targetId: request.params.webhookId, details: { fields: Object.keys(v) }
      })
      return updated.rows[0]
    })
    if (!row) return reply.code(404).send({ success: false, message: 'Webhook not found.' })
    return { success: true, webhook: toWebhookSummary(row) }
  })

  app.delete<{ Params: { workspaceId: string; webhookId: string } }>('/api/workspaces/:workspaceId/webhooks/:webhookId', async (request, reply) => {
    const userId = await manager(database, request.params.workspaceId, request.headers.authorization, reply)
    if (!userId) return reply
    if (!UUID_RE.test(request.params.webhookId)) return reply.code(400).send({ success: false, message: 'webhookId must be a UUID.' })
    const deleted = await database.transaction(async query => {
      const result = await query('DELETE FROM workspace_webhooks WHERE id = $1 AND workspace_id = $2 RETURNING secret_prefix', [request.params.webhookId, request.params.workspaceId])
      if (!result.rows[0]) return false
      await recordAuditEvent(query, {
        workspaceId: request.params.workspaceId, actorUserId: userId, action: 'webhook.deleted', targetType: 'webhook',
        targetId: request.params.webhookId, details: { secret_prefix: result.rows[0].secret_prefix }
      })
      return true
    })
    if (!deleted) return reply.code(404).send({ success: false, message: 'Webhook not found.' })
    return { success: true }
  })

  app.post<{ Params: { workspaceId: string; webhookId: string } }>('/api/workspaces/:workspaceId/webhooks/:webhookId/test', async (request, reply) => {
    const userId = await manager(database, request.params.workspaceId, request.headers.authorization, reply)
    if (!userId) return reply
    if (!UUID_RE.test(request.params.webhookId)) return reply.code(400).send({ success: false, message: 'webhookId must be a UUID.' })
    const decision = testLimiter.consume(`${request.params.workspaceId}:${userId}`)
    if (!decision.allowed) {
      void reply.header('retry-after', String(decision.retryAfterSeconds))
      return reply.code(429).send({ success: false, message: 'Too many webhook tests. Try again later.' })
    }
    const row = (await database.query(
      'SELECT id, url, secret_ciphertext FROM workspace_webhooks WHERE id = $1 AND workspace_id = $2',
      [request.params.webhookId, request.params.workspaceId]
    )).rows[0]
    if (!row) return reply.code(404).send({ success: false, message: 'Webhook not found.' })
    const result = await deliverWebhookEvent(database.query, { id: String(row.id), url: String(row.url), secret_ciphertext: String(row.secret_ciphertext) }, 'webhook.test', {
      event: 'webhook.test', workspaceId: request.params.workspaceId, webhookId: request.params.webhookId, sentAt: new Date().toISOString()
    }, options)
    return { success: true, ...result }
  })
}
