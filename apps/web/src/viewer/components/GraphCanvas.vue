<script setup lang="ts">
import { hotPathBetween } from '../hot-path'
import { isLinearControlId } from '../linear'
import { directionAdjacency, directionAnchor, directionFlowEnabled, directionHighlight, prunePin, reducePin, EMPTY_PIN, type PinState, type DirectionHighlight } from '../direction-highlight'
import DirectionLegend from './DirectionLegend.vue'
import { chooseLegendPosition, fullDirectionCounts, type DirectionCounts } from '../direction-legend-layout'
import { isolatedChordPath } from '../layout/chord-flow'
import { GUIDES_NODE_ID, isSelectableNodeId } from '../radial-guides'
import { Background } from '@vue-flow/background'
import { VueFlow, type Edge, type Node } from '@vue-flow/core'
import { computed, inject, nextTick, onBeforeUnmount, onMounted, provide, ref, shallowReactive, watch } from 'vue'
import { CANVAS_EDGE_SIGNALS_KEY, CANVAS_HIGHLIGHTS_KEY, EDGE_SIGNALS_KEY, type PulsePath } from '../edge-signals'
import { GRAPH_DISC_SCALE_KEY, GRAPH_ZOOM_KEY } from '../edge-trim'
import { FLOW_EDGE_TYPE, FLOW_NODE_TYPE } from '../caps'
import { motionMs, prefersReducedMotion } from '../motion'
import { discCentre, type OverviewEdgeModel, type OverviewNodeModel } from '../overview'
import type { SeverityCounts } from '../../services/scan-report-tree'
import { lookupPathSeverityCounts } from '../../services/scan-report-tree-display'
import FitFrame from './FitFrame.vue'
import OverviewEdge from './OverviewEdge.vue'
import LinearPill from './LinearPill.vue'
import OverviewNode from './OverviewNode.vue'
import RadialRingGuides from './RadialRingGuides.vue'
import StyleGraphGuides from './StyleGraphGuides.vue'
import StyleGraphNode from './StyleGraphNode.vue'
import GraphPulseLayer from './GraphPulseLayer.vue'
import type { GraphIndex, GraphLayout } from '../overview'
import type { StyleDecoration } from '../layout/graph-styles'
import type { GraphStyleMessages } from '../graph-style-messages'
import { hotspotBand } from '../hotspot-band'
import ZoomPad from './ZoomPad.vue'
import '../graph-surface.css'
import { isPhoneCanvas } from '../graph-mark-scale'
import { disambiguatedLabels } from '../label-disambiguate'

const props = defineProps<{
  nodes: OverviewNodeModel[]
  edges: OverviewEdgeModel[]
  /** Full graph index, shared with the details panel. */
  graphIndex?: GraphIndex | null
  positions: Map<string, { x: number; y: number }>
  totalNodes: number
  totalEdges: number
  clusterCount: number
  ready: boolean
  label: string
  /** Heading of the files-in-view list (G02). */
  fileListLabel?: (count: number) => string
  selectedId: string | null
  activeId: string | null
  moreLabel: (count: number) => string
  expandLabel: string
  collapseLabel: string
  zoomIn: string
  zoomOut: string
  zoomFit: string
  zoomFitShort?: string
  focusIds?: string[]
  fitDuration?: number
  fitPadding?: number
  fitBump?: number
  pathSeverityCounts?: Map<string, SeverityCounts>
  nucleusId?: string | null
  ringCount?: number
  /** Exact layout radii (disc-centre); preferred over hypot of positions. */
  ringRadii?: number[]
  labelPlacements?: Map<string, import('../label-collision').LabelPlacement>
  showAllCross?: boolean
  entryTag?: string
  /** Back: viewport to put back instead of fitting. */
  restoreView?: { token: number; viewport: { x: number; y: number; zoom: number } | null } | null
  /** Expand / collapse: node to keep in place when the person had zoomed or panned. */
  keepView?: { token: number; id: string } | null
  /** Linear = two-sided columns; radial (default) = rings. */
  layout?: GraphLayout
  decoration?: StyleDecoration
  styleMessages?: GraphStyleMessages
  locale?: string
  /** Linear group pill caption, e.g. "{n} files". */
  groupLabel?: (count: number) => string
  plainMarks?: boolean
  reserveZoomPad?: boolean
  hideOverlappingRing1?: boolean
  /** Px of the right edge covered by an open side panel; the fit uses the area left of it. */
  panelInset?: number
  panelBottomInset?: number
  insideOpenCaption?: string
  insideCloseCaption?: string
  halfCaptions?: import('../file-neighborhood').HalfRingCaption[]
  /** File node ids to highlight as change-impact dependents (and the target file). */
  impactIds?: string[]
  /** Tint and size file marks by hotspot score. Off unless the host turns this on. */
  centerRequest?: { token: number; id: string } | null
  showHotspots?: boolean
  hotspotScores?: Map<string, number>
  hotspotBandLabels?: { low: string; medium: string; high: string }
}>()

const hoverId = ref<string | null>(null)
const hoverEdgeId = ref<string | null>(null)

const emit = defineEmits<{
  select: [id: string]
  toggle: [id: string]
  selectEdge: [id: string]
  ready: []
  zoom: [action: 'in' | 'out' | 'fit']
}>()

const root = ref<HTMLElement | null>(null)
const rootWidth = ref(0)
let rootObserver: ResizeObserver | null = null
onMounted(() => {
  if (!root.value) return
  rootWidth.value = root.value.clientWidth
  if (typeof ResizeObserver === 'undefined') return
  rootObserver = new ResizeObserver(() => { rootWidth.value = root.value?.clientWidth ?? 0 })
  rootObserver.observe(root.value)
})
onBeforeUnmount(() => rootObserver?.disconnect())

/**
 * Narrow editor pane with a folder group open: the other half's ring-1 files fold into its
 * "USED BY · N" / "USES · N" caption, so the open group's files and both captions fit the pane.
 * Closing the group (or a wider pane) brings them back.
 */
