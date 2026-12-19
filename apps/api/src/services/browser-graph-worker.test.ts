import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { parseBrowserGraph } from './browser-graph-worker.js'

const GRAPH = readFileSync(join(process.cwd(), '../../packages/test-fixtures/esm-reexport/expected/graph.json'), 'utf8')

test('worker-thread parseBrowserGraph validates a valid graph and strips docSummary and extensions', async () => {
  const input = JSON.parse(GRAPH) as {
    extensions?: Record<string, unknown>
    nodes: Array<Record<string, unknown>>
  }
  input.extensions = { 'custom:root': { secret: true } }
  const fileNode = input.nodes.find(node => node.kind === 'file') ?? input.nodes[0]!
  fileNode.docSummary = 'do not keep'
  const result = await parseBrowserGraph(JSON.stringify(input), {
    maxLength: 1024 * 1024,
    maxNodes: 1000,
    maxEdges: 1000,
    workerThresholdBytes: 1
  })
  assert.equal(result.ok, true)
  if (result.ok) {
    const stored = result.stored as { extensions?: unknown; nodes: Array<Record<string, unknown>> }
    assert.equal('extensions' in stored, false)
    assert.equal(stored.nodes.some(node => 'docSummary' in node), false)
  }
})

test('worker-thread parseBrowserGraph returns safe 400 errors without leaking body content', async () => {
  const secretToken = 'SUPER_SECRET_BODY_MARKER_999'
  const badJson = await parseBrowserGraph(`{not-json ${secretToken}`, {
    maxLength: 1024 * 1024,
    maxNodes: 1000,
    maxEdges: 1000,
    workerThresholdBytes: 1
  })
  assert.equal(badJson.ok, false)
  if (!badJson.ok) {
    assert.equal(badJson.status, 400)
    assert.equal(JSON.stringify(badJson).includes(secretToken), false)
  }

  const invalidSchema = await parseBrowserGraph(JSON.stringify({ schemaVersion: '1.0.0', bogus: secretToken }), {
    maxLength: 1024 * 1024,
    maxNodes: 1000,
    maxEdges: 1000,
    workerThresholdBytes: 1
  })
  assert.equal(invalidSchema.ok, false)
  if (!invalidSchema.ok) {
    assert.equal(invalidSchema.status, 400)
    assert.ok(Array.isArray(invalidSchema.issues) && invalidSchema.issues.length > 0)
    assert.equal(JSON.stringify(invalidSchema).includes(secretToken), false)
  }
})

test('worker-thread parseBrowserGraph enforces node/edge caps with 413', async () => {
  const result = await parseBrowserGraph(GRAPH, {
    maxLength: 1024 * 1024,
    maxNodes: 1,
    maxEdges: 1000,
    workerThresholdBytes: 1
  })
  assert.equal(result.ok, false)
  if (!result.ok) {
    assert.equal(result.status, 413)
  }
})

test('worker-thread parseBrowserGraph terminates a hung worker on timeout and returns 408', async () => {
  const started = Date.now()
  const result = await parseBrowserGraph('{}', {
    maxLength: 1024,
    maxNodes: 10,
    maxEdges: 10,
    workerThresholdBytes: 0,
    workerTimeoutMs: 60,
    __testWorkerScript: 'setInterval(() => {}, 1000);'
  })
  const elapsed = Date.now() - started
  assert.equal(result.ok, false)
  if (!result.ok) {
    assert.equal(result.status, 408)
    assert.match(result.message, /timed out/i)
  }
  assert.ok(elapsed < 5000, `expected quick timeout termination, took ${elapsed}ms`)
})
