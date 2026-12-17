import assert from 'node:assert/strict'
import test from 'node:test'
import pg from 'pg'
import { applyMigrations } from './migrations.js'
import { billingConfigFromEnv } from '../config/billing.js'
import { processStripeEvent } from '../services/billing-sync.js'
import type { WorkspaceDatabase, WorkspaceQuery } from './types.js'

/**
 * Real-PostgreSQL checks for migration 017, webhook idempotency and workspace billing sync.
 * Runs when PG_SCAN_QUEUE_TEST_URL is set; skipped otherwise.
 */
const url = process.env.PG_SCAN_QUEUE_TEST_URL
const suite = url ? test : test.skip

const config = billingConfigFromEnv({
  STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_WEBHOOK_SECRET: 'whsec_x',
  STRIPE_PRICE_PRO_MONTHLY: 'price_pro_m', STRIPE_PRICE_PRO_ANNUAL: 'price_pro_y',
  STRIPE_PRICE_TEAM_MONTHLY: 'price_team_m', STRIPE_PRICE_TEAM_ANNUAL: 'price_team_y'
})

interface Harness { pool: pg.Pool; db: WorkspaceDatabase; close: () => Promise<void> }

async function harness(): Promise<Harness> {
  const admin = new pg.Client({ connectionString: url })
  await admin.connect()
  const name = `billing_test_${process.pid}_${Math.random().toString(36).slice(2, 8)}`
  await admin.query(`CREATE DATABASE ${name}`)
  await admin.end()
  const target = new URL(url!)
  target.pathname = `/${name}`
  const pool = new pg.Pool({ connectionString: target.toString(), max: 16 })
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
  await applyMigrations(query, transaction)
  await pool.query(`INSERT INTO users (id, full_name, email, company, password, verified) VALUES ('u1', 'U', 'u1@example.test', 'C', 'x', true)`)
  await pool.query(`INSERT INTO workspaces (id, name, created_by) VALUES ('w1', 'W', 'u1'), ('w2', 'W2', 'u1')`)
  return {
    pool, db: { query, transaction },
    close: async () => {
      await pool.end()
      const cleanup = new pg.Client({ connectionString: url })
      await cleanup.connect()
      await cleanup.query(`DROP DATABASE IF EXISTS ${name}`)
      await cleanup.end()
    }
  }
}

const subscription = (overrides: Record<string, unknown> = {}, price = 'price_pro_m', quantity = 1) => ({
  id: 'sub_1', customer: 'cus_1', status: 'active', current_period_end: 1_800_000_000,
  metadata: { workspace_id: 'w1' },
  items: { data: [{ quantity, price: { id: price, recurring: { interval: price.endsWith('_y') ? 'year' : 'month' } } }] },
  ...overrides
})
const event = (id: string, type: string, object: unknown) => ({ id, type, data: { object } })

const billingRow = async (h: Harness, id = 'w1') => (await h.pool.query(
  `SELECT plan, stripe_customer_id, stripe_subscription_id, stripe_price_id, billing_status, billing_interval, seat_limit, current_period_end
   FROM workspaces WHERE id = $1`, [id]
)).rows[0]

suite('migration 017: billing columns default to NULL, constraints and idempotency table exist', async () => {
  const h = await harness()
  try {
    assert.equal((await h.pool.query(`SELECT 1 FROM schema_migrations WHERE version = '017_workspace_billing'`)).rowCount, 1)
    assert.deepEqual(await billingRow(h), {
      plan: 'free', stripe_customer_id: null, stripe_subscription_id: null, stripe_price_id: null,
      billing_status: null, billing_interval: null, seat_limit: null, current_period_end: null
    })
    await assert.rejects(h.pool.query(`UPDATE workspaces SET billing_interval = 'week' WHERE id = 'w1'`), /billing_interval_check/)
    await assert.rejects(h.pool.query(`UPDATE workspaces SET seat_limit = 0 WHERE id = 'w1'`), /seat_limit_check/)
    await h.pool.query(`UPDATE workspaces SET stripe_customer_id = 'cus_same' WHERE id = 'w1'`)
    await assert.rejects(h.pool.query(`UPDATE workspaces SET stripe_customer_id = 'cus_same' WHERE id = 'w2'`), /duplicate key/)
    assert.deepEqual(await applyMigrations(h.db.query, h.db.transaction), [])
  } finally {
    await h.close()
  }
})

