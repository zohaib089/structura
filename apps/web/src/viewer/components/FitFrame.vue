<script setup lang="ts">
import { useVueFlow } from '@vue-flow/core'
import { inject, onBeforeUnmount, onMounted, watch } from 'vue'
import { RADIAL_RING_GAP } from '../overview'
import { radialFitViewport, type FitBox } from '../radial-fit'
import { motionMs } from '../motion'
import { pickKeyLabels } from '../label-priority'
import { GRAPH_DISC_SCALE_KEY } from '../edge-trim'
import { DESKTOP_DISC_PX, EMBEDDED_MAX_MARK_SCALE, LABEL_PX, BASE_LABEL_PX, PHONE_DISC_PX, isPhoneCanvas, markScaleForZoom } from '../graph-mark-scale'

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
  layout?: 'radial' | 'linear'
  hideOverlappingRing1?: boolean
  /** Px of the canvas's right edge covered by an open side panel (0 when closed or on phones). */
  panelInset?: number
  /** Phone bottom sheet height covering the canvas (0 when closed / desktop). */
  panelBottomInset?: number
}>()
const flow = useVueFlow()
const discScaleRef = inject(GRAPH_DISC_SCALE_KEY, null)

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
  return {
    top: Math.max(barReserve + topPad, props.reserveZoomPad ? 96 : 0),
    bottom: reserveZoom ? Math.max(0, box.bottom - zoom.top) : 0,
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
  canvas.querySelectorAll<HTMLElement>('.overview-node, .vue-flow__node-linear').forEach((node) => {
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
      right: phone && props.reserveZoomPad
        ? 0
        : phone && measured.zoom && measured.zoom.width > measured.zoom.height
        ? (props.reserveZoomPad ? 56 : 0)
        : Math.max(measured.right - inset, props.reserveZoomPad ? 56 : 0),
      left: 0
    },
    nodes: boxes,
    ringRadius: focus.size === 0 && (props.ringCount ?? 0) > 0 && !openFan ? RADIAL_RING_GAP : null,
    // Phone: extra padding so kept labels are not clipped at the canvas edge.
    // Embedded desktop: slightly tighter than 0.2 so ring-1 labels keep more screen arc.
    // Embedded panes and phones: keep a disc radius + margin of clear space on every side, so the circles at the
    // rim (and the selected ring) are never cut off by the pane edge at 300px or 900px.
    edge: props.reserveZoomPad || phone ? (phone ? PHONE_DISC_PX : DESKTOP_DISC_PX) / 2 + 12 : 0,
    padding: phone ? Math.max(props.padding ?? 0.2, 0.22) : props.reserveZoomPad ? Math.min(props.padding ?? 0.2, 0.12) : (props.padding ?? 0.2),
    // Phone with an expanded group: ring 2 fans out on one side only, so a fit centred on the
    // nucleus would push that fan off the panel. Fit the painted bounds instead.
    center: openFan ? undefined : ringCentre(canvas),
    // An open fan on a phone may zoom out past the label floor a little, so the current file stays in frame.
    minZoom: props.reserveZoomPad
      ? (LABEL_PX / (BASE_LABEL_PX * EMBEDDED_MAX_MARK_SCALE)) * (
          openFan ? 0.35 : props.layout === 'linear' && phone ? 0.22 : props.layout === 'linear' ? 0.35 : 1
        )
      : props.layout === 'linear' ? (phone ? 0.08 : 0.05) : undefined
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
  return true
}

let declutterTimer = 0
function scheduleDeclutter() {
  window.clearTimeout(declutterTimer)
  declutterTimer = window.setTimeout(() => requestAnimationFrame(declutter), 120)
}

/** Marks grow with the zoom-out so labels stay ≈11.5px on screen; fit is re-measured once they settle. */
function frame() {
  return new Promise<void>((done) => requestAnimationFrame(() => done()))
}

/**
 * Declutter: paint labels in priority order (entry, selection, files with findings, inner rings first)
 * and hide any label that would overlap an already painted label or another node's mark. Hidden names
 * stay in aria-label/title and reappear on hover, keyboard focus and selection.
 */
function hitRect(
  a: { left: number; right: number; top: number; bottom: number },
  b: { left: number; right: number; top: number; bottom: number },
  pad = 2
) {
  return a.left < b.right + pad && a.right > b.left - pad && a.top < b.bottom + pad && a.bottom > b.top + pad
}

function overlayScreenBoxes(canvas: HTMLElement): DOMRect[] {
  const measured = overlays(canvas)
  const boxes: DOMRect[] = []
  if (measured.bar) boxes.push(measured.bar)
  if (measured.zoom) boxes.push(measured.zoom)
  const stage = canvas.closest('.stage') ?? canvas.parentElement
  const coachEl = stage?.querySelector('[data-testid="coach-mark"]')
  const coachBox = coachEl?.getBoundingClientRect()
  if (coachBox && coachBox.width > 0 && coachBox.height > 0) boxes.push(coachBox)
  const inset = panelInsetPx(canvas)
  if (inset > 0) {
    const box = canvas.getBoundingClientRect()
    boxes.push(new DOMRect(box.right - inset, box.top, inset, box.height))
  }
  return boxes
}

function declutter() {
  const canvas = flow.vueFlowRef.value
  if (!canvas) return
  const nodes = [...canvas.querySelectorAll<HTMLElement>('.overview-node')].filter((n) => n.querySelector(':scope > .aside'))
  nodes.forEach((n) => {
    n.removeAttribute('data-label-hidden')
    n.removeAttribute('data-label-flip')
    n.style.removeProperty('--label-nudge-x')
    n.style.removeProperty('--label-nudge-y')
  })

  if (props.reserveZoomPad) {
    declutterEmbedded(canvas, nodes)
    return
  }

  const desktop = canvas.clientWidth >= 640
  // Desktop: flip label side when the painted box still hits another disc/label; then hide residuals.
  if (desktop) {
    const discs = nodes.map((n) => ({
      id: n.dataset.nodeId ?? '',
      nucleus: n.classList.contains('is-nucleus'),
      box: (n.querySelector('.kind-mark--disc') ?? n.querySelector('.kind-mark') ?? n).getBoundingClientRect()
    }))
    for (const n of nodes) {
      if (n.classList.contains('is-nucleus')) continue
      const aside = n.querySelector<HTMLElement>(':scope > .aside')
      if (!aside) continue
      const label = aside.getBoundingClientRect()
      const ownId = n.dataset.nodeId ?? ''
      const hitsDisc = discs.some((d) => d.id !== ownId && hitRect(label, d.box))
      const hitsLabel = nodes.some((other) => {
        if (other === n || other.classList.contains('is-nucleus')) return false
        if (other.hasAttribute('data-label-hidden')) return false
        const o = other.querySelector<HTMLElement>(':scope > .aside')?.getBoundingClientRect()
        return o ? hitRect(label, o) : false
      })
      if (!hitsDisc && !hitsLabel) continue
      const flippingToStart = !aside.classList.contains('aside--start')
      n.setAttribute('data-label-flip', flippingToStart ? 'start' : 'end')
    }
    // Force layout so flipped asides reflow before the residual check.
    void canvas.offsetWidth
    for (const n of nodes) {
      if (n.classList.contains('is-nucleus')) continue
      const aside = n.querySelector<HTMLElement>(':scope > .aside')
      if (!aside) continue
      const ownId = n.dataset.nodeId ?? ''
      const collisions = () => {
        const box = aside.getBoundingClientRect()
        return (
          discs.some((d) => d.id !== ownId && hitRect(box, d.box)) ||
          nodes.some((other) => {
            if (other === n || other.classList.contains('is-nucleus')) return false
            if (other.hasAttribute('data-label-hidden')) return false
            const o = other.querySelector<HTMLElement>(':scope > .aside')?.getBoundingClientRect()
            return o ? hitRect(box, o) : false
          })
        )
      }
      if (!collisions()) continue
      if (props.reserveZoomPad) {
        const previous = n.getAttribute('data-label-flip')
        let placed = false
        for (const place of ['below', 'above'] as const) {
          n.setAttribute('data-label-flip', place)
          void canvas.offsetWidth
          if (!collisions()) {
            placed = true
            break
          }
        }
        if (placed) continue
        if (previous) n.setAttribute('data-label-flip', previous)
        else n.removeAttribute('data-label-flip')
        void canvas.offsetWidth
      }
      n.setAttribute('data-label-hidden', 'true')
    }
    if (props.reserveZoomPad || props.hideOverlappingRing1) {
      const overlayBoxes = overlayScreenBoxes(canvas)
      for (const n of nodes) {
        if (n.classList.contains('is-nucleus')) continue
        const aside = n.querySelector<HTMLElement>(':scope > .aside')
        if (!aside || n.hasAttribute('data-label-hidden')) continue
        const label = aside.getBoundingClientRect()
        if (!overlayBoxes.some((box) => hitRect(label, box, 4))) continue
        const previous = n.getAttribute('data-label-flip')
        n.setAttribute('data-label-flip', 'below')
        void canvas.offsetWidth
        const flipped = aside.getBoundingClientRect()
        const hitsOverlay = overlayBoxes.some((box) => hitRect(flipped, box, 4))
        const hitsDisc = discs.some((d) => d.id !== (n.dataset.nodeId ?? '') && hitRect(flipped, d.box))
        const hitsLabel = nodes.some((other) => {
          if (other === n || other.classList.contains('is-nucleus')) return false
          if (other.hasAttribute('data-label-hidden')) return false
          const o = other.querySelector<HTMLElement>(':scope > .aside')?.getBoundingClientRect()
          return o ? hitRect(flipped, o) : false
        })
        if (hitsOverlay || hitsDisc || hitsLabel) {
          if (previous) n.setAttribute('data-label-flip', previous)
          else n.removeAttribute('data-label-flip')
          void canvas.offsetWidth
          n.setAttribute('data-label-hidden', 'true')
        }
      }
    }
    return
  }

  // Phone: try end/start/above/below at painted scale; keep nucleus + findings + ring-1.
  const centre = canvas.querySelector('.ring-guides')?.getBoundingClientRect()
  const bounds = canvas.getBoundingClientRect()
  const edgePad = 6
  const cx = centre ? (centre.left + centre.right) / 2 : (bounds.left + bounds.right) / 2

  const labelRect = (n: HTMLElement) => {
    const el = n.querySelector<HTMLElement>(':scope > .aside')
    return el?.getBoundingClientRect() ?? null
  }

  const discBoxOf = (n: HTMLElement) =>
    (n.querySelector('.kind-mark--disc') ?? n.querySelector('.kind-mark') ?? n).getBoundingClientRect()

  /** Nucleus name+ENTRY POINT stack is an obstacle (not just the disc). */
  const obstacles = () => {
    const list: { id: string; box: DOMRect; kind: 'disc' | 'label' }[] = []
    for (const n of nodes) {
      list.push({ id: n.dataset.nodeId ?? '', box: discBoxOf(n), kind: 'disc' })
      if (n.classList.contains('is-nucleus')) {
        const stack = n.querySelector<HTMLElement>(':scope > .aside')
        if (stack) list.push({ id: `${n.dataset.nodeId}::nucleus-label`, box: stack.getBoundingClientRect(), kind: 'label' })
      } else if (!n.hasAttribute('data-label-hidden')) {
        const lab = labelRect(n)
        if (lab) list.push({ id: `${n.dataset.nodeId}::label`, box: lab, kind: 'label' })
      }
    }
    return list
  }

  const overlayBoxes = (props.reserveZoomPad || props.hideOverlappingRing1) ? overlayScreenBoxes(canvas) : []
  const outside = (r: DOMRect) =>
    r.left < bounds.left + edgePad ||
    r.right > bounds.right - edgePad ||
    r.top < bounds.top + edgePad ||
    r.bottom > bounds.bottom - edgePad ||
    overlayBoxes.some((box) => hitRect(r, box, 4))

  const conflicts = (n: HTMLElement, box: DOMRect, obs: ReturnType<typeof obstacles>) => {
    if (outside(box)) return true
    const ownId = n.dataset.nodeId ?? ''
    return obs.some((o) => {
      if (o.id === ownId || o.id.startsWith(`${ownId}::`)) return false
      return hitRect(box, o.box)
    })
  }

  const isMust = (n: HTMLElement) => {
    if (n.classList.contains('is-nucleus') || n.classList.contains('is-selected')) return true
    if (n.dataset.nbhGroup === 'true') return true
    if (props.hideOverlappingRing1) return false
    if (Number(n.dataset.depth ?? NaN) === 1) return true
    if (n.dataset.hasFindings === 'true') return true
    return false
  }

  const placementsFor = (n: HTMLElement): Array<'end' | 'start' | 'above' | 'below'> => {
    const disc = discBoxOf(n)
    const west = (disc.left + disc.right) / 2 < cx
    const cy0 = centre ? (centre.top + centre.bottom) / 2 : (bounds.top + bounds.bottom) / 2
    const south = (disc.top + disc.bottom) / 2 >= cy0
    // Prefer outward vertical first so neighbours don't all pick the same side.
    const vertical = south ? (['below', 'above'] as const) : (['above', 'below'] as const)
    return west
      ? [vertical[0], vertical[1], 'end', 'start']
      : ['end', vertical[0], vertical[1], 'start']
  }

  const unplacedFindings: string[] = []

  // Priority order: findings + ring-1 first so they claim space; outer later.
  const ordered = [...nodes]
    .filter((n) => !n.classList.contains('is-nucleus'))
    .sort((a, b) => {
      const score = (n: HTMLElement) => {
        if (n.dataset.hasFindings === 'true') return 0
        if (n.dataset.nbhGroup === 'true') return 0.5
        if (Number(n.dataset.depth ?? NaN) === 1) return 1
        return 2 + Number(n.dataset.depth ?? 9)
      }
      return score(a) - score(b)
    })

  for (const n of ordered) {
    n.removeAttribute('data-label-hidden')
    n.removeAttribute('data-label-mid')
    n.style.removeProperty('--label-nudge-x')
    n.style.removeProperty('--label-nudge-y')
    let placed = false
    const nudges = [0, -12, 12, -24, 24]
    outer: for (const place of placementsFor(n)) {
      n.setAttribute('data-label-flip', place)
      for (const nudge of nudges) {
        if (place === 'above' || place === 'below') {
          n.style.setProperty('--label-nudge-x', `${nudge}px`)
          n.style.removeProperty('--label-nudge-y')
        } else {
          n.style.setProperty('--label-nudge-y', `${nudge}px`)
          n.style.removeProperty('--label-nudge-x')
        }
        void canvas.offsetWidth
        const box = labelRect(n)
        if (!box) continue
        const obs = obstacles().filter((o) => o.id !== `${n.dataset.nodeId}::label`)
        if (!conflicts(n, box, obs)) {
          placed = true
          break outer
        }
      }
    }
    if (placed) continue
    if (isMust(n)) {
      const keepAlways =
        n.classList.contains('is-selected') || n.dataset.nbhGroup === 'true' || n.dataset.hasFindings === 'true'
      // Ring-1 names (not findings, the selection or a neighbourhood group) get wider nudges first; if the name
      // still cannot sit clear of another dot or name it hides (tap/focus reveals it; the "Files in view" list names it).
      if (!keepAlways) {
        outerWide: for (const place of placementsFor(n)) {
          n.setAttribute('data-label-flip', place)
          for (const nudge of [-36, 36, -48, 48, -60, 60]) {
            if (place === 'above' || place === 'below') {
              n.style.setProperty('--label-nudge-x', `${nudge}px`)
              n.style.removeProperty('--label-nudge-y')
            } else {
              n.style.setProperty('--label-nudge-y', `${nudge}px`)
              n.style.removeProperty('--label-nudge-x')
            }
            void canvas.offsetWidth
            const box = labelRect(n)
            if (!box) continue
            const obs = obstacles().filter((o) => o.id !== `${n.dataset.nodeId}::label`)
            if (!conflicts(n, box, obs)) {
              placed = true
              break outerWide
            }
          }
        }
        if (placed) continue
      }
      if (n.dataset.hasFindings === 'true') {
        unplacedFindings.push(n.dataset.nodeId ?? n.querySelector('.label')?.textContent ?? '?')
      }
      // Last resort keep: outward vertical with zero nudge.
      const disc = discBoxOf(n)
      const cy0 = centre ? (centre.top + centre.bottom) / 2 : (bounds.top + bounds.bottom) / 2
      const south = (disc.top + disc.bottom) / 2 >= cy0
      n.setAttribute('data-label-flip', south ? 'below' : 'above')
      n.style.removeProperty('--label-nudge-x')
      n.style.removeProperty('--label-nudge-y')
      void canvas.offsetWidth
      if (!keepAlways) {
        // Painted strictly over another dot or name (or off the canvas): hide it instead (tap/focus + the file list show it).
        const box = labelRect(n)
        const obs = obstacles().filter((o) => o.id !== `${n.dataset.nodeId}::label`)
        const ownId = n.dataset.nodeId ?? ''
        const strict =
          box != null &&
          (outside(box) ||
            obs.some((o) => o.id !== ownId && !o.id.startsWith(`${ownId}::`) && hitRect(box, o.box, -1)))
        if (strict) {
          n.removeAttribute('data-label-flip')
          n.style.removeProperty('--label-nudge-x')
          n.style.removeProperty('--label-nudge-y')
          n.setAttribute('data-label-hidden', 'true')
        }
      }
      continue
    }
    n.removeAttribute('data-label-flip')
    n.style.removeProperty('--label-nudge-x')
    n.style.removeProperty('--label-nudge-y')
    n.setAttribute('data-label-hidden', 'true')
  }

  // Final pass: hide only non-must that still conflict/clip after must-keep settled.
  void canvas.offsetWidth
  const obsFinal = obstacles()
  for (const n of ordered) {
    if (isMust(n) || n.hasAttribute('data-label-hidden')) continue
    const box = labelRect(n)
    if (!box) continue
    const obs = obsFinal.filter((o) => o.id !== `${n.dataset.nodeId}::label`)
    if (conflicts(n, box, obs)) n.setAttribute('data-label-hidden', 'true')
  }

  if (unplacedFindings.length > 0) {
    canvas.setAttribute('data-unplaced-findings', unplacedFindings.join(','))
  } else {
    canvas.removeAttribute('data-unplaced-findings')
  }
}

type Place = 'end' | 'start' | 'above' | 'below'
type Rect = { left: number; right: number; top: number; bottom: number }

function overlapArea(a: Rect, b: Rect, pad: number): number {
  const w = Math.min(a.right + pad, b.right) - Math.max(a.left - pad, b.left)
  const h = Math.min(a.bottom + pad, b.bottom) - Math.max(a.top - pad, b.top)
  return w > 0 && h > 0 ? w * h : 0
}

/**
 * Embedded (editor panel) declutter, desktop and narrow alike. Labels are placed greedily in priority
 * order (selection, folder groups, ring 1, findings, then outer rings). Each label tries its outward
 * side first (or outward above/below near the poles), then the other placements with small nudges,
 * then a shorter last-segment name, before it is hidden. Ring-1 and group labels are never hidden: they
 * take the least-overlapping placement. Labels keep their ~11.5px size and stay clear of the toolbar,
 * zoom pad and Tips chip.
 */
function declutterEmbedded(canvas: HTMLElement, nodes: HTMLElement[]) {
  for (const n of nodes) {
    // G6: drop the previous pass's middle-truncated name too. Left on, the next pass measured the
    // shorter "abc…z.ts" form, kept a full-size label that then reverted to the full name and ran into
    // a neighbour's disc; whether it showed depended on how many passes ran (fonts, zoom timers).
    n.removeAttribute('data-label-mid')
    n.removeAttribute('data-label-compact')
    n.removeAttribute('data-label-tight')
    n.removeAttribute('data-label-mini')
    if (n.classList.contains('is-nucleus')) {
      n.removeAttribute('data-label-flip')
      n.style.removeProperty('--label-nudge-x')
    }
  }
  const bounds = canvas.getBoundingClientRect()
  const guide = canvas.querySelector('.ring-guides')?.getBoundingClientRect()
  const cx = guide ? (guide.left + guide.right) / 2 : (bounds.left + bounds.right) / 2
  const cy = guide ? (guide.top + guide.bottom) / 2 : (bounds.top + bounds.bottom) / 2
  const overlayBoxes = overlayScreenBoxes(canvas)
  const edgePad = 6
  const labelPad = 6
  const asideOf = (n: HTMLElement) => n.querySelector<HTMLElement>(':scope > .aside')
  const discOf = (n: HTMLElement) =>
    (n.querySelector('.kind-mark--disc') ?? n.querySelector('.kind-mark') ?? n).getBoundingClientRect()

  const fixed: { id: string; box: Rect; pad: number }[] = []
  for (const n of nodes) {
    // G6: desktop labels stay 5px clear of every disc (2px read as touching); phones keep 2px.
    fixed.push({ id: n.dataset.nodeId ?? '', box: discOf(n), pad: isPhoneCanvas(canvas.clientWidth) ? 2 : 5 })
  }
  const caption = canvas.parentElement?.querySelectorAll<HTMLElement>('.half-caption, [data-half-caption]')
  caption?.forEach((el, i) => fixed.push({ id: `::caption${i}`, box: el.getBoundingClientRect(), pad: labelPad }))
  const placed: { id: string; box: Rect; pad: number }[] = []

  const clipPenalty = (r: Rect) => {
    let p = 0
    if (r.left < bounds.left + edgePad) p += (bounds.left + edgePad - r.left) * 400
    if (r.right > bounds.right - edgePad) p += (r.right - bounds.right + edgePad) * 400
    if (r.top < bounds.top + edgePad) p += (bounds.top + edgePad - r.top) * 400
    if (r.bottom > bounds.bottom - edgePad) p += (r.bottom - bounds.bottom + edgePad) * 400
    for (const o of overlayBoxes) p += overlapArea(r, o, 4) * 50
    return p
  }
  const cost = (n: HTMLElement, r: Rect) => {
    const own = n.dataset.nodeId ?? ''
    let c = clipPenalty(r)
    for (const o of fixed) if (o.id !== own) c += overlapArea(r, o.box, o.pad)
    for (const o of placed) c += overlapArea(r, o.box, o.pad)
    return c
  }

  // The centre file's name + tag: place them first, in the clearest spot (below, above, or shifted along),
  // so neighbour labels and circles are not run over by the stack and key names keep room beside it.
  for (const n of nodes.filter((x) => x.classList.contains('is-nucleus'))) {
    const stack = asideOf(n)
    if (!stack) continue
    const own = n.dataset.nodeId ?? ''
    const candidates: { place: Place; nudge: number }[] = [{ place: 'below', nudge: 0 }, { place: 'above', nudge: 0 }]
    for (const d of [16, 32, 48, 64]) for (const place of ['below', 'above'] as Place[]) for (const s of [-1, 1]) candidates.push({ place, nudge: d * s })
    let bestN = candidates[0]!
    let bestCost = Infinity
    for (const c of candidates) {
      n.setAttribute('data-label-flip', c.place)
      n.style.setProperty('--label-nudge-x', `${c.nudge}px`)
      const r = stack.getBoundingClientRect()
      let cc = clipPenalty(r)
      for (const o of fixed) cc += overlapArea(r, o.box, o.id === own ? 2 : o.pad)
      if (cc < bestCost - 0.5) { bestCost = cc; bestN = c }
      if (cc <= 0) break
    }
    n.setAttribute('data-label-flip', bestN.place)
    n.style.setProperty('--label-nudge-x', `${bestN.nudge}px`)
    fixed.push({ id: `${own}::nucleus`, box: stack.getBoundingClientRect(), pad: labelPad })
  }

  // Project overview: every ring-1 folder / package name stays. File view in a narrow panel: folder
  // groups stay; a ring-1 file that has no clean spot may hide (name on hover / focus / tap).
  const fileView = Boolean(canvas.querySelector('.half-caption'))
  const narrow = isPhoneCanvas(canvas.clientWidth)
  // A crowded first ring (real file graphs reach 40+) cannot keep every name: there a ring-1 name that
  // has no clean spot hides too (full name on hover / focus / in the inspector) instead of overlapping.
  const ring1Count = nodes.filter((n) => Number(n.dataset.depth ?? NaN) === 1).length
  // Phones drop a crowded ring-1 name only when the "Files in view" list names it (G02: a name only
  // goes when a group or a visible list replaces it).
  const listed = canvas.closest('.graph-canvas, [data-testid="graph-canvas"]')?.querySelector('[data-testid="graph-file-list"]')
  const crowdedRing1 = ring1Count > 24 && (!isPhoneCanvas(canvas.clientWidth) || Boolean(listed))
  // Narrow panes (phone, VS Code side bar): the selected file, findings, high hotspots and the best-connected
  // few keep their names at rest (never hidden, never shrunk below the 11.5px label size).
  const keyIds = new Set<string>()
  const isMust = (n: HTMLElement) =>
    n.classList.contains('is-selected') ||
    n.dataset.nbhGroup === 'true' ||
    keyIds.has(n.dataset.nodeId ?? '') ||
    (Number(n.dataset.depth ?? NaN) === 1 && !(fileView && narrow) && !crowdedRing1)
  const score = (n: HTMLElement) => {
    if (n.classList.contains('is-selected')) return -1
    if (n.dataset.nbhGroup === 'true') return 0
    if (keyIds.has(n.dataset.nodeId ?? '')) return 0.5
    if (Number(n.dataset.depth ?? NaN) === 1) return 1
    if (n.dataset.hasFindings === 'true') return 2
    return 3 + Number(n.dataset.depth ?? 9)
  }
  const ordered = nodes.filter((n) => !n.classList.contains('is-nucleus')).sort((a, b) => score(a) - score(b))
  if (narrow) {
    for (const id of pickKeyLabels(
      ordered.map((n) => ({
        id: n.dataset.nodeId ?? '',
        kind: n.dataset.nodeKind ?? '',
        selected: n.classList.contains('is-selected'),
        nucleus: false,
        hasFindings: n.dataset.hasFindings === 'true',
        highHotspot: n.dataset.hotspotBand === 'high',
        links: Number(n.dataset.links ?? 0) || 0
      }))
    )) keyIds.add(id)
    ordered.sort((a, b) => score(a) - score(b))
  }

  // Narrow panes get a third, tighter label: a short name with an ellipsis and no side captions
  // ("COMPONENTS · Show files", "N inside"); the full name stays on hover / focus and in the drawer.
  // A fourth narrow-only level (mini) drops the name a size and trims it further before hiding.
  const apply = (n: HTMLElement, place: Place, nudge: number, compact: boolean, tight = false, mini = false) => {
    n.setAttribute('data-label-flip', place)
    if (mini) n.setAttribute('data-label-mini', 'true')
    else n.removeAttribute('data-label-mini')
    if (compact) n.setAttribute('data-label-compact', 'true')
    else n.removeAttribute('data-label-compact')
    if (tight) n.setAttribute('data-label-tight', 'true')
    else n.removeAttribute('data-label-tight')
    if (place === 'above' || place === 'below') {
      n.style.setProperty('--label-nudge-x', `${nudge}px`)
      n.style.removeProperty('--label-nudge-y')
    } else {
      n.style.setProperty('--label-nudge-y', `${nudge}px`)
      n.style.removeProperty('--label-nudge-x')
    }
  }

  type Choice = { place: Place; nudge: number; compact: boolean; tight: boolean; mini: boolean; hidden: boolean; cost: number }
  const reset = (n: HTMLElement) => {
    n.removeAttribute('data-label-flip')
    n.removeAttribute('data-label-compact')
    n.removeAttribute('data-label-tight')
    n.removeAttribute('data-label-mini')
    n.removeAttribute('data-label-hidden')
    n.style.removeProperty('--label-nudge-x')
    n.style.removeProperty('--label-nudge-y')
  }

  const placeOne = (n: HTMLElement): Choice | null => {
    const aside = asideOf(n)
    if (!aside) return null
    n.removeAttribute('data-label-hidden')
    const disc = discOf(n)
    const dx = (disc.left + disc.right) / 2 - cx
    const dy = (disc.top + disc.bottom) / 2 - cy
    const len = Math.hypot(dx, dy) || 1
    const cos = dx / len
    const sin = dy / len
    const outSide: Place = cos >= 0 ? 'end' : 'start'
    const inSide: Place = cos >= 0 ? 'start' : 'end'
    const outVert: Place = sin >= 0 ? 'below' : 'above'
    const inVert: Place = sin >= 0 ? 'above' : 'below'
    // An expanded group's files fan out on its outward side: keep its own label above / below it,
    // shifted toward the centre, so the fan of edges does not run through the text.
    const openGroup = n.dataset.nbhGroup === 'true' && n.dataset.expanded === 'true'
    const places: Place[] = openGroup
      ? [inVert, outVert, inSide]
      : Math.abs(cos) >= 0.4
        ? [outSide, outVert, inVert, inSide]
        : [outVert, outSide, inSide, inVert]
    const toward = cos >= 0 ? -1 : 1
    const nudges = openGroup
      ? [38, 26, 16, 8, 0].map((v) => v * toward)
      : narrow && isMust(n)
        ? [0, -8, 8, -16, 16, -26, 26, -38, 38, -50, 50, -64, 64, -80, 80, -96, 96]
        : [0, -8, 8, -16, 16, -26, 26, -38, 38]
    let best: Choice | null = null
    // Key names never take the mini level: it shrinks the type below 11.5px.
    const levels: [boolean, boolean, boolean][] = narrow
      ? [[false, false, false], [true, false, false], [true, true, false], ...(keyIds.has(n.dataset.nodeId ?? '') ? [] : [[true, true, true] as [boolean, boolean, boolean]])]
      : [[false, false, false], [true, false, false]]
    search: for (const [compact, tight, mini] of levels) {
      for (const place of places) {
        for (const nudge of nudges) {
          apply(n, place, nudge, compact, tight, mini)
          const c = cost(n, aside.getBoundingClientRect())
          if (!best || c < best.cost - 0.5) best = { place, nudge, compact, tight, mini, hidden: false, cost: c }
          if (c <= 0) break search
        }
      }
    }
    if (!best) return null
    if (best.cost > 0 && !isMust(n)) {
      reset(n)
      n.setAttribute('data-label-hidden', 'true')
      return { ...best, hidden: true }
    }
    apply(n, best.place, best.nudge, best.compact, best.tight, best.mini)
    placed.push({ id: `${n.dataset.nodeId}::label`, box: aside.getBoundingClientRect(), pad: labelPad })
    return best
  }

  // Greedy in priority order; when a kept label still overlaps, retry with the stuck labels placed
  // first (they have the fewest options) and keep the pass with the least overlap / fewest hidden.
  let order = ordered
  let bestRun: { order: HTMLElement[]; score: number } | null = null
  for (let attempt = 0; attempt < 6; attempt += 1) {
    placed.length = 0
    for (const n of order) reset(n)
    const stuck: HTMLElement[] = []
    let total = 0
    for (const n of order) {
      const choice = placeOne(n)
      if (!choice) continue
      if (choice.hidden) total += 5000
      else if (choice.cost > 0) {
        total += choice.cost
        stuck.push(n)
      }
    }
    if (!bestRun || total < bestRun.score) bestRun = { order, score: total }
    if (total <= 0 || stuck.length === 0) break
    order = [...stuck, ...order.filter((n) => !stuck.includes(n))]
  }
  if (bestRun && bestRun.order !== order) {
    placed.length = 0
    for (const n of bestRun.order) reset(n)
    for (const n of bestRun.order) placeOne(n)
  }
  // Hidden names show on hover / focus: keep that reveal inside the pane by anchoring toward the centre when the
  // default side would run off the edge (a faded name used to be cut off at the right edge).
  for (const n of ordered) {
    const aside = asideOf(n)
    if (!aside || !n.hasAttribute('data-label-hidden')) continue
    const out = (r: Rect) => cost(n, r)
    n.removeAttribute('data-label-flip')
    n.style.removeProperty('--label-nudge-x')
    n.style.removeProperty('--label-nudge-y')
    if (out(aside.getBoundingClientRect()) <= 0) continue
    const disc = discOf(n)
    const toward: Place = (disc.left + disc.right) / 2 >= cx ? 'start' : 'end'
    let bestP: { place: Place; nudge: number } | null = null
    let bestOut = out(aside.getBoundingClientRect())
    const setFlip = (place: Place, nudge: number) => {
      n.setAttribute('data-label-flip', place)
      n.style.removeProperty('--label-nudge-x')
      n.style.removeProperty('--label-nudge-y')
      if (place === 'above' || place === 'below') n.style.setProperty('--label-nudge-x', `${nudge}px`)
      else if (nudge !== 0) n.style.setProperty('--label-nudge-y', `${nudge}px`)
    }
    search: for (const place of [toward, 'above', 'below'] as Place[]) {
      for (const nudge of [0, -24, 24, -48, 48]) {
        setFlip(place, nudge)
        const o = out(aside.getBoundingClientRect())
        if (o < bestOut - 0.5) {
          bestOut = o
          bestP = { place, nudge }
          if (o <= 0) break search
        }
      }
    }
    if (bestP) setFlip(bestP.place, bestP.nudge)
    else {
      n.removeAttribute('data-label-flip')
      n.style.removeProperty('--label-nudge-x')
      n.style.removeProperty('--label-nudge-y')
    }
  }
  // Faded hover-only names yield to solid labels: after every solid label, caption and plate is placed,
  // a hidden name (shown faintly while it fades, and in full on hover) that would sit on a solid label,
  // caption, plate or an already kept faded name moves to a clear side, or stays fully hidden at rest
  // (data-label-quiet) when no side is clear. It still shows in full on hover / focus / selection.
  {
    const solids: Rect[] = []
    for (const n of nodes) {
      const aside = asideOf(n)
      if (aside && !n.hasAttribute('data-label-hidden')) solids.push(aside.getBoundingClientRect())
    }
    canvas.querySelectorAll<SVGElement | HTMLElement>('.half-caption, .half-caption-plate, [data-half-caption]').forEach((el) => {
      const r = el.getBoundingClientRect()
      if (r.width > 0 && r.height > 0) solids.push(r)
    })
    const hitsAny = (r: Rect, list: Rect[]) => list.some((b) => overlapArea(r, b, 2) > 0)
    const keptFaded: Rect[] = []
    for (const n of ordered) {
      const aside = asideOf(n)
      n.removeAttribute('data-label-quiet')
      if (!aside || !n.hasAttribute('data-label-hidden')) continue
      const bad = (r: Rect) => clipPenalty(r) > 0 || hitsAny(r, solids) || hitsAny(r, keptFaded)
      if (bad(aside.getBoundingClientRect())) {
        const saved = {
          flip: n.getAttribute('data-label-flip'),
          nx: n.style.getPropertyValue('--label-nudge-x'),
          ny: n.style.getPropertyValue('--label-nudge-y')
        }
        const setFlip = (place: Place, nudge: number) => {
          n.setAttribute('data-label-flip', place)
          n.style.removeProperty('--label-nudge-x')
          n.style.removeProperty('--label-nudge-y')
          if (place === 'above' || place === 'below') n.style.setProperty('--label-nudge-x', `${nudge}px`)
          else if (nudge !== 0) n.style.setProperty('--label-nudge-y', `${nudge}px`)
        }
        let found = false
        search: for (const place of ['start', 'end', 'above', 'below'] as Place[]) {
          for (const nudge of [0, -12, 12, -24, 24, -36, 36, -48, 48]) {
            setFlip(place, nudge)
            if (!bad(aside.getBoundingClientRect())) { found = true; break search }
          }
        }
        if (!found) {
          if (saved.flip) n.setAttribute('data-label-flip', saved.flip)
          else n.removeAttribute('data-label-flip')
          n.style.removeProperty('--label-nudge-x')
          n.style.removeProperty('--label-nudge-y')
          if (saved.nx) n.style.setProperty('--label-nudge-x', saved.nx)
          if (saved.ny) n.style.setProperty('--label-nudge-y', saved.ny)
          n.setAttribute('data-label-quiet', 'true')
          continue
        }
      }
      keptFaded.push(aside.getBoundingClientRect())
    }
  }
  // Labels draw above circles: a shown name lifts its node over every node whose circle it crosses.
  // Levels are small integers (CSS maps 1–6 to z-index); a node never ends up below one it covers.
  const shown = nodes.filter((n) => !n.hasAttribute('data-label-hidden') && asideOf(n))
  const level = new Map<HTMLElement, number>(shown.map((n) => [n, n.classList.contains('is-nucleus') ? 2 : 1]))
  for (let pass = 0; pass < 5; pass++) {
    let changed = false
    for (const n of shown) {
      const r = asideOf(n)!.getBoundingClientRect()
      for (const m of nodes) {
        if (m === n) continue
        if (overlapArea(r, discOf(m), 0) > 0 && (level.get(m) ?? 0) >= (level.get(n) ?? 1) && (level.get(n) ?? 1) < 6) {
          level.set(n, (level.get(m) ?? 0) + 1)
          changed = true
        }
      }
    }
    if (!changed) break
  }
  for (const n of nodes) {
    const lv = level.get(n)
    if (lv) n.setAttribute('data-label-lift', String(Math.min(6, lv)))
    else n.removeAttribute('data-label-lift')
  }
  // A name that still runs past its box would end in a CSS "…" and lose the extension: swap in the
  // middle-truncated form ("ScanGra…w.vue") instead. It is never wider, so placements stay valid.
  for (const n of ordered) {
    n.removeAttribute('data-label-mid')
    if (n.hasAttribute('data-label-hidden') || n.hasAttribute('data-label-tight') || n.hasAttribute('data-label-mini')) continue
    const shown = [...n.querySelectorAll<HTMLElement>(':scope > .aside > .label')].find((el) => el.offsetParent !== null)
    if (shown && shown.scrollWidth > shown.clientWidth + 1 && n.querySelector(':scope > .aside > .label--midw')) {
      n.setAttribute('data-label-mid', 'true')
    }
  }
}

let fitGen = 0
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

async function fit(opts: { duration?: number } = {}) {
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
    settledSignature = props.signature
    lastFit = null
    await frame(); await frame()
    if (stale()) return
    declutter()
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
      settledSignature = props.signature
      await frame(); await frame()
      if (stale()) return
      declutter()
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
    const el = flow.vueFlowRef.value
    if (!el || !(zoom > 0)) return
    // Phone raises the mark-scale cap so labels stay ≈11px / discs ≥20px; desktop unchanged (a3695cd).
    const phone = isPhoneCanvas(el.clientWidth)
    const { mark, disc } = markScaleForZoom(zoom, phone, props.reserveZoomPad ? EMBEDDED_MAX_MARK_SCALE : undefined)
    el.style.setProperty('--graph-mark-scale', mark.toFixed(3))
    el.style.setProperty('--graph-disc-scale', disc.toFixed(3))
    if (discScaleRef) discScaleRef.value = Number(disc.toFixed(3))
    scheduleDeclutter()
  },
  { immediate: true }
)

watch(() => props.signature, () => queueFit())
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
  window.clearTimeout(declutterTimer)
})
defineExpose({ fit, getViewport })
</script>

<template>
  <span class="fit-frame" aria-hidden="true"></span>
</template>

<style scoped>
.fit-frame { display: none; }
</style>
