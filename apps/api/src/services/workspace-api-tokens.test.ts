import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { apiTokenStatus, bearerApiToken, generateApiToken, isApiTokenFormat, parseApiTokenInput, toApiTokenSummary } from './workspace-api-tokens.js'

test('generateApiToken returns atm_ tokens with a 12-char prefix and SHA-256 hash', () => {
  const { token, tokenPrefix, tokenHash } = generateApiToken()
  assert.match(token, /^atm_[A-Za-z0-9_-]{43}$/)
  assert.equal(tokenPrefix, token.slice(0, 12))
  assert.equal(tokenHash, createHash('sha256').update(token).digest('hex'))
  assert.ok(isApiTokenFormat(token))
  assert.notEqual(generateApiToken().token, token)
  for (const bad of ['atm_short', `xtm_${token.slice(4)}`, `${token}x`, 5]) assert.equal(isApiTokenFormat(bad), false)
  assert.equal(bearerApiToken(`Bearer ${token}`), token)
  assert.equal(bearerApiToken('Bearer session-token'), null)
  assert.equal(bearerApiToken(undefined), null)
})

test('parseApiTokenInput validates label, expiresInDays and scopes', () => {
  assert.deepEqual(parseApiTokenInput({ label: ' CI ' }), { ok: true, label: 'CI', expiresInDays: null, scopes: ['scans:read'] })
  assert.deepEqual(parseApiTokenInput({ label: 'CI', expiresInDays: 90, scopes: ['scans:write', 'scans:read', 'scans:read'] }),
    { ok: true, label: 'CI', expiresInDays: 90, scopes: ['scans:read', 'scans:write'] })
  for (const bad of [null, [], {}, { label: '  ' }, { label: 'x'.repeat(121) }, { label: 'CI', expiresInDays: 7 }, { label: 'CI', expiresInDays: '30' },
    { label: 'CI', scopes: [] }, { label: 'CI', scopes: ['admin'] }, { label: 'CI', scopes: 'scans:read' }]) {
    assert.equal(parseApiTokenInput(bad).ok, false, JSON.stringify(bad))
  }
})

test('status derivation and summary never include the hash', () => {
  const now = new Date('2026-12-22T00:00:00Z')
  assert.equal(apiTokenStatus({}, now), 'active')
  assert.equal(apiTokenStatus({ expires_at: '2026-12-23T00:00:00Z' }, now), 'active')
  assert.equal(apiTokenStatus({ expires_at: '2026-12-21T00:00:00Z' }, now), 'expired')
  assert.equal(apiTokenStatus({ revoked_at: new Date(), expires_at: '2026-12-21T00:00:00Z' }, now), 'revoked')
  const summary = toApiTokenSummary({ id: 't', label: 'CI', token_prefix: 'atm_abcdefgh', token_hash: 'secret', scopes: ['scans:read'], created_at: now }, now)
  assert.ok(!('tokenHash' in summary) && !JSON.stringify(summary).includes('secret'))
})
