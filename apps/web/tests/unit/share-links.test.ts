import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { defineComponent, h } from 'vue'

vi.mock('../../src/services/auth', () => ({ getCurrentSession: () => ({ token: 'session-token' }) }))

import {
  SharedScanNotFoundError,
  createShareLink,
  getSharedScan,
  listShareLinks,
  revokeShareLink,
  shareLinkStatus,
  sharedScanUrl
} from '../../src/api/share-links'
import ShareScanDialog from '../../src/components/dashboard/ShareScanDialog.vue'
import SharedScanView from '../../src/views/SharedScanView.vue'
import { shareLinkMessages } from '../../src/services/share-link-messages'

const TOKEN = 'a'.repeat(43)
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

let fetchMock: ReturnType<typeof vi.fn>
beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) { this.removeAttribute('open') }
})
afterEach(() => {
  vi.unstubAllGlobals()
})

const link = (id: string, extra: Record<string, unknown> = {}) => ({
  id, label: 'Client review', expiresAt: '2099-01-01T00:00:00.000Z', revokedAt: null, createdAt: '2026-12-01T00:00:00.000Z', createdBy: 'u1', ...extra
})

describe('share-links API client', () => {
  it('creates with label + expiresInDays and the session header', async () => {
    fetchMock.mockResolvedValueOnce(json(201, { success: true, shareLink: { id: 'l1', token: TOKEN, label: 'Client', expiresAt: null, createdAt: null } }))
    const created = await createShareLink('ws', 'scan', { label: '  Client  ', expiresInDays: 30 })
    expect(created.token).toBe(TOKEN)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/workspaces/ws/scans/scan/share-links')
    expect(init.method).toBe('POST')
    expect(JSON.parse(String(init.body))).toEqual({ label: 'Client', expiresInDays: 30 })
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer session-token')
  })

  it('sends expiresInDays null for no expiry and lists/revokes', async () => {
    fetchMock
      .mockResolvedValueOnce(json(201, { success: true, shareLink: { id: 'l1', token: TOKEN } }))
      .mockResolvedValueOnce(json(200, { success: true, shareLinks: [link('l1'), { bogus: true }] }))
      .mockResolvedValueOnce(json(200, { success: true, shareLink: link('l1', { revokedAt: '2026-12-02T00:00:00.000Z' }) }))
    await createShareLink('ws', 'scan', { expiresInDays: null })
    expect(JSON.parse(String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body))).toEqual({ label: null, expiresInDays: null })
    expect(await listShareLinks('ws', 'scan')).toHaveLength(1)
    const revoked = await revokeShareLink('ws', 'scan', 'l1')
    expect(revoked?.revokedAt).toBeTruthy()
    expect((fetchMock.mock.calls[2] as [string, RequestInit])[0]).toBe('/api/workspaces/ws/scans/scan/share-links/l1')
    expect((fetchMock.mock.calls[2] as [string, RequestInit])[1].method).toBe('DELETE')
  })

  it('surfaces API error messages (403 member)', async () => {
    fetchMock.mockResolvedValueOnce(json(403, { success: false, message: 'Only workspace owners and admins can manage share links.' }))
    await expect(listShareLinks('ws', 'scan')).rejects.toThrow('Only workspace owners')
  })

  it('fetches the public endpoint without auth and maps 404 to SharedScanNotFoundError', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { success: true, scan: { id: 's', createdAt: null, label: 'L', projectName: 'P' }, graph: {}, report: null }))
    const shared = await getSharedScan(TOKEN)
    expect(shared.scan.projectName).toBe('P')
    const init = (fetchMock.mock.calls[0] as [string, RequestInit])[1]
    expect(init.headers).toBeUndefined()
    expect(init.credentials).toBe('omit')
    fetchMock.mockResolvedValueOnce(json(404, { success: false, message: 'Shared scan not found.' }))
    await expect(getSharedScan('expired-token')).rejects.toBeInstanceOf(SharedScanNotFoundError)
  })

  it('derives status and the full shared URL', () => {
    expect(shareLinkStatus({ revokedAt: null, expiresAt: null })).toBe('active')
    expect(shareLinkStatus({ revokedAt: 'x', expiresAt: null })).toBe('revoked')
    expect(shareLinkStatus({ revokedAt: null, expiresAt: '2000-01-01T00:00:00Z' })).toBe('expired')
    expect(sharedScanUrl(TOKEN, 'https://app.example')).toBe('https://app.example/shared/' + TOKEN)
  })
})

