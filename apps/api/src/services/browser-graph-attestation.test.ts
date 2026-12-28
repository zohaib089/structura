import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import {
  attachQuality,
  buildReceiptBody,
  computeReceiptHash,
  finalizeReceipt,
  serializeGraph,
  sha256Hex,
  type Graph
} from '@atlasmith/engine'
import { attestBrowserGraph, type BrowserGraphExtras } from './browser-graph-attestation.js'

// Test fixtures are deliberately mutated into malformed shapes.
type AnyGraph = Record<string, any>
const BASE = readFileSync(join(process.cwd(), '../../packages/test-fixtures/esm-reexport/expected/graph.json'), 'utf8')

function graph(): AnyGraph {
  const g = JSON.parse(BASE) as AnyGraph
  g.edges.push({ source: 'file:index.ts', target: 'file:main.ts', type: 'imports', provenance: 'EXTRACTED', specifier: './main' })
  g.summary.edges = g.edges.length
  g.hotspots[0].score = 90
  g.nodes.find((n: AnyGraph) => n.id === 'file:index.ts').hotspot.score = 90
  g.architecture = {
    config: 'atlasmith.yml',
    modules: [{ name: 'app', paths: ['**'] }],
    unassigned: [],
    findings: [{ from: 'app', to: 'lib', edgeKind: 'imports', file: 'index.ts', line: 1, rule: 'deny-list', provenance: 'EXTRACTED' }],
    summary: { violations: 1, unassignedFiles: 0 }
  }
  return attachQuality(g as unknown as Graph) as unknown as AnyGraph
}

function receiptFor(g: unknown) {
  const text = serializeGraph(g as Graph)
  const body = buildReceiptBody({
    engineVersion: '0.1.0',
    schemaVersion: (g as AnyGraph).schemaVersion,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    options: { include: [], respectGitignore: true, useDefaultIgnores: true, extraIgnorePatterns: [], docSummaries: false, configPath: null, limits: {} },
    architectureConfigHash: 'none',
    inputs: [{ path: 'index.ts', sha256: sha256Hex('index'), size: 5 }],
    outputs: [{ name: 'graph.json', sha256: sha256Hex(text), bytes: Buffer.byteLength(text), reproducible: true }]
  })
  return finalizeReceipt(body)
}

function rejects(g: unknown, code: string, extras: BrowserGraphExtras = {}) {
  const result = attestBrowserGraph(g, extras)
  assert.equal(result.ok, false, JSON.stringify(result))
  if (!result.ok) {
    assert.equal(result.code, code, JSON.stringify(result))
    assert.equal(typeof result.message, 'string')
  }
}

test('attestation accepts a valid graph and receipt and derives server metrics', () => {
  const g = graph()
  const receipt = receiptFor(g)
  const result = attestBrowserGraph(g, {
    receipt,
    graphSha256: sha256Hex(serializeGraph(g as Graph)),
    inputHash: receipt.inputs.merkleRoot,
    stats: { nodeCount: 6, fileCount: 3, edgeCount: g.edges.length },
    report: {
      qualityScore: g.quality.project.score,
      findings: [
        { rule: 'architecture/deny-list' },
        { rule: 'graph/import-cycle' }
      ],
      summary: { cycleCount: 1, hotspotCount: 1, ruleBreaks: 1 }
    }
  })
  assert.equal(result.ok, true, JSON.stringify(result))
  if (result.ok) {
    assert.deepEqual(result.metrics, {
      nodeCount: 6, fileCount: 3, edgeCount: 9, ruleBreaks: 1, cycleCount: 1, hotspotCount: 1,
      qualityScore: g.quality.project.score
    })
    assert.deepEqual(result.receipt, receipt)
  }
})

test('attestation derives summaries for minimal graphs', () => {
  const result = attestBrowserGraph({ nodes: [{ id: 'a', kind: 'file' }, { id: 'b', kind: 'file' }], edges: [] })
  assert.equal(result.ok, true, JSON.stringify(result))
  if (result.ok) {
    assert.deepEqual(result.graph.summary, { nodes: 2, files: 2, edges: 0 })
    assert.equal(result.metrics.ruleBreaks, 0)
  }
})

test('attestation rejects tampered node, file and edge counts', () => {
  for (const key of ['nodes', 'files', 'edges']) {
    const g = graph()
    g.summary[key] += 1
    rejects(g, 'GRAPH_INTEGRITY_MISMATCH')
  }
  for (const key of ['nodeCount', 'fileCount', 'edgeCount']) {
    rejects(graph(), 'GRAPH_INTEGRITY_MISMATCH', { stats: { [key]: 99 } })
  }
})

