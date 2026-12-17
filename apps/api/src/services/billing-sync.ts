import { planForPrice, type BillingConfig } from '../config/billing.js'
import type { WorkspaceQuery } from '../db/types.js'
import type { StripeClient } from './stripe-client.js'

/**
 * Applies verified Stripe webhook events to workspace billing state.
 * Each event runs in one transaction together with the `stripe_webhook_events` insert, so a retried
 * delivery is a no-op and a failed apply is rolled back and can be retried by Stripe.
 */
export const HANDLED_EVENT_TYPES = new Set([
  'checkout.session.completed',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'invoice.payment_failed'
])

/** Subscription statuses that keep the paid plan. `past_due` keeps it while Stripe retries payment. */
const ENTITLED_STATUSES = new Set(['active', 'trialing', 'past_due'])

type Obj = Record<string, unknown>
const obj = (value: unknown): Obj => (value && typeof value === 'object' ? value as Obj : {})
const str = (value: unknown): string | null =>
  typeof value === 'string' ? value : typeof obj(value).id === 'string' ? obj(value).id as string : null

export interface SubscriptionState {
  id: string
  customerId: string | null
  workspaceId: string | null
  status: string
  priceId: string | null
  interval: string | null
  quantity: number | null
  currentPeriodEnd: Date | null
}

export function readSubscription(subscription: Obj): SubscriptionState {
  const item = obj((obj(subscription.items).data as unknown[] | undefined)?.[0])
  const price = obj(item.price)
  const periodEnd = typeof subscription.current_period_end === 'number'
    ? subscription.current_period_end
    : typeof item.current_period_end === 'number' ? item.current_period_end : null
  const metadataWorkspace = obj(subscription.metadata).workspace_id
  return {
    id: String(subscription.id ?? ''),
    customerId: str(subscription.customer),
    workspaceId: typeof metadataWorkspace === 'string' && metadataWorkspace ? metadataWorkspace : null,
    status: typeof subscription.status === 'string' ? subscription.status : 'unknown',
    priceId: str(item.price) ?? str(price.id),
    interval: typeof obj(price.recurring).interval === 'string' ? obj(price.recurring).interval as string : null,
    quantity: typeof item.quantity === 'number' && Number.isInteger(item.quantity) && item.quantity >= 1 ? item.quantity : null,
    currentPeriodEnd: periodEnd === null ? null : new Date(periodEnd * 1000)
  }
}

async function lockWorkspace(query: WorkspaceQuery, where: string, value: string): Promise<Obj | null> {
  const result = await query(
    `SELECT id, plan, stripe_customer_id, stripe_subscription_id FROM workspaces WHERE ${where} = $1 FOR UPDATE`,
    [value]
  )
  return result.rows[0] ?? null
}

async function findWorkspace(query: WorkspaceQuery, state: SubscriptionState): Promise<Obj | null> {
  if (state.workspaceId) {
    const byId = await lockWorkspace(query, 'id', state.workspaceId)
    if (byId) return byId
  }
  if (state.id) {
    const bySub = await lockWorkspace(query, 'stripe_subscription_id', state.id)
    if (bySub) return bySub
  }
  return state.customerId ? lockWorkspace(query, 'stripe_customer_id', state.customerId) : null
}

