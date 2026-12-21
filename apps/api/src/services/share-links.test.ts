import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { generateShareToken, hashShareToken, isShareTokenFormat, parseShareLinkInput, toShareLinkSummary, toSharedScan } from './share-links.js'

test('tokens are 43-char base64url, unique, and hashed with SHA-256 hex', () => {
  const a = generateShareToken()
  const b = generateShareToken()
  assert.match(a, /^[A-Za-z0-9_-]{43}$/)
  assert.notEqual(a, b)
  assert.equal(hashShareToken(a), createHash('sha256').update(a).digest('hex'))
  assert.ok(isShareTokenFormat(a))
  for (const bad of ['', 'short', `${a}x`, `${a.slice(0, 42)}!`, 42, null]) assert.equal(isShareTokenFormat(bad), false)
})

test('parseShareLinkInput validates label and expiresInDays', () => {
  assert.deepEqual(parseShareLinkInput(undefined), { ok: true, label: null, expiresInDays: null })
  assert.deepEqual(parseShareLinkInput({ label: '  Demo  ', expiresInDays: 7 }), { ok: true, label: 'Demo', expiresInDays: 7 })
  assert.deepEqual(parseShareLinkInput({ label: '   ' }), { ok: true, label: null, expiresInDays: null })
  assert.equal(parseShareLinkInput({ label: 'x'.repeat(120) }).ok, true)
  for (const bad of [{ label: 'x'.repeat(121) }, { label: 5 }, { expiresInDays: 0 }, { expiresInDays: 91 }, { expiresInDays: 1.5 }, { expiresInDays: '7' }, [], 'x']) {
    assert.equal(parseShareLinkInput(bad).ok, false, JSON.stringify(bad))
  }
})

test('projections never carry tokens, hashes, emails or workspace ids', () => {
  const row = {
    id: 'l1', label: null, expires_at: null, revoked_at: null, created_at: new Date('2026-12-21T00:00:00Z'), created_by: 'u1',
    token_hash: 'h', email: 'e@x.test', workspace_id: 'w1', scan_id: 's1', scan_created_at: '2026-12-20T00:00:00.000Z',
    project_name: 'P', graph_json: { nodes: [] }, report_json: null
  }
  assert.deepEqual(Object.keys(toShareLinkSummary(row)).sort(), ['createdAt', 'createdBy', 'expiresAt', 'id', 'label', 'lastAccessedAt', 'revokedAt', 'viewCount'])
  const shared = toSharedScan(row)
  assert.deepEqual(shared, {
    success: true, scan: { id: 's1', createdAt: '2026-12-20T00:00:00.000Z', label: null, projectName: 'P' },
    graph: { nodes: [] }, report: null
  })
})

test('toShareLinkSummary maps view stats with safe defaults', () => {
  const base = { id: 'l1', created_at: '2026-12-21T00:00:00.000Z' }
  assert.deepEqual([toShareLinkSummary(base).viewCount, toShareLinkSummary(base).lastAccessedAt], [0, null])
  const seen = toShareLinkSummary({ ...base, view_count: 3, last_accessed_at: new Date('2026-12-21T10:00:00Z') })
  assert.deepEqual([seen.viewCount, seen.lastAccessedAt], [3, '2026-12-21T10:00:00.000Z'])
})
