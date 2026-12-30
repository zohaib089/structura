<script setup lang="ts">
import { useVueFlow } from '@vue-flow/core'
import { inject, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RADIAL_RING_GAP } from '../overview'
import { radialFitViewport, type FitBox } from '../radial-fit'
import { motionMs } from '../motion'
import { pickKeyLabels } from '../label-priority'
import { GRAPH_DISC_SCALE_KEY, GRAPH_ZOOM_KEY } from '../edge-trim'
import { DESKTOP_DISC_PX, EMBEDDED_MAX_MARK_SCALE, LABEL_PX, BASE_LABEL_PX, PHONE_DISC_PX, isPhoneCanvas, markScaleForZoom } from '../graph-mark-scale'
import {
  ZOOM_SETTLE_MS,
  asideGapsScreen,
  computeLabelRect,
  computeNucleusLabelRect,
  createZoomSettleController,
  estimateAsideSize,
  hitRect,
  overlapArea,
  type AsideMetrics,
  type Place,
  type Rect
} from '../declutter-geometry'

const props = defineProps<{
  signature: string
  duration?: number
  padding?: number
  ringCount?: number
  focusIds?: string[]
  /** Back: put this exact viewport back instead of fitting (token changes per request). */
  restore?: { token: number; viewport: { x: number; y: number; zoom: number } | null } | null
  /** Expand / collapse: keep this node where it was on screen when the person had zoomed or panned. */
  keepView?: { token: number; id: string } | null
  reserveZoomPad?: boolean
  /** Linear columns can be wider than the pane; allow a lower readable floor so the fit can still show them. */
  layout?: import('../overview').GraphLayout
  hideOverlappingRing1?: boolean
  /** Px of the canvas's right edge covered by an open side panel (0 when closed or on phones). */
  panelInset?: number
  /** Phone bottom sheet height covering the canvas (0 when closed / desktop). */
  panelBottomInset?: number
  centerRequest?: { token: number; id: string; x: number; y: number } | null
}>()
const flow = useVueFlow()
const discScaleRef = inject(GRAPH_DISC_SCALE_KEY, null)
const zoomRef = inject(GRAPH_ZOOM_KEY, null)

function overlays(canvas: HTMLElement) {
  const box = canvas.getBoundingClientRect()
  const stage = canvas.closest('.stage') ?? canvas.parentElement
  const barEl = stage?.querySelector('.floating-bar') ?? document.querySelector('.floating-bar')
  const bar = barEl?.getBoundingClientRect()
  const coach = stage?.querySelector('[data-testid="coach-mark"]')?.getBoundingClientRect()
  const zoomEl = stage?.querySelector('.zoom') ?? canvas.querySelector('.zoom') ?? document.querySelector('.vue-flow__panel.zoom, .zoom')
  const zoom = zoomEl?.getBoundingClientRect()
  const reserveZoom = Boolean(props.reserveZoomPad) && zoom && zoom.width > 0 && zoom.height > 0
  const barReserve = bar && bar.height > 0 ? Math.max(0, bar.bottom - box.top) : 0
  // Embedded: always keep a toolbar-sized top band so discs/labels cannot slide under the bar
  // when the first fit runs before the bar box is measurable.
  const topPad = props.reserveZoomPad ? 40 : 0
  // Standalone web viewer: a small breathing gap under the floating toolbar, and a bottom band so
  // outer-ring nodes and labels never sit flush against the canvas edge above the status bar.
  const standaloneGap = props.reserveZoomPad ? 0 : 12
  return {
    top: Math.max(barReserve + topPad + standaloneGap, props.reserveZoomPad ? 96 : 0),
    bottom: reserveZoom ? Math.max(0, box.bottom - zoom.top) : props.reserveZoomPad ? 0 : 24,
    right: reserveZoom ? Math.max(0, box.right - zoom.left) : 0,
    bar: bar && bar.height > 0 ? bar : null,
    zoom: reserveZoom ? zoom : null,
    coach: coach && coach.height > 0
      ? { left: coach.left - box.left, right: coach.right - box.left, top: coach.top - box.top, bottom: box.bottom - coach.top }
      : null
  }
}

/** Real painted extents in flow units: node marks, their visible labels/chips, and the outer ring. */
function measuredBoxes(canvas: HTMLElement, focus: Set<string>): FitBox[] {
  const box = canvas.getBoundingClientRect()
  const vp = flow.viewport.value
  const toFlow = (rect: DOMRect): FitBox => ({
    x: (rect.left - box.left - vp.x) / vp.zoom,
    y: (rect.top - box.top - vp.y) / vp.zoom,
    width: rect.width / vp.zoom,
    height: rect.height / vp.zoom
  })
  const boxes: FitBox[] = []
  const phone = isPhoneCanvas(canvas.clientWidth)
  // Desktop (≥640): include labels. Phone: include visible labels so fit keeps ~11px text on-screen.
  // Mid widths (481–639) still fit marks/rings only; declutter handles overflow.
  const withLabels = canvas.clientWidth >= 640 || phone
  // Phone with an expanded group: frame the whole graph (both halves, the open group and its files),
  // even at a smaller zoom, so neither side is cut off at the pane edge.
  const openFan = phone && Boolean(props.reserveZoomPad) && Boolean(canvas.querySelector('.overview-node[data-depth="2"]'))
  // Radial discs are .overview-node; linear pills are Vue Flow nodes of type 'linear' (label inside).
  canvas.querySelectorAll<HTMLElement>('.overview-node, .vue-flow__node-linear, .vue-flow__node-style-node').forEach((node) => {
    const id = node.dataset.nodeId ?? node.dataset.id ?? ''
    if (focus.size > 0 && !focus.has(id)) return
    // A hidden node (display:none, e.g. outside focus mode) measures 0x0 at the screen origin, which
    // mapped to a far-away flow point and stretched the fit to the smallest zoom.
    const nodeRect = node.getBoundingClientRect()
    if (nodeRect.width === 0 && nodeRect.height === 0) return
    boxes.push(toFlow(nodeRect))
    const aside = node.querySelector<HTMLElement>(':scope > .aside')
    // The compact (last-segment) label and the full label swap with display:none; measure the painted one.
    const labelEl = [...(aside?.querySelectorAll<HTMLElement>('.label') ?? [])].find((el) => el.getClientRects().length > 0) ?? aside
    if (withLabels && labelEl && !node.hasAttribute('data-label-hidden')) {
      const rect = labelEl.getBoundingClientRect()
      if (phone && !(openFan && node.classList.contains('is-nucleus'))) {
        // Cap horizontal extent so left/right labels don't crush zoom; prefer vertical placement instead.
        const disc = node.querySelector('.kind-mark--disc')?.getBoundingClientRect()
        const cx = disc ? (disc.left + disc.right) / 2 : (rect.left + rect.right) / 2
        const maxHalf = 40
        const left = Math.max(rect.left, cx - maxHalf)
        const right = Math.min(rect.right, cx + maxHalf)
        boxes.push(toFlow(new DOMRect(left, rect.top, Math.max(right - left, 1), rect.height)))
      } else {
        boxes.push(toFlow(rect))
      }
    }
  })
  // Open fan on a phone: keep both half captions ("USED BY · N", "USES · N") in frame too.
  if (openFan) canvas.querySelectorAll('.half-caption').forEach((el) => boxes.push(toFlow(el.getBoundingClientRect())))
  if (focus.size === 0 && (props.layout === 'layered' || props.layout === 'tree' || (props.layout === 'cluster' || props.layout === 'chord' || props.layout === 'flow'))) {
    canvas.querySelectorAll('.style-group, .vue-flow__edge .is-style-violation .vue-flow__edge-path, .vue-flow__edge .is-style-reverse .vue-flow__edge-path').forEach((el) => {
      const rect = el.getBoundingClientRect()
      if (rect.width || rect.height) boxes.push(toFlow(rect))
    })
  }
  // Linear layout has no rings: a leftover ring circle would size the fit for the radial graph.
  if (focus.size === 0 && !openFan && (props.ringCount ?? 0) > 0) {
    const rings = canvas.querySelectorAll('.ring-guides circle')
    // Embedded: an expanded group only fills part of the outer ring; fit ring 1 plus the real nodes
    // so the panel is not sized for an empty dashed circle.
    const outer = props.reserveZoomPad ? rings[0] : rings[rings.length - 1]
    if (outer) boxes.push(toFlow(outer.getBoundingClientRect()))
  }
  return boxes
}

