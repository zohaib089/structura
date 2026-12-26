import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import ProjectsHomePanel from '../../src/components/dashboard/ProjectsHomePanel.vue'
import { fetchWorkspaceHealth, type ProjectHealth, type WorkspaceHealth } from '../../src/api/workspace-health'
import type { Project } from '../../src/services/workspaces'
import { workspaceHealthMessages } from '../../src/services/workspace-health-messages'
import { WEB_LOCALES, type WebLocale } from '../../src/services/locale'

const auth = vi.hoisted(() => ({ signedIn: true }))
vi.mock('../../src/services/auth', async () => {
  const actual = await vi.importActual<typeof import('../../src/services/auth')>('../../src/services/auth')
  return { ...actual, getCurrentSession: () => auth.signedIn ? { token: 'session-token', user: { fullName: 'Test User' } } : null }
})
vi.mock('../../src/api/scans', async () => {
  const actual = await vi.importActual<typeof import('../../src/api/scans')>('../../src/api/scans')
  return { ...actual, listScans: vi.fn(async () => []) }
})

const at = '2026-12-25T12:30:00.000Z'
function entry(projectId: string, extra: Partial<ProjectHealth> = {}): ProjectHealth {
  return {
    projectId, projectName: projectId, latestScanId: 'scan-' + projectId, latestScanAt: at,
    scanCount: 2, ruleBreaks: 0, circularLinks: 0, hotspots: 0, qualityScore: 96, healthStatus: 'healthy', ...extra
  }
}
function fixture(): WorkspaceHealth {
  return {
    totals: {
      totalProjects: 4, projectsWithScans: 3, totalScans: 6, latestScanAt: at,
      totalRuleBreaks: 7, totalCircularLinks: 3, totalHotspots: 5, averageQualityScore: 72.5
    },
    projects: [
      entry('critical', { ruleBreaks: 7, circularLinks: 1, hotspots: 2, qualityScore: 41, healthStatus: 'critical' }),
      entry('attention', { circularLinks: 2, hotspots: 3, qualityScore: 80.5, healthStatus: 'attention' }),
      entry('healthy'),
      entry('unscanned', { latestScanId: null, latestScanAt: null, scanCount: 0, qualityScore: null, healthStatus: 'unscanned' })
    ]
  }
}
const projects: Project[] = fixture().projects.map(h => ({
  id: h.projectId, name: h.projectName, description: '', created_at: at, updated_at: at,
  scanCount: h.scanCount, latestScanId: h.latestScanId, latestScanAt: h.latestScanAt
}))
const tid = (id: string) => '[data-testid="' + id + '"]'
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const ok = (health = fixture()) => json({ success: true, ...health })
const fetchMock = vi.fn()
let wrapper: VueWrapper | null = null

beforeEach(() => {
  auth.signedIn = true
  fetchMock.mockReset()
  fetchMock.mockImplementation(async () => ok())
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  vi.unstubAllGlobals()
})

async function render(locale: WebLocale = 'en') {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }] })
  await router.push('/' + locale + '/w/ws-1')
  await router.isReady()
  const w = mount(ProjectsHomePanel, {
    props: {
      locale, workspaceId: 'ws-1', workspaceName: 'Acme', workspaceRole: 'owner',
      projects, loading: false, error: '', canCreate: true, search: '',
      projectName: '', projectDescription: '', submitting: false
    },
    global: { plugins: [router, createPinia()] }
  })
  wrapper = w
  await flushPromises()
  return w
}
function card(w: VueWrapper, id: string) {
  const found = w.findAll(tid('project-card')).find(c => c.get('.dash-card__name').text() === id)
  if (!found) throw new Error('Missing card ' + id)
  return found
}
const metrics = (w: VueWrapper, id: string) =>
  ['project-rule-breaks', 'project-circular-links', 'project-hotspots'].map(key => card(w, id).get(tid(key)).text())

