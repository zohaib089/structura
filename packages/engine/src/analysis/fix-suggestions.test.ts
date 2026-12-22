import assert from 'node:assert/strict'
import test from 'node:test'
import { buildFindingFixSuggestions } from './fix-suggestions.js'
import { CONFIG_FILE } from '../brand.js'
import type { ArchitectureFinding, FileNode, Graph, GraphEdge, GraphNode } from '../graph/types.js'

const span = { start: { line: 1, col: 1 }, end: { line: 1, col: 2 } }
function file(path: string, entry = false): FileNode {
  const f: FileNode = { id: 'file:' + path, kind: 'file', path, label: path, language: 'typescript', lineCount: 10, parse: { status: 'parsed' } }
  if (entry) f.entryCandidate = { reason: 'package-main', provenance: 'EXTRACTED' } as FileNode['entryCandidate']
  return f
}
function sym(path: string, name: string): GraphNode {
  return { id: 'sym:' + path + '#' + name, kind: 'symbol', file: 'file:' + path, label: name, symbolKind: 'function', exported: true, span }
}
function imp(from: string, to: string): GraphEdge {
  return { source: from.startsWith('sym:') ? from : 'file:' + from, type: 'imports', target: to.startsWith('sym:') ? to : 'file:' + to, provenance: 'EXTRACTED', span, specifier: to }
}
function graph(nodes: GraphNode[], edges: GraphEdge[], findings?: ArchitectureFinding[], unassigned: string[] = []): Graph {
  const g = { schemaVersion: '1.17.0', summary: {}, coverage: {}, nodes, edges } as unknown as Graph
  if (findings) {
    g.architecture = {
      config: CONFIG_FILE,
      modules: [{ name: 'ui', paths: ['ui/**'], deny: ['db'] }, { name: 'db', paths: ['db/**'] }],
      unassigned,
      findings,
      summary: { violations: findings.length, unassignedFiles: unassigned.length }
    }
  }
  return g
}
const finding = (file: string): ArchitectureFinding => ({ from: 'ui', to: 'db', edgeKind: 'imports', file, line: 1, rule: 'deny-list', provenance: 'EXTRACTED' })

test('empty graph returns []', () => {
  assert.deepEqual(buildFindingFixSuggestions(graph([], [])), [])
})

test('deny-list drift suggests decoupling and allow snippet', () => {
  const g = graph([file('ui/a.ts', true), file('db/b.ts', true)], [imp('ui/a.ts', 'db/b.ts')], [finding('ui/a.ts')])
  const s = buildFindingFixSuggestions(g).filter(x => x.kind === 'architecture-drift')
  assert.equal(s.length, 1)
  assert.deepEqual(s[0]!.affectedFiles, ['ui/a.ts'])
  assert.ok(s[0]!.steps.some(step => step.includes('extract a shared interface')))
  assert.ok(s[0]!.steps.some(step => step.includes('deny list')))
  assert.match(s[0]!.yamlSnippet!, /- name: ui\n {6}allow:\n {8}- db\n/)
})

test('undeclared module suggests module block', () => {
  const g = graph([file('lib/x.ts', true)], [], [], ['lib/x.ts'])
  const s = buildFindingFixSuggestions(g)
  assert.equal(s.length, 1)
  assert.equal(s[0]!.id, 'architecture-drift:module:lib')
  assert.match(s[0]!.yamlSnippet!, /- name: lib\n {6}paths:\n {8}- lib\/\*\*\n/)
  assert.ok(s[0]!.rationale.includes(CONFIG_FILE))
})

test('import cycle picks lowest fan-in break point', () => {
  const nodes = [file('a.ts', true), file('b.ts', true), file('c.ts', true), file('d.ts', true)]
  const edges = [imp('a.ts', 'b.ts'), imp('b.ts', 'a.ts'), imp('c.ts', 'a.ts'), imp('d.ts', 'a.ts')]
  const s = buildFindingFixSuggestions(graph(nodes, edges)).filter(x => x.kind === 'import-cycle')
  assert.equal(s.length, 1)
  assert.deepEqual(s[0]!.affectedFiles, ['a.ts', 'b.ts'])
  assert.ok(s[0]!.rationale.includes('"b.ts" has the fewest importers (1)'))
  assert.ok(s[0]!.steps.some(step => step.includes('leaf module')))
})

test('unused exports and files exclude entry points and tests', () => {
  const nodes = [file('main.ts', true), file('lib.ts'), file('dead.ts'), file('lib.test.ts'), sym('lib.ts', 'used'), sym('lib.ts', 'unused'), sym('main.ts', 'boot')]
  const edges = [imp('main.ts', 'sym:lib.ts#used'), imp('lib.test.ts', 'lib.ts')]
  const s = buildFindingFixSuggestions(graph(nodes, edges))
  assert.deepEqual(s.map(x => x.id), ['unused-export:lib.ts#unused', 'unused-file:dead.ts'])
  assert.deepEqual(s[1]!.affectedFiles, ['dead.ts'])
  assert.ok(s[0]!.steps[0]!.includes('dynamic imports'))
})

test('reversed input order is byte-identical', () => {
  const nodes = [file('ui/a.ts'), file('ui/c.ts'), file('db/b.ts', true), file('x/y.ts'), sym('db/b.ts', 'q'), sym('db/b.ts', 'r')]
  const edges = [imp('ui/a.ts', 'sym:db/b.ts#q'), imp('ui/c.ts', 'db/b.ts'), imp('db/b.ts', 'ui/a.ts'), imp('ui/a.ts', 'ui/c.ts'), imp('ui/c.ts', 'ui/a.ts')]
  const findings = [finding('ui/c.ts'), finding('ui/a.ts')]
  const a = buildFindingFixSuggestions(graph(nodes, edges, findings, ['x/y.ts']))
  const b = buildFindingFixSuggestions(graph([...nodes].reverse(), [...edges].reverse(), [...findings].reverse(), ['x/y.ts']))
  assert.ok(a.length >= 4)
  assert.equal(JSON.stringify(a), JSON.stringify(b))
})
