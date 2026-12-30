<script setup lang="ts">
import { BaseEdge, type EdgeProps } from '@vue-flow/core'
import { CANVAS_EDGE_SIGNALS_KEY, CANVAS_HIGHLIGHTS_KEY } from '../edge-signals'
import { styleEdgePath } from '../layout/graph-styles'
import { computed, inject, onBeforeUnmount, ref, watch, type Ref } from 'vue'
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
const zoomShowsLabels = computed(() => shouldShowEdgeLabel({ zoom: canvasZoom.value, hovered: false, selected: false, emphasized: false }))
const showLabel = computed(() =>
  zoomShowsLabels.value || shouldShowEdgeLabel({
    zoom: 0,
    hovered: highlights ? highlights.hoveredEdge.value === props.id : Boolean(props.data?.hovered),
    selected: Boolean(props.selected),
    emphasized: emphasized.value
  })
)
function radiusAt(x: number, y: number): number {
  const c = centre.value
  const nucleus = Math.hypot(x - c.x, y - c.y) < 1
  return (nucleus ? NUCLEUS_RADIUS_PX : DISC_RADIUS_PX) * discScale.value
}
const highlights = inject(CANVAS_HIGHLIGHTS_KEY, null)
const emphasized = computed(() => {
  if (highlights?.direction?.value?.edges.has(props.id)) return true
  if (!highlights) return Boolean(props.data?.emphasized)
  const s = props.source, t = props.target
  return Boolean(
    (highlights.selected.value && (s === highlights.selected.value || t === highlights.selected.value)) ||
    (highlights.hovered.value && (s === highlights.hovered.value || t === highlights.hovered.value))
  )
})
const onPath = computed(() => Boolean(highlights?.edges.value.has(props.id)))
const direction = computed(() => highlights?.direction?.value ?? null)
const dirClass = computed(() => {
  const d = direction.value?.edges.get(props.id)
  return d ? 'is-dir-' + d : null
})
const dirFlow = computed(() => Boolean(dirClass.value) && Boolean(highlights?.directionFlow?.value) && visual.value !== 'unresolved')
const onImpact = computed(() => Boolean(highlights?.impact.value.has(props.source) && highlights.impact.value.has(props.target)))
const revealed = computed(
  () => emphasized.value || Boolean(props.data?.showAllCross) || props.selected
)
const hiddenCross = computed(() => role.value === 'cross' && !revealed.value)
const path = computed(() => {
  if (props.data?.styleRoute) return styleEdgePath(props.data.styleRoute)
  return props.data?.linear
    ? linearEdgePath(props.sourceX, props.sourceY, props.targetX, props.targetY, props.data.linear)
    : trimmedRadialEdgePath(fromX.value, fromY.value, toX.value, toY.value, centre.value, role.value, radiusAt(fromX.value, fromY.value), radiusAt(toX.value, toY.value))
})
/** Skip-column / back edges in the linear layout stay quiet until their file is selected or hovered. */
const quiet = computed(() => props.data?.linear?.route === 'around' && !emphasized.value && !props.selected)
const signals = inject(CANVAS_EDGE_SIGNALS_KEY, null)
const showSignal = computed(() => Boolean(signals?.pulses.value.has(props.id)) && !hiddenCross.value && !quiet.value)
const healed = computed(() => Boolean(signals?.healed.value.has(props.id)))
const violation = computed(() => Boolean(props.data?.styleRoute?.violation))
const reverse = computed(() => Boolean(props.data?.styleRoute?.reverse))
watch(
  () => [showSignal.value, path.value?.path ?? '', visual.value, violation.value] as const,
  ([show, d, v, broken]) => {
    const registry = signals?.paths
    if (!registry) return
    if (!show || !d) {
      if (registry.has(props.id)) registry.delete(props.id)
      return
    }
    const old = registry.get(props.id)
    if (!old || old.d !== d || old.visual !== v || old.violation !== broken) {
      registry.set(props.id, { d, visual: v, violation: broken })
    }
  },
  { immediate: true, flush: 'post' }
)
onBeforeUnmount(() => { signals?.paths?.delete(props.id) })
const endPoint = computed(() => {
  const d = path.value?.path ?? ''
  const nums = d.match(/-?(?:\d*\.)?\d+(?:e[-+]?\d+)?/gi)
  if (!nums || nums.length < 2) return { x: toX.value, y: toY.value }
  return { x: Number(nums[nums.length - 2]), y: Number(nums[nums.length - 1]) }
})
/** Arrowhead at the target end, pointing along the dependency (source → target). */
const dirArrow = computed(() => {
  const d = path.value?.path ?? ''
  const nums = (d.match(/-?(?:\d*\.)?\d+(?:e[-+]?\d+)?/gi) ?? []).map(Number)
  if (nums.length < 4) return ''
  const ex = nums[nums.length - 2]!, ey = nums[nums.length - 1]!
  let px = nums[nums.length - 4]!, py = nums[nums.length - 3]!
  // A trailing curve control point can coincide with the end; walk back to a distinct point.
  for (let i = nums.length - 6; (Math.hypot(ex - px, ey - py) < 0.5) && i >= 0; i -= 2) {
    px = nums[i]!; py = nums[i + 1]!
  }
  const len = Math.hypot(ex - px, ey - py)
  if (len < 0.5) return ''
  const ux = (ex - px) / len, uy = (ey - py) / len
  const zoom = canvasZoom.value > 0 ? canvasZoom.value : 1
  const size = Math.max(9, Math.min(70, 12 / zoom))
  const bx = ex - ux * size, by = ey - uy * size
  const wx = -uy * size * 0.5, wy = ux * size * 0.5
  const f = (v: number) => String(Math.round(v * 100) / 100)
  return 'M' + f(ex) + ',' + f(ey) + ' L' + f(bx + wx) + ',' + f(by + wy) + ' L' + f(bx - wx) + ',' + f(by - wy) + ' Z'
})
const flowing = computed(() => Boolean(props.data?.flowing) && visual.value !== 'unresolved')
const style = computed(() => ({
  stroke: violation.value ? 'var(--graph-style-violation, #ff6b8a)'
    : reverse.value ? 'var(--color-brand-amber-ui, #e0a040)' : edgeStroke(visual.value),
  strokeWidth: `calc(${edgeWidth(visual.value)} * ${quiet.value ? 0.7 : 1} * var(--graph-disc-scale, 1) * 1px)`,
  strokeDasharray: reverse.value && (props.data?.styleRoute?.style === 'flow' || props.data?.styleRoute?.style === 'chord')
    ? '7 4'
    : flowing.value && visual.value === 'extracted'
    ? 'var(--graph-edge-dash-flow)'
    : EDGE_DASH[visual.value] === 'none' ? 'none' : EDGE_DASH[visual.value],
  strokeLinecap: visual.value === 'unresolved' ? 'round' : 'butt',
  fill: 'none',
  opacity: hiddenCross.value ? 0 : quiet.value ? 0.22
    : props.data?.styleRoute?.style === 'chord' && !violation.value && !reverse.value && !emphasized.value ? 0.62 : 1,
  pointerEvents: hiddenCross.value ? 'none' : 'stroke'
}))
</script>

