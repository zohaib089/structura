import type { ComputedRef, InjectionKey } from 'vue'

/** Optional signals supplied by an embedding workspace. Other viewers keep their static edges. */
export interface EdgeSignals {
  fixedFiles: ComputedRef<ReadonlySet<string>>
}

export interface CanvasEdgeSignals {
  pulses: ComputedRef<ReadonlySet<string>>
  healed: ComputedRef<ReadonlySet<string>>
}

export const EDGE_SIGNALS_KEY: InjectionKey<EdgeSignals> = Symbol('edge-signals')
export const CANVAS_EDGE_SIGNALS_KEY: InjectionKey<CanvasEdgeSignals> = Symbol('canvas-edge-signals')
