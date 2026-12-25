/**
 * Stripe subscription statuses that are still live or billable, so the workspace must not be deleted
 * until the owner cancels in Plan & billing. `canceled` and `incomplete_expired` are terminal and allowed.
 * `paused` and `incomplete` are included defensively: both can still resume billing.
 */
export const BLOCKING_SUBSCRIPTION_STATUSES: ReadonlySet<string> = new Set([
  'active',
  'trialing',
  'past_due',
  'unpaid',
  'paused',
  'incomplete'
])

/** True when the workspace has a Stripe subscription id and a live/billable `billing_status`. */
export function hasBlockingStripeSubscription(row: { stripe_subscription_id?: unknown; billing_status?: unknown }): boolean {
  const id = row.stripe_subscription_id
  if (typeof id !== 'string' || id.trim() === '') return false
  const status = row.billing_status
  return typeof status === 'string' && BLOCKING_SUBSCRIPTION_STATUSES.has(status.trim().toLowerCase())
}
