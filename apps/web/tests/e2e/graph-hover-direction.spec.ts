import { expect, test, type Page } from '@playwright/test'
import { mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const now = new Date().toISOString()
const webRoot = resolve(import.meta.dirname ?? '.', '../..')
const graph = JSON.parse(readFileSync(resolve(webRoot, 'tests/e2e/fixtures/dense-graph.test-only.json'), 'utf8'))

async function mockApp(page: Page, theme: 'dark' | 'light') {
  await page.addInitScript(t => {
    localStorage.setItem('atlasmith-theme', t)
    sessionStorage.setItem('e2e-init', '1')
    localStorage.removeItem('atlasmith.viewer.graphStyle')
    localStorage.setItem('structura-auth-session-v2', JSON.stringify({ token: 'e2e-token', expiresAt: new Date(Date.now() + 3600e3).toISOString(), user: { id: 'user-1', fullName: 'Z', email: 'z@example.test', company: 'A', accountType: 'team', verified: true, createdAt: new Date().toISOString() } }))
  }, theme)
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url())
    if (!url.pathname.startsWith('/api/')) return route.fallback()
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    if (url.pathname.endsWith('/workspaces')) return json({ success: true, workspaces: [{ id: 'ws-1', name: 'Core', role: 'owner', plan: 'pro', created_at: now, updated_at: now }] })
    if (url.pathname.endsWith('/projects')) return json({ success: true, projects: [{ id: 'proj-1', name: 'Checkout API', description: '', created_at: now, updated_at: now }] })
    if (url.pathname.endsWith('/scans/scan-1/report')) return json({ success: true, report: { schemaVersion: '1.3.0', generatedAt: now, analysers: {}, history: null, findings: [], improvements: [] } })
    if (url.pathname.endsWith('/scans/scan-1/graph')) return json({ success: true, graph })
    if (url.pathname.endsWith('/scans/scan-1')) return json({ success: true, scan: { id: 'scan-1', workspaceId: 'ws-1', projectId: 'proj-1', status: 'succeeded', source: 'browser', createdAt: now, updatedAt: now } })
    if (url.pathname.endsWith('/scans')) return json({ success: true, scans: [{ id: 'scan-1', workspaceId: 'ws-1', projectId: 'proj-1', requestedBy: 'user-1', source: 'browser', url: 'checkout-api', branch: 'main', status: 'succeeded', step: null, errorMessage: null, createdAt: now, updatedAt: now, startedAt: now, finishedAt: now }] })
    return json({ success: true })
  })
}

async function open(page: Page, locale = 'en', theme: 'dark' | 'light' = 'dark', initialStyle?: 'cluster') {
  await page.setViewportSize({ width: 1440, height: 900 })
  await mockApp(page, theme)
  if (initialStyle) {
    // mockApp clears the saved style; set it afterwards so the graph renders this style first.
    await page.addInitScript(style => localStorage.setItem('atlasmith.viewer.graphStyle', style), initialStyle)
  }
  await page.goto('/' + locale + '/w/ws-1/projects/proj-1/graph?scan=scan-1')
  await page.getByTestId('graph-canvas').waitFor({ timeout: 20000 })
  if (initialStyle) return
  await page.waitForTimeout(1500)
}



async function choose(page: Page, style: string) {
  await page.getByTestId('graph-style-trigger').click()
  await page.getByTestId('layout-' + style).click()
  await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-layout', style)
  await page.waitForTimeout(900)
}

const ROUTER = 'file:src/router/index.ts'
const node = (page: Page, id: string) => page.locator('.vue-flow__node[data-id="' + id + '"]')
/** Inner node element carrying the direction classes. */
const inner = (page: Page, id: string) => node(page, id).locator('.overview-node, .linear-pill, .style-node')
const edge = (page: Page, source: string, target: string) =>
  page.locator('.vue-flow__edge[data-id^="bundle:' + source + '>' + target + ':"] > g')

