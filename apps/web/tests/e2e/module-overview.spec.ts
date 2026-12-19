import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { expect, test, type Locator, type Page } from '@playwright/test'

const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '../..')
const viewerHtml = pathToFileURL(resolve(root, 'dist-viewer/index.html')).href
const shots = process.env.MODULE_OVERVIEW_SHOTS ?? process.env.VIEWER_POLISH_SHOTS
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
function moduleGraphForDepth(depth: number) {
  const paths =
    depth === 1
      ? ['apps', 'packages']
      : depth === 3
        ? ['apps/web/viewer', 'apps/web/views', 'apps/api/routes', 'packages/engine/graph']
        : ['apps/web', 'apps/api', 'packages/engine']
  const edges =
    depth === 1
      ? [{ source: 'apps', target: 'packages', weight: 10, edgeCount: 10, kinds: { imports: 10 } }]
      : depth === 3
        ? [
            { source: 'apps/web/views', target: 'apps/web/viewer', weight: 5, edgeCount: 5, kinds: { imports: 5 } },
            { source: 'apps/web/viewer', target: 'packages/engine/graph', weight: 3, edgeCount: 3, kinds: { imports: 3 } },
            { source: 'apps/api/routes', target: 'packages/engine/graph', weight: 4, edgeCount: 4, kinds: { imports: 4 } }
          ]
        : [
            { source: 'apps/web', target: 'apps/api', weight: 6, edgeCount: 6, kinds: { imports: 6 } },
            { source: 'apps/api', target: 'packages/engine', weight: 4, edgeCount: 4, kinds: { imports: 4 } }
          ]
  return {
    level: 'module',
    depth,
    totalNodes: 60,
    totalEdges: 120,
    moduleCount: paths.length,
    interModuleEdgeCount: edges.length,
    modules: paths.map((p, i) => ({
      id: p, kind: 'module', name: p, path: p,
      fileCount: 10 + i, symbolCount: 20 + i, nodeCount: 30, internalEdges: 5,
      findingCount: i, highestSeverity: i ? 'warning' : null, entryPaths: [], samplePaths: []
    })),
    edges
  }
}

async function mockApi(page: Page, fullStatus: 200 | 413, requestedDepths: string[] = []) {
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
      if (url.searchParams.get('level') === 'module') {
        const depthParam = url.searchParams.get('depth') ?? '2'
        requestedDepths.push(depthParam)
        const depth = Number(depthParam)
        return json({ success: true, graph: moduleGraphForDepth(Number.isFinite(depth) ? depth : 2) })
      }
      return fullStatus === 413 ? json({ success: false, message: 'Graph is too large.' }, 413) : json({ success: true, graph: fullGraph })
    }
    if (path.endsWith('/scans')) return json({ success: true, scans: [{ id: 'scan-1', workspaceId: 'workspace-1', projectId: 'project-1', requestedBy: 'user-1', source: 'git', url: null, branch: null, status: 'succeeded', step: null, errorMessage: null, createdAt: now, updatedAt: now, startedAt: now, finishedAt: now }] })
    return json({ success: true, projects: [], members: [], invitations: [], events: [], scans: [] })
  })
}

test.use({ colorScheme: 'dark', reducedMotion: 'reduce' })