function ringCentre(canvas: HTMLElement) {
  const guide = canvas.querySelector('.ring-guides')?.getBoundingClientRect()
  const box = canvas.getBoundingClientRect()
  const vp = flow.viewport.value
  return guide && vp.zoom > 0 ? { x: (guide.left - box.left - vp.x) / vp.zoom, y: (guide.top - box.top - vp.y) / vp.zoom } : undefined
}

function panelInsetPx(canvas: HTMLElement) {
  return Math.min(Math.max(props.panelInset ?? 0, 0), canvas.clientWidth * 0.7)
}

function fitOnce(duration = props.duration ?? 0) {
  const canvas = flow.vueFlowRef.value
  const focus = new Set(props.focusIds ?? [])
  if (!canvas || canvas.clientWidth === 0 || flow.viewport.value.zoom <= 0) return false
  const boxes = measuredBoxes(canvas, focus)
  if (boxes.length === 0) return false
  const measured = overlays(canvas)
  const phone = isPhoneCanvas(canvas.clientWidth)
  const openFan = phone && Boolean(props.reserveZoomPad) && Boolean(canvas.querySelector('.overview-node[data-depth="2"]'))
  // An open side panel covers the right edge: fit into the free area left of it (the viewport origin
  // stays at the canvas's left edge, so a narrower width is exactly that area).
  const inset = panelInsetPx(canvas)
  // In RTL the zoom pad is on the left; reserve that side for the new graph styles.
  const zoomOnLeft = (props.layout === 'chord' || props.layout === 'flow') && !phone && Boolean(measured.zoom) &&
    Boolean(measured.zoom && (measured.zoom.left + measured.zoom.right) / 2 < canvas.getBoundingClientRect().left + canvas.clientWidth / 2)
  const input = {
    width: canvas.clientWidth - inset,
    height: canvas.clientHeight,
    reserve: {
      top: measured.top,
      // Embedded desktop: the zoom pad sits in the right-hand reserve, so only the Tips chip needs a
      // bottom band and the graph can use the full panel height. Phone and web keep their reserves.
      bottom: props.reserveZoomPad && !phone
        ? Math.max(measured.coach?.bottom ?? 0, 56)
        : Math.max(
          measured.bottom,
          measured.coach?.bottom ?? 0,
          props.reserveZoomPad ? 150 : 0,
          phone ? (props.panelBottomInset ?? 0) : 0
        ),
      // Phone with an open sheet: the zoom pad is a short row above the sheet (bottom reserve), so its
      // width must not also narrow the fit; keep the usual 56px edge reserve only.
      // Embedded phone: the bottom reserve below already clears the zoom pad, so the pad does not also take a
      // full column on the right (that pushed the graph left and clipped its right edge).
      right: zoomOnLeft ? 0 : (phone && props.reserveZoomPad
        ? 0
        : phone && measured.zoom && measured.zoom.width > measured.zoom.height
        ? (props.reserveZoomPad ? 56 : 0)
        : Math.max(measured.right - inset, props.reserveZoomPad ? 56 : 0)),
      left: zoomOnLeft && measured.zoom ? Math.max(56, measured.zoom.right - canvas.getBoundingClientRect().left) : 0,
    },
    nodes: boxes,
    ringRadius: focus.size === 0 && (props.ringCount ?? 0) > 0 && !openFan ? RADIAL_RING_GAP : null,
    // Phone: extra padding so kept labels are not clipped at the canvas edge.
    // Embedded desktop: slightly tighter than 0.2 so ring-1 labels keep more screen arc.
    // Embedded panes and phones: keep a disc radius + margin of clear space on every side, so the circles at the
    // rim (and the selected ring) are never cut off by the pane edge at 300px or 900px.
    edge: props.reserveZoomPad || phone ? (phone ? PHONE_DISC_PX : DESKTOP_DISC_PX) / 2 + 12 : DESKTOP_DISC_PX / 2 + 8,
    padding: (props.layout === 'layered' || props.layout === 'tree' || (props.layout === 'cluster' || props.layout === 'chord' || props.layout === 'flow')) && !phone ? 0.03 : phone ? Math.max(props.padding ?? 0.2, 0.22) : props.reserveZoomPad ? Math.min(props.padding ?? 0.2, 0.12) : (props.padding ?? 0.2),
    // Phone with an expanded group: ring 2 fans out on one side only, so a fit centred on the
    // nucleus would push that fan off the panel. Fit the painted bounds instead.
    center: openFan ? undefined : ringCentre(canvas),
    // An open fan on a phone may zoom out past the label floor a little, so the current file stays in frame.
    minZoom: props.reserveZoomPad
      ? (LABEL_PX / (BASE_LABEL_PX * EMBEDDED_MAX_MARK_SCALE)) * (
          openFan ? 0.35 : props.layout && props.layout !== 'radial' && phone ? 0.22 : props.layout && props.layout !== 'radial' ? 0.35 : 1
        )
      : props.layout && props.layout !== 'radial' ? (phone ? 0.08 : 0.05) : undefined
  }
  let viewport = radialFitViewport(input)
  // Hard clamp: after a width-limited or minZoom fit, shift or shrink so no disc
  // sits under the top toolbar reserve.
  const minTop = input.reserve.top
  const maxBottom = input.height - input.reserve.bottom
  const topPx = (vp: typeof viewport) => Math.min(...boxes.map((n) => vp.y + n.y * vp.zoom))
  const botPx = (vp: typeof viewport) => Math.max(...boxes.map((n) => vp.y + (n.y + n.height) * vp.zoom))
  const overflowTop = topPx(viewport) - minTop
  if (overflowTop < 0) viewport = { ...viewport, y: viewport.y - overflowTop }
  const overflowBot = botPx(viewport) - maxBottom
  if (overflowBot > 0) {
    const span = Math.max(botPx(viewport) - topPx(viewport), 1)
    const room = Math.max(maxBottom - minTop, 1)
    const wanted = viewport.zoom * (room / span) * 0.98
    const nextZoom = Math.max(input.minZoom ?? 0.05, wanted)
    const cx = input.center?.x ?? 0
    const cy = input.center?.y ?? 0
    viewport = {
      zoom: nextZoom,
      x: input.reserve.left + (input.width - input.reserve.left - (input.reserve.right ?? 0)) / 2 - cx * nextZoom,
      y: minTop + room / 2 - cy * nextZoom
    }
    if (wanted >= (input.minZoom ?? 0.05)) {
      if (topPx(viewport) < minTop) viewport = { ...viewport, y: viewport.y + (minTop - topPx(viewport)) }
    } else {
      // Still too tall at the smallest readable zoom (a short pane): keep the centre file in the
      // middle of the free band instead of pinning the top row, which pushed it out of view.
      const mark = canvas.querySelector('.overview-node.is-nucleus .kind-mark, .overview-node.is-nucleus')?.getBoundingClientRect()
      if (mark) {
        const box = canvas.getBoundingClientRect()
        const vp = flow.viewport.value
        const fy = ((mark.top + mark.bottom) / 2 - box.top - vp.y) / vp.zoom
        const fx = ((mark.left + mark.right) / 2 - box.left - vp.x) / vp.zoom
        const freeW = input.width - input.reserve.left - (input.reserve.right ?? 0)
        viewport = { ...viewport, y: minTop + room / 2 - fy * nextZoom }
        // Linear: centre horizontally on the fitted span unless that would push the centre file out.
        const px = viewport.x + fx * nextZoom
        if (px < input.reserve.left + 24 || px > input.reserve.left + freeW - 24) viewport = { ...viewport, x: input.reserve.left + freeW / 2 - fx * nextZoom }
      }
    }
  }
  void flow.setViewport(viewport, { duration })
  applyMarkScaleNow(canvas, viewport.zoom)
  return true
}

let scaleInitialized = false
let isFitting = false
let lastAppliedMark = 1
let lastAppliedDisc = 1

