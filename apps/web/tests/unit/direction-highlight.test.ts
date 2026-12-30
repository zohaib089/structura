import { describe, expect, it } from 'vitest'
import {
  buildDirectionAdjacency,
  directionAdjacency,
  directionAnchor,
  directionFlowEnabled,
  directionHighlight,
  edgeDirectionClass,
  matrixDirectionCounts,
  nodeRelationClass,
  prunePin,
  reducePin,
  EMPTY_PIN
} from '../../src/viewer/direction-highlight'
import { directionMessages } from '../../src/viewer/direction-messages'
import { WEB_LOCALES } from '../../src/services/locale'

const e = (source: string, target: string) => ({ id: source + '>' + target, source, target })

describe('direction highlight adjacency', () => {
  // a uses b and c; d and e use a; f both uses a and is used by a.
  const edges = [e('a', 'b'), e('a', 'c'), e('d', 'a'), e('e', 'a'), e('a', 'f'), e('f', 'a'), e('b', 'c')]
  const adj = buildDirectionAdjacency(edges)

  it('separates outgoing (uses) from incoming (used by) edges and neighbours', () => {
    const h = directionHighlight(adj, 'a')!
    expect(edgeDirectionClass(h, 'a>b')).toBe('is-dir-out')
    expect(edgeDirectionClass(h, 'a>c')).toBe('is-dir-out')
    expect(edgeDirectionClass(h, 'd>a')).toBe('is-dir-in')
    expect(edgeDirectionClass(h, 'e>a')).toBe('is-dir-in')
    expect(edgeDirectionClass(h, 'b>c')).toBeNull()
    expect(nodeRelationClass(h, 'a')).toBe('is-dir-anchor')
    expect(nodeRelationClass(h, 'b')).toBe('is-dir-out')
    expect(nodeRelationClass(h, 'c')).toBe('is-dir-out')
    expect(nodeRelationClass(h, 'd')).toBe('is-dir-in')
    expect(nodeRelationClass(h, 'e')).toBe('is-dir-in')
  })

  it('marks a neighbour linked both ways as "both" and counts distinct neighbours', () => {
    const h = directionHighlight(adj, 'a')!
    expect(nodeRelationClass(h, 'f')).toBe('is-dir-both')
    expect(h.uses).toBe(3) // b, c, f
    expect(h.usedBy).toBe(3) // d, e, f
  })

  it('treats a self-loop as a "both" edge without counting itself as a neighbour', () => {
    const h = directionHighlight(buildDirectionAdjacency([e('s', 's'), e('s', 't')]), 's')!
    expect(edgeDirectionClass(h, 's>s')).toBe('is-dir-both')
    expect(h.uses).toBe(1)
    expect(h.usedBy).toBe(0)
  })

  it('handles cycles: each cycle edge keeps its own direction', () => {
    const cycle = buildDirectionAdjacency([e('x', 'y'), e('y', 'z'), e('z', 'x')])
    const h = directionHighlight(cycle, 'x')!
    expect(edgeDirectionClass(h, 'x>y')).toBe('is-dir-out')
    expect(edgeDirectionClass(h, 'z>x')).toBe('is-dir-in')
    expect(edgeDirectionClass(h, 'y>z')).toBeNull()
    expect(nodeRelationClass(h, 'y')).toBe('is-dir-out')
    expect(nodeRelationClass(h, 'z')).toBe('is-dir-in')
  })

  it('does not highlight or count folder containment as an incoming or outgoing dependency', () => {
    const file = 'file:src/router/index.ts'
    const folder = 'dir:src/router'
    const containment = { ...e(folder, file), hierarchy: true }
    const adj = buildDirectionAdjacency([
      containment,
      e('file:src/main.ts', file),
      e(file, 'file:src/router/guards.ts')
    ])
    const h = directionHighlight(adj, file)!
    expect(edgeDirectionClass(h, containment.id)).toBeNull()
    expect(nodeRelationClass(h, folder)).toBeNull()
    expect(edgeDirectionClass(h, 'file:src/main.ts>' + file)).toBe('is-dir-in')
    expect(edgeDirectionClass(h, file + '>file:src/router/guards.ts')).toBe('is-dir-out')
    expect(h.uses).toBe(1)
    expect(h.usedBy).toBe(1)

    const folderHighlight = directionHighlight(buildDirectionAdjacency([
      containment,
      e(folder, 'file:src/main.ts')
    ]), folder)!
    expect(edgeDirectionClass(folderHighlight, containment.id)).toBeNull()
    expect(folderHighlight.uses).toBe(1)
    expect(folderHighlight.usedBy).toBe(0)
  })

  it('counts parallel edges to the same neighbour once', () => {
    const h = directionHighlight(buildDirectionAdjacency([e('a', 'b'), { id: 'a>b#2', source: 'a', target: 'b' }]), 'a')!
    expect(h.uses).toBe(1)
  })

  it('is empty for no node or a node that is not drawn', () => {
    expect(directionHighlight(adj, null)).toBeNull()
    expect(directionHighlight(adj, 'missing')).toBeNull()
    const lone = directionHighlight(buildDirectionAdjacency([e('a', 'b')]), 'b')!
    expect(lone.uses).toBe(0)
    expect(lone.usedBy).toBe(1)
  })

  it('memoises the adjacency per edge array', () => {
    const list = [e('a', 'b')]
    expect(directionAdjacency(list)).toBe(directionAdjacency(list))
    expect(directionAdjacency([...list])).not.toBe(directionAdjacency(list))
  })
})

