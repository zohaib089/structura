import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchScanDrift, selectDriftScans, type ScanDrift } from '../../src/api/scan-drift'
import type { Scan } from '../../src/api/scans'
import ScanDriftCard from '../../src/components/dashboard/report/ScanDriftCard.vue'
import { scanDriftLocales } from '../../src/services/scan-drift-messages'
import { WEB_LOCALES, type WebLocale } from '../../src/services/locale'

vi.mock('../../src/services/auth', async () => {
  const actual = await vi.importActual<typeof import('../../src/services/auth')>('../../src/services/auth')
  return { ...actual, getCurrentSession: () => ({ token: 'session-token' }) }
})

function fixture(): ScanDrift {
  return {
    success: true,
    projectId: 'p1',
    base: { scanId: 'scan-prev', createdAt: '2026-12-24T10:00:00.000Z', ruleBreaks: 3, circularLinks: 1, hotspots: 2, qualityScore: 80, nodeCount: 10, edgeCount: 12 },
    head: { scanId: 'scan-new', createdAt: '2026-12-26T10:00:00.000Z', ruleBreaks: 1, circularLinks: 2, hotspots: 2, qualityScore: 86, nodeCount: 11, edgeCount: 12 },
    delta: { ruleBreaks: -2, circularLinks: 1, hotspots: 0, qualityScore: 6, nodeCount: 1, edgeCount: 0 },
    trend: 'improved',
    newRuleBreaks: [{ key: 'n', rule: 'ui-no-db', source: 'src/ui/page.ts', target: 'src/db/client.ts', message: 'UI imports database' }],
    resolvedRuleBreaks: [{ key: 'r', rule: 'domain-no-ui', source: 'src/domain/order.ts', target: 'src/ui/view.ts', message: '' }],
    newCycles: [{ key: 'c1', nodes: ['src/a.ts', 'src/b.ts'] }],
    resolvedCycles: [{ key: 'c2', nodes: ['src/c.ts', 'src/d.ts'] }],
    compare: {
      graph: {
        nodes: { base: 10, head: 11, delta: 1 }, edges: { base: 12, head: 12, delta: 0 },
        files: { base: 10, head: 11, delta: 1 }, internalEdges: { base: 12, head: 12, delta: 0 },
        addedFiles: { items: [], total: 0, truncated: false }, removedFiles: { items: [], total: 0, truncated: false },
        addedEdges: { items: [], total: 0, truncated: false }, removedEdges: { items: [], total: 0, truncated: false }
      },
      report: { base: true, head: true, newFindings: null, resolvedFindings: null, findings: null, bySeverity: null, cycles: null }
    }
  }
}
function scan(id: string, day: number, extra: Partial<Scan> = {}): Scan {
  const at = `2026-12-${day}T10:00:00.000Z`
  return { id, workspaceId: 'w1', requestedBy: 'u1', source: 'git', url: null, branch: 'main', status: 'succeeded', step: null, errorMessage: null, createdAt: at, updatedAt: at, startedAt: at, finishedAt: at, projectId: 'p1', ...extra }
}
const scans = [scan('scan-new', 26), scan('scan-prev', 24)]
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const fetchMock = vi.fn()
let wrapper: VueWrapper | null = null
const tid = (id: string) => `[data-testid="${id}"]`

beforeEach(() => {
  fetchMock.mockReset()
  fetchMock.mockImplementation(async () => json(fixture()))
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  vi.unstubAllGlobals()
})

async function render(locale: WebLocale = 'en', list: Scan[] = scans, scanId = 'scan-new') {
  wrapper = mount(ScanDriftCard, { props: { locale, workspaceId: 'w1', projectId: 'p1', scanId, scans: list } })
  await flushPromises()
  return wrapper
}

