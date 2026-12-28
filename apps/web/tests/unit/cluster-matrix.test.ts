import { afterEach, describe, expect, it } from 'vitest'
import type { GraphDocument } from '../../src/viewer/graph-types'
import { defaultFilters, emptyViewState, indexGraph, pinPath } from '../../src/viewer/overview'
import {
  buildClusterOverview, buildDependencyMatrix, buildMatrixOverview, defaultMatrixMode, matrixKey, matrixWindow
} from '../../src/viewer/layout/cluster-matrix'
import { STYLE_NODE_HEIGHT, STYLE_NODE_WIDTH, styleEdgePath } from '../../src/viewer/layout/graph-styles'
import { CLUSTER_MATRIX_MESSAGES } from '../../src/viewer/cluster-matrix-messages'
import { GRAPH_STYLE_KEY, localGraphStylePrefs } from '../../src/services/graph-style-pref'
import { HARD_EDGE_CAP } from '../../src/viewer/caps'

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

describe('cluster layout', () => {
  it('groups files by directory and produces deterministic, separated positions', () => {
    const a = buildClusterOverview(fixture(), emptyViewState(), defaultFilters())
    const b = buildClusterOverview(fixture(true), emptyViewState(), defaultFilters())
    expect([...a.positions]).toEqual([...b.positions])
    expect(a.decoration).toEqual(b.decoration)
    expect(a.decoration.groups.map(g => g.name).sort()).toEqual(['\u0000external', 'src', 'src/api', 'src/db'].sort())
    const api = a.decoration.groups.find(g => g.name === 'src/api')!
    expect(api.count).toBe(2)
    expect(api.violations).toBe(1)
    for (const g of a.decoration.groups) {
      for (const other of a.decoration.groups) {
        if (g === other) continue
        const separated = g.x + g.width <= other.x || other.x + other.width <= g.x ||
          g.y + g.height <= other.y || other.y + other.height <= g.y
        expect(separated, g.name + ' / ' + other.name).toBe(true)
      }
    }
    for (let i = 0; i < a.nodes.length; i++) {
      const p = a.positions.get(a.nodes[i]!.id)!
      expect(a.decoration.groups.some(g =>
        p.x >= g.x && p.y >= g.y && p.x + STYLE_NODE_WIDTH <= g.x + g.width && p.y + STYLE_NODE_HEIGHT <= g.y + g.height
      )).toBe(true)
      for (let j = i + 1; j < a.nodes.length; j++) {
        const q = a.positions.get(a.nodes[j]!.id)!
        expect(Math.abs(p.x - q.x) >= STYLE_NODE_WIDTH || Math.abs(p.y - q.y) >= STYLE_NODE_HEIGHT).toBe(true)
      }
    }
    for (const e of a.edges) expect(styleEdgePath(e.styleRoute!).path).toMatch(/^M.*C/)
  })

  it('mirrors RTL positions and handles empty graphs', () => {
    const a = buildClusterOverview(fixture(), emptyViewState(), defaultFilters())
    const b = buildClusterOverview(fixture(), emptyViewState(), defaultFilters(), null, { rtl: true })
    for (const [id, p] of a.positions) expect(b.positions.get(id)!.x).toBeCloseTo(-p.x - STYLE_NODE_WIDTH)
    const empty = indexGraph({ schemaVersion: '1.0.0', summary: { nodes: 0, edges: 0, files: 0 }, coverage: {}, nodes: [], edges: [] } as unknown as GraphDocument)
    expect(buildClusterOverview(empty, emptyViewState(), defaultFilters()).nodes).toEqual([])
    expect(buildDependencyMatrix(buildMatrixOverview(empty, emptyViewState(), defaultFilters()).matrixSource, 'files').axes).toEqual([])
  })

  it('caps dense edges and reveals pinned files beyond the node cap', () => {
    const dense = buildClusterOverview(large(78, true), emptyViewState(), defaultFilters())
    expect(dense.nodes).toHaveLength(78)
    expect(dense.edges).toHaveLength(HARD_EDGE_CAP)
    expect(dense.edgesOmittedByCap).toBe(78 * 18 - HARD_EDGE_CAP)
    expect(dense.allBudgetEdges).toHaveLength(78 * 18)

    const index = large(400)
    const initial = buildClusterOverview(index, emptyViewState(), defaultFilters())
    const hidden = [...index.nodesById.keys()].find(id => !initial.positions.has(id))!
    expect(hidden).toBeTruthy()
    const revealed = buildClusterOverview(index, pinPath(index, emptyViewState(), hidden), defaultFilters())
    expect(revealed.positions.has(hidden)).toBe(true)
  })
})