const foldedSide = ref<'uses' | 'usedBy' | null>(null)
const guideCaptions = computed(() => {
  const side = foldedIds.value.size > 0 ? foldedSide.value : null
  // The folded half's caption moves under the current file, so the pane can zoom in on the open fan.
  return (props.halfCaptions ?? []).map((c) => (c.side === side ? { ...c, angle: Math.PI / 2 } : c))
})
const foldedIds = computed(() => {
  const out = new Set<string>()
  if (props.layout === 'linear' || !props.reserveZoomPad || !isPhoneCanvas(rootWidth.value)) return out
  if ((props.halfCaptions?.length ?? 0) < 2) return out
  let fanX = 0
  for (const n of props.nodes) if ((n.depth ?? 0) === 2) fanX += props.positions.get(n.id)?.x ?? 0
  if (fanX === 0) return out
  const fold = fanX > 0 ? -1 : 1
  foldedSide.value = fold < 0 ? 'usedBy' : 'uses'
  for (const n of props.nodes) {
    if ((n.depth ?? 0) !== 1) continue
    const x = props.positions.get(n.id)?.x ?? 0
    if (Math.sign(x) === fold && Math.abs(x) > 1) out.add(n.id)
  }
  return out
})
const fitFrame = ref<InstanceType<typeof FitFrame> | null>(null)
// Disc size at the current zoom (FitFrame sets it); edges read it to stop at the circle rim.
provide(GRAPH_DISC_SCALE_KEY, ref(1))
provide(GRAPH_ZOOM_KEY, ref(1))
const zoomPad = ref<InstanceType<typeof ZoomPad> | null>(null)
const workspaceSignals = inject(EDGE_SIGNALS_KEY, null)
const motionPaused = ref(false)
let motionTimer = 0
function pauseMotion() {
  motionPaused.value = true
  window.clearTimeout(motionTimer)
  motionTimer = window.setTimeout(() => { motionPaused.value = false }, 180)
}
function resumeMotion() {
  window.clearTimeout(motionTimer)
  motionTimer = window.setTimeout(() => { motionPaused.value = false }, 80)
}
onBeforeUnmount(() => window.clearTimeout(motionTimer))
if (workspaceSignals) {
  // Stable base set: hovering or selecting only adds links beyond the animation budget.
  const pulses = computed<ReadonlySet<string>>(() => {
    const ids = new Set<string>()
    for (const edge of props.edges) {
      if (edge.visual === 'unresolved') continue
      if (ids.size < 160) { ids.add(edge.id); continue }
      const active = Boolean(
        (props.selectedId && (edge.source === props.selectedId || edge.target === props.selectedId)) ||
        (hoverId.value && (edge.source === hoverId.value || edge.target === hoverId.value))
      )
      if (active) ids.add(edge.id)
    }
    return ids
  })
  const healed = computed<ReadonlySet<string>>(() => {
    const files = workspaceSignals.fixedFiles.value
    const ids = new Set<string>()
    if (files.size === 0) return ids
    const sources = new Set(props.nodes.filter(node => files.has(node.path)).map(node => node.id))
    for (const edge of props.edges) {
      if (sources.has(edge.source)) ids.add(edge.id)
    }
    return ids
  })
  const paths = shallowReactive(new Map<string, PulsePath>())
  provide(CANVAS_EDGE_SIGNALS_KEY, { pulses, healed, paths, paused: motionPaused })
}

function getViewport() {
  return fitFrame.value?.getViewport() ?? null
}
function zoomBy(factor: number) {
  zoomPad.value?.zoomBy(factor)
}
const centerCamera = computed(() => {
  const request = props.centerRequest
  if (!request) return null
  const node = props.nodes.find(item => item.id === request.id)
  const at = props.positions.get(request.id)
  if (!node || !at) return null
  const centre = props.layout === 'linear' ? at : discCentre(at)
  return { token: request.token, id: request.id, x: centre.x, y: centre.y }
})
function fitNow() {
  void fitFrame.value?.fit({ resetCenter: true })
}
const entering = ref<Set<string>>(new Set())
const delays = ref<Map<string, number>>(new Map())
const canvasReady = ref(false)

function markCanvasReady() {
  if (canvasReady.value) return
  canvasReady.value = true
  emit('ready')
}

const displayReady = computed(
  () => canvasReady.value || props.ready || props.nodes.length > 0
)

/** Matches Vue Flow DOM node count (overview nodes + optional ring guide). */
const visibleFlowNodeCount = computed(() => {
  const guide = props.decoration || (props.ringCount && props.ringCount > 0) ? 1 : 0
  return props.nodes.length + guide
})

watch(
  () => props.ready,
  ready => {
    if (ready) markCanvasReady()
  }
)

watch(() => props.nodes.map((node) => node.id).join('\n'), (next, prev) => {
  if (prev && next !== prev) canvasReady.value = false
  if (!prev || prefersReducedMotion()) {
    entering.value = new Set()
    return
  }
  const before = new Set(prev.split('\n'))
  const fresh = next.split('\n').filter((id) => id && !before.has(id))
  const stagger = motionMs('--graph-expand-stagger', 12, false)
  const cap = motionMs('--graph-expand-stagger-cap', 300, false)
  delays.value = new Map(fresh.map((id, index) => [id, Math.min(index * stagger, cap)]))
  entering.value = new Set(fresh)
  window.setTimeout(() => { entering.value = new Set() }, motionMs('--duration-slow', 400, false) + cap)
})

function severityCountsForPath(path: string): SeverityCounts | null {
  return lookupPathSeverityCounts(props.pathSeverityCounts, path)
}

function flowing(edge: OverviewEdgeModel): boolean {
  if (!props.focusIds || edge.visual === 'unresolved') return false
  const ids = new Set(props.focusIds)
  return ids.has(edge.source) && ids.has(edge.target)
}

/** Ring radii: prefer the layout's shared radii so guides sit under disc centres. */
const ringRadii = computed(() => {
  if (props.ringRadii && props.ringRadii.length > 0) return props.ringRadii
  const byDepth = new Map<number, number>()
  for (const node of props.nodes) {
    const depth = node.depth ?? 0
    if (depth <= 0) continue
    const at = props.positions.get(node.id)
    if (!at) continue
    // Top-left lies on the circle of radius R about the flow origin; guides use that R.
    byDepth.set(depth, Math.max(byDepth.get(depth) ?? 0, Math.round(Math.hypot(at.x, at.y))))
  }
  return [...byDepth.entries()].sort((a, b) => a[0] - b[0]).map(([, radius]) => radius)
})

/** G01: duplicate file names in one view carry a distinguishing folder. */
// Phones keep the short names (the longer ones did not fit the dense phone ring); the full path is in
// the hover title and the inspector there.
const fileListOpen = ref(false)
const listedFiles = computed(() =>
  props.layout && props.layout !== 'radial'
    ? []
    : props.nodes
      .filter((n) => !n.more)
      .map((n) => ({ id: n.id, depth: n.depth ?? 9, label: uniqueLabels.value.get(n.id) ?? n.label }))
      .sort((a, b) => (a.id === props.nucleusId ? -1 : b.id === props.nucleusId ? 1 : a.depth - b.depth || a.label.localeCompare(b.label)))
)
const uniqueLabels = computed(() => disambiguatedLabels(props.nodes.map((n) => ({ id: n.id, label: n.label, kind: n.kind }))))
// Phone discs keep the short name (room); the files list below always carries the folder.
const labelOverrides = computed(() => (isPhoneCanvas(rootWidth.value) ? new Map<string, string>() : uniqueLabels.value))

