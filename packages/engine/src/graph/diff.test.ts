import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { scanRepository } from '../scan/scan.js'
import { diffGraphs } from './diff.js'
import { readGraph } from './read.js'
import type { FileNode, Graph, GraphEdge } from './types.js'

const FIXTURE_ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../../test-fixtures/diff-mini')

async function scanFixture(name: 'base' | 'head'): Promise<Graph> {
  const output = await scanRepository(join(FIXTURE_ROOT, name), { noCache: true, metaPath: null, limits: { jobs: 1 } })
  return readGraph(output.graphJson).graph
}

function file(path: string, module?: string): FileNode {
  return { id: `file:${path}`, kind: 'file', path, label: path, language: 'typescript', lineCount: 1, parse: { status: 'parsed' }, ...(module ? { module } : {}) }
}

function imports(from: string, to: string, line = 1): GraphEdge {
  const span = { start: { line, col: 1 }, end: { line, col: 10 } }
  return { source: `file:${from}`, type: 'imports', target: `file:${to}`, provenance: 'EXTRACTED', span, specifier: to } as GraphEdge
}

function graph(paths: string[], edges: GraphEdge[], extra: Partial<Graph> = {}): Graph {
  return {
    schemaVersion: '1.0.0',
    summary: { nodes: paths.length, edges: edges.length, files: paths.length },
    coverage: {} as Graph['coverage'],
    nodes: paths.map(path => file(path)),
    edges,
    ...extra
  }
}

test('an unchanged graph has an empty diff', () => {
  const g = graph(['a.ts', 'b.ts'], [imports('a.ts', 'b.ts')])
  const diff = diffGraphs(g, g)
  assert.deepEqual(diff.summary, {
    edgesAdded: 0, edgesRemoved: 0, cyclesIntroduced: 0, cyclesResolved: 0, violationsIntroduced: 0, violationsFixed: 0, modulesChanged: 0
  })
  assert.deepEqual(diff.modules, [])
})

test('line moves are not edge differences; new and removed edges are sorted', () => {
  const base = graph(['a.ts', 'b.ts', 'c.ts'], [imports('a.ts', 'b.ts', 1), imports('c.ts', 'a.ts')])
  const head = graph(['a.ts', 'b.ts', 'c.ts'], [imports('a.ts', 'b.ts', 7), imports('b.ts', 'c.ts'), imports('a.ts', 'c.ts')])
  const diff = diffGraphs(base, head)
  assert.deepEqual(diff.edges.added.map(edge => `${edge.from}>${edge.to}`), ['a.ts>c.ts', 'b.ts>c.ts'])
  assert.deepEqual(diff.edges.removed.map(edge => `${edge.from}>${edge.to}`), ['c.ts>a.ts'])
})

test('cycles are introduced and resolved by member set', () => {
  const base = graph(['a.ts', 'b.ts', 'c.ts'], [imports('a.ts', 'b.ts'), imports('b.ts', 'a.ts')])
  const head = graph(['a.ts', 'b.ts', 'c.ts'], [imports('a.ts', 'b.ts'), imports('b.ts', 'c.ts'), imports('c.ts', 'b.ts')])
  const diff = diffGraphs(base, head)
  assert.deepEqual(diff.cycles.introduced, [['b.ts', 'c.ts']])
  assert.deepEqual(diff.cycles.resolved, [['a.ts', 'b.ts']])
})

test('violations are keyed without the line number', () => {
  const finding = (line: number, file: string) => ({ from: 'ui', to: 'data', edgeKind: 'imports' as const, file, line, rule: 'deny-undeclared', provenance: 'EXTRACTED' as const })
  const arch = (findings: ReturnType<typeof finding>[]) => ({ config: 'architecture.yml', modules: [], unassigned: [], findings, summary: { violations: findings.length, unassignedFiles: 0 } })
  const base = graph(['a.ts'], [], { architecture: arch([finding(3, 'a.ts'), finding(4, 'old.ts')]) })
  const head = graph(['a.ts'], [], { architecture: arch([finding(9, 'a.ts'), finding(1, 'new.ts')]) })
  const diff = diffGraphs(base, head)
  assert.deepEqual(diff.violations.introduced.map(item => item.file), ['new.ts'])
  assert.deepEqual(diff.violations.fixed.map(item => item.file), ['old.ts'])
  assert.equal(diff.base.architecture, true)
  assert.equal(diffGraphs(graph(['a.ts'], []), head).head.architecture, true)
})

test('coupling is computed per top-level folder, or per declared module when modules exist', () => {
  const paths = ['app/x.ts', 'lib/y.ts', 'lib/z.ts']
  const base = graph(paths, [imports('app/x.ts', 'lib/y.ts')])
  const head = graph(paths, [imports('app/x.ts', 'lib/y.ts'), imports('lib/z.ts', 'app/x.ts')])
  const diff = diffGraphs(base, head)
  assert.equal(diff.moduleSource, 'directory')
  const app = diff.modules.find(row => row.module === 'app')
  assert.deepEqual(app?.fanIn, { base: 0, head: 1, delta: 1 })
  assert.deepEqual(app?.fanOut, { base: 1, head: 1, delta: 0 })
  assert.deepEqual(app?.instability, { base: 1, head: 0.5, delta: -0.5 })
  const declared = (g: Graph): Graph => ({ ...g, nodes: g.nodes.map(node => (node.kind === 'file' ? { ...node, module: node.path.startsWith('app') ? 'ui' : 'core' } : node)) })
  const viaModules = diffGraphs(declared(base), declared(head))
  assert.equal(viaModules.moduleSource, 'declared')
  assert.deepEqual(viaModules.modules.map(row => row.module), ['core', 'ui'])
})

test('output is deterministic regardless of node and edge order, and edges can be capped', () => {
  const base = graph(['a.ts', 'b.ts', 'c.ts'], [])
  const edges = [imports('a.ts', 'b.ts'), imports('b.ts', 'c.ts'), imports('c.ts', 'a.ts')]
  const forward = diffGraphs(base, graph(['a.ts', 'b.ts', 'c.ts'], edges))
  const shuffled = diffGraphs(base, graph(['c.ts', 'b.ts', 'a.ts'], [...edges].reverse()))
  assert.equal(JSON.stringify(forward), JSON.stringify(shuffled))
  const capped = diffGraphs(base, graph(['a.ts', 'b.ts', 'c.ts'], edges), { maxEdges: 1 })
  assert.equal(capped.edges.added.length, 1)
  assert.equal(capped.summary.edgesAdded, 3)
})

test('golden: diff-mini base to head', async () => {
  const diff = diffGraphs(await scanFixture('base'), await scanFixture('head'))
  // The schema version changes with every minor bump and is not what this golden pins.
  const normalised = { ...diff, base: { ...diff.base, schemaVersion: '<schema>' }, head: { ...diff.head, schemaVersion: '<schema>' } }
  const text = `${JSON.stringify(normalised, null, 2)}\n`
  const expectedPath = join(FIXTURE_ROOT, 'expected/diff.json')
  if (process.env.UPDATE_DIFF_GOLDEN === '1') writeFileSync(expectedPath, text)
  assert.equal(text, readFileSync(expectedPath, 'utf8'))
  assert.equal(diff.summary.cyclesIntroduced, 1)
  assert.equal(diff.summary.cyclesResolved, 1)
  assert.ok(diff.summary.violationsIntroduced >= 1)
  assert.equal(diff.summary.violationsFixed, 1)
})
