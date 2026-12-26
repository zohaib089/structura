import { createHash, randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyReply } from 'fastify'
import type { WorkspaceDatabase, WorkspaceQuery } from '../db/types.js'
import { PROJECT_NOT_FOUND } from '../services/project-ownership.js'
import { recordAuditEvent } from '../services/workspace-audit.js'
import { UserRateLimiter } from './browser-scan-routes.js'
import {
  DELIVERY_COLUMNS,
  deliverWebhookEvent,
  generateWebhookSecret,
  toDeliverySummary,
  type WebhookEvent,
  parseWebhookInput,
  toWebhookSummary,
  WEBHOOK_LIMIT_PER_WORKSPACE,
  type DeliveryDeps
} from '../services/workspace-webhooks.js'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const COLUMNS = 'id, name, url, events, project_ids, secret_prefix, enabled, last_triggered_at, last_status_code, created_at, updated_at'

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

const MISSING_PROJECT = Symbol('missing project')

async function projectsExist(query: WorkspaceQuery, workspaceId: string, projectIds: string[] | null | undefined): Promise<boolean> {
  if (!projectIds || projectIds.length === 0) return true
  const found = await query('SELECT id FROM projects WHERE workspace_id = $1 AND id = ANY($2::text[])', [workspaceId, projectIds])
  return found.rows.length === projectIds.length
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
      if (!(await projectsExist(query, request.params.workspaceId, input.value.projectIds))) return MISSING_PROJECT
      const count = Number((await query('SELECT COUNT(*)::int AS n FROM workspace_webhooks WHERE workspace_id = $1', [request.params.workspaceId])).rows[0]?.n ?? 0)
      if (count >= WEBHOOK_LIMIT_PER_WORKSPACE) return null
      const created = await query(
        `INSERT INTO workspace_webhooks (id, workspace_id, name, url, events, secret_hash, secret_prefix, secret_ciphertext, enabled, created_by, project_ids)
         VALUES ($1, $2, $3, $4, $5::text[], $6, $7, $8, $9, $10, $11::text[]) RETURNING ${COLUMNS}`,
        [id, request.params.workspaceId, input.value.name, input.value.url, input.value.events, generated.secretHash,
          generated.secretPrefix, generated.secretCiphertext, input.value.enabled ?? true, userId, input.value.projectIds ?? null]
      )
      await recordAuditEvent(query, {
        workspaceId: request.params.workspaceId, actorUserId: userId, action: 'webhook.created', targetType: 'webhook', targetId: id,
        details: { name: input.value.name, events: input.value.events, secret_prefix: generated.secretPrefix,
          ...(input.value.projectIds ? { projectIds: input.value.projectIds } : {}) }
      })
      return created.rows[0]
    })
    if (row === MISSING_PROJECT) return reply.code(404).send(PROJECT_NOT_FOUND)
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
      if (v.projectIds) {
        const exists = await query('SELECT id FROM workspace_webhooks WHERE id = $1 AND workspace_id = $2 FOR UPDATE', [request.params.webhookId, request.params.workspaceId])
        if (!exists.rows[0]) return null
        if (!(await projectsExist(query, request.params.workspaceId, v.projectIds))) return MISSING_PROJECT
      }
      const updated = await query(
        `UPDATE workspace_webhooks SET name = COALESCE($3, name), url = COALESCE($4, url), events = COALESCE($5::text[], events),
           enabled = COALESCE($6, enabled),
           project_ids = CASE WHEN $7::boolean THEN $8::text[] ELSE project_ids END,
           updated_at = NOW()
         WHERE id = $1 AND workspace_id = $2 RETURNING ${COLUMNS}`,
        [request.params.webhookId, request.params.workspaceId, v.name ?? null, v.url ?? null, v.events ?? null, v.enabled ?? null,
          v.projectIds !== undefined, v.projectIds ?? null]
      )
      if (!updated.rows[0]) return null
      await recordAuditEvent(query, {
        workspaceId: request.params.workspaceId, actorUserId: userId, action: 'webhook.updated', targetType: 'webhook',
        targetId: request.params.webhookId, details: { fields: Object.keys(v) }
      })
      return updated.rows[0]
    })
    if (row === MISSING_PROJECT) return reply.code(404).send(PROJECT_NOT_FOUND)
    if (!row) return reply.code(404).send({ success: false, message: 'Webhook not found.' })
    return { success: true, webhook: toWebhookSummary(row) }
  })

  /** Replaces the signing secret immediately; the new secret is returned only in this response. */
  app.post<{ Params: { workspaceId: string; webhookId: string } }>('/api/workspaces/:workspaceId/webhooks/:webhookId/rotate-secret', async (request, reply) => {
    const userId = await manager(database, request.params.workspaceId, request.headers.authorization, reply)
    if (!userId) return reply
    const { workspaceId, webhookId } = request.params
    if (!UUID_RE.test(webhookId)) return reply.code(400).send({ success: false, message: 'webhookId must be a UUID.' })
    const generated = generateWebhookSecret()
    const row = await database.transaction(async query => {
      const updated = await query(
        `UPDATE workspace_webhooks SET secret_hash = $3, secret_prefix = $4, secret_ciphertext = $5, updated_at = NOW()
         WHERE id = $1 AND workspace_id = $2 RETURNING ${COLUMNS}`,
        [webhookId, workspaceId, generated.secretHash, generated.secretPrefix, generated.secretCiphertext]
      )
      if (!updated.rows[0]) return null
      await recordAuditEvent(query, {
        workspaceId, actorUserId: userId, action: 'webhook.secret_rotated', targetType: 'webhook', targetId: webhookId,
        details: { secret_prefix: generated.secretPrefix }
      })
      return updated.rows[0]
    })
    if (!row) return reply.code(404).send({ success: false, message: 'Webhook not found.' })
    void reply.header('cache-control', 'no-store')
    return { success: true, webhook: toWebhookSummary(row), signingSecret: generated.secret }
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
    const { delivered, statusCode, error } = result
    return { success: true, delivered, statusCode, error }
  })

  app.get<{ Params: { workspaceId: string; webhookId: string }; Querystring: { limit?: string } }>(
    '/api/workspaces/:workspaceId/webhooks/:webhookId/deliveries',
    async (request, reply) => {
      const userId = await manager(database, request.params.workspaceId, request.headers.authorization, reply)
      if (!userId) return reply
      const { workspaceId, webhookId } = request.params
      if (!UUID_RE.test(webhookId)) return reply.code(400).send({ success: false, message: 'webhookId must be a UUID.' })
      let limit = 20
      const raw = request.query.limit
      if (raw !== undefined) {
        if (typeof raw !== 'string' || !/^[0-9]+$/.test(raw) || Number(raw) < 1 || Number(raw) > 50) {
          return reply.code(400).send({ success: false, message: 'limit must be an integer from 1 to 50.' })
        }
        limit = Number(raw)
      }
      const hook = await database.query('SELECT id FROM workspace_webhooks WHERE id = $1 AND workspace_id = $2', [webhookId, workspaceId])
      if (!hook.rows[0]) return reply.code(404).send({ success: false, message: 'Webhook not found.' })
      const rows = (await database.query(
        `SELECT ${DELIVERY_COLUMNS} FROM workspace_webhook_deliveries
         WHERE webhook_id = $1 AND workspace_id = $2
         ORDER BY created_at DESC, id DESC LIMIT $3`,
        [webhookId, workspaceId, limit]
      )).rows
      return { success: true, deliveries: rows.map(toDeliverySummary) }
    }
  )

  app.post<{ Params: { workspaceId: string; webhookId: string; deliveryId: string } }>(
    '/api/workspaces/:workspaceId/webhooks/:webhookId/deliveries/:deliveryId/redeliver',
    async (request, reply) => {
      const userId = await manager(database, request.params.workspaceId, request.headers.authorization, reply)
      if (!userId) return reply
      const { workspaceId, webhookId, deliveryId } = request.params
      if (!UUID_RE.test(webhookId) || !UUID_RE.test(deliveryId)) {
        return reply.code(400).send({ success: false, message: 'webhookId and deliveryId must be UUIDs.' })
      }
      const decision = testLimiter.consume(`${workspaceId}:${userId}`)
      if (!decision.allowed) {
        void reply.header('retry-after', String(decision.retryAfterSeconds))
        return reply.code(429).send({ success: false, message: 'Too many webhook tests. Try again later.' })
      }
      const row = (await database.query(
        `SELECT w.id, w.url, w.secret_ciphertext, d.event, d.payload_json
         FROM workspace_webhook_deliveries d
         JOIN workspace_webhooks w ON w.id = d.webhook_id AND w.workspace_id = d.workspace_id
         WHERE d.id = $1 AND w.id = $2 AND w.workspace_id = $3`,
        [deliveryId, webhookId, workspaceId]
      )).rows[0]
      if (!row) return reply.code(404).send({ success: false, message: 'Webhook delivery not found.' })
      const payload = typeof row.payload_json === 'string' ? JSON.parse(row.payload_json) as unknown : row.payload_json
      const result = await deliverWebhookEvent(
        database.query,
        { id: String(row.id), url: String(row.url), secret_ciphertext: String(row.secret_ciphertext) },
        row.event as WebhookEvent,
        payload,
        options
      )
      if (!result.delivery) {
        return reply.code(500).send({ success: false, message: 'Webhook redelivery could not be recorded.' })
      }
      return { success: true, delivery: result.delivery }
    }
  )
}
