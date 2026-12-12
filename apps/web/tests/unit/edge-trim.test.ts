import { describe, expect, it } from 'vitest'
import { trimmedRadialEdgePath } from '../../src/viewer/radial-edge-path'

function ends(path: string): { a: [number, number]; b: [number, number] } {
  const nums = path.match(/-?\d+(?:\.\d+)?/g)!.map(Number)
  return { a: [nums[0], nums[1]], b: [nums[nums.length - 2], nums[nums.length - 1]] }
}
const dist = (p: [number, number], x: number, y: number) => Math.hypot(p[0] - x, p[1] - y)

describe('trimmedRadialEdgePath (edges stop at the circle rim)', () => {
  const centre = { x: 0, y: 0 }

  it('shortens a straight spoke so it starts and ends on the two rims', () => {
    const { path } = trimmedRadialEdgePath(0, 0, 0, -200, centre, 'spoke', 22, 12)
    const { a, b } = ends(path)
    expect(path).toContain(' L')
    expect(dist(a, 0, 0)).toBeCloseTo(22, 1)
    expect(dist(b, 0, -200)).toBeCloseTo(12, 1)
  })

  it('trims a curved spoke on both ends and keeps it a smooth cubic', () => {
    const { path } = trimmedRadialEdgePath(0, -100, 200, 0, centre, 'spoke', 12, 12)
    expect(path.startsWith('M')).toBe(true)
    expect(path).toContain(' C')
    const { a, b } = ends(path)
    expect(dist(a, 0, -100)).toBeCloseTo(12, 0)
    expect(dist(b, 200, 0)).toBeCloseTo(12, 0)
  })

  it('trims cross links (quadratic) too', () => {
    const { path } = trimmedRadialEdgePath(100, 0, 0, 100, centre, 'cross', 12, 12)
    const { a, b } = ends(path)
    expect(dist(a, 100, 0)).toBeCloseTo(12, 0)
    expect(dist(b, 0, 100)).toBeCloseTo(12, 0)
  })

  it('scales with the disc size and falls back to the full path when circles touch', () => {
    const big = ends(trimmedRadialEdgePath(0, 0, 0, -200, centre, 'spoke', 44, 24).path)
    expect(dist(big.a, 0, 0)).toBeCloseTo(44, 1)
    const touching = trimmedRadialEdgePath(0, 0, 0, -20, centre, 'spoke', 12, 12)
    expect(touching.path).toBe('M0,0 L0,-20')
  })

  it('does not trim when the radii are zero', () => {
    expect(trimmedRadialEdgePath(0, 0, 0, -100, centre, 'spoke', 0, 0).path).toBe('M0,0 L0,-100')
  })
})
