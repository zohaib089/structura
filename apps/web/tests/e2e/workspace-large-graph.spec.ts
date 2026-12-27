import { expect, test, type Page } from '@playwright/test'
import { mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const now = new Date().toISOString()
const webRoot = resolve(import.meta.dirname ?? '.', '../..')
const baseGraph = JSON.parse(readFileSync(resolve(webRoot, 'tests/e2e/fixtures/dense-graph.test-only.json'), 'utf8'))
const folders = ['api', 'components', 'services', 'stores', 'utils', 'views']
const paths = Array.from({ length: 78 }, (_, i) => i === 0 ? 'src/main.ts' : 'src/' + folders[i % folders.length] + '/file-' + String(i).padStart(2, '0') + '.ts')
const graph = {
  ...baseGraph,
  summary: { nodes: 78, edges: 1357, files: 78 },
  coverage: {
    ...baseGraph.coverage,
    files: { discovered: 78, parsed: 78, partial: 0, failed: 0, skipped: 0, ignored: 0 },
    byLanguage: [{ language: 'typescript', parsed: 78, partial: 0, failed: 0, skipped: 0 }],
    unresolved: [],
    accounting: { discovered: 78, accounted: 78 }
  },
  nodes: paths.map((path, i) => ({
    id: 'file:' + path, kind: 'file', path, label: path.split('/').pop(),
    language: 'typescript', lineCount: i === 77 ? 5078 : 80 + i, parse: { status: 'parsed' }
  })),
  edges: [] as Array<Record<string, unknown>>
}
for (let step = 1; step < 78 && graph.edges.length < 1357; step++) {
  for (let i = 0; i < 78 && graph.edges.length < 1357; i++) {
    const target = (i + step) % 78
    graph.edges.push({
      source: 'file:' + paths[i], target: 'file:' + paths[target], type: 'imports',
      provenance: 'EXTRACTED', specifier: paths[target], span: { start: { line: 1, col: 1 }, end: { line: 1, col: 9 } }
    })
  }
}
const findings = Array.from({ length: 16 }, (_, i) => {
  const index = 77 - i
  return {
    id: 'finding-' + i,
    section: 'badPractices',
    severity: i % 3 === 0 ? 'high' : 'medium',
    file: i === 1 ? paths[index] : './' + paths[index],
    line: 1,
    message: 'Large file (' + (5078 - i * 100) + ' lines).',
    rule: 'graph/large-file',
    provenance: 'EXTRACTED'
  }
})

async function mockApp(page: Page, options: { theme?: 'dark' | 'light'; activeSubscriptionDelete?: boolean } = {}) {
  const theme = options.theme ?? 'dark'
  await page.addInitScript(t => {
    localStorage.setItem('atlasmith-theme', t)
    if (!sessionStorage.getItem('e2e-init')) {
      localStorage.removeItem('atlasmith-dashboard-sidebar-collapsed')
      sessionStorage.setItem('e2e-init', '1')
    }
    localStorage.setItem(
      'structura-auth-session-v2',
      JSON.stringify({
        token: 'e2e-token',
        expiresAt: new Date(Date.now() + 3600e3).toISOString(),
        user: {
          id: 'user-1',
          fullName: 'Zohaib Khan',
          email: 'zohaib@example.test',
          company: 'Atlasmith',
          accountType: 'team',
          verified: true,
          createdAt: new Date().toISOString()
        }
      })
    )
  }, theme)

  const workspaces = [
    { id: 'ws-1', name: 'Core Platform', role: 'owner', plan: 'pro', created_at: now, updated_at: now },
    { id: 'ws-2', name: 'Sandbox Labs', role: 'owner', plan: 'free', created_at: now, updated_at: now }
  ]
  const projects = [
    { id: 'proj-1', name: 'Checkout API', description: 'Core payment & order orchestration', created_at: now, updated_at: now },
    { id: 'proj-2', name: 'Web Dashboard', description: 'Customer portal frontend', created_at: now, updated_at: now }
  ]
  const scans = [
    {
      id: 'scan-1',
      workspaceId: 'ws-1',
      projectId: 'proj-1',
      requestedBy: 'user-1',
      source: 'browser',
      url: 'checkout-api',
      branch: 'main',
      status: 'succeeded',
      step: null,
      errorMessage: null,
      createdAt: now,
      updatedAt: now,
      startedAt: now,
      finishedAt: now
    }
  ]

  await page.route('**/api/**', route => {
    const url = new URL(route.request().url())
    if (!url.pathname.startsWith('/api/')) return route.fallback()
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

    if (url.pathname.endsWith('/workspaces')) return json({ success: true, workspaces })
    if (url.pathname.endsWith('/projects')) return json({ success: true, projects })
    if (url.pathname.endsWith('/scans/scan-1/report')) {
      return json({
        success: true,
        report: {
          schemaVersion: '1.3.0',
          generatedAt: now,
          analysers: {},
          history: null,
          findings,
          improvements: []
        }
      })
    }
    if (url.pathname.endsWith('/scans/scan-1/graph')) return json({ success: true, graph })
    if (url.pathname.endsWith('/scans/scan-1')) return json({ success: true, scan: scans[0] })
    if (url.pathname.endsWith('/scans')) return json({ success: true, scans })
    if (url.pathname.includes('/tokens')) return json({ success: true, tokens: [] })
    if (url.pathname.includes('/weekly-digest')) return json({ success: true, config: { enabled: false, weekday: 1, hourUtc: 9, recipients: [] } })
    return json({ success: true })
  })
}

async function openWorkspace(page: Page, locale = 'en', theme: 'dark' | 'light' = 'dark') {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await mockApp(page, { theme })
  await page.goto('/' + locale + '/w/ws-1/projects/proj-1/graph?scan=scan-1')
  await expect(page.getByTestId('workspace-inspector')).toBeVisible({ timeout: 15000 })
  await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-ready', 'true', { timeout: 20000 })
  await expect.poll(async () => (await page.getByTestId('dashboard-sidebar').boundingBox())?.width).toBe(68)
}


const shotsDir = process.env.WORKSPACE_HOTFIX_SHOTS_DIR

async function shot(page: Page, name: string) {
  if (!shotsDir) return
  mkdirSync(shotsDir, { recursive: true })
  await page.mouse.move(2, 898)
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(700)
  await page.screenshot({ path: join(shotsDir, name), fullPage: false, animations: 'allow' })
}

async function openLarge(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await mockApp(page, { theme: 'dark' })
  await page.route('**/api/**/scans/scan-1/graph**', route => {
    const url = new URL(route.request().url())
    if (url.searchParams.get('level') !== 'module') return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        graph: {
          level: 'module', depth: 2, totalNodes: 78, totalEdges: 1357,
          moduleCount: folders.length, interModuleEdgeCount: folders.length - 1,
          modules: folders.map(folder => ({
            id: 'src/' + folder, name: folder, path: 'src/' + folder,
            fileCount: 13, symbolCount: 0, findingCount: 0, highestSeverity: null
          })),
          edges: folders.slice(1).map(folder => ({
            source: 'src/' + folders[0], target: 'src/' + folder, weight: 1, edgeCount: 1
          }))
        }
      })
    })
  })
  await page.goto('/en/w/ws-1/projects/proj-1/graph?scan=scan-1')
  await expect(page.getByTestId('workspace-inspector')).toBeVisible({ timeout: 15000 })
  await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-ready', 'true', { timeout: 20000 })
}

