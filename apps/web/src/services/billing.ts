/**
 * Stripe billing calls for the web app, matching the API contract from the billing backend:
 *
 * - GET  /api/workspaces/:id/plan            -> { plan, limits.monthlyServerScans, usage: { serverScans, seats },
 *                                               billing: { configured, status, interval, seatLimit, currentPeriodEnd, hasCustomer } }
 * - POST /api/workspaces/:id/billing/checkout { plan: 'pro'|'team', interval: 'month'|'year', seats?, successUrl?, cancelUrl? }
 *                                            -> { success: true, url, sessionId }
 * - POST /api/workspaces/:id/billing/portal   { returnUrl? } -> { success: true, url }
 *
 * - GET  /api/billing/config (public)          -> { success, configured, plans: { free|pro|team: { limits, features, prices: { monthly, annual } } } }
 *
 * The plan endpoint needs a signed-in member; the public config tells signed-out visitors whether checkout is live.
 * Errors come back as { success: false, code?, message }.
 */
import { getCurrentSession } from './auth'
import { resolvePlan, type Plan } from './entitlements'

/** Upper bound for team seats per checkout (MAX_CHECKOUT_SEATS on the API). */
export const MAX_CHECKOUT_SEATS = 500

export type BillingInterval = 'month' | 'year'
export type PaidPlan = 'pro' | 'team'

export interface WorkspacePlanDetails {
  plan: Plan
  monthlyServerScans: number | null
  serverScansUsed: number
  seats: number | null
  billing: {
    configured: boolean
    status: string | null
    interval: string | null
    seatLimit: number | null
    currentPeriodEnd: string | null
    hasCustomer: boolean
  }
}

export type BillingFailure =
  | 'signed-out'
  | 'forbidden'
  | 'not-found'
  | 'not-configured'
  | 'no-customer'
  | 'invalid'
  | 'provider'
  | 'failed'

export type PlanResult = { ok: true; details: WorkspacePlanDetails } | { ok: false; reason: BillingFailure }
export type BillingUrlResult = { ok: true; url: string } | { ok: false; reason: BillingFailure }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function num(value: unknown): number | null {
  if (value === null || value === undefined) return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null
}

export function parsePlanDetails(body: unknown): WorkspacePlanDetails | null {
  if (!isRecord(body) || body.success !== true) return null
  const billing = isRecord(body.billing) ? body.billing : {}
  const limits = isRecord(body.limits) ? body.limits : {}
  const usage = isRecord(body.usage) ? body.usage : {}
  return {
    plan: resolvePlan(body.plan),
    monthlyServerScans: num(limits.monthlyServerScans),
    serverScansUsed: num(usage.serverScans) ?? num(body.serverScansThisMonth) ?? 0,
    seats: num(usage.seats),
    billing: {
      configured: billing.configured === true,
      status: str(billing.status),
      interval: str(billing.interval),
      seatLimit: num(billing.seatLimit),
      currentPeriodEnd: str(billing.currentPeriodEnd),
      hasCustomer: billing.hasCustomer === true
    }
  }
}

function failureFor(status: number, body: unknown): BillingFailure {
  const code = isRecord(body) && typeof body.code === 'string' ? body.code : ''
  if (status === 401) return 'signed-out'
  if (status === 403) return 'forbidden'
  if (status === 404) return 'not-found'
  if (code === 'BILLING_NOT_CONFIGURED' || status === 503) return 'not-configured'
  if (code === 'BILLING_NO_CUSTOMER' || status === 409) return 'no-customer'
  if (code === 'INVALID_BILLING_REQUEST' || status === 400) return 'invalid'
  if (code === 'BILLING_PROVIDER_ERROR' || status === 502) return 'provider'
  return 'failed'
}

async function call(path: string, method: 'GET' | 'POST', payload?: object): Promise<{ status: number; body: unknown } | null> {
  const session = getCurrentSession()
  if (!session) return { status: 401, body: null }
  try {
    const response = await fetch('/api' + path, {
      method,
      headers: {
        Authorization: 'Bearer ' + session.token,
        ...(payload ? { 'Content-Type': 'application/json' } : {})
      },
      ...(payload ? { body: JSON.stringify(payload) } : {})
    })
    let body: unknown = null
    try {
      body = await response.json()
    } catch {
      body = null
    }
    return { status: response.status, body }
  } catch {
    return null
  }
}

export async function fetchWorkspacePlan(workspaceId: string): Promise<PlanResult> {
  const result = await call('/workspaces/' + encodeURIComponent(workspaceId) + '/plan', 'GET')
  if (!result) return { ok: false, reason: 'failed' }
  if (result.status === 401) return { ok: false, reason: 'signed-out' }
  if (result.status < 200 || result.status >= 300) return { ok: false, reason: failureFor(result.status, result.body) }
  const details = parsePlanDetails(result.body)
  return details ? { ok: true, details } : { ok: false, reason: 'failed' }
}

