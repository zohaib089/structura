import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomUUID } from 'node:crypto'
import { lookup as dnsLookupDefault } from 'node:dns/promises'
import { isIP } from 'node:net'
import type { WorkspaceQuery } from '../db/types.js'

export const WEBHOOK_EVENTS = ['scan.completed', 'rules.violation'] as const
export type WebhookEvent = typeof WEBHOOK_EVENTS[number] | 'webhook.test'
export const WEBHOOK_LIMIT_PER_WORKSPACE = 10
export const WEBHOOK_TIMEOUT_MS = 5000

// ---------- SSRF guard ----------

function ipv4Parts(ip: string): number[] | null {
  const parts = ip.split('.').map(Number)
  return parts.length === 4 && parts.every(p => Number.isInteger(p) && p >= 0 && p <= 255) ? parts : null
}

export function isBlockedIpv4(ip: string): boolean {
  const p = ipv4Parts(ip)
  if (!p) return true
  const [a, b] = p as [number, number, number, number]
  if (a === 0 || a === 10 || a === 127 || a >= 224) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a === 169 && b === 254) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  return false
}

/** Expands an IPv6 literal into 8 hextets, or null. Handles trailing embedded IPv4. */
function ipv6Hextets(ip: string): number[] | null {
  let text = ip.toLowerCase().split('%')[0]!
  const v4 = text.match(/(\d+\.\d+\.\d+\.\d+)$/)
  if (v4) {
    const p = ipv4Parts(v4[1]!)
    if (!p) return null
    text = text.slice(0, -v4[1]!.length) + ((p[0]! << 8) | p[1]!).toString(16) + ':' + ((p[2]! << 8) | p[3]!).toString(16)
  }
  const halves = text.split('::')
  if (halves.length > 2) return null
  const head = halves[0] ? halves[0].split(':') : []
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : []
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0
  if (fill < 0) return null
  const all = [...head, ...Array(fill).fill('0'), ...tail].map(h => parseInt(h || '0', 16))
  return all.length === 8 && all.every(n => Number.isInteger(n) && n >= 0 && n <= 0xffff) ? all : null
}

export function isBlockedIp(ip: string): boolean {
  const kind = isIP(ip)
  if (kind === 4) return isBlockedIpv4(ip)
  if (kind !== 6) return true
  const h = ipv6Hextets(ip)
  if (!h) return true
  const zeros = (n: number) => h.slice(0, n).every(x => x === 0)
  if (zeros(7) && (h[7] === 0 || h[7] === 1)) return true // :: and ::1
  if (zeros(5) && h[5] === 0xffff) return isBlockedIpv4(`${h[6]! >> 8}.${h[6]! & 255}.${h[7]! >> 8}.${h[7]! & 255}`)
  if (zeros(6)) return isBlockedIpv4(`${h[6]! >> 8}.${h[6]! & 255}.${h[7]! >> 8}.${h[7]! & 255}`) // deprecated ::a.b.c.d
  if ((h[0]! & 0xfe00) === 0xfc00) return true // fc00::/7
  if ((h[0]! & 0xffc0) === 0xfe80) return true // fe80::/10
  if ((h[0]! & 0xff00) === 0xff00) return true // multicast
  return false
}

export function isBlockedHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '')
  return host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')
    || host === 'metadata.google.internal'
}

export type UrlCheck = { ok: true; url: URL } | { ok: false; message: string }

/** Static SSRF validation: https only, no credentials, public host literal/name. */
export function checkWebhookUrl(value: unknown): UrlCheck {
  if (typeof value !== 'string' || !value.trim()) return { ok: false, message: 'url must be an https URL.' }
  if (value.length > 2048) return { ok: false, message: 'url must be at most 2048 characters.' }
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    return { ok: false, message: 'url must be a valid URL.' }
  }
  if (url.protocol !== 'https:') return { ok: false, message: 'url must use https.' }
  if (url.username || url.password) return { ok: false, message: 'url must not contain credentials.' }
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (!host || isBlockedHostname(host)) return { ok: false, message: 'url host is not allowed.' }
  if (isIP(host) && isBlockedIp(host)) return { ok: false, message: 'url host is not allowed.' }
  return { ok: true, url }
}

