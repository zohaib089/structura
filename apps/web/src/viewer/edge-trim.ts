/** Shared sizes for trimming edges to the rim of the node circles (flow units at disc scale 1). */
import type { InjectionKey, Ref } from 'vue'

/** File / folder / package disc: 1.5rem across, border included. */
export const DISC_RADIUS_PX = 12
/** The centre file: 2.75rem across. */
export const NUCLEUS_RADIUS_PX = 22
export const GRAPH_DISC_SCALE_KEY: InjectionKey<Ref<number>> = Symbol('graph-disc-scale')
