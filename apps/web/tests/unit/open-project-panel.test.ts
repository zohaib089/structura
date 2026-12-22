import { flushPromises, mount } from '@vue/test-utils'
import { computed } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import type { ScanReply, ScanRequest } from '../../src/browser-scan/protocol'
import { ENTITLEMENTS_KEY, entitlementsFor } from '../../src/services/entitlements'
import OpenProjectPanel from '../../src/components/dashboard/OpenProjectPanel.vue'

const { startScanMock, saveBrowserScanMock, createGitScanMock, createUploadScanMock, zipBrowserFilesMock } = vi.hoisted(() => ({
  startScanMock: vi.fn(),
  saveBrowserScanMock: vi.fn(),
  createGitScanMock: vi.fn(),
  createUploadScanMock: vi.fn(),
  zipBrowserFilesMock: vi.fn()
}))

vi.mock('../../src/browser-scan/scan-client', () => ({
  startScan: startScanMock
}))

vi.mock('../../src/services/browser-scan-save', () => ({
  saveBrowserScan: saveBrowserScanMock
}))

vi.mock('../../src/api/scans', async () => {
  const actual = await vi.importActual<typeof import('../../src/api/scans')>('../../src/api/scans')
  return {
    ...actual,
    createGitScan: createGitScanMock,
    createUploadScan: createUploadScanMock,
    getScan: vi.fn()
  }
})

vi.mock('../../src/services/folder-zip', () => ({
  zipBrowserFiles: zipBrowserFilesMock,
  zipDirectoryHandle: vi.fn()
}))

function makeRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/:pathMatch(.*)*', component: { template: '<div />' } }
    ]
  })
}

async function mountPanel(plan: 'free' | 'pro' = 'free') {
  const router = makeRouter()
  await router.push('/en/w/ws-1/new')
  await router.isReady()
  const pushSpy = vi.spyOn(router, 'push')
  const wrapper = mount(OpenProjectPanel, {
    props: {
      workspaceId: 'ws-1',
      locale: 'en'
    },
    global: {
      plugins: [router],
      provide: {
        [ENTITLEMENTS_KEY as symbol]: computed(() => entitlementsFor(plan))
      }
    },
    attachTo: document.body
  })
  return { wrapper, router, pushSpy }
}

