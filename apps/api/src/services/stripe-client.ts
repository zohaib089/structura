import { createHmac, timingSafeEqual } from 'node:crypto'

/**
 * Minimal Stripe client using native fetch and node:crypto (no `stripe` dependency).
 * Only the calls billing needs are implemented, behind `StripeClient` so tests can substitute a mock.
 */
export interface StripeClient {
  createCustomer(input: { workspaceId: string; email?: string | null }): Promise<{ id: string }>
  createCheckoutSession(input: {
    customerId: string
    priceId: string
    quantity: number
    workspaceId: string
    successUrl: string
    cancelUrl: string
  }): Promise<{ id: string; url: string }>
  createPortalSession(input: { customerId: string; returnUrl: string }): Promise<{ url: string }>
  retrieveSubscription(subscriptionId: string): Promise<Record<string, unknown>>
}

export class StripeApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
    this.name = 'StripeApiError'
  }
}

type FormValue = string | number | { [key: string]: FormValue } | undefined

/** Encodes nested form fields the way the Stripe API expects (`metadata[workspace_id]=...`). */
export function encodeForm(fields: Record<string, FormValue>, prefix = ''): string[] {
  const parts: string[] = []
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue
    const name = prefix ? `${prefix}[${key}]` : key
    if (typeof value === 'object') parts.push(...encodeForm(value, name))
    else parts.push(`${encodeURIComponent(name)}=${encodeURIComponent(String(value))}`)
  }
  return parts
}

export function createStripeClient(secretKey: string, fetchImpl: typeof fetch = fetch, baseUrl = 'https://api.stripe.com'): StripeClient {
  const call = async (method: 'GET' | 'POST', path: string, form?: Record<string, FormValue>): Promise<Record<string, unknown>> => {
    const response = await fetchImpl(`${baseUrl}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${secretKey}`,
        ...(form ? { 'content-type': 'application/x-www-form-urlencoded' } : {})
      },
      body: form ? encodeForm(form).join('&') : undefined,
      signal: AbortSignal.timeout(15_000)
    })
    const body = await response.json().catch(() => ({})) as Record<string, unknown>
    if (!response.ok) {
      // Only the Stripe error type/code is surfaced; never the key or request headers.
      const error = body.error as { type?: string; code?: string } | undefined
      throw new StripeApiError(response.status, `Stripe request failed (${response.status}${error?.code ? `, ${error.code}` : ''})`)
    }
    return body
  }
  const str = (value: unknown, what: string): string => {
    if (typeof value !== 'string' || !value) throw new StripeApiError(502, `Stripe response is missing ${what}`)
    return value
  }
  return {
    async createCustomer({ workspaceId, email }) {
      const body = await call('POST', '/v1/customers', {
        email: email ?? undefined,
        metadata: { workspace_id: workspaceId }
      })
      return { id: str(body.id, 'customer id') }
    },
    async createCheckoutSession(input) {
      const body = await call('POST', '/v1/checkout/sessions', {
        mode: 'subscription',
        customer: input.customerId,
        client_reference_id: input.workspaceId,
        'line_items[0][price]': input.priceId,
        'line_items[0][quantity]': input.quantity,
        success_url: input.successUrl,
        cancel_url: input.cancelUrl,
        metadata: { workspace_id: input.workspaceId },
        subscription_data: { metadata: { workspace_id: input.workspaceId } }
      })
      return { id: str(body.id, 'session id'), url: str(body.url, 'session url') }
    },
    async createPortalSession({ customerId, returnUrl }) {
      const body = await call('POST', '/v1/billing_portal/sessions', { customer: customerId, return_url: returnUrl })
      return { url: str(body.url, 'portal url') }
    },
    async retrieveSubscription(subscriptionId) {
      return call('GET', `/v1/subscriptions/${encodeURIComponent(subscriptionId)}`)
    }
  }
}

export const STRIPE_SIGNATURE_TOLERANCE_SECONDS = 300

/**
 * Verifies a `Stripe-Signature` header against the raw request body: HMAC-SHA256 of `${t}.${payload}` with the
 * webhook secret, compared with timingSafeEqual, and a timestamp within 5 minutes of `now`.
 */
export function verifyStripeSignature(
  rawBody: Buffer | string,
  header: string | undefined,
  secret: string,
  now: Date = new Date(),
  toleranceSeconds = STRIPE_SIGNATURE_TOLERANCE_SECONDS
): boolean {
  if (!header || !secret) return false
  let timestamp: number | null = null
  const signatures: string[] = []
  for (const part of header.split(',')) {
    const index = part.indexOf('=')
    if (index < 0) continue
    const key = part.slice(0, index).trim()
    const value = part.slice(index + 1).trim()
    if (key === 't' && /^\d{1,15}$/.test(value)) timestamp = Number(value)
    if (key === 'v1' && /^[0-9a-f]{64}$/i.test(value)) signatures.push(value.toLowerCase())
  }
  if (timestamp === null || signatures.length === 0) return false
  if (Math.abs(Math.floor(now.getTime() / 1000) - timestamp) > toleranceSeconds) return false
  const payload = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, 'utf8')
  const expected = createHmac('sha256', secret)
    .update(`${timestamp}.`)
    .update(payload)
    .digest()
  return signatures.some(signature => {
    const candidate = Buffer.from(signature, 'hex')
    return candidate.length === expected.length && timingSafeEqual(candidate, expected)
  })
}