function applyMarkScaleNow(el: HTMLElement, zoom: number): boolean {
  if (!(zoom > 0)) return false
  // Phone raises the mark-scale cap so labels stay ≈11px / discs ≥20px; desktop unchanged (a3695cd).
  const phone = isPhoneCanvas(el.clientWidth)
  const { mark, disc } = markScaleForZoom(zoom, phone, props.reserveZoomPad ? EMBEDDED_MAX_MARK_SCALE : undefined)
  const markStr = mark.toFixed(3)
  const discNum = Number(disc.toFixed(3))
  const markNum = Number(markStr)
  const changed =
    !scaleInitialized ||
    Math.abs(markNum - lastAppliedMark) > 1e-4 ||
    Math.abs(discNum - lastAppliedDisc) > 1e-4
  if (!changed) return false
  lastAppliedMark = markNum
  lastAppliedDisc = discNum
  scaleInitialized = true
  el.style.setProperty('--graph-mark-scale', markStr)
  el.style.setProperty('--graph-disc-scale', discNum.toFixed(3))
  if (discScaleRef) discScaleRef.value = discNum
  return true
}

let declutterTimer = 0
let settleRaf1 = 0
let settleRaf2 = 0
const zoomSettler = createZoomSettleController(ZOOM_SETTLE_MS)

function cancelPendingSettle() {
  zoomSettler.cancel()
  window.clearTimeout(declutterTimer)
  declutterTimer = 0
  if (settleRaf1) { cancelAnimationFrame(settleRaf1); settleRaf1 = 0 }
  if (settleRaf2) { cancelAnimationFrame(settleRaf2); settleRaf2 = 0 }
}

function scheduleDeclutter() {
  window.clearTimeout(declutterTimer)
  declutterTimer = window.setTimeout(() => {
    declutterTimer = 0
    settleRaf1 = requestAnimationFrame(() => {
      settleRaf1 = 0
      declutter()
    })
  }, ZOOM_SETTLE_MS)
}

function scheduleZoomSettle() {
  zoomSettled.value = false
  window.clearTimeout(declutterTimer)
  declutterTimer = 0
  zoomSettler.schedule(() => {
    const el = flow.vueFlowRef.value
    if (!el) return
    settleRaf1 = requestAnimationFrame(() => {
      settleRaf1 = 0
      const target = flow.vueFlowRef.value
      if (!target) return
      const changed = applyMarkScaleNow(target, flow.viewport.value.zoom)
      if (changed) {
        // Wait one frame after updating CSS scale vars so declutter's single batch-read measures settled boxes.
        settleRaf2 = requestAnimationFrame(() => {
          settleRaf2 = 0
          declutter()
          zoomSettled.value = true
        })
      } else {
        declutter()
        zoomSettled.value = true
      }
    })
  })
}

/** Marks grow with the zoom-out so labels stay ≈11.5px on screen; fit is re-measured once they settle. */
function frame() {
  return new Promise<void>((done) => requestAnimationFrame(() => done()))
}

function overlayScreenBoxes(canvas: HTMLElement): Rect[] {
  const measured = overlays(canvas)
  const boxes: Rect[] = []
  if (measured.bar) boxes.push(measured.bar)
  if (measured.zoom) boxes.push(measured.zoom)
  const stage = canvas.closest('.stage') ?? canvas.parentElement
  const coachEl = stage?.querySelector('[data-testid="coach-mark"]')
  const coachBox = coachEl?.getBoundingClientRect()
  if (coachBox && coachBox.width > 0 && coachBox.height > 0) boxes.push(coachBox)
  const inset = panelInsetPx(canvas)
  if (inset > 0) {
    const box = canvas.getBoundingClientRect()
    boxes.push({ left: box.right - inset, right: box.right, top: box.top, bottom: box.bottom })
  }
  return boxes
}

interface MeasuredNode {
  el: HTMLElement
  aside: HTMLElement
  id: string
  isNucleus: boolean
  isSelected: boolean
  isGroup: boolean
  isOpenGroup: boolean
  hasFindings: boolean
  depth: number
  kind: string
  hotspotBand: string
  links: number
  defaultStart: boolean
  nodeRect: Rect
  discRect: Rect
  asideRect: Rect
  metrics: AsideMetrics
}

interface FinalLabelState {
  flip: Place | null
  nudgeX: number | null
  nudgeY: number | null
  compact: boolean
  tight: boolean
  mini: boolean
  hidden: boolean
  quiet: boolean
  lift: number | null
}

function defaultState(): FinalLabelState {
  return {
    flip: null,
    nudgeX: null,
    nudgeY: null,
    compact: false,
    tight: false,
    mini: false,
    hidden: false,
    quiet: false,
    lift: null
  }
}

function measureNodesBatch(nodes: HTMLElement[]): MeasuredNode[] {
  const measured: MeasuredNode[] = []
  for (const el of nodes) {
    const aside = el.querySelector<HTMLElement>(':scope > .aside')
    if (!aside) continue
    const discEl = el.querySelector('.kind-mark--disc') ?? el.querySelector('.kind-mark') ?? el
    const nodeRect = el.getBoundingClientRect()
    const discRect = discEl.getBoundingClientRect()
    const asideRect = aside.getBoundingClientRect()
    const mainLabel = aside.querySelector<HTMLElement>(':scope > .label:not(.label--compact):not(.label--mid):not(.label--midw)')
    const compactLabel = aside.querySelector<HTMLElement>(':scope > .label--compact')
    const midLabel = aside.querySelector<HTMLElement>(':scope > .label--mid')
    const labelRect = mainLabel ? mainLabel.getBoundingClientRect() : asideRect
    const isGroup = el.dataset.nbhGroup === 'true'
    measured.push({
      el,
      aside,
      id: el.dataset.nodeId ?? '',
      isNucleus: el.classList.contains('is-nucleus'),
      isSelected: el.classList.contains('is-selected'),
      isGroup,
      isOpenGroup: isGroup && el.dataset.expanded === 'true',
      hasFindings: el.dataset.hasFindings === 'true',
      depth: Number(el.dataset.depth ?? NaN),
      kind: el.dataset.nodeKind ?? '',
      hotspotBand: el.dataset.hotspotBand ?? '',
      links: Number(el.dataset.links ?? 0) || 0,
      defaultStart: aside.classList.contains('aside--start'),
      nodeRect,
      discRect,
      asideRect,
      metrics: {
        width: asideRect.width,
        height: asideRect.height,
        labelHeight: labelRect.height,
        fullLen: mainLabel?.textContent?.trim().length ?? 0,
        compactLen: compactLabel?.textContent?.trim().length ?? 0,
        midLen: midLabel?.textContent?.trim().length ?? 0,
        hasCompact: Boolean(compactLabel),
        hasMid: Boolean(midLabel),
        isGroup
      }
    })
  }
  return measured
}

function applyStatesBatch(measured: MeasuredNode[], states: Map<string, FinalLabelState>) {
  for (const m of measured) {
    const st = states.get(m.id)
    if (!st) continue
    const n = m.el
    if (st.flip) n.setAttribute('data-label-flip', st.flip)
    else n.removeAttribute('data-label-flip')

    if (st.compact) n.setAttribute('data-label-compact', 'true')
    else n.removeAttribute('data-label-compact')

    if (st.tight) n.setAttribute('data-label-tight', 'true')
    else n.removeAttribute('data-label-tight')

    if (st.mini) n.setAttribute('data-label-mini', 'true')
    else n.removeAttribute('data-label-mini')

    if (st.hidden) n.setAttribute('data-label-hidden', 'true')
    else n.removeAttribute('data-label-hidden')

    if (st.quiet) n.setAttribute('data-label-quiet', 'true')
    else n.removeAttribute('data-label-quiet')

    if (st.lift !== null) n.setAttribute('data-label-lift', String(Math.min(6, st.lift)))
    else n.removeAttribute('data-label-lift')

    if (st.nudgeX !== null && st.nudgeX !== 0) n.style.setProperty('--label-nudge-x', `${st.nudgeX}px`)
    else n.style.removeProperty('--label-nudge-x')

    if (st.nudgeY !== null && st.nudgeY !== 0) n.style.setProperty('--label-nudge-y', `${st.nudgeY}px`)
    else n.style.removeProperty('--label-nudge-y')
  }
}

/**
 * Declutter: paint labels in priority order (entry, selection, files with findings, inner rings first)
 * and hide any label that would overlap an already painted label or another node's mark. Hidden names
 * stay in aria-label/title and reappear on hover, keyboard focus and selection.
 *
 * Refactored to strictly separate phases:
 *   0. Batch-reset prior declutter attributes (write-only)
 *   1. Single batch-read of node/disc/aside geometry (read-only)
 *   2. Pure-JS rect placement math (zero DOM reads/writes)
 *   3. Single batch-write of final attributes & CSS variables (write-only)
 */
