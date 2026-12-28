import type { GraphNode } from '../graph-types'
import {
  addBundle, compareUtf16 as cmp, toEdgeModel,
  type Bundle, type GraphIndex, type OverviewEdgeModel, type OverviewNodeModel, type ViewFilters, type ViewState
} from '../overview'
import { packClusters, relaxCluster } from './cluster-force'
import {
  finishStyleOverview as finish, prepare, STYLE_NODE_HEIGHT as H, STYLE_NODE_WIDTH as W,
  styleFolderOf as folderOf, styleIsExternal as isExternal, styleModelNode as modelNode,
  styleModuleOf as moduleOf, styleMoreNode as moreNode, stylePathOf as pathOf,
  type StyleGroup, type StyleOptions, type StyleOverview
} from './graph-styles'

export interface GraphDirectoryGroup {
  id: string
  kind: StyleGroup['kind']
  name: string
  members: string[]
}

/** Directory groups; module-overview nodes are grouped by their declared module or own path. */
export function directoryGroups(index: GraphIndex, ids: readonly string[]): GraphDirectoryGroup[] {
  const sorted = [...ids].sort(cmp)
  const folders = new Map<string, string>()
  for (const id of sorted) {
    const n: GraphNode | undefined = index.nodesById.get(id)
    if (isExternal(n)) folders.set(id, '\u0000external')
    else if (id.startsWith('module:') || n?.kind === 'directory') {
      const p = pathOf(n).replace(/\/+$/, '')
      folders.set(id, p && p !== '.' ? p : (moduleOf(n) ?? '.'))
    } else {
      const folder = folderOf(n)
      const mod = moduleOf(n)
      folders.set(id, !pathOf(n) && mod ? mod : folder)
    }
  }

  // Very fragmented projects are grouped at a shallower directory level.
  const distinct = new Set(folders.values())
  let depth = Infinity
  if (distinct.size > 24) {
    for (let d = 1; d <= 12; d++) {
      const level = new Set([...distinct].map((f) => f.split('/').slice(0, d).join('/')))
      if (level.size > 24) break
      depth = d
    }
    if (depth === Infinity) depth = 1
  }

  const groups = new Map<string, GraphDirectoryGroup>()
  for (const id of sorted) {
    const original = folders.get(id)!
    const name = Number.isFinite(depth) ? original.split('/').slice(0, depth).join('/') : original
    let group = groups.get(name)
    if (!group) {
      group = {
        id: `cluster-group:${name}`,
        kind: name === '\u0000external' ? 'external' : name === '.' ? 'root' : 'folder',
        name, members: []
      }
      groups.set(name, group)
    }
    group.members.push(id)
  }
  return [...groups.values()].sort((a, b) =>
    Number(a.kind === 'external') - Number(b.kind === 'external') ||
    Number(b.kind === 'root') - Number(a.kind === 'root') || cmp(a.name, b.name))
}

export function buildClusterOverview(
  index: GraphIndex, state: ViewState, filters: ViewFilters,
  focus: ReadonlySet<string> | null = null, options: StyleOptions = {}
): StyleOverview {
  const p = prepare(index, state, filters, 'cluster')
  const grouped = directoryGroups(index, p.ids)
  if (p.hidden.length) {
    grouped.push({ id: 'cluster-group:more', kind: 'unassigned', name: '', members: [p.moreId] })
  }
  const groupOf = new Map<string, string>()
  for (const group of grouped) for (const id of group.members) groupOf.set(id, group.id)

  const local = new Map<string, Map<string, { x: number; y: number }>>()
  const items = grouped.map((group) => {
    const members = new Set(group.members)
    const internal = p.edges.filter((e) => members.has(e.source) && members.has(e.target))
    const points = relaxCluster(group.members, internal, W, H, options.phone)
    local.set(group.id, points)
    let maxX = 0, maxY = 0
    for (const point of points.values()) {
      maxX = Math.max(maxX, point.x + W)
      maxY = Math.max(maxY, point.y + H)
    }
    const violations = p.edges.some((e) => e.violation && groupOf.get(e.source) === group.id)
    // Extra room at the top keeps translated labels clear of the rounded hull.
    const header = violations ? 112 : 86
    return { id: group.id, width: Math.max(maxX + 48, 236), height: maxY + header + 22, header, maxX }
  })

  const entryGroup = groupOf.get(p.entry)
  const orderedItems = [...items].sort((a, b) => Number(b.id === entryGroup) - Number(a.id === entryGroup))
  const packed = packClusters(orderedItems, p.edges.map((e) => ({
    source: groupOf.get(e.source) ?? '', target: groupOf.get(e.target) ?? ''
  })), options.phone)

  const nodes: OverviewNodeModel[] = []
  const positions = new Map<string, { x: number; y: number }>()
  const groups: StyleGroup[] = []
  grouped.forEach((group, i) => {
    const item = items[i]!
    const at = packed.positions.get(group.id)!
    groups.push({
      id: group.id, kind: group.kind, index: i, name: group.name,
      count: group.members.filter((id) => id !== p.moreId).length,
      violations: 0, x: at.x, y: at.y, width: item.width, height: item.height
    })
    for (const id of group.members) {
      const point = local.get(group.id)!.get(id)!
      positions.set(id, {
        x: at.x + (item.width - item.maxX) / 2 + point.x,
        y: at.y + item.header + point.y
      })
      nodes.push(id === p.moreId ? moreNode(p, 0) : modelNode(index, id, 0, focus))
    }
  })
  const bounds = { x: -12, y: -12, width: packed.width + 24, height: packed.height + 24 }
  return finish(nodes, positions, p, index, 'cluster', options, groups, [], bounds, p.entry, groupOf, new Map())
}

