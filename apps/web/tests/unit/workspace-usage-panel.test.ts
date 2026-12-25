import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import WorkspaceUsagePanel from '../../src/components/dashboard/WorkspaceUsagePanel.vue'
import { fetchWorkspaceUsage } from '../../src/api/workspace-usage'
import { workspaceUsageMessages } from '../../src/services/workspace-usage-messages'
import { WEB_LOCALES } from '../../src/services/locale'

const SAMPLE_USAGE = {
  success: true,
  plan: { tier: 'pro', billingStatus: 'active' },
  seats: { used: 3, limit: 5 },
  projects: { used: 4, limit: null },
  scans: {
    total: 42,
    last30Days: 14,
    savedBrowserScans: 2,
    savedBrowserScansLimit: 10
  },
  apiTokens: { active: 2 },
  shareLinks: { active: 5 }
}

describe('Workspace usage API & panel', () => {
  beforeEach(() => {
    localStorage.setItem(
      'structura-auth-session-v2',
      JSON.stringify({
        token: 'usage-token',
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        user: { id: 'user-1' }
      })
    )
    vi.stubGlobal('fetch', vi.fn())
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  it('fetches GET /api/workspaces/:workspaceId/usage with bearer auth', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => SAMPLE_USAGE
    } as Response)

    const result = await fetchWorkspaceUsage('ws-123')
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.usage.seats).toEqual({ used: 3, limit: 5 })
      expect(result.usage.projects).toEqual({ used: 4, limit: null })
      expect(result.usage.scans.last30Days).toBe(14)
      expect(result.usage.scans.savedBrowserScans).toBe(2)
      expect(result.usage.apiTokens.active).toBe(2)
      expect(result.usage.shareLinks.active).toBe(5)
    }
    expect(fetch).toHaveBeenCalledWith('/api/workspaces/ws-123/usage', {
      headers: { Authorization: 'Bearer usage-token' }
    })
  })

  it('renders all 6 live usage cards and progress bars in WorkspaceUsagePanel', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => SAMPLE_USAGE
    } as Response)

    const wrapper = mount(WorkspaceUsagePanel, {
      props: { locale: 'en', workspaceId: 'ws-123' }
    })
    await flushPromises()

    expect(wrapper.find('[data-testid="usage-card-seats"]').text()).toContain('3')
    expect(wrapper.find('[data-testid="usage-card-seats"]').text()).toContain('/ 5')
    expect(wrapper.find('[data-testid="usage-card-projects"]').text()).toContain('4')
    expect(wrapper.find('[data-testid="usage-card-projects"]').text()).toContain('Unlimited')
    expect(wrapper.find('[data-testid="usage-card-saved-browser-scans"]').text()).toContain('2')
    expect(wrapper.find('[data-testid="usage-card-saved-browser-scans"]').text()).toContain('/ 10')
    expect(wrapper.find('[data-testid="usage-card-scans-30d"]').text()).toContain('14')
    expect(wrapper.find('[data-testid="usage-card-scans-30d"]').text()).toContain('42')
    expect(wrapper.find('[data-testid="usage-card-api-tokens"]').text()).toContain('2')
    expect(wrapper.find('[data-testid="usage-card-share-links"]').text()).toContain('5')
    expect(wrapper.findAll('[data-testid="usage-progress-bar"]')).toHaveLength(2)
  })

  it('renders error alert gracefully when usage fetch fails', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({ success: false })
    } as Response)

    const wrapper = mount(WorkspaceUsagePanel, {
      props: { locale: 'en', workspaceId: 'ws-123' }
    })
    await flushPromises()

    expect(wrapper.find('[data-testid="workspace-usage-error"]').exists()).toBe(true)
  })

  it('provides full 10-locale parity with zero brand leakage', () => {
    expect(WEB_LOCALES).toHaveLength(10)
    for (const loc of WEB_LOCALES) {
      const m = workspaceUsageMessages(loc.tag)
      for (const [k, v] of Object.entries(m)) {
        const rendered = typeof v === 'function' ? (v as (x: string) => string)('10') : String(v)
        expect(rendered.trim().length, `${loc.tag}.${k}`).toBeGreaterThan(0)
        expect(rendered.toLowerCase(), `${loc.tag}.${k}`).not.toMatch(/\bstructura\b/i)
        expect(rendered.toLowerCase(), `${loc.tag}.${k}`).not.toContain('self-host')
      }
    }
  })
})