async function shot(page: Page, name: string, clip?: { x: number; y: number; width: number; height: number }) {
  if (process.env.HOVER_DIRECTION_SHOTS !== '1') return
  const dir = process.env.HOVER_DIRECTION_SHOTS_DIR || 'test-results/hover-direction'
  mkdirSync(dir, { recursive: true })
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(700)
  await page.screenshot({ path: join(dir, name), clip, animations: 'allow' })
}

async function expectLegendClear(page: Page, id = ROUTER) {
  await expect.poll(async () => {
    return page.evaluate((nodeId) => {
      const legend = document.querySelector('[data-testid="direction-legend"]')
      const canvas = document.querySelector('.canvas[data-testid="graph-canvas"]')
      const el = document.querySelector('.vue-flow__node[data-id="' + CSS.escape(nodeId) + '"]')
      if (!legend || !canvas || !el) return ['legend, canvas or node missing']
      const l = legend.getBoundingClientRect()
      const c = canvas.getBoundingClientRect()
      const problems: string[] = []
      if (l.left < c.left - 1 || l.top < c.top - 1 || l.right > c.right + 1 || l.bottom > c.bottom + 1) problems.push('legend outside canvas')
      for (const part of el.querySelectorAll('.kind-mark, .style-node, .linear-pill, .label, .entry-tag, .role-caption')) {
        const r = part.getBoundingClientRect()
        if (!r.width || !r.height) continue
        let visible = true
        for (let p: Element | null = part; p && p !== el; p = p.parentElement) {
          const style = getComputedStyle(p)
          if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') visible = false
        }
        if (!visible) continue
        if (l.left < r.right && l.right > r.left && l.top < r.bottom && l.bottom > r.top) {
          problems.push('legend overlaps ' + part.getAttribute('class'))
        }
      }
      return problems
    }, id)
  }).toEqual([])
}

async function expectRouterDirections(page: Page, usedBy = '1') {
  // A click on Radial re-centres the view on the file, which redraws its links; elsewhere the
  // same drawn links carry the direction classes.
  if ((await edge(page, 'file:src/main.ts', ROUTER).count()) > 0) {
    await expect(edge(page, ROUTER, 'file:src/views/HomeView.vue')).toHaveClass(/is-dir-out\b/)
    await expect(edge(page, ROUTER, 'file:src/router/guards.ts')).toHaveClass(/is-dir-out\b/)
  }
  expect(await page.locator('.vue-flow__edge > g.is-dir-out').count()).toBeGreaterThan(0)
  await expect(inner(page, ROUTER)).toHaveClass(/is-dir-anchor/)
  if ((await inner(page, 'file:src/main.ts').count()) > 0) await expect(inner(page, 'file:src/main.ts')).toHaveClass(/is-dir-in/)
  await expect(inner(page, 'file:src/views/HomeView.vue')).toHaveClass(/is-dir-out/)
  // An unrelated file and its link dim.
  expect(await page.locator('.vue-flow__node .is-dir-none').count()).toBeGreaterThan(0)
  const legend = page.getByTestId('direction-legend')
  await expect(legend).toBeVisible()
  await expect(page.getByTestId('direction-legend-uses')).toContainText('6')
  await expect(page.getByTestId('direction-legend-usedby')).toContainText(usedBy)
  await expectLegendClear(page)
  // Arrowheads on highlighted edges.
  await expect(edge(page, ROUTER, 'file:src/views/HomeView.vue').locator('path.dir-arrow')).toHaveCount(1)
}

