import assert from 'node:assert/strict'
import test from 'node:test'
import { CONFIG_FILE, readGraph, type Graph, type GraphEdge, type GraphNode } from '@atlasmith/engine'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PLAN_IMPORTS_MAX_ENTRIES, planImports } from './plan-imports.js'
import { McpToolError } from './tools.js'

const here = dirname(fileURLToPath(import.meta.url))
const canary = readGraph(
  readFileSync(join(here, '../../../engine/schema-fixtures/v1.0.0.graph.json'), 'utf8')
).graph

const span = { start: { line: 1, col: 1 }, end: { line: 1, col: 1 } }

function fileNode(path: string, language = 'typescript'): GraphNode {
  return {
    id: `file:${path}`,
    kind: 'file',
    path,
    label: path.split('/').at(-1) ?? path,
    language,
    lineCount: 1,
    parse: { status: 'parsed' }
  } as GraphNode
}

function importEdge(from: string, to: string): GraphEdge {
  return {
    source: `file:${from}`,
    type: 'imports',
    target: `file:${to}`,
    provenance: 'EXTRACTED',
    span,
    specifier: `./${to}`
  } as GraphEdge
}

/**
 * api -> core is declared; core must not import api (layer break); web denies core.
 *   src/api/a.ts, src/api/b.ts, src/core/x.ts, src/core/y.ts, src/web/w.ts, notes/readme.md
 * Existing edges: src/core/x.ts -> src/core/y.ts, src/api/a.ts -> src/core/x.ts
 */
function fixture(): Graph {
  const paths = ['src/api/a.ts', 'src/api/b.ts', 'src/core/x.ts', 'src/core/y.ts', 'src/web/w.ts']
  return {
    ...canary,
    nodes: [...paths.map(path => fileNode(path)), fileNode('scripts/tool.py', 'python'), fileNode('lib/Util.java', 'java')],
    edges: [importEdge('src/core/x.ts', 'src/core/y.ts'), importEdge('src/api/a.ts', 'src/core/x.ts')],
    architecture: {
      config: CONFIG_FILE,
      defaultPolicy: 'allow-undeclared',
      modules: [
        { name: 'api', paths: ['src/api/**'], allow: ['api', 'core'] },
        { name: 'core', paths: ['src/core/**'] },
        { name: 'web', paths: ['src/web/**'], deny: ['core'] }
      ],
      unassigned: [],
      summary: { violations: 0, unassignedFiles: 0 }
    }
  }
}

test('plan_imports: clean plan has no findings', async () => {
  const result = await planImports(fixture(), 'src/api/b.ts', ['./a', '../core/y', 'react'])
  assert.equal(result.summary.ok, true)
  assert.deepEqual(result.imports.map(entry => [entry.specifier, entry.status, entry.target]), [
    ['../core/y', 'resolved', 'src/core/y.ts'],
    ['./a', 'resolved', 'src/api/a.ts'],
    ['react', 'external', undefined]
  ])
  assert.equal(result.module, 'api')
  assert.deepEqual(result.violations, [])
  assert.deepEqual(result.cycles, [])
  assert.deepEqual(result.layerBreaks, [])
})

test('plan_imports: reports an architecture rule violation using the scan-time rule logic', async () => {
  const result = await planImports(fixture(), 'src/web/w.ts', ['../core/x'])
  assert.deepEqual(result.violations, [
    { specifier: '../core/x', target: 'src/core/x.ts', from: 'web', to: 'core', rule: 'deny-list' }
  ])
  assert.equal(result.summary.ok, false)
})

test('plan_imports: reports the path of a new import cycle', async () => {
  const result = await planImports(fixture(), 'src/core/y.ts', ['./x'])
  assert.deepEqual(result.cycles, [
    { specifier: './x', target: 'src/core/x.ts', path: ['src/core/y.ts', 'src/core/x.ts', 'src/core/y.ts'] }
  ])
  const self = await planImports(fixture(), 'src/core/y.ts', ['./y'])
  assert.deepEqual(self.cycles[0]?.path, ['src/core/y.ts', 'src/core/y.ts'])
})

test('plan_imports: an edge that already exists is not a new cycle', async () => {
  const result = await planImports(fixture(), 'src/core/x.ts', ['./y'])
  assert.equal(result.imports[0]?.alreadyImported, true)
  assert.deepEqual(result.cycles, [])
})

test('plan_imports: reports a layer break against the declared direction', async () => {
  const result = await planImports(fixture(), 'src/core/y.ts', ['../api/b'])
  assert.deepEqual(result.layerBreaks, [
    { specifier: '../api/b', target: 'src/api/b.ts', from: 'core', to: 'api', declaredPath: ['api', 'core'] }
  ])
  assert.deepEqual(result.violations, [])
  const forward = await planImports(fixture(), 'src/api/b.ts', ['../core/y'])
  assert.deepEqual(forward.layerBreaks, [])
})

test('plan_imports: unresolved entries are reported, never dropped', async () => {
  const ts = await planImports(fixture(), 'src/api/b.ts', ['./missing', '../core/y'])
  assert.deepEqual(ts.imports.find(entry => entry.specifier === './missing'), {
    specifier: './missing',
    status: 'unresolved',
    reason: 'not-found'
  })
  assert.equal(ts.summary.unresolved, 1)
  assert.equal(ts.summary.ok, false)
  const java = await planImports(fixture(), 'lib/Util.java', ['com.acme.Other'])
  assert.equal(java.imports[0]?.status, 'unresolved')
  assert.equal(java.imports[0]?.reason, 'unsupported-resolution')
  const py = await planImports(fixture(), 'scripts/tool.py', ['./nothing'])
  assert.equal(py.imports[0]?.status, 'unresolved')
})

test('plan_imports: accepts planned files and exact target paths', async () => {
  const result = await planImports(fixture(), 'src/api/new.ts', ['src/core/x.ts', './b'])
  assert.equal(result.fileExists, false)
  assert.equal(result.language, 'typescript')
  assert.equal(result.module, 'api')
  assert.deepEqual(result.imports.map(entry => [entry.specifier, entry.via]), [
    ['./b', 'resolver'],
    ['src/core/x.ts', 'path']
  ])
  assert.equal(result.summary.ok, true)
})

test('plan_imports: output is identical for any input order and duplicates', async () => {
  const graph = fixture()
  const first = await planImports(graph, 'src/web/w.ts', ['../core/y', '../core/x', '../api/a', '../core/x'])
  const second = await planImports(graph, 'src/web/w.ts', ['../api/a', '../core/x', '../core/y'])
  assert.equal(JSON.stringify(first), JSON.stringify(second))
  assert.deepEqual(first.violations.map(item => item.target), ['src/core/x.ts', 'src/core/y.ts'])
})

test('plan_imports: works without declared architecture and validates input', async () => {
  const result = await planImports(canary, 'src/app.ts', ['left-pad'])
  assert.equal(result.architecture, false)
  assert.equal(result.module, null)
  assert.equal(result.imports[0]?.status, 'external')
  await assert.rejects(() => planImports(canary, '', ['x']), McpToolError)
  await assert.rejects(() => planImports(canary, '../out', ['x']), McpToolError)
  await assert.rejects(() => planImports(canary, 'src/app.ts', []), McpToolError)
  await assert.rejects(
    () => planImports(canary, 'src/app.ts', Array.from({ length: PLAN_IMPORTS_MAX_ENTRIES + 1 }, (_, i) => `./f${i}`)),
    McpToolError
  )
})
