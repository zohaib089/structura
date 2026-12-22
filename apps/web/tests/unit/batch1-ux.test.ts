import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ScanListPanel from '../../src/components/dashboard/ScanListPanel.vue'
import Sidebar from '../../src/components/ui/Sidebar.vue'
import { classifyActivityError } from '../../src/services/activity-errors'
import { WorkspaceApiError } from '../../src/services/workspaces'
import { clearToasts, useToast } from '../../src/composables/useToast'
import type { Scan } from '../../src/api/scans'

const deleteScan = vi.fn()
vi.mock('../../src/api/scans', async () => {
  const actual = await vi.importActual<typeof import('../../src/api/scans')>('../../src/api/scans')
  return { ...actual, deleteScan: (...args: unknown[]) => deleteScan(...args) }
})

const longError = 'ENOENT: could not clone https://github.com/acme/very-long-repository-name.git ' + 'x'.repeat(220)

function scan(partial: Partial<Scan>): Scan {
  return {
    id: 'scan-1',
    status: 'failed',
    createdAt: '2026-12-20T10:00:00.000Z',
    errorMessage: longError,
    ...partial
  } as Scan
}

function mountList(scans: Scan[]) {
  return mount(ScanListPanel, {
    attachTo: document.body,
    props: { locale: 'en', scans, loading: false, error: '', selectedScanId: null, canDelete: true, workspaceId: 'ws-1' }
  })
}

afterEach(() => {
  clearToasts()
  deleteScan.mockReset()
  document.body.innerHTML = ''
})

describe('classifyActivityError', () => {
  it('separates role, plan and generic failures', () => {
    expect(classifyActivityError(new WorkspaceApiError('x', 403, 'FORBIDDEN'), 'owner')).toBe('forbidden')
    expect(classifyActivityError(new WorkspaceApiError('x', 403, 'PLAN_REQUIRED'), 'owner')).toBe('plan')
    expect(classifyActivityError(new WorkspaceApiError('x', 403, 'PLAN_UPGRADE_REQUIRED'), 'admin')).toBe('plan')
    expect(classifyActivityError(new WorkspaceApiError('x', 403), 'admin')).toBe('forbidden')
    expect(classifyActivityError(new WorkspaceApiError('x', 403), 'owner')).toBe('generic')
    expect(classifyActivityError(new WorkspaceApiError('x', 500), 'owner')).toBe('generic')
    expect(classifyActivityError(new TypeError('Failed to fetch'), 'owner')).toBe('generic')
  })
})

describe('ScanListPanel error callout and inline delete', () => {
  it('clamps long failure messages with a Show more / Show less toggle that never selects the row', async () => {
    const wrapper = mountList([scan({})])
    const text = wrapper.get('[data-testid="scan-error-text"]')
    expect(text.classes()).toContain('is-clamped')
    const toggle = wrapper.get('[data-testid="scan-error-toggle"]')
    expect(toggle.text()).toBe('Show more')
    await toggle.trigger('click')
    expect(wrapper.get('[data-testid="scan-error-text"]').classes()).not.toContain('is-clamped')
    expect(wrapper.get('[data-testid="scan-error-toggle"]').text()).toBe('Show less')
    expect(wrapper.emitted('select')).toBeUndefined()
    wrapper.unmount()
  })

  it('shows no toggle for short errors', () => {
    const wrapper = mountList([scan({ errorMessage: 'Timed out.' })])
    expect(wrapper.find('[data-testid="scan-error-toggle"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="scan-error-callout"]').text()).toContain('Scan failed')
    wrapper.unmount()
  })

  it('confirms inline, shows a busy state and a success toast after deleting', async () => {
    let resolve!: () => void
    deleteScan.mockReturnValue(new Promise<void>(r => { resolve = r }))
    const wrapper = mountList([scan({ status: 'succeeded', errorMessage: null })])
    await wrapper.get('[data-testid="scan-delete-button"]').trigger('click')
    expect(wrapper.text()).toContain('Delete this scan?')
    await wrapper.get('[data-testid="scan-delete-yes"]').trigger('click')
    expect(wrapper.get('[data-testid="scan-delete-yes"]').attributes('disabled')).toBeDefined()
    resolve()
    await flushPromises()
    expect(wrapper.emitted('deleted')).toEqual([['scan-1']])
    expect(wrapper.emitted('select')).toBeUndefined()
    expect(useToast().toasts.map(t => [t.variant, t.title])).toContainEqual(['success', 'Scan deleted'])
    wrapper.unmount()
  })

  it('raises an error toast when deletion fails', async () => {
    deleteScan.mockRejectedValue(new Error('nope'))
    const wrapper = mountList([scan({ status: 'succeeded', errorMessage: null })])
    await wrapper.get('[data-testid="scan-delete-button"]').trigger('click')
    await wrapper.get('[data-testid="scan-delete-yes"]').trigger('click')
    await flushPromises()
    expect(useToast().toasts.some(t => t.variant === 'error')).toBe(true)
    expect(wrapper.find('[data-testid="scan-delete-error"]').exists()).toBe(true)
    wrapper.unmount()
  })
})

describe('Sidebar logo', () => {
  const base = { workspaceName: 'Acme', navItems: [], appNavigationLabel: 'Nav', workspaceLabel: 'Workspace' }
  it('links to the workspace dashboard when signed in', () => {
    const wrapper = mount(Sidebar, { props: { ...base, homeTo: '/en/w/ws-1' }, global: { stubs: { RouterLink: true } } })
    const link = wrapper.get('[data-testid="sidebar-brand-link"]')
    expect(link.attributes('to')).toBe('/en/w/ws-1')
    expect(link.attributes('to')).not.toContain('pricing')
  })
  it('stays a plain mark without a workspace', () => {
    const wrapper = mount(Sidebar, { props: base, global: { stubs: { RouterLink: true } } })
    expect(wrapper.find('[data-testid="sidebar-brand-link"]').exists()).toBe(false)
  })
})
