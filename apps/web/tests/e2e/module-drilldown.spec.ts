import { resolve } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'

const shots = process.env.MODULE_DRILLDOWN_SHOTS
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
async function snapBar(page: Page, name: string) {
  const bar = await box(page.locator('.graph-level-bar'))
  await snap(page, name, { x: Math.max(0, bar.x), y: Math.max(0, bar.y - 6), width: bar.width, height: bar.height + 12 })
}

const now = new Date().toISOString()
const file = (path: string) => ({ id: 'file:' + path, kind: 'file', path, label: path.split('/').pop(), language: 'typescript', lineCount: 10, parse: { status: 'parsed' } })
const fullGraph = {
  schemaVersion: '1.0.0', summary: { nodes: 1, edges: 0, files: 1 },
  coverage: { files: { discovered: 1, parsed: 1, partial: 0, failed: 0, skipped: 0, ignored: 0 }, byLanguage: [], skipped: [], ignored: [], unresolved: [], accounting: { discovered: 1, accounted: 1 } },
  nodes: [file('src/a.ts')],
  edges: []
}
const webFiles = ['apps/web/src/main.ts', 'apps/web/src/App.vue', 'apps/web/src/router.ts']
const subgraph = {
  schemaVersion: '1.0.0', summary: { nodes: 4, edges: 3, files: 4 },
  coverage: { files: { discovered: 4, parsed: 4, partial: 0, failed: 0, skipped: 0, ignored: 0 }, byLanguage: [], skipped: [], ignored: [], unresolved: [], accounting: { discovered: 4, accounted: 4 } },
  nodes: [...webFiles.map(file), file('packages/engine/src/index.ts')],
  edges: [
    { source: 'file:apps/web/src/main.ts', target: 'file:apps/web/src/App.vue', type: 'imports', provenance: 'EXTRACTED', specifier: './x', span: { start: { line: 1, col: 1 }, end: { line: 1, col: 20 } } },
    { source: 'file:apps/web/src/main.ts', target: 'file:apps/web/src/router.ts', type: 'imports', provenance: 'EXTRACTED', specifier: './x', span: { start: { line: 1, col: 1 }, end: { line: 1, col: 20 } } },
    { source: 'file:apps/web/src/App.vue', target: 'file:packages/engine/src/index.ts', type: 'imports', provenance: 'EXTRACTED', specifier: './x', span: { start: { line: 1, col: 1 }, end: { line: 1, col: 20 } } }
  ]
}
function moduleGraph(depth: number, adapters = false) {
  const paths = adapters ? ['adapters', 'analysis', 'architecture'] : ['apps/web', 'apps/api', 'packages/engine']
  return {
    level: 'module', depth, totalNodes: 60, totalEdges: 120, moduleCount: 3, interModuleEdgeCount: 2,
    modules: paths.map((p, i) => ({ id: 'module:' + p, kind: 'module', name: p, path: p, fileCount: 10 + i, symbolCount: 20, nodeCount: 30, internalEdges: 5, findingCount: 0, highestSeverity: null, entryPaths: [], samplePaths: [] })),
    edges: [
      { source: 'module:' + paths[0], target: 'module:' + paths[1], weight: 6, edgeCount: 6, kinds: { imports: 6 } },
      { source: 'module:' + paths[1], target: 'module:' + paths[2], weight: 4, edgeCount: 4, kinds: { imports: 4 } }
    ]
  }
}

type Mode = 'ok' | '404' | '413'
async function mockApi(page: Page, mode: Mode, log: string[], adapters = false) {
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
      const level = url.searchParams.get('level')
      log.push(url.search)
      if (level === 'module') return json({ success: true, graph: moduleGraph(Number(url.searchParams.get('depth') ?? '2'), adapters) })
      if (level === 'subgraph') {
        // Like the real API, ?module= takes a module path, never a prefixed node id.
        const module = url.searchParams.get('module') ?? ''
        const known = adapters ? ['adapters', 'analysis', 'architecture'] : ['apps/web', 'apps/api', 'packages/engine']
        if (mode === '404' || !known.includes(module)) {
          return json({ success: false, error: { code: 'MODULE_NOT_FOUND', message: 'Module not found.' } }, 404)
        }
        if (mode === '413') return json({ success: false, error: { code: 'GRAPH_TOO_LARGE', message: 'Too large.' } }, 413)
        if (adapters) {
          const files = [module + '/http.ts', module + '/storage.ts', module + '/index.ts']
          const graph = {
            ...subgraph,
            nodes: [...files.map(file), file('analysis/index.ts')],
            edges: [
              { ...subgraph.edges[0], source: 'file:' + files[2], target: 'file:' + files[0] },
              { ...subgraph.edges[1], source: 'file:' + files[2], target: 'file:' + files[1] },
              { ...subgraph.edges[2], source: 'file:' + files[0], target: 'file:analysis/index.ts' }
            ]
          }
          return json({ success: true, graph, subgraph: { module, internalNodeCount: 3, boundaryNodeCount: 1, edgeCount: 3 } })
        }
        return json({ success: true, graph: subgraph, subgraph: { module: url.searchParams.get('module'), internalNodeCount: 3, boundaryNodeCount: 1, edgeCount: 3 } })
      }
      return json({ success: true, graph: fullGraph })
    }
    if (path.endsWith('/scans')) return json({ success: true, scans: [{ id: 'scan-1', workspaceId: 'workspace-1', projectId: 'project-1', requestedBy: 'user-1', source: 'git', url: null, branch: null, status: 'succeeded', step: null, errorMessage: null, createdAt: now, updatedAt: now, startedAt: now, finishedAt: now }] })
    return json({ success: true, projects: [], members: [], invitations: [], events: [], scans: [] })
  })
}

