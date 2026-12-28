import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import WorkspaceHealthStrip from '../../src/components/dashboard/WorkspaceHealthStrip.vue'
import ProjectHealthHistoryCard from '../../src/components/dashboard/report/ProjectHealthHistoryCard.vue'
import HealthExportMenu from '../../src/components/dashboard/HealthExportMenu.vue'
import {
  downloadProjectHealthExport,
  downloadWorkspaceHealthExport,
  fallbackProjectHealthFilename,
  fallbackWorkspaceHealthFilename,
  normalizeHealthExportLimit,
  projectHealthExportUrl,
  workspaceHealthExportUrl
} from '../../src/api/health-export'
import { healthExportMessagesByLocale } from '../../src/services/health-export-messages'
import type { Project } from '../../src/services/workspaces'

vi.mock('../../src/services/auth', () => ({ getCurrentSession: () => ({ token: 'tok' }) }))

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

function stubDownloadDom() {
  vi.useFakeTimers()
  const revoke = vi.fn()
  vi.stubGlobal('URL', Object.assign(globalThis.URL, { createObjectURL: () => 'blob:h', revokeObjectURL: revoke }))
  const link = { click: vi.fn(), remove: vi.fn(), style: {} as Record<string, string>, download: '' } as unknown as HTMLAnchorElement
  vi.stubGlobal('document', { createElement: () => link, body: { appendChild: vi.fn() } })
  return { link, revoke }
}

describe('health export API helpers', () => {
  it('builds workspace and project export URLs with format and clamped limit', () => {
    expect(workspaceHealthExportUrl('w 1', 'csv')).toBe('/api/workspaces/w%201/health/export?format=csv')
    expect(workspaceHealthExportUrl('w1', 'json')).toBe('/api/workspaces/w1/health/export?format=json')
    expect(projectHealthExportUrl('w1', 'p/1', 'json')).toBe('/api/workspaces/w1/projects/p%2F1/health/export?format=json')
    expect(projectHealthExportUrl('w1', 'p1', 'csv', 10)).toBe('/api/workspaces/w1/projects/p1/health/export?format=csv&limit=10')
    expect(projectHealthExportUrl('w1', 'p1', 'csv', 99)).toContain('limit=30')
    expect(projectHealthExportUrl('w1', 'p1', 'csv', 0)).toContain('limit=1')
    expect(normalizeHealthExportLimit(undefined)).toBe(30)
    expect(normalizeHealthExportLimit(Number.NaN)).toBe(30)
    expect(fallbackWorkspaceHealthFilename('json')).toBe('atlasmith-workspace-health.json')
    expect(fallbackProjectHealthFilename('csv')).toBe('atlasmith-project-health-history.csv')
  })

  it('downloads workspace health with auth and the Content-Disposition filename', async () => {
    const { link, revoke } = stubDownloadDom()
    const fetchMock = vi.fn(async () => new Response('a,b', {
      status: 200,
      headers: { 'content-disposition': 'attachment; filename="atlasmith-workspace-health.csv"' }
    }))
    vi.stubGlobal('fetch', fetchMock)
    expect(await downloadWorkspaceHealthExport('w1', 'csv')).toBe('atlasmith-workspace-health.csv')
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/workspaces/w1/health/export?format=csv')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok')
    expect(link.download).toBe('atlasmith-workspace-health.csv')
    expect(link.click).toHaveBeenCalled()
    vi.runAllTimers()
    expect(revoke).toHaveBeenCalledWith('blob:h')
    vi.useRealTimers()
  })

  it('uses filename* and falls back when the header is missing', async () => {
    const { link } = stubDownloadDom()
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', {
      status: 200,
      headers: { 'content-disposition': "attachment; filename*=UTF-8''atlasmith-caf%C3%A9-health-history.json" }
    })))
    expect(await downloadProjectHealthExport('w1', 'p1', 'json', 10)).toBe('atlasmith-café-health-history.json')
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })))
    expect(await downloadProjectHealthExport('w1', 'p1', 'csv', 10)).toBe('atlasmith-project-health-history.csv')
    expect(link.download).toBe('atlasmith-project-health-history.csv')
    vi.useRealTimers()
  })

  it('throws the server message and status on failure', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ message: 'Workspace not found.' }), { status: 404 })))
    await expect(downloadWorkspaceHealthExport('w1', 'csv')).rejects.toMatchObject({ message: 'Workspace not found.', status: 404 })
    vi.stubGlobal('fetch', vi.fn(async () => new Response('bad', { status: 500 })))
    await expect(downloadProjectHealthExport('w1', 'p1', 'csv')).rejects.toThrow('status 500')
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline') }))
    await expect(downloadWorkspaceHealthExport('w1', 'json')).rejects.toMatchObject({ status: 0 })
  })

  it('has the same non-empty keys in all 10 locales and no old brand', () => {
    const locales = Object.keys(healthExportMessagesByLocale)
    expect(locales.sort()).toEqual(['en', 'es', 'fr', 'hi', 'it', 'ja', 'nl', 'pt', 'ur', 'zh-Hans'])
    const keys = Object.keys(healthExportMessagesByLocale.en).sort()
    for (const l of locales) {
      const m = healthExportMessagesByLocale[l as keyof typeof healthExportMessagesByLocale]
      expect(Object.keys(m).sort()).toEqual(keys)
      for (const v of Object.values(m)) expect(v.trim().length).toBeGreaterThan(0)
      expect(JSON.stringify(m)).not.toMatch(/\bstructura/i)
    }
  })
})

