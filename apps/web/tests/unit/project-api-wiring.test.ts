import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import ProjectWorkspaceView from '../../src/views/dashboard/ProjectWorkspaceView.vue'
import ProjectsHomePanel from '../../src/components/dashboard/ProjectsHomePanel.vue'
import { getScanGraph, listProjectScans, listScans, type Scan } from '../../src/api/scans'
import { listProjects } from '../../src/services/workspaces'

function sampleScan(overrides: Partial<Scan> = {}): Scan {
  return {
    id: 'scan-a',
    workspaceId: 'ws-1',
    requestedBy: 'user-1',
    source: 'git',
    url: 'https://github.com/acme/alpha.git',
    branch: 'main',
    status: 'succeeded',
    step: null,
    errorMessage: null,
    createdAt: '2026-12-20T10:00:00.000Z',
    updatedAt: '2026-12-20T10:01:00.000Z',
    startedAt: '2026-12-20T10:00:00.000Z',
    finishedAt: '2026-12-20T10:01:00.000Z',
    projectId: 'proj-a',
    ...overrides
  }
}

const SCAN_A = sampleScan()
const SCAN_C = sampleScan({ id: 'scan-c', projectId: 'proj-c', url: 'https://github.com/acme/gamma.git' })

vi.mock('../../src/api/scans', async () => {
  const actual = await vi.importActual<typeof import('../../src/api/scans')>('../../src/api/scans')
  return {
    ...actual,
    listScans: vi.fn(async () => []),
    listProjectScans: vi.fn(async () => []),
    getScanGraph: vi.fn(async (_ws: string, scanId: string) => ({
      version: '1',
      root: scanId,
      nodes: [{ id: 'file:' + scanId + '.ts', kind: 'file', path: 'src/' + scanId + '.ts', label: scanId + '.ts' }],
      edges: []
    }))
  }
})

vi.mock('../../src/api/scan-report', () => ({
  ScanReportUnavailableError: class extends Error {},
  getScanReport: vi.fn(async () => ({ version: '1', scanId: 'scan-a', findings: [], summary: { files: 1, edges: 0, findings: 0 } }))
}))

vi.mock('../../src/api/scan-file-meta', () => ({
  getScanFileMeta: vi.fn(async () => null)
}))

vi.mock('../../src/services/workspaces', async () => {
  const actual = await vi.importActual<typeof import('../../src/services/workspaces')>('../../src/services/workspaces')
  return {
    ...actual,
    listProjects: vi.fn(async () => [
      { id: 'proj-a', name: 'Project Alpha', description: '', created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z' },
      { id: 'proj-b', name: 'Project Beta', description: '', created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z' }
    ])
  }
})

async function makeRouter(path: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }]
  })
  await router.push(path)
  await router.isReady()
  return router
}