describe('dependency matrix', () => {
  it('classifies directed dependencies and aggregates them by directory', () => {
    const overview = buildMatrixOverview(fixture(), emptyViewState(), defaultFilters())
    const files = buildDependencyMatrix(overview.matrixSource, 'files')
    const cell = (s: string, t: string) => files.cells.get(matrixKey(s.startsWith('unresolved:') ? s : 'file:' + s, t.startsWith('unresolved:') ? t : 'file:' + t))
    expect(cell('src/main.ts', 'src/api/a.ts')?.relation).toBe('normal')
    expect(cell('src/api/a.ts', 'src/main.ts')).toBeUndefined()
    expect(cell('src/api/a.ts', 'src/api/b.ts')?.relation).toBe('cycle')
    expect(cell('src/api/a.ts', 'src/db/store.ts')?.relation).toBe('violation')
    expect(cell('src/main.ts', 'src/db/store.ts')?.relation).toBe('uncertain')
    expect(cell('src/db/store.ts', 'unresolved:missing')?.relation).toBe('uncertain')

    const groups = buildDependencyMatrix(overview.matrixSource, 'groups')
    expect(groups.axes).toHaveLength(4)
    const api = groups.axes.find(a => a.path === 'src/api')!
    const db = groups.axes.find(a => a.path === 'src/db')!
    expect(api.members).toHaveLength(2)
    expect(groups.cells.get(matrixKey(api.id, api.id))).toMatchObject({ count: 2, relation: 'cycle' })
    expect(groups.cells.get(matrixKey(api.id, db.id))).toMatchObject({ count: 1, relation: 'violation' })
    expect([...groups.cells.values()].reduce((sum, c) => sum + c.count, 0)).toBe(6)
  })

  it('respects filters and bounds the rendered window for large graphs', () => {
    const filters = defaultFilters()
    filters.provenance.inferred = false
    const filtered = buildDependencyMatrix(buildMatrixOverview(fixture(), emptyViewState(), filters).matrixSource, 'files')
    expect(filtered.cells.has(matrixKey('file:src/main.ts', 'file:src/db/store.ts'))).toBe(false)

    expect(defaultMatrixMode(24)).toBe('files')
    expect(defaultMatrixMode(78)).toBe('groups')
    const overview = buildMatrixOverview(large(400), emptyViewState(), defaultFilters())
    expect(buildDependencyMatrix(overview.matrixSource, 'files').axes).toHaveLength(400)
    expect(buildDependencyMatrix(overview.matrixSource, 'groups').axes).toHaveLength(6)
    expect(matrixWindow(0, 300, 30, 400)).toEqual({ start: 0, end: 13 })
    const end = matrixWindow(100000, 300, 30, 400)
    expect(end.end).toBe(400)
    expect(matrixWindow(0, 300, 30, 0)).toEqual({ start: 0, end: 0 })
  })

  it('persists both new styles and translates their labels into ten locales', () => {
    for (const style of ['cluster', 'matrix'] as const) {
      localGraphStylePrefs.write(style)
      expect(window.localStorage.getItem(GRAPH_STYLE_KEY)).toBe(style)
      expect(localGraphStylePrefs.read()).toBe(style)
    }
    const locales = ['en', 'pt', 'it', 'fr', 'nl', 'es', 'ja', 'zh-Hans', 'hi', 'ur'] as const
    expect(Object.keys(CLUSTER_MATRIX_MESSAGES).sort()).toEqual([...locales].sort())
    const en = CLUSTER_MATRIX_MESSAGES.en
    for (const locale of locales) {
      const messages = CLUSTER_MATRIX_MESSAGES[locale]
      expect(Object.keys(messages).sort()).toEqual(Object.keys(en).sort())
      for (const key of Object.keys(en) as (keyof typeof en)[]) {
        expect(messages[key].trim(), locale + '.' + key).not.toBe('')
        expect(messages[key].includes('{n}'), locale + '.' + key).toBe(en[key].includes('{n}'))
      }
    }
  })
})