describe('pin state machine', () => {
  it('pins, moves, and clears by clicking the same node again', () => {
    let s = reducePin(EMPTY_PIN, { type: 'activate', id: 'a' })
    expect(s.pinned).toBe('a')
    s = reducePin(s, { type: 'activate', id: 'b' })
    expect(s.pinned).toBe('b')
    s = reducePin(s, { type: 'activate', id: 'b' })
    expect(s.pinned).toBeNull()
  })

  it('clears on empty-canvas click and on Escape', () => {
    const pinned = { pinned: 'a' }
    expect(reducePin(pinned, { type: 'clear' }).pinned).toBeNull()
    expect(reducePin(pinned, { type: 'escape' }).pinned).toBeNull()
    expect(reducePin(EMPTY_PIN, { type: 'escape' })).toBe(EMPTY_PIN)
  })

  it('drops a pin whose node is no longer drawn', () => {
    expect(prunePin({ pinned: 'a' }, (id) => id === 'b').pinned).toBeNull()
    expect(prunePin({ pinned: 'a' }, (id) => id === 'a').pinned).toBe('a')
  })

  it('keeps the pin as the anchor while another node is hovered or focused', () => {
    expect(directionAnchor('p', 'h', 'f')).toEqual({ id: 'p', pinned: true })
    expect(directionAnchor(null, 'h', 'f')).toEqual({ id: 'h', pinned: false })
    expect(directionAnchor(null, null, 'f')).toEqual({ id: 'f', pinned: false })
    expect(directionAnchor(null, null, null)).toEqual({ id: null, pinned: false })
  })
})

describe('reduced motion', () => {
  it('disables the flow animation when reduced motion is requested', () => {
    expect(directionFlowEnabled(true)).toBe(false)
    expect(directionFlowEnabled(false)).toBe(true)
  })
})

describe('matrix direction counts', () => {
  it('counts row links as uses and column links as used by, skipping the diagonal', () => {
    const key = (s: number, t: number) => s + ':' + t
    const cells = new Map<string, unknown>([['1:0', 1], ['1:2', 1], ['1:1', 1], ['0:1', 1], ['2:3', 1]])
    expect(matrixDirectionCounts(cells, key, 1, 4)).toEqual({ uses: 2, usedBy: 1 })
  })
})

describe('direction legend messages', () => {
  it('exist in all 10 locales with the same keys', () => {
    const keys = Object.keys(directionMessages('en')).sort()
    expect(WEB_LOCALES.length).toBe(10)
    for (const { tag } of WEB_LOCALES) {
      const m = directionMessages(tag)
      expect(Object.keys(m).sort()).toEqual(keys)
      expect(m.clear.length).toBeGreaterThan(0)
      expect(m.description('a.ts', '1', '2')).toContain('a.ts')
      if (tag !== 'en') expect(m.clear).not.toBe(directionMessages('en').clear)
    }
  })
})