/** Syncs one subscription's state onto its workspace. Returns false when no workspace matches. */
export async function syncSubscription(query: WorkspaceQuery, config: BillingConfig, subscription: Obj, deleted = false): Promise<boolean> {
  const state = readSubscription(subscription)
  const workspace = await findWorkspace(query, state)
  if (!workspace) return false
  const current = typeof workspace.stripe_subscription_id === 'string' ? workspace.stripe_subscription_id : null
  const ended = deleted || !ENTITLED_STATUSES.has(state.status)

  if (ended) {
    // An old subscription ending must not downgrade a workspace that has since moved to another one.
    if (current && current !== state.id) return true
    await query(
      `UPDATE workspaces SET plan = 'free', stripe_subscription_id = NULL, stripe_price_id = NULL,
         billing_status = $2, billing_interval = NULL, seat_limit = NULL, current_period_end = NULL,
         stripe_customer_id = COALESCE(stripe_customer_id, $3), updated_at = NOW()
       WHERE id = $1`,
      [workspace.id, deleted ? 'canceled' : state.status, state.customerId]
    )
    return true
  }

  const mapped = planForPrice(config, state.priceId)
  if (!mapped) {
    // Unknown price: record billing details but never grant a paid plan from it.
    await query(
      `UPDATE workspaces SET stripe_customer_id = COALESCE(stripe_customer_id, $2), stripe_subscription_id = $3,
         billing_status = $4, updated_at = NOW() WHERE id = $1`,
      [workspace.id, state.customerId, state.id, state.status]
    )
    return true
  }
  await query(
    `UPDATE workspaces SET plan = $2, stripe_customer_id = COALESCE(stripe_customer_id, $3), stripe_subscription_id = $4,
       stripe_price_id = $5, billing_status = $6, billing_interval = $7, seat_limit = $8, current_period_end = $9,
       updated_at = NOW()
     WHERE id = $1`,
    [
      workspace.id, mapped.plan, state.customerId, state.id, state.priceId, state.status,
      state.interval === 'month' || state.interval === 'year' ? state.interval : mapped.interval,
      mapped.plan === 'team' ? state.quantity ?? 1 : 1,
      state.currentPeriodEnd
    ]
  )
  return true
}

async function markPaymentFailed(query: WorkspaceQuery, invoice: Obj): Promise<boolean> {
  const subscriptionId = str(invoice.subscription) ?? str(obj(obj(invoice.parent).subscription_details).subscription)
  const customerId = str(invoice.customer)
  const workspace = (subscriptionId ? await lockWorkspace(query, 'stripe_subscription_id', subscriptionId) : null)
    ?? (customerId ? await lockWorkspace(query, 'stripe_customer_id', customerId) : null)
  if (!workspace) return false
  await query(`UPDATE workspaces SET billing_status = 'past_due', updated_at = NOW() WHERE id = $1`, [workspace.id])
  return true
}

async function applyCheckoutCompleted(query: WorkspaceQuery, config: BillingConfig, stripe: StripeClient | null, session: Obj): Promise<boolean> {
  const workspaceId = str(session.client_reference_id) ?? (typeof obj(session.metadata).workspace_id === 'string' ? obj(session.metadata).workspace_id as string : null)
  const customerId = str(session.customer)
  let workspace = workspaceId ? await lockWorkspace(query, 'id', workspaceId) : null
  if (!workspace && customerId) workspace = await lockWorkspace(query, 'stripe_customer_id', customerId)
  if (!workspace) return false
  if (customerId) {
    await query(`UPDATE workspaces SET stripe_customer_id = $2, updated_at = NOW() WHERE id = $1 AND stripe_customer_id IS NULL`, [workspace.id, customerId])
  }
  const subscriptionId = str(session.subscription)
  if (!subscriptionId || !stripe) return true
  // The session does not carry price or status, so read the subscription from Stripe.
  return syncSubscription(query, config, await stripe.retrieveSubscription(subscriptionId))
}

export type WebhookOutcome = 'processed' | 'duplicate' | 'ignored'

/** Records the event id and applies it, atomically. */
export async function processStripeEvent(
  database: { transaction: <T>(op: (q: WorkspaceQuery) => Promise<T>) => Promise<T> },
  config: BillingConfig,
  stripe: StripeClient | null,
  event: Obj
): Promise<WebhookOutcome> {
  const eventId = typeof event.id === 'string' ? event.id : ''
  const eventType = typeof event.type === 'string' ? event.type : ''
  return database.transaction(async query => {
    const inserted = await query(
      `INSERT INTO stripe_webhook_events (event_id, event_type) VALUES ($1, $2)
       ON CONFLICT (event_id) DO NOTHING RETURNING event_id`,
      [eventId, eventType]
    )
    if (inserted.rows.length === 0) return 'duplicate'
    if (!HANDLED_EVENT_TYPES.has(eventType)) return 'ignored'
    const object = obj(obj(event.data).object)
    if (eventType === 'checkout.session.completed') {
      await applyCheckoutCompleted(query, config, stripe, object)
    } else if (eventType === 'invoice.payment_failed') {
      await markPaymentFailed(query, object)
    } else {
      await syncSubscription(query, config, object, eventType === 'customer.subscription.deleted')
    }
    return 'processed'
  })
}