export type DnsLookup = (hostname: string) => Promise<Array<{ address: string }>>
const defaultLookup: DnsLookup = hostname => dnsLookupDefault(hostname, { all: true })

// ---------- secrets ----------

function encryptionKey(env: NodeJS.ProcessEnv = process.env): Buffer {
  return createHash('sha256').update(env.WEBHOOK_SECRET_ENCRYPTION_KEY || env.SESSION_SECRET || 'atlasmith-dev-webhook-key').digest()
}

export function encryptWebhookSecret(secret: string, env?: NodeJS.ProcessEnv): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(env), iv)
  const data = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()])
  return `v1.${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${data.toString('base64url')}`
}

export function decryptWebhookSecret(ciphertext: string, env?: NodeJS.ProcessEnv): string {
  const [version, iv, tag, data] = ciphertext.split('.')
  if (version !== 'v1' || !iv || !tag || data === undefined) throw new Error('invalid ciphertext')
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(env), Buffer.from(iv, 'base64url'))
  decipher.setAuthTag(Buffer.from(tag, 'base64url'))
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8')
}

export function generateWebhookSecret(): { secret: string; secretPrefix: string; secretHash: string; secretCiphertext: string } {
  const secret = `whsec_${randomBytes(32).toString('base64url')}`
  return {
    secret,
    secretPrefix: secret.slice(0, 12),
    secretHash: createHash('sha256').update(secret).digest('hex'),
    secretCiphertext: encryptWebhookSecret(secret)
  }
}

export function signWebhookBody(secret: string, body: string): string {
  return `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`
}

// ---------- validation ----------

export interface WebhookInput { name?: string; url?: string; events?: string[]; enabled?: boolean; projectIds?: string[] | null }
const PROJECT_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export type WebhookInputResult = { ok: true; value: WebhookInput } | { ok: false; message: string }

export function parseWebhookInput(body: unknown, partial: boolean): WebhookInputResult {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, message: 'Body must be a JSON object.' }
  const b = body as Record<string, unknown>
  const value: WebhookInput = {}
  if (b.name !== undefined || !partial) {
    if (typeof b.name !== 'string' || !b.name.trim() || b.name.trim().length > 120) return { ok: false, message: 'name must be 1 to 120 characters.' }
    value.name = b.name.trim()
  }
  if (b.url !== undefined || !partial) {
    const check = checkWebhookUrl(b.url)
    if (!check.ok) return check
    value.url = check.url.toString()
  }
  if (b.events !== undefined || !partial) {
    if (!Array.isArray(b.events) || b.events.length === 0 || !b.events.every(e => (WEBHOOK_EVENTS as readonly unknown[]).includes(e))) {
      return { ok: false, message: `events must be a non-empty subset of ${WEBHOOK_EVENTS.join(', ')}.` }
    }
    value.events = WEBHOOK_EVENTS.filter(e => (b.events as unknown[]).includes(e))
  }
  if (b.enabled !== undefined) {
    if (typeof b.enabled !== 'boolean') return { ok: false, message: 'enabled must be a boolean.' }
    value.enabled = b.enabled
  }
  if (b.projectIds !== undefined) {
    if (b.projectIds === null) {
      value.projectIds = null
    } else {
      if (!Array.isArray(b.projectIds) || !b.projectIds.every(id => typeof id === 'string' && PROJECT_UUID_RE.test(id))) {
        return { ok: false, message: 'projectIds must be an array of project UUIDs or null.' }
      }
      const ids = [...new Set(b.projectIds as string[])]
      value.projectIds = ids.length > 0 ? ids : null
    }
  }
  if (partial && Object.keys(value).length === 0) return { ok: false, message: 'Provide at least one of name, url, events, enabled, projectIds.' }
  return { ok: true, value }
}

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : typeof v === 'string' ? v : null)