const flowNodes = computed(() => {
  const guide =
    props.decoration
      ? [{
          id: GUIDES_NODE_ID,
          type: 'style-guides',
          position: { x: 0, y: 0 },
          draggable: false,
          selectable: false,
          connectable: false,
          focusable: false,
          deletable: false,
          data: { decoration: props.decoration }
        } satisfies Node]
      : props.ringCount && props.ringCount > 0
      ? [{
          id: GUIDES_NODE_ID,
          type: 'radial-guides',
          position: { x: 0, y: 0 },
          draggable: false,
          selectable: false,
          connectable: false,
          focusable: false,
          deletable: false,
          data: { ringCount: props.ringCount, radii: ringRadii.value }
        } satisfies Node]
      : []
  return [
    ...guide,
    ...props.nodes.filter((node) => !foldedIds.value.has(node.id)).map((node): Node<OverviewNodeModel> => ({
  id: node.id,
  type: props.decoration ? 'style-node' : props.layout === 'linear' ? 'linear' : FLOW_NODE_TYPE,
  position: props.positions.get(node.id) ?? { x: 0, y: 0 },
  draggable: false,
  selectable: true,
  connectable: false,
  focusable: false,
  deletable: false,
  data: labelOverrides.value.has(node.id) ? { ...node, label: labelOverrides.value.get(node.id)! } : node,
      ariaLabel: node.more ? props.moreLabel(node.remainder) : node.label,
      domAttributes: {
        'data-node-id': node.id,
        'data-node-kind': node.kind,
        'data-depth': String(node.depth ?? 0),
        ...(node.cluster
          ? { 'data-cluster-size': String(node.clusterSize), 'data-expanded': node.expanded ? 'true' : 'false' }
          : {}),
        ...(node.more ? { 'data-testid': 'expand-more' } : {})
      } as Node['domAttributes']
    }))
  ]
})

const radialCentre = computed(() => discCentre(props.positions.get(props.nucleusId ?? '')))

/**
 * Path highlight (Radial and Linear), matched to the landing graph (RadialSampleGraph.vue): hovering, focusing or
 * selecting a node lights the path back to the centre file in amber, everything else dims
 * (edges 0.28, nodes 0.45), transitions run --dur-2 (160ms) on --easing-product.
 */
const focusedId = ref<string | null>(null)
const activeId = computed(() => hoverId.value ?? focusedId.value ?? props.selectedId ?? null)

/* Incoming / outgoing highlight: pin > hover > keyboard focus. Adjacency is memoised per edge array. */
const pin = ref<PinState>(EMPTY_PIN)
const anchor = computed(() => directionAnchor(pin.value.pinned, hoverId.value, focusedId.value))
const direction = computed<DirectionHighlight | null>(() => {
  const id = anchor.value.id
  const shown = directionHighlight(directionAdjacency(props.edges), id)
  if (shown || !id || !props.graphIndex) return shown
  // The file may still be visible when none of its links are drawn in this view.
  const index = props.graphIndex
  const node = index.nodesById.get(id)
  if (!node || node.kind === 'directory' || !isSelectableNodeId(id)) return null
  if (!props.nodes.some((n) => n.id === id)) return null
  if (!(index.outgoing.get(id)?.length || index.incoming.get(id)?.length)) return null
  return { id, edges: new Map(), nodes: new Map([[id, 'anchor']]), uses: 0, usedBy: 0 }
})
const legendVisibleNodes = computed(() => new Set(props.nodes.map((n) => n.id)))
const emptyNeighbours: ReadonlySet<string> = new Set<string>()
const legendCounts = computed<DirectionCounts | null>(() => {
  const d = direction.value
  if (!d) return null
  const adj = directionAdjacency(props.edges)
  return fullDirectionCounts(props.graphIndex, d.id, {
    outgoing: adj.outgoingNodes.get(d.id) ?? emptyNeighbours,
    incoming: adj.incomingNodes.get(d.id) ?? emptyNeighbours
  }, legendVisibleNodes.value) ?? { uses: d.uses, usedBy: d.usedBy, hidden: 0 }
})
const reducedMotion = ref(prefersReducedMotion())
let motionQuery: MediaQueryList | null = null
const onMotionChange = () => { reducedMotion.value = Boolean(motionQuery?.matches) }
onMounted(() => {
  if (typeof matchMedia !== 'function') return
  motionQuery = matchMedia('(prefers-reduced-motion: reduce)')
  motionQuery.addEventListener('change', onMotionChange)
  onMotionChange()
})
onBeforeUnmount(() => motionQuery?.removeEventListener('change', onMotionChange))
const directionFlow = computed(() => directionFlowEnabled(reducedMotion.value))
watch(() => props.edges, () => {
  const ids = new Set(props.nodes.map((n) => n.id))
  pin.value = prunePin(pin.value, (id) => ids.has(id))
})
function activatePin(id: string) {
  if (!isSelectableNodeId(id)) return
  const node = props.nodes.find((n) => n.id === id)
  if (!node || node.more || isLinearControlId(id) || id.startsWith('gtree-folder:')) return
  pin.value = reducePin(pin.value, { type: 'activate', id })
}
function clearPin() {
  pin.value = reducePin(pin.value, { type: 'clear' })
}
/** One user click = one toggle, whichever inner handler (node body or Vue Flow wrapper) selects. */
function onRootClickCapture(event: MouseEvent) {
  const target = event.target as HTMLElement | null
  if (!target) return
  if (target.closest('.direction-legend')) return
  const wrapper = target.closest<HTMLElement>('.vue-flow__node')
  if (wrapper) {
    const id = wrapper.dataset.id
    if (id && isSelectableNodeId(id)) activatePin(id)
    return
  }
  if (target.closest('.vue-flow__pane') && !target.closest('.vue-flow__edge')) clearPin()
}
function onRootKeydownCapture(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    if (pin.value.pinned) clearPin()
    return
  }
  if (event.key !== 'Enter' && event.key !== ' ') return
  const el = (event.target as HTMLElement | null)?.closest<HTMLElement>('.overview-node, .linear-pill, .style-node')
  const id = el?.dataset.nodeId
  if (id) activatePin(id)
}
const legendPos = ref<{ x: number; y: number; placement: 'above' | 'below' | 'middle' } | null>(null)
let legendFrame = 0
function placeLegend() {
  legendFrame = 0
  const id = direction.value?.id
  const host = root.value
  if (!id || !host) { legendPos.value = null; return }
  const el = host.querySelector<HTMLElement>('.vue-flow__node[data-id="' + CSS.escape(id) + '"]')
  if (!el) { legendPos.value = null; return }
  const mark = el.querySelector<HTMLElement>('.kind-mark, .style-node, .linear-pill') ?? el
  const h = host.getBoundingClientRect()
  let top = Infinity, bottom = -Infinity, left = Infinity, right = -Infinity
  const include = (r: DOMRect) => {
    if (r.width === 0 || r.height === 0) return
    top = Math.min(top, r.top); bottom = Math.max(bottom, r.bottom)
    left = Math.min(left, r.left); right = Math.max(right, r.right)
  }
  include(mark.getBoundingClientRect())
  // Include every visible name and caption, wherever the layout puts it around the node.
  const isVisible = (part: Element) => {
    for (let p: Element | null = part; p && p !== el; p = p.parentElement) {
      const c = getComputedStyle(p)
      if (c.display === 'none' || c.visibility === 'hidden' || c.opacity === '0') return false
    }
    return true
  }
  for (const lab of el.querySelectorAll<HTMLElement>('.label, .style-node, .linear-pill, .entry-tag, .role-caption')) {
    if (isVisible(lab)) include(lab.getBoundingClientRect())
  }
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  for (let text = walker.nextNode(); text; text = walker.nextNode()) {
    const parent = text.parentElement
    if (!parent || !text.textContent?.trim() || !isVisible(parent)) continue
    const range = document.createRange()
    range.selectNodeContents(text)
    include(range.getBoundingClientRect())
  }
  if (!Number.isFinite(top)) { legendPos.value = null; return }
  const legend = host.querySelector<HTMLElement>('.direction-legend')
  const lr = legend?.getBoundingClientRect()
  const w = lr?.width || 200
  const height = lr?.height || 32
  const rtl = props.locale === 'ur'
  const ox = h.left + host.clientLeft, oy = h.top + host.clientTop
  const bar = host.closest('.stage')?.querySelector<HTMLElement>('.floating-bar')
  const br = bar?.getBoundingClientRect()
  const barRect = br ? { left: br.left - ox, top: br.top - oy, right: br.right - ox, bottom: br.bottom - oy } : null
  const canvasWidth = host.clientWidth
  const canvasHeight = host.clientHeight
  const bounds = { left: left - ox, top: top - oy, right: right - ox, bottom: bottom - oy }
  // Linear pills stack tightly, so park the legend in the top-start corner unless that covers the node.
  const preferred = props.layout === 'linear'
    ? { left: rtl ? canvasWidth - w - 16 : 16, top: barRect ? Math.max(12, barRect.bottom + 10) : 12 }
    : undefined
  const pos = chooseLegendPosition({
    bounds, width: w, height, canvasWidth, canvasHeight, rtl,
    preferSide: props.layout === 'layered' || props.layout === 'tree' || props.layout === 'flow',
    obstacles: barRect ? [barRect] : [],
    preferred
  })
  legendPos.value = { x: pos.left + w / 2, y: pos.top, placement: 'below' }
}
function scheduleLegend() {
  if (legendFrame) return
  legendFrame = requestAnimationFrame(placeLegend)
}
watch([direction, () => props.positions, rootWidth, () => props.panelInset], () => { void nextTick(scheduleLegend) }, { flush: 'post' })
// The first placement uses an estimated width; measure again once the legend is rendered or its
// pinned state changes, since translated text (notably Urdu) can be considerably wider.
watch([() => Boolean(legendPos.value), () => anchor.value.pinned], ([visible]) => {
  if (visible) void nextTick(scheduleLegend)
}, { flush: 'post' })
onBeforeUnmount(() => { if (legendFrame) cancelAnimationFrame(legendFrame) })
const legendName = computed(() => {
  const id = direction.value?.id
  if (!id) return ''
  const node = props.nodes.find((n) => n.id === id)
  return node?.path || node?.label || id
})
const numbers = computed(() => new Intl.NumberFormat(props.locale || 'en'))
// Radial and Linear both light the route back to the centre file (Linear matched to Radial in ext-g2).
const hotPath = computed(() => {
  const path = hotPathBetween(props.edges, props.nucleusId ?? null, activeId.value)
  return props.layout === 'chord' || props.layout === 'flow'
    ? isolatedChordPath(props.edges, activeId.value, path)
    : path
})
const pathActive = computed(() => hotPath.value.nodes.size > 0)
const impactIdSet = computed(() => new Set(props.impactIds ?? []))
provide(CANVAS_HIGHLIGHTS_KEY, {
  nodes: computed(() => hotPath.value.nodes),
  edges: computed(() => hotPath.value.edges),
  active: activeId,
  selected: computed(() => props.selectedId),
  hovered: hoverId,
  hoveredEdge: hoverEdgeId,
  impact: impactIdSet,
  direction,
  directionFlow
})
const violationNodes = computed(() => {
  const ids = new Set<string>()
  for (const edge of props.edges) {
    if (edge.styleRoute?.violation) { ids.add(edge.source); ids.add(edge.target) }
  }
  return ids
})
function onFocusIn(event: FocusEvent) {
  const el = (event.target as HTMLElement | null)?.closest<HTMLElement>('.vue-flow__node')
  const id = el?.dataset.id
  focusedId.value = id && isSelectableNodeId(id) ? id : null
}
function onFocusOut() {
  focusedId.value = null
}

