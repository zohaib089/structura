import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CompareNotFoundError,
  compareScans,
  formatDelta,
  parseProjectScanCompare,
  PlanUpgradeRequiredError
} from '../../src/api/scan-compare'
import { WEB_LOCALES } from '../../src/services/locale'
import { scanCompareOverviewLocales } from '../../src/services/scan-compare-overview-messages'

const count = (base: number, head: number) => ({ base, head, delta: head - base })
const list = <T>(items: T[], total = items.length) => ({ items, total, truncated: total > items.length })
export const payload = {
  success: true,
  projectId: 'p1',
  base: { scanId: 'b', createdAt: null },
  head: { scanId: 'h', createdAt: null },
  compare: {
    graph: {
      nodes: count(3, 4), edges: count(2, 3), files: count(3, 4), internalEdges: count(2, 3),
      addedFiles: list(['src/new.ts']), removedFiles: list([]),
      addedEdges: list([{ from: 'src/a.ts', to: 'src/new.ts', kind: 'imports' }], 5), removedEdges: list([])
    },
    report: { base: false, head: true, newFindings: null, resolvedFindings: null, findings: null, bySeverity: null, cycles: null }
  }
}

function respond(status: number, body: unknown) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status }))
}

describe('compareScans API client', () => {
  beforeEach(() => {
    localStorage.setItem(
      'structura-auth-session-v2',
      JSON.stringify({
        token: 'compare-session',
        expiresAt: new Date(Date.now() + 3600e3).toISOString(),
        user: { id: 'u', fullName: 'T', email: 't@example.test', company: '', accountType: 'individual', verified: true, createdAt: new Date().toISOString() }
      })
    )
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  it('calls the project compare endpoint and parses a 200', async () => {
    const fetchMock = respond(200, payload)
    vi.stubGlobal('fetch', fetchMock)
    const result = await compareScans('w 1', 'p1', 'b', 'h')
    expect(result.compare.graph.addedEdges.truncated).toBe(true)
    expect(result.compare.report.newFindings).toBeNull()
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/workspaces/w%201/projects/p1/scans/compare?base=b&head=h')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer compare-session')
  })

  it('turns 403 PLAN_UPGRADE_REQUIRED into PlanUpgradeRequiredError', async () => {
    vi.stubGlobal('fetch', respond(403, { success: false, code: 'PLAN_UPGRADE_REQUIRED', message: 'Upgrade', plan: 'free' }))
    await expect(compareScans('w', 'p', 'b', 'h')).rejects.toBeInstanceOf(PlanUpgradeRequiredError)
  })

  it('turns 404 into CompareNotFoundError and other failures into a plain error', async () => {
    vi.stubGlobal('fetch', respond(404, { success: false, message: 'Scan not found.' }))
    await expect(compareScans('w', 'p', 'b', 'h')).rejects.toBeInstanceOf(CompareNotFoundError)
    vi.stubGlobal('fetch', respond(403, { success: false, message: 'Forbidden' }))
    await expect(compareScans('w', 'p', 'b', 'h')).rejects.not.toBeInstanceOf(PlanUpgradeRequiredError)
    vi.stubGlobal('fetch', respond(500, { success: false }))
    await expect(compareScans('w', 'p', 'b', 'h')).rejects.toThrow('status 500')
  })

  it('rejects a malformed payload and formats deltas', () => {
    expect(() => parseProjectScanCompare({ success: true, compare: {} })).toThrow('invalid')
    expect([formatDelta(3), formatDelta(-2), formatDelta(0)]).toEqual(['+3', '-2', '0'])
  })
})

describe('compare overview copy', () => {
  it('has every key, non-empty, in all 10 locales with matching placeholders', () => {
    const en = scanCompareOverviewLocales.en
    const keys = Object.keys(en).sort()
    expect(WEB_LOCALES.map(l => l.tag).sort()).toEqual(Object.keys(scanCompareOverviewLocales).sort())
    for (const { tag } of WEB_LOCALES) {
      const messages = scanCompareOverviewLocales[tag] as unknown as Record<string, string>
      expect(Object.keys(messages).sort()).toEqual(keys)
      for (const key of keys) {
        expect(messages[key].trim()).not.toBe('')
        const holes = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort()
        expect(holes(messages[key])).toEqual(holes((en as unknown as Record<string, string>)[key]))
        expect(messages[key]).not.toMatch(/structura/i)
      }
    }
  })
})