/** Public projection: never secret, secret_hash or secret_ciphertext. */
export function toWebhookSummary(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    name: String(row.name ?? ''),
    url: String(row.url ?? ''),
    events: Array.isArray(row.events) ? row.events.map(String) : [],
    projectIds: Array.isArray(row.project_ids) ? row.project_ids.map(String) : [],
    secretPrefix: String(row.secret_prefix ?? ''),
    enabled: row.enabled === true,
    lastTriggeredAt: iso(row.last_triggered_at),
    lastStatusCode: row.last_status_code == null ? null : Number(row.last_status_code),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at)
  }
}

// ---------- delivery ----------

export interface DeliveryDeps {
  fetchImpl?: typeof fetch
  dnsLookup?: DnsLookup
  timeoutMs?: number
}

export const WEBHOOK_DELIVERY_RETENTION = 50
export const DELIVERY_COLUMNS = 'id, webhook_id, event, payload_json, status_code, delivered, duration_ms, error, created_at'

/** Public delivery record: payload only, never secrets or signatures. */
export function toDeliverySummary(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    webhookId: String(row.webhook_id),
    event: String(row.event),
    payload: typeof row.payload_json === 'string' ? JSON.parse(row.payload_json) as unknown : row.payload_json,
    statusCode: row.status_code == null ? null : Number(row.status_code),
    delivered: row.delivered === true,
    durationMs: Number(row.duration_ms ?? 0),
    error: typeof row.error === 'string' ? row.error : null,
    createdAt: iso(row.created_at)
  }
}

export interface DeliveryResult {
  delivered: boolean
  statusCode: number | null
  error: string | null
  delivery?: ReturnType<typeof toDeliverySummary>
}

export async function deliverWebhookEvent(
  query: WorkspaceQuery,
  webhook: { id: string; url: string; secret_ciphertext: string },
  event: WebhookEvent,
  payload: unknown,
  deps: DeliveryDeps = {}
): Promise<DeliveryResult> {
  let result: DeliveryResult
  const started = Date.now()
  try {
    const check = checkWebhookUrl(webhook.url)
    if (!check.ok) throw new Error('Webhook URL is not allowed.')
    const host = check.url.hostname.replace(/^\[|\]$/g, '')
    if (!isIP(host)) {
      let addresses: Array<{ address: string }>
      try {
        addresses = await (deps.dnsLookup ?? defaultLookup)(host)
      } catch {
        throw new Error('Webhook host could not be resolved.')
      }
      if (addresses.length === 0 || addresses.some(a => isBlockedIp(a.address))) throw new Error('Webhook host is not allowed.')
    }
    const secret = decryptWebhookSecret(webhook.secret_ciphertext)
    const body = JSON.stringify(payload)
    const response = await (deps.fetchImpl ?? fetch)(check.url.toString(), {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(deps.timeoutMs ?? WEBHOOK_TIMEOUT_MS),
      headers: {
        'content-type': 'application/json',
        'user-agent': 'Atlasmith-Webhooks/1.0',
        'x-atlasmith-event': event,
        'x-atlasmith-signature': signWebhookBody(secret, body)
      },
      body
    })
    const ok = response.status >= 200 && response.status < 300
    result = { delivered: ok, statusCode: response.status, error: ok ? null : `Endpoint responded with HTTP ${response.status}.` }
  } catch (error) {
    const message = error instanceof Error && /not allowed|could not be resolved/.test(error.message)
      ? error.message
      : error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')
        ? 'Delivery timed out.'
        : 'Delivery failed.'
    result = { delivered: false, statusCode: null, error: message }
  }
  const durationMs = Math.max(0, Math.round(Date.now() - started))
  await query(
    'UPDATE workspace_webhooks SET last_triggered_at = NOW(), last_status_code = $2 WHERE id = $1',
    [webhook.id, result.statusCode]
  ).catch(() => undefined)
  try {
    // Record the attempt and keep only the latest deliveries per webhook, in one statement.
    const recorded = await query(
      `WITH inserted AS (
         INSERT INTO workspace_webhook_deliveries
           (id, webhook_id, workspace_id, event, payload_json, status_code, delivered, duration_ms, error, created_at)
         SELECT $1, w.id, w.workspace_id, $3, $4::jsonb, $5, $6, $7, $8, clock_timestamp()
         FROM workspace_webhooks w WHERE w.id = $2
         RETURNING ${DELIVERY_COLUMNS}
       ), pruned AS (
         DELETE FROM workspace_webhook_deliveries d
         WHERE d.webhook_id = $2 AND d.id NOT IN (
           SELECT id FROM workspace_webhook_deliveries WHERE webhook_id = $2
           ORDER BY created_at DESC, id DESC LIMIT ${WEBHOOK_DELIVERY_RETENTION - 1}
         )
         RETURNING d.id
       )
       SELECT ${DELIVERY_COLUMNS} FROM inserted`,
      [randomUUID(), webhook.id, event, JSON.stringify(payload ?? null), result.statusCode, result.delivered, durationMs, result.error]
    )
    if (recorded.rows[0]) result.delivery = toDeliverySummary(recorded.rows[0])
  } catch {
    // Recording history must never fail a delivery.
  }
  return result
}