function declutter() {
  const canvas = flow.vueFlowRef.value
  if (!canvas) return
  const nodes = [...canvas.querySelectorAll<HTMLElement>('.overview-node')].filter((n) => n.querySelector(':scope > .aside'))
  if (nodes.length === 0) return

  // Phase 0: batch-reset prior declutter attributes (write-only, no reads interleaved).
  for (const n of nodes) {
    n.removeAttribute('data-label-hidden')
    n.removeAttribute('data-label-flip')
    n.removeAttribute('data-label-mid')
    n.removeAttribute('data-label-compact')
    n.removeAttribute('data-label-tight')
    n.removeAttribute('data-label-mini')
    n.removeAttribute('data-label-quiet')
    n.style.removeProperty('--label-nudge-x')
    n.style.removeProperty('--label-nudge-y')
  }

  // Phase 1: single batch-read of canvas, overlays, captions, and all node boxes.
  const zoom = Math.max(flow.viewport.value.zoom, 1e-6)
  const canvasWidth = canvas.clientWidth
  const phone = isPhoneCanvas(canvasWidth)
  const { mark: markScale, disc: discScale } = markScaleForZoom(
    zoom,
    phone,
    props.reserveZoomPad ? EMBEDDED_MAX_MARK_SCALE : undefined
  )
  const { asideGap, asideGapV } = asideGapsScreen(markScale, zoom)
  const rtl = typeof getComputedStyle === 'function' ? getComputedStyle(canvas).direction === 'rtl' : false
  const bounds = canvas.getBoundingClientRect()
  const guide = canvas.querySelector('.ring-guides')?.getBoundingClientRect() ?? null
  const measured = measureNodesBatch(nodes)

  if (props.reserveZoomPad) {
    declutterEmbedded(canvas, measured, bounds, guide, zoom, markScale, discScale, asideGap, asideGapV, rtl, phone)
    return
  }

  const desktop = canvasWidth >= 640
  if (desktop) {
    declutterDesktop(canvas, measured, zoom, markScale, asideGap, asideGapV, rtl)
    return
  }

  declutterPhone(canvas, measured, bounds, guide, zoom, markScale, asideGap, asideGapV, rtl)
}

function declutterDesktop(
  canvas: HTMLElement,
  measured: MeasuredNode[],
  zoom: number,
  markScale: number,
  asideGap: number,
  asideGapV: number,
  rtl: boolean
) {
  const overlayBoxes = props.hideOverlappingRing1 ? overlayScreenBoxes(canvas) : []
  const states = new Map<string, FinalLabelState>(measured.map((m) => [m.id, defaultState()]))
  const currentRect = new Map<string, Rect>(measured.map((m) => [m.id, m.asideRect]))

  const rectFor = (m: MeasuredNode, place: Place): Rect => {
    const { width, height } = estimateAsideSize(m.metrics, place, false, false, false, markScale, zoom)
    return computeLabelRect({
      nodeRect: m.nodeRect,
      width,
      height,
      place,
      nudgeFlowPx: 0,
      zoom,
      asideGapScreen: asideGap,
      asideGapVScreen: asideGapV,
      rtl
    })
  }

  const hitsAny = (m: MeasuredNode, r: Rect): boolean => {
    for (const d of measured) {
      if (d.id !== m.id && hitRect(r, d.discRect)) return true
    }
    for (const other of measured) {
      if (other.id === m.id || other.isNucleus) continue
      if (states.get(other.id)?.hidden) continue
      const oRect = currentRect.get(other.id)
      if (oRect && hitRect(r, oRect)) return true
    }
    return false
  }

  // Pass 1: flip to opposite side when initial box hits another disc/label.
  const flipped = new Map<string, Place>()
  for (const m of measured) {
    if (m.isNucleus) continue
    const label = currentRect.get(m.id)!
    if (!hitsAny(m, label)) continue
    const nextSide: Place = m.defaultStart ? 'end' : 'start'
    flipped.set(m.id, nextSide)
  }
  for (const [id, side] of flipped) {
    const m = measured.find((x) => x.id === id)!
    states.get(id)!.flip = side
    currentRect.set(id, rectFor(m, side))
  }

  // Pass 2: hide residuals that still collide after flip.
  for (const m of measured) {
    if (m.isNucleus) continue
    const box = currentRect.get(m.id)!
    if (!hitsAny(m, box)) continue
    states.get(m.id)!.hidden = true
  }

  // Pass 3: keep clear of overlays when hideOverlappingRing1 is set.
  if (props.hideOverlappingRing1 && overlayBoxes.length > 0) {
    for (const m of measured) {
      if (m.isNucleus) continue
      const st = states.get(m.id)!
      if (st.hidden) continue
      const label = currentRect.get(m.id)!
      if (!overlayBoxes.some((box) => hitRect(label, box, 4))) continue
      const belowRect = rectFor(m, 'below')
      const hitsOverlay = overlayBoxes.some((box) => hitRect(belowRect, box, 4))
      if (!hitsOverlay && !hitsAny(m, belowRect)) {
        st.flip = 'below'
        currentRect.set(m.id, belowRect)
      } else {
        st.hidden = true
      }
    }
  }

  applyStatesBatch(measured, states)
}

