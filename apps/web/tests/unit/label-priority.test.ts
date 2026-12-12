import { describe, expect, it } from 'vitest'
import { KEY_LABEL_TOP, pickKeyLabels, type LabelCandidate } from '../../src/viewer/label-priority'

const file = (id: string, links: number, extra: Partial<LabelCandidate> = {}): LabelCandidate => ({
  id,
  kind: 'file',
  selected: false,
  nucleus: false,
  hasFindings: false,
  highHotspot: false,
  links,
  ...extra
})

describe('pickKeyLabels (narrow panes keep the important names at rest)', () => {
  it('puts the selected file first, then findings, then hotspots, then the most linked', () => {
    const picked = pickKeyLabels([
      file('a', 50),
      file('b', 1, { hasFindings: true }),
      file('c', 2, { selected: true }),
      file('d', 3, { highHotspot: true }),
      file('e', 40)
    ])
    expect(picked.slice(0, 3)).toEqual(['c', 'b', 'd'])
    expect(picked.slice(3)).toEqual(['a', 'e'])
  })

  it('keeps only the top few of the rest by link count, ties by original order', () => {
    const nodes = ['a', 'b', 'c', 'd', 'e', 'f'].map((id, i) => file(id, i === 5 ? 9 : 5))
    expect(pickKeyLabels(nodes)).toEqual(['f', 'a', 'b', 'c'])
    expect(pickKeyLabels(nodes)).toHaveLength(KEY_LABEL_TOP)
    expect(pickKeyLabels(nodes, 2)).toEqual(['f', 'a'])
  })

  it('never lists the centre file, never lists a node twice, ignores unlinked or non-file nodes', () => {
    const picked = pickKeyLabels([
      file('centre', 99, { nucleus: true, selected: true }),
      file('x', 5, { selected: true, hasFindings: true }),
      file('lonely', 0),
      { ...file('group', 30), kind: 'group' }
    ])
    expect(picked).toEqual(['x'])
  })

  it('is deterministic for the same input', () => {
    const nodes = [file('a', 4), file('b', 4), file('c', 7)]
    expect(pickKeyLabels(nodes)).toEqual(pickKeyLabels([...nodes]))
  })
})
