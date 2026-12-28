import { HARD_EDGE_CAP, HARD_NODE_CAP, INITIAL_NODE_CAP } from '../caps'
import type { GraphEdge, GraphNode } from '../graph-types'
import {
  addBundle, compareUtf16, defaultStartId, edgePasses, nodeModel, radialNodePasses, toEdgeModel,
  type Bundle, type GraphIndex, type OverviewEdgeModel, type OverviewModel, type OverviewNodeModel,
  type ViewFilters, type ViewState
} from '../overview'

export const STYLE_NODE_WIDTH = 164
export const STYLE_NODE_HEIGHT = 36
type Point = { x: number; y: number }
export interface StyleBox { x: number; y: number; width: number; height: number }
export interface StyleGroup extends StyleBox {
  id: string
  kind: 'entry' | 'tier' | 'module' | 'unassigned' | 'external' | 'folder' | 'root'
  index: number
  name: string
  count: number
  violations: number
  topHeader?: boolean
  sector?: { start: number; end: number; radius: number }
}
export type DecoratedStyle = 'layered' | 'tree' | 'cluster' | 'matrix' | 'chord' | 'flow'
export interface StyleRoute {
  style: DecoratedStyle
  source: Point
  target: Point
  rtl: boolean
  lane: number
  left: number
  right: number
  violation: boolean
  reverse: boolean
  cross: boolean
  cycle?: boolean
  top?: number
}
export interface StyleDecoration {
  style: DecoratedStyle
  groups: StyleGroup[]
  branches: string[]
  bounds: StyleBox
  core: Point
  rtl: boolean
}
export interface StyleOverview extends OverviewModel { decoration: StyleDecoration }
export interface StyleOptions { phone?: boolean; rtl?: boolean; layerOrder?: string[] }

const W = STYLE_NODE_WIDTH
const H = STYLE_NODE_HEIGHT
const cmp = compareUtf16