suite('webhook events: workspace sync through the lifecycle, idempotent replays', async () => {
  const h = await harness()
  try {
    const stripe = { retrieveSubscription: async () => subscription({}, 'price_team_m', 5) } as never
    assert.equal(await processStripeEvent(h.db, config, stripe, event('evt_1', 'checkout.session.completed', {
      id: 'cs_1', client_reference_id: 'w1', customer: 'cus_1', subscription: 'sub_1'
    })), 'processed')
    let row = await billingRow(h)
    assert.equal(row.plan, 'team')
    assert.equal(row.seat_limit, 5)
    assert.equal(row.stripe_customer_id, 'cus_1')
    assert.equal(row.stripe_subscription_id, 'sub_1')
    assert.equal(row.billing_interval, 'month')
    assert.equal(new Date(row.current_period_end).toISOString(), new Date(1_800_000_000 * 1000).toISOString())

    assert.equal(await processStripeEvent(h.db, config, null, event('evt_2', 'customer.subscription.updated', subscription({}, 'price_pro_y'))), 'processed')
    row = await billingRow(h)
    assert.equal(row.plan, 'pro')
    assert.equal(row.billing_interval, 'year')
    assert.equal(row.seat_limit, 1)

    // Replay changes nothing.
    assert.equal(await processStripeEvent(h.db, config, null, event('evt_2', 'customer.subscription.updated', subscription({}, 'price_team_y', 9))), 'duplicate')
    assert.equal((await billingRow(h)).plan, 'pro')

    assert.equal(await processStripeEvent(h.db, config, null, event('evt_3', 'invoice.payment_failed', {
      customer: 'cus_1', parent: { subscription_details: { subscription: 'sub_1' } }
    })), 'processed')
    row = await billingRow(h)
    assert.equal(row.billing_status, 'past_due')
    assert.equal(row.plan, 'pro')

    assert.equal(await processStripeEvent(h.db, config, null, event('evt_4', 'customer.subscription.deleted', subscription({ status: 'canceled' }))), 'processed')
    row = await billingRow(h)
    assert.equal(row.plan, 'free')
    assert.equal(row.stripe_subscription_id, null)
    assert.equal(row.billing_status, 'canceled')
    assert.equal(row.stripe_customer_id, 'cus_1')
    assert.equal((await h.pool.query('SELECT COUNT(*)::int AS n FROM stripe_webhook_events')).rows[0].n, 4)
    // Other workspaces are untouched.
    assert.equal((await billingRow(h, 'w2')).plan, 'free')
  } finally {
    await h.close()
  }
})

suite('webhook events: concurrent deliveries of one event are applied once', async () => {
  const h = await harness()
  try {
    const outcomes = await Promise.all(Array.from({ length: 8 }, () =>
      processStripeEvent(h.db, config, null, event('evt_race', 'customer.subscription.created', subscription({}, 'price_team_m', 2)))))
    assert.equal(outcomes.filter(o => o === 'processed').length, 1)
    assert.equal(outcomes.filter(o => o === 'duplicate').length, 7)
    assert.equal((await billingRow(h)).seat_limit, 2)
  } finally {
    await h.close()
  }
})

suite('webhook events: a failed apply rolls back the event record so Stripe can retry', async () => {
  const h = await harness()
  try {
    const failing = { retrieveSubscription: async () => { throw new Error('stripe down') } } as never
    await assert.rejects(processStripeEvent(h.db, config, failing, event('evt_retry', 'checkout.session.completed', {
      client_reference_id: 'w1', customer: 'cus_1', subscription: 'sub_1'
    })))
    assert.equal((await h.pool.query(`SELECT 1 FROM stripe_webhook_events WHERE event_id = 'evt_retry'`)).rowCount, 0)
    const stripe = { retrieveSubscription: async () => subscription() } as never
    assert.equal(await processStripeEvent(h.db, config, stripe, event('evt_retry', 'checkout.session.completed', {
      client_reference_id: 'w1', customer: 'cus_1', subscription: 'sub_1'
    })), 'processed')
    assert.equal((await billingRow(h)).plan, 'pro')
  } finally {
    await h.close()
  }
})
