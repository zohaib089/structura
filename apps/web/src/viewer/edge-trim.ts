/** Shared sizes for trimming edges to the rim of the node circles (flow units at disc scale 1). */
import type { InjectionKey, Ref } from 'vue'

/** File / folder / package disc: 1.5rem across, border included. */
export const DISC_RADIUS_PX = 12
/** The centre file: 2.75rem across. */
export const NUCLEUS_RADIUS_PX = 22
export const GRAPH_DISC_SCALE_KEY: InjectionKey<Ref<number>> = Symbol('graph-disc-scale')
export const GRAPH_ZOOM_KEY: InjectionKey<Ref<number>> = Symbol('graph-zoom')

/** Below this zoom level, edge labels stay hidden unless hovered, selected, or emphasized. */
export const EDGE_LABEL_ZOOM_THRESHOLD = 0.85

export function shouldShowEdgeLabel(input: {
  zoom: number
  hovered?: boolean
  selected?: boolean
  emphasized?: boolean
}): boolean {
  if (input.hovered || input.selected || input.emphasized) return true
  return Number.isFinite(input.zoom) && input.zoom >= EDGE_LABEL_ZOOM_THRESHOLD
}
