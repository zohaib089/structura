import assert from 'node:assert/strict'
import { createHash, createHmac } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { registerBillingRoutes } from './billing-routes.js'
import { registerPlanRoutes } from './plan-routes.js'
import { billingConfigFromEnv, type BillingConfig } from '../config/billing.js'
import { verifyStripeSignature, type StripeClient } from '../services/stripe-client.js'
import type { WorkspaceDatabase, WorkspaceQuery } from '../db/types.js'

const hash = (token: string) => createHash('sha256').update(token).digest('hex')
const WS = 'workspace-1'
const ORIGIN = 'https://app.atlasmith.test'
const WEBHOOK_SECRET = 'whsec_test_secret'

const configuredEnv = {
  STRIPE_SECRET_KEY: 'sk_test_x',
  STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
  STRIPE_PRICE_PRO_MONTHLY: 'price_pro_m',
  STRIPE_PRICE_PRO_ANNUAL: 'price_pro_y',
  STRIPE_PRICE_TEAM_MONTHLY: 'price_team_m',
  STRIPE_PRICE_TEAM_ANNUAL: 'price_team_y',
  FRONTEND_URL: `${ORIGIN}/`
}

interface Workspace extends Record<string, unknown> {
  id: string
  plan: string
  stripe_customer_id: string | null
  stripe_subscription_id: string | null
  stripe_price_id: string | null
  billing_status: string | null
  billing_interval: string | null
  seat_limit: number | null
  current_period_end: Date | null
}

function createFakeDb() {
  const workspaces = new Map<string, Workspace>([[WS, {
    id: WS, plan: 'free', stripe_customer_id: null, stripe_subscription_id: null, stripe_price_id: null,
    billing_status: null, billing_interval: null, seat_limit: null, current_period_end: null
  }]])
  const members = new Map([[`${WS}:u-owner`, 'owner'], [`${WS}:u-admin`, 'admin'], [`${WS}:u-member`, 'member']])
  const sessions = new Map([['owner', 'u-owner'], ['admin', 'u-admin'], ['member', 'u-member'], ['outsider', 'u-out']]
    .map(([token, user]) => [hash(token!), user!]))
  const events = new Set<string>()
  const query: WorkspaceQuery = async (text, params = []) => {
    const sql = text.replace(/\s+/g, ' ').trim()
    if (sql.startsWith('SELECT user_id FROM auth_sessions')) {
      const user = sessions.get(String(params[0]))
      return { rows: user ? [{ user_id: user }] : [] }
    }
    if (sql.startsWith('SELECT role FROM workspace_members')) {
      const role = members.get(`${String(params[0])}:${String(params[1])}`)
      return { rows: role ? [{ role }] : [] }
    }
    if (sql.startsWith('SELECT email FROM users')) return { rows: [{ email: 'owner@example.test' }] }
    if (sql.startsWith('INSERT INTO stripe_webhook_events')) {
      const id = String(params[0])
      if (events.has(id)) return { rows: [] }
      events.add(id)
      return { rows: [{ event_id: id }] }
    }
    if (sql.startsWith('SELECT id, plan, stripe_customer_id, stripe_subscription_id FROM workspaces WHERE')) {
      const column = /WHERE (\w+) = \$1/.exec(sql)![1]!
      const found = [...workspaces.values()].find(w => w[column] === params[0])
      return { rows: found ? [{ ...found }] : [] }
    }
    if (sql.startsWith('SELECT') && sql.includes('FROM workspaces WHERE id = $1')) {
      const w = workspaces.get(String(params[0]))
      return { rows: w ? [{ ...w }] : [] }
    }
    if (sql.startsWith('UPDATE workspaces SET')) {
      const w = workspaces.get(String(params[0]))
      if (!w) return { rows: [] }
      if (sql.startsWith('UPDATE workspaces SET stripe_customer_id = $2')) {
        if (!sql.includes('IS NULL') || w.stripe_customer_id === null) w.stripe_customer_id = String(params[1])
      } else if (sql.includes("billing_status = 'past_due'")) {
        w.billing_status = 'past_due'
      } else if (sql.includes("plan = 'free'")) {
        Object.assign(w, {
          plan: 'free', stripe_subscription_id: null, stripe_price_id: null, billing_status: params[1],
          billing_interval: null, seat_limit: null, current_period_end: null, stripe_customer_id: w.stripe_customer_id ?? params[2]
        })
      } else if (sql.includes('stripe_subscription_id = $3')) {
        Object.assign(w, { stripe_customer_id: w.stripe_customer_id ?? params[1], stripe_subscription_id: params[2], billing_status: params[3] })
      } else if (sql.includes('plan = $2')) {
        Object.assign(w, {
          plan: params[1], stripe_customer_id: w.stripe_customer_id ?? params[2], stripe_subscription_id: params[3],
          stripe_price_id: params[4], billing_status: params[5], billing_interval: params[6], seat_limit: params[7],
          current_period_end: params[8]
        })
      }
      return { rows: [] }
    }
    return { rows: [] }
  }
  const database: WorkspaceDatabase = { query, transaction: operation => operation(query) }
  return { database, workspaces, events, ws: () => workspaces.get(WS)! }
}

