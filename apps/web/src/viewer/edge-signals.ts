import type { DirectionHighlight } from './direction-highlight'
import type { ComputedRef, InjectionKey, Ref, ShallowReactive } from 'vue'

/** Optional signals supplied by an embedding workspace. Other viewers keep their static edges. */
export interface EdgeSignals {
  fixedFiles: ComputedRef<ReadonlySet<string>>
}

export interface PulsePath {
  d: string
  visual: string
  violation: boolean
}

export interface CanvasEdgeSignals {
  pulses: ComputedRef<ReadonlySet<string>>
  healed: ComputedRef<ReadonlySet<string>>
  paths?: ShallowReactive<Map<string, PulsePath>>
  paused?: Ref<boolean>
}

export interface CanvasHighlights {
  nodes: ComputedRef<ReadonlySet<string>>
  edges: ComputedRef<ReadonlySet<string>>
  active: ComputedRef<string | null>
  selected: ComputedRef<string | null>
  hovered: Readonly<Ref<string | null>>
  hoveredEdge: Readonly<Ref<string | null>>
  impact: ComputedRef<ReadonlySet<string>>
  /** Incoming/outgoing highlight for the hovered, focused or pinned node (absent = off). */
  direction?: ComputedRef<DirectionHighlight | null>
  /** Flow animation along highlighted edges allowed (false with reduced motion). */
  directionFlow?: ComputedRef<boolean>
}

export const EDGE_SIGNALS_KEY: InjectionKey<EdgeSignals> = Symbol('edge-signals')
export const CANVAS_EDGE_SIGNALS_KEY: InjectionKey<CanvasEdgeSignals> = Symbol('canvas-edge-signals')
export const CANVAS_HIGHLIGHTS_KEY: InjectionKey<CanvasHighlights> = Symbol('canvas-highlights')