function pathOf(node: GraphNode | undefined): string {
  if (!node) return ''
  const p = (node as { path?: unknown }).path
  return typeof p === 'string' ? p.replace(/\\/g, '/').replace(/^\.\//, '') : ''
}
function folderOf(node: GraphNode | undefined): string {
  if (!node) return '.'
  if (node.kind === 'external' || node.kind === 'unresolved') return '\u0000external'
  const p = pathOf(node)
  const parts = p.split('/').filter((part) => part && part !== '.')
  parts.pop()
  return parts.length ? parts.join('/') : '.'
}
function moduleOf(node: GraphNode | undefined): string | undefined {
  if (!node) return undefined
  const m = (node as { module?: unknown }).module
  return typeof m === 'string' ? m : undefined
}
function isExternal(node: GraphNode | undefined): boolean {
  return node?.kind === 'external' || node?.kind === 'unresolved'
}
const EXTERNAL = '\u0000external'

interface Prepared {
  ids: string[]
  hidden: string[]
  moreId: string
  edges: { source: string; target: string; edge: GraphEdge; violation: boolean }[]
  hiddenEdges: number
  entry: string
}

export function prepare(index: GraphIndex, state: ViewState, filters: ViewFilters, style: DecoratedStyle): Prepared {
  const all = [...index.nodesById.values()].sort((a, b) => cmp(a.id, b.id))
  const hasFiles = all.some((n) => n.kind === 'file')
  const owner = new Map<string, string>()
  const primary = new Set<string>()
  for (const n of all) {
    if (hasFiles ? n.kind === 'file' : n.kind !== 'directory' && n.kind !== 'symbol' && !isExternal(n)) primary.add(n.id)
  }
  if (primary.size === 0) {
    for (const n of all) if (n.kind !== 'directory' || !hasFiles) primary.add(n.id)
    if (primary.size > 1) primary.delete('dir:.')
  }
  for (const id of primary) owner.set(id, id)
  for (const n of all) {
    if (n.kind === 'symbol' && 'file' in n && typeof n.file === 'string') {
      const file = index.nodesById.has(n.file) ? n.file : `file:${n.file}`
      if (primary.has(file)) owner.set(n.id, file)
    }
    if (isExternal(n)) owner.set(n.id, n.id)
  }

  const findings = index.document.architecture?.findings ?? []
  const findingMap = new Map<string, typeof findings>()
  for (const f of findings) {
    const list = findingMap.get(f.file) ?? []
    list.push(f)
    findingMap.set(f.file, list)
  }
  const isViolation = (source: string, target: string, edge: GraphEdge): boolean => {
    if (!findings.length) return false
    const s = index.nodesById.get(source)
    const t = index.nodesById.get(target)
    const candidates = findingMap.get(pathOf(s)) ?? []
    return candidates.some((f) => {
      if (f.edgeKind !== edge.type) return false
      const fromOk = f.from === (moduleOf(s) ?? 'unassigned') || f.from === source || f.from === pathOf(s)
      const toOk = f.to === (moduleOf(t) ?? 'unassigned') || f.to === target || f.to === pathOf(t)
      if (!fromOk || !toOk) return false
      return !('span' in edge) || !edge.span || edge.span.start.line === f.line
    })
  }

  const allowed = new Set([...primary].filter((id) => radialNodePasses(index, filters, id)))
  for (const n of all) if (isExternal(n) && radialNodePasses(index, filters, n.id)) allowed.add(n.id)

  let hiddenEdges = 0
  const edges: Prepared['edges'] = []
  const linkedExternal = new Set<string>()
  for (const edge of index.document.edges) {
    if (edge.type === 'contains') continue
    const source = owner.get(edge.source)
    const target = owner.get(edge.target)
    if (!source || !target || source === target) continue
    if (!allowed.has(source) || !allowed.has(target) || !edgePasses(index, filters, edge)) {
      hiddenEdges++
      continue
    }
    edges.push({ source, target, edge, violation: isViolation(source, target, edge) })
    if (isExternal(index.nodesById.get(source))) linkedExternal.add(source)
    if (isExternal(index.nodesById.get(target))) linkedExternal.add(target)
  }

  const defaultEntry = defaultStartId(index)
  const mappedEntry = defaultEntry ? owner.get(defaultEntry) : undefined
  const incoming = new Set(edges.map((e) => e.target))
  const sorted = [...allowed].filter((id) => primary.has(id) || linkedExternal.has(id)).sort(cmp)
  const entry = mappedEntry && allowed.has(mappedEntry)
    ? mappedEntry
    : sorted.find((id) => !incoming.has(id) && primary.has(id)) ?? sorted[0] ?? ''

  const moreId = `lmore:style:${style}`
  // The matrix virtualizes both axes, so it can expose every filtered file.
  const cap = style === 'matrix' ? Number.MAX_SAFE_INTEGER : Math.min(HARD_NODE_CAP - 1, INITIAL_NODE_CAP + (state.revealed[moreId] ?? 0))
  let ids = sorted
  let hidden: string[] = []
  if (sorted.length > cap) {
    const priority = new Set<string>([entry])
    if (style === 'cluster' || style === 'chord' || style === 'flow') for (const id of state.pinned) priority.add(id)
    for (const e of edges) if (e.violation) { priority.add(e.source); priority.add(e.target) }
    const degree = new Map<string, number>()
    for (const e of edges) {
      degree.set(e.source, (degree.get(e.source) ?? 0) + 1)
      degree.set(e.target, (degree.get(e.target) ?? 0) + 1)
    }
    const ranked = [...sorted].sort((a, b) =>
      Number(priority.has(b)) - Number(priority.has(a)) ||
      (degree.get(b) ?? 0) - (degree.get(a) ?? 0) || cmp(a, b))
    ids = ranked.slice(0, cap).sort(cmp)
    hidden = ranked.slice(cap).sort(cmp)
  }
  return { ids, hidden, moreId, edges, hiddenEdges, entry }
}

/** Longest-path depth after removing cycle back-edges, starting at the entry point. */
export function dependencyTiers(ids: string[], edges: { source: string; target: string }[], entry: string): Map<string, number> {
  const sorted = [...ids].sort(cmp)
  const out = new Map<string, string[]>(sorted.map((id) => [id, []]))
  const indegree = new Map<string, number>(sorted.map((id) => [id, 0]))
  const seenEdges = new Set<string>()
  for (const e of edges) {
    if (!out.has(e.source) || !out.has(e.target) || e.source === e.target) continue
    const key = JSON.stringify([e.source, e.target])
    if (seenEdges.has(key)) continue
    seenEdges.add(key)
    out.get(e.source)!.push(e.target)
    indegree.set(e.target, (indegree.get(e.target) ?? 0) + 1)
  }
  for (const list of out.values()) list.sort(cmp)

  const roots = sorted.filter((id) => indegree.get(id) === 0)
  const starts = [...new Set([entry, ...roots, ...sorted])].filter((id) => out.has(id))
  const color = new Map<string, number>()
  const dag = new Map<string, string[]>(sorted.map((id) => [id, []]))
  const dagIn = new Map<string, number>(sorted.map((id) => [id, 0]))
  for (const start of starts) {
    if (color.has(start)) continue
    color.set(start, 1)
    const stack = [{ id: start, next: 0 }]
    while (stack.length) {
      const frame = stack[stack.length - 1]!
      const children = out.get(frame.id)!
      if (frame.next >= children.length) {
        color.set(frame.id, 2)
        stack.pop()
        continue
      }
      const child = children[frame.next++]!
      if (color.get(child) === 1) continue
      dag.get(frame.id)!.push(child)
      dagIn.set(child, (dagIn.get(child) ?? 0) + 1)
      if (!color.has(child)) {
        color.set(child, 1)
        stack.push({ id: child, next: 0 })
      }
    }
  }
  const depth = new Map<string, number>(sorted.map((id) => [id, 0]))
  const queue = sorted.filter((id) => dagIn.get(id) === 0)
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i]!
    for (const child of dag.get(id)!) {
      depth.set(child, Math.max(depth.get(child)!, depth.get(id)! + 1))
      dagIn.set(child, dagIn.get(child)! - 1)
      if (dagIn.get(child) === 0) queue.push(child)
    }
  }
  return depth
}