describe('ShareScanDialog', () => {
  it('is hidden for regular members and unsaved scans', () => {
    expect(mount(ShareScanDialog, { props: { locale: 'en', workspaceId: 'ws', scanId: 'scan', role: 'member' } }).find('[data-testid="share-scan-open"]').exists()).toBe(false)
    expect(mount(ShareScanDialog, { props: { locale: 'en', workspaceId: 'ws', scanId: null, role: 'owner' } }).find('[data-testid="share-scan-open"]').exists()).toBe(false)
  })

  it('creates, copies, lists and revokes a link as admin', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    fetchMock
      .mockResolvedValueOnce(json(200, { success: true, shareLinks: [] }))
      .mockResolvedValueOnce(json(201, { success: true, shareLink: { id: 'l1', token: TOKEN, label: 'Client review' } }))
      .mockResolvedValueOnce(json(200, { success: true, shareLinks: [link('l1', { viewCount: 1 }), link('l0', { revokedAt: '2026-12-02T00:00:00.000Z', label: null, viewCount: 5, lastAccessedAt: '2026-12-20T10:00:00.000Z' })] }))
      .mockResolvedValueOnce(json(200, { success: true, shareLink: link('l1', { revokedAt: '2026-12-03T00:00:00.000Z' }) }))
      .mockResolvedValueOnce(json(200, { success: true, shareLinks: [link('l1', { revokedAt: '2026-12-03T00:00:00.000Z' })] }))
    const wrapper = mount(ShareScanDialog, { props: { locale: 'en', workspaceId: 'ws', scanId: 'scan', role: 'admin' }, attachTo: document.body })
    await wrapper.get('[data-testid="share-scan-open"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="share-list-empty"]').text()).toBe('No share links yet.')
    await wrapper.get('[data-testid="share-label-input"]').setValue('Client review')
    await wrapper.get('[data-testid="share-expiry-select"]').setValue('7')
    await wrapper.get('[data-testid="share-create-form"]').trigger('submit')
    await flushPromises()
    expect(JSON.parse(String((fetchMock.mock.calls[1] as [string, RequestInit])[1].body))).toEqual({ label: 'Client review', expiresInDays: 7 })
    expect(wrapper.get('[data-testid="share-created-url"]').text()).toBe(window.location.origin + '/shared/' + TOKEN)
    await wrapper.get('[data-testid="share-copy"]').trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenCalledWith(window.location.origin + '/shared/' + TOKEN)
    expect(wrapper.get('[data-testid="share-copy"]').text()).toBe('Copied')
    const rows = wrapper.findAll('[data-testid="share-link-row"]')
    expect(rows).toHaveLength(2)
    expect(rows[1]?.text()).toContain('Untitled link')
    expect(rows[1]?.get('[data-testid="share-link-status"]').text()).toBe('Revoked')
    expect(rows[0]?.get('[data-testid="share-link-views"]').text()).toBe('1 view')
    expect(rows[0]?.get('[data-testid="share-link-not-viewed"]').text()).toBe('Not viewed yet')
    expect(rows[1]?.get('[data-testid="share-link-views"]').text()).toBe('5 views')
    expect(rows[1]?.get('[data-testid="share-link-last-viewed"]').text()).toBe('Last viewed Dec 20, 2026')
    await wrapper.get('[data-testid="share-revoke"]').trigger('click')
    await wrapper.get('[data-testid="share-revoke-confirm"]').trigger('click')
    await flushPromises()
    expect((fetchMock.mock.calls[3] as [string, RequestInit])[1].method).toBe('DELETE')
    expect(wrapper.get('[data-testid="share-link-status"]').text()).toBe('Revoked')
    wrapper.unmount()
  })

  it('has localized copy in all 10 locales with Atlasmith-only branding', () => {
    const locales = ['en', 'pt', 'it', 'fr', 'nl', 'es', 'ja', 'zh-Hans', 'hi', 'ur'] as const
    for (const locale of locales) {
      const copy = shareLinkMessages(locale)
      expect(JSON.stringify(copy)).not.toMatch(/structura/i)
      if (locale !== 'en') expect(copy.shareButton).not.toBe(shareLinkMessages('en').shareButton)
    }
  })
})

const GRAPH = {
  schemaVersion: '1.0.0', summary: { nodes: 2, edges: 1, files: 2 },
  coverage: { files: { discovered: 2, parsed: 2, partial: 0, failed: 0, skipped: 0, ignored: 0 }, byLanguage: [], skipped: [], ignored: [], unresolved: [], accounting: { discovered: 2, accounted: 2 } },
  nodes: ['src/a.ts', 'src/b.ts'].map(path => ({ id: 'file:' + path, kind: 'file', path, label: path, language: 'typescript', lineCount: 5, parse: { status: 'parsed' } })),
  edges: [{ source: 'file:src/a.ts', target: 'file:src/b.ts', type: 'imports', provenance: 'EXTRACTED', specifier: './b', span: { start: { line: 1, col: 1 }, end: { line: 1, col: 10 } } }]
}
const REPORT = {
  schemaVersion: '1.0.0', generatedAt: '2026-12-01T00:00:00.000Z', analysers: {}, history: null, improvements: [],
  findings: [
    { id: 'f1', section: 'violations', severity: 'high', file: 'src/a.ts', line: 2, message: 'Import cycle', rule: 'graph/import-cycle', provenance: 'EXTRACTED' },
    { id: 'f2', section: 'security', severity: 'critical', file: 'src/b.ts', message: 'Untrusted path', provenance: 'EXTRACTED' }
  ]
}