beforeEach(() => {
  vi.clearAllMocks()
  Object.defineProperty(window, 'showDirectoryPicker', { configurable: true, writable: true, value: undefined })
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('OpenProjectPanel local browser scan + save', () => {
  it('scans a chosen folder locally, shows progress, saves via browser-scan endpoint, and navigates to the report', async () => {
    let resolveScan!: (reply: Exclude<ScanReply, { type: 'progress' }> | null) => void
    let emitProgress!: (reply: Extract<ScanReply, { type: 'progress' }>) => void
    startScanMock.mockImplementation((_req: ScanRequest, onProgress: (reply: Extract<ScanReply, { type: 'progress' }>) => void) => {
      emitProgress = onProgress
      return {
        promise: new Promise((resolve) => {
          resolveScan = resolve
        }),
        cancel: vi.fn()
      }
    })
    const savedScan = {
      id: 'scan-42',
      workspaceId: 'ws-1',
      source: 'browser' as const,
      status: 'succeeded' as const,
      createdAt: '2026-12-18T20:00:00Z',
      updatedAt: '2026-12-18T20:00:01Z'
    }
    saveBrowserScanMock.mockResolvedValue({
      ok: true,
      scanId: 'scan-42',
      workspaceId: 'ws-1',
      scan: savedScan
    })

    const { wrapper, pushSpy } = await mountPanel('free')
    const file = new File(['export const a = 1\n'], 'a.ts', { type: 'text/plain' })
    Object.defineProperty(file, 'webkitRelativePath', { value: 'frontend/src/a.ts' })
    const input = wrapper.get('[data-testid="open-folder-source"] input[type="file"]').element as HTMLInputElement
    Object.defineProperty(input, 'files', { configurable: true, value: [file] })
    await wrapper.get('[data-testid="open-folder-source"] input[type="file"]').trigger('change')

    expect(startScanMock).toHaveBeenCalledTimes(1)
    expect(startScanMock.mock.calls[0]![0]).toEqual({ kind: 'files', files: [file] })
    expect(wrapper.find('[data-testid="open-project-local-progress"]').exists()).toBe(true)

    emitProgress({ type: 'progress', phase: 'reading', read: 3, total: 10 })
    await flushPromises()
    expect(wrapper.get('[data-testid="open-project-local-progress"]').text()).toContain('3')
    expect(wrapper.get('[data-testid="open-project-local-progress"]').text()).toContain('10')

    const bytes = new Uint8Array([123, 125])
    resolveScan({
      type: 'done',
      graphBytes: bytes,
      stats: { name: 'frontend', files: 1, bytes: 18, skipped: 0, sensitive: 0, elapsedMs: 12 }
    })
    await flushPromises()

    expect(saveBrowserScanMock).toHaveBeenCalledWith('ws-1', bytes, { projectId: undefined })
    expect(createUploadScanMock).not.toHaveBeenCalled()
    expect(wrapper.emitted('scanFinished')?.[0]?.[0]).toEqual(savedScan)
    expect(pushSpy).toHaveBeenCalledWith('/en/w/ws-1/projects/default/scans/scan-42')
  })

  it('scans a .zip locally on the Zip tab and saves to the workspace', async () => {
    const bytes = new Uint8Array([123, 125])
    startScanMock.mockReturnValue({
      promise: Promise.resolve({
        type: 'done',
        graphBytes: bytes,
        stats: { name: 'frontend', files: 5, bytes: 1200, skipped: 2, sensitive: 0, elapsedMs: 25 }
      }),
      cancel: vi.fn()
    })
    saveBrowserScanMock.mockResolvedValue({ ok: true, scanId: 'scan-zip-1', workspaceId: 'ws-1' })

    const { wrapper, pushSpy } = await mountPanel('free')
    const zipTab = wrapper.findAll('[role="tab"]')[1]!
    await zipTab.trigger('click')

    const zipFile = new File([new Uint8Array([80, 75, 3, 4])], 'frontend.zip', { type: 'application/octet-stream' })
    const zipInput = wrapper.get('[data-testid="open-zip-source"] input[type="file"]').element as HTMLInputElement
    Object.defineProperty(zipInput, 'files', { configurable: true, value: [zipFile] })
    await wrapper.get('[data-testid="open-zip-source"] input[type="file"]').trigger('change')
    await flushPromises()

    expect(startScanMock).toHaveBeenCalledWith({ kind: 'zip', file: zipFile }, expect.any(Function))
    expect(saveBrowserScanMock).toHaveBeenCalledWith('ws-1', bytes, { projectId: undefined })
    expect(pushSpy).toHaveBeenCalledWith('/en/w/ws-1/projects/default/scans/scan-zip-1')
  })

  it('shows NoticeDialog with upgrade link when saving hits 403 PLAN_LIMIT_REACHED', async () => {
    startScanMock.mockReturnValue({
      promise: Promise.resolve({
        type: 'done',
        graphBytes: new Uint8Array([123, 125]),
        stats: { name: 'frontend', files: 1, bytes: 18, skipped: 0, sensitive: 0, elapsedMs: 10 }
      }),
      cancel: vi.fn()
    })
    saveBrowserScanMock.mockResolvedValue({
      ok: false,
      reason: 'plan-limit',
      limit: 3,
      used: 3,
      message: 'Free workspaces can save up to 3 scans.'
    })

    const { wrapper } = await mountPanel('free')
    const zipTab = wrapper.findAll('[role="tab"]')[1]!
    await zipTab.trigger('click')
    const zipFile = new File([new Uint8Array([80, 75, 3, 4])], 'frontend.zip', { type: 'application/zip' })
    const zipInput = wrapper.get('[data-testid="open-zip-source"] input[type="file"]').element as HTMLInputElement
    Object.defineProperty(zipInput, 'files', { configurable: true, value: [zipFile] })
    await wrapper.get('[data-testid="open-zip-source"] input[type="file"]').trigger('change')
    await flushPromises()

    const dialog = document.body.querySelector('[data-testid="notice-dialog"]')
    expect(dialog).not.toBeNull()
    expect(dialog!.textContent).toContain('3')
    const upgradeLink = document.body.querySelector('[data-testid="notice-dialog-upgrade"]') as HTMLAnchorElement | null
    expect(upgradeLink).not.toBeNull()
    expect(upgradeLink!.getAttribute('href')).toMatch(/^\/en\/w\/[^/]+\/billing$/)
  })

  it('falls back to server upload on a paid workspace when local scan hits browser limits', async () => {
    startScanMock.mockReturnValue({
      promise: Promise.resolve({
        type: 'input-error',
        code: 'too-many-files',
        count: 6500,
        limit: 5000
      }),
      cancel: vi.fn()
    })
    createUploadScanMock.mockResolvedValue({
      id: 'server-scan-1',
      workspaceId: 'ws-1',
      source: 'upload',
      status: 'succeeded',
      createdAt: '2026-12-18T20:00:00Z',
      updatedAt: '2026-12-18T20:00:01Z'
    })

    const { wrapper } = await mountPanel('pro')
    const zipTab = wrapper.findAll('[role="tab"]')[1]!
    await zipTab.trigger('click')
    const zipFile = new File([new Uint8Array([80, 75, 3, 4])], 'big-repo.zip', { type: 'application/zip' })
    const zipInput = wrapper.get('[data-testid="open-zip-source"] input[type="file"]').element as HTMLInputElement
    Object.defineProperty(zipInput, 'files', { configurable: true, value: [zipFile] })
    await wrapper.get('[data-testid="open-zip-source"] input[type="file"]').trigger('change')
    await flushPromises()

    expect(createUploadScanMock).toHaveBeenCalledWith('ws-1', zipFile, 'big-repo.zip')
  })

  it('keeps Git URL scanning unchanged via createGitScan', async () => {
    createGitScanMock.mockResolvedValue({
      id: 'git-scan-1',
      workspaceId: 'ws-1',
      source: 'git',
      url: 'https://github.com/example/repo',
      status: 'succeeded',
      createdAt: '2026-12-18T20:00:00Z',
      updatedAt: '2026-12-18T20:00:01Z'
    })

    const { wrapper } = await mountPanel('free')
    const gitTab = wrapper.findAll('[role="tab"]')[2]!
    await gitTab.trigger('click')
    const urlInput = wrapper.get('[data-testid="open-git-source"] input[type="url"]')
    await urlInput.setValue('https://github.com/example/repo')
    await wrapper.get('[data-testid="open-git-source"]').trigger('submit')
    await flushPromises()

    expect(createGitScanMock).toHaveBeenCalledWith('ws-1', 'https://github.com/example/repo', undefined)
    expect(startScanMock).not.toHaveBeenCalled()
  })
})