async function expectFocused(page: Page, path: string) {
  const node = page.locator('.vue-flow__node[data-id="file:' + path + '"]')
  await expect(node.locator('.overview-node.is-selected, .linear-pill.is-selected')).toBeVisible()
  await expect(page.getByTestId('graph-finding-focus-notice')).toContainText(path)
  await expect.poll(async () => node.evaluate(el => {
    const mark = (el.querySelector('.kind-mark') ?? el).getBoundingClientRect()
    const canvas = document.querySelector('[data-testid="graph-canvas"]')!.getBoundingClientRect()
    const dx = Math.abs((mark.left + mark.right) / 2 - (canvas.left + canvas.right) / 2)
    const cy = (mark.top + mark.bottom) / 2
    return dx < 40 && cy > canvas.top + 80 && cy < canvas.bottom - 40 &&
      Math.abs(cy - (canvas.top + canvas.bottom) / 2) < 100
  }), { timeout: 10000 }).toBe(true)
}

test('78 files and 1357 links render, keep the header pinned, and focus findings on the map', async ({ page }) => {
  test.setTimeout(90000)
  const errors: string[] = []
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('pageerror', error => errors.push(error.message))
  expect(graph.nodes.filter((node: { kind: string }) => node.kind === 'file')).toHaveLength(78)
  expect(graph.edges).toHaveLength(1357)

  await openLarge(page)
  await expect(page.getByTestId('graph-level-full')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('workspace-graph-stats')).toContainText('78 files')
  await expect(page.getByTestId('workspace-graph-stats')).toContainText(/1,?357 links/)
  await expect(page.locator('.vue-flow__node[data-node-kind="file"]')).toHaveCount(78)
  await expect(page.getByTestId('graph-edge-cap-notice')).toBeVisible()
  await expect.poll(async () => page.evaluate(() => {
    const canvas = document.querySelector('[data-testid="graph-canvas"]')!.getBoundingClientRect()
    const nodes = Array.from(document.querySelectorAll('.vue-flow__node[data-node-kind="file"]')).filter(el => {
      const b = el.getBoundingClientRect()
      const x = (b.left + b.right) / 2
      const y = (b.top + b.bottom) / 2
      return b.width > 0 && x >= canvas.left && x <= canvas.right && y >= canvas.top &&
        y <= Math.min(canvas.bottom, window.innerHeight) && getComputedStyle(el).visibility !== 'hidden'
    }).length
    const edges = Array.from(document.querySelectorAll('.vue-flow__edge-path')).filter(el => {
      const b = el.getBoundingClientRect()
      return Boolean(el.getAttribute('d')) && b.bottom > canvas.top && b.top < Math.min(canvas.bottom, window.innerHeight) &&
        getComputedStyle(el).stroke !== 'none'
    }).length
    return nodes >= 60 && edges > 0
  }), { timeout: 10000 }).toBe(true)
  expect(await page.locator('.vue-flow__edge').count()).toBeLessThanOrEqual(1000)
  await shot(page, '01-large-graph-dark.png')

  const header = page.locator('.graph-level-bar')
  const toolbar = page.locator('.ws-page .floating-bar')
  const before = (await header.boundingBox())!
  const toolbarBefore = (await toolbar.boundingBox())!
  const body = page.locator('.ws-inspector__body')
  await body.hover()
  for (let i = 0; i < 12; i++) {
    await page.mouse.wheel(0, 1200)
    await page.waitForTimeout(80)
  }
  await body.evaluate(el => { el.scrollTop = el.scrollHeight })
  await expect.poll(() => body.evaluate(el => el.scrollTop)).toBeGreaterThan(0)
  await expect.poll(() => body.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThanOrEqual(2)
  await expect(header).toBeVisible()
  const after = (await header.boundingBox())!
  const toolbarAfter = (await toolbar.boundingBox())!
  expect(after.y).toBeCloseTo(before.y, 1)
  expect(toolbarAfter.y).toBeCloseTo(toolbarBefore.y, 1)
  const gap = toolbarAfter.y - (after.y + after.height)
  expect(gap).toBeGreaterThanOrEqual(0)
  expect(gap).toBeLessThanOrEqual(32)
  const layout = await page.evaluate(() => ({
    windowY: window.scrollY,
    pageHeight: document.querySelector('.ws-page')!.getBoundingClientRect().height,
    documentHeight: document.documentElement.scrollHeight,
    canvasScroll: document.querySelector('.ws-canvas-pane')!.scrollTop
  }))
  expect(layout.windowY).toBe(0)
  expect(layout.canvasScroll).toBe(0)
  expect(layout.pageHeight).toBeLessThanOrEqual(900)
  expect(layout.documentHeight).toBeLessThanOrEqual(900)
  await shot(page, '02-findings-scrolled-pinned-header.png')

  const last = page.getByTestId('inspector-finding-finding-0')
  await last.locator('.ws-finding__head').click()
  const beforeTransform = await page.locator('.vue-flow__transformationpane').getAttribute('style')
  await last.getByTestId('inspector-show-on-map').click()
  await expectFocused(page, paths[77]!)
  expect(await page.locator('.vue-flow__transformationpane').getAttribute('style')).not.toBe(beforeTransform)
  await shot(page, '03-show-on-map-focused.png')

  // Repeating the same action after fitting the whole graph must focus the file again.
  await page.getByRole('button', { name: 'Fit to view' }).click()
  await page.waitForTimeout(500)
  await last.getByTestId('inspector-show-on-map').click()
  await page.waitForTimeout(600)
  await expectFocused(page, paths[77]!)

  // Module overview switches to the full graph and selects the requested file.
  await page.getByTestId('graph-level-module').click()
  await expect(page.getByTestId('graph-level-module')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-ready', 'true')
  const other = page.getByTestId('inspector-finding-finding-1')
  await other.locator('.ws-finding__head').click()
  await other.getByTestId('inspector-show-on-map').click()
  await expect(page.getByTestId('graph-level-full')).toHaveAttribute('aria-pressed', 'true')
  await expectFocused(page, paths[76]!)

  // The separate Findings tab also returns to the map and focuses its file.
  await page.getByTestId('workspace-tab-findings').click()
  const findingCard = page.locator('.ws-fcard').filter({ hasText: paths[75]! }).first()
  await expect(findingCard).toBeVisible()
  const showButton = findingCard.getByRole('button', { name: 'Show on map' })
  if (!(await showButton.isVisible())) await findingCard.locator('button').first().click()
  await showButton.click()
  await expect(page.getByTestId('workspace-map-shell')).toBeVisible()
  await expectFocused(page, paths[75]!)

  expect(errors).toEqual([])
})
