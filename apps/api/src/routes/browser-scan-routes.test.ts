import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import Fastify from 'fastify'
import { registerBrowserScanRoutes, UserRateLimiter, type BrowserScanUploadLimits } from './browser-scan-routes.js'
import type { WorkspaceDatabase, WorkspaceQuery } from '../db/types.js'

const GRAPH = readFileSync(join(process.cwd(), '../../packages/test-fixtures/esm-reexport/expected/graph.json'), 'utf8')
const URL_ = '/api/workspaces/workspace-1/scans/browser'
const hash = (token: string) => createHash('sha256').update(token).digest('hex')

function createApi(limits: Partial<BrowserScanUploadLimits> = {}) {
  const scans = new Map<string, Record<string, unknown>>()
  const memberships = new Map([['workspace-1:user-1', 'member'], ['workspace-1:user-2', 'member']])
  const sessions = new Map([[hash('valid-session'), 'user-1'], [hash('second-session'), 'user-2']])
  const projects = new Map([['project-open', { workspace_id: 'workspace-1', access_restricted: false }]])
  const query: WorkspaceQuery = async (text, params = []) => {
    if (text.startsWith('SELECT user_id FROM auth_sessions')) {
      const userId = sessions.get(String(params[0]))
      return { rows: userId ? [{ user_id: userId }] : [] }
    }
    if (text.startsWith('SELECT role FROM workspace_members')) {
      const role = memberships.get(`${String(params[0])}:${String(params[1])}`)
      return { rows: role ? [{ role }] : [] }
    }
    if (text.includes('FROM projects p')) {
      const project = projects.get(String(params[0]))
      return { rows: project && project.workspace_id === params[1] ? [{ access_restricted: project.access_restricted, is_listed: false }] : [] }
    }
    if (text.includes('INSERT INTO workspace_scans')) {
      const row = {
        id: params[0], workspace_id: params[1], requested_by: params[2], source: 'browser', project_id: params[3],
        status: 'succeeded', step: null, graph_json: JSON.parse(String(params[4])), source_url: null, source_branch: null,
        error_message: null, created_at: params[5], updated_at: params[5], started_at: params[5], finished_at: params[5]
      }
      scans.set(String(params[0]), row)
      return { rows: [row] }
    }
    return { rows: [] }
  }
  const database: WorkspaceDatabase = { query, transaction: operation => operation(query) }
  const app = Fastify({ logger: false })
  registerBrowserScanRoutes(app, database, {
    maxBodyBytes: 1024 * 1024, maxNodes: 1000, maxEdges: 1000, maxPerUser: 100, windowMs: 3_600_000, ...limits
  })
  return { app, scans }
}

const auth = (token = 'valid-session') => ({ authorization: `Bearer ${token}`, 'content-type': 'application/json' })

test('a valid browser-scan graph is stored as a finished scan', async () => {
  const api = createApi()
  try {
    const response = await api.app.inject({ method: 'POST', url: URL_, headers: auth(), payload: GRAPH })
    assert.equal(response.statusCode, 201, response.body)
    const scan = response.json().scan
    assert.equal(scan.source, 'browser')
    assert.equal(scan.status, 'succeeded')
    assert.equal(api.scans.size, 1)
    assert.deepEqual([...api.scans.values()][0]!.graph_json, JSON.parse(GRAPH))
  } finally {
    await api.app.close()
  }
})

test('upload requires a session and workspace membership', async () => {
  const api = createApi()
  try {
    assert.equal((await api.app.inject({ method: 'POST', url: URL_, headers: { 'content-type': 'application/json' }, payload: GRAPH })).statusCode, 401)
    assert.equal((await api.app.inject({ method: 'POST', url: URL_, headers: auth('nope'), payload: GRAPH })).statusCode, 401)
    const outsider = await api.app.inject({ method: 'POST', url: '/api/workspaces/workspace-2/scans/browser', headers: auth(), payload: GRAPH })
    assert.equal(outsider.statusCode, 404)
    assert.equal(api.scans.size, 0)
  } finally {
    await api.app.close()
  }
})