const tid = (id: string) => '[data-testid="' + id + '"]'

describe('HealthExportMenu', () => {
  it('opens with keyboard semantics, downloads the chosen format, and closes on Escape', async () => {
    const download = vi.fn(async () => 'file.csv')
    const wrapper = mount(HealthExportMenu, { props: { locale: 'en', scope: 'workspace', download }, attachTo: document.body })
    const trigger = wrapper.get(tid('health-export-workspace-trigger'))
    expect(trigger.attributes('aria-haspopup')).toBe('menu')
    expect(trigger.attributes('aria-expanded')).toBe('false')
    await trigger.trigger('click')
    expect(trigger.attributes('aria-expanded')).toBe('true')
    expect(wrapper.get(tid('health-export-workspace-menu')).attributes('role')).toBe('menu')
    await wrapper.get(tid('health-export-workspace-menu')).trigger('keydown', { key: 'Escape' })
    expect(wrapper.find(tid('health-export-workspace-menu')).exists()).toBe(false)
    await trigger.trigger('keydown', { key: 'ArrowDown' })
    await flushPromises()
    await wrapper.get(tid('health-export-workspace-json')).trigger('click')
    await flushPromises()
    expect(download).toHaveBeenCalledWith('json')
    expect(wrapper.find(tid('health-export-workspace-menu')).exists()).toBe(false)
    wrapper.unmount()
  })

  it('shows a loading state while downloading and inline error on failure', async () => {
    let reject!: (e: Error) => void
    const download = vi.fn(() => new Promise((_res, rej) => { reject = rej }))
    const wrapper = mount(HealthExportMenu, { props: { locale: 'en', scope: 'project', download } })
    await wrapper.get(tid('health-export-project-trigger')).trigger('click')
    await wrapper.get(tid('health-export-project-csv')).trigger('click')
    expect(wrapper.get(tid('health-export-project-trigger')).attributes('aria-busy')).toBe('true')
    expect(wrapper.get(tid('health-export-project-trigger')).text()).toContain('Preparing download')
    reject(new Error('nope'))
    await flushPromises()
    expect(wrapper.get(tid('health-export-project-error')).text()).toBe(healthExportMessagesByLocale.en.projectError)
    expect(wrapper.get(tid('health-export-project-trigger')).attributes('disabled')).toBeUndefined()
  })

  it('is disabled with a reason when there is nothing to export', () => {
    const wrapper = mount(HealthExportMenu, {
      props: { locale: 'ur', scope: 'project', download: vi.fn(), disabled: true, disabledReason: 'none' }
    })
    const trigger = wrapper.get(tid('health-export-project-trigger'))
    expect(trigger.attributes('disabled')).toBeDefined()
    expect(trigger.attributes('title')).toBe('none')
    expect(wrapper.attributes('dir')).toBe('rtl')
  })
})