export type MatrixMode = 'files' | 'groups'
export type MatrixRelation = 'normal' | 'uncertain' | 'cycle' | 'violation'

export interface MatrixAxis {
  id: string
  label: string
  path: string
  kind: string
  group: string
  groupKind: StyleGroup['kind']
  members: string[]
}

export interface MatrixCell {
  key: string
  source: string
  target: string
  relation: MatrixRelation
  count: number
  violations: number
  cycle: boolean
  uncertain: boolean
  links: OverviewEdgeModel[]
}

export interface DependencyMatrix {
  mode: MatrixMode
  axes: MatrixAxis[]
  cells: Map<string, MatrixCell>
  linkCount: number
}

export function matrixKey(source: string, target: string): string {
  return JSON.stringify([source, target])
}

export const MATRIX_AUTO_GROUP_THRESHOLD = 60

export function defaultMatrixMode(count: number): MatrixMode {
  return count > MATRIX_AUTO_GROUP_THRESHOLD ? 'groups' : 'files'
}

/** Iterative Tarjan strongly connected components. */
export function cyclicComponents(ids: readonly string[], edges: readonly { source: string; target: string }[]): Map<string, number> {
  const out = new Map<string, string[]>(ids.map((id) => [id, []]))
  for (const e of edges) out.get(e.source)?.push(e.target)
  const seen = new Map<string, number>()
  const low = new Map<string, number>()
  const active = new Set<string>()
  const stack: string[] = []
  const component = new Map<string, number>()
  let counter = 0, components = 0
  for (const start of ids) {
    if (seen.has(start)) continue
    const visit = (id: string) => {
      seen.set(id, counter); low.set(id, counter); counter++
      stack.push(id); active.add(id)
    }
    visit(start)
    const frames = [{ id: start, next: 0 }]
    while (frames.length) {
      const frame = frames[frames.length - 1]!
      const neighbors = out.get(frame.id) ?? []
      if (frame.next < neighbors.length) {
        const next = neighbors[frame.next++]!
        if (!out.has(next)) continue
        if (!seen.has(next)) {
          visit(next)
          frames.push({ id: next, next: 0 })
        } else if (active.has(next)) {
          low.set(frame.id, Math.min(low.get(frame.id)!, seen.get(next)!))
        }
        continue
      }
      frames.pop()
      if (low.get(frame.id) === seen.get(frame.id)) {
        let member: string
        do {
          member = stack.pop()!
          active.delete(member)
          component.set(member, components)
        } while (member !== frame.id)
        components++
      }
      const parent = frames[frames.length - 1]
      if (parent) low.set(parent.id, Math.min(low.get(parent.id)!, low.get(frame.id)!))
    }
  }
  return component
}

interface MatrixSource {
  nodes: OverviewNodeModel[]
  links: (OverviewEdgeModel & { matrixViolation?: boolean })[]
  groups: GraphDirectoryGroup[]
  entry: string
  hiddenEdges: number
}