for (const style of ['radial', 'linear', 'layered', 'tree', 'cluster', 'chord', 'flow']) {
  test(style + ': hovering a node separates outgoing (amber, solid) from incoming (blue, dashed) links', async ({ page }) => {
    await open(page)
    await choose(page, style)
    await node(page, ROUTER).hover()
    await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-direction-active', 'true')
    await expectRouterDirections(page)
    const dash = async (s: string, t: string) => edge(page, s, t).locator('.vue-flow__edge-path').evaluate(el => getComputedStyle(el).strokeDasharray)
    expect(await dash('file:src/main.ts', ROUTER)).not.toBe('none')
    if (style !== 'flow') expect(await dash(ROUTER, 'file:src/views/HomeView.vue')).toBe('none')
    const stroke = async (s: string, t: string) => edge(page, s, t).locator('.vue-flow__edge-path').evaluate(el => getComputedStyle(el).stroke)
    expect(await stroke('file:src/main.ts', ROUTER)).not.toBe(await stroke(ROUTER, 'file:src/views/HomeView.vue'))
    await page.mouse.move(4, 890)
    await expect(page.getByTestId('direction-legend')).toHaveCount(0)
  })
}

test('keyboard focus shows the same direction highlight', async ({ page }) => {
  await open(page)
  await inner(page, ROUTER).focus()
  await expectRouterDirections(page)
  await expect(page.getByTestId('direction-legend')).toHaveAttribute('data-pinned', 'false')
})

test('reduced motion: arrows and colours stay, flow dots are not drawn', async ({ page }) => {
  await open(page)
  await node(page, ROUTER).hover()
  await expect(edge(page, ROUTER, 'file:src/views/HomeView.vue').locator('.dir-flow').first()).toBeAttached()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.mouse.move(4, 890)
  await node(page, ROUTER).hover()
  await expectRouterDirections(page)
  await expect(page.locator('.dir-flow')).toHaveCount(0)
})

test('click pins the highlight; it survives mouse-out and zoom; Esc, empty click, same click and × clear it', async ({ page }) => {
  await open(page)
  const canvas = page.getByTestId('graph-canvas')
  await node(page, ROUTER).click()
  await page.mouse.move(4, 890)
  await expect(canvas).toHaveAttribute('data-direction-pinned', 'true')
  // Radial click re-centres on the file and shows its uses side; counts still use the full graph.
  await expectRouterDirections(page, '1')
  await expect(page.getByTestId('direction-legend-hidden')).toHaveText('1 link not shown here')
  // Existing click behaviour: the details panel opens for the clicked file.
  await expect(page.getByTestId('node-detail')).toContainText('index.ts')
  await expect(page.getByTestId('direction-legend')).toHaveAttribute('data-pinned', 'true')
  await expect(page.getByTestId('direction-legend-name')).toHaveText('src/router/index.ts')
  await page.getByTestId('zoom-in').click()
  await page.mouse.move(4, 890)
  await expect(canvas).toHaveAttribute('data-direction-pinned', 'true')

  await page.keyboard.press('Escape')
  await expect(canvas).not.toHaveAttribute('data-direction-pinned', 'true')

  await node(page, ROUTER).click()
  await page.mouse.move(4, 890)
  await expect(canvas).toHaveAttribute('data-direction-pinned', 'true')
  await node(page, ROUTER).click()
  await page.mouse.move(4, 890)
  await expect(canvas).not.toHaveAttribute('data-direction-pinned', 'true')

  await node(page, ROUTER).click()
  await page.mouse.move(4, 890)
  await expect(canvas).toHaveAttribute('data-direction-pinned', 'true')
  await page.getByTestId('direction-legend-clear').click()
  await expect(canvas).not.toHaveAttribute('data-direction-pinned', 'true')
})