function modelNode(index: GraphIndex, id: string, depth: number, focus: ReadonlySet<string> | null): OverviewNodeModel {
  return { ...nodeModel(index, id, depth, false, focus), cluster: false, expanded: false }
}
function moreNode(p: Prepared, depth: number): OverviewNodeModel {
  return {
    id: p.moreId, label: '', kind: 'more', cluster: false, clusterSize: 0, expanded: false,
    depth, path: '', more: true, remainder: p.hidden.length, internalEdges: 0, dimmed: false
  }
}

function buildEdges(
  index: GraphIndex, p: Prepared, positions: Map<string, Point>, style: DecoratedStyle,
  options: StyleOptions, left: number, right: number,
  groupOf: Map<string, string>, orderOf: Map<string, number>
): { edges: OverviewEdgeModel[]; omitted: number; allEdges: OverviewEdgeModel[] } {
  const hidden = new Set(p.hidden)
  const rep = (id: string) => positions.has(id) ? id : hidden.has(id) ? p.moreId : null
  const bundles = new Map<string, Bundle>()
  const violations = new Set<string>()
  for (const e of p.edges) {
    const s = rep(e.source), t = rep(e.target)
    if (!s || !t || s === t || !positions.has(s) || !positions.has(t)) continue
    addBundle(bundles, s, t, e.edge, false, index)
    if (e.violation) violations.add(JSON.stringify([s, t]))
  }
  const sorted = [...bundles.values()].sort((a, b) => {
    const av = Number(violations.has(JSON.stringify([a.source, a.target])))
    const bv = Number(violations.has(JSON.stringify([b.source, b.target])))
    return bv - av || cmp(a.source, b.source) || cmp(a.target, b.target)
  })
  const retained = style === 'cluster' || style === 'matrix' || style === 'chord' || style === 'flow' ? sorted : sorted.slice(0, HARD_EDGE_CAP)
  const allEdges = retained.map((bundle, i): OverviewEdgeModel => {
    const model = toEdgeModel(bundle, new Map(), new Map())
    const s = positions.get(bundle.source)!, t = positions.get(bundle.target)!
    const violation = violations.has(JSON.stringify([bundle.source, bundle.target]))
    return {
      ...model,
      role: 'spoke',
      styleRoute: {
        style, source: { ...s }, target: { ...t }, rtl: Boolean(options.rtl), lane: i % 5,
        left, right, violation,
        reverse: style === 'layered' && (orderOf.get(bundle.target) ?? 0) <= (orderOf.get(bundle.source) ?? 0),
        cross: groupOf.get(bundle.source) !== groupOf.get(bundle.target)
      }
    }
  })
  const edges = allEdges.slice(0, HARD_EDGE_CAP)
  return { edges, omitted: Math.max(0, sorted.length - edges.length), allEdges }

}

function finish(
  nodes: OverviewNodeModel[], positions: Map<string, Point>, p: Prepared, index: GraphIndex,
  style: DecoratedStyle, options: StyleOptions, groups: StyleGroup[],
  branches: string[], bounds: StyleBox, coreId: string,
  groupOf: Map<string, string>, orderOf: Map<string, number>
): StyleOverview {
  const built = buildEdges(index, p, positions, style, options, bounds.x, bounds.x + bounds.width, groupOf, orderOf)
  for (const group of groups) {
    group.violations = built.edges.filter((e) => e.styleRoute?.violation && groupOf.get(e.source) === group.id).length
  }
  const seen = new Map<string, number>()
  for (const n of nodes) if (n.kind === 'file') seen.set(n.label, (seen.get(n.label) ?? 0) + 1)
  if (style === 'layered') {
    for (const n of nodes) {
      if (n.kind === 'file' && (seen.get(n.label) ?? 0) > 1 && n.path) n.label = n.path.split('/').slice(-2).join('/')
    }
  }
  const corePos = positions.get(coreId) ?? positions.values().next().value ?? { x: 0, y: 0 }
  const core = { x: corePos.x + W / 2, y: corePos.y + H / 2 }
  const rtl = Boolean(options.rtl)
  if (rtl) {
    for (const [id, pos] of positions) positions.set(id, { x: -pos.x - W, y: pos.y })
    for (const g of groups) g.x = -g.x - g.width
    bounds.x = -bounds.x - bounds.width
    core.x = -core.x
  }
  return {
    nodes, edges: built.edges, positions,
    hiddenNodes: p.hidden.length, hiddenEdges: p.hiddenEdges,
    edgesOmittedByCap: style === 'matrix' ? 0 : built.omitted,
    ...((style === 'cluster' || style === 'matrix' || style === 'chord' || style === 'flow') && built.omitted > 0 ? { allBudgetEdges: built.allEdges } : {}),
    ringRadii: [], labelPlacements: new Map(),
    decoration: { style, groups, branches, bounds, core, rtl }
  }
}