function declutterPhone(
  canvas: HTMLElement,
  measured: MeasuredNode[],
  bounds: Rect,
  guide: Rect | null,
  zoom: number,
  markScale: number,
  asideGap: number,
  asideGapV: number,
  rtl: boolean
) {
  const edgePad = 6
  const cx = guide ? (guide.left + guide.right) / 2 : (bounds.left + bounds.right) / 2
  const cy0 = guide ? (guide.top + guide.bottom) / 2 : (bounds.top + bounds.bottom) / 2
  const overlayBoxes = props.hideOverlappingRing1 ? overlayScreenBoxes(canvas) : []

  const outside = (r: Rect) =>
    r.left < bounds.left + edgePad ||
    r.right > bounds.right - edgePad ||
    r.top < bounds.top + edgePad ||
    r.bottom > bounds.bottom - edgePad ||
    overlayBoxes.some((box) => hitRect(r, box, 4))

  const isMust = (m: MeasuredNode) => {
    if (m.isNucleus || m.isSelected) return true
    if (m.isGroup) return true
    if (props.hideOverlappingRing1) return false
    if (m.depth === 1) return true
    if (m.hasFindings) return true
    return false
  }

  const placementsFor = (m: MeasuredNode): Place[] => {
    const west = (m.discRect.left + m.discRect.right) / 2 < cx
    const south = (m.discRect.top + m.discRect.bottom) / 2 >= cy0
    const vertical = south ? (['below', 'above'] as const) : (['above', 'below'] as const)
    return west
      ? [vertical[0], vertical[1], 'end', 'start']
      : ['end', vertical[0], vertical[1], 'start']
  }

  const states = new Map<string, FinalLabelState>(measured.map((m) => [m.id, defaultState()]))
  const activeLabels = new Map<string, Rect>()
  for (const m of measured) {
    if (m.isNucleus) activeLabels.set(m.id, m.asideRect)
    else activeLabels.set(m.id, m.asideRect)
  }

  const conflicts = (m: MeasuredNode, box: Rect, pad = 2) => {
    if (outside(box)) return true
    for (const other of measured) {
      if (other.id !== m.id && hitRect(box, other.discRect, pad)) return true
    }
    for (const [id, oBox] of activeLabels) {
      if (id === m.id) continue
      if (states.get(id)?.hidden) continue
      if (hitRect(box, oBox, pad)) return true
    }
    return false
  }

  const rectFor = (m: MeasuredNode, place: Place, nudge: number): Rect => {
    const { width, height } = estimateAsideSize(m.metrics, place, false, false, false, markScale, zoom)
    return computeLabelRect({
      nodeRect: m.nodeRect,
      width,
      height,
      place,
      nudgeFlowPx: nudge,
      zoom,
      asideGapScreen: asideGap,
      asideGapVScreen: asideGapV,
      rtl
    })
  }

  const ordered = measured
    .filter((m) => !m.isNucleus)
    .sort((a, b) => {
      const score = (m: MeasuredNode) => {
        if (m.hasFindings) return 0
        if (m.isGroup) return 0.5
        if (m.depth === 1) return 1
        return 2 + (Number.isNaN(m.depth) ? 9 : m.depth)
      }
      return score(a) - score(b)
    })

  const unplacedFindings: string[] = []
  const nudges = [0, -12, 12, -24, 24]
  const wideNudges = [-36, 36, -48, 48, -60, 60]

  for (const m of ordered) {
    const st = states.get(m.id)!
    let placed = false
    const places = placementsFor(m)
    outer: for (const place of places) {
      for (const nudge of nudges) {
        const box = rectFor(m, place, nudge)
        if (!conflicts(m, box)) {
          st.flip = place
          st.nudgeX = place === 'above' || place === 'below' ? nudge : null
          st.nudgeY = place === 'above' || place === 'below' ? null : nudge
          activeLabels.set(m.id, box)
          placed = true
          break outer
        }
      }
    }
    if (placed) continue

    if (isMust(m)) {
      const keepAlways = m.isSelected || m.isGroup || m.hasFindings
      if (!keepAlways) {
        outerWide: for (const place of places) {
          for (const nudge of wideNudges) {
            const box = rectFor(m, place, nudge)
            if (!conflicts(m, box)) {
              st.flip = place
              st.nudgeX = place === 'above' || place === 'below' ? nudge : null
              st.nudgeY = place === 'above' || place === 'below' ? null : nudge
              activeLabels.set(m.id, box)
              placed = true
              break outerWide
            }
          }
        }
        if (placed) continue
      }
      if (m.hasFindings) {
        unplacedFindings.push(m.id || m.el.querySelector('.label')?.textContent || '?')
      }
      const south = (m.discRect.top + m.discRect.bottom) / 2 >= cy0
      const fallbackPlace: Place = south ? 'below' : 'above'
      const fallbackBox = rectFor(m, fallbackPlace, 0)
      st.flip = fallbackPlace
      st.nudgeX = null
      st.nudgeY = null
      activeLabels.set(m.id, fallbackBox)
      if (!keepAlways && conflicts(m, fallbackBox, -1)) {
        st.flip = null
        st.hidden = true
        activeLabels.delete(m.id)
      }
      continue
    }

    st.flip = null
    st.nudgeX = null
    st.nudgeY = null
    st.hidden = true
    activeLabels.delete(m.id)
  }

  // Final pass: hide only non-must that still conflict/clip after must-keep settled.
  for (const m of ordered) {
    const st = states.get(m.id)!
    if (isMust(m) || st.hidden) continue
    const box = activeLabels.get(m.id)
    if (!box) continue
    if (conflicts(m, box)) {
      st.hidden = true
      activeLabels.delete(m.id)
    }
  }

  applyStatesBatch(measured, states)

  if (unplacedFindings.length > 0) {
    canvas.setAttribute('data-unplaced-findings', unplacedFindings.join(','))
  } else {
    canvas.removeAttribute('data-unplaced-findings')
  }
}

/**
 * Embedded (editor panel) declutter, desktop and narrow alike. Labels are placed greedily in priority
 * order (selection, folder groups, ring 1, findings, then outer rings). All candidate evaluations run
 * in pure JS against the single batch-read snapshot, then one batch-write applies final attributes.
 */