export interface ScanWebhookPayload {
  workspaceId: string
  scanId: string
  projectId: string | null
  source: string | null
  driftCount: number
  completedAt: string
}

/** Drift violations from a stored graph (`architecture.summary.violations`, falling back to findings length). */
export function driftCountOf(graph: unknown): number {
  const arch = graph && typeof graph === 'object' ? (graph as { architecture?: { summary?: { violations?: unknown }; findings?: unknown } }).architecture : undefined
  if (!arch) return 0
  if (typeof arch.summary?.violations === 'number') return arch.summary.violations
  return Array.isArray(arch.findings) ? arch.findings.length : 0
}

/** Fire-and-forget: never throws; failures are swallowed so scans are never delayed or failed. */
export async function dispatchWorkspaceWebhooks(
  query: WorkspaceQuery,
  workspaceId: string,
  event: WebhookEvent,
  payload: unknown,
  deps: DeliveryDeps = {}
): Promise<void> {
  try {
    const candidate = payload && typeof payload === 'object' ? (payload as { projectId?: unknown }).projectId : null
    const projectId = typeof candidate === 'string' ? candidate : null
    const rows = (await query(
      `SELECT id, url, secret_ciphertext FROM workspace_webhooks
       WHERE workspace_id = $1 AND enabled = TRUE AND $2 = ANY(events)
         AND (project_ids IS NULL OR cardinality(project_ids) = 0
              OR ($3::text IS NOT NULL AND $3::text = ANY(project_ids)))`,
      [workspaceId, event, projectId]
    )).rows
    await Promise.allSettled(rows.map(row =>
      deliverWebhookEvent(query, { id: String(row.id), url: String(row.url), secret_ciphertext: String(row.secret_ciphertext) }, event, payload, deps)
    ))
  } catch {
    // never propagate
  }
}

/** Dispatches scan.completed and, when drift was found, rules.violation. */
export function notifyScanCompleted(query: WorkspaceQuery, payload: ScanWebhookPayload, deps: DeliveryDeps = {}): void {
  void dispatchWorkspaceWebhooks(query, payload.workspaceId, 'scan.completed', { event: 'scan.completed', ...payload }, deps).catch(() => undefined)
  if (payload.driftCount > 0) {
    void dispatchWorkspaceWebhooks(query, payload.workspaceId, 'rules.violation', { event: 'rules.violation', ...payload }, deps).catch(() => undefined)
  }
}