/** Architecture tiers: declared module order when available, otherwise dependency depth. */
export function buildLayeredOverview(
  index: GraphIndex, state: ViewState, filters: ViewFilters,
  focus: ReadonlySet<string> | null = null, options: StyleOptions = {}
): StyleOverview {
  const p = prepare(index, state, filters, 'layered')
  const ids = [...p.ids]
  const declared = options.layerOrder ?? index.document.architecture?.modules.map((m) => m.name) ?? []
  const layerOrder = [...new Set(declared)]
  const useDeclared = layerOrder.some((name) => ids.some((id) => moduleOf(index.nodesById.get(id)) === name))
  type Tier = { kind: StyleGroup['kind']; name: string; ids: string[] }
  const tiers: Tier[] = []

  if (useDeclared) {
    const map = new Map<string, string[]>()
    for (const id of ids) {
      const n = index.nodesById.get(id)
      const m = moduleOf(n)
      const key = m !== undefined && layerOrder.includes(m) ? `m:${m}` : isExternal(n) ? 'external' : 'unassigned'
      map.set(key, [...(map.get(key) ?? []), id])
    }
    for (const name of layerOrder) {
      const members = map.get(`m:${name}`)
      if (members?.length) tiers.push({ kind: 'module', name, ids: members })
    }
    if (map.get('unassigned')?.length) tiers.push({ kind: 'unassigned', name: '', ids: map.get('unassigned')! })
    if (map.get('external')?.length) tiers.push({ kind: 'external', name: '', ids: map.get('external')! })
  } else {
    const depths = dependencyTiers(ids, p.edges, p.entry)
    const map = new Map<number, string[]>()
    for (const id of ids) {
      const d = depths.get(id) ?? 0
      map.set(d, [...(map.get(d) ?? []), id])
    }
    tiers.push(...[...map.keys()].sort((a, b) => a - b).map((d) => ({
      kind: d === 0 ? 'entry' as const : 'tier' as const, name: '', ids: map.get(d)!
    })))
  }
  if (p.hidden.length) {
    if (!tiers.length) tiers.push({ kind: 'entry', name: '', ids: [] })
    tiers[tiers.length - 1]!.ids.push(p.moreId)
  }

  const topHeader = Boolean(options.phone)
  const maxCols = options.phone ? 2 : 4
  const largest = Math.max(1, ...tiers.map((t) => Math.min(maxCols, t.ids.length)))
  const gapX = options.phone ? 24 : 26
  const labelW = topHeader ? 0 : 138
  const contentW = Math.max(options.phone ? 360 : 560, largest * W + (largest - 1) * gapX)
  const left = -contentW / 2 - labelW - 20
  const right = contentW / 2 + 20
  const nodes: OverviewNodeModel[] = []
  const positions = new Map<string, Point>()
  const groups: StyleGroup[] = []
  const groupOf = new Map<string, string>()
  const orderOf = new Map<string, number>()
  const incoming = new Map<string, string[]>()
  for (const e of p.edges) incoming.set(e.target, [...(incoming.get(e.target) ?? []), e.source])

  let y = 0
  tiers.forEach((tier, ti) => {
    const bary = (id: string): number => {
      const xs = (incoming.get(id) ?? []).map((s) => positions.get(s)?.x).filter((x): x is number => x !== undefined)
      return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0
    }
    const ordered = [...tier.ids].sort((a, b) => {
      if (a === p.moreId) return 1
      if (b === p.moreId) return -1
      if (a === p.entry) return -1
      if (b === p.entry) return 1
      return bary(a) - bary(b) ||
        cmp(folderOf(index.nodesById.get(a)), folderOf(index.nodesById.get(b))) || cmp(a, b)
    })
    const rows = Math.ceil(ordered.length / maxCols)
    const header = topHeader ? 32 : 0
    const height = header + 28 + H + Math.max(0, rows - 1) * 64
    const groupId = `tier:${ti}`
    groups.push({
      id: groupId, kind: tier.kind, index: ti, name: tier.name,
      count: ordered.filter((id) => id !== p.moreId).length, violations: 0,
      x: left, y, width: right - left, height, topHeader
    })
    ordered.forEach((id, i) => {
      const row = Math.floor(i / maxCols)
      const col = i % maxCols
      const inRow = Math.min(maxCols, ordered.length - row * maxCols)
      const rowW = inRow * W + (inRow - 1) * gapX
      positions.set(id, { x: -rowW / 2 + col * (W + gapX), y: y + header + 14 + row * 64 })
      nodes.push(id === p.moreId ? moreNode(p, ti) : modelNode(index, id, ti, focus))
      groupOf.set(id, groupId)
      orderOf.set(id, ti)
    })
    y += height + 24
  })
  const bounds = { x: left - 12, y: -12, width: right - left + 64, height: Math.max(H, y - 30) + 24 }
  return finish(nodes, positions, p, index, 'layered', options, groups, [], bounds, p.entry, groupOf, orderOf)
}

