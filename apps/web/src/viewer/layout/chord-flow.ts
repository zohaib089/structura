import { compareUtf16 as cmp, type GraphIndex, type OverviewNodeModel, type ViewFilters, type ViewState } from '../overview'
import { cyclicComponents, directoryGroups } from './cluster-matrix'
import {
  finishStyleOverview as finish, prepare, STYLE_NODE_HEIGHT as H, STYLE_NODE_WIDTH as W,
  styleFolderOf as folderOf, styleIsExternal as isExternal, styleModelNode as modelNode,
  styleMoreNode as moreNode, type StyleBox, type StyleGroup, type StyleOptions, type StyleOverview
} from './graph-styles'

type Point = { x: number; y: number }
const round = (v: number) => Math.round(v * 100) / 100
const key = (a: string, b: string) => JSON.stringify([a, b])

function overlaps(a: StyleBox, b: StyleBox, pad = 8): boolean {
  return a.x < b.x + b.width + pad && a.x + a.width + pad > b.x &&
    a.y < b.y + b.height + pad && a.y + a.height + pad > b.y
}

/** Outer contour around the rectangular nodes on the chord perimeter. */
export function chordContour(angle: number, radius: number, extra = 0): Point {
  const c = Math.cos(angle), s = Math.sin(angle)
  const r = radius + Math.abs(c) * W / 2 + Math.abs(s) * H / 2 + extra
  return { x: r * c, y: r * s }
}

export function chordSectorPath(start: number, end: number, radius: number, rtl: boolean, extra = 22): string {
  const steps = Math.max(2, Math.ceil(Math.abs(end - start) / 0.08))
  const points: string[] = []
  for (let i = 0; i <= steps; i++) {
    const p = chordContour(start + (end - start) * i / steps, radius, extra)
    points.push(`${i === 0 ? 'M' : 'L'}${round(rtl ? -p.x : p.x)},${round(p.y)}`)
  }
  return points.join(' ')
}

