import { afterEach, describe, expect, it } from 'vitest'
import type { GraphDocument } from '../../src/viewer/graph-types'
import { defaultFilters, emptyViewState, indexGraph, pinPath } from '../../src/viewer/overview'
import { buildChordOverview, buildFlowOverview } from '../../src/viewer/layout/chord-flow'
import { STYLE_NODE_HEIGHT as H, STYLE_NODE_WIDTH as W, styleEdgePath } from '../../src/viewer/layout/graph-styles'
import { CHORD_FLOW_MESSAGES } from '../../src/viewer/chord-flow-messages'
import { GRAPH_STYLE_MESSAGES } from '../../src/viewer/graph-style-messages'
import { GRAPH_STYLE_KEY, localGraphStylePrefs } from '../../src/services/graph-style-pref'
import { HARD_EDGE_CAP, INITIAL_NODE_CAP } from '../../src/viewer/caps'

function fixture(reverse = false) {
  const paths = ['src/main.ts', 'src/api/a.ts', 'src/api/b.ts', 'src/db/store.ts']
  const nodes: Record<string, unknown>[] = paths.map(path => ({
    id: 'file:' + path, kind: 'file', path, label: path.split('/').pop(), language: 'typescript'
  }))
  nodes.push({ id: 'unresolved:missing', kind: 'unresolved', label: './missing', reason: 'not-found' })
  const edge = (source: string, target: string, provenance = 'EXTRACTED') => ({
    source: source.startsWith('unresolved:') ? source : 'file:' + source,
    target: target.startsWith('unresolved:') ? target : 'file:' + target,
    type: 'imports', provenance, importKind: 'static', typeOnly: false,
    span: { start: { line: 1, col: 1 }, end: { line: 1, col: 2 } }
  })
  const edges = [
    edge('src/main.ts', 'src/api/a.ts'),
    edge('src/api/a.ts', 'src/api/b.ts'),
    edge('src/api/b.ts', 'src/api/a.ts'),
    edge('src/api/a.ts', 'src/db/store.ts'),
    edge('src/main.ts', 'src/db/store.ts', 'INFERRED'),
    edge('src/db/store.ts', 'unresolved:missing')
  ]
  return indexGraph({
    schemaVersion: '1.1.0',
    summary: { nodes: nodes.length, edges: edges.length, files: paths.length },
    coverage: {},
    nodes: reverse ? [...nodes].reverse() : nodes,
    edges: reverse ? [...edges].reverse() : edges,
    architecture: {
      config: 'architecture.yaml',
      modules: [{ name: 'api', paths: ['src/api/**'] }, { name: 'db', paths: ['src/db/**'] }],
      unassigned: [],
      findings: [{ from: 'src/api/a.ts', to: 'src/db/store.ts', edgeKind: 'imports', file: 'src/api/a.ts', line: 1, rule: 'deny-list', provenance: 'EXTRACTED' }],
      summary: { violations: 1, unassigned: 0, unassignedFiles: 0 }
    }
  } as unknown as GraphDocument)
}

function large(count: number, dense = false) {
  const nodes = Array.from({ length: count }, (_, i) => {
    const path = 'src/pkg' + (i % 6) + '/file' + i + '.ts'
    return { id: 'file:' + path, kind: 'file', path, label: 'file' + i + '.ts', language: 'typescript' }
  })
  const edges: Record<string, unknown>[] = []
  for (let step = 1; step <= (dense ? 18 : 1); step++) {
    for (let i = 0; i < count; i++) {
      edges.push({
        source: nodes[i]!.id, target: nodes[(i + step) % count]!.id,
        type: 'imports', provenance: 'EXTRACTED', importKind: 'static', typeOnly: false
      })
    }
  }
  return indexGraph({
    schemaVersion: '1.0.0', summary: { nodes: nodes.length, edges: edges.length, files: count },
    coverage: {}, nodes, edges
  } as unknown as GraphDocument)
}


afterEach(() => window.localStorage.clear())