interface Folder {
  path: string
  name: string
  files: string[]
  children: Map<string, Folder>
  parent: Folder | null
}

/** Directory tree: folder sections packed into columns, with curved dependency arcs between them. */
export function buildFolderTreeOverview(
  index: GraphIndex, state: ViewState, filters: ViewFilters,
  focus: ReadonlySet<string> | null = null, options: StyleOptions = {}
): StyleOverview {
  const p = prepare(index, state, filters, 'tree')
  const root: Folder = { path: '.', name: '.', files: [], children: new Map(), parent: null }
  const ensure = (folder: string): Folder => {
    if (folder === '.') return root
    if (folder === EXTERNAL) {
      let ext = root.children.get(EXTERNAL)
      if (!ext) {
        ext = { path: EXTERNAL, name: '', files: [], children: new Map(), parent: root }
        root.children.set(EXTERNAL, ext)
      }
      return ext
    }
    let current = root
    let path = ''
    for (const part of folder.split('/')) {
      path = path ? `${path}/${part}` : part
      let next = current.children.get(part)
      if (!next) {
        next = { path, name: part, files: [], children: new Map(), parent: current }
        current.children.set(part, next)
      }
      current = next
    }
    return current
  }
  for (const id of p.ids) {
    const n = index.nodesById.get(id)
    // Module overview nodes represent folders themselves.
    if (id.startsWith('module:') && n) {
      const path = pathOf(n).replace(/\/+$/, '')
      const parent = folderOf(n)
      ensure(path === '.' || path === '' ? '.' : parent).files.push(id)
    } else ensure(folderOf(n)).files.push(id)
  }
  if (p.hidden.length) root.files.push(p.moreId)

  // Merge chains that contain only one subdirectory, preserving the full path in the header.
  let top = root
  // Keep external dependencies attached when the repository has a single top-level directory.
  if (root.files.length === 0 && root.children.size === 2 && root.children.has(EXTERNAL)) {
    const only = [...root.children.values()].find((child) => child.path !== EXTERNAL)!
    const ext = root.children.get(EXTERNAL)!
    root.children.delete(EXTERNAL)
    only.children.set(EXTERNAL, ext)
    ext.parent = only
  }
  while (top.files.length === 0 && top.children.size === 1) {
    const only = [...top.children.values()][0]!
    if (only.path === EXTERNAL) break
    only.parent = null
    top = only
  }
  const compress = (f: Folder) => {
    for (const [key, child] of [...f.children]) {
      let current = child
      while (current.files.length === 0 && current.children.size === 1) {
        const only = [...current.children.values()][0]!
        only.name = `${current.name}/${only.name}`
        only.parent = f
        current = only
      }
      f.children.set(key, current)
      compress(current)
    }
  }
  compress(top)

  const folders: Folder[] = []
  const walk = (f: Folder) => {
    folders.push(f)
    const children = [...f.children.values()].sort((a, b) =>
      Number(a.path === EXTERNAL) - Number(b.path === EXTERNAL) || cmp(a.path, b.path))
    for (const child of children) walk(child)
  }
  walk(top)

  const directories = new Map<string, string>()
  for (const n of index.nodesById.values()) if (n.kind === 'directory') directories.set(pathOf(n), n.id)

  const nodes: OverviewNodeModel[] = []
  const positions = new Map<string, Point>()
  const groups: StyleGroup[] = []
  const groupOf = new Map<string, string>()
  const orderOf = new Map<string, number>()
  const folderIds = new Map<Folder, string>()
  const depthOf = (f: Folder): number => {
    let d = 0
    for (let cur = f.parent; cur; cur = cur.parent) d++
    return d
  }

  const addFolder = (f: Folder, x: number, y: number): string => {
    const real = directories.get(f.path)
    const id = real && !p.ids.includes(real) ? real : `gtree-folder:${f.path}`
    const label = f.path === '.' ? '.' : f.path === EXTERNAL ? '' : `${f.name}/`
    const count = countFiles(f)
    nodes.push({
      id, label, kind: 'directory', cluster: false, clusterSize: count, expanded: true,
      depth: depthOf(f), path: f.path === EXTERNAL ? '' : f.path, more: false, remainder: 0,
      internalEdges: 0, dimmed: false, styleFolder: true,
      styleFolderKind: f.path === EXTERNAL ? 'external' : f.path === '.' ? 'root' : 'folder'
    })
    positions.set(id, { x, y })
    folderIds.set(f, id)
    groupOf.set(id, id)
    orderOf.set(id, depthOf(f))
    return id
  }
  const addFile = (id: string, f: Folder, x: number, y: number) => {
    const folderId = folderIds.get(f)!
    positions.set(id, { x, y })
    nodes.push(id === p.moreId ? moreNode(p, depthOf(f) + 1) : modelNode(index, id, depthOf(f) + 1, focus))
    groupOf.set(id, folderId)
    orderOf.set(id, depthOf(f) + 1)
  }

  const rest = folders.slice(1)
  const maxCols = options.phone ? 2 : 4
  const cols = Math.max(1, Math.min(maxCols, rest.length || (top.files.length > 4 ? maxCols : 1)))
  const gapX = options.phone ? 64 : 76
  const pitch = W + gapX
  const totalW = cols * W + (cols - 1) * gapX
  const left = -totalW / 2
  const branches: string[] = []
  const rtl = Boolean(options.rtl)
  const mx = (x: number) => rtl ? -x : x
  const pt = (x: number, y: number) => `${mx(x)},${y}`

  let y = 0
  if (p.ids.length || p.hidden.length) {
    // Root header and its own files share the top area.
    const rootItems = top.files.length + 1
    const rootCols = Math.min(cols, rootItems)
    for (let i = 0; i < rootItems; i++) {
      const row = Math.floor(i / rootCols)
      const col = i % rootCols
      const inRow = Math.min(rootCols, rootItems - row * rootCols)
      const x = -(inRow * W + (inRow - 1) * gapX) / 2 + col * pitch
      const iy = row * 60
      if (i === 0) addFolder(top, x, iy)
      else addFile(top.files[i - 1]!, top, x, iy)
    }
    const rootRows = Math.ceil(rootItems / rootCols)
    const rootId = folderIds.get(top)!
    groups.push({
      id: rootId, kind: top.path === '.' ? 'root' : 'folder', index: 0,
      name: top.path, count: countFiles(top), violations: 0,
      x: left - 14, y: -12, width: totalW + 28, height: rootRows * 60 - 60 + H + 24
    })
    y = rootRows * 60 + 30

    // Pack folder sections into balanced columns, preserving deterministic preorder.
    const heights = Array.from({ length: cols }, () => y)
    rest.forEach((f, i) => {
      let col = i < cols ? i : 0
      if (i >= cols) {
        for (let c = 1; c < cols; c++) if (heights[c]! < heights[col]!) col = c
      }
      const x = left + col * pitch
      const fy0 = heights[col]!
      const id = addFolder(f, x, fy0)
      f.files.sort((a, b) => cmp(pathOf(index.nodesById.get(a)), pathOf(index.nodesById.get(b))) || cmp(a, b))
      f.files.forEach((file, j) => {
        const fy = fy0 + 48 + j * 46
        addFile(file, f, x + 12, fy)
        branches.push(`M${pt(x + 2, fy0 + H)} L${pt(x + 2, fy + H / 2 - 8)} Q${pt(x + 2, fy + H / 2)} ${pt(x + 12, fy + H / 2)}`)
      })
      const height = 48 + f.files.length * 46
      const boxH = f.files.length ? height - 12 : H
      groups.push({
        id, kind: f.path === EXTERNAL ? 'external' : 'folder', index: depthOf(f),
        name: f.path, count: countFiles(f), violations: 0,
        x: x - 12, y: fy0 - 10, width: W + 36, height: boxH + 20
      })
      heights[col] = fy0 + boxH + 52
    })
    y = Math.max(...heights) + 12

    for (const f of rest) {
      const parent = f.parent
      if (!parent) continue
      const a = positions.get(folderIds.get(parent)!)!
      const b = positions.get(folderIds.get(f)!)!
      const ax = a.x + W / 2
      const bx = b.x + W / 2, by = b.y
      if (parent === top) {
        const rootBottom = groups[0]!.y + groups[0]!.height
        if (b.y - rootBottom < 80) {
          const mid = (rootBottom + by) / 2
          branches.push(`M${pt(ax, rootBottom)} C${pt(ax, mid)} ${pt(bx, mid)} ${pt(bx, by - 10)}`)
        } else {
          // Descend through the gutter beside the destination column.
          const gutter = b.x - 26
          branches.push(`M${pt(ax, rootBottom)} C${pt(ax, rootBottom + 30)} ${pt(gutter, rootBottom + 10)} ${pt(gutter, rootBottom + 50)} L${pt(gutter, by - 30)} Q${pt(gutter, by - 20)} ${pt(bx, by - 10)}`)
        }
      } else {
        const gutter = b.x - 26
        branches.push(`M${pt(a.x + W, a.y + H / 2)} C${pt(gutter, a.y + H / 2)} ${pt(gutter, by - 40)} ${pt(gutter, by - 24)} Q${pt(gutter, by - 12)} ${pt(bx, by - 10)}`)
      }
    }
  }
  const bounds = { x: left - 40, y: -16, width: totalW + 80, height: Math.max(H + 32, y - 40) }
  return finish(nodes, positions, p, index, 'tree', options, groups, branches, bounds, folderIds.get(top) ?? p.entry, groupOf, orderOf)
}

