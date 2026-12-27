import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { HARD_EDGE_CAP } from '../../src/viewer/caps'
import { prioritizeEdges } from '../../src/viewer/edge-budget'
import { buildLinearOverview } from '../../src/viewer/linear'
import {
  buildOverview, defaultFilters, emptyViewState, indexGraph, setNucleus
} from '../../src/viewer/overview'
import type { GraphDocument } from '../../src/viewer/graph-types'
import { readGraph } from '../../src/viewer/read-graph'
import { normalizeGraphPath, resolveGraphNodeId } from '../../src/services/graph-node-focus'

function largeDocument(): GraphDocument {
  const base = JSON.parse(readFileSync(resolve(process.cwd(), 'tests/e2e/fixtures/dense-graph.test-only.json'), 'utf8'))
  const paths = Array.from({ length: 78 }, (_, i) => 'src/module-' + (i % 6) + '/file-' + String(i).padStart(2, '0') + '.ts')
  const nodes = paths.map(path => ({
    id: 'file:' + path, kind: 'file', path, label: path.split('/').pop(),
    language: 'typescript', lineCount: 100, parse: { status: 'parsed' }
  }))
  const edges: Record<string, unknown>[] = []
  for (let step = 1; step < 78 && edges.length < 1357; step++) {
    for (let i = 0; i < 78 && edges.length < 1357; i++) {
      const target = (i + step) % 78
      edges.push({
        source: 'file:' + paths[i], target: 'file:' + paths[target], type: 'imports',
        provenance: 'EXTRACTED', specifier: paths[target],
        span: { start: { line: 1, col: 1 }, end: { line: 1, col: 9 } }
      })
    }
  }
  const doc = {
    ...base,
    summary: { nodes: 78, edges: 1357, files: 78 },
    coverage: {
      ...base.coverage,
      files: { discovered: 78, parsed: 78, partial: 0, failed: 0, skipped: 0, ignored: 0 },
      byLanguage: [{ language: 'typescript', parsed: 78, partial: 0, failed: 0, skipped: 0 }],
      unresolved: [],
      accounting: { discovered: 78, accounted: 78 }
    },
    nodes, edges
  }
  const parsed = readGraph(JSON.stringify(doc))
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
  return parsed.graph
}

describe('large workspace graph', () => {
  it('renders all 78 files and caps 1357 links while retaining structural edges', () => {
    const doc = largeDocument()
    const index = indexGraph(doc)
    const state = setNucleus(emptyViewState(), doc.nodes[0]!.id)
    const model = buildOverview(index, state, defaultFilters())
    expect(model.nodes).toHaveLength(78)
    expect(model.edges).toHaveLength(HARD_EDGE_CAP)
    expect(model.edgesOmittedByCap).toBe(357)
    expect(model.allBudgetEdges).toHaveLength(1357)
    const ids = new Set(model.nodes.map(node => node.id))
    for (const edge of model.edges) {
      expect(ids.has(edge.source)).toBe(true)
      expect(ids.has(edge.target)).toBe(true)
    }
    for (const node of model.nodes) {
      const position = model.positions.get(node.id)!
      expect(Number.isFinite(position.x) && Number.isFinite(position.y)).toBe(true)
    }
    const allSpokes = model.allBudgetEdges!.filter(edge => edge.role === 'spoke')
    expect(allSpokes.length).toBeGreaterThan(0)
    const kept = new Set(model.edges.map(edge => edge.id))
    expect(allSpokes.every(edge => kept.has(edge.id))).toBe(true)

    const linear = buildLinearOverview(index, state, defaultFilters())
    expect(linear.edges.length).toBeLessThanOrEqual(HARD_EDGE_CAP)
    expect(linear.edges.length).toBeGreaterThan(0)
  })

  it('brings an omitted selected file connection into the render budget', () => {
    const doc = largeDocument()
    const index = indexGraph(doc)
    const nucleusId = doc.nodes[0]!.id
    const model = buildOverview(index, setNucleus(emptyViewState(), nucleusId), defaultFilters())
    const kept = new Set(model.edges.map(edge => edge.id))
    const omitted = model.allBudgetEdges!.find(edge => !kept.has(edge.id))!
    expect(omitted).toBeDefined()
    const result = prioritizeEdges(model.allBudgetEdges!, { nucleusId, selectedId: omitted.source })
    expect(result.edges).toHaveLength(HARD_EDGE_CAP)
    expect(result.omitted).toBe(357)
    expect(result.edges.some(edge => edge.id === omitted.id)).toBe(true)
    const selected = model.allBudgetEdges!.filter(edge => edge.source === omitted.source || edge.target === omitted.source)
    const resultIds = new Set(result.edges.map(edge => edge.id))
    expect(selected.every(edge => resultIds.has(edge.id))).toBe(true)
    const small = model.edges.slice(0, 10)
    expect(prioritizeEdges(small)).toEqual({ edges: small, omitted: 0 })
  })

  it('matches finding paths despite common normalization differences', () => {
    const doc = largeDocument()
    const index = indexGraph(doc)
    const target = doc.nodes[77]!
    const path = 'path' in target ? target.path : ''
    for (const ref of [
      path, './' + path, '././' + path, '/' + path, '  ' + path + '  ',
      path.replace(/\//g, '\\'), 'file:' + path, path + ':12:4',
      path.replace('src/', 'src//'), '/home/dev/project/' + path,
      path.toUpperCase()
    ]) {
      expect(resolveGraphNodeId(index, ref), ref).toBe(target.id)
    }
    expect(normalizeGraphPath('./src/../src/./a.ts')).toBe('src/a.ts')
    expect(resolveGraphNodeId(index, '')).toBeNull()
    expect(resolveGraphNodeId(index, 'missing/unknown.ts')).toBeNull()
  })

  it('falls back to the containing module only in module overview', () => {
    const doc = largeDocument()
    const moduleDoc = {
      ...doc,
      nodes: [{ ...doc.nodes[0]!, id: 'module:src/module-5', path: 'src/module-5', label: 'module-5' }],
      edges: [],
      summary: { ...doc.summary, nodes: 1, edges: 0, files: 1 }
    } as GraphDocument
    expect(resolveGraphNodeId(indexGraph(moduleDoc), './src/module-5/file-77.ts')).toBe('module:src/module-5')
  })
})