/** Only follow an https (or http on localhost) URL that the API returned. */
export function isSafeBillingUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || (url.protocol === 'http:' && /^(localhost|127\.0\.0\.1)$/.test(url.hostname))
  } catch {
    return false
  }
}

async function postForUrl(path: string, payload: object): Promise<BillingUrlResult> {
  const result = await call(path, 'POST', payload)
  if (!result) return { ok: false, reason: 'failed' }
  if (result.status < 200 || result.status >= 300 || !isRecord(result.body) || result.body.success !== true) {
    return { ok: false, reason: failureFor(result.status, result.body) }
  }
  return isSafeBillingUrl(result.body.url) ? { ok: true, url: result.body.url } : { ok: false, reason: 'failed' }
}

export function clampSeats(value: unknown): number {
  const n = Math.floor(Number(value))
  if (!Number.isFinite(n) || n < 1) return 1
  return Math.min(n, MAX_CHECKOUT_SEATS)
}

export function startCheckout(
  workspaceId: string,
  input: { plan: PaidPlan; interval: BillingInterval; seats?: number; successUrl: string; cancelUrl: string }
): Promise<BillingUrlResult> {
  const body: Record<string, unknown> = {
    plan: input.plan,
    interval: input.interval,
    successUrl: input.successUrl,
    cancelUrl: input.cancelUrl
  }
  if (input.plan === 'team') body.seats = clampSeats(input.seats ?? 1)
  return postForUrl('/workspaces/' + encodeURIComponent(workspaceId) + '/billing/checkout', body)
}

export function openBillingPortal(workspaceId: string, returnUrl: string): Promise<BillingUrlResult> {
  return postForUrl('/workspaces/' + encodeURIComponent(workspaceId) + '/billing/portal', { returnUrl })
}

/**
 * Leaves the app for Stripe. Tests can set window.__atlasmithBillingNavigate to record the URL
 * instead of navigating away.
 */
export function goToBillingUrl(url: string): void {
  const hook = (globalThis as { __atlasmithBillingNavigate?: (url: string) => void }).__atlasmithBillingNavigate
  if (typeof hook === 'function') {
    hook(url)
    return
  }
  window.location.assign(url)
}

/** Checkout return state from the query string: ?checkout=success or ?checkout=canceled. */
export function checkoutReturnFrom(query: Record<string, unknown>): 'success' | 'canceled' | null {
  const value = query.checkout
  return value === 'success' || value === 'canceled' ? value : null
}

/** A same-app path safe to return to after sign-in, or null. */
export function safeReturnPath(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 512) return null
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return null
  if (/[\u0000-\u001f]/.test(value)) return null
  return value
}

export function canManageBilling(role: string | null | undefined): boolean {
  return role === 'owner' || role === 'admin'
}

export interface PublicPlanConfig {
  prices: { monthly: boolean; annual: boolean }
}

export interface PublicBillingConfig {
  configured: boolean
  plans: Record<Plan, PublicPlanConfig>
}

/** Parses GET /api/billing/config. Unknown or missing plans read as having no prices. */
export function parseBillingConfig(body: unknown): PublicBillingConfig | null {
  if (!isRecord(body) || body.success !== true) return null
  const plans = isRecord(body.plans) ? body.plans : {}
  const read = (plan: Plan): PublicPlanConfig => {
    const entry = isRecord(plans[plan]) ? plans[plan] as Record<string, unknown> : {}
    const prices = isRecord(entry.prices) ? entry.prices : {}
    return { prices: { monthly: plan !== 'free' && prices.monthly === true, annual: plan !== 'free' && prices.annual === true } }
  }
  return { configured: body.configured === true, plans: { free: read('free'), pro: read('pro'), team: read('team') } }
}

/** Public billing config; null when the request fails, so callers fall back to "Coming soon". */
export async function fetchBillingConfig(): Promise<PublicBillingConfig | null> {
  try {
    const response = await fetch('/api/billing/config')
    if (!response.ok) return null
    return parseBillingConfig(await response.json())
  } catch {
    return null
  }
}

/** True when a signed-out visitor can be sent to sign in and then buy this plan at this cadence. */
export function canBuyPlan(config: PublicBillingConfig | null, plan: string, interval: 'monthly' | 'annual'): boolean {
  if (!config?.configured || (plan !== 'pro' && plan !== 'team')) return false
  return config.plans[plan].prices[interval]
}