function countFiles(f: Folder): number {
  let count = 0
  const stack = [f]
  while (stack.length) {
    const cur = stack.pop()!
    count += cur.files.length
    stack.push(...cur.children.values())
  }
  return count
}

export function styleEdgePath(r: StyleRoute): { path: string; labelX: number; labelY: number } {
  const m = (x: number) => r.rtl ? -x : x
  const p = (x: number, y: number) => `${m(x)},${y}`
  const s = r.source, t = r.target
  const sx = s.x + W / 2, tx = t.x + W / 2
  const sy = s.y + H / 2, ty = t.y + H / 2
  let path: string
  let lx = (sx + tx) / 2, ly = (sy + ty) / 2

  if (r.style === 'chord') {
    // Pull both control points toward the centre of the circle.
    const pull = r.reverse ? 0.28 : 0.48
    let c1x = sx * pull, c1y = sy * pull
    let c2x = tx * pull, c2y = ty * pull
    const dx = tx - sx, dy = ty - sy
    const len = Math.hypot(dx, dy) || 1
    const offset = r.cycle ? 14 : 0
    c1x += (-dy / len) * offset
    c1y += (dx / len) * offset
    c2x += (-dy / len) * offset
    c2y += (dx / len) * offset
    const trim = (x: number, y: number) => Math.min(
      Math.abs(x) < 0.001 ? Infinity : (W / 2) / Math.abs(x),
      Math.abs(y) < 0.001 ? Infinity : (H / 2) / Math.abs(y),
      1
    )
    const a = trim(c1x - sx, c1y - sy)
    const b = trim(c2x - tx, c2y - ty)
    const ax = sx + (c1x - sx) * a, ay = sy + (c1y - sy) * a
    const bx = tx + (c2x - tx) * b, by = ty + (c2y - ty) * b
    const q = (x: number, y: number) => String(Math.round(m(x) * 100) / 100) + ',' + String(Math.round(y * 100) / 100)
    path = 'M' + q(ax, ay) + ' C' + q(c1x, c1y) + ' ' + q(c2x, c2y) + ' ' + q(bx, by)
    lx = (ax + 3 * c1x + 3 * c2x + bx) / 8
    ly = (ay + 3 * c1y + 3 * c2y + by) / 8
  } else if (r.style === 'flow') {
    const q = (x: number, y: number) => String(Math.round(m(x) * 100) / 100) + ',' + String(Math.round(y * 100) / 100)
    if (r.reverse) {
      // Return links arc above the stage lanes, clear of forward dependencies.
      const top = (r.top ?? 0) - 28 - r.lane * 22
      // Travel through the gutters between lanes so return links do not cross lane headers.
      const dir = tx >= sx ? 1 : -1
      const shift = (r.lane - 2) * 4
      // Loop around the outside of both endpoints, including adjacent stages.
      const sGutter = (dir > 0 ? s.x - 37 : s.x + W + 37) + shift
      const tGutter = (dir > 0 ? t.x + W + 37 : t.x - 37) + shift
      const sExit = s.y - 14
      const tExit = t.y - 14
      path = 'M' + q(sx, s.y) +
        ' C' + q(sx, sExit) + ' ' + q(sGutter, sExit) + ' ' + q(sGutter, sExit - 24) +
        ' L' + q(sGutter, top + 24) +
        ' Q' + q(sGutter, top) + ' ' + q((sGutter + tGutter) / 2, top) +
        ' Q' + q(tGutter, top) + ' ' + q(tGutter, top + 24) +
        ' L' + q(tGutter, tExit - 24) +
        ' C' + q(tGutter, tExit) + ' ' + q(tx, tExit) + ' ' + q(tx, t.y)
      lx = (sx + tx) / 2
      ly = top
    } else {
      const a = s.x + W, b = t.x
      const bend = Math.max(36, (b - a) * 0.5)
      path = 'M' + q(a, sy) + ' C' + q(a + bend, sy) + ' ' + q(b - bend, ty) + ' ' + q(b, ty)
    }
  } else if (r.style === 'cluster' || r.style === 'matrix') {
    const dx = tx - sx, dy = ty - sy
    const len = Math.hypot(dx, dy) || 1
    const trim = (x: number, y: number) => Math.min(
      Math.abs(x) < 0.001 ? Infinity : (W / 2) / Math.abs(x),
      Math.abs(y) < 0.001 ? Infinity : (H / 2) / Math.abs(y),
      0.45
    )
    const k = trim(dx, dy)
    const ax = sx + dx * k, ay = sy + dy * k
    const bx = tx - dx * k, by = ty - dy * k
    const bend = Math.min(48, len * 0.12)
    const nx = (-dy / len) * bend, ny = (dx / len) * bend
    const round = (v: number) => Math.round(v * 100) / 100
    const q = (x: number, y: number) => `${round(m(x))},${round(y)}`
    path = `M${q(ax, ay)} C${q(ax + (bx - ax) / 3 + nx, ay + (by - ay) / 3 + ny)} ${q(ax + (bx - ax) * 2 / 3 + nx, ay + (by - ay) * 2 / 3 + ny)} ${q(bx, by)}`
    lx += nx * 0.75
    ly += ny * 0.75
  } else if (r.style === 'layered') {
    if (t.y > s.y) {
      const a = s.y + H, b = t.y
      const mid = (a + b) / 2
      if (r.violation) {
        const bend = 36 + r.lane * 8
        path = `M${p(sx, a)} C${p(sx - bend, mid)} ${p(tx - bend, mid)} ${p(tx, b)}`
        lx -= bend * 0.75
      } else {
        path = `M${p(sx, a)} C${p(sx, mid)} ${p(tx, mid)} ${p(tx, b)}`
      }
    } else {
      const outer = r.right - 22 + r.lane * 3
      const a = s.x + W, b = t.x + W
      if (Math.abs(t.y - s.y) < 1) {
        const below = s.y + H + 18 + r.lane * 3
        path = `M${p(sx, s.y + H)} C${p(sx, below)} ${p(tx, below)} ${p(tx, t.y + H)}`
        ly = below
      } else if (Math.abs(t.y - s.y) <= 128) {
        const side = Math.max(s.x, t.x) + W + 14 + r.lane * 2
        path = `M${p(a, sy)} C${p(side, sy)} ${p(side, ty)} ${p(b, ty)}`
        lx = side
      } else {
        path = `M${p(a, sy)} C${p(outer, sy)} ${p(outer, sy)} ${p(outer, (sy + ty) / 2)} C${p(outer, ty)} ${p(outer, ty)} ${p(b, ty)}`
        lx = outer
      }
    }
  } else if (Math.abs(s.x - t.x) < 30) {
    const a = s.x + W, b = t.x + W
    const bend = Math.max(a, b) + 30 + r.lane * 8
    path = `M${p(a, sy)} C${p(bend, sy)} ${p(bend, ty)} ${p(b, ty)}`
    lx = bend
  } else {
    const dir = tx > sx ? 1 : -1
    const a = dir > 0 ? s.x + W : s.x
    const b = dir > 0 ? t.x : t.x + W
    const distance = Math.abs(b - a)
    if (distance < W + 150) {
      const mid = (a + b) / 2
      path = `M${p(a, sy)} C${p(mid, sy)} ${p(mid, ty)} ${p(b, ty)}`
    } else {
      // Longer arcs travel through the horizontal space between folder rows.
      const exit = a + dir * (24 + r.lane * 5)
      const enter = b - dir * (24 + r.lane * 5)
      const laneY = ty < sy ? t.y - 28 - r.lane * 4 : t.y + H + 8 + r.lane * 3
      path = `M${p(a, sy)} C${p(exit, sy)} ${p(exit, sy)} ${p(exit, (sy + laneY) / 2)} C${p(exit, laneY)} ${p(exit + dir * 20, laneY)} ${p((exit + enter) / 2, laneY)} C${p(enter, laneY)} ${p(enter, ty)} ${p(b, ty)}`
      ly = laneY
    }
  }
  return { path, labelX: m(lx), labelY: ly }
}

export { pathOf as stylePathOf, folderOf as styleFolderOf, moduleOf as styleModuleOf, isExternal as styleIsExternal, modelNode as styleModelNode, moreNode as styleMoreNode, finish as finishStyleOverview }