<template>
  <g
    :class="[edgeClass(visual), `edge-role-${role}`, { 'is-flowing': flowing, 'is-revealed': revealed, 'is-cross-hidden': hiddenCross, 'is-healed': healed, 'is-highlight-path': onPath, 'is-highlight-impact': onImpact, 'is-style-violation': violation, 'is-style-reverse': reverse, 'is-dir-edge': Boolean(direction), [dirClass ?? '']: Boolean(dirClass) }]"
    :data-provenance="data?.provenance"
    :data-resolved="data?.resolved ? 'true' : 'false'"
    :data-weight="String(data?.weight ?? 1)"
    :data-role="role"
    :data-route="data?.linear?.route ?? data?.styleRoute?.style"
    :data-violation="violation ? 'true' : undefined"
    :data-cycle="data?.styleRoute?.cycle ? 'true' : undefined"
    :data-reverse="reverse ? 'true' : undefined"
    :data-cross-hidden="hiddenCross ? 'true' : 'false'"
    :data-label-visible="showLabel ? 'true' : 'false'"
  >
    <BaseEdge
      v-if="path"
      :id="id"
      :path="path.path"
      :label-x="path.labelX"
      :label-y="path.labelY"
      :label="showLabel && !hiddenCross ? (data?.label ?? '') : ''"
      :style="style"
    />
    <path
      v-if="dirClass && dirArrow"
      class="dir-arrow"
      :d="dirArrow"
      aria-hidden="true"
    />
    <circle
      v-for="k in dirFlow && path ? 3 : 0"
      :key="'flow-' + k"
      class="dir-flow"
      r="2.6"
      :style="{ offsetPath: 'path(\'' + path!.path + '\')', animationDelay: ((k - 1) * -0.5) + 's' }"
      aria-hidden="true"
    />
    <circle
      v-if="path && visual === 'unresolved'"
      class="edge-unresolved-end"
      :cx="endPoint.x"
      :cy="endPoint.y"
      :r="3"
      fill="none"
      :stroke="edgeStroke(visual)"
      aria-hidden="true"
    />
    <path
      v-if="healed && path"
      class="edge-heal"
      :d="path.path"
      pathLength="100"
      aria-hidden="true"
    />
  </g>
</template>

<style scoped>
/* Keep cross edges mounted; hovering only changes their visibility. */
.is-cross-hidden { visibility: hidden; pointer-events: none; }
.is-cross-hidden :deep(*) { visibility: hidden; pointer-events: none !important; }
.edge-role-cross :deep(.vue-flow__edge-path) {
  transition: opacity var(--duration-fast, 120ms) ease;
}
.is-style-violation :deep(.vue-flow__edge-path) {
  stroke-width: 2.6px !important;
  stroke-dasharray: 8 4 !important;
}
.is-style-reverse[data-route='flow'] :deep(.vue-flow__edge-path),
.is-style-reverse[data-route='chord'] :deep(.vue-flow__edge-path) {
  stroke-width: 2.2px;
}
</style>