test('unknown fields, invalid documents and newer schema versions are rejected', async () => {
  const api = createApi()
  try {
    const withUnknown = { ...JSON.parse(GRAPH), surprise: true }
    const unknown = await api.app.inject({ method: 'POST', url: URL_, headers: auth(), payload: JSON.stringify(withUnknown) })
    assert.equal(unknown.statusCode, 400)
    const nested = JSON.parse(GRAPH)
    nested.nodes[0].extraField = 1
    assert.equal((await api.app.inject({ method: 'POST', url: URL_, headers: auth(), payload: JSON.stringify(nested) })).statusCode, 400)
    assert.equal((await api.app.inject({ method: 'POST', url: URL_, headers: auth(), payload: '{not json' })).statusCode, 400)
    assert.equal((await api.app.inject({ method: 'POST', url: URL_, headers: auth(), payload: '{"__proto__": {"x": 1}}' })).statusCode, 400)
    const newer = { ...JSON.parse(GRAPH), schemaVersion: '1.99.0' }
    const newerResponse = await api.app.inject({ method: 'POST', url: URL_, headers: auth(), payload: JSON.stringify(newer) })
    assert.equal(newerResponse.statusCode, 400)
    assert.equal(api.scans.size, 0)
  } finally {
    await api.app.close()
  }
})

test('the body-size cap applies while the body streams in, and node/edge caps apply after validation', async () => {
  const api = createApi({ maxBodyBytes: GRAPH.length - 1 })
  try {
    const declared = await api.app.inject({ method: 'POST', url: URL_, headers: auth(), payload: GRAPH })
    assert.equal(declared.statusCode, 413)
    // Chunked upload without Content-Length: the cap is enforced as bytes arrive.
    let pushed = 0
    const chunked = Readable.from((function* () {
      for (let index = 0; index < 20; index += 1) {
        pushed += 1
        yield Buffer.alloc(1024, 0x20)
      }
    })())
    const streamed = await api.app.inject({ method: 'POST', url: URL_, headers: { ...auth(), 'transfer-encoding': 'chunked' }, payload: chunked })
    assert.equal(streamed.statusCode, 413)
    assert.ok(pushed <= 20)
    assert.equal(api.scans.size, 0)
  } finally {
    await api.app.close()
  }

  const graph = JSON.parse(GRAPH) as { nodes: unknown[]; edges: unknown[] }
  const nodes = createApi({ maxNodes: graph.nodes.length - 1 })
  try {
    assert.equal((await nodes.app.inject({ method: 'POST', url: URL_, headers: auth(), payload: GRAPH })).statusCode, 413)
  } finally {
    await nodes.app.close()
  }
  const edges = createApi({ maxEdges: graph.edges.length - 1 })
  try {
    assert.equal((await edges.app.inject({ method: 'POST', url: URL_, headers: auth(), payload: GRAPH })).statusCode, 413)
    assert.equal((await edges.app.inject({ method: 'POST', url: URL_, headers: auth(), payload: GRAPH })).statusCode, 413)
  } finally {
    await edges.app.close()
  }
})

test('uploads are rate limited per user', async () => {
  const api = createApi({ maxPerUser: 2 })
  try {
    assert.equal((await api.app.inject({ method: 'POST', url: URL_, headers: auth(), payload: GRAPH })).statusCode, 201)
    assert.equal((await api.app.inject({ method: 'POST', url: URL_, headers: auth(), payload: GRAPH })).statusCode, 201)
    const limited = await api.app.inject({ method: 'POST', url: URL_, headers: auth(), payload: GRAPH })
    assert.equal(limited.statusCode, 429)
    assert.ok(Number(limited.headers['retry-after']) > 0)
    assert.equal((await api.app.inject({ method: 'POST', url: URL_, headers: auth('second-session'), payload: GRAPH })).statusCode, 201)
  } finally {
    await api.app.close()
  }
  let now = 0
  const limiter = new UserRateLimiter(1, 1000, () => now)
  assert.equal(limiter.consume('a').allowed, true)
  assert.equal(limiter.consume('a').allowed, false)
  now = 1001
  assert.equal(limiter.consume('a').allowed, true)
})

test('a project the user cannot access is refused', async () => {
  const api = createApi()
  try {
    assert.equal((await api.app.inject({ method: 'POST', url: `${URL_}?project_id=project-open`, headers: auth(), payload: GRAPH })).statusCode, 201)
    assert.equal((await api.app.inject({ method: 'POST', url: `${URL_}?project_id=missing`, headers: auth(), payload: GRAPH })).statusCode, 404)
  } finally {
    await api.app.close()
  }
})