const flowEdges = computed(() => props.edges.filter((edge) => !foldedIds.value.has(edge.source) && !foldedIds.value.has(edge.target)).map((edge): Edge<OverviewEdgeModel> => ({
  id: edge.id,
  type: FLOW_EDGE_TYPE,
  source: edge.source,
  target: edge.target,
  selectable: true,
  deletable: false,
  focusable: false,
  data: {
    ...edge,
    flowing: flowing(edge),
    sourceDisc: discCentre(props.positions.get(edge.source)),
    targetDisc: discCentre(props.positions.get(edge.target)),
    radialCentre: radialCentre.value,
    showAllCross: Boolean(props.showAllCross)
  },
  label: edge.label,
      domAttributes: {
        'data-provenance': edge.provenance,
        'data-resolved': edge.resolved ? 'true' : 'false',
        'data-weight': String(edge.weight)
      } as Edge['domAttributes']
    })))

function onNodeClick(payload: { node: { id: string } }) {
  if (!isSelectableNodeId(payload.node.id)) return
  emit('select', payload.node.id)
}
function onNodeEnter(payload: { node: { id: string } }) {
  hoverId.value = payload.node.id
}
function onNodeLeave() {
  hoverId.value = null
}

function onEdgeClick(payload: { edge: { id: string } }) {
  emit('selectEdge', payload.edge.id)
}
function onEdgeEnter(payload: { edge: { id: string } }) {
  hoverEdgeId.value = payload.edge.id
}
function onEdgeLeave() {
  hoverEdgeId.value = null
}

async function onInit() {
  await nextTick()
  markCanvasReady()
}

watch(
  () => props.nodes.length,
  async count => {
    if (count > 0) {
      await nextTick()
      markCanvasReady()
    }
  },
  { immediate: true }
)

defineExpose({ root, getViewport, zoomBy, fitNow })
</script>