function declutterEmbedded(
  canvas: HTMLElement,
  measured: MeasuredNode[],
  bounds: Rect,
  guide: Rect | null,
  zoom: number,
  markScale: number,
  discScale: number,
  asideGap: number,
  asideGapV: number,
  rtl: boolean,
  narrow: boolean
) {
  const cx = guide ? (guide.left + guide.right) / 2 : (bounds.left + bounds.right) / 2
  const cy = guide ? (guide.top + guide.bottom) / 2 : (bounds.top + bounds.bottom) / 2
  const overlayBoxes = overlayScreenBoxes(canvas)
  const edgePad = 6
  const labelPad = 6
  const discPad = narrow ? 2 : 5

  // Read captions & plates once during the read phase.
  const fixed: { id: string; box: Rect; pad: number }[] = measured.map((m) => ({
    id: m.id,
    box: m.discRect,
    pad: discPad
  }))
  const captionEls = canvas.parentElement?.querySelectorAll<HTMLElement>('.half-caption, [data-half-caption]')
  captionEls?.forEach((el, i) => fixed.push({ id: `::caption${i}`, box: el.getBoundingClientRect(), pad: labelPad }))
  const captionPlateRects: Rect[] = []
  canvas.querySelectorAll<SVGElement | HTMLElement>('.half-caption, .half-caption-plate, [data-half-caption]').forEach((el) => {
    const r = el.getBoundingClientRect()
    if (r.width > 0 && r.height > 0) captionPlateRects.push(r)
  })
  const fileView = Boolean(canvas.querySelector('.half-caption'))
  const listed = Boolean(
    canvas.closest('.graph-canvas, [data-testid="graph-canvas"]')?.querySelector('[data-testid="graph-file-list"]')
  )

  const clipPenalty = (r: Rect) => {
    let p = 0
    if (r.left < bounds.left + edgePad) p += (bounds.left + edgePad - r.left) * 400
    if (r.right > bounds.right - edgePad) p += (r.right - bounds.right + edgePad) * 400
    if (r.top < bounds.top + edgePad) p += (bounds.top + edgePad - r.top) * 400
    if (r.bottom > bounds.bottom - edgePad) p += (r.bottom - bounds.bottom + edgePad) * 400
    for (const o of overlayBoxes) p += overlapArea(r, o, 4) * 50
    return p
  }

  const states = new Map<string, FinalLabelState>(measured.map((m) => [m.id, defaultState()]))
  const placedRects = new Map<string, Rect>()

  // 1. Place centre file's name + tag first in pure JS.
  for (const m of measured) {
    if (!m.isNucleus) continue
    const measuredGap = m.asideRect.top - m.nodeRect.bottom
    const fallbackGap = (narrow ? 12 : 10 * discScale + 4) * zoom
    const nucleusGap = measuredGap > 0 && measuredGap < fallbackGap * 2 ? measuredGap : fallbackGap
    const candidates: { place: 'below' | 'above'; nudge: number }[] = [
      { place: 'below', nudge: 0 },
      { place: 'above', nudge: 0 }
    ]
    for (const d of [16, 32, 48, 64]) {
      for (const place of ['below', 'above'] as const) {
        for (const s of [-1, 1]) candidates.push({ place, nudge: d * s })
      }
    }
    let bestN = candidates[0]!
    let bestRect = m.asideRect
    let bestCost = Infinity
    for (const c of candidates) {
      const r = computeNucleusLabelRect({
        nodeRect: m.nodeRect,
        width: m.metrics.width,
        height: m.metrics.height,
        nucleusGapScreen: nucleusGap,
        place: c.place,
        nudgeFlowPx: c.nudge,
        zoom
      })
      let cc = clipPenalty(r)
      for (const o of fixed) cc += overlapArea(r, o.box, o.id === m.id ? 2 : o.pad)
      if (cc < bestCost - 0.5) {
        bestCost = cc
        bestN = c
        bestRect = r
      }
      if (cc <= 0) break
    }
    const st = states.get(m.id)!
    st.flip = bestN.place
    st.nudgeX = bestN.nudge
    placedRects.set(m.id, bestRect)
    fixed.push({ id: `${m.id}::nucleus`, box: bestRect, pad: Math.max(labelPad, 10) })
  }

  const ring1Count = measured.filter((m) => m.depth === 1).length
  const crowdedRing1 = ring1Count > 24 && (!narrow || listed)
  const keyIds = new Set<string>()
  const isMust = (m: MeasuredNode) =>
    m.isSelected ||
    m.isGroup ||
    keyIds.has(m.id) ||
    (m.depth === 1 && !(fileView && narrow) && !crowdedRing1)
  const score = (m: MeasuredNode) => {
    if (m.isSelected) return -1
    if (m.isGroup) return 0
    if (keyIds.has(m.id)) return 0.5
    if (m.depth === 1) return 1
    if (m.hasFindings) return 2
    return 3 + (Number.isNaN(m.depth) ? 9 : m.depth)
  }

  const ordered = measured.filter((m) => !m.isNucleus).sort((a, b) => score(a) - score(b))
  if (narrow) {
    for (const id of pickKeyLabels(
      ordered.map((m) => ({
        id: m.id,
        kind: m.kind,
        selected: m.isSelected,
        nucleus: false,
        hasFindings: m.hasFindings,
        highHotspot: m.hotspotBand === 'high',
        links: m.links
      }))
    )) {
      keyIds.add(id)
    }
    ordered.sort((a, b) => score(a) - score(b))
  }

  // Precompute per-node candidate directions, nudges, and level specs once.
  interface NodeSearchSpec {
    places: Place[]
    nudges: number[]
    levels: [boolean, boolean, boolean][]
    toward: Place
  }
  const specs = new Map<string, NodeSearchSpec>()
  for (const m of ordered) {
    const dx = (m.discRect.left + m.discRect.right) / 2 - cx
    const dy = (m.discRect.top + m.discRect.bottom) / 2 - cy
    const len = Math.hypot(dx, dy) || 1
    const cos = dx / len
    const sin = dy / len
    const outSide: Place = cos >= 0 ? 'end' : 'start'
    const inSide: Place = cos >= 0 ? 'start' : 'end'
    const outVert: Place = sin >= 0 ? 'below' : 'above'
    const inVert: Place = sin >= 0 ? 'above' : 'below'
    const places: Place[] = m.isOpenGroup
      ? [inVert, outVert, inSide]
      : Math.abs(cos) >= 0.4
        ? [outSide, outVert, inVert, inSide]
        : [outVert, outSide, inSide, inVert]
    const towardSign = cos >= 0 ? -1 : 1
    const nudges = m.isOpenGroup
      ? [38, 26, 16, 8, 0].map((v) => v * towardSign)
      : narrow && isMust(m)
        ? [0, -8, 8, -16, 16, -26, 26, -38, 38, -50, 50, -64, 64, -80, 80, -96, 96]
        : [0, -8, 8, -16, 16, -26, 26, -38, 38]
    const levels: [boolean, boolean, boolean][] = narrow
      ? [
          [false, false, false],
          [true, false, false],
          [true, true, false],
          ...(keyIds.has(m.id) ? [] : [[true, true, true] as [boolean, boolean, boolean]])
        ]
      : [
          [false, false, false],
          [true, false, false]
        ]
    specs.set(m.id, { places, nudges, levels, toward: (m.discRect.left + m.discRect.right) / 2 >= cx ? 'start' : 'end' })
  }

  const candidateRect = (
    m: MeasuredNode,
    place: Place,
    nudge: number,
    compact: boolean,
    tight: boolean,
    mini: boolean
  ): Rect => {
    const { width, height } = estimateAsideSize(m.metrics, place, compact, tight, mini, markScale, zoom)
    return computeLabelRect({
      nodeRect: m.nodeRect,
      width,
      height,
      place,
      nudgeFlowPx: nudge,
      zoom,
      asideGapScreen: asideGap,
      asideGapVScreen: asideGapV,
      rtl
    })
  }

  type Choice = {
    place: Place
    nudge: number
    compact: boolean
    tight: boolean
    mini: boolean
    hidden: boolean
    cost: number
    rect: Rect
  }

  const runGreedy = (order: MeasuredNode[]) => {
    const placed: { id: string; box: Rect; pad: number }[] = []
    const choices = new Map<string, Choice>()
    const stuck: MeasuredNode[] = []
    let total = 0

    const evalCost = (ownId: string, r: Rect) => {
      let c = clipPenalty(r)
      for (const o of fixed) if (o.id !== ownId) c += overlapArea(r, o.box, o.pad)
      for (const o of placed) c += overlapArea(r, o.box, o.pad)
      return c
    }

    for (const m of order) {
      const spec = specs.get(m.id)!
      let best: Choice | null = null
      search: for (const [compact, tight, mini] of spec.levels) {
        for (const place of spec.places) {
          for (const nudge of spec.nudges) {
            const r = candidateRect(m, place, nudge, compact, tight, mini)
            const c = evalCost(m.id, r)
            if (!best || c < best.cost - 0.5) {
              best = { place, nudge, compact, tight, mini, hidden: false, cost: c, rect: r }
            }
            if (c <= 0) break search
          }
        }
      }
      if (!best) continue
      if (best.cost > 0 && !isMust(m)) {
        choices.set(m.id, { ...best, hidden: true })
        total += 5000
      } else {
        choices.set(m.id, best)
        placed.push({ id: `${m.id}::label`, box: best.rect, pad: labelPad })
        if (best.cost > 0) {
          total += best.cost
          stuck.push(m)
        }
      }
    }
    return { choices, placed, stuck, total }
  }

  // 2. Greedy in priority order; retry up to 6 times with stuck labels promoted first (pure JS).
  let order = ordered
  let bestRun: ReturnType<typeof runGreedy> | null = null
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const run = runGreedy(order)
    if (!bestRun || run.total < bestRun.total) bestRun = run
    if (run.total <= 0 || run.stuck.length === 0) break
    order = [...run.stuck, ...order.filter((m) => !run.stuck.includes(m))]
  }

  const finalChoices = bestRun!.choices
  const finalPlaced = bestRun!.placed
  for (const m of ordered) {
    const ch = finalChoices.get(m.id)
    if (!ch) continue
    const st = states.get(m.id)!
    if (ch.hidden) {
      st.hidden = true
      placedRects.set(m.id, m.asideRect)
    } else {
      st.flip = ch.place
      st.compact = ch.compact
      st.tight = ch.tight
      st.mini = ch.mini
      st.nudgeX = ch.place === 'above' || ch.place === 'below' ? ch.nudge : null
      st.nudgeY = ch.place === 'above' || ch.place === 'below' ? null : ch.nudge
      placedRects.set(m.id, ch.rect)
    }
  }

  // 3. Hidden names show on hover / focus: keep reveal inside pane by anchoring toward centre in pure JS.
  const evalFinalCost = (ownId: string, r: Rect) => {
    let c = clipPenalty(r)
    for (const o of fixed) if (o.id !== ownId) c += overlapArea(r, o.box, o.pad)
    for (const o of finalPlaced) c += overlapArea(r, o.box, o.pad)
    return c
  }
  for (const m of ordered) {
    const st = states.get(m.id)!
    if (!st.hidden) continue
    const defaultCost = evalFinalCost(m.id, m.asideRect)
    if (defaultCost <= 0) continue
    const spec = specs.get(m.id)!
    let bestP: { place: Place; nudge: number; rect: Rect } | null = null
    let bestOut = defaultCost
    search: for (const place of [spec.toward, 'above', 'below'] as Place[]) {
      for (const nudge of [0, -24, 24, -48, 48]) {
        const r = candidateRect(m, place, nudge, false, false, false)
        const o = evalFinalCost(m.id, r)
        if (o < bestOut - 0.5) {
          bestOut = o
          bestP = { place, nudge, rect: r }
          if (o <= 0) break search
        }
      }
    }
    if (bestP) {
      st.flip = bestP.place
      st.nudgeX = bestP.place === 'above' || bestP.place === 'below' ? bestP.nudge : null
      st.nudgeY = bestP.place === 'above' || bestP.place === 'below' ? null : bestP.nudge
      placedRects.set(m.id, bestP.rect)
    }
  }

  // 4. Faded hover-only names yield to solid labels (pure JS).
  {
    const solids: Rect[] = [...captionPlateRects]
    for (const m of measured) {
      const st = states.get(m.id)!
      if (!st.hidden) {
        const r = placedRects.get(m.id) ?? m.asideRect
        solids.push(r)
      }
    }
    const hitsAny = (r: Rect, list: Rect[]) => list.some((b) => overlapArea(r, b, 2) > 0)
    const keptFaded: Rect[] = []
    for (const m of ordered) {
      const st = states.get(m.id)!
      if (!st.hidden) continue
      const curRect = placedRects.get(m.id) ?? m.asideRect
      const bad = (r: Rect) => clipPenalty(r) > 0 || hitsAny(r, solids) || hitsAny(r, keptFaded)
      if (bad(curRect)) {
        let found: { place: Place; nudge: number; rect: Rect } | null = null
        search: for (const place of ['start', 'end', 'above', 'below'] as Place[]) {
          for (const nudge of [0, -12, 12, -24, 24, -36, 36, -48, 48]) {
            const r = candidateRect(m, place, nudge, false, false, false)
            if (!bad(r)) {
              found = { place, nudge, rect: r }
              break search
            }
          }
        }
        if (found) {
          st.flip = found.place
          st.nudgeX = found.place === 'above' || found.place === 'below' ? found.nudge : null
          st.nudgeY = found.place === 'above' || found.place === 'below' ? null : found.nudge
          placedRects.set(m.id, found.rect)
          keptFaded.push(found.rect)
        } else {
          st.quiet = true
        }
      } else {
        keptFaded.push(curRect)
      }
    }
  }

  // 5. Labels draw above circles: lift any shown label over nodes whose disc it crosses (pure JS).
  const shown = measured.filter((m) => !states.get(m.id)!.hidden)
  const level = new Map<string, number>(shown.map((m) => [m.id, m.isNucleus ? 2 : 1]))
  for (let pass = 0; pass < 5; pass++) {
    let changed = false
    for (const m of shown) {
      const r = placedRects.get(m.id) ?? m.asideRect
      const curLv = level.get(m.id) ?? 1
      for (const other of measured) {
        if (other.id === m.id) continue
        const otherLv = level.get(other.id) ?? 0
        if (overlapArea(r, other.discRect, 0) > 0 && otherLv >= curLv && curLv < 6) {
          level.set(m.id, otherLv + 1)
          changed = true
        }
      }
    }
    if (!changed) break
  }
  for (const m of measured) {
    states.get(m.id)!.lift = level.get(m.id) ?? null
  }

  // Phase 3: single batch-write of all final attributes & CSS vars.
  applyStatesBatch(measured, states)

  // Phase 4: middle-truncation check (batch-read scrollWidth/clientWidth, then batch-write data-label-mid).
  const toMid: HTMLElement[] = []
  for (const m of ordered) {
    const st = states.get(m.id)!
    if (st.hidden || st.tight || st.mini) continue
    if (!m.aside.querySelector(':scope > .label--midw')) continue
    const shownLabel = [...m.aside.querySelectorAll<HTMLElement>(':scope > .label')].find((el) => el.offsetParent !== null)
    if (shownLabel && shownLabel.scrollWidth > shownLabel.clientWidth + 1) {
      toMid.push(m.el)
    }
  }
  for (const el of toMid) {
    el.setAttribute('data-label-mid', 'true')
  }
}

