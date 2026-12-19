import { createHash } from 'node:crypto'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { MAX_CHECKOUT_SEATS, type BillingConfig, type BillingInterval, type PaidPlanId } from '../config/billing.js'
import { PLAN_CONFIG, PLAN_IDS } from '../config/plans.js'
import type { WorkspaceDatabase } from '../db/types.js'
import { processStripeEvent } from '../services/billing-sync.js'
import { verifyStripeSignature, type StripeClient } from '../services/stripe-client.js'

export interface BillingRouteOptions {
  config: BillingConfig
  /** Stripe client, or null when billing is not configured. Injectable for tests. */
  stripe: StripeClient | null
  now?: () => Date
  log?: (message: string) => void
}

const notConfigured = (reply: FastifyReply) =>
  reply.code(503).send({ success: false, code: 'BILLING_NOT_CONFIGURED', message: 'Billing is not configured on this server.' })

const badRequest = (reply: FastifyReply, message: string) =>
  reply.code(400).send({ success: false, code: 'INVALID_BILLING_REQUEST', message })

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

/** Session + owner/admin check shared by checkout and portal. Sends the error response and returns null when refused. */
async function requireBillingManager(
  authorization: string | undefined,
  workspaceId: string,
  database: WorkspaceDatabase,
  reply: FastifyReply
): Promise<string | null> {
  const userId = await authenticatedUserId(authorization, database)
  if (!userId) {
    await reply.code(401).send({ success: false, message: 'Authentication required.' })
    return null
  }
  const membership = await database.query(
    'SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2',
    [workspaceId, userId]
  )
  const role = membership.rows[0]?.role
  if (typeof role !== 'string') {
    await reply.code(404).send({ success: false, message: 'Workspace not found.' })
    return null
  }
  if (role !== 'owner' && role !== 'admin') {
    await reply.code(403).send({ success: false, message: 'Workspace admin access is required.' })
    return null
  }
  return userId
}

/**
 * Resolves a success/cancel/return URL against the app origin. Omitted values use `fallbackPath`.
 * Only absolute http(s) URLs on the configured origin (or root-relative paths) are accepted, so a caller
 * cannot redirect users to another site after checkout.
 */