describe('scan drift API client', () => {
  it('requests the latest comparison by default and supports an explicit pair', async () => {
    const controller = new AbortController()
    expect(await fetchScanDrift('w/1', 'p 1', { signal: controller.signal })).toEqual({ status: 'ok', data: fixture() })
    expect(fetchMock).toHaveBeenLastCalledWith('/api/workspaces/w%2F1/projects/p%201/scans/compare', {
      headers: { Authorization: 'Bearer session-token' }, signal: controller.signal
    })
    await fetchScanDrift('w1', 'p1', { base: 'a', head: 'b' })
    expect(fetchMock.mock.calls[1]![0]).toBe('/api/workspaces/w1/projects/p1/scans/compare?base=a&head=b')
  })

  it('returns a non-fatal state for 409 INSUFFICIENT_SCANS', async () => {
    fetchMock.mockResolvedValueOnce(json({ success: false, code: 'INSUFFICIENT_SCANS', message: 'At least two succeeded scans are required to compare this project.' }, 409))
    expect(await fetchScanDrift('w1', 'p1')).toEqual({
      status: 'insufficient', code: 'INSUFFICIENT_SCANS',
      message: 'At least two succeeded scans are required to compare this project.'
    })
  })

  it('fails silently for other errors and invalid or legacy responses', async () => {
    for (const response of [
      json({ success: false, code: 'PLAN_UPGRADE_REQUIRED' }, 403),
      json({ success: false }, 404),
      json({ success: false, code: 'OTHER' }, 409),
      json({}, 500),
      new Response('not json', { status: 200 }),
      json({ success: true, compare: {} }),
      json({ ...fixture(), newCycles: [{ key: 'bad', nodes: [1] }] })
    ]) {
      fetchMock.mockResolvedValueOnce(response)
      expect(await fetchScanDrift('w1', 'p1')).toEqual({ status: 'unavailable' })
    }
    fetchMock.mockRejectedValueOnce(new Error('offline'))
    expect(await fetchScanDrift('w1', 'p1')).toEqual({ status: 'unavailable' })
  })

  it('selects the preceding succeeded scan of the same project', () => {
    const list = [
      scan('scan-new', 26), scan('failed', 25, { status: 'failed' }),
      scan('other', 25, { projectId: 'p2' }), scan('scan-prev', 24), scan('scan-old', 22)
    ]
    expect(selectDriftScans(list, 'scan-new', 'p1')).toEqual({ kind: 'default' })
    expect(selectDriftScans(list, 'scan-prev', 'p1')).toEqual({ kind: 'pair', base: 'scan-old', head: 'scan-prev' })
    expect(selectDriftScans(list, 'scan-old', 'p1')).toEqual({ kind: 'no-previous' })
    expect(selectDriftScans(list, 'failed', 'p1')).toEqual({ kind: 'hidden' })
    expect(selectDriftScans([scans[0]!], 'scan-new', 'p1')).toEqual({ kind: 'insufficient' })
  })
})