function createMockStripe() {
  const calls: Array<{ method: string; input: unknown }> = []
  let customers = 0
  const subscriptions = new Map<string, Record<string, unknown>>()
  const stripe: StripeClient = {
    async createCustomer(input) {
      calls.push({ method: 'createCustomer', input })
      return { id: `cus_${++customers}` }
    },
    async createCheckoutSession(input) {
      calls.push({ method: 'createCheckoutSession', input })
      return { id: 'cs_test_1', url: 'https://checkout.stripe.com/c/pay/cs_test_1' }
    },
    async createPortalSession(input) {
      calls.push({ method: 'createPortalSession', input })
      return { url: 'https://billing.stripe.com/p/session/test' }
    },
    async retrieveSubscription(id) {
      calls.push({ method: 'retrieveSubscription', input: id })
      return subscriptions.get(id) ?? { id, status: 'active', customer: 'cus_1', items: { data: [] } }
    }
  }
  return { stripe, calls, subscriptions }
}

function createApi(options: { env?: Record<string, string>; now?: Date } = {}) {
  const config: BillingConfig = billingConfigFromEnv(options.env ?? configuredEnv)
  const db = createFakeDb()
  const mock = createMockStripe()
  const app = Fastify({ logger: false })
  registerBillingRoutes(app, db.database, {
    config,
    stripe: config.configured ? mock.stripe : null,
    now: () => options.now ?? new Date()
  })
  registerPlanRoutes(app, db.database, () => new Date(), config)
  return { app, config, ...db, ...mock }
}

const post = (app: ReturnType<typeof Fastify>, url: string, payload: unknown, token?: string) => app.inject({
  method: 'POST', url, payload: payload as never, headers: token ? { authorization: `Bearer ${token}` } : {}
})

function sign(body: string, secret = WEBHOOK_SECRET, timestamp = Math.floor(Date.now() / 1000)): string {
  return `t=${timestamp},v1=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`
}

const webhook = (app: ReturnType<typeof Fastify>, body: string, signature?: string) => app.inject({
  method: 'POST', url: '/api/billing/stripe/webhook', payload: body,
  headers: { 'content-type': 'application/json', ...(signature ? { 'stripe-signature': signature } : {}) }
})

const subscription = (overrides: Record<string, unknown> = {}, price = 'price_pro_m', quantity = 1) => ({
  id: 'sub_1', object: 'subscription', customer: 'cus_1', status: 'active', current_period_end: 1_800_000_000,
  metadata: { workspace_id: WS },
  items: { data: [{ quantity, price: { id: price, recurring: { interval: price.endsWith('_y') ? 'year' : 'month' } } }] },
  ...overrides
})

const event = (id: string, type: string, object: unknown) => JSON.stringify({ id, type, data: { object } })

test('billing config: unconfigured unless secret key and all four price IDs are set', () => {
  assert.equal(billingConfigFromEnv({}).configured, false)
  assert.equal(billingConfigFromEnv({ ...configuredEnv, STRIPE_PRICE_TEAM_ANNUAL: '' }).configured, false)
  const config = billingConfigFromEnv(configuredEnv)
  assert.equal(config.configured, true)
  assert.equal(config.appOrigin, ORIGIN)
})

