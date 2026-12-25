import assert from 'node:assert/strict'
import test from 'node:test'
import { hasBlockingStripeSubscription } from './workspace-delete-guard.js'

test('hasBlockingStripeSubscription blocks live/billable subscriptions only', () => {
  for (const status of ['active', 'trialing', 'past_due', 'unpaid', 'paused', 'incomplete', 'ACTIVE']) {
    assert.equal(hasBlockingStripeSubscription({ stripe_subscription_id: 'sub_1', billing_status: status }), true, status)
  }
  for (const status of ['canceled', 'incomplete_expired', null, undefined, 'unknown']) {
    assert.equal(hasBlockingStripeSubscription({ stripe_subscription_id: 'sub_1', billing_status: status }), false, String(status))
  }
  for (const id of [null, undefined, '', '  ']) {
    assert.equal(hasBlockingStripeSubscription({ stripe_subscription_id: id, billing_status: 'active' }), false, String(id))
  }
})