test('clicking another node moves the pin; clicking empty canvas clears it', async ({ page }) => {
  await open(page)
  const canvas = page.getByTestId('graph-canvas')
  await node(page, ROUTER).click()
  await page.mouse.move(4, 890)
  await expect(page.getByTestId('direction-legend-name')).toHaveText('src/router/index.ts')
  await node(page, 'file:src/api/client.ts').click()
  await page.mouse.move(4, 890)
  await expect(canvas).toHaveAttribute('data-direction-pinned', 'true')
  await expect(page.getByTestId('direction-legend-name')).toHaveText('src/api/client.ts')
  await expect(inner(page, 'file:src/api/client.ts')).toHaveClass(/is-dir-anchor/)
  await expect(page.getByTestId('node-detail')).toContainText('client.ts')
  // Empty canvas: a corner of the pane away from nodes.
  const box = (await canvas.boundingBox())!
  await page.mouse.click(box.x + 30, box.y + box.height - 120)
  await expect(canvas).not.toHaveAttribute('data-direction-pinned', 'true')
})

test('keyboard Enter/Space on a focused node pins where that key selects', async ({ page }) => {
  await open(page)
  const canvas = page.getByTestId('graph-canvas')
  await inner(page, ROUTER).focus()
  await page.keyboard.press('Space')
  await page.mouse.move(4, 890)
  await expect(canvas).toHaveAttribute('data-direction-pinned', 'true')
  await expect(page.getByTestId('node-detail')).toContainText('index.ts')
})

test('Matrix: hovering a row header lights its row (outgoing) and column (incoming); click pins; Esc clears', async ({ page }) => {
  await open(page)
  await choose(page, 'matrix')
  const canvas = page.getByTestId('graph-canvas')
  const files = page.getByTestId('matrix-mode-files')
  if ((await files.getAttribute('aria-pressed')) !== 'true') await files.click()
  const row = page.locator('[data-testid="matrix-row"][data-id="' + ROUTER + '"]')
  await row.hover()
  await expect(page.locator('.mx-row-head.is-dir-out')).toHaveCount(1)
  await expect(page.locator('.mx-col.is-dir-in')).toHaveCount(1)
  await expect(page.locator('.mx-cell.is-dir-out[data-testid="matrix-cell"]')).toHaveCount(6)
  await expect(page.locator('.mx-cell.is-dir-in[data-testid="matrix-cell"]')).toHaveCount(1)
  await expect(page.getByTestId('direction-legend-uses')).toContainText('6')
  await expect(page.getByTestId('direction-legend-usedby')).toContainText('1')
  await row.click()
  await page.mouse.move(4, 890)
  await expect(canvas).toHaveAttribute('data-direction-pinned', 'true')
  await expect(page.locator('.mx-row-head.is-dir-out')).toHaveCount(1)
  await expect(page.getByTestId('node-detail')).toContainText('index.ts')
  await page.keyboard.press('Escape')
  await expect(canvas).not.toHaveAttribute('data-direction-pinned', 'true')
})