describe('ProjectWorkspaceView uses the project-scoped scans endpoint', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(listScans).mockResolvedValue([SCAN_A, SCAN_C])
  })

  async function mountWorkspace(projectId?: string) {
    const router = await makeRouter('/en/w/ws-1/projects/' + (projectId ?? 'default') + '/graph')
    return mount(ProjectWorkspaceView, {
      props: { workspaceId: 'ws-1', projectId: projectId ?? null },
      global: {
        plugins: [router, createPinia()],
        stubs: { ViewerApp: { template: '<div data-testid="stub-viewer" />' }, ShareScanDialog: true }
      }
    })
  }

  it('fetches only the project scans from listProjectScans and opens that project scan', async () => {
    vi.mocked(listProjectScans).mockImplementation(async (_ws, projectId) =>
      projectId === 'proj-a' ? [SCAN_A] : projectId === 'proj-c' ? [SCAN_C] : []
    )
    const a = await mountWorkspace('proj-a')
    await flushPromises()
    expect(listProjectScans).toHaveBeenCalledWith('ws-1', 'proj-a', 100)
    expect(listScans).not.toHaveBeenCalled()
    expect(getScanGraph).toHaveBeenCalledWith('ws-1', 'scan-a', { level: 'full' })
    a.unmount()

    vi.mocked(getScanGraph).mockClear()
    const b = await mountWorkspace('proj-b')
    await flushPromises()
    expect(listProjectScans).toHaveBeenCalledWith('ws-1', 'proj-b', 100)
    expect(b.find('[data-testid="workspace-empty"]').exists()).toBe(true)
    expect(getScanGraph).not.toHaveBeenCalled()
    b.unmount()
  })

  it('drops scans the server tagged with another project', async () => {
    vi.mocked(listProjectScans).mockResolvedValue([SCAN_C])
    const wrapper = await mountWorkspace('proj-a')
    await flushPromises()
    expect(wrapper.find('[data-testid="workspace-empty"]').exists()).toBe(true)
    expect(getScanGraph).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('falls back to a strict client-side filter when the project endpoint is unavailable', async () => {
    vi.mocked(listProjectScans).mockRejectedValue(new Error('Not found'))
    const wrapper = await mountWorkspace('proj-b')
    await flushPromises()
    expect(listScans).toHaveBeenCalledWith('ws-1')
    expect(wrapper.find('[data-testid="workspace-empty"]').exists()).toBe(true)
    expect(getScanGraph).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('loads the workspace scan list when no project is selected', async () => {
    const wrapper = await mountWorkspace()
    await flushPromises()
    expect(listProjectScans).not.toHaveBeenCalled()
    expect(listScans).toHaveBeenCalledWith('ws-1')
    wrapper.unmount()
  })
})

describe('ProjectsHomePanel server-aggregated project stats', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  const baseProject = { description: '', created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z' }

  async function mountPanel(projects: Array<Record<string, unknown>>) {
    const router = await makeRouter('/en/w/ws-1')
    return mount(ProjectsHomePanel, {
      props: {
        locale: 'en',
        workspaceId: 'ws-1',
        workspaceName: 'Acme',
        workspaceRole: 'owner',
        projects: projects as never,
        loading: false,
        error: '',
        canCreate: true,
        search: '',
        projectName: '',
        projectDescription: '',
        submitting: false
      },
      global: { plugins: [router] }
    })
  }

  it('shows the server scanCount and latestScanAt and opens latestScanId directly', async () => {
    // Workspace list deliberately lacks projectId, so only server stats can attribute the scans.
    vi.mocked(listScans).mockResolvedValue([
      sampleScan({ id: 'scan-srv-2', projectId: undefined, finishedAt: '2026-12-22T10:00:00.000Z' })
    ])
    const wrapper = await mountPanel([
      { id: 'proj-a', name: 'Alpha', ...baseProject, scanCount: 3, latestScanId: 'scan-srv-2', latestScanAt: '2026-12-22T10:00:00.000Z' },
      { id: 'proj-b', name: 'Beta', ...baseProject, scanCount: 0, latestScanId: null, latestScanAt: null }
    ])
    await flushPromises()
    const cards = wrapper.findAll('[data-testid="project-card"]')
    const alpha = cards.find(c => c.text().includes('Alpha'))!
    const beta = cards.find(c => c.text().includes('Beta'))!
    expect(alpha.get('[data-testid="project-scan-count"]').text()).toContain('3 scans')
    expect(alpha.text()).toContain('Scanned')
    expect(alpha.text()).not.toContain('No scans yet')
    expect(alpha.get('[data-testid="project-open-map"]').attributes('href')).toContain('/projects/proj-a/graph?scan=scan-srv-2')
    expect(beta.find('[data-testid="project-scan-count"]').exists()).toBe(false)
    expect(beta.text()).toContain('No scans yet')
    expect(beta.get('[data-testid="project-open-map"]').attributes('href')).not.toContain('scan=')
    wrapper.unmount()
  })

  it('trusts a server scanCount of 0 even if the workspace list has a scan tagged to the project', async () => {
    vi.mocked(listScans).mockResolvedValue([sampleScan({ id: 'scan-a', projectId: 'proj-a' })])
    const wrapper = await mountPanel([
      { id: 'proj-a', name: 'Alpha', ...baseProject, scanCount: 0, latestScanId: null, latestScanAt: null }
    ])
    await flushPromises()
    const card = wrapper.get('[data-testid="project-card"]')
    expect(card.text()).toContain('No scans yet')
    expect(card.get('[data-testid="project-open-map"]').attributes('href')).not.toContain('scan=')
    wrapper.unmount()
  })

  it('falls back to the client-side project join when the server omits the stats', async () => {
    vi.mocked(listScans).mockResolvedValue([
      sampleScan({ id: 'scan-a', projectId: 'proj-a' }),
      sampleScan({ id: 'scan-c', projectId: 'proj-c' })
    ])
    const wrapper = await mountPanel([
      { id: 'proj-a', name: 'Alpha', ...baseProject },
      { id: 'proj-b', name: 'Beta', ...baseProject }
    ])
    await flushPromises()
    const cards = wrapper.findAll('[data-testid="project-card"]')
    const alpha = cards.find(c => c.text().includes('Alpha'))!
    const beta = cards.find(c => c.text().includes('Beta'))!
    expect(alpha.get('[data-testid="project-scan-count"]').text()).toContain('1 scan')
    expect(alpha.get('[data-testid="project-open-map"]').attributes('href')).toContain('scan=scan-a')
    expect(beta.text()).toContain('No scans yet')
    expect(beta.get('[data-testid="project-open-map"]').attributes('href')).not.toContain('scan=')
    wrapper.unmount()
  })
})