describe('chord and flow layouts', () => {
  it('places directory groups contiguously on a deterministic circle', () => {
    const a = buildChordOverview(fixture(), emptyViewState(), defaultFilters())
    const b = buildChordOverview(fixture(true), emptyViewState(), defaultFilters())
    expect([...a.positions]).toEqual([...b.positions])
    expect(a.decoration).toEqual(b.decoration)
    expect(a.edges).toEqual(b.edges)
    expect(a.decoration.groups.map(g => g.name)).toEqual(['src', 'src/api', 'src/db', '\u0000external'])
    const radii = [...a.positions.values()].map(p => Math.hypot(p.x + W / 2, p.y + H / 2))
    for (const radius of radii) expect(radius).toBeCloseTo(radii[0]!, 0)
    expect(a.decoration.groups.find(g => g.name === 'src/api')).toMatchObject({ count: 2, violations: 1 })
    expect(a.edges.find(e => e.source === 'file:src/api/a.ts' && e.target === 'file:src/api/b.ts')?.styleRoute?.cycle).toBe(true)
    expect(a.edges.find(e => e.source === 'file:src/api/a.ts' && e.target === 'file:src/db/store.ts')?.styleRoute?.violation).toBe(true)
    for (const e of a.edges) {
      const route = e.styleRoute!
      const path = styleEdgePath(route)
      expect(path.path).toMatch(/^M.*C/)
      expect(path.path).not.toMatch(/NaN|Infinity/)
      const sx = route.source.x + W / 2, sy = route.source.y + H / 2
      const tx = route.target.x + W / 2, ty = route.target.y + H / 2
      expect(Math.hypot(path.labelX, path.labelY)).toBeLessThanOrEqual(Math.hypot((sx + tx) / 2, (sy + ty) / 2) + 15)
    }
  })

  it('orders flow from the entry through dependency steps to external targets', () => {
    const a = buildFlowOverview(fixture(), emptyViewState(), defaultFilters())
    const b = buildFlowOverview(fixture(true), emptyViewState(), defaultFilters())
    expect([...a.positions]).toEqual([...b.positions])
    expect(a.edges).toEqual(b.edges)
    const depth = (id: string) => a.nodes.find(n => n.id === id)!.depth
    expect(depth('file:src/main.ts')).toBe(0)
    expect(depth('file:src/api/a.ts')).toBe(1)
    expect(depth('file:src/api/b.ts')).toBe(2)
    expect(a.decoration.groups.at(-1)?.kind).toBe('external')
    for (const e of a.edges) {
      const s = a.positions.get(e.source)!, t = a.positions.get(e.target)!
      if (e.styleRoute!.reverse) {
        expect(t.x).toBeLessThanOrEqual(s.x)
        expect(styleEdgePath(e.styleRoute!).labelY).toBeLessThan(0)
      } else expect(t.x).toBeGreaterThan(s.x)
    }
    expect(a.edges.filter(e => e.styleRoute?.reverse).map(e => [e.source, e.target]))
      .toEqual([['file:src/api/b.ts', 'file:src/api/a.ts']])
  })

  for (const [name, build] of [['chord', buildChordOverview], ['flow', buildFlowOverview]] as const) {
    it(name + ' mirrors RTL, separates nodes, and handles empty graphs', () => {
      const a = build(fixture(), emptyViewState(), defaultFilters())
      const b = build(fixture(), emptyViewState(), defaultFilters(), null, { rtl: true })
      for (const [id, p] of a.positions) expect(b.positions.get(id)!.x).toBeCloseTo(-p.x - W)
      for (const e of a.edges) {
        const other = b.edges.find(x => x.id === e.id)!
        expect(styleEdgePath(other.styleRoute!).labelX).toBeCloseTo(-styleEdgePath(e.styleRoute!).labelX)
      }
      const pts = [...a.positions.values()]
      for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
        expect(Math.abs(pts[i]!.x - pts[j]!.x) >= W || Math.abs(pts[i]!.y - pts[j]!.y) >= H).toBe(true)
      }
      const empty = indexGraph({ schemaVersion: '1.0.0', summary: { nodes: 0, edges: 0, files: 0 }, coverage: {}, nodes: [], edges: [] } as unknown as GraphDocument)
      expect(build(empty, emptyViewState(), defaultFilters()).nodes).toEqual([])
    })

    it(name + ' caps dense edges and reveals pinned files', () => {
      const dense = build(large(78, true), emptyViewState(), defaultFilters())
      expect(dense.edges).toHaveLength(HARD_EDGE_CAP)
      expect(dense.edgesOmittedByCap).toBeGreaterThan(0)
      const index = large(INITIAL_NODE_CAP + 5)
      const initial = build(index, emptyViewState(), defaultFilters())
      const missing = [...index.nodesById.keys()].find(id => id.startsWith('file:') && !initial.positions.has(id))!
      expect(missing).toBeTruthy()
      const pinned = build(index, pinPath(index, emptyViewState(), missing), defaultFilters())
      expect(pinned.positions.has(missing)).toBe(true)
    })
  }

  it('persists both styles and provides translations for every locale', () => {
    for (const style of ['chord', 'flow'] as const) {
      localGraphStylePrefs.write(style)
      expect(window.localStorage.getItem(GRAPH_STYLE_KEY)).toBe(style)
      expect(localGraphStylePrefs.read()).toBe(style)
    }
    expect(Object.keys(CHORD_FLOW_MESSAGES).sort()).toEqual(['en', 'es', 'fr', 'hi', 'it', 'ja', 'nl', 'pt', 'ur', 'zh-Hans'].sort())
    for (const [locale, messages] of Object.entries(CHORD_FLOW_MESSAGES)) {
      expect(Object.keys(messages).sort()).toEqual(Object.keys(CHORD_FLOW_MESSAGES.en).sort())
      for (const [key, value] of Object.entries(messages)) {
        expect(value.trim().length).toBeGreaterThan(0)
        expect(GRAPH_STYLE_MESSAGES[locale as keyof typeof GRAPH_STYLE_MESSAGES][key as keyof typeof messages]).toBe(value)
      }
    }
  })
})

