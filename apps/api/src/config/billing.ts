import type { PlanId } from './plans.js'

/**
 * Stripe billing configuration, read from the environment. Billing is optional: when the secret key or any
 * price ID is unset, billing reports `configured: false` and checkout/portal answer 503.
 * Secrets are never logged.
 */
export type PaidPlanId = Exclude<PlanId, 'free'>
export type BillingInterval = 'month' | 'year'

export const BILLING_PRICE_ENV = {
  pro: { month: 'STRIPE_PRICE_PRO_MONTHLY', year: 'STRIPE_PRICE_PRO_ANNUAL' },
  team: { month: 'STRIPE_PRICE_TEAM_MONTHLY', year: 'STRIPE_PRICE_TEAM_ANNUAL' }
} as const

/** Upper bound for team seats per checkout. */
export const MAX_CHECKOUT_SEATS = 500

export interface BillingConfig {
  configured: boolean
  secretKey: string | null
  webhookSecret: string | null
  prices: Record<PaidPlanId, Record<BillingInterval, string | null>>
  /** Origin (scheme + host + port) of the web app; success, cancel and return URLs must stay on it. */
  appOrigin: string
}

const clean = (value: string | undefined): string | null => {
  const trimmed = value?.trim()
  return trimmed ? trimmed : null
}

export function billingConfigFromEnv(env: NodeJS.ProcessEnv = process.env): BillingConfig {
  const secretKey = clean(env.STRIPE_SECRET_KEY)
  const prices = {
    pro: { month: clean(env.STRIPE_PRICE_PRO_MONTHLY), year: clean(env.STRIPE_PRICE_PRO_ANNUAL) },
    team: { month: clean(env.STRIPE_PRICE_TEAM_MONTHLY), year: clean(env.STRIPE_PRICE_TEAM_ANNUAL) }
  }
  const allPrices = [prices.pro.month, prices.pro.year, prices.team.month, prices.team.year]
  let appOrigin = 'http://localhost:5173'
  try {
    appOrigin = new URL(clean(env.FRONTEND_URL) ?? appOrigin).origin
  } catch {
    // Keep the default origin when FRONTEND_URL is not a valid URL.
  }
  return {
    configured: secretKey !== null && allPrices.every(price => price !== null),
    secretKey,
    webhookSecret: clean(env.STRIPE_WEBHOOK_SECRET),
    prices,
    appOrigin
  }
}

/** Maps a Stripe price ID back to its plan and interval, or null when it is not one of ours. */
export function planForPrice(config: BillingConfig, priceId: string | null | undefined): { plan: PaidPlanId; interval: BillingInterval } | null {
  if (!priceId) return null
  for (const plan of ['pro', 'team'] as const) {
    for (const interval of ['month', 'year'] as const) {
      if (config.prices[plan][interval] === priceId) return { plan, interval }
    }
  }
  return null
}
