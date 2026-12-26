import { getCurrentSession } from '../services/auth'

export const WEBHOOK_EVENTS = ['scan.completed', 'rules.violation'] as const
export type WebhookSubscriptionEvent = typeof WEBHOOK_EVENTS[number]
export const WEBHOOK_NAME_MAX = 120
export const WEBHOOK_URL_MAX = 2048

export interface WorkspaceWebhook {
  id: string
  name: string
  url: string
  events: string[]
  /** Empty means every project in the workspace. */
  projectIds: string[]
  secretPrefix: string
  enabled: boolean
  lastTriggeredAt: string | null
  lastStatusCode: number | null
  createdAt: string | null
  updatedAt: string | null
}

export interface CreateWorkspaceWebhookInput {
  name: string
  url: string
  events: WebhookSubscriptionEvent[]
  enabled?: boolean
  projectIds?: string[]
}

export type UpdateWorkspaceWebhookInput = Partial<CreateWorkspaceWebhookInput>

/** The signing secret is returned only by the create or rotate-secret response. */
export interface CreatedWorkspaceWebhook {
  webhook: WorkspaceWebhook
  secret: string
}

export interface WebhookDeliveryResult {
  delivered: boolean
  statusCode: number | null
  error: string | null
}

export interface WebhookDelivery extends WebhookDeliveryResult {
  id: string
  webhookId: string
  event: string
  payload: unknown
  durationMs: number | null
  createdAt: string | null
}

export class WorkspaceWebhooksApiError extends Error {
  readonly status: number
  readonly code: string
  readonly retryAfterSeconds: number | null

  constructor(message: string, status: number, code: string, retryAfterSeconds: number | null = null) {
    super(message)
    this.name = 'WorkspaceWebhooksApiError'
    this.status = status
    this.code = code
    this.retryAfterSeconds = retryAfterSeconds
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function errorCode(status: number, payload: unknown): string {
  // Test deliveries and redeliveries share a limiter; the API returns 429 without a code.
  if (status === 429) return 'RATE_LIMITED'
  if (isRecord(payload) && typeof payload.code === 'string' && payload.code) return payload.code
  // The current API reports validation failures as 400 responses without a code.
  if (status === 400) {
    const message = isRecord(payload) && typeof payload.message === 'string' ? payload.message : ''
    if (message.startsWith('url ')) return 'INVALID_WEBHOOK_URL'
    if (message.startsWith('name ')) return 'INVALID_WEBHOOK_NAME'
    if (message.startsWith('events ')) return 'INVALID_WEBHOOK_EVENTS'
    if (message.startsWith('projectIds ')) return 'INVALID_WEBHOOK_PROJECTS'
    return 'INVALID_REQUEST'
  }
  if (status === 401) return 'SIGNED_OUT'
  if (status === 403) return 'FORBIDDEN'
  if (status === 404) return 'NOT_FOUND'
  if (status === 429) return 'RATE_LIMITED'
  return 'UNKNOWN'
}

async function request(workspaceId: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', suffix = '', body?: unknown): Promise<unknown> {
  const session = getCurrentSession()
  if (!session) throw new WorkspaceWebhooksApiError('Authentication required.', 401, 'SIGNED_OUT')
  const headers: Record<string, string> = { Authorization: `Bearer ${session.token}` }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  let response: Response
  try {
    response = await fetch(`/api/workspaces/${encodeURIComponent(workspaceId)}/webhooks${suffix}`, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {})
    })
  } catch {
    throw new WorkspaceWebhooksApiError('The webhook request could not reach the server.', 0, 'NETWORK')
  }
  let payload: unknown = null
  try {
    payload = await response.json()
  } catch {
    payload = null
  }
  if (!response.ok || (isRecord(payload) && payload.success === false)) {
    const message = isRecord(payload) && typeof payload.message === 'string'
      ? payload.message
      : `Webhook request failed with status ${response.status}.`
    const retryAfter = (response.headers?.get('retry-after') ?? '').trim()
    const seconds = /^\d+$/.test(retryAfter) ? Number(retryAfter) : null
    throw new WorkspaceWebhooksApiError(message, response.status, errorCode(response.status, payload), seconds)
  }
  return payload
}

function invalidResponse(): never {
  throw new WorkspaceWebhooksApiError('The webhook response was invalid.', 502, 'INVALID_RESPONSE')
}

const str = (value: unknown): string | null => typeof value === 'string' ? value : null
const num = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null

/** Explicit projection keeps signing secrets out of list and update state. */
function parseWebhook(value: unknown): WorkspaceWebhook {
  if (!isRecord(value) || typeof value.id !== 'string') return invalidResponse()
  return {
    id: value.id,
    name: str(value.name) ?? '',
    url: str(value.url) ?? '',
    events: Array.isArray(value.events) ? value.events.filter((e): e is string => typeof e === 'string') : [],
    projectIds: Array.isArray(value.projectIds) ? value.projectIds.filter((id): id is string => typeof id === 'string') : [],
    secretPrefix: str(value.secretPrefix) ?? '',
    enabled: value.enabled === true,
    lastTriggeredAt: str(value.lastTriggeredAt),
    lastStatusCode: num(value.lastStatusCode),
    createdAt: str(value.createdAt),
    updatedAt: str(value.updatedAt)
  }
}

