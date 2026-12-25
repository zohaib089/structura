import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import ProjectWorkspaceView from '../../src/views/dashboard/ProjectWorkspaceView.vue'
import ProjectsHomePanel from '../../src/components/dashboard/ProjectsHomePanel.vue'
import type { Scan } from '../../src/api/scans'
import { getScanGraph, listScans } from '../../src/api/scans'

const SCAN_A: Scan = {
  id: 'scan-a',
  workspaceId: 'ws-1',
  requestedBy: 'user-1',
  source: 'git',
  url: 'https://github.com/acme/project-beta-mirror.git',
  branch: 'main',
  status: 'succeeded',
  step: null,
  errorMessage: null,
  createdAt: '2026-12-20T10:00:00.000Z',
  updatedAt: '2026-12-20T10:01:00.000Z',
  startedAt: '2026-12-20T10:00:00.000Z',
  finishedAt: '2026-12-20T10:01:00.000Z',
  projectId: 'proj-a'
}

const SCAN_C: Scan = {
  ...SCAN_A,
  id: 'scan-c',
  url: 'https://github.com/acme/project-c.git',
  projectId: 'proj-c'
}

vi.mock('../../src/api/scans', () => ({
  GraphTooLargeError: class extends Error {},
  ModuleNotFoundError: class extends Error {},
  listScans: vi.fn(async () => [SCAN_A, SCAN_C]),
  getScanGraph: vi.fn(async (_ws: string, scanId: string) => ({
    version: '1',
    root: scanId,
    nodes: [{ id: `file:${scanId}.ts`, kind: 'file', path: `src/${scanId}.ts`, label: `${scanId}.ts` }],
    edges: []
  })),
  getScanModuleSubgraph: vi.fn(),
  createGitScan: vi.fn(),
  createUploadScan: vi.fn(),
  deleteScan: vi.fn()
}))

vi.mock('../../src/api/scan-report', () => ({
  ScanReportUnavailableError: class extends Error {},
  getScanReport: vi.fn(async () => ({
    version: '1',
    scanId: 'scan-a',
    findings: [],
    summary: { files: 1, edges: 0, findings: 0 }
  }))
}))

vi.mock('../../src/api/scan-file-meta', () => ({
  getScanFileMeta: vi.fn(async () => null)
}))

vi.mock('../../src/services/workspaces', () => ({
  listProjects: vi.fn(async () => [
    { id: 'proj-a', name: 'Project Alpha', description: '', created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z' },
    { id: 'proj-b', name: 'Project Beta', description: '', created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z' },
    { id: 'proj-c', name: 'Project Gamma', description: '', created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z' }
  ])
}))

describe('Strict project-scoped scans', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(listScans).mockResolvedValue([SCAN_A, SCAN_C])
  })

  async function mountWorkspace(projectId: string, query = '') {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/:locale/w/:workspaceId/projects/:projectId/graph', component: { template: '<div />' } },
        { path: '/:pathMatch(.*)*', component: { template: '<div />' } }
      ]
    })
    await router.push(`/en/w/ws-1/projects/${projectId}/graph${query}`)
    await router.isReady()

    return mount(ProjectWorkspaceView, {
      props: {
        workspaceId: 'ws-1',
        projectId
      },
      global: {
        plugins: [router, createPinia()],
        stubs: {
          ViewerApp: { template: '<div data-testid="stub-viewer" />' },
          ShareScanDialog: true
        }
      }
    })
  }

  it('loads only Project A scan for Project A and Project C scan for Project C', async () => {
    const wrapperA = await mountWorkspace('proj-a')
    await flushPromises()
    expect(wrapperA.find('[data-testid="workspace-empty"]').exists()).toBe(false)
    expect(getScanGraph).toHaveBeenCalledWith('ws-1', 'scan-a', { level: 'full' })

    vi.mocked(getScanGraph).mockClear()

    const wrapperC = await mountWorkspace('proj-c')
    await flushPromises()
    expect(wrapperC.find('[data-testid="workspace-empty"]').exists()).toBe(false)
    expect(getScanGraph).toHaveBeenCalledWith('ws-1', 'scan-c', { level: 'full' })
  })

  it('renders clean empty state for Project B (0 scans) and never leaks Project A scan', async () => {
    const wrapperB = await mountWorkspace('proj-b')
    await flushPromises()

    expect(wrapperB.find('[data-testid="workspace-empty"]').exists()).toBe(true)
    expect(getScanGraph).not.toHaveBeenCalled()

    const cta = wrapperB.find('[data-testid="workspace-empty-scan-cta"]')
    expect(cta.exists()).toBe(true)
    expect(cta.attributes('href')).toContain('projectId=proj-b')
  })

  it('does not open another project scan even if passed via ?scan= query param', async () => {
    const wrapperB = await mountWorkspace('proj-b', '?scan=scan-a')
    await flushPromises()

    expect(wrapperB.find('[data-testid="workspace-empty"]').exists()).toBe(true)
    expect(getScanGraph).not.toHaveBeenCalled()
  })

  it('ProjectsHomePanel never matches another project scan by URL substring', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }]
    })
    await router.push('/en/w/ws-1')
    await router.isReady()

    const wrapper = mount(ProjectsHomePanel, {
      props: {
        locale: 'en',
        workspaceId: 'ws-1',
        workspaceName: 'Acme',
        workspaceRole: 'owner',
        projects: [
          { id: 'proj-a', name: 'project-alpha', description: '', created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z' },
          { id: 'proj-b', name: 'project-beta', description: '', created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z' }
        ],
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
    await flushPromises()

    const cards = wrapper.findAll('[data-testid="project-card"]')
    expect(cards).toHaveLength(2)
    const betaCard = cards.find(c => !c.text().includes('project-alpha') && c.text().includes('project-beta'))
    expect(betaCard).toBeDefined()
    expect(betaCard!.text()).toContain('No scans yet')
    expect(betaCard!.text()).not.toContain('project-beta-mirror')
  })
})