test('attestation rejects tampered rule-break, cycle and hotspot counts', () => {
  const rules = graph()
  rules.architecture.summary.violations = 0
  rejects(rules, 'GRAPH_INTEGRITY_MISMATCH')
  rejects(graph(), 'GRAPH_INTEGRITY_MISMATCH', {
    report: { findings: [{ rule: 'architecture/a' }, { rule: 'drift/b' }] }
  })

  const cycles = graph()
  cycles.quality.project.breakdown.find((b: AnyGraph) => b.category === 'cycles').params.count = 0
  rejects(cycles, 'GRAPH_INTEGRITY_MISMATCH')
  rejects(graph(), 'GRAPH_INTEGRITY_MISMATCH', { summary: { cycleCount: 0 } })

  const hotspots = graph()
  hotspots.quality.project.breakdown.find((b: AnyGraph) => b.category === 'hotspots').params.count = 0
  rejects(hotspots, 'GRAPH_INTEGRITY_MISMATCH')
  rejects(graph(), 'GRAPH_INTEGRITY_MISMATCH', { report: { summary: { hotspotCount: 7 } } })
})

test('attestation rejects out-of-range and mismatched quality scores', () => {
  for (const score of [-1, 101, Number.NaN, Number.POSITIVE_INFINITY, '90']) {
    const g = graph()
    g.quality.project.score = score
    rejects(g, 'GRAPH_INTEGRITY_MISMATCH')
    rejects(graph(), 'GRAPH_INTEGRITY_MISMATCH', { report: { qualityScore: score } })
  }
  rejects(graph(), 'GRAPH_INTEGRITY_MISMATCH', { report: { qualityScore: 1 } })
})

test('attestation rejects invalid schema versions and malformed or dangling graphs', () => {
  for (const version of ['1', 'v1.17.0', '2.0.0', '1.99.0', '0.9.0', 1, null]) {
    const g = graph()
    g.schemaVersion = version
    rejects(g, 'INVALID_GRAPH_ATTESTATION')
  }
  rejects(null, 'INVALID_GRAPH_ATTESTATION')
  rejects({ nodes: {}, edges: [] }, 'INVALID_GRAPH_ATTESTATION')
  rejects({ nodes: [], edges: 'none' }, 'INVALID_GRAPH_ATTESTATION')
  rejects({ nodes: [{ id: '' }], edges: [] }, 'INVALID_GRAPH_ATTESTATION')
  rejects({ nodes: [{ id: 1 }], edges: [] }, 'INVALID_GRAPH_ATTESTATION')
  rejects({ nodes: [{ id: 'a' }, { id: 'a' }], edges: [] }, 'INVALID_GRAPH_ATTESTATION')
  rejects({ nodes: [{ id: 'a' }], edges: [{ source: 'a', target: 'missing' }] }, 'INVALID_GRAPH_ATTESTATION')
  rejects({ nodes: [{ id: 'a' }], edges: [null] }, 'INVALID_GRAPH_ATTESTATION')
  rejects(graph(), 'INVALID_GRAPH_ATTESTATION', { report: { findings: {} } })
})

test('attestation rejects receipt and graph hash mismatches', () => {
  const g = graph()
  const receipt = receiptFor(g)
  const badHash = structuredClone(receipt)
  badHash.receiptHash = '0'.repeat(64)
  rejects(g, 'GRAPH_INTEGRITY_MISMATCH', { receipt: badHash })

  rejects(g, 'GRAPH_INTEGRITY_MISMATCH', { graphSha256: 'f'.repeat(64) })
  rejects(g, 'GRAPH_INTEGRITY_MISMATCH', { receipt, inputHash: 'f'.repeat(64) })

  const changed = structuredClone(g)
  changed.nodes.find((n: AnyGraph) => n.id === 'file:lib.ts').lineCount = 4
  rejects(changed, 'GRAPH_INTEGRITY_MISMATCH', { receipt })

  const badInputs = structuredClone(receipt)
  badInputs.inputs.merkleRoot = 'a'.repeat(64)
  badInputs.receiptHash = computeReceiptHash(badInputs)
  rejects(g, 'GRAPH_INTEGRITY_MISMATCH', { receipt: badInputs })

  rejects(g, 'INVALID_GRAPH_ATTESTATION', { receipt: { format: 1 } })
})