const project = (id: string): Project => ({
  id, name: id, description: '', created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z',
  scanCount: 1, latestScanId: 's1', latestScanAt: '2026-12-22T10:00:00.000Z'
})

async function router() {
  const r = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }] })
  await r.push('/en/w/ws-1')
  await r.isReady()
  return r
}

describe('workspace health strip export', () => {
  it('exports CSV from the strip and disables export for an empty workspace', async () => {
    const fetchMock = vi.fn(async () => new Response('x', { status: 200, headers: { 'content-disposition': 'attachment; filename="atlasmith-workspace-health.csv"' } }))
    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('URL', Object.assign(globalThis.URL, { createObjectURL: () => 'blob:h', revokeObjectURL: vi.fn() }))
    const wrapper = mount(WorkspaceHealthStrip, {
      props: { locale: 'en', workspaceId: 'ws-1', projects: [project('a')] },
      global: { plugins: [await router()] }
    })
    await wrapper.get(tid('health-export-workspace-trigger')).trigger('click')
    await wrapper.get(tid('health-export-workspace-csv')).trigger('click')
    await flushPromises()
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toBe('/api/workspaces/ws-1/health/export?format=csv')
    await wrapper.setProps({ projects: [] })
    expect(wrapper.get(tid('health-export-workspace-trigger')).attributes('disabled')).toBeDefined()
  })
})

describe('project health history export', () => {
  const point = (id: string, day: number) => ({
    scanId: id, createdAt: `2026-12-${day}T10:00:00.000Z`, branch: 'main', commitSha: null,
    ruleBreaks: 1, circularLinks: 0, hotspots: 0, qualityScore: 80, healthStatus: 'attention'
  })

  it('exports JSON with the trend window limit and disables export with no snapshots', async () => {
    let points: unknown[] = [point('s1', 20), point('s2', 21)]
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/health-history')) {
        return new Response(JSON.stringify({ success: true, projectId: 'p1', points, direction: points.length > 1 ? 'stable' : 'insufficient_data' }), { status: 200 })
      }
      return new Response('{}', { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('URL', Object.assign(globalThis.URL, { createObjectURL: () => 'blob:h', revokeObjectURL: vi.fn() }))
    const wrapper = mount(ProjectHealthHistoryCard, { props: { locale: 'en', workspaceId: 'w1', projectId: 'p1' } })
    await flushPromises()
    await wrapper.get(tid('health-export-project-trigger')).trigger('click')
    await wrapper.get(tid('health-export-project-json')).trigger('click')
    await flushPromises()
    const urls = fetchMock.mock.calls.map(c => c[0] as string)
    expect(urls).toContain('/api/workspaces/w1/projects/p1/health/export?format=json&limit=10')

    points = []
    await wrapper.setProps({ refreshKey: 'again' })
    await flushPromises()
    expect(wrapper.find(tid('health-export-project')).exists()).toBe(false)
  })

  it('hides the card and its export when history is unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })))
    const wrapper = mount(ProjectHealthHistoryCard, { props: { locale: 'en', workspaceId: 'w1', projectId: 'p1' } })
    await flushPromises()
    expect(wrapper.find(tid('project-health-history')).exists()).toBe(false)
    expect(wrapper.find(tid('health-export-project')).exists()).toBe(false)
  })
})
