/**
 * Incoming / outgoing direction highlight (hover, keyboard focus, click-to-pin).
 *
 * Edge direction: an edge runs from its source (the file that uses / imports) to its target
 * (the file being used). So for a node X:
 *   outgoing = edges with source X  ("X uses …")
 *   incoming = edges with target X  ("… used by" → files that use X)
 *
 * The adjacency is built once per edge list (memoised on the array identity), so hovering or
 * pinning only looks up one node instead of scanning every edge.
 */

export interface DirectionEdge {
  id: string
  source: string
  target: string
  /** Folder containment: structure, not a dependency. */
  hierarchy?: boolean
}

export interface DirectionAdjacency {
  /** node id → ids of edges leaving it */
  outgoingEdges: Map<string, string[]>
  /** node id → ids of edges entering it */
  incomingEdges: Map<string, string[]>
  /** node id → distinct targets of its outgoing edges */
  outgoingNodes: Map<string, Set<string>>
  /** node id → distinct sources of its incoming edges */
  incomingNodes: Map<string, Set<string>>
  nodes: Set<string>
}

export type EdgeDirection = 'out' | 'in' | 'both' | null
export type NodeRelation = 'anchor' | 'out' | 'in' | 'both' | null

export interface DirectionHighlight {
  id: string
  edges: Map<string, EdgeDirection>
  nodes: Map<string, NodeRelation>
  /** Distinct outgoing neighbours ("Uses N"). */
  uses: number
  /** Distinct incoming neighbours ("Used by M"). */
  usedBy: number
}

function push(map: Map<string, string[]>, key: string, value: string) {
  const list = map.get(key)
  if (list) list.push(value)
  else map.set(key, [value])
}
function add(map: Map<string, Set<string>>, key: string, value: string) {
  const set = map.get(key)
  if (set) set.add(value)
  else map.set(key, new Set([value]))
}

export function buildDirectionAdjacency(edges: readonly DirectionEdge[]): DirectionAdjacency {
  const adj: DirectionAdjacency = {
    outgoingEdges: new Map(),
    incomingEdges: new Map(),
    outgoingNodes: new Map(),
    incomingNodes: new Map(),
    nodes: new Set()
  }
  for (const edge of edges) {
    if (edge.hierarchy) continue
    adj.nodes.add(edge.source)
    adj.nodes.add(edge.target)
    push(adj.outgoingEdges, edge.source, edge.id)
    push(adj.incomingEdges, edge.target, edge.id)
    // A self-loop is not a neighbour of itself; it is drawn as a "both" edge.
    if (edge.source === edge.target) continue
    add(adj.outgoingNodes, edge.source, edge.target)
    add(adj.incomingNodes, edge.target, edge.source)
  }
  return adj
}

const adjacencyCache = new WeakMap<object, DirectionAdjacency>()
/** Memoised per edge array: callers that keep the same array (computed display edges) pay once. */
export function directionAdjacency(edges: readonly DirectionEdge[]): DirectionAdjacency {
  const hit = adjacencyCache.get(edges)
  if (hit) return hit
  const built = buildDirectionAdjacency(edges)
  adjacencyCache.set(edges, built)
  return built
}

const highlightCache = new WeakMap<DirectionAdjacency, Map<string, DirectionHighlight>>()

export function directionHighlight(adj: DirectionAdjacency, id: string | null | undefined): DirectionHighlight | null {
  if (!id || !adj.nodes.has(id)) return null
  let perAdj = highlightCache.get(adj)
  if (!perAdj) {
    perAdj = new Map()
    highlightCache.set(adj, perAdj)
  }
  const cached = perAdj.get(id)
  if (cached) return cached
  const edges = new Map<string, EdgeDirection>()
  for (const e of adj.outgoingEdges.get(id) ?? []) edges.set(e, 'out')
  for (const e of adj.incomingEdges.get(id) ?? []) edges.set(e, edges.has(e) ? 'both' : 'in')
  const out = adj.outgoingNodes.get(id) ?? new Set<string>()
  const inn = adj.incomingNodes.get(id) ?? new Set<string>()
  const nodes = new Map<string, NodeRelation>()
  nodes.set(id, 'anchor')
  for (const n of out) nodes.set(n, 'out')
  for (const n of inn) nodes.set(n, out.has(n) ? 'both' : 'in')
  const result: DirectionHighlight = { id, edges, nodes, uses: out.size, usedBy: inn.size }
  perAdj.set(id, result)
  return result
}

export function edgeDirectionClass(h: DirectionHighlight | null, edgeId: string): string | null {
  if (!h) return null
  const d = h.edges.get(edgeId)
  return d ? 'is-dir-' + d : null
}

export function nodeRelationClass(h: DirectionHighlight | null, nodeId: string): string | null {
  if (!h) return null
  const r = h.nodes.get(nodeId)
  return r ? 'is-dir-' + r : null
}

/**
 * Pin state machine. Activating a node (click, or Enter/Space where that key selects) pins it;
 * activating the pinned node again clears; activating another node moves the pin.
 * Empty-canvas clicks and Escape clear. Nothing is persisted.
 */
export interface PinState {
  pinned: string | null
}
export type PinAction =
  | { type: 'activate'; id: string }
  | { type: 'clear' }
  | { type: 'escape' }

export const EMPTY_PIN: PinState = { pinned: null }

export function reducePin(state: PinState, action: PinAction): PinState {
  if (action.type === 'activate') {
    if (!action.id) return state
    return { pinned: state.pinned === action.id ? null : action.id }
  }
  return state.pinned === null ? state : EMPTY_PIN
}

/** Drop a pin whose node is no longer drawn (filter, style change, rescan). */
export function prunePin(state: PinState, present: (id: string) => boolean): PinState {
  return state.pinned !== null && !present(state.pinned) ? EMPTY_PIN : state
}

/**
 * Which node drives the highlight. A pin always wins over hover and focus, so moving the mouse
 * away or hovering another node never loses the pin.
 */
export function directionAnchor(
  pinned: string | null,
  hovered: string | null,
  focused: string | null
): { id: string | null; pinned: boolean } {
  if (pinned) return { id: pinned, pinned: true }
  return { id: hovered ?? focused ?? null, pinned: false }
}

/** Flow animation runs only when motion is allowed. */
export function directionFlowEnabled(reducedMotion: boolean): boolean {
  return !reducedMotion
}

/**
 * Matrix: for axis index i, the row i holds its outgoing links (row = source) and the column i
 * holds its incoming links (column = target). Counts are distinct linked axes, self excluded.
 */
export function matrixDirectionCounts(
  cells: ReadonlyMap<string, unknown>,
  key: (source: number, target: number) => string,
  index: number,
  count: number
): { uses: number; usedBy: number } {
  let uses = 0
  let usedBy = 0
  for (let j = 0; j < count; j++) {
    if (j === index) continue
    if (cells.has(key(index, j))) uses++
    if (cells.has(key(j, index))) usedBy++
  }
  return { uses, usedBy }
}
