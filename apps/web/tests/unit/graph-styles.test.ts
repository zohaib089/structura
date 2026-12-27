import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GraphDocument } from '../../src/viewer/graph-types'
import { defaultFilters, emptyViewState, indexGraph } from '../../src/viewer/overview'
import {
  buildFolderTreeOverview, buildLayeredOverview, dependencyTiers,
  STYLE_NODE_HEIGHT, STYLE_NODE_WIDTH, styleEdgePath, type StyleOverview
} from '../../src/viewer/layout/graph-styles'
import { GRAPH_STYLE_MESSAGES, graphStyleMessages } from '../../src/viewer/graph-style-messages'
import { GRAPH_STYLE_KEY, localGraphStylePrefs } from '../../src/services/graph-style-pref'
import type { GraphLayout } from '../../src/viewer/overview'

const files = ['src/main.ts', 'src/api/client.ts', 'src/api/cache.ts', 'src/db/store.ts']
const imports: [string, string][] = [
  ['src/main.ts', 'src/api/client.ts'],
  ['src/main.ts', 'src/api/cache.ts'],
  ['src/api/client.ts', 'src/db/store.ts'],
  ['src/api/cache.ts', 'src/api/client.ts']
]
function graph(reverse = false, declared = false, list = files) {
  const nodes = list.map((path) => ({
    id: 'file:' + path, kind: 'file', path, label: path.split('/').pop(), language: 'typescript',
    ...(declared ? { module: path === 'src/main.ts' ? 'entry' : path.includes('/api/') ? 'api' : 'db' } : {})
  }))
  const edges = imports.filter(([s, t]) => list.includes(s) && list.includes(t)).map(([s, t]) => ({
    source: 'file:' + s, target: 'file:' + t, type: 'imports', provenance: 'EXTRACTED',
    importKind: 'static', typeOnly: false
  }))
  const document = {
    schemaVersion: '1.0.0', summary: { nodes: nodes.length, edges: edges.length }, coverage: {},
    nodes: reverse ? [...nodes].reverse() : nodes,
    edges: reverse ? [...edges].reverse() : edges,
    ...(declared ? {
      architecture: {
        config: 'architecture.yaml',
        modules: [
          { name: 'entry', paths: ['src/main.ts'] },
          { name: 'db', paths: ['src/db/store.ts'] },
          { name: 'api', paths: ['src/api/client.ts', 'src/api/cache.ts'] }
        ],
        unassigned: [],
        findings: [{ from: 'api', to: 'db', edgeKind: 'imports', file: 'src/api/client.ts', line: 1, rule: 'deny-list', provenance: 'EXTRACTED' }],
        summary: { violations: 1, unassignedFiles: 0 }
      }
    } : {})
  } as unknown as GraphDocument
  return indexGraph(document)
}
const layered = (reverse = false, declared = false, rtl = false) =>
  buildLayeredOverview(graph(reverse, declared), emptyViewState(), defaultFilters(), null, { rtl })
const tree = (reverse = false, declared = false, rtl = false) =>
  buildFolderTreeOverview(graph(reverse, declared), emptyViewState(), defaultFilters(), null, { rtl })
const pos = (m: StyleOverview, path: string) => m.positions.get('file:' + path)!

function expectNoOverlap(m: StyleOverview) {
  for (let i = 0; i < m.nodes.length; i++) {
    const a = m.positions.get(m.nodes[i]!.id)!
    expect(Number.isFinite(a.x) && Number.isFinite(a.y)).toBe(true)
    for (let j = i + 1; j < m.nodes.length; j++) {
      const b = m.positions.get(m.nodes[j]!.id)!
      const overlap = Math.abs(a.x - b.x) < STYLE_NODE_WIDTH && Math.abs(a.y - b.y) < STYLE_NODE_HEIGHT
      expect(overlap, m.nodes[i]!.id + ' overlaps ' + m.nodes[j]!.id).toBe(false)
    }
  }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  window.localStorage.clear()
})

describe('layered graph style', () => {
  it('places dependencies in top-to-bottom depth tiers', () => {
    const m = layered()
    expect(pos(m, 'src/main.ts').y).toBeLessThan(pos(m, 'src/api/cache.ts').y)
    expect(pos(m, 'src/api/cache.ts').y).toBeLessThan(pos(m, 'src/api/client.ts').y)
    expect(pos(m, 'src/api/client.ts').y).toBeLessThan(pos(m, 'src/db/store.ts').y)
    expect(m.decoration.groups[0]!.kind).toBe('entry')
    expectNoOverlap(m)
    for (const e of m.edges) expect(styleEdgePath(e.styleRoute!).path).toMatch(/^M.*C/)
  })

  it('uses declared architecture order and marks rule breaks', () => {
    const m = layered(false, true)
    expect(m.decoration.groups.map(g => g.name)).toEqual(['entry', 'db', 'api'])
    const broken = m.edges.filter(e => e.styleRoute?.violation)
    expect(broken.map(e => [e.source, e.target])).toEqual([['file:src/api/client.ts', 'file:src/db/store.ts']])
    expect(m.decoration.groups[2]!.violations).toBe(1)
  })

  it('terminates on cycles and includes disconnected files', () => {
    const depths = dependencyTiers(['a', 'b', 'c', 'd'], [
      { source: 'a', target: 'b' }, { source: 'b', target: 'c' }, { source: 'c', target: 'a' }
    ], 'a')
    expect([...depths.keys()].sort()).toEqual(['a', 'b', 'c', 'd'])
    expect(depths.get('a')).toBe(0)
    expect(depths.get('b')).toBe(1)
    expect(depths.get('c')).toBe(2)
  })
})