async function clickFittedNode(page: Page, id: string) {
  const node = page.locator('.overview-node[data-node-id="' + id + '"]')
  await expect(node).toBeVisible()
  // Fitting can move the node between mouse down and mouse up and lose the click.
  await expect.poll(async () => node.evaluate(el => {
    const canvas = el.closest('[data-testid="graph-canvas"]')
    const fitted = canvas?.querySelector('.fit-frame')?.getAttribute('data-fitted-layout')
    return Boolean(fitted) && fitted === canvas?.getAttribute('data-layout')
  })).toBe(true)
  await node.click()
}

async function openModuleOverview(page: Page, locale: string, depth: 1 | 2 | 3) {
  await page.goto('/' + locale + '/w/workspace-1/projects/project-1/graph')
  await page.getByTestId('graph-level-module').click()
  await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-ready', 'true', { timeout: 20_000 })
  if (depth !== 2) {
    await page.getByTestId('graph-depth-' + depth).click()
    await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-ready', 'true', { timeout: 20_000 })
  }
  await expect(page.getByTestId('graph-open-module')).toHaveCount(0)
  await clickFittedNode(page, 'module:apps/web')
  await expect(page.getByTestId('graph-open-module')).toBeVisible()
}

test.use({ colorScheme: 'dark', reducedMotion: 'reduce' })

test('Module overview -> Open module -> breadcrumb -> back preserves depth', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const log: string[] = []
  await mockApi(page, 'ok', log)
  await openModuleOverview(page, 'en', 3)
  await expect(page.getByTestId('graph-open-module')).toContainText('Open module')
  await expect(page.getByTestId('graph-open-module').locator('bdi')).toHaveText('apps/web')
  await page.waitForTimeout(300)
  await snap(page, 'open-module-dark')
  await snapBar(page, 'open-module-trigger')

  await page.getByTestId('graph-open-module').click()
  const crumb = page.getByTestId('graph-module-breadcrumb')
  await expect(crumb).toBeVisible()
  expect(log).toContain('?level=subgraph&module=apps%2Fweb')
  await expect(page.getByTestId('graph-module-chip')).toContainText('apps/web')
  await expect(page.getByTestId('graph-module-chip')).toContainText('3 files, 1 neighbor')
  await expect(page.getByTestId('graph-back-to-modules')).toContainText('←')
  await expect(page.getByTestId('graph-depth-control')).toHaveCount(0)
  await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-ready', 'true', { timeout: 20_000 })
  await page.waitForTimeout(300)
  await snap(page, 'module-subgraph-dark')
  await snapBar(page, 'module-subgraph-breadcrumb')

  await page.getByTestId('graph-back-to-modules').click()
  await expect(crumb).toHaveCount(0)
  await expect(page.getByTestId('graph-level-module')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('graph-depth-3')).toHaveAttribute('aria-pressed', 'true')
  expect(log.at(-1)).toBe('?level=module&depth=3')

  await clickFittedNode(page, 'module:apps/web')
  await page.getByTestId('graph-open-module').click()
  await expect(crumb).toBeVisible()
  await page.getByTestId('graph-level-full').click()
  await expect(crumb).toHaveCount(0)
  await expect(page.getByTestId('graph-level-full')).toHaveAttribute('aria-pressed', 'true')
})

for (const mode of ['404', '413'] as const) {
  test('Open module ' + mode + ' keeps Module overview with a notice', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockApi(page, mode, [])
    await openModuleOverview(page, 'en', 2)
    await page.getByTestId('graph-open-module').click()
    const notice = page.getByTestId('graph-module-notice')
    await expect(notice).toContainText(mode === '404' ? "couldn't find that module" : 'too large to open')
    await expect(page.getByTestId('graph-module-breadcrumb')).toHaveCount(0)
    await expect(page.getByTestId('graph-level-module')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('graph-depth-2')).toHaveAttribute('aria-pressed', 'true')
  })
}

