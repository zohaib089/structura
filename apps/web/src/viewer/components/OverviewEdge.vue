<script setup lang="ts">
import { BaseEdge, type EdgeProps } from '@vue-flow/core'
import { CANVAS_EDGE_SIGNALS_KEY } from '../edge-signals'
import { computed, inject, ref, type Ref } from 'vue'
import { EDGE_DASH, edgeClass, edgeStroke, edgeWidth } from '../edge-style'
import type { EdgeVisual, OverviewEdgeModel, RadialEdgeRole } from '../overview'
import { linearEdgePath } from '../linear'
import { trimmedRadialEdgePath } from '../radial-edge-path'
import { DISC_RADIUS_PX, GRAPH_DISC_SCALE_KEY, GRAPH_ZOOM_KEY, NUCLEUS_RADIUS_PX, shouldShowEdgeLabel } from '../edge-trim'

const props = defineProps<EdgeProps<OverviewEdgeModel>>()
const visual = computed<EdgeVisual>(() => props.data?.visual ?? 'extracted')
const role = computed<RadialEdgeRole>(() => props.data?.role ?? 'spoke')
const centre = computed(() => props.data?.radialCentre ?? { x: 0, y: 0 })
const fromX = computed(() => props.data?.sourceDisc?.x ?? props.sourceX)
const fromY = computed(() => props.data?.sourceDisc?.y ?? props.sourceY)
const toX = computed(() => props.data?.targetDisc?.x ?? props.targetX)
const toY = computed(() => props.data?.targetDisc?.y ?? props.targetY)
// The curve is radialEdgePath's, trimmed: lines start and end on the rim of the two circles, not at their centres (the circles are drawn
// above the edge layer, so nothing runs across a dot). The disc size follows the zoom, so it is shared
// by the canvas (FitFrame sets it).
const discScale = inject<Ref<number>>(GRAPH_DISC_SCALE_KEY, ref(1))
const canvasZoom = inject<Ref<number>>(GRAPH_ZOOM_KEY, ref(1))
const showLabel = computed(() =>
  shouldShowEdgeLabel({
    zoom: canvasZoom.value,
    hovered: Boolean(props.data?.hovered),
    selected: Boolean(props.selected),
    emphasized: Boolean(props.data?.emphasized)
  })
)
function radiusAt(x: number, y: number): number {
  const c = centre.value
  const nucleus = Math.hypot(x - c.x, y - c.y) < 1
  return (nucleus ? NUCLEUS_RADIUS_PX : DISC_RADIUS_PX) * discScale.value
}
const revealed = computed(
  () => Boolean(props.data?.emphasized) || Boolean(props.data?.showAllCross) || props.selected
)
const hiddenCross = computed(() => role.value === 'cross' && !revealed.value)
const path = computed(() => {
  if (hiddenCross.value) return null
  return props.data?.linear
    ? linearEdgePath(props.sourceX, props.sourceY, props.targetX, props.targetY, props.data.linear)
    : trimmedRadialEdgePath(fromX.value, fromY.value, toX.value, toY.value, centre.value, role.value, radiusAt(fromX.value, fromY.value), radiusAt(toX.value, toY.value))
})
/** Skip-column / back edges in the linear layout stay quiet until their file is selected or hovered. */
const quiet = computed(() => props.data?.linear?.route === 'around' && !props.data?.emphasized && !props.selected)
const signals = inject(CANVAS_EDGE_SIGNALS_KEY, null)
const showSignal = computed(() => Boolean(signals?.pulses.value.has(props.id)) && !hiddenCross.value && !quiet.value)
const healed = computed(() => Boolean(signals?.healed.value.has(props.id)))
const signalDelay = computed(() => {
  let hash = 0
  for (let i = 0; i < props.id.length; i++) hash = (hash * 31 + props.id.charCodeAt(i)) >>> 0
  return '-' + ((hash % 32) / 10) + 's'
})
const markerId = computed(() => `marker-${props.id}`)
const flowing = computed(() => Boolean(props.data?.flowing) && visual.value !== 'unresolved')
const style = computed(() => ({
  stroke: edgeStroke(visual.value),
  strokeWidth: `calc(${edgeWidth(visual.value)} * ${quiet.value ? 0.7 : 1} * var(--graph-disc-scale, 1) * 1px)`,
  strokeDasharray: flowing.value && visual.value === 'extracted'
    ? 'var(--graph-edge-dash-flow)'
    : EDGE_DASH[visual.value] === 'none' ? 'none' : EDGE_DASH[visual.value],
  strokeLinecap: visual.value === 'unresolved' ? 'round' : 'butt',
  fill: 'none',
  opacity: hiddenCross.value ? 0 : quiet.value ? 0.22 : 1,
  pointerEvents: hiddenCross.value ? 'none' : 'stroke'
}))
</script>

<template>
  <g
    :class="[edgeClass(visual), `edge-role-${role}`, { 'is-flowing': flowing, 'is-revealed': revealed, 'is-cross-hidden': hiddenCross, 'is-healed': healed }]"
    :data-provenance="data?.provenance"
    :data-resolved="data?.resolved ? 'true' : 'false'"
    :data-weight="String(data?.weight ?? 1)"
    :data-role="role"
    :data-route="data?.linear?.route"
    :data-cross-hidden="hiddenCross ? 'true' : 'false'"
    :data-label-visible="showLabel ? 'true' : 'false'"
  >
    <defs v-if="!hiddenCross && visual === 'unresolved'">
      <marker :id="markerId" markerWidth="8" markerHeight="8" refX="6" refY="4" orient="auto">
        <circle cx="4" cy="4" r="2.2" fill="none" :stroke="edgeStroke(visual)" />
      </marker>
    </defs>
    <BaseEdge
      v-if="!hiddenCross && path"
      :id="id"
      :path="path.path"
      :label-x="path.labelX"
      :label-y="path.labelY"
      :label="showLabel ? (data?.label ?? '') : ''"
      :style="style"
      :marker-end="visual === 'unresolved' ? `url(#${markerId})` : undefined"
    />
    <g v-if="showSignal && path" class="edge-signal" aria-hidden="true" :style="{ '--signal-delay': signalDelay }">
      <path class="edge-signal__halo" :d="path.path" pathLength="100" />
      <path class="edge-signal__core" :d="path.path" pathLength="100" data-testid="workspace-edge-pulse" />
    </g>
    <path
      v-if="healed && !hiddenCross && path"
      class="edge-heal"
      :d="path.path"
      pathLength="100"
      aria-hidden="true"
    />
  </g>
</template>

<style scoped>
@media (prefers-reduced-motion: no-preference) {
  .is-flowing :deep(.vue-flow__edge-path) {
    animation: edge-flow var(--duration-flow) linear infinite;
  }
}
@keyframes edge-flow {
  to { stroke-dashoffset: var(--graph-flow-offset); }
}
.edge-role-cross :deep(.vue-flow__edge-path) {
  transition: opacity var(--duration-fast, 120ms) ease;
}
</style>
