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

  it('offers the action to a signed-in user without loading workspaces until they ask', () => {
    signIn()
    const wrapper = mountSave()
    expect(wrapper.get('[data-testid="save-open"]').text()).toBe(en.localScanSave)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('posts the graph bytes to the chosen workspace and links to its scans', async () => {
    signIn()
    vi.mocked(fetch)
      .mockResolvedValueOnce(json(200, { success: true, workspaces }))
      .mockResolvedValueOnce(json(201, { success: true, scan: { id: 'scan-9', source: 'browser' } }))
    const wrapper = mountSave()
    await openAndPick(wrapper, 'ws-2')
    expect(fetch).toHaveBeenNthCalledWith(1, '/api/workspaces', expect.objectContaining({ method: 'GET' }))
    await wrapper.get('[data-testid="save-form"]').trigger('submit')
    await flushPromises()
    const [url, init] = vi.mocked(fetch).mock.calls[1] as [string, RequestInit]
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
    vi.mocked(fetch).mockResolvedValueOnce(json(200, { success: true, workspaces: [] }))
    const wrapper = mountSave()
    await wrapper.get('[data-testid="save-open"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="save-empty"]').text()).toContain(en.localScanSaveNoWorkspaces)
    expect(fetch).toHaveBeenCalledTimes(1)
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
        .mockResolvedValueOnce(json(status, { success: false, message: 'server text' }, status === 429 ? { 'retry-after': '120' } : {}))
      const wrapper = mountSave()
      await openAndPick(wrapper)
      await wrapper.get('[data-testid="save-form"]').trigger('submit')
      await flushPromises()
      expect(wrapper.get('[data-testid="save-error"]').text()).toBe(text)
      expect(wrapper.find('[data-testid="save-success"]').exists()).toBe(false)
    })
  }

  it('uses the Urdu text for Urdu', () => {
    signIn()
    const wrapper = mountSave('ur')
    expect(wrapper.get('[data-testid="save-open"]').text()).toBe(localScanMessages('ur').localScanSave)
  })
})