test('Urdu RTL breadcrumb and module chip', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await mockApi(page, 'ok', [])
  await openModuleOverview(page, 'ur', 2)
  await page.getByTestId('graph-open-module').click()
  const crumb = page.getByTestId('graph-module-breadcrumb')
  await expect(crumb).toBeVisible()
  await expect(page.getByTestId('graph-back-to-modules')).toContainText('→')
  await expect(page.getByTestId('graph-back-to-modules')).toContainText('ماڈیول کا جائزہ')
  await expect(page.getByTestId('graph-module-chip').locator('bdi')).toHaveText('apps/web')
  const chip = await box(page.getByTestId('graph-module-chip'))
  const bar = await box(page.locator('.graph-level-bar'))
  expect(chip.x).toBeGreaterThanOrEqual(bar.x)
  expect(chip.x + chip.width).toBeLessThanOrEqual(bar.x + bar.width + 1)
  const overflow = await page.getByTestId('graph-module-chip').evaluate(el => el.scrollWidth - el.clientWidth)
  expect(overflow).toBeLessThanOrEqual(1)
  await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-ready', 'true', { timeout: 20_000 })
  await page.waitForTimeout(300)
  await snap(page, 'module-subgraph-ur-rtl-dark')
  await snapBar(page, 'module-subgraph-breadcrumb-ur-rtl')
})

test('boundary node jumps straight to its neighbouring module', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const log: string[] = []
  await mockApi(page, 'ok', log)
  await openModuleOverview(page, 'en', 2)
  await page.getByTestId('graph-open-module').click()
  await expect(page.getByTestId('graph-module-chip')).toContainText('1 neighbor')
  await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-ready', 'true', { timeout: 20_000 })
  const jump = page.getByTestId('graph-jump-module')
  // Default selection is the internal entry file: no cross-module jump offered.
  await expect(jump).toHaveCount(0)
  await clickFittedNode(page, 'file:packages/engine/src/index.ts')
  await expect(jump).toContainText('Open module')
  await expect(jump.locator('bdi')).toHaveText('packages/engine')
  await page.waitForTimeout(300)
  await snapBar(page, 'module-jump-boundary')
  await jump.click()
  await expect(page.getByTestId('graph-module-chip')).toContainText('packages/engine')
  expect(log).toContain('?level=subgraph&module=packages%2Fengine')
})

test('graph search traps Tab and Shift+Tab and restores focus to its trigger', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await mockApi(page, 'ok', [], true)
  await page.goto('/en/w/workspace-1/projects/project-1/graph')
  await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-ready', 'true', { timeout: 20_000 })
  await page.getByTestId('graph-level-module').click()
  await page.locator('.overview-node[data-node-id="module:adapters"]').click()
  await expect(page.getByTestId('graph-open-module').locator('bdi')).toHaveText('adapters')
  await page.getByTestId('graph-open-module').click()
  await expect(page.getByTestId('graph-module-chip').locator('bdi')).toHaveText('adapters')
  await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-ready', 'true', { timeout: 20_000 })

  const capture = process.env.DRILLDOWN_SEARCH_SHOTS
  if (capture) {
    await page.waitForTimeout(700)
    await page.screenshot({ path: resolve(capture, '01-drilldown-adapters-dark.png'), animations: 'disabled' })
  }

  const trigger = page.getByTestId('graph-search-open')
  await trigger.focus()
  await page.keyboard.press('Enter')
  const dialog = page.locator('.palette[role="dialog"]')
  const input = page.getByTestId('search-input')
  await expect(dialog).toBeVisible()
  await expect(input).toBeFocused()

  // With no results, the input is the only focusable control.
  await page.keyboard.press('Tab')
  await expect(input).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(input).toBeFocused()

  await input.fill('adapters')
  const results = dialog.getByTestId('search-results').locator('button')
  await expect(results).toHaveCount(3)
  await page.keyboard.press('Shift+Tab')
  await expect(results.last()).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(input).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(results.first()).toBeFocused()

  if (capture) {
    await page.keyboard.press('Shift+Tab')
    await expect(input).toBeFocused()
    await page.screenshot({ path: resolve(capture, '02-search-dialog-focus.png'), animations: 'disabled' })
  }

  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(trigger).toBeFocused()

  // Keyboard shortcut: Escape returns focus to the element that had it.
  await page.keyboard.press('/')
  await expect(input).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(trigger).toBeFocused()
})
