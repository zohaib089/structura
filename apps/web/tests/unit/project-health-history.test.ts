import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchProjectHealthHistory, type ProjectHealthHistory } from '../../src/api/workspace-health'
import ProjectHealthHistoryCard from '../../src/components/dashboard/report/ProjectHealthHistoryCard.vue'
import { projectHealthHistoryLocales } from '../../src/services/project-health-history-messages'
import { workspaceHealthMessages } from '../../src/services/workspace-health-messages'
import { WEB_LOCALES, type WebLocale } from '../../src/services/locale'

const auth = vi.hoisted(() => ({ signedIn: true }))
vi.mock('../../src/services/auth', async () => {
  const actual = await vi.importActual<typeof import('../../src/services/auth')>('../../src/services/auth')
  return { ...actual, getCurrentSession: () => auth.signedIn ? { token: 'session-token' } : null }
})

function fixture(): ProjectHealthHistory {
  return {
    success: true,
    projectId: 'p1',
    direction: 'improving',
    points: [
      { scanId: 's1', createdAt: '2026-12-24T10:00:00.000Z', branch: 'main', commitSha: null, ruleBreaks: 3, circularLinks: 2, hotspots: 1, qualityScore: 60, healthStatus: 'critical' },
      { scanId: 's2', createdAt: '2026-12-25T10:00:00.000Z', branch: 'feature/health', commitSha: null, ruleBreaks: 0, circularLinks: 1, hotspots: 1, qualityScore: 75, healthStatus: 'attention' },
      { scanId: 's3', createdAt: '2026-12-26T10:00:00.000Z', branch: null, commitSha: null, ruleBreaks: 0, circularLinks: 0, hotspots: 0, qualityScore: 100, healthStatus: 'healthy' }
    ]
  }
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const fetchMock = vi.fn()
let wrapper: VueWrapper | null = null
const tid = (id: string) => `[data-testid="${id}"]`

beforeEach(() => {
  auth.signedIn = true
  fetchMock.mockReset()
  fetchMock.mockImplementation(async () => json(fixture()))
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  vi.unstubAllGlobals()
})

async function render(locale: WebLocale = 'en', body: unknown = fixture(), status = 200) {
  fetchMock.mockImplementation(async () => json(body, status))
  wrapper = mount(ProjectHealthHistoryCard, { props: { locale, workspaceId: 'w1', projectId: 'p1' } })
  await flushPromises()
  return wrapper
}

describe('project health history API client', () => {
  it('requests authenticated health history with a default or explicit limit', async () => {
    const controller = new AbortController()
    expect(await fetchProjectHealthHistory('w/1', 'p 1', { signal: controller.signal })).toEqual(fixture())
    expect(fetchMock).toHaveBeenLastCalledWith('/api/workspaces/w%2F1/projects/p%201/health-history?limit=10', {
      method: 'GET', headers: { Authorization: 'Bearer session-token' }, signal: controller.signal
    })
    await fetchProjectHealthHistory('w1', 'p1', { limit: 30 })
    expect(fetchMock.mock.calls[1]![0]).toBe('/api/workspaces/w1/projects/p1/health-history?limit=30')
    expect(await fetchProjectHealthHistory('w1', 'p1', { limit: 31 })).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('returns null for errors, malformed responses and signed-out users', async () => {
    for (const response of [
      json({}, 401), json({}, 404), json({}, 503), new Response(null, { status: 204 }),
      new Response('not json', { status: 200 }), json({ success: true }),
      json({ ...fixture(), direction: 'unknown' }),
      json({ ...fixture(), points: [{ ...fixture().points[0], qualityScore: 101 }] })
    ]) {
      fetchMock.mockResolvedValueOnce(response)
      expect(await fetchProjectHealthHistory('w1', 'p1')).toBeNull()
    }
    fetchMock.mockRejectedValueOnce(new Error('offline'))
    expect(await fetchProjectHealthHistory('w1', 'p1')).toBeNull()
    auth.signedIn = false
    fetchMock.mockClear()
    expect(await fetchProjectHealthHistory('w1', 'p1')).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('project health history card', () => {
  it('renders a 0–100 quality sparkline, rule-break trend and chronological rows', async () => {
    const body = fixture()
    body.points.reverse()
    const w = await render('en', body)
    expect(w.get('h2').text()).toBe('Health trend over time')
    expect(w.get(tid('health-history-direction')).text()).toBe('Improving')
    const dots = w.findAll(tid('health-history-dot'))
    expect(dots).toHaveLength(3)
    expect(dots[0]!.attributes('d')).toContain(' 47.2 ')
    expect(dots[2]!.attributes('d')).toContain(' 12 ')
    expect(w.get(tid('health-history-line')).attributes('d')).toMatch(/^M /)
    expect(w.find(tid('health-history-area')).exists()).toBe(true)
    expect(w.findAll(tid('health-history-rule-bar'))).toHaveLength(1)
    expect(w.findAll(tid('health-history-rule-zero'))).toHaveLength(2)
    const rows = w.findAll(tid('health-history-row'))
    expect(rows.map(r => r.get('time').attributes('datetime'))).toEqual([
      '2026-12-24T10:00:00.000Z', '2026-12-25T10:00:00.000Z', '2026-12-26T10:00:00.000Z'
    ])
    expect(rows.map(r => r.get(tid('health-history-status')).text())).toEqual(['Critical', 'Needs attention', 'Healthy'])
    expect(rows[2]!.text()).toContain('100/100')
    expect(rows[2]!.findAll('td')[1]!.text()).toBe('—')
    expect(w.find(tid('health-history-hint')).exists()).toBe(false)
  })

  it('leaves gaps for missing quality scores and supports every direction and status', async () => {
    const body = fixture()
    body.points[1]!.qualityScore = null
    body.points[1]!.healthStatus = 'unscanned'
    for (const direction of ['improving', 'worsening', 'stable'] as const) {
      wrapper?.unmount()
      wrapper = null
      const w = await render('en', { ...body, direction })
      expect(w.get(tid('health-history-direction')).text()).toBe(projectHealthHistoryLocales.en[direction])
      expect(w.findAll(tid('health-history-dot'))).toHaveLength(2)
      expect(w.findAll(tid('health-history-line'))).toHaveLength(0)
      expect(w.findAll(tid('health-history-status'))[1]!.text()).toBe('Unscanned')
    }
  })

  it('shows the insufficient-data hint for empty and single-scan history', async () => {
    const single = await render('ur', { ...fixture(), direction: 'insufficient_data', points: [fixture().points[0]] })
    expect(single.get(tid('health-history-hint')).text()).toBe(projectHealthHistoryLocales.ur.hint)
    expect(single.findAll(tid('health-history-row'))).toHaveLength(1)
    expect(single.findAll(tid('health-history-dot'))).toHaveLength(1)
    expect(single.get(tid('project-health-history')).attributes('dir')).toBe('rtl')
    const row = single.get(tid('health-history-row'))
    expect(row.get('time bdi').attributes('dir')).toBe('auto')
    expect(row.findAll('td bdi[dir="ltr"]').map(b => b.text())).toEqual(['main', '60/100', '3', '2', '1'])
    single.unmount()
    wrapper = null
    const empty = await render('en', { ...fixture(), direction: 'insufficient_data', points: [] })
    expect(empty.get(tid('health-history-hint')).text()).toBe('Run at least 2 scans to track health trends over time')
    expect(empty.get(tid('health-history-direction')).text()).toBe('Needs 2+ scans')
    expect(empty.find('svg').exists()).toBe(false)
  })

  it('hides silently on failure and ignores stale responses after switching projects', async () => {
    const failed = await render('en', {}, 503)
    expect(failed.find(tid('project-health-history')).exists()).toBe(false)
    let resolveOld!: (r: Response) => void
    fetchMock.mockImplementationOnce(() => new Promise<Response>(resolve => { resolveOld = resolve }))
    await failed.setProps({ projectId: 'p2' })
    fetchMock.mockImplementationOnce(async () => json({ ...fixture(), projectId: 'p3', direction: 'stable' }))
    await failed.setProps({ projectId: 'p3' })
    await flushPromises()
    resolveOld(json({ ...fixture(), projectId: 'p2', direction: 'worsening' }))
    await flushPromises()
    expect(failed.get(tid('health-history-direction')).text()).toBe('Stable')
  })

  it('provides complete translations in all ten locales', async () => {
    const locales = ['en', 'pt', 'it', 'fr', 'nl', 'es', 'ja', 'zh-Hans', 'hi', 'ur']
    expect(Object.keys(projectHealthHistoryLocales).sort()).toEqual([...locales].sort())
    expect(WEB_LOCALES.map(l => l.tag).sort()).toEqual([...locales].sort())
    const keys = Object.keys(projectHealthHistoryLocales.en).sort()
    for (const locale of locales as WebLocale[]) {
      const messages = projectHealthHistoryLocales[locale]
      expect(Object.keys(messages).sort()).toEqual(keys)
      for (const value of Object.values(messages)) {
        expect(value.trim().length).toBeGreaterThan(0)
        expect(value).not.toMatch(/Structura/i)
      }
      if (locale !== 'en') expect(messages.title).not.toBe(projectHealthHistoryLocales.en.title)
      wrapper?.unmount()
      wrapper = null
      const w = await render(locale)
      expect(w.get('h2').text()).toBe(messages.title)
      expect(w.findAll('th').map(th => th.text())).toContain(workspaceHealthMessages(locale).qualityScore)
    }
  })
})
