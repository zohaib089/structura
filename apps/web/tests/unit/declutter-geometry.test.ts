import { describe, expect, it, vi } from 'vitest'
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
  type Rect
} from '../../src/viewer/declutter-geometry'

describe('declutter-geometry', () => {
  const nodeRect: Rect = { left: 100, right: 124, top: 200, bottom: 224 }

  it('computes screen-space gaps from markScale and zoom', () => {
    expect(asideGapsScreen(1, 1)).toEqual({ asideGap: 12, asideGapV: 8 })
    expect(asideGapsScreen(5, 0.5)).toEqual({ asideGap: 7.5, asideGapV: 5 })
  })

  it('places labels on end, start, above, and below with zoom-scaled nudges', () => {
    const base = {
      nodeRect,
      width: 60,
      height: 16,
      zoom: 0.5,
      asideGapScreen: 6,
      asideGapVScreen: 4
    }

    const end = computeLabelRect({ ...base, place: 'end', nudgeFlowPx: 20 })
    expect(end).toEqual({ left: 130, right: 190, top: 214, bottom: 230 })

    const start = computeLabelRect({ ...base, place: 'start', nudgeFlowPx: -10 })
    expect(start).toEqual({ left: 34, right: 94, top: 199, bottom: 215 })

    const above = computeLabelRect({ ...base, place: 'above', nudgeFlowPx: 16 })
    expect(above).toEqual({ left: 90, right: 150, top: 180, bottom: 196 })

    const below = computeLabelRect({ ...base, place: 'below', nudgeFlowPx: -16 })
    expect(below).toEqual({ left: 74, right: 134, top: 228, bottom: 244 })
  })

  it('flips logical end and start sides under RTL', () => {
    const base = {
      nodeRect,
      width: 50,
      height: 14,
      nudgeFlowPx: 0,
      zoom: 1,
      asideGapScreen: 12,
      asideGapVScreen: 8,
      rtl: true
    }
    const rtlEnd = computeLabelRect({ ...base, place: 'end' })
    expect(rtlEnd.right).toBe(88)
    expect(rtlEnd.left).toBe(38)

    const rtlStart = computeLabelRect({ ...base, place: 'start' })
    expect(rtlStart.left).toBe(136)
    expect(rtlStart.right).toBe(186)
  })

  it('positions nucleus label stack above or below with x-nudge', () => {
    const below = computeNucleusLabelRect({
      nodeRect,
      width: 80,
      height: 28,
      nucleusGapScreen: 14,
      place: 'below',
      nudgeFlowPx: 32,
      zoom: 0.5
    })
    expect(below).toEqual({ left: 88, right: 168, top: 238, bottom: 266 })

    const above = computeNucleusLabelRect({
      nodeRect,
      width: 80,
      height: 28,
      nucleusGapScreen: 14,
      place: 'above',
      nudgeFlowPx: 0,
      zoom: 0.5
    })
    expect(above).toEqual({ left: 72, right: 152, top: 158, bottom: 186 })
  })

  it('estimates aside dimensions across default, compact, tight, and mini levels', () => {
    const metrics: AsideMetrics = {
      width: 140,
      height: 26,
      labelHeight: 14,
      fullLen: 20,
      compactLen: 10,
      midLen: 8,
      hasCompact: true,
      hasMid: true,
      isGroup: false
    }

    const sideDefault = estimateAsideSize(metrics, 'end', false, false, false, 1, 1)
    expect(sideDefault).toEqual({ width: 140, height: 26 })

    const vertDefault = estimateAsideSize(metrics, 'above', false, false, false, 1, 1)
    expect(vertDefault.width).toBe(120) // capped at 7.5rem = 120px

    const compact = estimateAsideSize(metrics, 'end', true, false, false, 1, 1)
    expect(compact.width).toBe(70) // 140 * (10 / 20), under 5.5rem = 88px
    expect(compact.height).toBe(26)

    const tight = estimateAsideSize(metrics, 'end', true, true, false, 1, 1)
    expect(tight.width).toBe(56) // 140 * (8 / 20)
    expect(tight.height).toBe(14) // captions hidden on non-group tight

    const mini = estimateAsideSize(metrics, 'end', true, true, true, 1, 1)
    expect(mini.width).toBeCloseTo(56 * 0.86, 5)
    expect(mini.height).toBeCloseTo(14 * 0.86, 5)
  })

  it('computes hitRect and overlapArea accurately', () => {
    const a: Rect = { left: 0, right: 20, top: 0, bottom: 10 }
    const b: Rect = { left: 10, right: 30, top: 5, bottom: 15 }
    expect(hitRect(a, b, 0)).toBe(true)
    expect(overlapArea(a, b, 0)).toBe(50)
    expect(overlapArea(a, { left: 25, right: 40, top: 0, bottom: 10 }, 2)).toBe(0)
  })

  it('debounces rapid zoom ticks and runs settle callback once after ZOOM_SETTLE_MS', () => {
    vi.useFakeTimers()
    try {
      const settler = createZoomSettleController(ZOOM_SETTLE_MS)
      const fn = vi.fn()

      for (let i = 0; i < 10; i++) {
        settler.schedule(fn)
        vi.advanceTimersByTime(30)
      }
      expect(fn).not.toHaveBeenCalled()
      expect(settler.isPending()).toBe(true)

      vi.advanceTimersByTime(ZOOM_SETTLE_MS)
      expect(fn).toHaveBeenCalledTimes(1)
      expect(settler.isPending()).toBe(false)

      // Cancel prevents firing
      settler.schedule(fn)
      expect(settler.isPending()).toBe(true)
      settler.cancel()
      expect(settler.isPending()).toBe(false)
      vi.advanceTimersByTime(ZOOM_SETTLE_MS + 50)
      expect(fn).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })
})