describe('workspace health API client', () => {
  it('requests the encoded workspace endpoint with the session token', async () => {
    const controller = new AbortController()
    const result = await fetchWorkspaceHealth('ws/1', controller.signal)
    expect(fetchMock).toHaveBeenCalledWith('/api/workspaces/ws%2F1/health', {
      method: 'GET', headers: { Authorization: 'Bearer session-token' }, signal: controller.signal
    })
    expect(result).toEqual({ ok: true, health: fixture() })
  })

  it('does not request health when signed out', async () => {
    auth.signedIn = false
    expect(await fetchWorkspaceHealth('ws-1')).toEqual({ ok: false, reason: 'signed-out' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('reports empty, unauthorized, failed and malformed responses', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }))
    expect(await fetchWorkspaceHealth('ws-1')).toEqual({ ok: false, reason: 'empty' })
    fetchMock.mockResolvedValueOnce(json({ success: true, projects: [] }))
    expect(await fetchWorkspaceHealth('ws-1')).toEqual({ ok: false, reason: 'empty' })
    fetchMock.mockResolvedValueOnce(json({}, 401))
    expect(await fetchWorkspaceHealth('ws-1')).toEqual({ ok: false, reason: 'signed-out' })
    fetchMock.mockResolvedValueOnce(json({}, 500))
    expect(await fetchWorkspaceHealth('ws-1')).toEqual({ ok: false, reason: 'failed' })
    const bad = fixture() as unknown as { projects: Array<Record<string, unknown>> }
    bad.projects[0]!.healthStatus = 'unknown'
    fetchMock.mockResolvedValueOnce(json({ success: true, ...bad }))
    expect(await fetchWorkspaceHealth('ws-1')).toEqual({ ok: false, reason: 'failed' })
    fetchMock.mockResolvedValueOnce(new Response('not json', { status: 200 }))
    expect(await fetchWorkspaceHealth('ws-1')).toEqual({ ok: false, reason: 'failed' })
    fetchMock.mockRejectedValueOnce(new Error('offline'))
    expect(await fetchWorkspaceHealth('ws-1')).toEqual({ ok: false, reason: 'failed' })
  })
})