test('unconfigured mode: checkout and portal answer 503 BILLING_NOT_CONFIGURED, plan reports billing.configured false', async () => {
  const api = createApi({ env: {} })
  try {
    for (const path of ['checkout', 'portal']) {
      const response = await post(api.app, `/api/workspaces/${WS}/billing/${path}`, { plan: 'pro', interval: 'month' }, 'owner')
      assert.equal(response.statusCode, 503, response.body)
      assert.equal(response.json().code, 'BILLING_NOT_CONFIGURED')
    }
    const hook = await webhook(api.app, '{}', sign('{}'))
    assert.equal(hook.statusCode, 503)
    assert.equal(hook.json().code, 'BILLING_NOT_CONFIGURED')
    const plan = await api.app.inject({ method: 'GET', url: `/api/workspaces/${WS}/plan`, headers: { authorization: 'Bearer member' } })
    assert.equal(plan.statusCode, 200, plan.body)
    assert.deepEqual(plan.json().billing, {
      configured: false, status: null, interval: null, seatLimit: null, currentPeriodEnd: null, hasCustomer: false
    })
  } finally {
    await api.app.close()
  }
})

test('unconfigured mode: missing webhook secret alone makes the webhook answer 503', async () => {
  const api = createApi({ env: { ...configuredEnv, STRIPE_WEBHOOK_SECRET: '' } })
  try {
    const hook = await webhook(api.app, '{}', sign('{}'))
    assert.equal(hook.statusCode, 503)
    assert.equal(hook.json().code, 'BILLING_NOT_CONFIGURED')
  } finally {
    await api.app.close()
  }
})

test('checkout and portal: 401 without session, 404 for non-members, 403 for members', async () => {
  const api = createApi()
  try {
    for (const path of ['checkout', 'portal']) {
      const url = `/api/workspaces/${WS}/billing/${path}`
      assert.equal((await post(api.app, url, {})).statusCode, 401)
      assert.equal((await post(api.app, url, {}, 'nope')).statusCode, 401)
      assert.equal((await post(api.app, url, {}, 'outsider')).statusCode, 404)
      assert.equal((await post(api.app, url, { plan: 'pro', interval: 'month' }, 'member')).statusCode, 403)
    }
    assert.equal(api.calls.length, 0)
  } finally {
    await api.app.close()
  }
})

test('checkout: owner and admin create a session, customer is created once and reused', async () => {
  const api = createApi()
  try {
    const first = await post(api.app, `/api/workspaces/${WS}/billing/checkout`, { plan: 'pro', interval: 'year' }, 'owner')
    assert.equal(first.statusCode, 200, first.body)
    assert.deepEqual(first.json(), { success: true, url: 'https://checkout.stripe.com/c/pay/cs_test_1', sessionId: 'cs_test_1' })
    assert.equal(api.ws().stripe_customer_id, 'cus_1')
    const second = await post(api.app, `/api/workspaces/${WS}/billing/checkout`, { plan: 'team', interval: 'month', seats: 4 }, 'admin')
    assert.equal(second.statusCode, 200, second.body)
    assert.equal(api.calls.filter(c => c.method === 'createCustomer').length, 1)
    const sessions = api.calls.filter(c => c.method === 'createCheckoutSession').map(c => c.input)
    assert.deepEqual(sessions[0], {
      customerId: 'cus_1', priceId: 'price_pro_y', quantity: 1, workspaceId: WS,
      successUrl: `${ORIGIN}/billing/success`, cancelUrl: `${ORIGIN}/pricing`
    })
    assert.equal((sessions[1] as { priceId: string }).priceId, 'price_team_m')
    assert.equal((sessions[1] as { quantity: number }).quantity, 4)
  } finally {
    await api.app.close()
  }
})

