import { describe, expect, it } from 'vitest'
import type { Scan } from '../../src/api/scans'
import type { ScanDiff } from '../../src/api/scan-diff'
import { compareScansMessages } from '../../src/services/compare-scans-messages'
import {
  COMPARE_LIST_LIMIT,
  buildCompareView,
  compareCandidates,
  compareSummarySentence,
  defaultBaseScan,
  packageDisplayName
} from '../../src/services/scan-compare'
import { scanComparePath } from '../../src/services/dashboard-routes'

function scan(id: string, createdAt: string, extra: Partial<Scan> = {}): Scan {
  return {
    id,
    workspaceId: 'w',
    requestedBy: 'u',
    source: 'git',
    url: 'https://example.test/a',
    branch: 'main',
    status: 'succeeded',
    step: null,
    errorMessage: null,
    createdAt,
    updatedAt: createdAt,
    startedAt: createdAt,
    finishedAt: createdAt,
    projectId: 'p1',
    ...extra
  }
}

const diff = {
  base: { schemaVersion: '1', files: 7, dependencies: 6, architecture: true },
  head: { schemaVersion: '1', files: 8, dependencies: 8, architecture: true },
  edges: {
    added: [
      { from: 'src/core/helper.ts', to: 'src/core/service.ts', type: 'imports', target: 'file' },
      { from: 'src/core/service.ts', to: 'npm:vue', type: 'imports', target: 'external' },
      { from: 'src/ui/page.ts', to: 'src/data/store.ts', type: 'reexports', target: 'file' }
    ],
    removed: [{ from: 'src/core/b.ts', to: 'src/core/a.ts', type: 'imports', target: 'file' }]
  },
  cycles: { introduced: [['src/core/helper.ts', 'src/core/service.ts']], resolved: [] },
  violations: {
    introduced: [{ from: 'ui', to: 'data', edgeKind: 'imports', file: 'src/ui/page.ts', rule: 'allow-list', line: 2 }],
    fixed: []
  },
  summary: {
    edgesAdded: 3,
    edgesRemoved: 1,
    cyclesIntroduced: 1,
    cyclesResolved: 0,
    violationsIntroduced: 1,
    violationsFixed: 0,
    modulesChanged: 2
  }
} as ScanDiff

describe('choosing a scan to compare with', () => {
  const scans = [
    scan('mid', '2026-12-02T00:00:00Z'),
    scan('head', '2026-12-03T00:00:00Z'),
    scan('old', '2026-12-01T00:00:00Z'),
    scan('other-project', '2026-12-02T12:00:00Z', { projectId: 'p2' }),
    scan('failed', '2026-12-02T18:00:00Z', { status: 'failed' }),
    scan('newer', '2026-12-04T00:00:00Z')
  ]

  it('lists finished scans of the same project, newest first, without the scan itself', () => {
    expect(compareCandidates(scans, 'head').map(item => item.id)).toEqual(['newer', 'mid', 'old'])
  })

  it('defaults to the previous scan of the project', () => {
    expect(defaultBaseScan(scans, 'head')?.id).toBe('mid')
    expect(defaultBaseScan(scans, 'old')).toBeNull()
    expect(defaultBaseScan(scans, 'missing')).toBeNull()
  })
})

describe('plain-words summary', () => {
  it('reads like a sentence', () => {
    expect(compareSummarySentence(diff.summary, compareScansMessages('en'), 'en')).toBe(
      '3 new links, 1 link removed, 1 new loop, 1 new rule break'
    )
  })

  it('uses the singular for one and skips zero counts', () => {
    const summary = { ...diff.summary, edgesAdded: 1, edgesRemoved: 0, cyclesIntroduced: 0, violationsIntroduced: 0, cyclesResolved: 2 }
    expect(compareSummarySentence(summary, compareScansMessages('en'), 'en')).toBe('1 new link, 2 loops fixed')
  })

  it('says so when nothing changed, in every language', () => {
    const none = { ...diff.summary, edgesAdded: 0, edgesRemoved: 0, cyclesIntroduced: 0, violationsIntroduced: 0 }
    expect(compareSummarySentence(none, compareScansMessages('en'), 'en')).toBe('No changes in how files depend on each other.')
    expect(compareSummarySentence(none, compareScansMessages('fr'), 'fr')).not.toBe(compareScansMessages('en').compareSummaryNone)
  })

  it('fills the numbers into other languages', () => {
    expect(compareSummarySentence(diff.summary, compareScansMessages('ja'), 'ja')).toContain('3')
    expect(compareSummarySentence(diff.summary, compareScansMessages('ur'), 'ur')).toContain('3')
  })
})

describe('building the lists', () => {
  it('maps edges, loops and rule breaks and shows packages by name', () => {
    const view = buildCompareView(diff)
    expect(view.changed).toBe(true)
    expect(view.added.rows.map(row => [row.from, row.to, row.external])).toEqual([
      ['src/core/helper.ts', 'src/core/service.ts', false],
      ['src/core/service.ts', 'vue', true],
      ['src/ui/page.ts', 'src/data/store.ts', false]
    ])
    expect(view.added.rows[2]?.type).toBe('reexports')
    expect(view.newLoops.rows[0]?.files).toEqual(['src/core/helper.ts', 'src/core/service.ts'])
    expect(view.newRuleBreaks.rows[0]).toMatchObject({ file: 'src/ui/page.ts', rule: 'allow-list', line: 2 })
    expect(view.removed.truncated).toBe(false)
  })

  it('reports an unchanged pair', () => {
    const quiet = { ...diff, summary: { ...diff.summary, edgesAdded: 0, edgesRemoved: 0, cyclesIntroduced: 0, violationsIntroduced: 0 } }
    expect(buildCompareView(quiet).changed).toBe(false)
  })

  it('keeps long lists short and counts the rest from the summary', () => {
    const many = Array.from({ length: COMPARE_LIST_LIMIT + 20 }, (_, index) => ({
      from: `src/a${index}.ts`,
      to: 'src/b.ts',
      type: 'imports' as const,
      target: 'file' as const
    }))
    const view = buildCompareView({ ...diff, edges: { added: many, removed: [] }, summary: { ...diff.summary, edgesAdded: 900 } })
    expect(view.added.rows).toHaveLength(COMPARE_LIST_LIMIT)
    expect(view.added.total).toBe(900)
    expect(view.added.truncated).toBe(true)
  })

  it('strips the ecosystem from a package id', () => {
    expect(packageDisplayName('npm:@scope/pkg')).toBe('@scope/pkg')
    expect(packageDisplayName('vue')).toBe('vue')
  })
})

describe('compare route', () => {
  it('builds the path with and without a base scan', () => {
    expect(scanComparePath('fr', 'w 1', 'default', 'scan-2')).toBe('/fr/w/w%201/projects/default/scans/scan-2/compare')
    expect(scanComparePath('en', 'w', 'p', 's2', 's1')).toBe('/en/w/w/projects/p/scans/s2/compare?base=s1')
  })
})
