import assert from 'node:assert/strict'
import test from 'node:test'
import { cap, compareScans } from './scan-compare.js'

const graph = (files: string[], edges: Array<[string, string, string?]>) => ({
  nodes: [{ id: 'dir:.', kind: 'directory', path: '.' }, ...files.map(f => ({ id: `file:${f}`, kind: 'file', path: f }))],
  edges: [
    ...files.map(f => ({ source: 'dir:.', target: `file:${f}`, type: 'contains' })),
    ...edges.map(([a, b, t]) => ({ source: `file:${a}`, target: `file:${b}`, type: t ?? 'imports' }))
  ]
})
const finding = (rule: string, severity: string, file: string, line = 1) =>
  ({ id: `${rule}-${file}-${line}`, section: 'graph', severity, file, line, message: `${rule} in ${file}`, rule, provenance: 'INFERRED' })

test('compareScans diffs files, internal edges and counts deterministically', () => {
  const base = graph(['a.ts', 'b.ts', 'c.ts'], [['a.ts', 'b.ts'], ['b.ts', 'c.ts']])
  const head = graph(['a.ts', 'b.ts', 'd.ts'], [['a.ts', 'b.ts'], ['a.ts', 'd.ts'], ['d.ts', 'b.ts']])
  const r = compareScans({ graph: base, report: null }, { graph: head, report: null })
  assert.deepEqual(r.graph.addedFiles, { items: ['d.ts'], total: 1, truncated: false })
  assert.deepEqual(r.graph.removedFiles.items, ['c.ts'])
  assert.deepEqual(r.graph.addedEdges.items, [{ from: 'a.ts', to: 'd.ts', kind: 'imports' }, { from: 'd.ts', to: 'b.ts', kind: 'imports' }])
  assert.deepEqual(r.graph.removedEdges.items, [{ from: 'b.ts', to: 'c.ts', kind: 'imports' }])
  assert.deepEqual(r.graph.nodes, { base: 4, head: 4, delta: 0 })
  assert.deepEqual(r.graph.internalEdges, { base: 2, head: 3, delta: 1 })
  assert.deepEqual(r, compareScans({ graph: base, report: null }, { graph: head, report: null }))
})

test('compareScans diffs findings by rule + files (ignoring line shifts), severity and cycle counts', () => {
  const g = graph(['a.ts'], [])
  const base = { findings: [finding('import-cycle', 'high', 'a.ts'), finding('unused-export', 'low', 'b.ts')] }
  const head = { findings: [finding('import-cycle', 'high', 'a.ts', 9), finding('unused-file', 'medium', 'c.ts')] }
  const r = compareScans({ graph: g, report: base }, { graph: g, report: head }).report
  assert.deepEqual(r.newFindings?.items.map(f => f.rule), ['unused-file'])
  assert.deepEqual(r.resolvedFindings?.items.map(f => f.rule), ['unused-export'])
  assert.deepEqual(r.findings, { base: 2, head: 2, delta: 0 })
  assert.deepEqual(r.bySeverity?.medium, { base: 0, head: 1, delta: 1 })
  assert.deepEqual(r.bySeverity?.low, { base: 1, head: 0, delta: -1 })
  assert.deepEqual(r.cycles, { base: 1, head: 1, delta: 0 })
})

test('compareScans handles a missing report on either side', () => {
  const g = graph(['a.ts'], [])
  const r = compareScans({ graph: g, report: { findings: [] } }, { graph: g, report: null }).report
  assert.equal(r.base, true)
  assert.equal(r.head, false)
  assert.equal(r.newFindings, null)
  assert.equal(r.bySeverity, null)
})

test('large lists are capped with exact totals', () => {
  const files = Array.from({ length: 450 }, (_, i) => `f${String(i).padStart(3, '0')}.ts`)
  const r = compareScans({ graph: graph([], []), report: null }, { graph: graph(files, []), report: null })
  assert.equal(r.graph.addedFiles.items.length, 200)
  assert.equal(r.graph.addedFiles.total, 450)
  assert.equal(r.graph.addedFiles.truncated, true)
  assert.equal(r.graph.addedFiles.items[0], 'f000.ts')
  assert.deepEqual(cap([1, 2, 3], 2), { items: [1, 2], total: 3, truncated: true })
})
