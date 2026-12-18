/**
 * Pure-JS geometry helpers for label declutter and zoom settle scheduling.
 * Allows FitFrame to run a single batch DOM read, evaluate all label placement
 * candidates in pure JS (zero interleaved reflows), and apply a single batch write.
 */

export type Place = 'end' | 'start' | 'above' | 'below'

export interface Rect {
  left: number
  right: number
  top: number
  bottom: number
}

export interface AsideMetrics {
  width: number
  height: number
  labelHeight: number
  fullLen: number
  compactLen: number
  midLen: number
  hasCompact: boolean
  hasMid: boolean
  isGroup: boolean
}

export interface LabelRectInput {
  nodeRect: Rect
  width: number
  height: number
  place: Place
  nudgeFlowPx: number
  zoom: number
  asideGapScreen: number
  asideGapVScreen: number
  rtl?: boolean
}

export interface NucleusRectInput {
  nodeRect: Rect
  width: number
  height: number
  nucleusGapScreen: number
  place: 'above' | 'below'
  nudgeFlowPx: number
  zoom: number
}

export const ZOOM_SETTLE_MS = 200

export function hitRect(a: Rect, b: Rect, pad = 2): boolean {
  return a.left < b.right + pad && a.right > b.left - pad && a.top < b.bottom + pad && a.bottom > b.top + pad
}

export function overlapArea(a: Rect, b: Rect, pad: number): number {
  const w = Math.min(a.right + pad, b.right) - Math.max(a.left - pad, b.left)
  const h = Math.min(a.bottom + pad, b.bottom) - Math.max(a.top - pad, b.top)
  return w > 0 && h > 0 ? w * h : 0
}

export function asideGapsScreen(markScale: number, zoom: number): { asideGap: number; asideGapV: number } {
  // Matches OverviewNode.vue:
  // --aside-gap: max(var(--space-3) [12px], calc(3px * var(--graph-mark-scale, 1)))
  // --aside-gap-v: max(var(--space-2) [8px], calc(2px * var(--graph-mark-scale, 1)))
  return {
    asideGap: Math.max(12, 3 * markScale) * zoom,
    asideGapV: Math.max(8, 2 * markScale) * zoom
  }
}

export function estimateAsideSize(
  metrics: AsideMetrics,
  place: Place,
  compact: boolean,
  tight: boolean,
  mini: boolean,
  markScale: number,
  zoom: number
): { width: number; height: number } {
  const remPx = 16 * markScale * zoom
  const w0 = metrics.width
  const h0 = metrics.height

  if (!compact && !tight && !mini) {
    const maxW = place === 'above' || place === 'below' ? 7.5 * remPx : 9.5 * remPx
    return { width: Math.min(w0, maxW), height: h0 }
  }

  if (compact && !tight && !mini) {
    const capW = 5.5 * remPx
    let width = Math.min(w0, capW)
    if (metrics.hasCompact && metrics.compactLen > 0 && metrics.fullLen > 0) {
      const scaled = w0 * Math.min(1, metrics.compactLen / metrics.fullLen)
      width = Math.min(capW, Math.max(24 * zoom, scaled))
    }
    return { width, height: h0 }
  }

  const baseH = !metrics.isGroup && metrics.labelHeight > 0 ? metrics.labelHeight : h0
  if (tight && !mini) {
    let width = Math.min(w0, 4.25 * remPx)
    if (metrics.hasMid && metrics.midLen > 0 && metrics.fullLen > 0) {
      width = Math.min(w0, Math.max(24 * zoom, w0 * (metrics.midLen / metrics.fullLen)))
    }
    return { width, height: baseH }
  }

  // mini
  let width = Math.max(Math.min(w0, 3 * remPx), Math.min(w0 * 0.86, 4.25 * remPx))
  if (metrics.hasMid && metrics.midLen > 0 && metrics.fullLen > 0) {
    width = Math.min(w0, Math.max(24 * zoom, w0 * (metrics.midLen / metrics.fullLen) * 0.86))
  }
  return { width, height: baseH * 0.86 }
}

export function computeLabelRect(input: LabelRectInput): Rect {
  const { nodeRect, width, height, place, nudgeFlowPx, zoom, asideGapScreen, asideGapVScreen, rtl = false } = input
  const nodeCx = (nodeRect.left + nodeRect.right) / 2
  const nodeCy = (nodeRect.top + nodeRect.bottom) / 2
  const nudgePx = nudgeFlowPx * zoom

  if (place === 'above') {
    const left = nodeCx - width / 2 + nudgePx
    const bottom = nodeRect.top - asideGapVScreen
    return { left, right: left + width, top: bottom - height, bottom }
  }
  if (place === 'below') {
    const left = nodeCx - width / 2 + nudgePx
    const top = nodeRect.bottom + asideGapVScreen
    return { left, right: left + width, top, bottom: top + height }
  }

  const onRight = (place === 'end' && !rtl) || (place === 'start' && rtl)
  const top = nodeCy - height / 2 + nudgePx
  if (onRight) {
    const left = nodeRect.right + asideGapScreen
    return { left, right: left + width, top, bottom: top + height }
  }
  const right = nodeRect.left - asideGapScreen
  return { left: right - width, right, top, bottom: top + height }
}

export function computeNucleusLabelRect(input: NucleusRectInput): Rect {
  const { nodeRect, width, height, nucleusGapScreen, place, nudgeFlowPx, zoom } = input
  const nodeCx = (nodeRect.left + nodeRect.right) / 2
  const left = nodeCx - width / 2 + nudgeFlowPx * zoom
  if (place === 'above') {
    const bottom = nodeRect.top - nucleusGapScreen
    return { left, right: left + width, top: bottom - height, bottom }
  }
  const top = nodeRect.bottom + nucleusGapScreen
  return { left, right: left + width, top, bottom: top + height }
}

export interface ZoomSettleController {
  /** Schedule a debounced zoom settle (cancels any pending settle). */
  schedule(fn: () => void): void
  /** Cancel any pending zoom settle. */
  cancel(): void
  /** True while a settle timer is pending. */
  isPending(): boolean
}

export function createZoomSettleController(
  delayMs = ZOOM_SETTLE_MS,
  setTimer: (cb: () => void, ms: number) => number = (cb, ms) => window.setTimeout(cb, ms),
  clearTimer: (id: number) => void = (id) => window.clearTimeout(id)
): ZoomSettleController {
  let timer = 0
  return {
    schedule(fn: () => void) {
      if (timer) clearTimer(timer)
      timer = setTimer(() => {
        timer = 0
        fn()
      }, delayMs)
    },
    cancel() {
      if (!timer) return
      clearTimer(timer)
      timer = 0
    },
    isPending() {
      return timer !== 0
    }
  }
}