/** Directory sectors on a deterministic circle; wider angles near the top and bottom fit wide node cards. */
export function buildChordOverview(
  index: GraphIndex, state: ViewState, filters: ViewFilters,
  focus: ReadonlySet<string> | null = null, options: StyleOptions = {}
): StyleOverview {
  const p = prepare(index, state, filters, 'chord')
  const grouped = directoryGroups(index, p.ids)
  const entryGroup = grouped.findIndex(g => g.members.includes(p.entry))
  if (entryGroup > 0) grouped.unshift(...grouped.splice(entryGroup, 1))
  if (p.hidden.length) grouped.push({ id: 'cluster-group:more', kind: 'unassigned', name: '', members: [p.moreId] })

  const gap = grouped.length > 1 ? 0.4 : 0
  const weights = grouped.map(g => Math.max(g.members.length, 1.25))
  const total = weights.reduce((a, b) => a + b, 0) + gap * grouped.length

  const steps = 1440
  const startAngle = -Math.PI / 2 - (total ? ((weights[0] ?? 0) / total) * Math.PI : 0)
  const cdf = [0]
  for (let i = 0; i < steps; i++) {
    const a = startAngle + (i + 0.5) / steps * Math.PI * 2
    const need = Math.min(
      (W + 14) / Math.max(Math.abs(Math.sin(a)), 1e-6),
      (H + 14) / Math.max(Math.abs(Math.cos(a)), 1e-6)
    )
    cdf.push(cdf[i]! + 1 / need)
  }
  const angleAt = (fraction: number): number => {
    const f = Math.max(0, Math.min(1, fraction))
    const target = f * cdf[steps]!
    let lo = 0, hi = steps
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (cdf[mid]! <= target) lo = mid
      else hi = mid
    }
    const span = cdf[hi]! - cdf[lo]!
    const t = span > 0 ? (target - cdf[lo]!) / span : 0
    return startAngle + (lo + t) / steps * Math.PI * 2
  }

  const angles = new Map<string, number>()
  const sectors: { start: number; end: number }[] = []
  let cursor = 0
  grouped.forEach((g, gi) => {
    const weight = weights[gi]!
    sectors.push({ start: angleAt(cursor / total), end: angleAt((cursor + weight) / total) })
    const members = [...g.members].sort((a, b) =>
      Number(b === p.entry) - Number(a === p.entry) || cmp(a, b))
    members.forEach((id, i) => angles.set(id, angleAt((cursor + (i + 0.5) * weight / members.length) / total)))
    cursor += weight + gap
  })

  const ordered = [...angles.entries()]
  const place = (radius: number) => {
    const positions = new Map<string, Point>()
    for (const [id, a] of ordered) {
      positions.set(id, { x: round(radius * Math.cos(a) - W / 2), y: round(radius * Math.sin(a) - H / 2) })
    }
    return positions
  }
  const separated = (positions: Map<string, Point>): boolean => {
    const pts = [...positions.values()]
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        const a = pts[i]!, b = pts[j]!
        if (Math.abs(a.x - b.x) < W + 10 && Math.abs(a.y - b.y) < H + 10) return false
      }
    }
    return true
  }

  let radius = ordered.length <= 1 ? 180 : Math.max(220, ordered.length * 11)
  if (ordered.length > 1) {
    let low = radius
    let high = radius
    while (!separated(place(high))) high *= 1.25
    if (high > low) {
      for (let i = 0; i < 10; i++) {
        const mid = (low + high) / 2
        if (separated(place(mid))) high = mid
        else low = mid
      }
    }
    radius = Math.ceil(high)
  }
  const positions = ordered.length === 1
    ? new Map<string, Point>([[ordered[0]![0], { x: -W / 2, y: -radius - H / 2 }]])
    : place(radius)

  const nodes: OverviewNodeModel[] = []
  const groups: StyleGroup[] = []
  const groupOf = new Map<string, string>()
  const nodeBoxes: StyleBox[] = [...positions.values()].map(pt => ({ ...pt, width: W, height: H }))
  const labelBoxes: StyleBox[] = []

  grouped.forEach((g, i) => {
    const sector = sectors[i]!
    const mid = (sector.start + sector.end) / 2
    const id = `chord-group:${g.id}`
    for (const member of g.members) {
      nodes.push(member === p.moreId ? moreNode(p, 0) : modelNode(index, member, 0, focus))
      groupOf.set(member, id)
    }
    const hasViolation = p.edges.some(e => e.violation && groupOf.get(e.source) === id)
    const width = options.phone ? 220 : 280
    const height = hasViolation ? 116 : 78
    let label: StyleBox = { x: 0, y: 0, width, height }
    for (let extra = 38; extra < 4000; extra += 12) {
      const anchor = chordContour(mid, radius, extra)
      const c = Math.cos(mid), s = Math.sin(mid)
      const cx = anchor.x + c * width / 2
      const cy = anchor.y + s * height / 2
      label = { x: round(cx - width / 2), y: round(cy - height / 2), width, height }
      if (!nodeBoxes.some(b => overlaps(label, b)) && !labelBoxes.some(b => overlaps(label, b))) break
    }
    labelBoxes.push(label)
    groups.push({
      id, kind: g.kind, index: i, name: g.name,
      count: g.members.filter(m => m !== p.moreId).length,
      violations: 0, ...label,
      sector: { start: sector.start, end: sector.end, radius }
    })
  })

  const allBoxes = [...nodeBoxes, ...labelBoxes]
  const minX = Math.min(-radius - 100, ...allBoxes.map(b => b.x)) - 16
  const minY = Math.min(-radius - 60, ...allBoxes.map(b => b.y)) - 16
  const maxX = Math.max(radius + 100, ...allBoxes.map(b => b.x + b.width)) + 16
  const maxY = Math.max(radius + 60, ...allBoxes.map(b => b.y + b.height)) + 16
  const result = finish(nodes, positions, p, index, 'chord', options, groups, [],
    { x: minX, y: minY, width: maxX - minX, height: maxY - minY }, p.entry, groupOf, new Map())
  result.decoration.core = { x: 0, y: 0 }
  markCycles(result)
  return result
}

