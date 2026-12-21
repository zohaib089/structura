import assert from 'node:assert/strict'
import test from 'node:test'
import type { WorkspaceDatabase, WorkspaceQuery } from '../db/types.js'
import { isDigestDue, runDueWeeklyDigests, type DigestMailer } from './weekly-digest-runner.js'

// Monday 2026-12-21 09:30 UTC
const NOW = new Date('2026-12-21T09:30:00.000Z')
const settings = (over: Partial<Parameters<typeof isDigestDue>[0]> = {}) => ({ enabled: true, dayOfWeek: 1, hourUtc: 9, lastSentAt: null, ...over })

test('isDigestDue matches the UTC day and hour only', () => {
  assert.equal(isDigestDue(settings(), NOW), true)
  assert.equal(isDigestDue(settings({ dayOfWeek: 2 }), NOW), false)
  assert.equal(isDigestDue(settings({ hourUtc: 10 }), NOW), false)
  assert.equal(isDigestDue(settings({ enabled: false }), NOW), false)
  // 09:30 UTC is 10:30 in UTC+1 but still hour 9 UTC.
  assert.equal(isDigestDue(settings(), new Date('2026-12-21T10:30:00+01:00')), true)
})

test('isDigestDue applies the 6-day idempotency guard', () => {
  const day = 24 * 60 * 60 * 1000
  assert.equal(isDigestDue(settings({ lastSentAt: new Date(NOW.getTime() - 60_000) }), NOW), false)
  assert.equal(isDigestDue(settings({ lastSentAt: new Date(NOW.getTime() - 5 * day) }), NOW), false)
  assert.equal(isDigestDue(settings({ lastSentAt: new Date(NOW.getTime() - 6 * day) }), NOW), true)
  assert.equal(isDigestDue(settings({ lastSentAt: new Date(NOW.getTime() - 7 * day) }), NOW), true)
})

/** Minimal fake: one due workspace with one verified owner and no projects; records UPDATEs. */
function fakeDb() {
  const updates: unknown[][] = []
  const q: WorkspaceQuery = async (text, params = []) => {
    if (text.includes('FOR UPDATE OF s SKIP LOCKED')) return { rows: [{ workspace_id: 'w1', name: 'W' }], rowCount: 1 }
    if (text.includes('FROM workspace_digest_settings WHERE')) return { rows: [{ workspace_id: 'w1' }], rowCount: 1 }
    if (text.includes('SELECT DISTINCT u.email')) return { rows: [{ email: 'owner@example.test' }], rowCount: 1 }
    if (text.startsWith('UPDATE workspace_digest_settings')) updates.push(params)
    return { rows: [], rowCount: 0 }
  }
  const db: WorkspaceDatabase = { query: q, transaction: async op => op(q) }
  return { db, updates }
}

test('unconfigured mailer is a logged no-op that never marks last_sent_at', async () => {
  const { db, updates } = fakeDb()
  const logs: Array<Record<string, unknown>> = []
  let sends = 0
  const mailer: DigestMailer = { configured: false, send: async () => { sends++ } }
  const summary = await runDueWeeklyDigests({ db, mailer, now: NOW, logger: { info: () => {}, warn: f => logs.push(f) } })
  assert.deepEqual(summary, { evaluated: 1, sentWorkspaces: 0, sentEmails: 0, skippedUnconfigured: 1, failedWorkspaces: 0 })
  assert.equal(sends, 0)
  assert.equal(updates.length, 0)
  assert.ok(!JSON.stringify(logs).includes('@'))
})

test('a delivery failure does not advance last_sent_at; success does', async () => {
  const failing = fakeDb()
  const failed = await runDueWeeklyDigests({
    db: failing.db, now: NOW, mailer: { configured: true, send: async () => { throw new Error('smtp down') } }
  })
  assert.equal(failed.failedWorkspaces, 1)
  assert.equal(failing.updates.length, 0)

  const ok = fakeDb()
  const sent: string[] = []
  const summary = await runDueWeeklyDigests({ db: ok.db, now: NOW, mailer: { configured: true, send: async to => { sent.push(to) } } })
  assert.deepEqual(summary, { evaluated: 1, sentWorkspaces: 1, sentEmails: 1, skippedUnconfigured: 0, failedWorkspaces: 0 })
  assert.deepEqual(sent, ['owner@example.test'])
  assert.deepEqual(ok.updates, [[NOW.toISOString(), 'w1']])
})