export function resolveAppUrl(value: unknown, appOrigin: string, fallbackPath: string): string | null {
  if (value === undefined || value === null || value === '') return `${appOrigin}${fallbackPath}`
  if (typeof value !== 'string' || value.length > 2048 || /[\u0000-\u001f\u007f\\]/.test(value)) return null
  let url: URL
  try {
    if (value.startsWith('/') && !value.startsWith('//')) url = new URL(value, appOrigin)
    else url = new URL(value)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  if (url.username || url.password) return null
  if (url.origin !== appOrigin) return null
  return url.toString()
}

const readRecord = (body: unknown): Record<string, unknown> =>
  body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : {}

export function registerBillingRoutes(app: FastifyInstance, database: WorkspaceDatabase, options: BillingRouteOptions): void {
  const { config } = options
  const now = options.now ?? (() => new Date())
  const log = options.log ?? (() => {})

  // Public: plan limits, features and which prices exist. Never returns keys, secrets or price IDs.
  app.get('/api/billing/config', async () => ({
    success: true,
    configured: config.configured,
    plans: Object.fromEntries(PLAN_IDS.map(plan => [plan, {
      limits: {
        serverScans: PLAN_CONFIG[plan].serverScans,
        monthlyServerScans: PLAN_CONFIG[plan].monthlyServerScans,
        perSeat: PLAN_CONFIG[plan].perSeat,
        savedBrowserScans: PLAN_CONFIG[plan].savedBrowserScans
      },
      features: { ...PLAN_CONFIG[plan].features },
      prices: plan === 'free'
        ? { monthly: false, annual: false }
        : { monthly: config.prices[plan].month !== null, annual: config.prices[plan].year !== null }
    }]))
  }))

  app.post<{ Params: { workspaceId: string } }>(
    '/api/workspaces/:workspaceId/billing/checkout',
    async (request, reply) => {
      const workspaceId = request.params.workspaceId
      const userId = await requireBillingManager(request.headers.authorization, workspaceId, database, reply)
      if (!userId) return reply
      const stripe = options.stripe
      if (!config.configured || !stripe) return notConfigured(reply)

      const body = readRecord(request.body)
      const plan = body.plan
      if (plan !== 'pro' && plan !== 'team') return badRequest(reply, 'plan must be pro or team.')
      const interval = body.interval
      if (interval !== 'month' && interval !== 'year') return badRequest(reply, 'interval must be month or year.')
      let seats = 1
      if (body.seats !== undefined) {
        if (typeof body.seats !== 'number' || !Number.isInteger(body.seats) || body.seats < 1) {
          return badRequest(reply, 'seats must be an integer of at least 1.')
        }
        seats = body.seats
      }
      if (!PLAN_CONFIG[plan as PaidPlanId].perSeat && seats !== 1) return badRequest(reply, 'The pro plan is billed for a single seat.')
      if (seats > MAX_CHECKOUT_SEATS) return badRequest(reply, `seats must be at most ${MAX_CHECKOUT_SEATS}.`)
      const successUrl = resolveAppUrl(body.successUrl, config.appOrigin, '/billing/success')
      const cancelUrl = resolveAppUrl(body.cancelUrl, config.appOrigin, '/pricing')
      if (!successUrl || !cancelUrl) return badRequest(reply, 'successUrl and cancelUrl must be on the app origin.')
      const priceId = config.prices[plan as PaidPlanId][interval as BillingInterval]
      if (!priceId) return notConfigured(reply)

      try {
        // Reuse the workspace's Stripe customer; lock the row so concurrent checkouts create only one.
        const customerId = await database.transaction(async query => {
          const locked = await query('SELECT stripe_customer_id FROM workspaces WHERE id = $1 FOR UPDATE', [workspaceId])
          const existing = locked.rows[0]?.stripe_customer_id
          if (typeof existing === 'string' && existing) return existing
          const email = await query('SELECT email FROM users WHERE id = $1', [userId])
          const created = await stripe.createCustomer({
            workspaceId,
            email: typeof email.rows[0]?.email === 'string' ? email.rows[0].email as string : null
          })
          await query('UPDATE workspaces SET stripe_customer_id = $2, updated_at = NOW() WHERE id = $1', [workspaceId, created.id])
          return created.id
        })
        const session = await stripe.createCheckoutSession({
          customerId, priceId, quantity: seats, workspaceId, successUrl, cancelUrl
        })
        return { success: true, url: session.url, sessionId: session.id }
      } catch {
        log('Stripe checkout session could not be created')
        return reply.code(502).send({ success: false, code: 'BILLING_PROVIDER_ERROR', message: 'Billing provider request failed.' })
      }
    }
  )

  app.post<{ Params: { workspaceId: string } }>(
    '/api/workspaces/:workspaceId/billing/portal',
    async (request, reply) => {
      const workspaceId = request.params.workspaceId
      if (!await requireBillingManager(request.headers.authorization, workspaceId, database, reply)) return reply
      const stripe = options.stripe
      if (!config.configured || !stripe) return notConfigured(reply)
      const body = readRecord(request.body)
      const returnUrl = resolveAppUrl(body.returnUrl, config.appOrigin, '/settings/billing')
      if (!returnUrl) return badRequest(reply, 'returnUrl must be on the app origin.')
      const row = await database.query('SELECT stripe_customer_id FROM workspaces WHERE id = $1', [workspaceId])
      const customerId = row.rows[0]?.stripe_customer_id
      if (typeof customerId !== 'string' || !customerId) {
        return reply.code(409).send({ success: false, code: 'BILLING_NO_CUSTOMER', message: 'This workspace has no billing customer yet.' })
      }
      try {
        const session = await stripe.createPortalSession({ customerId, returnUrl })
        return { success: true, url: session.url }
      } catch {
        log('Stripe portal session could not be created')
        return reply.code(502).send({ success: false, code: 'BILLING_PROVIDER_ERROR', message: 'Billing provider request failed.' })
      }
    }
  )

  // The webhook verifies the signature over the exact bytes Stripe sent, so this scope keeps the raw body.
  void app.register(async scope => {
    scope.removeAllContentTypeParsers()
    scope.addContentTypeParser('*', { parseAs: 'buffer', bodyLimit: 1024 * 1024 }, (_request, body, done) => done(null, body))
    scope.post('/api/billing/stripe/webhook', async (request, reply) => {
      if (!config.webhookSecret) return notConfigured(reply)
      const raw = request.body
      const header = request.headers['stripe-signature']
      if (!Buffer.isBuffer(raw) || !verifyStripeSignature(raw, typeof header === 'string' ? header : undefined, config.webhookSecret, now())) {
        return reply.code(400).send({ success: false, code: 'INVALID_SIGNATURE', message: 'Invalid webhook signature.' })
      }
      let event: unknown
      try {
        event = JSON.parse(raw.toString('utf8'))
      } catch {
        return badRequest(reply, 'Invalid webhook payload.')
      }
      if (!event || typeof event !== 'object' || typeof (event as { id?: unknown }).id !== 'string') {
        return badRequest(reply, 'Invalid webhook payload.')
      }
      try {
        const outcome = await processStripeEvent(database, config, options.stripe, event as Record<string, unknown>)
        return { success: true, received: true, duplicate: outcome === 'duplicate', outcome }
      } catch {
        log('Stripe webhook could not be processed')
        return reply.code(500).send({ success: false, message: 'Webhook could not be processed.' })
      }
    })
  })
}
