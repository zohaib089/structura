import { afterEach, describe, expect, it, vi } from 'vitest'
import { getScanTrend, parseScanTrend, type ScanTrendPoint } from '../../src/api/scan-trend'
import { formatTrendDelta, sparklineGeometry, summarizeMetric } from '../../src/services/scan-trend'
import { scanTrendMessagesByLocale } from '../../src/services/scan-trend-messages'
import { WEB_LOCALES } from '../../src/services/locale'

vi.mock('../../src/services/auth', () => ({ getCurrentSession: () => ({ token: 't' }) }))

const fc = (total: number) => ({ total, critical: 0, high: total, medium: 0, low: 0, info: 0 })
function point(id: string, files: number, edges: number, report: { cycles: number; findings: number } | null): ScanTrendPoint {
  return { scanId: id, createdAt: '2026-12-01T00:00:00.000Z', source: report ? 'git' : 'browser', fileCount: files, edgeCount: edges, hasReport: report !== null, cycleCount: report ? report.cycles : null, findingCounts: report ? fc(report.findings) : null }
}

afterEach(() => vi.unstubAllGlobals())

describe('getScanTrend', () => {
  it('calls the trend endpoint with the limit and parses points', async () => {
    const fetchMock = vi.fn(async (_url: string) => new Response(JSON.stringify({ success: true, projectId: 'p', points: [point('a', 1, 2, null), { bad: true }] }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const trend = await getScanTrend('w 1', 'p', 20)
    expect(fetchMock.mock.calls[0][0]).toBe('/api/workspaces/w%201/projects/p/scans/trend?limit=20')
    expect(trend.points).toHaveLength(1)
    expect(trend.points[0].findingCounts).toBeNull()
  })
  it('throws the server message on errors', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: false, message: 'Project not found.' }), { status: 404 })))
    await expect(getScanTrend('w', 'p')).rejects.toThrow('Project not found.')
  })
  it('rejects a payload without points', () => {
    expect(() => parseScanTrend({ success: true })).toThrow()
  })
})

describe('scan trend helper', () => {
  it('ascending and descending deltas versus the first point', () => {
    const pts = [point('a', 10, 5, { cycles: 3, findings: 9 }), point('b', 12, 7, { cycles: 2, findings: 4 }), point('c', 15, 6, { cycles: 1, findings: 2 })]
    expect(summarizeMetric(pts, 'files')).toMatchObject({ latest: 15, delta: 5 })
    expect(summarizeMetric(pts, 'loops')).toMatchObject({ latest: 1, delta: -2 })
    expect(summarizeMetric(pts, 'findings')).toMatchObject({ latest: 2, delta: -7 })
    const g = sparklineGeometry([10, 12, 15])
    expect(g.points).toBe('3,29 60,18.6 117,3')
    expect(sparklineGeometry([10, 12, 15])).toEqual(g)
  })
  it('flat series draws a centred line', () => {
    expect(sparklineGeometry([4, 4, 4]).points).toBe('3,16 60,16 117,16')
    expect(formatTrendDelta(0)).toBe('0')
  })
  it('empty and single point series are safe', () => {
    expect(sparklineGeometry([])).toEqual({ points: '', dots: [], baselineY: 29 })
    expect(sparklineGeometry([7])).toEqual({ points: '', dots: [{ x: 60, y: 16 }], baselineY: 29 })
    expect(summarizeMetric([], 'files')).toMatchObject({ latest: null, delta: null })
    expect(summarizeMetric([point('a', 3, 1, null)], 'files')).toMatchObject({ latest: 3, delta: null })
  })
  it('skips scans without a report and never yields NaN', () => {
    const pts = [point('a', 1, 1, null), point('b', 2, 2, { cycles: 4, findings: 6 }), point('c', 3, 3, null), point('d', 4, 4, { cycles: 1, findings: 8 })]
    const s = summarizeMetric(pts, 'findings')
    expect(s).toMatchObject({ latest: 8, delta: 2, known: 2, values: [null, 6, null, 8] })
    const g = sparklineGeometry(s.values)
    expect(g.points).not.toContain('NaN')
    expect(g.points.split(' ')).toHaveLength(2)
    expect(summarizeMetric([point('a', 1, 1, null)], 'loops')).toMatchObject({ latest: null, delta: null })
    expect(formatTrendDelta(-3)).toBe('\u22123')
    expect(formatTrendDelta(null)).toBeNull()
  })
})

describe('scan trend i18n', () => {
  const en = scanTrendMessagesByLocale.en
  it.each(WEB_LOCALES.map(l => l.tag))('%s has every key, filled and with the same placeholders', tag => {
    const m = scanTrendMessagesByLocale[tag]
    expect(Object.keys(m).sort()).toEqual(Object.keys(en).sort())
    for (const [key, value] of Object.entries(en)) {
      const text = m[key as keyof typeof en]
      expect(text.trim()).not.toBe('')
      expect((text.match(/\{\w+\}/g) ?? []).sort()).toEqual((value.match(/\{\w+\}/g) ?? []).sort())
      expect(text).not.toMatch(/structura/i)
    }
  })
})