<template>
  <div
    id="graph-canvas"
    ref="root"
    class="canvas graph-surface"
    :data-path-active="pathActive ? 'true' : undefined"
    :data-moving="motionPaused ? 'true' : undefined"
    data-testid="graph-canvas"
    :data-direction-active="direction ? 'true' : undefined"
    :data-direction-pinned="anchor.pinned ? 'true' : undefined"
    @click.capture="onRootClickCapture"
    @keydown.capture="onRootKeydownCapture"
    @focusin="onFocusIn"
    @focusout="onFocusOut"
    role="application"
    :aria-label="label"
    tabindex="-1"
    dir="ltr"
    :data-ready="displayReady ? 'true' : 'false'"
    :data-layout="layout ?? 'radial'"
    :data-total-nodes="totalNodes"
    :data-total-edges="totalEdges"
    :data-visible-nodes="visibleFlowNodeCount"
    :data-visible-edges="edges.length"
    :data-aggregated-clusters="clusterCount"
  >
    <VueFlow
      :nodes="flowNodes"
      :edges="flowEdges"
      :nodes-connectable="false"
      :nodes-draggable="false"
      :elements-selectable="true"
      :delete-key-code="null"
      :only-render-visible-elements="false"
      :fit-view-on-init="false"
      :min-zoom="reserveZoomPad ? 0.05 : 0.1"
      :max-zoom="2.5"
      @nodes-initialized="onInit"
      @node-click="onNodeClick"
      @edge-click="onEdgeClick"
      @node-mouse-enter="onNodeEnter"
      @node-mouse-leave="onNodeLeave"
      @move-start="pauseMotion"
      @move="pauseMotion"
      @viewport-change="scheduleLegend"
      @move-end="resumeMotion"
      @edge-mouse-enter="onEdgeEnter"
      @edge-mouse-leave="onEdgeLeave"
    >
      <template #node-radial-guides="guideProps">
        <RadialRingGuides
          :ring-count="guideProps.data?.ringCount ?? 0"
          :radii="guideProps.data?.radii ?? []"
          :living="Boolean(workspaceSignals)"
          :half-captions="guideCaptions"
          :stacked-captions="isPhoneCanvas(rootWidth)"
        />
      </template>
      <template #node-style-guides>
        <StyleGraphGuides v-if="decoration && styleMessages" :decoration="decoration" :messages="styleMessages" :locale="locale" :phone="isPhoneCanvas(rootWidth)" />
      </template>
      <template #node-style-node="styleProps">
        <StyleGraphNode
          :node="styleProps.data"
          :selected="selectedId === styleProps.id"
          :nucleus="nucleusId === styleProps.id"
          :tab-index="activeId === styleProps.id ? 0 : -1"
          :more-label="moreLabel(styleProps.data?.remainder ?? 0)"
          :messages="styleMessages"
          :violation="violationNodes.has(styleProps.id)"
          :rtl="Boolean(decoration?.rtl)"
          :hotspot-band="showHotspots && hotspotScores?.get(styleProps.id) != null ? hotspotBand(hotspotScores.get(styleProps.id)!) : null"
          @select="emit('select', styleProps.id)"
          @toggle="emit('toggle', styleProps.id)"
        />
      </template>
      <template #zoom-pane>
        <GraphPulseLayer v-if="workspaceSignals" />
        <StyleGraphGuides v-if="decoration?.style === 'cluster' && styleMessages" :decoration="decoration" :messages="styleMessages" :locale="locale" :phone="isPhoneCanvas(rootWidth)" labels-only />
      </template>
      <template #node-overview="nodeProps">
        <OverviewNode
          :id="nodeProps.id"
          :label="nodeProps.data?.label ?? ''"
          :kind="nodeProps.data?.kind ?? ''"
          :cluster="Boolean(nodeProps.data?.cluster)"
          :cluster-size="nodeProps.data?.clusterSize ?? 0"
          :expanded="Boolean(nodeProps.data?.expanded)"
          :more="Boolean(nodeProps.data?.more)"
          :remainder="nodeProps.data?.remainder ?? 0"
          :selected="selectedId === nodeProps.id"
          :nucleus="nucleusId === nodeProps.id"
          :dimmed="Boolean(nodeProps.data?.dimmed)"
          :tab-index="activeId === nodeProps.id ? 0 : -1"
          :path="nodeProps.data?.path ?? ''"
          :depth="nodeProps.data?.depth ?? 0"
          :language="nodeProps.data?.language ?? ''"
          :entering="entering.has(nodeProps.id)"
          :enter-delay="delays.get(nodeProps.id) ?? 0"
          :more-label="moreLabel(nodeProps.data?.remainder ?? 0)"
          :expand-label="expandLabel"
          :collapse-label="collapseLabel"
          :severity-counts="severityCountsForPath(nodeProps.data?.path ?? '')"
          :label-side="labelPlacements?.get(nodeProps.id)?.side ?? ((positions.get(nodeProps.id)?.x ?? 0) < -1 ? 'start' : 'end')"
          :display-label="labelOverrides.get(nodeProps.id) ?? labelPlacements?.get(nodeProps.id)?.displayLabel"
          :entry-tag="entryTag"
          :plain-marks="plainMarks"
          :role-caption="nodeProps.data?.roleCaption"
          :role-caption-side="nodeProps.data?.roleCaptionSide"
          :child-count="nodeProps.data?.childCount"
          :inside-open-caption="insideOpenCaption"
          :inside-close-caption="insideCloseCaption"
          :expand-caption="nodeProps.data?.expandCaption"
          :group-label="groupLabel ? groupLabel(nodeProps.data?.clusterSize ?? 0) : undefined"
          :show-hotspots="showHotspots"
          :hotspot-score="hotspotScores?.get(nodeProps.id) ?? null"
          :links="nodeProps.data?.links"
          :hotspot-band-labels="hotspotBandLabels"
          @select="emit('select', nodeProps.id)"
          @toggle="emit('toggle', nodeProps.id)"
        />
      </template>
      <template #node-linear="pillProps">
        <LinearPill
          :id="pillProps.id"
          :label="pillProps.data?.label ?? ''"
          :path="pillProps.data?.path ?? ''"
          :kind="pillProps.data?.kind ?? ''"
          :cluster="Boolean(pillProps.data?.cluster)"
          :cluster-size="pillProps.data?.clusterSize ?? 0"
          :expanded="Boolean(pillProps.data?.expanded)"
          :more="Boolean(pillProps.data?.more)"
          :remainder="pillProps.data?.remainder ?? 0"
          :selected="selectedId === pillProps.id"
          :nucleus="nucleusId === pillProps.id"
          :dimmed="Boolean(pillProps.data?.dimmed)"
          :tab-index="activeId === pillProps.id ? 0 : -1"
          :more-label="moreLabel(pillProps.data?.remainder ?? 0)"
          :group-label="groupLabel ? groupLabel(pillProps.data?.clusterSize ?? 0) : String(pillProps.data?.clusterSize ?? 0)"
          :severity-counts="severityCountsForPath(pillProps.data?.path ?? '')"
          :show-hotspots="showHotspots"
          :hotspot-score="hotspotScores?.get(pillProps.id) ?? null"
          @select="emit('select', pillProps.id)"
          @toggle="emit('toggle', pillProps.id)"
        />
      </template>
      <template #edge-overview="edgeProps">
        <OverviewEdge v-bind="edgeProps" />
      </template>
      <Background variant="dots" :gap="24" :size="1" color="var(--graph-dot)" />
      <div class="vignette" aria-hidden="true"></div>
      <FitFrame
        ref="fitFrame"
        :restore="restoreView ?? null"
        :center-request="centerCamera"
        :keep-view="keepView ?? null"
        :signature="`${layout ?? 'radial'}|${fitBump ?? 0}|${nodes.map((node) => node.id).join('\n')}|${(focusIds ?? []).join(',')}`"
        :duration="fitDuration ?? 0"
        :padding="fitPadding ?? 0.2"
        :ring-count="layout === 'linear' ? 0 : (ringCount ?? 0)"
        :focus-ids="focusIds ?? []"
        :reserve-zoom-pad="reserveZoomPad"
        :layout="layout"
        :hide-overlapping-ring1="hideOverlappingRing1"
        :panel-inset="panelInset ?? 0"
        :panel-bottom-inset="panelBottomInset ?? 0"
      />
      <ZoomPad ref="zoomPad" :zoom-in="zoomIn" :zoom-out="zoomOut" :zoom-fit="zoomFit" :zoom-fit-short="zoomFitShort" :fit="fitNow" />
    </VueFlow>
    <DirectionLegend
      v-if="direction && legendPos"
      :name="legendName"
      :uses="numbers.format(legendCounts?.uses ?? direction.uses)"
      :used-by="numbers.format(legendCounts?.usedBy ?? direction.usedBy)"
      :hidden="legendCounts?.hidden ?? 0"
      :pinned="anchor.pinned"
      :locale="locale"
      :x="legendPos.x"
      :y="legendPos.y"
      :placement="legendPos.placement"
      @resize="scheduleLegend"
      @clear="clearPin"
    />
    <!-- G02: every file in the view by name, for assistive tech always and as a tappable list on phones
         (dense phone rings hide some names; the list replaces them). -->
    <div v-if="listedFiles.length > 0" class="file-list" :class="{ 'is-phone': isPhoneCanvas(rootWidth) }" data-testid="graph-file-list">
      <button
        type="button"
        class="file-list-toggle"
        :aria-expanded="fileListOpen ? 'true' : 'false'"
        aria-controls="graph-file-list-items"
        @click="fileListOpen = !fileListOpen"
      >{{ fileListLabel ? fileListLabel(listedFiles.length) : `Files in view (${listedFiles.length})` }}</button>
      <ul id="graph-file-list-items" class="file-list-items" :class="{ 'is-open': fileListOpen }" :aria-label="fileListLabel ? fileListLabel(listedFiles.length) : `Files in view (${listedFiles.length})`">
        <li v-for="file in listedFiles" :key="file.id">
          <button type="button" :data-node-id="file.id" :aria-current="selectedId === file.id ? 'true' : undefined" @click="emit('select', file.id); fileListOpen = false">{{ file.label }}</button>
        </li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