describe('folder tree graph style', () => {
  it('groups files under directory headers and draws hierarchy branches', () => {
    const m = tree()
    const folders = m.nodes.filter(n => n.styleFolder)
    expect(folders.some(n => n.label.includes('api'))).toBe(true)
    expect(folders.some(n => n.label.includes('db'))).toBe(true)
    expect(m.nodes.filter(n => !n.styleFolder).map(n => n.id).sort()).toEqual(files.map(f => 'file:' + f).sort())
    expect(pos(m, 'src/api/client.ts').x).toBe(pos(m, 'src/api/cache.ts').x)
    expect(m.decoration.branches.length).toBeGreaterThan(0)
    expect(m.edges).toHaveLength(imports.length)
    for (const e of m.edges) {
      expect(e.styleRoute!.style).toBe('tree')
      expect(styleEdgePath(e.styleRoute!).path).toMatch(/^M.*C/)
    }
    expectNoOverlap(m)
  })

  it('marks architecture violations', () => {
    expect(tree(false, true).edges.filter(e => e.styleRoute?.violation)).toHaveLength(1)
  })
})

describe.each([['layered', layered], ['tree', tree]] as const)('%s stability', (name, build) => {
  it('is deterministic regardless of input order', () => {
    const a = build(false)
    const b = build(true)
    expect([...a.positions.entries()]).toEqual([...b.positions.entries()])
    expect(a.decoration).toEqual(b.decoration)
  })

  it('mirrors horizontal positions for RTL', () => {
    const a = build(false, false, false)
    const b = build(false, false, true)
    for (const [id, p] of a.positions) {
      expect(b.positions.get(id)!.x).toBeCloseTo(-p.x - STYLE_NODE_WIDTH)
      expect(b.positions.get(id)!.y).toBeCloseTo(p.y)
    }
  })

  it('handles empty graphs and expands capped graphs', () => {
    const fn = name === 'layered' ? buildLayeredOverview : buildFolderTreeOverview
    const empty = fn(graph(false, false, []), emptyViewState(), defaultFilters())
    expect(empty.nodes.filter(n => !n.styleFolder)).toHaveLength(0)
    const many = Array.from({ length: 400 }, (_, i) => 'src/pkg' + (i % 8) + '/file' + i + '.ts')
    const index = graph(false, false, many)
    const capped = fn(index, emptyViewState(), defaultFilters())
    const more = capped.nodes.find(n => n.more)!
    expect(more.id).toBe('lmore:style:' + name)
    const expanded = fn(index, { ...emptyViewState(), revealed: { [more.id]: 50 } }, defaultFilters())
    expect(expanded.nodes.filter(n => !n.styleFolder && !n.more).length)
      .toBe(capped.nodes.filter(n => !n.styleFolder && !n.more).length + 50)
  })
})

describe('graph style persistence', () => {
  it('stores and restores every style', () => {
    expect(localGraphStylePrefs.read()).toBeNull()
    for (const style of ['radial', 'linear', 'layered', 'tree'] as GraphLayout[]) {
      localGraphStylePrefs.write(style)
      expect(window.localStorage.getItem(GRAPH_STYLE_KEY)).toBe(style)
      expect(localGraphStylePrefs.read()).toBe(style)
    }
  })

  it('ignores invalid values and unavailable storage', () => {
    window.localStorage.setItem(GRAPH_STYLE_KEY, 'unknown')
    expect(localGraphStylePrefs.read()).toBeNull()
    vi.stubGlobal('localStorage', {
      getItem() { throw new Error('blocked') },
      setItem() { throw new Error('blocked') }
    })
    expect(localGraphStylePrefs.read()).toBeNull()
    expect(() => localGraphStylePrefs.write('tree')).not.toThrow()
  })
})

describe('graph style translations', () => {
  it('provides every label and placeholder in all ten locales', () => {
    const locales = ['en', 'pt', 'it', 'fr', 'nl', 'es', 'ja', 'zh-Hans', 'hi', 'ur'] as const
    expect(Object.keys(GRAPH_STYLE_MESSAGES).sort()).toEqual([...locales].sort())
    const en = GRAPH_STYLE_MESSAGES.en
    const placeholders = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort()
    for (const locale of locales) {
      const messages = graphStyleMessages(locale)
      expect(Object.keys(messages).sort()).toEqual(Object.keys(en).sort())
      for (const key of Object.keys(en) as (keyof typeof en)[]) {
        expect(messages[key].trim(), locale + '.' + key).not.toBe('')
        expect(placeholders(messages[key]), locale + '.' + key).toEqual(placeholders(en[key]))
      }
    }
  })
})