function parseDelivery(value: unknown): WebhookDelivery {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.webhookId !== 'string' || typeof value.event !== 'string' || typeof value.delivered !== 'boolean') return invalidResponse()
  return {
    id: value.id,
    webhookId: str(value.webhookId) ?? '',
    event: str(value.event) ?? '',
    payload: value.payload ?? null,
    delivered: value.delivered === true,
    statusCode: num(value.statusCode),
    durationMs: typeof value.durationMs === 'number' && Number.isFinite(value.durationMs) && value.durationMs >= 0 ? value.durationMs : null,
    error: str(value.error),
    createdAt: str(value.createdAt)
  }
}

const hookPath = (webhookId: string) => `/${encodeURIComponent(webhookId)}`

export async function listWorkspaceWebhooks(workspaceId: string): Promise<WorkspaceWebhook[]> {
  const payload = await request(workspaceId, 'GET')
  if (!isRecord(payload) || !Array.isArray(payload.webhooks)) return invalidResponse()
  return payload.webhooks.map(parseWebhook)
}

export async function createWorkspaceWebhook(workspaceId: string, input: CreateWorkspaceWebhookInput): Promise<CreatedWorkspaceWebhook> {
  const payload = await request(workspaceId, 'POST', '', input)
  if (!isRecord(payload) || !isRecord(payload.webhook) || typeof payload.webhook.secret !== 'string' || !payload.webhook.secret) {
    return invalidResponse()
  }
  return { webhook: parseWebhook(payload.webhook), secret: payload.webhook.secret }
}

export async function updateWorkspaceWebhook(workspaceId: string, webhookId: string, patch: UpdateWorkspaceWebhookInput): Promise<WorkspaceWebhook> {
  const payload = await request(workspaceId, 'PATCH', hookPath(webhookId), patch)
  if (!isRecord(payload)) return invalidResponse()
  return parseWebhook(payload.webhook)
}

export async function rotateWorkspaceWebhookSecret(workspaceId: string, webhookId: string): Promise<CreatedWorkspaceWebhook> {
  const payload = await request(workspaceId, 'POST', hookPath(webhookId) + '/rotate-secret')
  if (!isRecord(payload) || typeof payload.signingSecret !== 'string' || !payload.signingSecret) return invalidResponse()
  const webhook = parseWebhook(payload.webhook)
  if (webhook.id !== webhookId) return invalidResponse()
  return { webhook, secret: payload.signingSecret }
}

export async function deleteWorkspaceWebhook(workspaceId: string, webhookId: string): Promise<void> {
  await request(workspaceId, 'DELETE', hookPath(webhookId))
}

export async function testWorkspaceWebhook(workspaceId: string, webhookId: string): Promise<WebhookDeliveryResult> {
  const payload = await request(workspaceId, 'POST', `${hookPath(webhookId)}/test`)
  if (!isRecord(payload) || typeof payload.delivered !== 'boolean') return invalidResponse()
  return { delivered: payload.delivered, statusCode: num(payload.statusCode), error: str(payload.error) }
}

/** Delivery history is optional on servers that have not deployed it yet. */
export async function listWebhookDeliveries(workspaceId: string, webhookId: string, limit?: number): Promise<WebhookDelivery[]> {
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 50)) {
    throw new RangeError('limit must be an integer from 1 to 50.')
  }
  try {
    const payload = await request(workspaceId, 'GET', `${hookPath(webhookId)}/deliveries${limit === undefined ? '' : `?limit=${limit}`}`)
    if (!isRecord(payload) || !Array.isArray(payload.deliveries)) return invalidResponse()
    return payload.deliveries.map(value => {
      const delivery = parseDelivery(value)
      if (delivery.webhookId !== webhookId) return invalidResponse()
      return delivery
    })
  } catch (error) {
    if (error instanceof WorkspaceWebhooksApiError && error.status === 404) return []
    throw error
  }
}

export async function redeliverWebhookDelivery(workspaceId: string, webhookId: string, deliveryId: string): Promise<WebhookDelivery | null> {
  try {
    const payload = await request(workspaceId, 'POST', `${hookPath(webhookId)}/deliveries/${encodeURIComponent(deliveryId)}/redeliver`)
    if (!isRecord(payload)) return invalidResponse()
    const delivery = parseDelivery(payload.delivery)
    if (delivery.webhookId !== webhookId) return invalidResponse()
    return delivery
  } catch (error) {
    if (error instanceof WorkspaceWebhooksApiError && error.status === 404) return null
    throw error
  }
}
