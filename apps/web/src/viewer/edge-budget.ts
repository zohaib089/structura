import { HARD_EDGE_CAP } from './caps'
import type { OverviewEdgeModel } from './overview'

/**
 * Keep the tree links that are actually painted first. Hidden cross-links
 * must not consume the budget and leave the visible graph disconnected.
 */
export function prioritizeEdges<T extends OverviewEdgeModel>(
  edges: readonly T[],
  options: { nucleusId?: string; selectedId?: string | null; focusIds?: ReadonlySet<string> | null; linear?: boolean } = {},
  cap = HARD_EDGE_CAP
): { edges: T[]; omitted: number } {
  if (edges.length <= cap) return { edges: [...edges], omitted: 0 }
  const priority = (edge: T): number => {
    if (options.selectedId && (edge.source === options.selectedId || edge.target === options.selectedId)) return 0
    if (options.nucleusId && (edge.source === options.nucleusId || edge.target === options.nucleusId)) return 1
    if (edge.role === 'spoke' && edge.linear?.route !== 'around') return 2
    if (options.focusIds?.has(edge.source) && options.focusIds.has(edge.target)) return 3
    if (edge.linear?.route === 'around') return 5
    return 4
  }
  const ranked = edges.map((edge, order) => ({ edge, order, priority: priority(edge) }))
  ranked.sort((a, b) =>
    a.priority - b.priority ||
    b.edge.weight - a.edge.weight ||
    (a.edge.id < b.edge.id ? -1 : a.edge.id > b.edge.id ? 1 : 0) ||
    a.order - b.order
  )
  return { edges: ranked.slice(0, Math.max(0, cap)).map(item => item.edge), omitted: edges.length - Math.max(0, cap) }
}
