import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { buildCompareView, compareLinkMatches, filterCompareLinks } from '../../src/services/scan-compare'
import type { ScanDiff } from '../../src/api/scan-diff'

// Real engine output for the diff-mini fixture: 4 new links, 2 removed links.
const diff = JSON.parse(
  readFileSync(resolve(__dirname, '../../../../packages/test-fixtures/diff-mini/expected/diff.json'), 'utf8')
) as ScanDiff

describe('compare link filter', () => {
  const row = { from: 'src/core/Service.ts', to: 'src/util/log.ts' }

  it('matches the source or the target path, ignoring case and outer spaces', () => {
    expect(compareLinkMatches(row, '')).toBe(true)
    expect(compareLinkMatches(row, '   ')).toBe(true)
    expect(compareLinkMatches(row, 'service')).toBe(true)
    expect(compareLinkMatches(row, '  LOG ')).toBe(true)
    expect(compareLinkMatches(row, 'src/util')).toBe(true)
    expect(compareLinkMatches(row, 'page')).toBe(false)
  })

  it('counts matches in each list of the diff-mini fixture', () => {
    const view = buildCompareView(diff)
    expect(filterCompareLinks(view.added, '')).toMatchObject({ matched: 4, total: 4 })
    expect(filterCompareLinks(view.removed, '')).toMatchObject({ matched: 2, total: 2 })

    // src/core/service.ts is the source or target of 3 new links.
    const service = filterCompareLinks(view.added, 'SERVICE')
    expect(service.matched).toBe(3)
    expect(service.rows.every(r => /service/i.test(r.from + r.to))).toBe(true)
    expect(filterCompareLinks(view.removed, 'service').matched).toBe(0)

    expect(filterCompareLinks(view.added, 'store').matched).toBe(1)
    expect(filterCompareLinks(view.removed, 'store').matched).toBe(1)
    expect(filterCompareLinks(view.added, 'nothing-here').matched).toBe(0)
  })
})
