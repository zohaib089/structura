import assert from 'node:assert/strict'
import { createHash, createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import Fastify from 'fastify'
import pg from 'pg'
import { applyMigrations } from '../db/migrations.js'
import type { WorkspaceDatabase, WorkspaceQuery } from '../db/types.js'
import { billingConfigFromEnv } from '../config/billing.js'
import type { StripeClient } from '../services/stripe-client.js'
import { registerBillingRoutes } from './billing-routes.js'
import { registerPlanRoutes } from './plan-routes.js'
import { registerWorkspaceScanRoutes } from './scan-routes.js'

/**
 * End-to-end billing lifecycle over HTTP against a real PostgreSQL database (migrations through 019).
 * Runs when PG_SCAN_QUEUE_TEST_URL is set (GitHub CI postgres service); skipped otherwise.
 */
const url = process.env.PG_SCAN_QUEUE_TEST_URL
const suite = url ? test : test.skip

const SECRET = 'whsec_pg_lifecycle'
const GRAPH = readFileSync(join(process.cwd(), '../../packages/test-fixtures/esm-reexport/expected/graph.json'), 'utf8')
const hash = (token: string) => createHash('sha256').update(token).digest('hex')
const config = billingConfigFromEnv({
  STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_WEBHOOK_SECRET: SECRET,
  STRIPE_PRICE_PRO_MONTHLY: 'price_pro_m', STRIPE_PRICE_PRO_ANNUAL: 'price_pro_y',
  STRIPE_PRICE_TEAM_MONTHLY: 'price_team_m', STRIPE_PRICE_TEAM_ANNUAL: 'price_team_y',
  FRONTEND_URL: 'https://app.atlasmith.test'
})

const subscription = (overrides: Record<string, unknown> = {}) => ({
  id: 'sub_1', object: 'subscription', customer: 'cus_1', status: 'active', current_period_end: 1_900_000_000,
  metadata: { workspace_id: 'w1' },
  items: { data: [{ quantity: 1, price: { id: 'price_pro_m', recurring: { interval: 'month' } } }] },
  ...overrides
})

async function harness() {
  const admin = new pg.Client({ connectionString: url })
  await admin.connect()
  const name = `billing_http_test_${process.pid}_${Math.random().toString(36).slice(2, 8)}`
  await admin.query(`CREATE DATABASE ${name}`)
  await admin.end()
  const target = new URL(url!)
  target.pathname = `/${name}`
  const pool = new pg.Pool({ connectionString: target.toString(), max: 8 })
  const wrap = (run: (text: string, params?: unknown[]) => Promise<pg.QueryResult>): WorkspaceQuery =>
    async (text, params = []) => {
      const result = await run(text, params)
      return { rows: result.rows, rowCount: result.rowCount }
    }
  const query = wrap((text, params) => pool.query(text, params as unknown[]))
  const transaction: WorkspaceDatabase['transaction'] = async operation => {
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const result = await operation(wrap((text, params) => client.query(text, params as unknown[])))
      await client.query('COMMIT')
      return result
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    } finally {
      client.release()
    }
  }
  const db: WorkspaceDatabase = { query, transaction }
  const applied = await applyMigrations(query, transaction)
  await pool.query(`INSERT INTO users (id, full_name, email, company, password, verified) VALUES ('u1', 'U', 'u1@example.test', 'C', 'x', true)`)
  await pool.query(`INSERT INTO workspaces (id, name, created_by) VALUES ('w1', 'W', 'u1')`)
  await pool.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ('w1', 'u1', 'owner')`)
  await pool.query(`INSERT INTO auth_sessions (token_hash, user_id, expires_at) VALUES ($1, 'u1', NOW() + INTERVAL '1 day')`, [hash('s1')])
  await pool.query(`INSERT INTO projects (id, workspace_id, name, created_by) VALUES ('p1', 'w1', 'P', 'u1')`)
  for (const id of ['scan-base', 'scan-head']) {
    await pool.query(
      `INSERT INTO workspace_scans (id, workspace_id, requested_by, source, project_id, status, graph_json, started_at, finished_at)
       VALUES ($1, 'w1', 'u1', 'browser', 'p1', 'succeeded', $2::jsonb, NOW(), NOW())`,
      [id, GRAPH]
    )
  }

  let failNextRetrieve = false
  const stripe: StripeClient = {
    createCustomer: async () => ({ id: 'cus_1' }),
    createCheckoutSession: async () => ({ id: 'cs_1', url: 'https://checkout.stripe.com/x' }),
    createPortalSession: async () => ({ url: 'https://billing.stripe.com/x' }),
    retrieveSubscription: async () => {
      if (failNextRetrieve) {
        failNextRetrieve = false
        throw new Error('stripe unavailable')
      }
      return subscription()
    }
  }
  const app = Fastify({ logger: false })
  registerPlanRoutes(app, db, () => new Date(), config, false)
  registerBillingRoutes(app, db, { config, stripe })
  registerWorkspaceScanRoutes(app, db)

  const auth = { authorization: 'Bearer s1' }
  const sendEvent = (id: string, type: string, object: unknown) => {
    const body = JSON.stringify({ id, type, data: { object } })
    const t = Math.floor(Date.now() / 1000)
    const signature = createHmac('sha256', SECRET).update(`${t}.${body}`).digest('hex')
    return app.inject({
      method: 'POST', url: '/api/billing/stripe/webhook', payload: body,
      headers: { 'content-type': 'application/json', 'stripe-signature': `t=${t},v1=${signature}` }
    })
  }
  return {
    pool, app, applied, sendEvent,
    failNext: () => { failNextRetrieve = true },
    plan: () => app.inject({ method: 'GET', url: '/api/workspaces/w1/plan', headers: auth }),
    diff: () => app.inject({ method: 'GET', url: '/api/workspaces/w1/scans/scan-head/diff?base=scan-base', headers: auth }),
    close: async () => {
      await app.close()
      await pool.end()
      const cleanup = new pg.Client({ connectionString: url })
      await cleanup.connect()
      await cleanup.query(`DROP DATABASE IF EXISTS ${name}`)
      await cleanup.end()
    }
  }
}

suite('migration 019 indexes stripe_webhook_events.processed_at', async () => {
  const h = await harness()
  try {
    assert.ok(h.applied.includes('019_stripe_webhook_events_index'))
    const index = await h.pool.query(`SELECT indexdef FROM pg_indexes WHERE indexname = 'stripe_webhook_events_processed_at_idx'`)
    assert.equal(index.rowCount, 1)
    assert.match(String(index.rows[0].indexdef), /\(processed_at\)/)
  } finally {
    await h.close()
  }
})

suite('billing lifecycle over HTTP: free -> pro via signed webhook -> replay is duplicate -> deleted back to free', async () => {
  const h = await harness()
  try {
    // Free: plan is free and architecture diff is gated.
    assert.equal((await h.plan()).json().plan, 'free')
    const freeDiff = await h.diff()
    assert.equal(freeDiff.statusCode, 403, freeDiff.body)
    assert.equal(freeDiff.json().code, 'PLAN_UPGRADE_REQUIRED')

    // Signed checkout.session.completed upgrades to pro.
    const completed = await h.sendEvent('evt_checkout', 'checkout.session.completed', {
      id: 'cs_1', client_reference_id: 'w1', customer: 'cus_1', subscription: 'sub_1'
    })
    assert.equal(completed.statusCode, 200, completed.body)
    assert.deepEqual(completed.json(), { success: true, received: true, duplicate: false, outcome: 'processed' })
    const proPlan = (await h.plan()).json()
    assert.equal(proPlan.plan, 'pro')
    assert.equal(proPlan.billing.status, 'active')
    assert.equal(proPlan.billing.hasCustomer, true)
    assert.equal((await h.diff()).statusCode, 200)

    // customer.subscription.updated keeps pro; replaying the same event id is a duplicate no-op.
    const updated = await h.sendEvent('evt_updated', 'customer.subscription.updated', subscription())
    assert.equal(updated.json().duplicate, false)
    const replay = await h.sendEvent('evt_updated', 'customer.subscription.updated', subscription({ status: 'canceled' }))
    assert.equal(replay.statusCode, 200)
    assert.deepEqual(replay.json(), { success: true, received: true, duplicate: true, outcome: 'duplicate' })
    assert.equal((await h.plan()).json().plan, 'pro')

    // customer.subscription.deleted downgrades back to free and re-gates diff.
    const deleted = await h.sendEvent('evt_deleted', 'customer.subscription.deleted', subscription({ status: 'canceled' }))
    assert.equal(deleted.statusCode, 200)
    const freeAgain = (await h.plan()).json()
    assert.equal(freeAgain.plan, 'free')
    assert.equal(freeAgain.billing.status, 'canceled')
    const gated = await h.diff()
    assert.equal(gated.statusCode, 403)
    assert.equal(gated.json().code, 'PLAN_UPGRADE_REQUIRED')

    const recorded = await h.pool.query(`SELECT event_id FROM stripe_webhook_events ORDER BY event_id`)
    assert.deepEqual(recorded.rows.map(r => r.event_id), ['evt_checkout', 'evt_deleted', 'evt_updated'])
  } finally {
    await h.close()
  }
})

suite('a webhook that fails mid-processing rolls back so Stripe retry of the same event id succeeds over HTTP', async () => {
  const h = await harness()
  try {
    h.failNext()
    const failed = await h.sendEvent('evt_retry', 'checkout.session.completed', {
      id: 'cs_2', client_reference_id: 'w1', customer: 'cus_1', subscription: 'sub_1'
    })
    assert.equal(failed.statusCode, 500)
    assert.equal((await h.pool.query(`SELECT 1 FROM stripe_webhook_events WHERE event_id = 'evt_retry'`)).rowCount, 0)
    assert.equal((await h.plan()).json().plan, 'free')

    const retried = await h.sendEvent('evt_retry', 'checkout.session.completed', {
      id: 'cs_2', client_reference_id: 'w1', customer: 'cus_1', subscription: 'sub_1'
    })
    assert.equal(retried.statusCode, 200, retried.body)
    assert.deepEqual(retried.json(), { success: true, received: true, duplicate: false, outcome: 'processed' })
    assert.equal((await h.plan()).json().plan, 'pro')
  } finally {
    await h.close()
  }
})