function markCycles(result: StyleOverview): void {
  const edges = result.allBudgetEdges ?? result.edges
  const components = cyclicComponents(result.nodes.map(n => n.id), edges)
  for (const e of edges) {
    if (!e.styleRoute) continue
    const cycle = components.has(e.source) && components.get(e.source) === components.get(e.target)
    e.styleRoute.cycle = cycle
    if (result.decoration.style === 'chord') e.styleRoute.reverse = cycle
  }
}

/** Dependency depth from the entry point, with cycle back-links removed. */
export function flowDepths(ids: readonly string[], edges: readonly { source: string; target: string }[], entry: string): Map<string, number> {
  const sorted = [...ids].sort(cmp)
  const out = new Map<string, string[]>(sorted.map(id => [id, []]))
  const indegree = new Map<string, number>(sorted.map(id => [id, 0]))
  const seen = new Set<string>()
  for (const e of edges) {
    if (!out.has(e.source) || !out.has(e.target) || e.source === e.target || e.target === entry) continue
    const k = key(e.source, e.target)
    if (seen.has(k)) continue
    seen.add(k)
    out.get(e.source)!.push(e.target)
    indegree.set(e.target, indegree.get(e.target)! + 1)
  }
  for (const list of out.values()) list.sort(cmp)
  const starts = [...new Set([entry, ...sorted.filter(id => indegree.get(id) === 0), ...sorted])].filter(id => out.has(id))
  const color = new Map<string, number>()
  const dag = new Map<string, string[]>(sorted.map(id => [id, []]))
  const dagIn = new Map<string, number>(sorted.map(id => [id, 0]))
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
      dagIn.set(child, dagIn.get(child)! + 1)
      if (!color.has(child)) {
        color.set(child, 1)
        stack.push({ id: child, next: 0 })
      }
    }
  }
  const depth = new Map<string, number>(sorted.map(id => [id, 0]))
  const queue = sorted.filter(id => dagIn.get(id) === 0)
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

