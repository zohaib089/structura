import { describe, expect, it } from 'vitest'
import { chooseLegendPosition, fullDirectionCounts, legendRectsIntersect } from '../../src/viewer/direction-legend-layout'
import type { FullDirectionIndex } from '../../src/viewer/direction-legend-layout'
import { directionNotShown } from '../../src/viewer/direction-messages'
import { WEB_LOCALES } from '../../src/services/locale'
import { indexGraph } from '../../src/viewer/overview'
import { dependencyCounts } from '../../src/viewer/node-detail-data'
import fixture from '../e2e/fixtures/dense-graph.test-only.json'
import type { GraphDocument } from '../../src/viewer/graph-types'

describe('full graph direction counts', () => {
  it('counts links omitted from the current view, matching the details panel', () => {
    const index = indexGraph(fixture as unknown as GraphDocument)
    const id = 'file:src/router/index.ts'
    const outgoing = new Set((index.outgoing.get(id) ?? []).map((l) => l.other))
    const visible = new Set([id, ...outgoing])
    const counts = fullDirectionCounts(index, id, { outgoing, incoming: new Set() }, visible)!
    const details = dependencyCounts(index, id)
    expect(counts.uses).toBe(details.out)
    expect(counts.usedBy).toBe(details.in)
    expect(counts).toEqual({ uses: 6, usedBy: 1, hidden: 1 })
  })

  it('deduplicates neighbours and recognises links through collapsed folders', () => {
    const index: FullDirectionIndex = {
      nodesById: new Map(['a', 'b', 'c', 'd'].map((id) => [id, { kind: 'file' }])),
      outgoing: new Map([['a', [{ other: 'b' }, { other: 'b' }, { other: 'c' }]]]),
      incoming: new Map([['a', [{ other: 'd' }]]]),
      parentOf: new Map([['c', 'dir:folder']])
    }
    expect(fullDirectionCounts(index, 'a', {
      outgoing: new Set(['b', 'dir:folder']), incoming: new Set(['d'])
    }, new Set(['a', 'b', 'd', 'dir:folder']))).toEqual({ uses: 2, usedBy: 1, hidden: 0 })
    expect(fullDirectionCounts(index, 'a', {
      outgoing: new Set(), incoming: new Set()
    })).toEqual({ uses: 2, usedBy: 1, hidden: 3 })
    expect(fullDirectionCounts(index, 'aggregate', { outgoing: new Set(), incoming: new Set() })).toBeNull()
  })

  it('translates and pluralises the not-shown note in every locale', () => {
    expect(directionNotShown('en', 1).join('1')).toBe('1 link not shown here')
    expect(directionNotShown('en', 2).join('2')).toBe('2 links not shown here')
    for (const { tag } of WEB_LOCALES) {
      for (const n of [1, 3]) {
        const parts = directionNotShown(tag, n)
        expect(parts).toHaveLength(2)
        expect(parts.join('7')).toContain('7')
        expect(parts.join('')).not.toContain('{n}')
      }
    }
  })
})

describe('legend placement', () => {
  it('avoids the node and label and stays inside the canvas in LTR and RTL', () => {
    const boxes = [
      { left: 300, top: 200, right: 400, bottom: 260 },
      { left: 300, top: 4, right: 400, bottom: 60 },
      { left: 0, top: 350, right: 90, bottom: 400 },
      { left: 520, top: 150, right: 600, bottom: 210 },
      { left: 540, top: 340, right: 600, bottom: 400 }
    ]
    for (const bounds of boxes) for (const rtl of [false, true]) for (const preferSide of [false, true]) {
      const p = chooseLegendPosition({ bounds, width: 180, height: 50, canvasWidth: 600, canvasHeight: 400, rtl, preferSide })
      const r = { left: p.left, top: p.top, right: p.left + 180, bottom: p.top + 50 }
      expect(legendRectsIntersect(r, bounds)).toBe(false)
      expect(r.left).toBeGreaterThanOrEqual(0)
      expect(r.top).toBeGreaterThanOrEqual(0)
      expect(r.right).toBeLessThanOrEqual(600)
      expect(r.bottom).toBeLessThanOrEqual(400)
    }
  })

  it('flips below near the top and prefers the left side in RTL', () => {
    const common = { width: 180, height: 50, canvasWidth: 600, canvasHeight: 400 }
    const nearTop = { left: 300, top: 4, right: 400, bottom: 60 }
    expect(chooseLegendPosition({ ...common, bounds: nearTop }).top).toBeGreaterThanOrEqual(nearTop.bottom)
    const mid = { left: 300, top: 200, right: 400, bottom: 260 }
    expect(chooseLegendPosition({ ...common, bounds: mid, preferSide: true, rtl: true }).left + 180).toBeLessThanOrEqual(mid.left)
    expect(chooseLegendPosition({ ...common, bounds: mid, preferSide: true }).left).toBeGreaterThanOrEqual(mid.right)
  })
})