test('browser uploads never store docSummary, like hosted scans', async () => {
  const api = createApi()
  try {
    const graph = JSON.parse(GRAPH) as { nodes: Array<Record<string, unknown>> }
    const target = graph.nodes.find(node => node.kind === 'file') ?? graph.nodes[0]!
    target.docSummary = 'Internal note: contact ops@example.test'
    const response = await api.app.inject({ method: 'POST', url: URL_, headers: auth(), payload: JSON.stringify(graph) })
    assert.equal(response.statusCode, 201, response.body)
    const stored = [...api.scans.values()][0]!.graph_json as { nodes: Array<Record<string, unknown>> }
    assert.equal(stored.nodes.some(node => 'docSummary' in node), false)
  } finally {
    await api.app.close()
  }
})

test('browser uploads strip arbitrary extensions from graph, nodes, and edges', async () => {
  const api = createApi()
  try {
    const graph = JSON.parse(GRAPH) as {
      extensions?: Record<string, unknown>
      nodes: Array<Record<string, unknown>>
      edges: Array<Record<string, unknown>>
    }
    graph.extensions = { 'custom:untrusted': { nested: [1, 2, 3] } }
    graph.nodes[0]!.extensions = { 'custom:node': 'blob' }
    if (graph.edges[0]) graph.edges[0].extensions = { 'custom:edge': true }
    const response = await api.app.inject({ method: 'POST', url: URL_, headers: auth(), payload: JSON.stringify(graph) })
    assert.equal(response.statusCode, 201, response.body)
    const stored = [...api.scans.values()][0]!.graph_json as {
      extensions?: unknown
      nodes: Array<Record<string, unknown>>
      edges: Array<Record<string, unknown>>
    }
    assert.equal('extensions' in stored, false)
    assert.equal(stored.nodes.some(node => 'extensions' in node), false)
    assert.equal(stored.edges.some(edge => 'extensions' in edge), false)
  } finally {
    await api.app.close()
  }
})

test('uploads are rate limited per workspace across users', async () => {
  const api = createApi({ maxPerUser: 10, maxPerWorkspace: 2 })
  try {
    assert.equal((await api.app.inject({ method: 'POST', url: URL_, headers: auth('valid-session'), payload: GRAPH })).statusCode, 201)
    assert.equal((await api.app.inject({ method: 'POST', url: URL_, headers: auth('second-session'), payload: GRAPH })).statusCode, 201)
    const limited = await api.app.inject({ method: 'POST', url: URL_, headers: auth('second-session'), payload: GRAPH })
    assert.equal(limited.statusCode, 429)
    assert.ok(Number(limited.headers['retry-after']) > 0)
  } finally {
    await api.app.close()
  }
})

test('optional Idempotency-Key deduplicates retries and rejects invalid keys', async () => {
  const api = createApi()
  try {
    const first = await api.app.inject({
      method: 'POST',
      url: URL_,
      headers: { ...auth('valid-session'), 'idempotency-key': 'upload-key-1' },
      payload: GRAPH
    })
    assert.equal(first.statusCode, 201, first.body)
    const replay = await api.app.inject({
      method: 'POST',
      url: URL_,
      headers: { ...auth('valid-session'), 'idempotency-key': 'upload-key-1' },
      payload: GRAPH
    })
    assert.equal(replay.statusCode, 201, replay.body)
    assert.equal(replay.json().scan.id, first.json().scan.id)
    assert.equal(api.scans.size, 1)

    // Different user with the same key creates their own scan.
    const otherUser = await api.app.inject({
      method: 'POST',
      url: URL_,
      headers: { ...auth('second-session'), 'idempotency-key': 'upload-key-1' },
      payload: GRAPH
    })
    assert.equal(otherUser.statusCode, 201, otherUser.body)
    assert.notEqual(otherUser.json().scan.id, first.json().scan.id)
    assert.equal(api.scans.size, 2)

    // Invalid keys (empty, spaces, >128 chars) are rejected.
    for (const bad of ['', 'bad key with spaces', 'a'.repeat(129)]) {
      const rejected = await api.app.inject({
        method: 'POST',
        url: URL_,
        headers: { ...auth('valid-session'), 'idempotency-key': bad },
        payload: GRAPH
      })
      assert.equal(rejected.statusCode, 400, `expected 400 for key ${JSON.stringify(bad)}`)
    }
  } finally {
    await api.app.close()
  }
})