describe('scan drift card', () => {
  it('renders the trend, signed deltas and all four diff sections', async () => {
    const w = await render()
    expect(w.get(tid('drift-trend')).text()).toBe('Improved')
    expect(w.get(tid('drift-trend')).classes()).toContain('is-good')
    const deltas = ['ruleBreaks', 'circularLinks', 'hotspots', 'qualityScore'].map(id => {
      const d = w.get(tid('drift-metric-' + id)).get(tid('drift-delta'))
      expect(d.element.tagName).toBe('BDI')
      expect(d.attributes('dir')).toBe('ltr')
      return [d.text(), ['is-good', 'is-bad', 'is-neutral'].find(c => d.classes().includes(c))]
    })
    expect(deltas).toEqual([['-2', 'is-good'], ['+1', 'is-bad'], ['0', 'is-neutral'], ['+6', 'is-good']])
    expect(w.get(tid('drift-newRuleBreaks')).text()).toContain('ui-no-db')
    expect(w.get(tid('drift-newRuleBreaks')).text()).toContain('src/db/client.ts')
    expect(w.get(tid('drift-resolvedRuleBreaks')).text()).toContain('domain-no-ui')
    expect(w.get(tid('drift-newCycles')).text()).toContain('src/a.ts')
    expect(w.get(tid('drift-resolvedCycles')).text()).toContain('src/d.ts')
    expect(w.findAll(tid('drift-scans') + ' time')).toHaveLength(2)
  })

  it('handles regression, missing quality scores, empty sections and unchanged scans', async () => {
    const regressed = fixture()
    regressed.trend = 'regressed'
    regressed.delta.qualityScore = -3.5
    regressed.resolvedCycles = []
    fetchMock.mockResolvedValueOnce(json(regressed))
    const w = await render()
    expect(w.get(tid('drift-trend')).classes()).toContain('is-bad')
    expect(w.get(tid('drift-metric-qualityScore')).get(tid('drift-delta')).text()).toBe('-3.5')
    expect(w.get(tid('drift-metric-qualityScore')).get(tid('drift-delta')).classes()).toContain('is-bad')
    expect(w.find(tid('drift-resolvedCycles')).exists()).toBe(false)

    const same = fixture()
    same.trend = 'unchanged'
    same.delta = { ...same.delta, ruleBreaks: 0, circularLinks: 0, hotspots: 0, qualityScore: null }
    same.head.qualityScore = null
    same.newRuleBreaks = []; same.resolvedRuleBreaks = []; same.newCycles = []; same.resolvedCycles = []
    same.head.scanId = 'scan-prev'
    fetchMock.mockResolvedValueOnce(json(same))
    await w.setProps({ scans: [...scans, scan('scan-old', 22)], scanId: 'scan-prev' })
    await flushPromises()
    expect(fetchMock.mock.calls.at(-1)![0]).toBe('/api/workspaces/w1/projects/p1/scans/compare?base=scan-old&head=scan-prev')
    expect(w.get(tid('drift-trend')).text()).toBe('Unchanged')
    expect(w.get(tid('drift-trend')).classes()).toContain('is-neutral')
    expect(w.get(tid('drift-metric-qualityScore')).get(tid('drift-delta')).text()).toBe('—')
    expect(w.get(tid('drift-no-changes')).text()).toBe('No rule break or cycle changes between these scans')
  })

  it('shows the insufficient-scans hint and hides on other failures', async () => {
    fetchMock.mockResolvedValueOnce(json({ success: false, code: 'INSUFFICIENT_SCANS' }, 409))
    const w = await render()
    expect(w.get(tid('drift-hint')).text()).toBe('Need at least 2 scans to compare')
    await w.setProps({ scans: [scans[0]!] })
    await flushPromises()
    expect(w.get(tid('drift-hint')).text()).toBe('Need at least 2 scans to compare')
    expect(fetchMock).toHaveBeenCalledTimes(1)

    fetchMock.mockResolvedValueOnce(json({}, 500))
    await w.setProps({ scans })
    await flushPromises()
    expect(w.find(tid('scan-drift')).exists()).toBe(false)
    expect(w.find(tid('drift-hint')).exists()).toBe(false)
  })

  it('ignores a stale response after the viewed scan changes', async () => {
    let resolve!: (r: Response) => void
    fetchMock.mockImplementationOnce(() => new Promise<Response>(r => { resolve = r }))
    const w = await render()
    await w.setProps({ scans: [scans[0]!] })
    resolve(json(fixture()))
    await flushPromises()
    expect(w.find(tid('scan-drift')).exists()).toBe(false)
    expect(w.find(tid('drift-hint')).exists()).toBe(true)
  })

  it('renders all 10 locales with complete translations and isolates Urdu paths', async () => {
    expect(Object.keys(scanDriftLocales).sort()).toEqual(WEB_LOCALES.map(l => l.tag).sort())
    const keys = Object.keys(scanDriftLocales.en).sort()
    for (const { tag } of WEB_LOCALES) {
      const messages = scanDriftLocales[tag] as Record<string, string>
      expect(Object.keys(messages).sort()).toEqual(keys)
      for (const key of keys) {
        expect(messages[key]!.trim()).not.toBe('')
        expect(messages[key]).not.toMatch(/structura/i)
      }
      const w = await render(tag)
      expect(w.get('h2').text()).toBe(messages.title)
      expect(w.get(tid('drift-trend')).text()).toBe(messages.improved)
      if (tag === 'ur') {
        expect(w.get(tid('scan-drift')).attributes('dir')).toBe('rtl')
        for (const text of ['ui-no-db', 'src/ui/page.ts', 'src/a.ts', '-2']) {
          const found = w.findAll('bdi[dir="ltr"]').filter(b => b.text() === text)
          expect(found.length).toBeGreaterThan(0)
        }
      }
      w.unmount()
      wrapper = null
    }
  })
})
