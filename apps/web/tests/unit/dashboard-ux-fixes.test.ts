import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { WEB_LOCALES } from '../../src/services/locale'
import { dashboardMessages } from '../../src/services/dashboard-messages'
import { auditActionFilterLabel, formatAuditSentence, type AuditNameLookup } from '../../src/services/workspace-audit'
import { WORKSPACE_AUDIT_ACTIONS, type WorkspaceAuditEvent } from '../../src/services/workspaces'
import { workspaceBillingPath, workspaceSettingsPath } from '../../src/services/dashboard-routes'
import { deleteScan, type Scan } from '../../src/api/scans'
import ScanListPanel from '../../src/components/dashboard/ScanListPanel.vue'

vi.mock('../../src/services/auth', async importOriginal => ({
  ...(await importOriginal<typeof import('../../src/services/auth')>()),
  getCurrentSession: () => ({ token: 'tok' })
}))

const names: AuditNameLookup = {
  memberName: id => (id === 'u1' ? 'Ayesha' : undefined),
  projectName: id => (id === 'p1' ? 'Atlas Web' : undefined)
}

function event(action: string, details: Record<string, unknown>, target_id: string | null = null): WorkspaceAuditEvent {
  return { id: 'e', action, actor_user_id: 'u1', target_id, details, created_at: '2026-12-22T10:00:00Z' } as WorkspaceAuditEvent
}

const strip = (value: string) => value.replace(/[\u2068\u2069]/g, '')

afterEach(() => vi.unstubAllGlobals())

describe('billing route', () => {
  it('gives Plan & billing its own path next to Settings', () => {
    expect(workspaceBillingPath('en', 'ws-1')).toBe('/en/w/ws-1/billing')
    expect(workspaceSettingsPath('en', 'ws-1')).toBe('/en/w/ws-1/settings')
  })
})

describe('project and scan audit events', () => {
  it('lists the four new actions in the filter with labels in every locale', () => {
    for (const action of ['project.created', 'project.deleted', 'scan.created', 'scan.deleted'] as const) {
      expect(WORKSPACE_AUDIT_ACTIONS).toContain(action)
      for (const { tag: locale } of WEB_LOCALES) {
        const label = auditActionFilterLabel(action, dashboardMessages(locale))
        expect(label).not.toBe(action)
        expect(label.trim()).not.toBe('')
      }
    }
  })

  it('formats readable English sentences with isolated names and short scan ids', () => {
    const m = dashboardMessages('en')
    const created = formatAuditSentence(event('project.created', { name: 'Atlas Web' }, 'p1'), m, names)
    expect(created).toBe('Ayesha created project \u2068Atlas Web\u2069')
    expect(strip(formatAuditSentence(event('project.deleted', { name: 'Old API' }, 'p9'), m, names))).toBe('Ayesha deleted project Old API')
    expect(strip(formatAuditSentence(event('scan.created', { scan_id: 'abcdef1234567', project_id: 'p1' }, 'abcdef1234567'), m, names)))
      .toBe('Ayesha added scan abcdef12 to Atlas Web')
    expect(strip(formatAuditSentence(event('scan.deleted', {}, '99887766aa'), m, names))).toBe('Ayesha deleted scan 99887766')
  })

  it('renders Urdu sentences without falling back to the generic text', () => {
    const m = dashboardMessages('ur')
    const sentence = formatAuditSentence(event('scan.deleted', { project_id: 'p1' }, 'abcdef1234'), m, names)
    expect(sentence).toContain('\u2068abcdef12\u2069')
    expect(sentence).not.toBe(m.activityUnknown('Ayesha'))
  })
})

describe('deleteScan', () => {
  it('calls DELETE on the scan and accepts 204', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetchMock)
    await deleteScan('ws 1', 's1')
    expect(fetchMock).toHaveBeenCalledWith('/api/workspaces/ws%201/scans/s1', expect.objectContaining({ method: 'DELETE' }))
  })

  it('throws the API message on failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ success: false, message: 'Forbidden' }), { status: 403 })))
    await expect(deleteScan('ws', 's1')).rejects.toThrow('Forbidden')
  })
})

const scan = { id: 'scan-1', status: 'succeeded', createdAt: '2026-12-22T10:00:00Z', source: 'git' } as unknown as Scan

describe('ScanListPanel delete', () => {
  const base = { locale: 'en' as const, scans: [scan], loading: false, error: '', selectedScanId: null, workspaceId: 'ws' }

  it('hides Delete for members', () => {
    const wrapper = mount(ScanListPanel, { props: { ...base, canDelete: false } })
    expect(wrapper.find('[data-testid="scan-delete"]').exists()).toBe(false)
  })

  it('confirms inline, deletes and emits deleted', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })))
    const wrapper = mount(ScanListPanel, { props: { ...base, canDelete: true } })
    await wrapper.get('[data-testid="scan-delete-button"]').trigger('click')
    expect(wrapper.text()).toContain('Delete this scan?')
    await wrapper.get('[data-testid="scan-delete-cancel"]').trigger('click')
    expect(wrapper.text()).not.toContain('Delete this scan?')
    await wrapper.get('[data-testid="scan-delete-button"]').trigger('click')
    await wrapper.get('[data-testid="scan-delete-yes"]').trigger('click')
    await flushPromises()
    expect(wrapper.emitted('deleted')).toEqual([['scan-1']])
  })

  it('shows an error when the delete fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ success: false }), { status: 500 })))
    const wrapper = mount(ScanListPanel, { props: { ...base, canDelete: true } })
    await wrapper.get('[data-testid="scan-delete-button"]').trigger('click')
    await wrapper.get('[data-testid="scan-delete-yes"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="scan-delete-error"]').text()).toContain('delete this scan')
    expect(wrapper.emitted('deleted')).toBeUndefined()
  })
})
