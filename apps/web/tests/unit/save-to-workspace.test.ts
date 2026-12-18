import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import SaveToWorkspace from '../../src/components/browser-scan/SaveToWorkspace.vue'
import { localScanMessages } from '../../src/services/local-scan-messages'

const en = localScanMessages('en')
const bytes = new TextEncoder().encode('{"schemaVersion":"1.1.0","nodes":[],"edges":[]}')

function signIn() {
  localStorage.setItem(
    'atlasmith-auth-session-v2',
    JSON.stringify({ token: 'session-token', expiresAt: new Date(Date.now() + 60_000).toISOString(), user: { id: 'u1' } })
  )
}

const workspaces = [
  { id: 'ws-1', name: 'Core team', role: 'owner', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' },
  { id: 'ws-2', name: 'Ops', role: 'member', created_at: '2026-01-02T00:00:00Z', updated_at: '2026-01-02T00:00:00Z' }
]

function json(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })
}

function mountSave(locale: 'en' | 'ur' = 'en') {
  return mount(SaveToWorkspace, { props: { locale, graphBytes: bytes } })
}

async function openAndPick(wrapper: ReturnType<typeof mountSave>, id = 'ws-2') {
  await wrapper.get('[data-testid="save-open"]').trigger('click')
  await flushPromises()
  await wrapper.get('[data-testid="save-workspace"]').setValue(id)
}

