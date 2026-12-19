import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { expect, test, type Locator, type Page } from '@playwright/test'

const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '../..')
const viewerHtml = pathToFileURL(resolve(root, 'dist-viewer/index.html')).href
const shots = process.env.MODULE_OVERVIEW_SHOTS
type Box = { x: number; y: number; width: number; height: number }
async function box(l: Locator): Promise<Box> {
  const b = await l.boundingBox()
  expect(b).not.toBeNull()
  return b as Box
}
async function snap(page: Page, name: string, clip?: Box) {
  if (!shots) return
  await page.screenshot({ path: resolve(shots, clip ? 'crops' : '.', name + '.png'), ...(clip ? { clip } : {}) })
}

const now = new Date().toISOString()
const fullGraph = {
  schemaVersion: '1.0.0', summary: { nodes: 1, edges: 0, files: 1 },
  coverage: { files: { discovered: 1, parsed: 1, partial: 0, failed: 0, skipped: 0, ignored: 0 }, byLanguage: [], skipped: [], ignored: [], unresolved: [], accounting: { discovered: 1, accounted: 1 } },
  nodes: [{ id: 'file:src/a.ts', kind: 'file', path: 'src/a.ts', label: 'a.ts', language: 'typescript', lineCount: 3, parse: { status: 'parsed' } }],
  edges: []
}
const moduleGraph = {
  level: 'module', depth: 2, totalNodes: 60, totalEdges: 120, moduleCount: 3, interModuleEdgeCount: 2,
  modules: ['apps/web', 'apps/api', 'packages/engine'].map((p, i) => ({ id: p, kind: 'module', name: p, path: p, fileCount: 10 + i, symbolCount: 20 + i, nodeCount: 30, internalEdges: 5, findingCount: i, highestSeverity: i ? 'warning' : null, entryPaths: [], samplePaths: [] })),
  edges: [
    { source: 'apps/web', target: 'apps/api', weight: 6, edgeCount: 6, kinds: { imports: 6 } },
    { source: 'apps/api', target: 'packages/engine', weight: 4, edgeCount: 4, kinds: { imports: 4 } }
  ]
}

async function mockApi(page: Page, fullStatus: 200 | 413) {
  await page.addInitScript(() => {
    localStorage.setItem('structura-auth-session-v2', JSON.stringify({
      token: 'e2e', expiresAt: new Date(Date.now() + 3600e3).toISOString(),
      user: { id: 'user-1', fullName: 'Taylor Engineer', email: 't@example.test', company: 'Example', accountType: 'individual', verified: true, createdAt: new Date().toISOString() }
    }))
  })
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url())
    const path = url.pathname
    if (!path.startsWith('/api/')) return route.fallback()
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (path === '/api/workspaces') return json({ success: true, workspaces: [{ id: 'workspace-1', name: 'Atlasmith', role: 'owner', plan: 'pro', billing_status: 'active', seat_limit: null, created_at: now, updated_at: now }] })
    if (path.endsWith('/graph')) {
      if (url.searchParams.get('level') === 'module') return json({ success: true, graph: moduleGraph })
      return fullStatus === 413 ? json({ success: false, message: 'Graph is too large.' }, 413) : json({ success: true, graph: fullGraph })
    }
    if (path.endsWith('/scans')) return json({ success: true, scans: [{ id: 'scan-1', workspaceId: 'workspace-1', projectId: 'project-1', requestedBy: 'user-1', source: 'git', url: null, branch: null, status: 'succeeded', step: null, errorMessage: null, createdAt: now, updatedAt: now, startedAt: now, finishedAt: now }] })
    return json({ success: true, projects: [], members: [], invitations: [], events: [], scans: [] })
  })
}

test.use({ colorScheme: 'dark', reducedMotion: 'reduce' })

test('stored scan: switch between Full graph and Module overview', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await mockApi(page, 200)
  await page.goto('/en/w/workspace-1/projects/project-1/graph')
  const full = page.getByTestId('graph-level-full')
  const mod = page.getByTestId('graph-level-module')
  await expect(full).toHaveAttribute('aria-pressed', 'true')
  await mod.click()
  await expect(mod).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-ready', 'true', { timeout: 20_000 })
  await expect(page.getByTestId('graph-level-notice')).toHaveCount(0)
  await page.waitForTimeout(500)
  await snap(page, 'module-overview-dark')
  const t = await box(page.getByTestId('graph-level-toggle'))
  await snap(page, 'module-overview-toggle', { x: 0, y: Math.max(0, t.y - 80), width: 1440, height: 640 })
  await full.click()
  await expect(full).toHaveAttribute('aria-pressed', 'true')
})

test('stored scan: too-large full graph falls back to Module overview with a notice', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await mockApi(page, 413)
  await page.goto('/en/w/workspace-1/projects/project-1/graph')
  await expect(page.getByTestId('graph-level-notice')).toBeVisible()
  await expect(page.getByTestId('graph-level-module')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-ready', 'true', { timeout: 20_000 })
  await page.waitForTimeout(500)
  await snap(page, 'module-fallback-dark')
})

test.describe('ur', () => {
  test.use({ locale: 'ur-PK' })
  test('Urdu RTL mobile: zoom pad and tour/tips sit on opposite sides', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(viewerHtml + '?embedded=1')
  await page.getByTestId('file-input').setInputFiles(resolve(root, 'tests/e2e/fixtures/dense-graph.test-only.json'))
  await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-ready', 'true', { timeout: 20_000 })
  const chip = page.getByTestId('graph-tour-chip')
  await expect(chip).toBeVisible()
  const z = await box(page.locator('.vue-flow__panel.zoom'))
  const c = await box(chip)
  const overlap = z.x < c.x + c.width && c.x < z.x + z.width && z.y < c.y + c.height && c.y < z.y + z.height
  expect(overlap).toBe(false)
  expect(z.x + z.width / 2 < 195).toBe(true)
  await snap(page, 'mobile-ur-zoom-pad')
  const top = Math.min(z.y, c.y) - 12
  await snap(page, 'mobile-ur-zoom-pad', { x: 0, y: top, width: 390, height: Math.min(844 - top, Math.max(z.y + z.height, c.y + c.height) - top + 60) })
})
})
