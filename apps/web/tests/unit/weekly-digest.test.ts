import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../src/services/auth', () => ({ getCurrentSession: () => ({ token: 'session-token' }) }))

import { DigestApiError, getDigestPreview, getDigestSettings, sendTestDigest, updateDigestSettings } from '../../src/api/digest'
import WeeklyDigestSection from '../../src/components/dashboard/WeeklyDigestSection.vue'
import { weeklyDigestMessages } from '../../src/services/weekly-digest-messages'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const settings = (extra: Record<string, unknown> = {}) => ({
  success: true,
  settings: { workspaceId: 'ws', enabled: false, dayOfWeek: 1, hourUtc: 9, updatedBy: null, updatedAt: null, ...extra }
})
const counts = { total: 12, critical: 2, high: 3, medium: 4, low: 3, info: 0 }
const previewBody = {
  success: true,
  generatedAt: '2026-12-21T09:00:00.000Z',
  windowDays: 7,
  summary: { projectCount: 2, scannedProjectCount: 1, totalFindings: 12, criticalCount: 2, highCount: 3, driftCount: 1, improvingCount: 0, regressingCount: 1, stableCount: 0, baselineCount: 1, headline: 'English only' },
  projects: [
    { projectId: 'p1', projectName: 'Atlas <b>Platform</b>', latestScanId: 's2', latestScanAt: '2026-12-20T00:00:00.000Z', priorScanId: 's1', priorScanAt: '2026-12-17T00:00:00.000Z', fileCount: 120, edgeCount: 340, hasReport: true, findingCounts: counts, driftCount: 1, delta: { fileCount: 4, edgeCount: -2, totalFindings: 3, critical: 1, high: 0, driftCount: 1, riskScore: 38 }, healthDirection: 'regressing' },
    { projectId: 'p2', projectName: 'Docs', latestScanId: null, latestScanAt: null, priorScanId: null, priorScanAt: null, fileCount: null, edgeCount: null, hasReport: false, findingCounts: null, driftCount: null, delta: null, healthDirection: 'baseline' }
  ],
  text: 'x',
  html: '<script>alert(1)</script>'
}

let fetchMock: ReturnType<typeof vi.fn>
beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

