import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { radialFitViewport } from '../../src/viewer/radial-fit'
import { innerRingRadiusForCount, RADIAL_INNER_LABEL_ARC, RADIAL_RING_GAP } from '../../src/viewer/overview'

const src = (p: string) => readFileSync(resolve(__dirname, '../../src/viewer', p), 'utf8')

describe('graph polish: node-hover keeps edge markers', () => {
  it('dims unrelated edges with stroke-opacity, never opacity on the edge group (which fades SVG markers)', () => {
    const css = src('components/GraphCanvas.vue')
    expect(css).toContain(".canvas[data-path-active='true'] :deep(.vue-flow__edge:not(.is-path) .vue-flow__edge-path) { stroke-opacity: 0.28; }")
    expect(css).not.toMatch(/\.vue-flow__edge:not\(\.is-path\)\) \{ opacity/)
    expect(css).not.toMatch(/\.canvas :deep\(\.vue-flow__edge\) \{\s*transition: opacity/)
  })

  it('draws the unresolved endpoint as a circle at the end of its edge', () => {
    const edge = src('components/OverviewEdge.vue')
    expect(edge).toContain('class="edge-unresolved-end"')
    expect(edge).toContain('v-if="path && visual === \'unresolved\'"')
    expect(edge).toContain(':cx="endPoint.x"')
    expect(edge).toContain(':cy="endPoint.y"')
    expect(edge).not.toContain('marker-end')
  })
})

describe('graph polish: fit-to-view safe area', () => {
  const ring = 3000
  const nodes = [
    { x: -14, y: -14, width: 28, height: 28 },
    { x: -ring - 14, y: -14, width: 28, height: 28 },
    { x: ring - 14, y: -14, width: 28, height: 28 },
    { x: -14, y: -ring - 14, width: 28, height: 28 },
    { x: -60, y: ring - 14, width: 120, height: 28 }
  ]
  const height = 812
  const top = 76 + 12
  const bottom = 24

  it('frames the radial graph between the toolbar reserve and the bottom reserve', () => {
    const vp = radialFitViewport({ width: 1440, height, reserve: { top, bottom }, nodes, ringRadius: ring, padding: 0.2, edge: 20 })
    const topPx = Math.min(...nodes.map((n) => vp.y + n.y * vp.zoom))
    const botPx = Math.max(...nodes.map((n) => vp.y + (n.y + n.height) * vp.zoom))
    expect(topPx).toBeGreaterThanOrEqual(top)
    expect(botPx).toBeLessThanOrEqual(height - bottom)
  })

  it('a missing bottom reserve lets the graph sit lower than with one', () => {
    const withBottom = radialFitViewport({ width: 1440, height, reserve: { top, bottom }, nodes, ringRadius: ring, padding: 0.2, edge: 20 })
    const noBottom = radialFitViewport({ width: 1440, height, reserve: { top, bottom: 0 }, nodes, ringRadius: ring, padding: 0.2, edge: 20 })
    const bot = (vp: { y: number; zoom: number }) => Math.max(...nodes.map((n) => vp.y + (n.y + n.height) * vp.zoom))
    expect(bot(withBottom)).toBeLessThan(bot(noBottom))
  })

  it('FitFrame reserves standalone top and bottom bands', () => {
    const fit = src('components/FitFrame.vue')
    expect(fit).toContain('const standaloneGap = props.reserveZoomPad ? 0 : 12')
    expect(fit).toContain('bottom: reserveZoom ? Math.max(0, box.bottom - zoom.top) : props.reserveZoomPad ? 0 : 24,')
  })
})

describe('graph polish: inner-ring radius scales with ring-1 count', () => {
  it('grows linearly with the number of ring-1 nodes', () => {
    expect(innerRingRadiusForCount(0)).toBe(0)
    expect(innerRingRadiusForCount(1)).toBe(0)
    expect(innerRingRadiusForCount(6)).toBeCloseTo((6 * RADIAL_INNER_LABEL_ARC) / (Math.PI * 2), 6)
    expect(innerRingRadiusForCount(12)).toBeCloseTo(2 * innerRingRadiusForCount(6), 6)
    expect(innerRingRadiusForCount(12)).toBeGreaterThan(RADIAL_RING_GAP)
  })

  it('is applied to ring 1 only', () => {
    expect(src('overview.ts')).toContain('ring === 1 ? innerRingRadiusForCount(ordered.length) : 0')
  })
})