let fitGen = 0
const fittedLayout = ref('')
const zoomSettled = ref(false)
/** Signature already settled by a Back restore or a kept anchor: a late nodes-initialized must not refit it. */
let settledSignature = ''
let restoredToken = 0
let keptToken = 0
/** Viewport the last automatic fit produced; anything else means the person zoomed or panned. */
let lastFit: { x: number; y: number; zoom: number } | null = null

function sameViewport(a: { x: number; y: number; zoom: number } | null, b: { x: number; y: number; zoom: number }) {
  return Boolean(a) && Math.abs(a!.x - b.x) < 1 && Math.abs(a!.y - b.y) < 1 && Math.abs(a!.zoom - b.zoom) < 1e-3
}

function markScreenPoint(id: string): { x: number; y: number } | null {
  const canvas = flow.vueFlowRef.value
  const mark = canvas?.querySelector(`.overview-node[data-node-id="${CSS.escape(id)}"] .kind-mark`)
  if (!canvas || !mark) return null
  const box = canvas.getBoundingClientRect()
  const r = mark.getBoundingClientRect()
  return { x: (r.left + r.right) / 2 - box.left, y: (r.top + r.bottom) / 2 - box.top }
}

/** Remember where a node sits before the graph changes (expand / collapse). */
let anchorBefore: { token: number; id: string; point: { x: number; y: number } } | null = null
watch(
  () => props.keepView?.token,
  () => {
    const keep = props.keepView
    if (!keep) return
    const point = markScreenPoint(keep.id)
    const moved = !sameViewport(lastFit, flow.viewport.value)
    anchorBefore = point && moved ? { token: keep.token, id: keep.id, point } : null
  },
  { flush: 'sync' }
)

let centeredToken = 0
let dismissedCenterToken = 0

async function centerOnRequest(request: { token: number; id: string; x: number; y: number }) {
  cancelPendingSettle()
  isFitting = true
  fittedLayout.value = ''
  const gen = ++fitGen
  try {
    let canvas = flow.vueFlowRef.value
    let mark: Element | null = null
    for (let attempt = 0; attempt < 30; attempt++) {
      await frame()
      if (gen !== fitGen) return
      canvas = flow.vueFlowRef.value
      if (canvas && canvas.clientWidth > 0 && canvas.clientHeight > 0) {
        const node = Array.from(canvas.querySelectorAll<HTMLElement>('.vue-flow__node')).find(el => el.dataset.id === request.id)
        mark = node?.querySelector('.kind-mark') ?? node?.querySelector('.linear-pill') ?? node ?? null
        if (mark && mark.getBoundingClientRect().width > 0) break
      }
    }
    if (!canvas || gen !== fitGen) return
    const current = flow.viewport.value
    let x = request.x
    let y = request.y
    if (mark) {
      const box = canvas.getBoundingClientRect()
      const rect = mark.getBoundingClientRect()
      if (rect.width > 0 && current.zoom > 0) {
        x = ((rect.left + rect.right) / 2 - box.left - current.x) / current.zoom
        y = ((rect.top + rect.bottom) / 2 - box.top - current.y) / current.zoom
      }
    }
    const measured = overlays(canvas)
    const inset = panelInsetPx(canvas)
    const width = Math.max(1, canvas.clientWidth - inset)
    const top = Math.min(measured.top, canvas.clientHeight * 0.35)
    const bottom = Math.min(56, canvas.clientHeight * 0.15)
    const zoom = Math.min(1.15, Math.max(current.zoom, props.layout === 'linear' ? 0.85 : 0.65))
    const viewport = {
      zoom,
      x: width / 2 - x * zoom,
      y: top + (canvas.clientHeight - top - bottom) / 2 - y * zoom
    }
    const duration = centeredToken === request.token ? 0 : motionMs('--duration-slow', 400)
    centeredToken = request.token
    settledSignature = props.signature
    lastFit = null
    await flow.setViewport(viewport, { duration })
    if (duration > 0) await new Promise(done => window.setTimeout(done, duration))
    if (gen !== fitGen) return
    // The node mark can change size with zoom; correct the final position once.
    const node = Array.from(canvas.querySelectorAll<HTMLElement>('.vue-flow__node')).find(el => el.dataset.id === request.id)
    const finalMark = node?.querySelector('.kind-mark') ?? node?.querySelector('.linear-pill') ?? node
    applyMarkScaleNow(canvas, zoom)
    await frame()
    if (gen !== fitGen) return
    if (finalMark) {
      const box = canvas.getBoundingClientRect()
      const rect = finalMark.getBoundingClientRect()
      const dx = width / 2 - ((rect.left + rect.right) / 2 - box.left)
      const dy = top + (canvas.clientHeight - top - bottom) / 2 - ((rect.top + rect.bottom) / 2 - box.top)
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
        const vp = flow.viewport.value
        await flow.setViewport({ x: vp.x + dx, y: vp.y + dy, zoom: vp.zoom }, { duration: 0 })
      }
    }
    rememberFitSize(canvas)
    attachCanvasObserver()
    declutter()
    fittedLayout.value = (props.layout ?? 'radial') + '|' + props.signature
  } finally {
    if (gen === fitGen) isFitting = false
  }
}

