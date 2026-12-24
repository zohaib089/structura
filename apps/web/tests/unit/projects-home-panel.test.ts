import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import ProjectsHomePanel from '../../src/components/dashboard/ProjectsHomePanel.vue'

vi.mock('../../src/api/scans', () => ({
  listScans: vi.fn(async () => [
    {
      id: 'scan-1',
      workspaceId: 'ws-1',
      requestedBy: 'u1',
      source: 'git',
      url: 'https://example.com/repo.git',
      branch: 'main',
      status: 'succeeded',
      step: null,
      errorMessage: null,
      createdAt: '2026-11-05T12:00:00.000Z',
      updatedAt: '2026-11-05T12:00:00.000Z',
      startedAt: '2026-11-05T12:00:00.000Z',
      finishedAt: '2026-11-05T12:05:00.000Z'
    }
  ]),
  createGitScan: vi.fn(),
  createUploadScan: vi.fn(),
  deleteScan: vi.fn()
}))

describe('ProjectsHomePanel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  async function mountPanel(overrides: Record<string, unknown> = {}) {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', component: { template: '<div />' } },
        { path: '/:pathMatch(.*)*', component: { template: '<div />' } }
      ]
    })
    await router.push('/')
    await router.isReady()
    return mount(ProjectsHomePanel, {
      props: {
        locale: 'en',
        workspaceId: 'ws-1',
        workspaceName: 'Acme workspace',
        workspaceRole: 'owner',
        projects: [
          {
            id: 'p1',
            name: 'shop-web',
            description: 'Frontend storefront',
            created_at: '2026-10-21T00:00:00.000Z',
            updated_at: '2026-10-21T00:00:00.000Z'
          }
        ],
        loading: false,
        error: '',
        canCreate: true,
        search: '',
        projectName: '',
        projectDescription: '',
        submitting: false,
        ...overrides
      },
      global: {
        plugins: [router]
      }
    })
  }

  it('renders the scan drop zone, project cards grid, and recent scans strip', async () => {
    const wrapper = await mountPanel()
    await flushPromises()

    expect(wrapper.find('[data-testid="projects-home"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="scan-drop-zone"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="projects-grid"]').exists()).toBe(true)
    expect(wrapper.findAll('[data-testid="project-card"]')).toHaveLength(1)
    expect(wrapper.text()).toContain('shop-web')
    expect(wrapper.text()).toContain('Rule breaks')
    expect(wrapper.text()).toContain('Circular links')
    expect(wrapper.text()).toContain('Hotspots')
    expect(wrapper.get('[data-testid="project-open-map"]').text()).toContain('Open map')
    expect(wrapper.find('[data-testid="projects-recent-scans"]').exists()).toBe(true)
    expect(wrapper.findAll('[data-testid="recent-scan-row"]')).toHaveLength(1)
    wrapper.unmount()
  })

  it('keeps create project available behind a compact toggle', async () => {
    const wrapper = await mountPanel()
    await flushPromises()
    expect(wrapper.find('[data-testid="projects-create-form"]').exists()).toBe(false)
    await wrapper.get('[data-testid="projects-new-toggle"]').trigger('click')
    expect(wrapper.find('[data-testid="projects-create-form"]').exists()).toBe(true)
    await wrapper.get('[data-testid="projects-create-form"]').trigger('submit')
    expect(wrapper.emitted('create')).toBeTruthy()
    wrapper.unmount()
  })

  it('shows approachable empty state and skeleton loaders cleanly', async () => {
    const empty = await mountPanel({ projects: [] })
    await flushPromises()
    expect(empty.get('[data-testid="projects-empty"]').text()).toContain('No projects yet')
    expect(empty.get('[data-testid="scan-drop-zone"]').text()).toContain('Scan a codebase')
    empty.unmount()

    const loading = await mountPanel({ loading: true })
    expect(loading.find('[data-testid="projects-skeleton"]').exists()).toBe(true)
    loading.unmount()
  })
})