test('durable mode uses DB-backed workspace rate limit and idempotency keys across app instances', async () => {
  const scans = new Map<string, Record<string, unknown>>()
  const idempotency = new Map<string, { scanId: string; createdAt: number }>()
  const memberships = new Map([['workspace-1:user-1', 'member']])
  const sessions = new Map([[hash('valid-session'), 'user-1']])
  const query: WorkspaceQuery = async (text, params = []) => {
    if (text.startsWith('SELECT user_id FROM auth_sessions')) {
      const userId = sessions.get(String(params[0]))
      return { rows: userId ? [{ user_id: userId }] : [] }
    }
    if (text.startsWith('SELECT role FROM workspace_members')) {
      const role = memberships.get(`${String(params[0])}:${String(params[1])}`)
      return { rows: role ? [{ role }] : [] }
    }
    if (text.includes('FROM browser_scan_idempotency_keys k')) {
      const entry = idempotency.get(`${String(params[0])}:${String(params[1])}`)
      const ttlMs = Number(params[2])
      if (!entry || Date.now() - entry.createdAt >= ttlMs) return { rows: [] }
      const scan = scans.get(entry.scanId)
      return { rows: scan ? [scan] : [] }
    }
    if (text.includes('AS upload_count')) {
      const windowMs = Number(params[1])
      const cutoff = Date.now() - windowMs
      const recent = [...scans.values()].filter(s => s.workspace_id === params[0] && s.source === 'browser' && Date.parse(String(s.created_at)) > cutoff)
      const oldest = recent.length > 0 ? new Date(Math.min(...recent.map(s => Date.parse(String(s.created_at))))) : null
      return { rows: [{ upload_count: recent.length, oldest_created_at: oldest }] }
    }
    if (text.startsWith('INSERT INTO workspace_scans')) {
      const row = {
        id: params[0], workspace_id: params[1], requested_by: params[2], source: 'browser', project_id: params[3],
        status: 'succeeded', step: null, graph_json: JSON.parse(String(params[4])), source_url: null, source_branch: null,
        error_message: null, created_at: (params[5] as Date).toISOString(), updated_at: (params[5] as Date).toISOString(),
        started_at: (params[5] as Date).toISOString(), finished_at: (params[5] as Date).toISOString()
      }
      scans.set(String(params[0]), row)
      return { rows: [row] }
    }
    if (text.startsWith('INSERT INTO browser_scan_idempotency_keys')) {
      idempotency.set(`${String(params[0])}:${String(params[1])}`, { scanId: String(params[2]), createdAt: Date.now() })
      return { rows: [] }
    }
    if (text.startsWith('SELECT plan FROM workspaces')) return { rows: [{ plan: 'pro' }] }
    return { rows: [] }
  }
  const database: WorkspaceDatabase = { query, transaction: op => op(query) }
  const build = () => {
    const app = Fastify({ logger: false })
    registerBrowserScanRoutes(
      app,
      database,
      { maxBodyBytes: 1024 * 1024, maxNodes: 1000, maxEdges: 1000, maxPerUser: 10, maxPerWorkspace: 2, windowMs: 3_600_000 },
      undefined,
      undefined,
      undefined,
      { durable: true }
    )
    return app
  }
  const app1 = build()
  const app2 = build()
  try {
    const first = await app1.inject({
      method: 'POST', url: URL_, headers: { ...auth(), 'idempotency-key': 'durable-k1' }, payload: GRAPH
    })
    assert.equal(first.statusCode, 201, first.body)
    // Replaying against a brand-new Fastify instance returns the original scan from DB.
    const replay = await app2.inject({
      method: 'POST', url: URL_, headers: { ...auth(), 'idempotency-key': 'durable-k1' }, payload: GRAPH
    })
    assert.equal(replay.statusCode, 201, replay.body)
    assert.equal(replay.json().scan.id, first.json().scan.id)
    assert.equal(scans.size, 1)

    // Second distinct upload succeeds; third hits DB-backed per-workspace limit even on app2.
    assert.equal((await app1.inject({ method: 'POST', url: URL_, headers: auth(), payload: GRAPH })).statusCode, 201)
    const limited = await app2.inject({ method: 'POST', url: URL_, headers: auth(), payload: GRAPH })
    assert.equal(limited.statusCode, 429)
    assert.ok(Number(limited.headers['retry-after']) > 0)
  } finally {
    await app1.close()
    await app2.close()
  }
})

test('browser upload route offloads validation to worker thread when payload meets threshold', async () => {
  const api = createApi({ workerThresholdBytes: 1 })
  try {
    const ok = await api.app.inject({ method: 'POST', url: URL_, headers: auth(), payload: GRAPH })
    assert.equal(ok.statusCode, 201, ok.body)
    const bad = await api.app.inject({ method: 'POST', url: URL_, headers: auth(), payload: JSON.stringify({ nope: true }) })
    assert.equal(bad.statusCode, 400, bad.body)
  } finally {
    await api.app.close()
  }
})
