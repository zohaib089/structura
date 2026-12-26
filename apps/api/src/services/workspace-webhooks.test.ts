import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import test from 'node:test'
import {
  checkWebhookUrl,
  decryptWebhookSecret,
  dispatchWorkspaceWebhooks,
  driftCountOf,
  encryptWebhookSecret,
  generateWebhookSecret,
  isBlockedIp,
  signWebhookBody
} from './workspace-webhooks.js'

test('SSRF guard rejects private, loopback, metadata, mapped and non-https targets', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1',
    '0.0.0.0', '224.0.0.1', '255.255.255.255', '::1', '::', 'fc00::1', 'fd12::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1']) {
    assert.equal(isBlockedIp(ip), true, ip)
  }
  for (const ip of ['8.8.8.8', '1.1.1.1', '2606:4700::1111', '::ffff:8.8.8.8']) assert.equal(isBlockedIp(ip), false, ip)
  for (const url of ['http://example.com/h', 'file:///etc/passwd', 'https://user:pw@example.com/', 'not a url', '',
    'https://localhost/h', 'https://a.localhost/', 'https://printer.local/', 'https://svc.internal/', 'https://metadata.google.internal/',
    'https://127.0.0.1/', 'https://[::1]/', 'https://[::ffff:192.168.0.1]/', 'https://169.254.169.254/latest', `https://example.com/${'a'.repeat(2100)}`]) {
    assert.equal(checkWebhookUrl(url).ok, false, url)
  }
  assert.equal(checkWebhookUrl('https://hooks.example.com/atlasmith').ok, true)
})

test('AES-256-GCM round trip and secret generation', () => {
  const g = generateWebhookSecret()
  assert.match(g.secret, /^whsec_[A-Za-z0-9_-]{43}$/)
  assert.equal(g.secretPrefix, g.secret.slice(0, 12))
  assert.ok(!g.secretCiphertext.includes(g.secret))
  assert.equal(decryptWebhookSecret(g.secretCiphertext), g.secret)
  assert.notEqual(encryptWebhookSecret(g.secret), g.secretCiphertext)
  assert.throws(() => decryptWebhookSecret(g.secretCiphertext.slice(0, -2) + 'AA'))
})

test('signature is HMAC-SHA256 of the raw body', () => {
  const body = '{"a":1}'
  assert.equal(signWebhookBody('whsec_x', body), `sha256=${createHmac('sha256', 'whsec_x').update(body).digest('hex')}`)
  assert.equal(driftCountOf({ architecture: { summary: { violations: 2 } } }), 2)
  assert.equal(driftCountOf({}), 0)
})

test('dispatcher never throws when queries or deliveries fail', async () => {
  await dispatchWorkspaceWebhooks(async () => { throw new Error('db down') }, 'w', 'scan.completed', {})
  const query = async (text: string) => text.startsWith('SELECT')
    ? { rows: [{ id: 'h1', url: 'https://hooks.example.com/x', secret_ciphertext: 'bad' }], rowCount: 1 }
    : { rows: [], rowCount: 0 }
  await dispatchWorkspaceWebhooks(query, 'w', 'scan.completed', {}, {
    dnsLookup: async () => [{ address: '8.8.8.8' }],
    fetchImpl: (async () => { throw new Error('network') }) as typeof fetch
  })
})