test('checkout: validates plan, interval and seats against the plan config', async () => {
  const api = createApi()
  try {
    const url = `/api/workspaces/${WS}/billing/checkout`
    for (const body of [
      {}, { plan: 'free', interval: 'month' }, { plan: 'pro', interval: 'week' },
      { plan: 'pro', interval: 'month', seats: 2 }, { plan: 'team', interval: 'month', seats: 0 },
      { plan: 'team', interval: 'month', seats: 1.5 }, { plan: 'team', interval: 'month', seats: '3' },
      { plan: 'team', interval: 'month', seats: 501 }
    ]) {
      const response = await post(api.app, url, body, 'owner')
      assert.equal(response.statusCode, 400, JSON.stringify(body) + response.body)
    }
    assert.equal((await post(api.app, url, { plan: 'team', interval: 'year' }, 'owner')).statusCode, 200)
    assert.equal(api.calls.length, 2)
  } finally {
    await api.app.close()
  }
})

test('checkout and portal reject URLs outside the app origin (no open redirects)', async () => {
  const api = createApi()
  try {
    const url = `/api/workspaces/${WS}/billing/checkout`
    for (const bad of [
      'https://evil.test/steal', '//evil.test/steal', 'https://app.atlasmith.test.evil.test/', 'javascript:alert(1)',
      'https://app.atlasmith.test:444/', 'http://app.atlasmith.test/', '/\\evil.test', 'https://user@evil.test/', 42
    ]) {
      const a = await post(api.app, url, { plan: 'pro', interval: 'month', successUrl: bad }, 'owner')
      assert.equal(a.statusCode, 400, `successUrl ${String(bad)}: ${a.body}`)
      const b = await post(api.app, url, { plan: 'pro', interval: 'month', cancelUrl: bad }, 'owner')
      assert.equal(b.statusCode, 400, `cancelUrl ${String(bad)}: ${b.body}`)
    }
    assert.equal(api.calls.length, 0)
    const ok = await post(api.app, url, {
      plan: 'pro', interval: 'month', successUrl: `${ORIGIN}/billing/done?x=1`, cancelUrl: '/pricing?from=checkout'
    }, 'owner')
    assert.equal(ok.statusCode, 200, ok.body)
    const session = api.calls.find(c => c.method === 'createCheckoutSession')!.input as { successUrl: string; cancelUrl: string }
    assert.equal(session.successUrl, `${ORIGIN}/billing/done?x=1`)
    assert.equal(session.cancelUrl, `${ORIGIN}/pricing?from=checkout`)

    api.ws().stripe_customer_id = 'cus_existing'
    const portalBad = await post(api.app, `/api/workspaces/${WS}/billing/portal`, { returnUrl: 'https://evil.test/' }, 'owner')
    assert.equal(portalBad.statusCode, 400)
  } finally {
    await api.app.close()
  }
})

test('portal: clean error without a customer, portal session for the workspace customer otherwise', async () => {
  const api = createApi()
  try {
    const none = await post(api.app, `/api/workspaces/${WS}/billing/portal`, {}, 'owner')
    assert.equal(none.statusCode, 409, none.body)
    assert.equal(none.json().code, 'BILLING_NO_CUSTOMER')
    api.ws().stripe_customer_id = 'cus_existing'
    const ok = await post(api.app, `/api/workspaces/${WS}/billing/portal`, {}, 'admin')
    assert.equal(ok.statusCode, 200, ok.body)
    assert.deepEqual(ok.json(), { success: true, url: 'https://billing.stripe.com/p/session/test' })
    assert.deepEqual(api.calls.at(-1)!.input, { customerId: 'cus_existing', returnUrl: `${ORIGIN}/settings/billing` })
  } finally {
    await api.app.close()
  }
})

test('signature verification: valid, tampered body, wrong secret, stale timestamp, malformed header', () => {
  const body = '{"id":"evt_1"}'
  const now = new Date()
  const t = Math.floor(now.getTime() / 1000)
  assert.equal(verifyStripeSignature(Buffer.from(body), sign(body, WEBHOOK_SECRET, t), WEBHOOK_SECRET, now), true)
  assert.equal(verifyStripeSignature(Buffer.from('{"id":"evt_2"}'), sign(body, WEBHOOK_SECRET, t), WEBHOOK_SECRET, now), false)
  assert.equal(verifyStripeSignature(body, sign(body, 'whsec_other', t), WEBHOOK_SECRET, now), false)
  assert.equal(verifyStripeSignature(body, sign(body, WEBHOOK_SECRET, t - 301), WEBHOOK_SECRET, now), false)
  assert.equal(verifyStripeSignature(body, sign(body, WEBHOOK_SECRET, t + 301), WEBHOOK_SECRET, now), false)
  assert.equal(verifyStripeSignature(body, sign(body, WEBHOOK_SECRET, t - 200), WEBHOOK_SECRET, now), true)
  assert.equal(verifyStripeSignature(body, undefined, WEBHOOK_SECRET, now), false)
  assert.equal(verifyStripeSignature(body, `t=${t},v1=zz`, WEBHOOK_SECRET, now), false)
  assert.equal(verifyStripeSignature(body, `v1=${'a'.repeat(64)}`, WEBHOOK_SECRET, now), false)
})