async function mountShared(token: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/:locale/shared/:token', component: SharedScanView },
      { path: '/:locale', component: defineComponent({ render: () => h('div') }) }
    ]
  })
  await router.push('/en/shared/' + token)
  await router.isReady()
  const wrapper = mount(SharedScanView, { global: { plugins: [router], stubs: { ViewerApp: { template: '<div data-testid="viewer-stub" />' } } } })
  await flushPromises()
  return wrapper
}

describe('SharedScanView', () => {
  it('renders a read-only summary, findings and the graph', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { success: true, scan: { id: 's', createdAt: '2026-12-01T00:00:00.000Z', label: 'Client review', projectName: 'Atlas API' }, graph: GRAPH, report: REPORT }))
    const wrapper = await mountShared(TOKEN)
    expect(wrapper.get('[data-testid="shared-readonly-badge"]').text()).toBe('Read-only')
    expect(wrapper.get('[data-testid="shared-summary"]').text()).toContain('Atlas API')
    const stats = wrapper.get('[data-testid="shared-stats"]').text()
    expect(stats).toContain('Files2')
    expect(stats).toContain('Links1')
    expect(stats).toContain('Loops1')
    expect(stats).toContain('Findings2')
    const findings = wrapper.findAll('[data-testid="shared-finding"]')
    expect(findings[0]?.text()).toContain('Untrusted path')
    expect(wrapper.find('[data-testid="viewer-stub"]').exists()).toBe(true)
    expect(wrapper.html()).not.toMatch(/workspace-picker|share-scan-open|delete/i)
  })

  it('shows the friendly invalid/expired state on 404', async () => {
    fetchMock.mockResolvedValueOnce(json(404, { success: false, message: 'Shared scan not found.' }))
    const wrapper = await mountShared('expired-token')
    expect(wrapper.get('[data-testid="shared-not-found"]').text()).toContain('This link is invalid or has expired')
    expect(wrapper.get('[data-testid="shared-home-link"]').attributes('href')).toBe('/en')
  })
})

describe('share-link view stats', () => {
  it('normalizes viewCount and lastAccessedAt safely', async () => {
    const { parseShareLink } = await import('../../src/api/share-links')
    expect(parseShareLink({ id: 'a', viewCount: 5, lastAccessedAt: '2026-12-20T10:00:00.000Z' })).toMatchObject({ viewCount: 5, lastAccessedAt: '2026-12-20T10:00:00.000Z' })
    expect(parseShareLink({ id: 'b' })).toMatchObject({ viewCount: 0, lastAccessedAt: null })
    expect(parseShareLink({ id: 'c', viewCount: 'x', lastAccessedAt: 3 })).toMatchObject({ viewCount: 0, lastAccessedAt: null })
    expect(parseShareLink({ id: 'd', viewCount: -2 })?.viewCount).toBe(0)
    expect(parseShareLink({ id: 'e', viewCount: Number.NaN })?.viewCount).toBe(0)
  })

  it('picks singular/plural templates per locale', async () => {
    const { shareViewCountTemplate } = await import('../../src/api/share-links')
    const en = shareLinkMessages('en')
    const pick = (n: number) => shareViewCountTemplate(n, 'en', { one: en.viewsOne, other: en.viewsOther }).replace('{n}', String(n))
    expect([pick(0), pick(1), pick(5)]).toEqual(['0 views', '1 view', '5 views'])
    const fr = shareLinkMessages('fr')
    expect(shareViewCountTemplate(0, 'fr', { one: fr.viewsOne, other: fr.viewsOther })).toBe('{n} vue')
    for (const locale of ['en', 'pt', 'it', 'fr', 'nl', 'es', 'ja', 'zh-Hans', 'hi', 'ur'] as const) {
      const m = shareLinkMessages(locale)
      expect(m.viewsOne).toContain('{n}')
      expect(m.viewsOther).toContain('{n}')
      expect(m.lastViewed.length).toBeGreaterThan(0)
      expect(m.notViewed.length).toBeGreaterThan(0)
    }
  })
})