describe('Save to workspace on the browser scan result bar', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.stubGlobal('fetch', vi.fn())
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  it('shows nothing and asks the server for nothing when nobody is signed in', async () => {
    const wrapper = mountSave()
    await flushPromises()
    expect(wrapper.find('[data-testid="save-to-workspace"]').exists()).toBe(false)
    expect(wrapper.text()).toBe('')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('offers the manual action to a signed-in user when the automatic save cannot find a workspace', async () => {
    signIn()
    vi.mocked(fetch).mockResolvedValueOnce(json(500, { success: false }))
    const wrapper = mountSave()
    await flushPromises()
    await flushPromises()
    expect(wrapper.get('[data-testid="save-open"]').text()).toBe(en.localScanSave)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('posts the graph bytes to the chosen workspace and links to its scans', async () => {
    signIn()
    // Automatic save fails first, so the manual Save to workspace action stays available.
    vi.mocked(fetch)
      .mockResolvedValueOnce(json(200, { success: true, workspaces }))
      .mockResolvedValueOnce(json(500, { success: false }))
      .mockResolvedValueOnce(json(200, { success: true, workspaces }))
      .mockResolvedValueOnce(json(201, { success: true, scan: { id: 'scan-9', source: 'browser' } }))
    const wrapper = mountSave()
    await flushPromises()
    await openAndPick(wrapper, 'ws-2')
    expect(fetch).toHaveBeenNthCalledWith(3, '/api/workspaces', expect.objectContaining({ method: 'GET' }))
    await wrapper.get('[data-testid="save-form"]').trigger('submit')
    await flushPromises()
    const [url, init] = vi.mocked(fetch).mock.calls[3] as [string, RequestInit]
    expect(url).toBe('/api/workspaces/ws-2/scans/browser')
    expect(init.method).toBe('POST')
    expect(init.body).toBe(bytes)
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer session-token')
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/json')
    expect(wrapper.get('[data-testid="save-success"]').text()).toContain('Saved to \u2068Ops\u2069.')
    expect(wrapper.get('[data-testid="save-open-link"]').attributes('href')).toBe('/en/w/ws-2/scans')
  })

  it('explains when the user has no workspace', async () => {
    signIn()
    vi.mocked(fetch).mockImplementation(async () => json(200, { success: true, workspaces: [] }))
    const wrapper = mountSave()
    await flushPromises()
    await wrapper.get('[data-testid="save-open"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="save-empty"]').text()).toContain(en.localScanSaveNoWorkspaces)
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  const cases: Array<[number, string]> = [
    [401, en.localScanSaveErrSignIn],
    [413, en.localScanSaveErrTooLarge],
    [429, en.localScanSaveErrTooMany],
    [500, en.localScanSaveErrFailed]
  ]
  for (const [status, text] of cases) {
    it(`shows a clear message for HTTP ${status}`, async () => {
      signIn()
      vi.mocked(fetch)
        .mockResolvedValueOnce(json(200, { success: true, workspaces }))
        .mockResolvedValueOnce(json(500, { success: false }))
        .mockResolvedValueOnce(json(200, { success: true, workspaces }))
        .mockResolvedValueOnce(json(status, { success: false, message: 'server text' }, status === 429 ? { 'retry-after': '120' } : {}))
      const wrapper = mountSave()
      await flushPromises()
      await openAndPick(wrapper)
      await wrapper.get('[data-testid="save-form"]').trigger('submit')
      await flushPromises()
      expect(wrapper.get('[data-testid="save-error"]').text()).toBe(text)
      expect(wrapper.find('[data-testid="save-success"]').exists()).toBe(false)
    })
  }

  it('automatically saves a finished scan for a signed-in user with a workspace', async () => {
    signIn()
    vi.mocked(fetch)
      .mockResolvedValueOnce(json(200, { success: true, workspaces }))
      .mockResolvedValueOnce(json(201, { success: true, scan: { id: 'scan-1', source: 'browser' } }))
    const wrapper = mountSave()
    await flushPromises()
    await flushPromises()
    const [url, init] = vi.mocked(fetch).mock.calls[1] as [string, RequestInit]
    expect(url).toBe('/api/workspaces/ws-1/scans/browser')
    expect(init.body).toBe(bytes)
    expect(wrapper.get('[data-testid="auto-save-success"]').text()).toContain('Saved to your workspace')
    expect(wrapper.get('[data-testid="auto-save-open-link"]').attributes('href')).toBe('/en/w/ws-1/scans')
    // Another workspace exists, so saving a copy elsewhere stays possible.
    expect(wrapper.get('[data-testid="save-open"]').text()).toBe(en.localScanSaveAnother)
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('saves automatically to the last workspace opened in the dashboard', async () => {
    signIn()
    localStorage.setItem('atlasmith-last-workspace-id', 'ws-2')
    vi.mocked(fetch)
      .mockResolvedValueOnce(json(200, { success: true, workspaces }))
      .mockResolvedValueOnce(json(201, { success: true, scan: { id: 'scan-2' } }))
      .mockResolvedValueOnce(json(200, { success: true, workspaces }))
    const wrapper = mountSave()
    await flushPromises()
    await flushPromises()
    expect((vi.mocked(fetch).mock.calls[1] as [string])[0]).toBe('/api/workspaces/ws-2/scans/browser')
    // Another workspace exists, so the user can still save a copy elsewhere, but not to the same one again.
    await wrapper.get('[data-testid="save-open"]').trigger('click')
    await flushPromises()
    const options = wrapper.findAll('[data-testid="save-workspace"] option').map((option) => option.attributes('value'))
    expect(options).toEqual(['ws-1'])
  })

  it('hides the manual save after an automatic save when there is only one workspace', async () => {
    signIn()
    vi.mocked(fetch)
      .mockResolvedValueOnce(json(200, { success: true, workspaces: [workspaces[0]] }))
      .mockResolvedValueOnce(json(201, { success: true, scan: { id: 'scan-3' } }))
    const wrapper = mountSave()
    await flushPromises()
    await flushPromises()
    expect(wrapper.get('[data-testid="auto-save-success"]').text()).toContain('Core team')
    expect(wrapper.find('[data-testid="save-open"]').exists()).toBe(false)
  })

  it('does not upload automatically when the signed-in user has no workspace', async () => {
    signIn()
    vi.mocked(fetch).mockImplementation(async () => json(200, { success: true, workspaces: [] }))
    const wrapper = mountSave()
    await flushPromises()
    await flushPromises()
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(wrapper.find('[data-testid="auto-save-success"]').exists()).toBe(false)
  })

  it('shows the automatic save failure and keeps the manual action', async () => {
    signIn()
    vi.mocked(fetch)
      .mockResolvedValueOnce(json(200, { success: true, workspaces }))
      .mockResolvedValueOnce(json(413, { success: false }))
    const wrapper = mountSave()
    await flushPromises()
    await flushPromises()
    expect(wrapper.get('[data-testid="auto-save-failed"]').text()).toContain(en.localScanSaveErrTooLarge)
    expect(wrapper.get('[data-testid="save-open"]').text()).toBe(en.localScanSave)
  })

  it('uses the Urdu text for Urdu', () => {
    signIn()
    const wrapper = mountSave('ur')
    expect(wrapper.get('[data-testid="save-open"]').text()).toBe(localScanMessages('ur').localScanSave)
  })
})