test('webhook: rejects missing, invalid and tampered signatures over the raw body', async () => {
  const api = createApi()
  try {
    const body = event('evt_1', 'customer.subscription.updated', subscription())
    assert.equal((await webhook(api.app, body)).statusCode, 400)
    assert.equal((await webhook(api.app, body, sign(body, 'whsec_wrong'))).statusCode, 400)
    const tampered = body.replace('price_pro_m', 'price_team_m')
    const tamperedResponse = await webhook(api.app, tampered, sign(body))
    assert.equal(tamperedResponse.statusCode, 400)
    assert.equal(tamperedResponse.json().code, 'INVALID_SIGNATURE')
    const stale = await webhook(api.app, body, sign(body, WEBHOOK_SECRET, Math.floor(Date.now() / 1000) - 600))
    assert.equal(stale.statusCode, 400)
    // Re-serialized JSON with different spacing is a different byte sequence.
    const respaced = JSON.stringify(JSON.parse(body), null, 1)
    assert.equal((await webhook(api.app, respaced, sign(body))).statusCode, 400)
    assert.equal(api.ws().plan, 'free')
    assert.equal(api.events.size, 0)
  } finally {
    await api.app.close()
  }
})

test('webhook: subscription lifecycle upgrade, replay, payment failed, cancel back to free', async () => {
  const api = createApi()
  try {
    const send = async (id: string, type: string, object: unknown) => {
      const body = event(id, type, object)
      return webhook(api.app, body, sign(body))
    }
    // checkout.session.completed links the customer and syncs from the retrieved subscription.
    api.subscriptions.set('sub_1', subscription({}, 'price_team_y', 3))
    const completed = await send('evt_checkout', 'checkout.session.completed', {
      id: 'cs_1', client_reference_id: WS, customer: 'cus_1', subscription: 'sub_1'
    })
    assert.equal(completed.statusCode, 200, completed.body)
    assert.equal(completed.json().outcome, 'processed')
    assert.equal(completed.json().duplicate, false)
    assert.equal(api.ws().plan, 'team')
    assert.equal(api.ws().seat_limit, 3)
    assert.equal(api.ws().billing_interval, 'year')

    const upgraded = await send('evt_updated', 'customer.subscription.updated', subscription())
    assert.equal(upgraded.json().outcome, 'processed')
    assert.deepEqual(
      { plan: api.ws().plan, sub: api.ws().stripe_subscription_id, price: api.ws().stripe_price_id, status: api.ws().billing_status, interval: api.ws().billing_interval, seats: api.ws().seat_limit },
      { plan: 'pro', sub: 'sub_1', price: 'price_pro_m', status: 'active', interval: 'month', seats: 1 }
    )
    assert.equal((api.ws().current_period_end as Date).toISOString(), new Date(1_800_000_000 * 1000).toISOString())

    // Replay of the same event id is a no-op.
    const replay = await send('evt_updated', 'customer.subscription.updated', subscription({ status: 'active' }, 'price_team_m', 9))
    assert.equal(replay.statusCode, 200)
    assert.equal(replay.json().outcome, 'duplicate')
    assert.equal(replay.json().duplicate, true)
    assert.equal(api.ws().plan, 'pro')

    const failed = await send('evt_failed', 'invoice.payment_failed', { id: 'in_1', customer: 'cus_1', subscription: 'sub_1' })
    assert.equal(failed.json().outcome, 'processed')
    assert.equal(api.ws().billing_status, 'past_due')
    assert.equal(api.ws().plan, 'pro')

    const plan = await api.app.inject({ method: 'GET', url: `/api/workspaces/${WS}/plan`, headers: { authorization: 'Bearer owner' } })
    assert.deepEqual(plan.json().billing, {
      configured: true, status: 'past_due', interval: 'month', seatLimit: 1,
      currentPeriodEnd: new Date(1_800_000_000 * 1000).toISOString(), hasCustomer: true
    })

    // An old subscription ending does not downgrade a workspace on a newer subscription.
    const oldDeleted = await send('evt_old_deleted', 'customer.subscription.deleted', subscription({ id: 'sub_old', status: 'canceled' }))
    assert.equal(oldDeleted.json().outcome, 'processed')
    assert.equal(api.ws().plan, 'pro')

    const deleted = await send('evt_deleted', 'customer.subscription.deleted', subscription({ status: 'canceled' }))
    assert.equal(deleted.json().outcome, 'processed')
    assert.deepEqual(
      { plan: api.ws().plan, sub: api.ws().stripe_subscription_id, status: api.ws().billing_status, customer: api.ws().stripe_customer_id },
      { plan: 'free', sub: null, status: 'canceled', customer: 'cus_1' }
    )

    const unknown = await send('evt_unknown', 'customer.created', { id: 'cus_1' })
    assert.equal(unknown.json().outcome, 'ignored')
  } finally {
    await api.app.close()
  }
})