/* Incoming / outgoing highlight. Outgoing (this file uses) = warm amber, solid; incoming (files that
   use this one) = cool blue, dashed. Arrowheads point along the dependency (source → target).
   A neighbour that is both gets a split ring: amber left half, blue right half. */
.canvas {
  --dir-out: var(--color-brand-amber-ui, #e0a040);
  --dir-in: var(--sev-low-fg, #6cb6ff);
}
.canvas[data-direction-active='true'] :deep(.vue-flow__node:not([data-id="__radial-guides__"]):has(.is-dir-none)) { opacity: 0.22 !important; }
.canvas[data-direction-active='true'] :deep(.vue-flow__edge:has(> .is-dir-edge:not(.is-dir-out):not(.is-dir-in):not(.is-dir-both)) .vue-flow__edge-path) { stroke-opacity: 0.1; }
.canvas[data-direction-active='true'] :deep(.vue-flow__edge > .is-dir-edge.is-dir-out .vue-flow__edge-path),
.canvas[data-direction-active='true'] :deep(.vue-flow__edge > .is-dir-edge.is-dir-both .vue-flow__edge-path) {
  stroke: var(--dir-out) !important;
  stroke-width: calc(2.2px * var(--graph-disc-scale, 1)) !important;
  stroke-opacity: 1 !important;
  opacity: 1 !important;
}
.canvas[data-direction-active='true'] :deep(.vue-flow__edge > .is-dir-edge.is-dir-out .vue-flow__edge-path) { stroke-dasharray: none !important; }
.canvas[data-direction-active='true'] :deep(.vue-flow__edge > .is-dir-edge.is-dir-in .vue-flow__edge-path) {
  stroke: var(--dir-in) !important;
  stroke-width: calc(2.2px * var(--graph-disc-scale, 1)) !important;
  stroke-dasharray: 6 4 !important;
  stroke-opacity: 1 !important;
  opacity: 1 !important;
}
.canvas[data-direction-active='true'] :deep(.vue-flow__edge > .is-dir-edge.is-dir-both .vue-flow__edge-path) { stroke-dasharray: 6 4 !important; }
/* Flow cycle back-edges keep their own dashed return style; direction colour still applies above. */
.canvas[data-direction-active='true'] :deep(.vue-flow__edge > .is-dir-edge.is-dir-out.is-style-reverse .vue-flow__edge-path),
.canvas[data-direction-active='true'] :deep(.vue-flow__edge > .is-dir-edge.is-dir-in.is-style-reverse .vue-flow__edge-path) { stroke-dasharray: 7 4 !important; }
.canvas[data-direction-active='true'] :deep(path.dir-arrow) { fill: context-stroke; stroke: none; }
.canvas[data-direction-active='true'] :deep(.vue-flow__edge > .is-dir-edge.is-dir-in path.dir-arrow) { fill: var(--dir-in); }
.canvas[data-direction-active='true'] :deep(.vue-flow__edge > .is-dir-edge.is-dir-out path.dir-arrow),
.canvas[data-direction-active='true'] :deep(.vue-flow__edge > .is-dir-edge.is-dir-both path.dir-arrow) { fill: var(--dir-out); }
.canvas[data-direction-active='true'] :deep(.dir-flow) {
  fill: #ffffff;
  stroke: none;
  pointer-events: none;
  opacity: 0.95;
  offset-rotate: 0deg;
}
[data-theme='light'] .canvas[data-direction-active='true'] :deep(.dir-flow) { fill: #0b1628; opacity: 0.7; }
@media (prefers-reduced-motion: no-preference) {
  .canvas[data-direction-active='true'] :deep(.dir-flow) { animation: dir-flow-travel 1.5s linear infinite; }
}
/* Travels from the source end to the target end, i.e. along the dependency direction. */
@keyframes dir-flow-travel {
  from { offset-distance: 0%; opacity: 0; }
  15% { opacity: 0.95; }
  85% { opacity: 0.95; }
  to { offset-distance: 100%; opacity: 0; }
}
/* Neighbour nodes tinted by relation. */
.canvas :deep(.is-dir-out .kind-mark) { outline: calc(2px * var(--graph-disc-scale, 1)) solid var(--dir-out); outline-offset: calc(4px * var(--graph-disc-scale, 1)); border-radius: 50%; }
.canvas :deep(.is-dir-in .kind-mark) { outline: calc(2px * var(--graph-disc-scale, 1)) dashed var(--dir-in); outline-offset: calc(4px * var(--graph-disc-scale, 1)); border-radius: 50%; }
.canvas :deep(.is-dir-both .kind-mark) {
  border-radius: 50%;
  box-shadow:
    calc(-3px * var(--graph-disc-scale, 1)) 0 0 calc(1px * var(--graph-disc-scale, 1)) var(--dir-out),
    calc(3px * var(--graph-disc-scale, 1)) 0 0 calc(1px * var(--graph-disc-scale, 1)) var(--dir-in);
}
.canvas :deep(.is-dir-anchor .kind-mark) {
  outline: calc(2.5px * var(--graph-disc-scale, 1)) solid var(--color-text-primary);
  outline-offset: calc(5px * var(--graph-disc-scale, 1));
  border-radius: 50%;
}
.canvas[data-direction-pinned='true'] :deep(.is-dir-anchor .kind-mark) {
  outline-width: calc(3px * var(--graph-disc-scale, 1));
  box-shadow: 0 0 0 calc(7px * var(--graph-disc-scale, 1)) color-mix(in srgb, var(--color-text-primary) 22%, transparent);
}
.canvas :deep(.linear-pill.is-dir-out), .canvas :deep(.style-node.is-dir-out) { border-color: var(--dir-out); box-shadow: 0 0 0 2px var(--dir-out); }
.canvas :deep(.linear-pill.is-dir-in), .canvas :deep(.style-node.is-dir-in) { border-color: var(--dir-in); box-shadow: 0 0 0 2px var(--dir-in); border-style: dashed; }
.canvas :deep(.linear-pill.is-dir-both), .canvas :deep(.style-node.is-dir-both) { box-shadow: -3px 0 0 1px var(--dir-out), 3px 0 0 1px var(--dir-in); }
.canvas :deep(.linear-pill.is-dir-anchor), .canvas :deep(.style-node.is-dir-anchor) { outline: 2.5px solid var(--color-text-primary); outline-offset: 3px; }
.canvas[data-direction-pinned='true'] :deep(.linear-pill.is-dir-anchor),
.canvas[data-direction-pinned='true'] :deep(.style-node.is-dir-anchor) { outline-width: 3px; box-shadow: 0 0 0 6px color-mix(in srgb, var(--color-text-primary) 20%, transparent); }
.canvas :deep(.vue-flow__node:has(.is-dir-anchor)),
.canvas :deep(.vue-flow__node:has(.is-dir-out)),
.canvas :deep(.vue-flow__node:has(.is-dir-in)),
.canvas :deep(.vue-flow__node:has(.is-dir-both)) { opacity: 1; }

.canvas { position: relative; flex: 1; block-size: 100%; min-block-size: 0; direction: ltr; }
.canvas {
  /* Canvas surface painted by the canvas itself, so Vue Flow never covers it: navy well in the dark
     theme, a light surface with a faint blue centre in the light theme (G05). */
  background:
    radial-gradient(62% 72% at 50% 48%, #16305a 0%, #10213f 38%, #0b1628 72%, #090f1b 100%);
}
.canvas :deep(.vue-flow),
.canvas :deep(.vue-flow__background) { block-size: 100%; background: transparent; }
.canvas :deep(.vue-flow__attribution) { display: none; }
/* G6: Vue Flow puts an inline pointer-events on node wrappers, so the plain rule lost and the ring
   guides (drawn across the whole graph) swallowed clicks on the centre disc. */
.canvas :deep(.vue-flow__node[data-id="__radial-guides__"]),
.canvas :deep(.vue-flow__node[data-id="__radial-guides__"] *) {
  pointer-events: none !important;
}
/* Paint order, bottom to top: edges (their own layer) < ring guides + their captions < node circles and
   their labels. The guides used to sit above the circles, so the rings ran across the dots. */
.canvas :deep(.vue-flow__node[data-id="__radial-guides__"]) { z-index: 1 !important; }
.canvas :deep(.vue-flow__node:not([data-id="__radial-guides__"]):not(:focus-within)) { z-index: 2 !important; }
.canvas :deep(.vue-flow__edges) { z-index: 0; }
/* Names draw above circles: a node whose name shows (declutter sets data-label-lift) sits over its neighbours' circles. */
.canvas :deep(.vue-flow__node:has(> .overview-node[data-label-lift='1']):not([data-id="__radial-guides__"]):not(:focus-within):not(:hover)) { z-index: 3 !important; }
.canvas :deep(.vue-flow__node:has(> .overview-node[data-label-lift='2']):not([data-id="__radial-guides__"]):not(:focus-within):not(:hover)) { z-index: 4 !important; }
.canvas :deep(.vue-flow__node:has(> .overview-node[data-label-lift='3']):not([data-id="__radial-guides__"]):not(:focus-within):not(:hover)) { z-index: 5 !important; }
.canvas :deep(.vue-flow__node:has(> .overview-node[data-label-lift='4']):not([data-id="__radial-guides__"]):not(:focus-within):not(:hover)) { z-index: 6 !important; }
.canvas :deep(.vue-flow__node:has(> .overview-node[data-label-lift='5']):not([data-id="__radial-guides__"]):not(:focus-within):not(:hover)) { z-index: 7 !important; }
.canvas :deep(.vue-flow__node:has(> .overview-node[data-label-lift='6']):not([data-id="__radial-guides__"]):not(:focus-within):not(:hover)) { z-index: 8 !important; }
.canvas :deep(.vue-flow__handle) { opacity: 0; }
.file-list { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.file-list.is-phone {
  position: absolute; clip: auto; overflow: visible; inline-size: auto; block-size: auto; white-space: normal;
  inset-inline-start: var(--space-3, 12px); inset-block-start: calc(var(--space-3, 12px) + var(--viewer-hit-target, 2.75rem) + var(--space-4, 16px) + var(--graph-file-list-extra-top, 0px));
  z-index: var(--z-graph-controls, 5); max-inline-size: calc(100% - 2 * var(--space-3, 12px));
}
.file-list:not(.is-phone) .file-list-toggle { display: none; }
.file-list.is-phone .file-list-toggle {
  display: inline-flex; align-items: center; min-block-size: 2rem; padding-inline: var(--space-2, 8px);
  border: 1px solid var(--viewer-control-border, var(--color-border)); border-radius: var(--r-sm, 6px);
  background: var(--color-surface); color: var(--color-text-primary); font-size: var(--text-12, 0.75rem);
}
.file-list-items { list-style: none; margin: 0; padding: 0; }
.file-list.is-phone .file-list-items { display: none; }
.file-list.is-phone .file-list-items.is-open {
  display: block; margin-block-start: var(--space-1, 4px); max-block-size: 50vh; overflow: auto;
  padding: var(--space-1, 4px); border: 1px solid var(--viewer-control-border, var(--color-border));
  border-radius: var(--r-sm, 6px); background: var(--color-surface-raised, var(--color-surface));
}
.file-list-items button {
  display: block; inline-size: 100%; min-block-size: 2.75rem; text-align: start; padding-inline: var(--space-2, 8px);
  border: 0; background: transparent; color: var(--color-text-primary);
  font-family: var(--font-family-mono, ui-monospace, monospace); font-size: var(--text-12, 0.75rem);
}
.file-list-items button[aria-current='true'] { color: var(--color-brand-amber-ui); }
/* Path highlight (landing graph values). Non-colour cues: thicker path, amber ring round the active
   node, and everything off the path dims. Reduced motion: --dur-2 is 0ms, so it switches instantly. */
.canvas :deep(.vue-flow__node:not([data-id="__radial-guides__"])) {
  transition: opacity var(--dur-2, 160ms) var(--easing-product, cubic-bezier(0.2, 0, 0, 1));
}
.canvas[data-path-active='true'] :deep(.vue-flow__edge:not(.is-path) .vue-flow__edge-path) { stroke-opacity: 0.28; }
/* Dim the stroke only: opacity on the edge group also faded the SVG end markers (hollow terminals),
   which made every marker across the canvas fade out on node hover. */
.canvas :deep(.vue-flow__edge .vue-flow__edge-path) {
  transition: stroke-opacity var(--dur-2, 160ms) var(--easing-product, cubic-bezier(0.2, 0, 0, 1));
}
.canvas[data-path-active='true'] :deep(.vue-flow__node:not(.is-path):not([data-id="__radial-guides__"])) { opacity: 0.45; }
.canvas :deep(.vue-flow__edge.is-path .vue-flow__edge-path) {
  stroke: var(--color-brand-amber-ui) !important;
  stroke-width: calc(1.9px * var(--graph-disc-scale, 1)) !important;
  opacity: 1 !important;
}
.canvas :deep(.vue-flow__node.is-path-active .kind-mark) {
  outline: calc(2px * var(--graph-disc-scale, 1)) solid var(--color-brand-amber-ui);
  outline-offset: calc(7px * var(--graph-disc-scale, 1));
  border-radius: 50%;
}
@media (prefers-reduced-motion: reduce) {
  .canvas :deep(.vue-flow__node),
  .canvas :deep(.vue-flow__edge),
  .canvas :deep(.vue-flow__edge-path) { transition: none; }
}
/* Linear path: pills on the route get an amber edge, the hovered / focused one a full amber ring. */
.canvas[data-layout='linear'] :deep(.vue-flow__node.is-path .linear-pill) { border-color: var(--color-brand-amber-ui); }
.canvas[data-layout='linear'] :deep(.vue-flow__node.is-path-active .linear-pill) {
  outline: 2px solid var(--color-brand-amber-ui);
  outline-offset: 2px;
}
/* Change-impact: amber ring on affected files, even when no hover path is active. */
.canvas :deep(.vue-flow__node.is-impact .kind-mark) {
  outline: calc(2px * var(--graph-disc-scale, 1)) solid var(--color-brand-amber-ui);
  outline-offset: calc(5px * var(--graph-disc-scale, 1));
  border-radius: 50%;
}
.canvas :deep(.vue-flow__edge.is-impact .vue-flow__edge-path) {
  stroke: var(--color-brand-amber-ui) !important;
  stroke-width: calc(1.7px * var(--graph-disc-scale, 1)) !important;
}
.canvas[data-layout='linear'] :deep(.vue-flow__node.is-impact .linear-pill) {
  outline: 2px solid var(--color-brand-amber-ui);
  outline-offset: 2px;
}
/* Linear: the hovered / focused pill (and its full-name tip) paints above its neighbours. */
.canvas[data-layout='linear'] :deep(.vue-flow__node:hover),
.canvas[data-layout='linear'] :deep(.vue-flow__node:focus-within) { z-index: 1000 !important; }
.canvas :deep(.vue-flow__edge-textbg) { fill: #0f1d36; }
.canvas :deep(.vue-flow__edge-text) { fill: var(--color-text-secondary); font-size: 11px; }

/* Stable highlights live on child elements, so hover and selection do not rebuild Vue Flow arrays. */
.canvas[data-path-active='true'] :deep(.vue-flow__edge:has(> .is-highlight-path) .vue-flow__edge-path),
.canvas[data-path-active='true'] :deep(.vue-flow__edge .is-highlight-path .vue-flow__edge-path) { stroke-opacity: 1; }
.canvas :deep(.vue-flow__edge .is-highlight-path:not(.is-style-violation) .vue-flow__edge-path) {
  stroke: var(--color-brand-amber-ui) !important;
  stroke-width: calc(1.9px * var(--graph-disc-scale, 1)) !important;
  opacity: 1 !important;
}
.canvas[data-path-active='true'] :deep(.vue-flow__node:has(.is-highlight-path)) { opacity: 1; }
.canvas :deep(.is-highlight-active .kind-mark) {
  outline: calc(2px * var(--graph-disc-scale, 1)) solid var(--color-brand-amber-ui);
  outline-offset: calc(7px * var(--graph-disc-scale, 1));
  border-radius: 50%;
}
.canvas :deep(.linear-pill.is-highlight-path),
.canvas :deep(.style-node.is-highlight-path) { border-color: var(--color-brand-amber-ui); }
.canvas :deep(.linear-pill.is-highlight-active),
.canvas :deep(.style-node.is-highlight-active),
.canvas :deep(.linear-pill.is-highlight-impact),
.canvas :deep(.style-node.is-highlight-impact) {
  outline: 2px solid var(--color-brand-amber-ui);
  outline-offset: 2px;
}
.canvas :deep(.is-highlight-impact .kind-mark) {
  outline: calc(2px * var(--graph-disc-scale, 1)) solid var(--color-brand-amber-ui);
  outline-offset: calc(5px * var(--graph-disc-scale, 1));
  border-radius: 50%;
}
.canvas :deep(.vue-flow__edge .is-highlight-impact:not(.is-style-violation) .vue-flow__edge-path) {
  stroke: var(--color-brand-amber-ui) !important;
  stroke-width: calc(1.7px * var(--graph-disc-scale, 1)) !important;
}
.canvas :deep(.vue-flow__transformationpane) { will-change: transform; }
.canvas :deep(.vue-flow__edges) { shape-rendering: auto; }
.canvas :deep(.vue-flow__edge-path),
.canvas :deep(.edge-heal) { vector-effect: none; }
.canvas[data-moving='true'] :deep(*) {
  animation-play-state: paused !important;
}
.canvas:is([data-layout='layered'], [data-layout='tree'], [data-layout='cluster'], [data-layout='chord'], [data-layout='flow']) :deep(.vue-flow__node[data-id="__radial-guides__"]) { z-index: -1 !important; }
.canvas:is([data-layout='layered'], [data-layout='tree'], [data-layout='cluster'], [data-layout='chord'], [data-layout='flow']) :deep(.vue-flow__node:hover),
.canvas:is([data-layout='layered'], [data-layout='tree'], [data-layout='cluster'], [data-layout='chord'], [data-layout='flow']) :deep(.vue-flow__node:focus-within) { z-index: 1000 !important; }
.canvas:is([data-layout='chord'], [data-layout='flow'])[data-path-active='true'] :deep(.vue-flow__edge:not(:has(.is-highlight-path)) .vue-flow__edge-path) { stroke-opacity: 0.1; }
.canvas[data-layout='chord'][data-path-active='true'] :deep(.vue-flow__node:not([data-id="__radial-guides__"]):not(:has(.is-highlight-path))) { opacity: 0.3; }
/* Zero-sized guide wrappers can remain unmeasured after switching decorated layouts. */
.canvas:is([data-layout='chord'], [data-layout='flow']) :deep(.vue-flow__node[data-id="__radial-guides__"]) { visibility: visible !important; }
.canvas { --graph-style-violation: #ff6b8a; }
@media (prefers-reduced-motion: reduce) {
  .canvas :deep(*),
  .canvas :deep(*::before),
  .canvas :deep(*::after) {
    animation: none !important;
    transition: none !important;
    will-change: auto !important;
  }
}
.vignette {
  position: absolute;
  inset: 0;
  z-index: calc(var(--z-graph-controls) - 1);
  pointer-events: none;
  background: radial-gradient(ellipse at center, transparent 55%, rgba(5, 9, 16, 0.55) 100%);
}
</style>

<style scoped>
[data-theme='light'] .canvas { --graph-style-violation: #be123c; }
</style>