test('stored scan: switch between Full graph, Module overview, and depth 1 / 2 / 3', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const requestedDepths: string[] = []
  await mockApi(page, 200, requestedDepths)
  await page.goto('/en/w/workspace-1/projects/project-1/graph')
  const full = page.getByTestId('graph-level-full')
  const mod = page.getByTestId('graph-level-module')
  await expect(full).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('graph-depth-control')).toHaveCount(0)

  await mod.click()
  await expect(mod).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('graph-depth-control')).toBeVisible()
  await expect(page.getByTestId('graph-depth-2')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-ready', 'true', { timeout: 20_000 })
  await expect(page.getByTestId('graph-level-notice')).toHaveCount(0)
  await page.waitForTimeout(400)
  await snap(page, 'module-depth-dark')
  const bar = await box(page.locator('.graph-level-bar'))
  await snap(page, 'module-depth-controls', {
    x: Math.max(0, bar.x),
    y: Math.max(0, bar.y - 8),
    width: Math.min(720, bar.width),
    height: Math.min(140, bar.height + 24)
  })

  await page.getByTestId('graph-depth-1').click()
  await expect(page.getByTestId('graph-depth-1')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-ready', 'true', { timeout: 20_000 })

  await page.getByTestId('graph-depth-3').click()
  await expect(page.getByTestId('graph-depth-3')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-ready', 'true', { timeout: 20_000 })
  expect(requestedDepths).toEqual(['2', '1', '3'])

  await full.click()
  await expect(full).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('graph-depth-control')).toHaveCount(0)
})

test('stored scan: too-large full graph falls back to Module overview with a notice', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await mockApi(page, 413)
  await page.goto('/en/w/workspace-1/projects/project-1/graph')
  await expect(page.getByTestId('graph-level-notice')).toBeVisible()
  await expect(page.getByTestId('graph-level-module')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('graph-depth-2')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-ready', 'true', { timeout: 20_000 })
})

test('desktop viewer: center ENTRY POINT label stays clear of ring-1 discs', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(viewerHtml + '?embedded=1')
  await page.getByTestId('file-input').setInputFiles(resolve(root, 'tests/e2e/fixtures/dense-graph.test-only.json'))
  await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-ready', 'true', { timeout: 20_000 })
  await page.waitForTimeout(500)

  const nucleus = page.locator('.overview-node.is-nucleus').first()
  const nucleusAside = nucleus.locator('.aside--nucleus')
  await expect(nucleusAside).toBeVisible()
  const asideBox = await box(nucleusAside)
  const ring1Discs = page.locator('.overview-node[data-depth="1"] .kind-mark')
  const count = await ring1Discs.count()
  expect(count).toBeGreaterThan(0)
  for (let i = 0; i < count; i += 1) {
    const d = await box(ring1Discs.nth(i))
    const overlap =
      asideBox.x < d.x + d.width && d.x < asideBox.x + asideBox.width &&
      asideBox.y < d.y + d.height && d.y < asideBox.y + asideBox.height
    expect(overlap, `nucleus aside should not overlap ring-1 disc ${i}`).toBe(false)
  }

  await snap(page, 'center-labels-dark')
  const nBox = await box(nucleus)
  const cx = nBox.x + nBox.width / 2
  const cy = nBox.y + nBox.height / 2
  await snap(page, 'center-entry-point-spacing', {
    x: Math.max(0, cx - 260),
    y: Math.max(0, cy - 220),
    width: 520,
    height: 440
  })
})

test.describe('ur', () => {
  test.use({ locale: 'ur-PK' })
  test('Urdu RTL stored scan: Module overview depth selector renders cleanly', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockApi(page, 200)
    await page.goto('/ur/w/workspace-1/projects/project-1/graph')
    await page.getByTestId('graph-level-module').click()
    await expect(page.getByTestId('graph-depth-control')).toBeVisible()
    await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-ready', 'true', { timeout: 20_000 })
    await page.waitForTimeout(300)
    const bar = await box(page.locator('.graph-level-bar'))
    const ctrl = await box(page.getByTestId('graph-depth-control'))
    expect(ctrl.x).toBeGreaterThanOrEqual(bar.x - 1)
    expect(ctrl.x + ctrl.width).toBeLessThanOrEqual(bar.x + bar.width + 1)
    await snap(page, 'module-depth-ur-rtl', {
      x: Math.max(0, bar.x + bar.width - 720),
      y: Math.max(0, bar.y - 8),
      width: Math.min(720, bar.width),
      height: Math.min(140, bar.height + 24)
    })
  })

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
  })
})