describe('digest API client', () => {
  it('gets settings with the session header', async () => {
    fetchMock.mockResolvedValueOnce(json(200, settings({ enabled: true, dayOfWeek: 5, hourUtc: 17 })))
    const result = await getDigestSettings('ws 1')
    expect(result).toMatchObject({ enabled: true, dayOfWeek: 5, hourUtc: 17 })
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/workspaces/ws%201/digest-settings')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer session-token')
  })

  it('PUTs only enabled/dayOfWeek/hourUtc and validates ranges client-side', async () => {
    fetchMock.mockResolvedValueOnce(json(200, settings({ enabled: true, dayOfWeek: 0, hourUtc: 23 })))
    await updateDigestSettings('ws', { enabled: true, dayOfWeek: 0, hourUtc: 23 })
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/workspaces/ws/digest-settings')
    expect(init.method).toBe('PUT')
    expect(JSON.parse(String(init.body))).toEqual({ enabled: true, dayOfWeek: 0, hourUtc: 23 })
    await expect(updateDigestSettings('ws', { enabled: true, dayOfWeek: 7, hourUtc: 1 })).rejects.toBeInstanceOf(DigestApiError)
    await expect(updateDigestSettings('ws', { enabled: true, dayOfWeek: 1, hourUtc: 24 })).rejects.toBeInstanceOf(DigestApiError)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('parses the JSON preview and drops server html/text', async () => {
    fetchMock.mockResolvedValueOnce(json(200, previewBody))
    const preview = await getDigestPreview('ws')
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/workspaces/ws/digest/preview')
    expect(preview.summary.totalFindings).toBe(12)
    expect(preview.projects[0]?.delta?.riskScore).toBe(38)
    expect(preview).not.toHaveProperty('html')
  })

  it('surfaces API errors with status', async () => {
    fetchMock.mockResolvedValueOnce(json(403, { success: false, message: 'Only workspace owners and admins can change digest settings.' }))
    await expect(updateDigestSettings('ws', { enabled: true, dayOfWeek: 1, hourUtc: 9 })).rejects.toMatchObject({ status: 403 })
  })
})

describe('WeeklyDigestSection', () => {
  const en = weeklyDigestMessages('en')

  it('is hidden for regular members and fires no API calls', async () => {
    const wrapper = mount(WeeklyDigestSection, { props: { locale: 'en', workspaceId: 'ws', role: 'member' } })
    await flushPromises()
    expect(wrapper.find('[data-testid="weekly-digest-section"]').exists()).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('loads, edits and saves settings with saved feedback', async () => {
    fetchMock.mockResolvedValueOnce(json(200, settings())).mockResolvedValueOnce(json(200, settings({ enabled: true, dayOfWeek: 3, hourUtc: 14 })))
    const wrapper = mount(WeeklyDigestSection, { props: { locale: 'en', workspaceId: 'ws', role: 'owner' } })
    await flushPromises()
    expect(wrapper.findAll('[data-testid="digest-day"] option')).toHaveLength(7)
    expect(wrapper.find('[data-testid="digest-day"] option').text()).toBe('Sunday')
    expect(wrapper.findAll('[data-testid="digest-hour"] option').map(o => o.text())).toContain('23:00 UTC')
    await wrapper.find('[data-testid="digest-enabled"]').setValue(true)
    await wrapper.find('[data-testid="digest-day"]').setValue('3')
    await wrapper.find('[data-testid="digest-hour"]').setValue('14')
    expect(wrapper.find('[data-testid="digest-schedule"] bdi').text()).toBe('14:00 UTC')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(JSON.parse(String((fetchMock.mock.calls[1] as [string, RequestInit])[1].body))).toEqual({ enabled: true, dayOfWeek: 3, hourUtc: 14 })
    expect(wrapper.find('[data-testid="digest-saved"]').text()).toBe(en.saved)
  })

  it('shows error feedback when saving fails', async () => {
    fetchMock.mockResolvedValueOnce(json(200, settings())).mockResolvedValueOnce(json(500, { success: false, message: 'boom' }))
    const wrapper = mount(WeeklyDigestSection, { props: { locale: 'en', workspaceId: 'ws', role: 'admin' } })
    await flushPromises()
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(wrapper.find('[data-testid="digest-save-error"]').text()).toContain(en.saveError)
    expect(wrapper.find('[data-testid="digest-saved"]').exists()).toBe(false)
  })

  it('renders preview totals, deltas and top findings as text (no html injection)', async () => {
    fetchMock.mockResolvedValueOnce(json(200, settings())).mockResolvedValueOnce(json(200, previewBody))
    const wrapper = mount(WeeklyDigestSection, { props: { locale: 'en', workspaceId: 'ws', role: 'owner' } })
    await flushPromises()
    await wrapper.find('[data-testid="digest-preview"]').trigger('click')
    await flushPromises()
    const panel = wrapper.find('[data-testid="digest-preview-panel"]')
    expect(panel.find('[data-stat="findings"] dd').text()).toBe('12')
    expect(panel.find('[data-testid="digest-deltas"]').text()).toContain('+38')
    expect(panel.find('[data-testid="digest-deltas"]').text()).toContain('-2')
    expect(panel.find('[data-testid="digest-top-findings"]').text()).toContain('Critical 2')
    expect(panel.find('[data-testid="digest-top-findings"]').text()).not.toContain('Info')
    expect(panel.text()).toContain('Atlas <b>Platform</b>')
    expect(panel.find('b').exists()).toBe(false)
    expect(panel.find('script').exists()).toBe(false)
    expect(panel.text()).toContain(en.notScanned)
  })

  it('shows the empty state when there are no projects and an error state on failure', async () => {
    fetchMock
      .mockResolvedValueOnce(json(200, settings()))
      .mockResolvedValueOnce(json(200, { success: true, generatedAt: null, windowDays: 7, summary: { projectCount: 0 }, projects: [] }))
      .mockResolvedValueOnce(json(500, { success: false }))
    const wrapper = mount(WeeklyDigestSection, { props: { locale: 'ur', workspaceId: 'ws', role: 'owner' } })
    await flushPromises()
    await wrapper.find('[data-testid="digest-preview"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="digest-preview-empty"]').text()).toBe(weeklyDigestMessages('ur').previewEmpty)
    await wrapper.find('[data-testid="digest-preview"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="digest-preview-error"]').text()).toBe(weeklyDigestMessages('ur').previewError)
  })
})

describe('send test digest', () => {
  const en = weeklyDigestMessages('en')
  const mountOwner = async () => {
    fetchMock.mockResolvedValueOnce(json(200, settings()))
    const wrapper = mount(WeeklyDigestSection, { props: { locale: 'en', workspaceId: 'ws', role: 'owner' } })
    await flushPromises()
    return wrapper
  }

  it('POSTs send-test and normalizes the preview', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { success: true, sent: true, deliveredTo: 'me@example.test', mailerConfigured: true, preview: previewBody }))
    const result = await sendTestDigest('ws 1')
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/workspaces/ws%201/digest/send-test')
    expect(init.method).toBe('POST')
    expect(result.sent).toBe(true)
    expect(result.deliveredTo).toBe('me@example.test')
    expect(result.preview?.projects).toHaveLength(2)
    expect(result.preview).not.toHaveProperty('html')
  })

  it('keeps the 429 status on errors', async () => {
    fetchMock.mockResolvedValueOnce(json(429, { success: false, message: 'Too many test digests. Try again later.' }))
    const err = await sendTestDigest('ws').catch(e => e)
    expect(err).toBeInstanceOf(DigestApiError)
    expect(err.status).toBe(429)
  })

  it('shows the sent confirmation with an isolated email', async () => {
    const wrapper = await mountOwner()
    fetchMock.mockResolvedValueOnce(json(200, { success: true, sent: true, deliveredTo: 'me@example.test', mailerConfigured: true, preview: previewBody }))
    await wrapper.get('[data-testid="digest-send-test"]').trigger('click')
    await flushPromises()
    const sent = wrapper.get('[data-testid="digest-send-test-sent"]')
    expect(sent.text()).toBe('Test digest sent to me@example.test')
    expect(sent.get('bdi').attributes('dir')).toBe('ltr')
    expect(wrapper.find('[data-testid="digest-preview-panel"]').exists()).toBe(true)
  })

  it('shows the unconfigured notice and populates the preview', async () => {
    const wrapper = await mountOwner()
    fetchMock.mockResolvedValueOnce(json(200, { success: true, sent: false, deliveredTo: 'me@example.test', mailerConfigured: false, preview: previewBody }))
    await wrapper.get('[data-testid="digest-send-test"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="digest-send-test-unconfigured"]').text()).toBe(en.sendTestUnconfigured)
    expect(wrapper.get('[data-testid="digest-preview-panel"]').text()).toContain('Atlas <b>Platform</b>')
    expect(wrapper.html()).not.toContain('<script>')
  })

  it('shows rate-limit and generic errors distinctly', async () => {
    const wrapper = await mountOwner()
    fetchMock.mockResolvedValueOnce(json(429, { success: false, message: 'slow down' }))
    await wrapper.get('[data-testid="digest-send-test"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="digest-send-test-rate-limited"]').text()).toBe(en.sendTestRateLimited)
    fetchMock.mockResolvedValueOnce(json(500, { success: false }))
    await wrapper.get('[data-testid="digest-send-test"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="digest-send-test-error"]').text()).toBe(en.sendTestError)
  })
})