test('large graph (78 files, 1000+ links): hover and pin stay responsive and keep edges mounted', async ({ page }) => {
  const originalNodes = graph.nodes, originalEdges = graph.edges, originalSummary = graph.summary
  const template = originalNodes.find((n: { kind: string }) => n.kind === 'file')
  const edgeTemplate = originalEdges.find((edge: { type: string }) => edge.type === 'imports')
  const folders = ['api', 'components', 'services', 'stores', 'utils', 'views']
  const paths = Array.from({ length: 78 }, (_, i) => i === 0 ? 'src/main.ts' : 'src/' + folders[i % 6] + '/file-' + String(i).padStart(2, '0') + '.ts')
  graph.nodes = paths.map((path: string) => ({ ...template, id: 'file:' + path, path, label: path.split('/').pop(), module: undefined }))
  graph.edges = []
  for (let step = 1; step < 78 && graph.edges.length < 1357; step++) {
    for (let i = 0; i < 78 && graph.edges.length < 1357; i++) {
      graph.edges.push({ ...edgeTemplate, source: 'file:' + paths[i], target: 'file:' + paths[(i + step) % 78] })
    }
  }
  graph.summary = { nodes: 78, edges: 1357, files: 78 }
  delete graph.architecture
  try {
    await open(page, 'en', 'dark', 'cluster')
    const canvas = page.getByTestId('graph-canvas')
    await expect(canvas).toHaveAttribute('data-layout', 'cluster')
    await expect(canvas.locator('.fit-frame')).toHaveAttribute('data-fitted-layout', 'cluster', { timeout: 20000 })
    await expect.poll(() => canvas.evaluate(el => {
      const edges = el.querySelectorAll('.vue-flow__edge').length
      const rendered = el.querySelectorAll('.vue-flow__edge .vue-flow__edge-path').length
      const files = el.querySelectorAll('.vue-flow__node[data-node-kind="file"]').length
      return files === 78 && edges > 0 && edges === Number(el.getAttribute('data-visible-edges')) && rendered === edges
    })).toBe(true)
    expect(await page.locator('.vue-flow__edge').count()).toBeLessThanOrEqual(1000)
    const stable = await canvas.evaluate(el => { (el as any).__e = el.querySelector('.vue-flow__edge'); return Boolean((el as any).__e) })
    expect(stable).toBe(true)
    const target = page.locator('.vue-flow__node[data-node-kind="file"]').filter({ has: page.locator('.style-node') }).nth(3)
    await target.hover({ force: true })
    await expect(canvas).toHaveAttribute('data-direction-active', 'true')
    await target.click({ force: true })
    await page.mouse.move(4, 890)
    await expect(canvas).toHaveAttribute('data-direction-pinned', 'true')
    await expect(page.getByTestId('direction-legend')).toHaveAttribute('data-pinned', 'true')
    await expect(canvas.locator('.fit-frame')).toHaveAttribute('data-fitted-layout', 'cluster')
    const zoom = () => canvas.evaluate(el => new DOMMatrixReadOnly(getComputedStyle(el.querySelector('.vue-flow__transformationpane')!).transform).a)
    const beforeZoom = await zoom()
    expect(beforeZoom).toBeGreaterThan(0)
    const fitFrame = canvas.locator('.fit-frame')
    await fitFrame.evaluate(el => el.removeAttribute('data-zoom-settled'))
    await page.getByTestId('zoom-in').click()
    await expect.poll(zoom).toBeGreaterThan(beforeZoom)
    await expect(fitFrame).toHaveAttribute('data-zoom-settled', 'true')
    await expect(canvas).toHaveAttribute('data-direction-pinned', 'true')
    expect(await canvas.evaluate(el => (el as any).__e.isConnected)).toBe(true)
    expect(await page.locator('.vue-flow__edge').count()).toBeLessThanOrEqual(1000)
  } finally {
    graph.nodes = originalNodes
    graph.edges = originalEdges
    graph.summary = originalSummary
  }
})

test('the full-graph counts and legend stay clear on hover, when panning and in Urdu', async ({ page }) => {
  await open(page)
  await node(page, ROUTER).hover()
  await expect(page.getByTestId('direction-legend-usedby')).toContainText('1')
  await expect(page.getByTestId('direction-legend-hidden')).toHaveCount(0)

  await node(page, ROUTER).click()
  await page.mouse.move(4, 890)
  await expect(page.getByTestId('direction-legend-hidden')).toHaveText('1 link not shown here')
  await page.waitForTimeout(700)
  await expectLegendClear(page)

  // Clearing the pin and hovering the same file in the recentred view reports the same full counts.
  await page.keyboard.press('Escape')
  await inner(page, ROUTER).locator('.kind-mark').hover({ force: true })
  await expect(page.getByTestId('direction-legend')).toHaveAttribute('data-pinned', 'false')
  await expect(page.getByTestId('direction-legend-usedby')).toContainText('1')
  await expect(page.getByTestId('direction-legend-hidden')).toHaveText('1 link not shown here')
  await expectLegendClear(page)

  await node(page, ROUTER).click()
  await page.mouse.move(4, 890)
  await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-direction-pinned', 'true')

  // Pan the pinned file toward the top of the canvas: the legend must flip or move aside.
  const canvas = (await page.getByTestId('graph-canvas').boundingBox())!
  const before = (await inner(page, ROUTER).locator('.kind-mark').boundingBox())!
  const startX = canvas.x + 40, startY = canvas.y + canvas.height - 140
  await page.mouse.move(startX, startY)
  await page.mouse.down()
  await page.mouse.move(startX, startY - Math.max(0, before.y - canvas.y - 30), { steps: 12 })
  await page.mouse.up()
  await page.mouse.move(4, 890)
  await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-direction-pinned', 'true')
  await expectLegendClear(page)

  await open(page, 'ur', 'dark')
  await choose(page, 'layered')
  await node(page, ROUTER).hover()
  await expect(page.getByTestId('direction-legend')).toHaveAttribute('dir', 'rtl')
  await expectLegendClear(page)
  await node(page, ROUTER).click()
  await page.mouse.move(4, 890)
  await expect(page.getByTestId('direction-legend')).toHaveAttribute('data-pinned', 'true')
  await expectLegendClear(page)
})

