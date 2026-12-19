import assert from 'node:assert/strict'
import test from 'node:test'
import { extractModuleSubgraph, normalizeModuleQuery } from './module-subgraph.js'

const file = (path: string, extra: Record<string, unknown> = {}) => ({
  id: `file:${path}`, kind: 'file', path, label: path, ...extra
})
const symbol = (filePath: string, name: string) => ({
  id: `symbol:${filePath}#${name}`, kind: 'symbol', file: `file:${filePath}`, label: name
})
const edge = (from: string, to: string, type = 'imports') => ({
  source: `file:${from}`, type, target: `file:${to}`
})

const monorepo = () => ({
  schemaVersion: '1.17.0',
  summary: { nodes: 9, edges: 5, files: 6, entryCandidates: { files: 2, candidates: 2 } },
  nodes: [
    file('README.md'),
    file('apps/web/src/index.ts', { entryCandidate: { reason: 'conventional-entry', provenance: 'EXTRACTED' } }),
    file('apps/web/src/util.ts'),
    file('apps/api/src/server.ts', { entryCandidate: { reason: 'conventional-entry', provenance: 'EXTRACTED' } }),
    file('packages/engine/src/index.ts'),
    file('packages/unrelated/src/other.ts'),
    symbol('apps/web/src/index.ts', 'render'),
    symbol('packages/unrelated/src/other.ts', 'unused'),
    { id: 'external:npm:vue', kind: 'external', ecosystem: 'npm', label: 'vue' }
  ],
  edges: [
    // Outgoing from apps/web -> packages/engine
    edge('apps/web/src/index.ts', 'packages/engine/src/index.ts'),
    // Internal to apps/web
    edge('apps/web/src/index.ts', 'apps/web/src/util.ts'),
    // Incoming from apps/api -> apps/web
    edge('apps/api/src/server.ts', 'apps/web/src/util.ts'),
    // Containment inside apps/web
    { source: 'file:apps/web/src/index.ts', type: 'contains', target: 'symbol:apps/web/src/index.ts#render' },
    // Unrelated edge
    edge('packages/unrelated/src/other.ts', 'packages/engine/src/index.ts')
  ],
  architecture: {
    config: 'atlasmith.yml',
    modules: [],
    unassigned: ['apps/web/src/util.ts', 'packages/unrelated/src/other.ts'],
    findings: [
      { from: 'web', to: 'engine', edgeKind: 'import', file: 'apps/web/src/index.ts', line: 1, rule: 'r1', provenance: 'EXTRACTED' },
      { from: 'unrelated', to: 'engine', edgeKind: 'import', file: 'packages/unrelated/src/other.ts', line: 2, rule: 'r2', provenance: 'EXTRACTED' }
    ],
    summary: { violations: 2, unassignedFiles: 2 }
  },
  hotspots: [
    { path: 'apps/web/src/index.ts', score: 90, why: 'hot' },
    { path: 'packages/unrelated/src/other.ts', score: 80, why: 'cold' }
  ]
})

test('normalizeModuleQuery accepts valid paths and (root) and rejects invalid/traversal inputs', () => {
  assert.equal(normalizeModuleQuery('(root)'), '(root)')
  assert.equal(normalizeModuleQuery('apps/web'), 'apps/web')
  assert.equal(normalizeModuleQuery('./apps/web/'), 'apps/web')
  assert.equal(normalizeModuleQuery('/packages/engine/src/'), 'packages/engine/src')
  for (const bad of ['', '   ', '/', './', '../apps', 'apps/../web', 'apps/./web', 'apps//web', 'apps\\web', 'apps\u0000web', null, undefined]) {
    assert.equal(normalizeModuleQuery(bad), null, `expected null for ${JSON.stringify(bad)}`)
  }
})

test('extractModuleSubgraph extracts nested module with incoming/outgoing boundary nodes and filters metadata', () => {
  const result = extractModuleSubgraph(monorepo(), 'apps/web')
  assert.ok(result)
  assert.deepEqual(result.summary, {
    module: 'apps/web',
    internalNodeCount: 3, // index.ts, util.ts, symbol#render
    boundaryNodeCount: 2, // packages/engine/src/index.ts (outgoing), apps/api/src/server.ts (incoming)
    edgeCount: 4
  })
  const nodeIds = (result.graph.nodes as Array<{ id: string }>).map(n => n.id)
  assert.deepEqual(nodeIds, [
    'file:apps/api/src/server.ts',
    'file:apps/web/src/index.ts',
    'file:apps/web/src/util.ts',
    'file:packages/engine/src/index.ts',
    'symbol:apps/web/src/index.ts#render'
  ])
  assert.equal(nodeIds.includes('file:packages/unrelated/src/other.ts'), false)
  assert.equal(nodeIds.includes('symbol:packages/unrelated/src/other.ts#unused'), false)
  // Metadata filtered cleanly.
  const arch = result.graph.architecture as { findings: Array<{ file: string }>; unassigned: string[]; summary: { violations: number; unassignedFiles: number } }
  assert.deepEqual(arch.findings.map(f => f.file), ['apps/web/src/index.ts'])
  assert.deepEqual(arch.unassigned, ['apps/web/src/util.ts'])
  assert.deepEqual(arch.summary, { violations: 1, unassignedFiles: 1 })
  assert.deepEqual((result.graph.hotspots as Array<{ path: string }>).map(h => h.path), ['apps/web/src/index.ts'])
  assert.deepEqual(result.graph.summary, { nodes: 5, edges: 4, files: 4, entryCandidates: { files: 2, candidates: 2 } })
})

test('extractModuleSubgraph supports (root) and returns null for unknown modules', () => {
  const root = extractModuleSubgraph(monorepo(), '(root)')
  assert.ok(root)
  assert.deepEqual(root.summary, {
    module: '(root)',
    internalNodeCount: 2, // README.md + external:npm:vue
    boundaryNodeCount: 0,
    edgeCount: 0
  })
  assert.equal(extractModuleSubgraph(monorepo(), 'does/not/exist'), null)
  assert.equal(extractModuleSubgraph(monorepo(), '../etc'), null)
})

test('extractModuleSubgraph output is deterministic regardless of input order', () => {
  const graph = monorepo()
  const reversed = { ...graph, nodes: [...graph.nodes].reverse(), edges: [...graph.edges].reverse() }
  assert.equal(
    JSON.stringify(extractModuleSubgraph(reversed, 'apps/web')),
    JSON.stringify(extractModuleSubgraph(graph, 'apps/web'))
  )
})