function matrixSource(index: GraphIndex, state: ViewState, filters: ViewFilters, focus: ReadonlySet<string> | null): MatrixSource {
  const p = prepare(index, state, filters, 'matrix')
  const groups = directoryGroups(index, p.ids)
  const bundles = new Map<string, Bundle>()
  const violations = new Set<string>()
  for (const e of p.edges) {
    addBundle(bundles, e.source, e.target, e.edge, false, index)
    if (e.violation) violations.add(matrixKey(e.source, e.target))
  }
  const links = [...bundles.values()]
    .sort((a, b) => cmp(a.source, b.source) || cmp(a.target, b.target))
    .map((bundle) => ({
      ...toEdgeModel(bundle, new Map(), new Map()),
      role: 'spoke' as const,
      matrixViolation: violations.has(matrixKey(bundle.source, bundle.target))
    }))
  const nodes = groups.flatMap((group) => group.members.map((id) => modelNode(index, id, 0, focus)))
  return { nodes, links, groups, entry: p.entry, hiddenEdges: p.hiddenEdges }
}

export function buildMatrixOverview(
  index: GraphIndex, state: ViewState, filters: ViewFilters,
  focus: ReadonlySet<string> | null = null, options: StyleOptions = {}
): StyleOverview & { matrixSource: MatrixSource } {
  const source = matrixSource(index, state, filters, focus)
  const positions = new Map(source.nodes.map((n, i) => [n.id, { x: 0, y: i * H }]))
  return {
    nodes: source.nodes,
    edges: source.links,
    hiddenNodes: 0,
    hiddenEdges: source.hiddenEdges,
    edgesOmittedByCap: 0,
    positions,
    ringRadii: [],
    labelPlacements: new Map(),
    decoration: {
      style: 'matrix', groups: [], branches: [],
      bounds: { x: 0, y: 0, width: W, height: H },
      core: { x: 0, y: 0 }, rtl: Boolean(options.rtl)
    },
    matrixSource: source
  }
}

export function buildDependencyMatrix(source: MatrixSource, mode: MatrixMode): DependencyMatrix {
  const components = cyclicComponents(source.nodes.map((n) => n.id), source.links)
  const isCycle = (e: OverviewEdgeModel) =>
    components.has(e.source) && components.get(e.source) === components.get(e.target)
  const axes: MatrixAxis[] = []
  const mapping = new Map<string, string>()
  const nodes = new Map(source.nodes.map((n) => [n.id, n]))
  for (const group of source.groups) {
    if (mode === 'groups') {
      axes.push({
        id: group.id, label: group.name, path: group.kind === 'external' ? '' : group.name,
        kind: 'group', group: group.name, groupKind: group.kind, members: [...group.members]
      })
      for (const id of group.members) mapping.set(id, group.id)
    } else {
      for (const id of group.members) {
        const n = nodes.get(id)!
        axes.push({
          id, label: n.label || id, path: n.path || n.label || id,
          kind: n.kind, group: group.name, groupKind: group.kind, members: [id]
        })
        mapping.set(id, id)
      }
    }
  }
  const cells = new Map<string, MatrixCell>()
  for (const link of source.links) {
    const s = mapping.get(link.source), t = mapping.get(link.target)
    if (s === undefined || t === undefined) continue
    const key = matrixKey(s, t)
    let cell = cells.get(key)
    if (!cell) {
      cell = { key, source: s, target: t, relation: 'normal', count: 0, violations: 0, cycle: false, uncertain: false, links: [] }
      cells.set(key, cell)
    }
    cell.count += link.weight
    cell.links.push(link)
    if (link.matrixViolation) cell.violations++
    if (isCycle(link)) cell.cycle = true
    if (link.visual !== 'extracted') cell.uncertain = true
    cell.relation = cell.violations ? 'violation' : cell.cycle ? 'cycle' : cell.uncertain ? 'uncertain' : 'normal'
  }
  return { mode, axes, cells, linkCount: source.links.length }
}

/** Inclusive-exclusive visible window for one virtualized axis. */
export function matrixWindow(scroll: number, viewport: number, size: number, count: number, overscan = 3): { start: number; end: number } {
  const start = Math.max(0, Math.min(count, Math.floor(Math.max(0, scroll) / size) - overscan))
  const end = Math.max(start, Math.min(count, Math.ceil((Math.max(0, scroll) + Math.max(0, viewport)) / size) + overscan))
  return { start, end }
}