test('screenshots', async ({ page }) => {
  test.setTimeout(150000)
  test.skip(process.env.HOVER_DIRECTION_SHOTS !== '1', 'screenshots only on request')
  for (const theme of ['dark', 'light'] as const) {
    await open(page, 'en', theme)
    await node(page, ROUTER).hover()
    await expect(page.getByTestId('direction-legend')).toBeVisible()
    await shot(page, theme === 'dark' ? '01-radial-hover-dark.png' : '02-radial-hover-light.png')
    if (theme === 'dark') {
      const n = (await node(page, ROUTER).boundingBox())!
      const l = (await page.getByTestId('direction-legend').boundingBox())!
      const x = Math.max(0, Math.min(n.x, l.x) - 150)
      const y = Math.max(0, Math.min(n.y, l.y) - 60)
      await shot(page, '08-hover-legend-crop.png', { x, y, width: 520, height: 330 })
    }
    await choose(page, 'layered')
    await node(page, ROUTER).hover()
    await shot(page, theme === 'dark' ? '03-layered-hover-dark.png' : '04-layered-hover-light.png')
    await choose(page, 'matrix')
    const files = page.getByTestId('matrix-mode-files')
    if ((await files.getAttribute('aria-pressed')) !== 'true') await files.click()
    await page.locator('[data-testid="matrix-row"][data-id="' + ROUTER + '"]').hover()
    await shot(page, theme === 'dark' ? '05-matrix-hover-dark.png' : '06-matrix-hover-light.png')
  }
  await open(page, 'ur', 'dark')
  // Use the layered view, where the router is clearly separate from the centre file.
  await choose(page, 'layered')
  await node(page, ROUTER).hover()
  await expectRouterDirections(page)
  await expect.poll(async () => {
    const n = (await inner(page, ROUTER).boundingBox())!
    const l = (await page.getByTestId('direction-legend').boundingBox())!
    return l.x >= n.x + n.width || l.x + l.width <= n.x || l.y >= n.y + n.height || l.y + l.height <= n.y
  }).toBe(true)
  await shot(page, '07-urdu-rtl-hover.png')

  await open(page, 'en', 'dark')
  await node(page, ROUTER).click()
  await page.mouse.move(4, 890)
  await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-direction-pinned', 'true')
  await shot(page, '09-radial-pinned-dark.png')
  const n = (await node(page, ROUTER).boundingBox())!
  const l = (await page.getByTestId('direction-legend').boundingBox())!
  await shot(page, '11-pinned-legend-crop.png', { x: Math.max(0, Math.min(n.x, l.x) - 170), y: Math.max(0, Math.min(n.y, l.y) - 60), width: 560, height: 340 })

  await open(page, 'en', 'light')
  await choose(page, 'layered')
  await node(page, ROUTER).click()
  await page.mouse.move(4, 890)
  await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-direction-pinned', 'true')
  await shot(page, '10-layered-pinned-light.png')
})