async function fit(opts: { duration?: number; resetCenter?: boolean } = {}) {
  const center = props.centerRequest
  if (center && opts.resetCenter) dismissedCenterToken = center.token
  if (center && center.token !== dismissedCenterToken) {
    // A repeated automatic fit must not pull the camera back after the person pans.
    if (centeredToken === center.token && settledSignature === props.signature) return
    await centerOnRequest(center)
    return
  }
  cancelPendingSettle()
  isFitting = true
  fittedLayout.value = ''
  try {
    settledSignature = ''
    const gen = ++fitGen
    const startCanvas = flow.vueFlowRef.value
    const startSize = startCanvas ? { width: startCanvas.clientWidth, height: startCanvas.clientHeight } : { width: 0, height: 0 }
    const stale = () => gen !== fitGen
    const restore = props.restore
    if (restore && restore.token !== restoredToken && restore.viewport) {
      // Consumed only once applied: a fit that starts meanwhile (nodes initialised) takes this branch too.
      const viewport = restore.viewport
      await frame(); await frame()
      if (stale()) return
      restoredToken = restore.token
      await flow.setViewport(viewport, { duration: 0 })
      const el = flow.vueFlowRef.value
      if (el) applyMarkScaleNow(el, viewport.zoom)
      settledSignature = props.signature
      lastFit = null
      await frame(); await frame()
      if (stale()) return
      declutter()
      fittedLayout.value = (props.layout ?? 'radial') + '|' + props.signature
      return
    }
    const anchor = anchorBefore
    if (anchor && props.keepView?.token === anchor.token && anchor.token !== keptToken) {
      await frame(); await frame()
      if (stale()) return
      keptToken = anchor.token
      anchorBefore = null
      const now = markScreenPoint(anchor.id)
      if (now) {
        const vp = flow.viewport.value
        await flow.setViewport({ zoom: vp.zoom, x: vp.x + anchor.point.x - now.x, y: vp.y + anchor.point.y - now.y }, { duration: 0 })
        const el = flow.vueFlowRef.value
        if (el) applyMarkScaleNow(el, vp.zoom)
        settledSignature = props.signature
        await frame(); await frame()
        if (stale()) return
        declutter()
        fittedLayout.value = (props.layout ?? 'radial') + '|' + props.signature
        return
      }
    }
    const firstDuration = opts.duration ?? props.duration ?? 0
    if (!fitOnce(firstDuration)) {
      // Unreserved VueFlow fitView ignores the toolbar reserve and would slide discs under it.
      // Only use it as a last resort in the web app, never in the embedded viewer.
      if (!props.reserveZoomPad && !stale()) {
        void flow.fitView({ duration: 0, padding: props.padding ?? 0.2, maxZoom: 1.15 })
      }
    }
    if (firstDuration > 0) await new Promise((done) => window.setTimeout(done, firstDuration))
    await frame(); await frame()
    if (stale()) return
    fitOnce()
    await frame(); await frame()
    if (stale()) return
    fitOnce()
    await frame(); await frame()
    if (stale()) return
    declutter()
    // Second pass: fit the ring bounds plus only the labels that stay visible, then re-place labels.
    await frame()
    if (stale()) return
    fitOnce()
    await frame(); await frame()
    if (stale()) return
    declutter()
    // From a far zoom-out (zoom pad − pressed several times) the labels start hidden, and each pass
    // re-measures with more of them back, so a few passes may not settle: Fit then landed ~7% closer
    // than a Fit from a fitted view. Keep fitting until the zoom stops moving (ext-g2 item 6).
    for (let extra = 0; extra < 4; extra += 1) {
      const before = flow.viewport.value.zoom
      await frame()
      if (stale()) return
      fitOnce()
      await frame(); await frame()
      if (stale()) return
      declutter()
      if (Math.abs(flow.viewport.value.zoom - before) <= before * 0.005) break
    }
    lastFit = { ...flow.viewport.value }
    const canvas = flow.vueFlowRef.value
    rememberFitSize(canvas)
    attachCanvasObserver()
    // The pane changed while this fit was running: go again with the real size.
    if (canvas && canvas.clientWidth > 0 && (Math.abs(canvas.clientWidth - startSize.width) >= 2 || Math.abs(canvas.clientHeight - startSize.height) >= 2)) {
      queueFit()
    } else {
      fittedLayout.value = (props.layout ?? 'radial') + '|' + props.signature
    }
  } finally {
    isFitting = false
  }
}

let lastFitSize = { width: 0, height: 0 }
function rememberFitSize(canvas: HTMLElement | null) {
  if (!canvas) return
  lastFitSize = { width: canvas.clientWidth, height: canvas.clientHeight }
}
function canvasSizeDrifted(canvas: HTMLElement) {
  return Math.abs(canvas.clientWidth - lastFitSize.width) >= 2 || Math.abs(canvas.clientHeight - lastFitSize.height) >= 2
}
// First open in a VS Code split often runs the fit before the webview has its final width (a 1024px
// window left the right-hand pills cut off until Fit was pressed). Re-fit when the pane settles, but
// only while the view is still the automatic fit — a zoom or pan the person made is left alone.
let canvasObserver: ResizeObserver | null = null
function onCanvasResized() {
  const canvas = flow.vueFlowRef.value
  if (!canvas || canvas.clientWidth === 0 || !canvasSizeDrifted(canvas)) return
  // lastFit is null during a restore / keep-view, or before the first fit finishes — don't overwrite those.
  if (lastFit && sameViewport(lastFit, flow.viewport.value)) {
    queueFit()
    return
  }
  rememberFitSize(canvas)
}
function attachCanvasObserver() {
  const canvas = flow.vueFlowRef.value
  if (!canvas || typeof ResizeObserver === 'undefined' || canvasObserver) return
  canvasObserver = new ResizeObserver(() => onCanvasResized())
  canvasObserver.observe(canvas)
}

let fitQueued = false
function queueFit() {
  fittedLayout.value = ''
  if (fitQueued) return
  fitQueued = true
  queueMicrotask(() => {
    fitQueued = false
    void fit()
  })
}

function getViewport() {
  return { ...flow.viewport.value }
}

watch(
  () => flow.viewport.value.zoom,
  (zoom) => {
    if (zoomRef && Number.isFinite(zoom) && zoom > 0) zoomRef.value = zoom
    const el = flow.vueFlowRef.value
    if (!el || !(zoom > 0)) return
    // Initial mount & programmatic fit apply mark/disc scale immediately for crisp first paint.
    // Interactive wheel/pinch/button zoom stays purely GPU-composited and settles once zoom pauses.
    if (!scaleInitialized || isFitting) {
      applyMarkScaleNow(el, zoom)
      if (!isFitting) scheduleDeclutter()
      return
    }
    scheduleZoomSettle()
  },
  { immediate: true }
)

watch(() => props.signature, () => queueFit())
watch(() => props.centerRequest?.token, token => {
  if (token) void fit()
}, { flush: 'post' })
onMounted(() => {
  if (props.centerRequest) {
    void fit()
  } else if (props.signature) {
    // A saved layout can mount after Vue Flow has already initialised its nodes.
    queueFit()
  }
})
// Side panel opens / closes: refit into the free area with the panel's slide timing (instant under
// reduced motion), but only while the view is still the automatic fit. A view the person zoomed or
// panned by hand is left exactly as it is; Fit to view (or the zoom pad's fit) then uses the free area.
watch(
  () => (props.panelInset ?? 0) + (props.panelBottomInset ?? 0),
  (now, before) => {
    if (Math.abs(now - before) < 1) return
    if (!lastFit) return // a fit is still running; its next pass reads the new inset
    if (!sameViewport(lastFit, flow.viewport.value)) {
      scheduleDeclutter()
      return
    }
    void fit({ duration: motionMs('--dur-2', 160) })
  }
)
watch(() => props.restore?.token, () => queueFit())
flow.onNodeClick(() => scheduleDeclutter())
flow.onNodesInitialized(() => {
  if (props.signature === settledSignature) return
  queueFit()
})
// G6: label widths are measured from the painted text, so a web font that finishes loading after the
// last pass widened some labels into a neighbour's disc (intermittent on the dense desktop graph).
// Re-place labels once fonts settle.
const fonts = typeof document !== 'undefined' ? document.fonts : undefined
const onFontsDone = () => scheduleDeclutter()
onMounted(() => {
  fonts?.addEventListener?.('loadingdone', onFontsDone)
  void fonts?.ready?.then(onFontsDone)
  attachCanvasObserver()
})
onBeforeUnmount(() => {
  fonts?.removeEventListener?.('loadingdone', onFontsDone)
  canvasObserver?.disconnect()
  canvasObserver = null
  cancelPendingSettle()
})
defineExpose({ fit, getViewport })
</script>

<template>
  <span class="fit-frame" aria-hidden="true" :data-fitted-layout="fittedLayout && fittedLayout === (layout ?? 'radial') + '|' + signature ? (layout ?? 'radial') : undefined" :data-zoom-settled="zoomSettled ? 'true' : undefined"></span>
</template>

<style scoped>
.fit-frame { display: none; }
</style>