test('webhook: unknown price IDs never grant a paid plan; unpaid status downgrades to free', async () => {
  const api = createApi()
  try {
    const send = async (id: string, type: string, object: unknown) => {
      const body = event(id, type, object)
      return webhook(api.app, body, sign(body))
    }
    await send('evt_a', 'customer.subscription.created', subscription({}, 'price_someone_else'))
    assert.equal(api.ws().plan, 'free')
    await send('evt_b', 'customer.subscription.created', subscription({}, 'price_team_m', 2))
    assert.equal(api.ws().plan, 'team')
    await send('evt_c', 'customer.subscription.updated', subscription({ status: 'unpaid' }, 'price_team_m', 2))
    assert.equal(api.ws().plan, 'free')
    assert.equal(api.ws().billing_status, 'unpaid')
  } finally {
    await api.app.close()
  }
})

test('GET /api/billing/config is public and never exposes keys, secrets or price IDs', async () => {
  const off = createApi({ env: {} })
  try {
    const response = await off.app.inject({ method: 'GET', url: '/api/billing/config' })
    assert.equal(response.statusCode, 200)
    const body = response.json()
    assert.equal(body.configured, false)
    assert.deepEqual(Object.keys(body.plans), ['free', 'pro', 'team'])
    assert.deepEqual(body.plans.pro.prices, { monthly: false, annual: false })
    assert.equal(body.plans.free.limits.savedBrowserScans, 3)
  } finally {
    await off.app.close()
  }
  const partial = createApi({ env: { ...configuredEnv, STRIPE_PRICE_TEAM_ANNUAL: '' } })
  try {
    const body = (await partial.app.inject({ method: 'GET', url: '/api/billing/config' })).json()
    assert.equal(body.configured, false)
    assert.deepEqual(body.plans.team.prices, { monthly: true, annual: false })
  } finally {
    await partial.app.close()
  }
  const on = createApi()
  try {
    const response = await on.app.inject({ method: 'GET', url: '/api/billing/config' })
    const body = response.json()
    assert.equal(body.configured, true)
    assert.deepEqual(body.plans.free.prices, { monthly: false, annual: false })
    assert.deepEqual(body.plans.pro.prices, { monthly: true, annual: true })
    assert.deepEqual(body.plans.team.prices, { monthly: true, annual: true })
    assert.equal(body.plans.team.limits.monthlyServerScans, 250)
    assert.equal(body.plans.team.limits.perSeat, true)
    assert.equal(body.plans.pro.features.archDiff, true)
    assert.equal(body.plans.free.features.archDiff, false)
    for (const secret of Object.values(configuredEnv)) {
      if (secret.startsWith('http')) continue
      assert.equal(response.body.includes(secret), false, `leaked ${secret}`)
    }
    assert.equal(/price_|sk_|whsec_/.test(response.body), false)
  } finally {
    await on.app.close()
  }
})