describe('workspace health cards', () => {
  it('renders server totals and maps each project to its own metrics and status', async () => {
    const w = await render()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(w.get(tid('health-total-projects')).text()).toBe('4')
    expect(w.get(tid('health-projects-with-scans')).text()).toBe('3')
    expect(w.get(tid('health-total-scans')).text()).toBe('6')
    expect(w.get(tid('health-total-rule-breaks')).text()).toBe('7')
    expect(w.get(tid('health-total-circular-links')).text()).toBe('3')
    expect(w.get(tid('health-total-hotspots')).text()).toBe('5')
    expect(w.get(tid('health-average-quality')).text()).toBe('72.5/100')

    expect(metrics(w, 'critical')).toEqual(['7', '1', '2'])
    expect(metrics(w, 'attention')).toEqual(['0', '2', '3'])
    expect(metrics(w, 'healthy')).toEqual(['0', '0', '0'])
    expect(metrics(w, 'unscanned')).toEqual(['—', '—', '—'])
    const expected = [
      ['critical', 'is-critical', 'Critical', '41/100'],
      ['attention', 'is-attention', 'Needs attention', '80.5/100'],
      ['healthy', 'is-healthy', 'Healthy', '96/100'],
      ['unscanned', 'is-none', 'Unscanned', null]
    ] as const
    for (const [id, cls, label, score] of expected) {
      const pill = card(w, id).get(tid('project-health-status'))
      expect(pill.classes()).toContain(cls)
      expect(pill.text()).toBe(label)
      const quality = card(w, id).find(tid('project-quality-score'))
      if (score === null) expect(quality.exists()).toBe(false)
      else expect(quality.text()).toContain(score)
    }
    expect(card(w, 'critical').get(tid('project-rule-breaks')).element.parentElement?.classList.contains('is-bad')).toBe(true)
    expect(card(w, 'attention').get(tid('project-circular-links')).element.parentElement?.classList.contains('is-warn')).toBe(true)
  })

  it('shows zero quality scores and omits unavailable ones', async () => {
    const data = fixture()
    data.totals.averageQualityScore = 0
    data.projects[0]!.qualityScore = 0
    data.projects[1]!.qualityScore = null
    fetchMock.mockImplementationOnce(async () => ok(data))
    const w = await render()
    expect(w.get(tid('health-average-quality')).text()).toBe('0/100')
    expect(card(w, 'critical').get(tid('project-quality-score')).text()).toContain('0/100')
    expect(card(w, 'attention').find(tid('project-quality-score')).exists()).toBe(false)

    data.totals.averageQualityScore = null
    fetchMock.mockImplementationOnce(async () => ok(data))
    await w.setProps({ workspaceId: 'ws-2' })
    await flushPromises()
    expect(w.find(tid('workspace-health-metrics')).exists()).toBe(true)
    expect(w.find(tid('health-average-quality')).exists()).toBe(false)
  })

  it.each(['failure', 'empty', 'unscanned'] as const)('falls back to project aggregates on %s health', async kind => {
    fetchMock.mockImplementation(async () => {
      if (kind === 'failure') return json({ success: false }, 503)
      if (kind === 'empty') return json({ success: true, projects: [] })
      const data = fixture()
      data.totals.projectsWithScans = 0
      data.projects = data.projects.map(p => ({ ...p, latestScanId: null, latestScanAt: null, qualityScore: null, healthStatus: 'unscanned' as const }))
      return ok(data)
    })
    const w = await render()
    expect(w.find(tid('workspace-health-metrics')).exists()).toBe(false)
    expect(w.get(tid('health-total-projects')).text()).toBe('4')
    expect(w.get(tid('health-total-scans')).text()).toBe('6')
    expect(w.findAll(tid('project-card'))).toHaveLength(4)
    expect(metrics(w, 'critical')).toEqual(['—', '—', '—'])
  })

  it('renders projects while health is pending and ignores stale workspace responses', async () => {
    let resolveOld!: (response: Response) => void
    fetchMock.mockImplementationOnce(() => new Promise<Response>(resolve => { resolveOld = resolve }))
    const w = await render()
    expect(w.findAll(tid('project-card'))).toHaveLength(4)
    expect(w.find(tid('workspace-health-metrics')).exists()).toBe(false)

    fetchMock.mockImplementationOnce(async () => json({ success: false }, 500))
    await w.setProps({ workspaceId: 'ws-2' })
    await flushPromises()
    expect(fetchMock).toHaveBeenLastCalledWith('/api/workspaces/ws-2/health', expect.anything())
    resolveOld(ok())
    await flushPromises()
    expect(w.find(tid('workspace-health-metrics')).exists()).toBe(false)

    await w.setProps({ workspaceId: 'ws-1' })
    await flushPromises()
    expect(w.get(tid('health-total-rule-breaks')).text()).toBe('7')

    const updated = fixture()
    updated.totals.totalRuleBreaks = 9
    fetchMock.mockImplementationOnce(async () => ok(updated))
    await w.setProps({ projects: projects.map(p => p.id === 'critical' ? { ...p, scanCount: 3 } : p) })
    await flushPromises()
    expect(w.get(tid('health-total-rule-breaks')).text()).toBe('9')
  })

  it.each(WEB_LOCALES.map(locale => locale.tag as WebLocale))('%s renders localized health metrics and statuses', async locale => {
    const w = await render(locale)
    const m = workspaceHealthMessages(locale)
    const en = workspaceHealthMessages('en')
    for (const key of ['ruleBreaks', 'circularLinks', 'hotspots', 'averageQuality', 'qualityScore', 'healthy', 'attention', 'critical', 'unscanned'] as const) {
      expect(m[key].trim()).not.toBe('')
      if (locale !== 'en') expect(m[key]).not.toBe(en[key])
      expect(w.text()).toContain(m[key])
    }
    for (const status of ['healthy', 'attention', 'critical', 'unscanned'] as const) {
      expect(card(w, status).get(tid('project-health-status')).text()).toBe(m[status])
    }
    if (locale === 'ur') {
      for (const id of ['health-total-rule-breaks', 'health-total-circular-links', 'health-total-hotspots', 'health-average-quality']) {
        expect(w.get(tid(id)).get('bdi').attributes('dir')).toBe('ltr')
      }
      expect(w.get(tid('health-latest-scan')).get('bdi').attributes('dir')).toBe('auto')
      expect(card(w, 'critical').get(tid('project-quality-score')).get('bdi').attributes('dir')).toBe('ltr')
      expect(card(w, 'critical').get(tid('project-rule-breaks')).get('bdi').attributes('dir')).toBe('ltr')
    }
  })
})