/** Left-to-right dependency stages; external dependencies occupy the final lane. */
export function buildFlowOverview(
  index: GraphIndex, state: ViewState, filters: ViewFilters,
  focus: ReadonlySet<string> | null = null, options: StyleOptions = {}
): StyleOverview {
  const p = prepare(index, state, filters, 'flow')
  const internal = p.ids.filter(id => !isExternal(index.nodesById.get(id)))
  const external = p.ids.filter(id => isExternal(index.nodesById.get(id)))
  const entry = internal.includes(p.entry) ? p.entry : internal[0] ?? ''
  const depths = flowDepths(internal, p.edges, entry)
  const byDepth = new Map<number, string[]>()
  for (const id of [...internal].sort(cmp)) {
    const d = depths.get(id) ?? 0
    const list = byDepth.get(d)
    if (list) list.push(id)
    else byDepth.set(d, [id])
  }
  type Stage = { kind: StyleGroup['kind']; ids: string[] }
  let stages: Stage[] = [...byDepth.keys()].sort((a, b) => a - b).map((d, i) => ({
    kind: i === 0 ? 'entry' : 'tier', ids: byDepth.get(d)!
  }))
  // Very deep chains are combined into consecutive stages to keep the canvas usable.
  const maxStages = 16
  if (stages.length > maxStages) {
    const original = stages
    stages = Array.from({ length: maxStages }, (_, i) => {
      if (i === 0) return original[0]!
      const from = 1 + Math.floor((i - 1) * (original.length - 1) / (maxStages - 1))
      const to = 1 + Math.floor(i * (original.length - 1) / (maxStages - 1))
      return { kind: 'tier' as const, ids: original.slice(from, to).flatMap(s => s.ids) }
    })
  }
  if (p.hidden.length) {
    if (!stages.length) stages.push({ kind: 'entry', ids: [] })
    stages[stages.length - 1]!.ids.push(p.moreId)
  }
  if (external.length) stages.push({ kind: 'external', ids: [...external].sort(cmp) })

  const maxRows = options.phone ? 8 : Math.max(8, Math.min(24, Math.ceil(Math.sqrt(p.ids.length) * 1.7)))
  const subGap = 28
  const lanePad = 16
  const laneGap = options.phone ? 36 : 42
  const header = 124
  const nodes: OverviewNodeModel[] = []
  const positions = new Map<string, Point>()
  const groups: StyleGroup[] = []
  const groupOf = new Map<string, string>()
  const orderOf = new Map<string, number>()

  const incoming = new Map<string, string[]>()
  for (const e of p.edges) {
    const list = incoming.get(e.target)
    if (list) list.push(e.source)
    else incoming.set(e.target, [e.source])
  }

  const shapes = stages.map(stage => {
    const cols = Math.max(1, Math.ceil(stage.ids.length / maxRows))
    const rows = Math.ceil(stage.ids.length / cols)
    return { cols, rows, width: cols * W + (cols - 1) * subGap + lanePad * 2 }
  })
  const largest = Math.max(1, ...shapes.map(s => s.rows))
  // Spread shorter columns vertically to use the canvas without widening the flow.
  const rowGap = largest <= 8 ? 104 : largest <= 14 ? 84 : 68
  const contentHeight = largest * rowGap - (rowGap - H)
  const laneHeight = header + contentHeight + 32

  let x = 0
  stages.forEach((stage, si) => {
    const shape = shapes[si]!
    const id = `flow-stage:${si}`
    const bary = (n: string): number => {
      const ys = (incoming.get(n) ?? [])
        .filter(s => (orderOf.get(s) ?? Infinity) < si)
        .map(s => positions.get(s)?.y)
        .filter((y): y is number => y !== undefined)
      return ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : header + contentHeight / 2
    }
    const barycenters = new Map(stage.ids.map(n => [n, bary(n)]))
    const ordered = [...stage.ids].sort((a, b) => {
      if (a === b) return 0
      if (a === p.moreId) return 1
      if (b === p.moreId) return -1
      if (a === entry) return -1
      if (b === entry) return 1
      return barycenters.get(a)! - barycenters.get(b)! ||
        cmp(folderOf(index.nodesById.get(a)), folderOf(index.nodesById.get(b))) || cmp(a, b)
    })
    ordered.forEach((n, i) => {
      const col = Math.floor(i / Math.max(1, shape.rows))
      const row = i % Math.max(1, shape.rows)
      const inCol = Math.min(shape.rows, ordered.length - col * shape.rows)
      const colHeight = inCol * rowGap - (rowGap - H)
      positions.set(n, {
        x: x + lanePad + col * (W + subGap),
        y: header + (contentHeight - colHeight) / 2 + row * rowGap
      })
      nodes.push(n === p.moreId ? moreNode(p, si) : modelNode(index, n, si, focus))
      groupOf.set(n, id)
      orderOf.set(n, si)
    })
    groups.push({
      id, kind: stage.kind, index: si, name: '',
      count: ordered.filter(n => n !== p.moreId).length, violations: 0,
      x, y: 0, width: shape.width, height: laneHeight
    })
    x += shape.width + laneGap
  })

  const width = Math.max(W + lanePad * 2, x - laneGap)
  const result = finish(nodes, positions, p, index, 'flow', options, groups, [],
    { x: -12, y: -150, width: width + 24, height: laneHeight + 162 }, p.entry, groupOf, orderOf)
  markCycles(result)
  for (const e of result.allBudgetEdges ?? result.edges) {
    if (e.styleRoute) {
      e.styleRoute.top = 0
      e.styleRoute.reverse = (orderOf.get(e.target) ?? 0) <= (orderOf.get(e.source) ?? 0)
    }
  }
  return result
}

/** Direct incoming and outgoing links plus the route from the entry point. */
export function isolatedChordPath(
  edges: readonly { id: string; source: string; target: string }[],
  active: string | null,
  base: { nodes: Set<string>; edges: Set<string> }
): { nodes: Set<string>; edges: Set<string> } {
  const nodes = new Set(base.nodes)
  const used = new Set(base.edges)
  if (!active) return { nodes, edges: used }
  nodes.add(active)
  for (const e of edges) {
    if (e.source === active || e.target === active) {
      used.add(e.id)
      nodes.add(e.source)
      nodes.add(e.target)
    }
  }
  return { nodes, edges: used }
}
