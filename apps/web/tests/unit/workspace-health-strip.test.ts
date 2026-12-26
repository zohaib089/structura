import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import ProjectsHomePanel from '../../src/components/dashboard/ProjectsHomePanel.vue'
import WorkspaceHealthStrip from '../../src/components/dashboard/WorkspaceHealthStrip.vue'
import type { Project } from '../../src/services/workspaces'
import { workspaceHealthMessages } from '../../src/services/workspace-health-messages'
import { WEB_LOCALES, type WebLocale } from '../../src/services/locale'
import { listScans } from '../../src/api/scans'

vi.mock('../../src/api/scans', async () => {
  const actual = await vi.importActual<typeof import('../../src/api/scans')>('../../src/api/scans')
  return { ...actual, listScans: vi.fn(async () => []) }
})

const locales = WEB_LOCALES.map(locale => locale.tag as WebLocale)
const project = (id: string, extra: Partial<Project> = {}): Project => ({
  id, name: id, description: '', created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z',
  scanCount: 0, latestScanId: null, latestScanAt: null, ...extra
})
const projects = [
  project('Alpha', { scanCount: 4, latestScanId: 's1', latestScanAt: '2026-12-22T10:00:00.000Z' }),
  project('Beta'),
  project('Gamma', { scanCount: 3, latestScanId: 's2', latestScanAt: '2026-12-25T12:30:00.000Z' }),
  project('Delta', { scanCount: 0, latestScanId: 's3', latestScanAt: 'invalid' })
]
const tid = (id: string) => '[data-testid="' + id + '"]'

async function router() {
  const r = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }] })
  await r.push('/en/w/ws-1')
  await r.isReady()
  return r
}
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks() })

describe('workspace health summary', () => {
  it('aggregates all workspace projects above the grid without extra requests', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const wrapper = mount(ProjectsHomePanel, {
      props: {
        locale: 'en', workspaceId: 'ws-1', workspaceName: 'Acme', workspaceRole: 'owner',
        projects, loading: false, error: '', canCreate: true, search: 'Alpha',
        projectName: '', projectDescription: '', submitting: false
      },
      global: { plugins: [await router(), createPinia()] }
    })
    await flushPromises()
    expect(wrapper.get(tid('health-total-projects')).text()).toBe('4')
    expect(wrapper.get(tid('health-projects-with-scans')).text()).toBe('3')
    expect(wrapper.get(tid('health-total-scans')).text()).toBe('7')
    expect(wrapper.get(tid('health-latest-scan')).get('time').attributes('datetime')).toBe('2026-12-25T12:30:00.000Z')
    expect(wrapper.get(tid('health-rules-link')).attributes('href')).toBe('/en/w/ws-1/rules')
    expect(wrapper.get(tid('health-scans-link')).attributes('href')).toBe('/en/w/ws-1/scans')
    expect(wrapper.findAll(tid('project-card'))).toHaveLength(1)
    const strip = wrapper.get(tid('workspace-health')).element
    const grid = wrapper.get(tid('projects-grid')).element
    expect(strip.compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(listScans).toHaveBeenCalledTimes(1)

    await wrapper.setProps({ loading: true })
    expect(wrapper.find(tid('workspace-health')).exists()).toBe(false)
    await wrapper.setProps({ loading: false, error: 'Failed' })
    expect(wrapper.find(tid('workspace-health')).exists()).toBe(false)
    await wrapper.setProps({ error: '', projects: [] })
    expect(wrapper.get(tid('health-total-projects')).text()).toBe('0')
    expect(wrapper.get(tid('health-total-scans')).text()).toBe('0')
    expect(wrapper.get(tid('health-latest-scan')).text()).toBe('No scans yet')
    wrapper.unmount()
  })

  it('does not invent a scan total when a legacy project omits its count', async () => {
    const legacy = project('Legacy', { latestScanId: 'old' })
    delete legacy.scanCount
    const wrapper = mount(WorkspaceHealthStrip, {
      props: { locale: 'en', workspaceId: 'ws-1', projects: [legacy] },
      global: { plugins: [await router()] }
    })
    expect(wrapper.get(tid('health-projects-with-scans')).text()).toBe('1')
    expect(wrapper.get(tid('health-total-scans')).text()).toBe('—')
    expect(wrapper.get(tid('health-latest-scan')).text()).toBe('—')
    wrapper.unmount()
  })

  it.each(locales)('%s provides complete localized summary labels', async locale => {
    const m = workspaceHealthMessages(locale)
    const en = workspaceHealthMessages('en')
    expect(Object.keys(m).sort()).toEqual(Object.keys(en).sort())
    for (const key of Object.keys(en) as Array<keyof typeof en>) {
      expect(m[key].trim()).not.toBe('')
      expect(m[key]).not.toMatch(/Structura/i)
      if (locale !== 'en') expect(m[key]).not.toBe(en[key])
    }
    const wrapper = mount(WorkspaceHealthStrip, {
      props: { locale, workspaceId: 'ws-1', projects: [project('Empty')] },
      global: { plugins: [await router()] }
    })
    expect(wrapper.get(tid('workspace-health')).attributes('aria-label')).toBe(m.title)
    expect(wrapper.get(tid('health-latest-scan')).text()).toBe(m.noScans)
    expect(wrapper.get(tid('health-rules-link')).attributes('href')).toBe('/' + locale + '/w/ws-1/rules')
    wrapper.unmount()
  })
})
