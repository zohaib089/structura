import assert from 'node:assert/strict'
import test from 'node:test'
import { buildModuleGraph, moduleKeyForFile, normalizePath } from './module-graph.js'

const file = (path: string, extra: Record<string, unknown> = {}) => ({ id: `file:${path}`, kind: 'file', path, label: path, ...extra })
const symbol = (filePath: string, name: string) => ({ id: `symbol:${filePath}#${name}`, kind: 'symbol', file: `file:${filePath}`, label: name })
const edge = (from: string, to: string, type = 'imports') => ({ source: `file:${from}`, type, target: `file:${to}` })

const monorepo = () => ({
  schemaVersion: '1.17.0',
  nodes: [
    file('README.md'),
    file('apps/web/src/index.ts', { entryCandidate: { reason: 'conventional-entry', provenance: 'EXTRACTED' } }),
    file('apps/web/src/util.ts'),
    file('apps/api/src/server.ts'),
    file('packages/engine/src/index.ts'),
    file('packages/engine/src/graph/types.ts'),
    file('src/index.ts'),
    symbol('apps/web/src/index.ts', 'main'),
    symbol('packages/engine/src/index.ts', 'scan'),
    { id: 'external:npm:react', kind: 'external', ecosystem: 'npm', label: 'react' }
  ],
  edges: [
    edge('apps/web/src/index.ts', 'packages/engine/src/index.ts'),
    edge('apps/web/src/util.ts', 'packages/engine/src/index.ts'),
    edge('apps/web/src/index.ts', 'packages/engine/src/graph/types.ts', 'type-imports'),
    edge('apps/web/src/index.ts', 'apps/web/src/util.ts'),
    edge('apps/api/src/server.ts', 'packages/engine/src/index.ts'),
    { source: 'file:apps/web/src/index.ts', type: 'contains', target: 'symbol:apps/web/src/index.ts#main' }
  ],
  architecture: {
    findings: [
      { from: 'web', to: 'engine', edgeKind: 'import', file: 'apps/web/src/index.ts', line: 1, rule: 'forbidden', provenance: 'EXTRACTED' },
      { from: 'api', to: 'engine', edgeKind: 'import', file: 'apps/api/src/server.ts', line: 3, rule: 'forbidden', provenance: 'EXTRACTED', severity: 'warning' }
    ]
  }
})

test('path helpers normalize and map root files to (root)', () => {
  assert.equal(normalizePath('./a/b.ts'), 'a/b.ts')
  assert.equal(normalizePath('/a//b.ts'), 'a/b.ts')
  assert.equal(moduleKeyForFile('index.ts', 2), '(root)')
  assert.equal(moduleKeyForFile('./src/index.ts', 2), 'src')
  assert.equal(moduleKeyForFile('apps/web/src/index.ts', 1), 'apps')
  assert.equal(moduleKeyForFile('apps/web/src/index.ts', 2), 'apps/web')
  assert.equal(moduleKeyForFile('apps/web/src/index.ts', 3), 'apps/web/src')
})

test('empty or malformed graph gives an empty rollup', () => {
  for (const input of [{ nodes: [], edges: [] }, {}, null]) {
    assert.deepEqual(buildModuleGraph(input), {
      level: 'module', depth: 2, totalNodes: 0, totalEdges: 0, moduleCount: 0, interModuleEdgeCount: 0, modules: [], edges: []
    })
  }
  assert.throws(() => buildModuleGraph({}, 4), RangeError)
})

test('nested monorepo at depth 2: modules, counts, entry and sample paths, findings', () => {
  const out = buildModuleGraph(monorepo())
  assert.deepEqual(out.modules.map(m => m.id), [
    'module:(root)', 'module:apps/api', 'module:apps/web', 'module:packages/engine', 'module:src'
  ])
  const web = out.modules.find(m => m.path === 'apps/web')!
  assert.equal(web.fileCount, 2)
  assert.equal(web.symbolCount, 1)
  assert.equal(web.nodeCount, 3)
  assert.equal(web.internalEdges, 1)
  assert.deepEqual(web.entryPaths, ['apps/web/src/index.ts'])
  assert.deepEqual(web.samplePaths, ['apps/web/src/index.ts', 'apps/web/src/util.ts'])
  assert.equal(web.findingCount, 1)
  assert.equal(web.highestSeverity, 'error')
  const api = out.modules.find(m => m.path === 'apps/api')!
  assert.equal(api.highestSeverity, 'warning')
  const root = out.modules.find(m => m.path === '(root)')!
  assert.equal(root.fileCount, 1)
  assert.equal(root.nodeCount, 2) // README.md + external node
  assert.equal(root.highestSeverity, null)
  assert.equal(out.modules.find(m => m.path === 'packages/engine')!.symbolCount, 1)
  assert.equal(out.totalNodes, 10)
  assert.equal(out.totalEdges, 5)
})

test('inter-module edges aggregate weight and kinds; intra-module edges become internalEdges', () => {
  const out = buildModuleGraph(monorepo())
  assert.deepEqual(out.edges, [
    { source: 'module:apps/api', target: 'module:packages/engine', weight: 1, edgeCount: 1, kinds: { imports: 1 } },
    { source: 'module:apps/web', target: 'module:packages/engine', weight: 3, edgeCount: 3, kinds: { imports: 2, 'type-imports': 1 } }
  ])
  assert.equal(out.interModuleEdgeCount, 2)
  assert.equal(out.edges.some(e => e.source === e.target), false)
})

test('depth 1 vs 2 vs 3 changes module granularity', () => {
  const ids = (depth: number) => buildModuleGraph(monorepo(), depth).modules.map(m => m.path)
  assert.deepEqual(ids(1), ['(root)', 'apps', 'packages', 'src'])
  assert.deepEqual(ids(2), ['(root)', 'apps/api', 'apps/web', 'packages/engine', 'src'])
  assert.deepEqual(ids(3), ['(root)', 'apps/api/src', 'apps/web/src', 'packages/engine/src', 'src'])
  const depth1 = buildModuleGraph(monorepo(), 1)
  // apps/web -> apps/web edge and apps/* -> packages edges collapse at depth 1.
  assert.equal(depth1.modules.find(m => m.path === 'apps')!.internalEdges, 1)
  assert.deepEqual(depth1.edges, [
    { source: 'module:apps', target: 'module:packages', weight: 4, edgeCount: 4, kinds: { imports: 3, 'type-imports': 1 } }
  ])
})

test('output is deterministic regardless of input order', () => {
  const graph = monorepo()
  const shuffled = { ...graph, nodes: [...graph.nodes].reverse(), edges: [...graph.edges].reverse() }
  assert.equal(JSON.stringify(buildModuleGraph(shuffled)), JSON.stringify(buildModuleGraph(graph)))
})

test('50k-node graph rolls up to a compact document', () => {
  const nodes = []
  const edges = []
  for (let i = 0; i < 50_000; i++) {
    const path = `pkg${i % 40}/src/sub/f${i}.ts`
    nodes.push(file(path))
    if (i > 0) edges.push(edge(path, `pkg${(i - 1) % 40}/src/sub/f${i - 1}.ts`))
  }
  const out = buildModuleGraph({ nodes, edges })
  assert.equal(out.moduleCount, 40)
  assert.ok(JSON.stringify(out).length < 100_000, `size ${JSON.stringify(out).length}`)
})
