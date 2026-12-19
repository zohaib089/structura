import { describe, expect, it } from 'vitest'
import { moduleRollupToGraph, parseModuleRollup } from '../../src/services/module-graph'

const raw = {
  level: 'module', depth: 2, totalNodes: 40, totalEdges: 90, moduleCount: 2, interModuleEdgeCount: 1,
  modules: [
    { id: 'apps/web', kind: 'module', name: 'apps/web', path: 'apps/web', fileCount: 12, symbolCount: 30, nodeCount: 42, internalEdges: 50, findingCount: 3, highestSeverity: 'warning', entryPaths: [], samplePaths: [] },
    { id: 'apps/api', kind: 'module', name: 'apps/api', path: 'apps/api', fileCount: 8, symbolCount: 20, nodeCount: 28, internalEdges: 30, findingCount: 0, highestSeverity: null, entryPaths: [], samplePaths: [] }
  ],
  edges: [
    { source: 'apps/web', target: 'apps/api', weight: 7, edgeCount: 7, kinds: { imports: 7 } },
    { source: 'apps/web', target: 'missing', weight: 1, edgeCount: 1, kinds: {} }
  ]
}

describe('module graph adapter', () => {
  it('parses the rollup and drops dangling edges', () => {
    const rollup = parseModuleRollup(raw)
    expect(rollup?.modules).toHaveLength(2)
    expect(rollup?.edges).toHaveLength(1)
    expect(rollup?.modules[0].highestSeverity).toBe('warning')
  })

  it('rejects non-module payloads', () => {
    expect(parseModuleRollup({ nodes: [] })).toBeNull()
    expect(parseModuleRollup(null)).toBeNull()
  })

  it('builds a GraphDocument with module nodes, counts and weighted edges', () => {
    const doc = moduleRollupToGraph(parseModuleRollup(raw)!)
    expect(doc.summary).toEqual({ nodes: 2, edges: 1, files: 2 })
    expect(doc.nodes[0]).toMatchObject({ id: 'module:apps/web', kind: 'file', label: 'apps/web', path: 'apps/web', docSummary: '12 files · 30 symbols · 3 findings' })
    expect(doc.edges[0]).toMatchObject({ source: 'module:apps/web', target: 'module:apps/api', type: 'imports', reason: '7 links' })
    expect('confidence' in doc.edges[0]).toBe(false)
    const ids = new Set(doc.nodes.map(n => n.id))
    for (const e of doc.edges) expect(ids.has(e.source) && ids.has(e.target)).toBe(true)
  })

  it('handles an empty rollup', () => {
    const doc = moduleRollupToGraph(parseModuleRollup({ level: 'module', modules: [], edges: [] })!)
    expect(doc.nodes).toEqual([])
    expect(doc.edges).toEqual([])
    expect(doc.coverage.accounting).toEqual({ discovered: 0, accounted: 0 })
  })
})
