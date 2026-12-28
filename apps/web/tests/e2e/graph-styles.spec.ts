import { expect, test, type Page } from '@playwright/test'
import { mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'


const now = new Date().toISOString()
const webRoot = resolve(import.meta.dirname ?? '.', '../..')
const graph = JSON.parse(readFileSync(resolve(webRoot, 'tests/e2e/fixtures/dense-graph.test-only.json'), 'utf8'))

const findings = [
  {
    id: 'f-drift',
    section: 'violations',
    severity: 'critical',
    file: 'src/main.ts',
    line: 1,
    message: 'Architecture drift: "main" depends on "session" against the declared rules.',
    rule: 'architecture/deny-list',
    provenance: 'INFERRED'
  },
  {
    id: 'f-high',
    section: 'violations',
    severity: 'high',
    file: 'src/router/index.ts',
    message: 'Router is a busy connection point.',
    rule: 'graph/hotspot',
    provenance: 'EXTRACTED'
  },
  {
    id: 'f-medium',
    section: 'violations',
    severity: 'medium',
    file: 'src/stores/session.ts',
    message: 'Session and sign-in may loop.',
    rule: 'graph/cycle',
    provenance: 'INFERRED'
  },
  {
    id: 'f-unused',
    section: 'removals',
    severity: 'low',
    file: 'src/App.vue',
    message: 'File is not imported by any other file in the graph.',
    rule: 'graph/unused-file',
    provenance: 'INFERRED'
  }
]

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
    const method = route.request().method()
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

    if (method === 'DELETE' && url.pathname.endsWith('/workspaces/ws-1') && options.activeSubscriptionDelete) {
      return json(
        {
          success: false,
          code: 'ACTIVE_SUBSCRIPTION',
          message: "Cancel this workspace's active subscription in Plan & billing before deleting the workspace."
        },
        409
      )
    }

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

function addArchitecture() {
  const layers: Record<string, string[]> = {
    entry: ['src/main.ts', 'src/App.vue'],
    presentation: [],
    state: [],
    data: []
  }
  for (const n of graph.nodes) {
    if (n.kind !== 'file') continue
    if (n.path === 'src/main.ts' || n.path === 'src/App.vue') n.module = 'entry'
    else if (n.path.startsWith('src/stores/')) n.module = 'state'
    else if (n.path.startsWith('src/api/') || n.path.startsWith('src/utils/')) n.module = 'data'
    else n.module = 'presentation'
    if (!layers[n.module].includes(n.path)) layers[n.module].push(n.path)
  }
  // Mark an existing dependency as a declared rule break.
  const broken = graph.edges.find((e: { source: string; target: string }) => e.source === 'file:src/main.ts' && e.target === 'file:src/stores/session.ts')
  graph.schemaVersion = '1.1.0'
  graph.architecture = {
    config: 'architecture.yaml',
    modules: Object.entries(layers).map(([name, paths]) => ({ name, paths })),
    unassigned: [],
    findings: [{ from: 'entry', to: 'state', edgeKind: 'imports', file: 'src/main.ts', line: broken.span.start.line, rule: 'deny-list', provenance: 'EXTRACTED' }],
    summary: { violations: 1, unassignedFiles: 0 }
  }
}
addArchitecture()

async function choose(page: Page, style: string) {
  await page.getByTestId('graph-style-trigger').click()
  await page.getByTestId('layout-' + style).click()
  await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-layout', style)
  await expect(page.getByTestId('graph-style-menu')).toHaveCount(0)
}

async function shot(page: Page, name: string) {
  if (process.env.GRAPH_STYLES_SHOTS !== '1') return
  const dir = process.env.GRAPH_STYLES_SHOTS_DIR || 'test-results/graph-styles'
  mkdirSync(dir, { recursive: true })
  await page.mouse.move(720, 895)
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(900)
  await page.screenshot({ path: join(dir, name), animations: 'allow' })
}

for (const theme of ['dark', 'light'] as const) {
  test('Layered and Folder Tree graph styles persist in ' + theme + ' mode', async ({ page }) => {
    await openWorkspace(page, 'en', theme)
    const canvas = page.getByTestId('graph-canvas')
    await expect(canvas).toHaveAttribute('data-layout', 'radial')

    await choose(page, 'layered')
    await expect(page.getByTestId('graph-tier')).toHaveCount(5)
    await expect(page.getByTestId('graph-tier').first()).toContainText('entry')
    await expect(canvas.locator('[data-violation="true"]')).toHaveCount(1)
    await expect(canvas.getByTestId('workspace-edge-pulse').first()).toBeAttached()
    await expect(canvas.getByTestId('style-core-glow')).toBeVisible()
    const main = (await canvas.locator('.style-node[data-node-id="file:src/main.ts"]').boundingBox())!
    const api = (await canvas.locator('.style-node[data-node-id="file:src/api/client.ts"]').boundingBox())!
    expect(main.y).toBeLessThan(api.y)
    if (theme === 'light') {
      await expect(canvas.locator('.style-node[data-node-id="file:src/App.vue"]')).toHaveCSS('color', 'rgb(23, 41, 67)')
      await expect(page.getByTestId('graph-tier').first().locator('.tier-title')).toHaveCSS('color', 'rgb(23, 41, 67)')
    }
    await shot(page, theme === 'dark' ? '01-layered-dark.png' : '02-layered-light.png')

    await page.reload()
    await expect(canvas).toHaveAttribute('data-layout', 'layered', { timeout: 20000 })

    await choose(page, 'tree')
    await expect(page.getByTestId('style-folder').filter({ hasText: 'router/' })).toBeVisible()
    await expect(canvas.locator('[data-testid="folder-tree-branch"]').first()).toBeAttached()
    await expect(canvas.locator('[data-route="tree"]').first()).toBeAttached()
    await expect(canvas.getByTestId('workspace-edge-pulse').first()).toBeAttached()
    if (theme === 'dark') await shot(page, '03-folder-tree-dark.png')

    await page.reload()
    await expect(canvas).toHaveAttribute('data-layout', 'tree', { timeout: 20000 })

    await choose(page, 'linear')
    await expect(canvas.locator('.linear-pill').first()).toBeVisible()
    await choose(page, 'radial')
    await expect(canvas.locator('.overview-node').first()).toBeVisible()
    await expect.poll(async () => (await page.getByTestId('dashboard-sidebar').boundingBox())?.width).toBe(68)
  })
}

test('all graph styles keep nodes and edges mounted during hover, selection, pan and zoom', async ({ page }) => {
  await openWorkspace(page)
  const canvas = page.getByTestId('graph-canvas')
  for (const style of ['radial', 'linear', 'layered', 'tree']) {
    await choose(page, style)
    await expect(canvas.getByTestId('workspace-edge-pulse').first()).toBeAttached()
    if (style === 'radial') {
      const orbit = canvas.getByTestId('workspace-living-nucleus')
      await expect(orbit).toBeAttached()
      expect(await orbit.evaluate(el => el.namespaceURI)).toBe('http://www.w3.org/1999/xhtml')
      expect(await orbit.evaluate(el => Boolean(el.closest('svg')))).toBe(false)
    }
    await page.waitForTimeout(500)
    const result = await canvas.evaluate(async (el) => {
      const edge = el.querySelector('.vue-flow__edge')
      const node = el.querySelector('.overview-node, .linear-pill, .style-node')
      if (!edge || !node) return false
      ;(el as any).__stableEdge = edge
      ;(el as any).__stableNode = node
      return true
    })
    expect(result).toBe(true)
    const node = canvas.locator('.overview-node, .linear-pill, .style-node').nth(1)
    await node.hover()
    await page.getByTestId('zoom-in').click()
    await page.getByTestId('zoom-fit').click()
    await page.waitForTimeout(300)
    expect(await canvas.evaluate(el => (el as any).__stableEdge.isConnected && (el as any).__stableNode.isConnected)).toBe(true)
    const dashAnimations = await canvas.evaluate(el =>
      el.getAnimations({ subtree: true }).filter(a => {
        const effect = a.effect as KeyframeEffect | null
        return effect?.getKeyframes().some(k => 'strokeDashoffset' in k || 'strokeDasharray' in k || 'filter' in k || 'boxShadow' in k)
      }).length
    )
    expect(dashAnimations).toBe(0)
  }
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(canvas.getByTestId('workspace-edge-pulse')).toHaveCount(0)
  await expect.poll(() => canvas.evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0)
});

test('Graph style picker supports Urdu RTL and narrow panes', async ({ page }) => {
  await openWorkspace(page, 'ur', 'dark')
  await choose(page, 'layered')
  const trigger = page.getByTestId('graph-style-trigger')
  await expect(trigger).toContainText('تہہ دار')
  await trigger.click()
  const menu = page.getByTestId('graph-style-menu')
  await expect(menu).toBeVisible()
  await expect(menu).toHaveAttribute('role', 'menu')
  await expect(page.getByTestId('layout-switch')).toHaveAttribute('dir', 'rtl')
  await expect(menu.getByRole('menuitemradio')).toHaveCount(8)

  const issues = await page.evaluate(() => {
    const out: string[] = []
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('.graph-style-picker button, .graph-style-picker .option-title, .graph-style-picker .option-desc, .tier-title, .tier-count'))) {
      const s = getComputedStyle(el)
      if (s.letterSpacing !== 'normal' && parseFloat(s.letterSpacing) !== 0) out.push('spacing: ' + el.textContent)
      if (s.textTransform !== 'none') out.push('transform: ' + el.textContent)
      if (parseFloat(s.lineHeight) < parseFloat(s.fontSize) * 1.6) out.push('line-height: ' + el.textContent + ' ' + s.lineHeight)
    }
    return out
  })
  expect(issues).toEqual([])

  if (process.env.GRAPH_STYLES_SHOTS === '1') {
    const dir = process.env.GRAPH_STYLES_SHOTS_DIR || 'test-results/graph-styles'
    mkdirSync(dir, { recursive: true })
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(500)
    const bar = (await page.locator('.ws-page .floating-bar').boundingBox())!
    const popup = (await menu.boundingBox())!
    const x = Math.max(0, Math.min(bar.x, popup.x) - 12)
    const y = Math.max(0, Math.min(bar.y, popup.y) - 12)
    const right = Math.min(1440, Math.max(bar.x + bar.width, popup.x + popup.width) + 12)
    const bottom = Math.min(900, Math.max(bar.y + bar.height, popup.y + popup.height) + 12)
    const parts = [{ data: await page.screenshot({ clip: { x, y, width: right - x, height: bottom - y } }), width: right - x, height: bottom - y }]
    for (const selector of ['.ws-page .vue-flow__panel.zoom', '.ws-page footer.status']) {
      const loc = page.locator(selector).first()
      const b = (await loc.boundingBox())!
      parts.push({ data: await loc.screenshot(), width: b.width, height: b.height })
    }
    const sheet = await page.context().newPage()
    try {
      const width = Math.ceil(Math.max(parts[0]!.width + parts[1]!.width + 20, parts[2]!.width) + 48)
      const height = Math.ceil(Math.max(parts[0]!.height, parts[1]!.height) + parts[2]!.height + 68)
      await sheet.setViewportSize({ width, height })
      const img = (p: typeof parts[number]) => '<img style="display:block;width:' + p.width + 'px;height:' + p.height + 'px" src="data:image/png;base64,' + p.data.toString('base64') + '">'
      await sheet.setContent('<html><body style="margin:0;padding:24px;background:#0b1220;display:flex;flex-direction:column;align-items:flex-end;gap:20px;box-sizing:border-box">' +
        '<div style="display:flex;align-items:flex-start;justify-content:flex-end;gap:20px;width:100%">' + img(parts[1]!) + img(parts[0]!) + '</div>' +
        img(parts[2]!) + '</body></html>')
      await sheet.evaluate(() => Promise.all(Array.from(document.images).map(image => image.decode())))
      await sheet.screenshot({ path: join(dir, '04-urdu-rtl-controls-crop.png'), fullPage: true })
    } finally {
      await sheet.close()
    }
  }

  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(trigger).toBeFocused()
  await choose(page, 'tree')
  await page.setViewportSize({ width: 800, height: 900 })
  await trigger.click()
  await expect(menu).toBeVisible()
  const box = (await menu.boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(800)
  await page.getByTestId('layout-layered').click()
  await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-layout', 'layered')
});

test('Graph style options remain clickable above the footer in narrow and short Urdu panes', async ({ page }) => {
  await openWorkspace(page, 'ur', 'dark')
  await choose(page, 'tree')
  for (const size of [{ width: 800, height: 900 }, { width: 800, height: 560 }, { width: 1440, height: 900 }]) {
    await page.setViewportSize(size)
    await page.getByTestId('graph-style-trigger').click()
    const menu = page.getByTestId('graph-style-menu')
    await expect(menu).toBeVisible()
    await expect.poll(async () => menu.evaluate(el => {
      const viewer = el.closest('.viewer')!.getBoundingClientRect()
      const box = el.getBoundingClientRect()
      return box.bottom <= Math.min(viewer.bottom, window.innerHeight) + 1
    })).toBe(true)
    for (const style of ['radial', 'linear', 'layered', 'tree', 'cluster', 'matrix', 'chord', 'flow']) {
      const option = page.getByTestId('layout-' + style)
      await option.scrollIntoViewIfNeeded()
      await expect.poll(() => option.evaluate(el => {
        const box = el.getBoundingClientRect()
        const menuBox = el.closest('[role="menu"]')!.getBoundingClientRect()
        const top = Math.max(box.top, menuBox.top)
        const bottom = Math.min(box.bottom, menuBox.bottom)
        if (bottom <= top) return false
        const hit = document.elementFromPoint(box.left + box.width / 2, (top + bottom) / 2)
        return !!hit && el.contains(hit)
      })).toBe(true)
      await option.click({ trial: true })
    }
    await page.getByTestId('layout-layered').click()
    await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-layout', 'layered')
  }
});

async function pr2Shot(page: Page, name: string, keepPointer = false) {
  const dir = process.env.GRAPH_STYLES_PR2_SHOTS_DIR
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  if (!keepPointer) await page.mouse.move(720, 895)
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(700)
  await page.screenshot({ path: join(dir, name), animations: 'allow' })
}

for (const theme of ['dark', 'light'] as const) {
  test('Cluster and Matrix graph styles inspect dependencies and persist in ' + theme + ' mode', async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    const original = graph.edges
    const originalSummary = graph.summary
    const first = original.find((edge: { source: string; target: string }) => edge.source === 'file:src/router/index.ts' && edge.target === 'file:src/router/guards.ts')
    graph.edges = [...original, { ...first, source: first.target, target: first.source }]
    graph.summary = { ...originalSummary, edges: originalSummary.edges + 1 }
    try {
      await openWorkspace(page, 'en', theme)
      const canvas = page.getByTestId('graph-canvas')
      await choose(page, 'cluster')
      await expect(page.getByTestId('graph-cluster')).toHaveCount(9)
      await expect(canvas.locator('.style-node')).toHaveCount(24)
      await expect(canvas.locator('[data-route="cluster"]').first()).toBeAttached()
      await expect(canvas.getByTestId('workspace-edge-pulse').first()).toBeAttached()
      await expect(canvas.getByTestId('style-core-glow')).toBeVisible()
      if (theme === 'light') {
        await expect(page.getByTestId('graph-cluster-label').first().locator('.cluster-title')).toHaveCSS('color', 'rgb(23, 41, 67)')
      }
      await pr2Shot(page, theme === 'dark' ? '01-cluster-dark.png' : '02-cluster-light.png')

      await page.waitForTimeout(300)
      await canvas.evaluate(el => {
        ;(el as any).__clusterEdge = el.querySelector('.vue-flow__edge')
        ;(el as any).__clusterNode = el.querySelector('.style-node')
      })
      await canvas.locator('.style-node[data-node-id="file:src/router/index.ts"]').hover()
      expect(await canvas.evaluate(el => (el as any).__clusterEdge.isConnected && (el as any).__clusterNode.isConnected)).toBe(true)
      await page.reload()
      await expect(canvas).toHaveAttribute('data-layout', 'cluster', { timeout: 20000 })

      await choose(page, 'matrix')
      const matrix = page.locator('.dependency-matrix')
      await expect(matrix).toBeVisible()
      const cell = matrix.locator('[data-testid="matrix-cell"][data-source="file:src/main.ts"][data-target="file:src/stores/session.ts"]')
      await expect(cell).toHaveAttribute('data-relation', 'violation')
      await expect(matrix.locator('[data-relation="cycle"]').first()).toBeAttached()
      await expect(matrix.locator('[data-relation="uncertain"]').first()).toBeAttached()
      await expect(matrix.locator('[data-relation="normal"]').first()).toBeAttached()
      await cell.hover()
      const tooltip = page.getByTestId('matrix-tooltip')
      await expect(tooltip).toBeVisible()
      await expect(tooltip).toHaveAttribute('role', 'tooltip')
      await expect(tooltip).toContainText('src/main.ts')
      await expect(tooltip).toContainText('src/stores/session.ts')
      await expect(matrix.locator('.mx-row-head.is-cross')).toHaveCount(1)
      await expect(matrix.locator('.mx-col.is-cross')).toHaveCount(1)
      if (theme === 'light') await expect(matrix).toHaveCSS('background-color', 'rgb(248, 250, 252)')
      await pr2Shot(page, theme === 'dark' ? '03-matrix-dark.png' : '04-matrix-light.png', true)

      await cell.click()
      await expect(cell).toHaveAttribute('aria-selected', 'true')
      const inspector = page.locator('.viewer .inspector')
      await expect(inspector).toHaveClass(/is-open/)
      await expect(inspector).toContainText(/EXTRACTED|Extracted|extracted/)

      await matrix.locator('[data-testid="matrix-row"][data-id="file:src/router/index.ts"]').click()
      await expect(inspector).toContainText('src/router/index.ts')
      await matrix.locator('[data-testid="matrix-col"][data-id="file:src/api/client.ts"]').click()
      await expect(inspector).toContainText('src/api/client.ts')

      await page.reload()
      await expect(canvas).toHaveAttribute('data-layout', 'matrix', { timeout: 20000 })
      expect(await page.evaluate(() => localStorage.getItem('atlasmith.viewer.graphStyle'))).toBe('matrix')
      await page.getByTestId('matrix-mode-groups').click()
      await expect(page.getByTestId('matrix-row')).toHaveCount(9)
      await expect(page.getByTestId('matrix-cell').first()).toBeVisible()
      await page.getByTestId('matrix-drill').first().click()
      await expect(page.getByTestId('matrix-mode-files')).toHaveAttribute('aria-pressed', 'true')

      if (theme === 'dark') {
        await page.getByTestId('workspace-inspector').getByTestId('inspector-show-on-map').first().click()
        await expect(page.getByTestId('graph-finding-focus-notice')).toContainText('src/main.ts')
        await expect(matrix.locator('.mx-row-head.is-selected [data-id="file:src/main.ts"]')).toBeVisible()

        await page.getByTestId('graph-style-trigger').click()
        await expect(page.getByTestId('graph-style-menu').getByRole('menuitemradio')).toHaveCount(8)
        const dir = process.env.GRAPH_STYLES_PR2_SHOTS_DIR
        if (dir) {
          mkdirSync(dir, { recursive: true })
          await page.mouse.move(720, 895)
          await page.waitForTimeout(300)
          const bar = (await page.locator('.ws-page .floating-bar').boundingBox())!
          const popup = (await page.getByTestId('graph-style-menu').boundingBox())!
          const x = Math.max(0, Math.min(bar.x, popup.x) - 12)
          const y = Math.max(0, Math.min(bar.y, popup.y) - 12)
          const right = Math.min(1440, Math.max(bar.x + bar.width, popup.x + popup.width) + 12)
          const bottom = Math.min(900, Math.max(bar.y + bar.height, popup.y + popup.height) + 12)
          const data = await page.screenshot({ clip: { x, y, width: right - x, height: bottom - y } })
          const sheet = await page.context().newPage()
          try {
            const width = Math.ceil((right - x) * 1.5), height = Math.ceil((bottom - y) * 1.5)
            await sheet.setViewportSize({ width, height })
            await sheet.setContent('<html><body style="margin:0"><img style="display:block;width:' + width + 'px;height:' + height + 'px" src="data:image/png;base64,' + data.toString('base64') + '"></body></html>')
            await sheet.evaluate(() => Promise.all(Array.from(document.images).map(image => image.decode())))
            await sheet.screenshot({ path: join(dir, '06-style-switcher-crop.png') })
          } finally {
            await sheet.close()
          }
        }
        await page.keyboard.press('Escape')
      }
      await choose(page, 'radial')
      await expect(canvas.locator('.overview-node').first()).toBeVisible()
      await expect(page.getByTestId('dashboard-sidebar')).toBeVisible()
      expect(errors).toEqual([])
    } finally {
      graph.edges = original
      graph.summary = originalSummary
    }
  })
}

test('Cluster and Matrix support Urdu RTL in a narrow short pane', async ({ page }) => {
  await openWorkspace(page, 'ur', 'dark')
  await choose(page, 'cluster')
  await expect(page.getByTestId('graph-cluster').first()).toBeVisible()
  await expect(page.getByTestId('graph-style-trigger')).toContainText('کلسٹر')
  await choose(page, 'matrix')
  const matrix = page.locator('.dependency-matrix')
  await expect(matrix).toHaveAttribute('dir', 'rtl')
  await expect(page.getByTestId('graph-style-trigger')).toContainText('میٹرکس')
  const cell = matrix.locator('[data-testid="matrix-cell"][data-source="file:src/main.ts"][data-target="file:src/stores/session.ts"]')
  await cell.hover()
  await expect(page.getByTestId('matrix-tooltip').locator('bdi[dir="ltr"]')).toHaveCount(3)
  await pr2Shot(page, '05-urdu-rtl-matrix.png', true)

  await page.setViewportSize({ width: 800, height: 560 })
  for (const style of ['cluster', 'matrix']) {
    await choose(page, style)
    await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-layout', style)
  }
  const issues = await page.evaluate(() => {
    const out: string[] = []
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('.dependency-matrix .mx-toolbar *, .dependency-matrix .mx-legend *, .graph-style-picker button'))) {
      const s = getComputedStyle(el)
      if (s.letterSpacing !== 'normal' && parseFloat(s.letterSpacing) !== 0) out.push('spacing: ' + el.textContent)
      if (s.textTransform !== 'none') out.push('transform: ' + el.textContent)
      if (parseFloat(s.lineHeight) < parseFloat(s.fontSize) * 1.6) out.push('line-height: ' + el.textContent + ' ' + s.lineHeight)
    }
    return out
  })
  expect(issues).toEqual([])
  // At this short size the existing workspace leaves very little room above its footer.
  // Verify the switcher remains usable, then check the bounded matrix at a moderately taller size.
  await page.getByTestId('graph-style-trigger').click()
  await expect(page.getByTestId('graph-style-menu')).toBeVisible()
  await page.getByTestId('layout-cluster').click({ trial: true })
  await page.keyboard.press('Escape')
  await expect(matrix).toHaveAttribute('dir', 'rtl')
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
  expect(await matrix.evaluate(el => getComputedStyle(el).overflow)).toBe('hidden')

  await page.setViewportSize({ width: 800, height: 900 })
  await expect.poll(async () => (await page.getByTestId('matrix-scroll').boundingBox())?.height ?? 0).toBeGreaterThan(40)
  const bounds = await page.evaluate(() => {
    const bar = document.querySelector('.ws-page .floating-bar')!.getBoundingClientRect()
    const matrix = document.querySelector('.dependency-matrix')!.getBoundingClientRect()
    const scroll = document.querySelector('[data-testid="matrix-scroll"]')!.getBoundingClientRect()
    const footer = document.querySelector('.viewer footer.status')!.getBoundingClientRect()
    return { barBottom: bar.bottom, scrollTop: scroll.top, matrixBottom: matrix.bottom, footerTop: footer.top, pageScroll: document.documentElement.scrollTop }
  })
  expect(bounds.scrollTop).toBeGreaterThanOrEqual(bounds.barBottom - 1)
  expect(bounds.matrixBottom).toBeLessThanOrEqual(bounds.footerTop + 1)
  expect(bounds.pageScroll).toBe(0)
});

test('Cluster and Matrix scale to 78 files and more than 1000 links', async ({ page }) => {
  const originalNodes = graph.nodes, originalEdges = graph.edges, originalSummary = graph.summary, originalArchitecture = graph.architecture
  const template = originalNodes.find((n: { kind: string }) => n.kind === 'file')
  const edgeTemplate = originalEdges.find((edge: { type: string }) => edge.type === 'imports')
  const folders = ['api', 'components', 'services', 'stores', 'utils', 'views']
  const paths = Array.from({ length: 78 }, (_, i) => i === 0 ? 'src/main.ts' : 'src/' + folders[i % 6] + '/file-' + String(i).padStart(2, '0') + '.ts')
  graph.nodes = paths.map(path => ({ ...template, id: 'file:' + path, path, label: path.split('/').pop(), module: undefined }))
  graph.edges = []
  for (let step = 1; step < 78 && graph.edges.length < 1357; step++) {
    for (let i = 0; i < 78 && graph.edges.length < 1357; i++) {
      graph.edges.push({ ...edgeTemplate, source: 'file:' + paths[i], target: 'file:' + paths[(i + step) % 78] })
    }
  }
  graph.summary = { nodes: 78, edges: 1357, files: 78 }
  delete graph.architecture
  try {
    await openWorkspace(page)
    await choose(page, 'cluster')
    await expect(page.getByTestId('graph-edge-cap-notice')).toBeVisible()
    expect(await page.locator('.vue-flow__edge').count()).toBeLessThanOrEqual(1000)
    await expect(page.getByTestId('graph-cluster')).toHaveCount(7)

    await choose(page, 'matrix')
    await expect(page.getByTestId('matrix-mode-groups')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('matrix-row')).toHaveCount(7)
    await page.getByTestId('matrix-mode-files').click()
    const scroll = page.getByTestId('matrix-scroll')
    expect(await page.locator('.mx-cell').count()).toBeLessThan(78 * 78 / 2)
    const header = page.locator('.graph-level-bar')
    const before = (await header.boundingBox())!
    await scroll.evaluate(el => { el.scrollTop = el.scrollHeight; el.scrollLeft = el.scrollWidth })
    await expect(page.locator('[data-testid="matrix-row"][data-id="file:' + paths.slice().sort().at(-1) + '"]')).toBeAttached()
    const sticky = await scroll.evaluate(el => {
      const s = el.getBoundingClientRect()
      const corner = el.querySelector('.mx-corner')!.getBoundingClientRect()
      return { dx: Math.abs(corner.left - s.left), dy: Math.abs(corner.top - s.top) }
    })
    expect(sticky.dx).toBeLessThan(3)
    expect(sticky.dy).toBeLessThan(3)
    expect((await header.boundingBox())!.y).toBeCloseTo(before.y, 1)
    expect(await page.evaluate(() => window.scrollY)).toBe(0)

    await page.getByTestId('workspace-inspector').getByTestId('inspector-show-on-map').first().click()
    await expect(page.locator('.mx-row-head.is-selected [data-id="file:src/main.ts"]')).toBeInViewport()
  } finally {
    graph.nodes = originalNodes
    graph.edges = originalEdges
    graph.summary = originalSummary
    graph.architecture = originalArchitecture
  }
});

async function pr3Shot(page: Page, name: string) {
  const dir = process.env.GRAPH_STYLES_PR3_SHOTS_DIR
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  await page.mouse.move(720, 895)
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(700)
  await page.screenshot({ path: join(dir, name), animations: 'allow' })
}

for (const theme of ['dark', 'light'] as const) {
  test('Chord and Flow graph styles isolate paths and persist in ' + theme + ' mode', async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    const original = graph.edges
    const originalSummary = graph.summary
    const first = original.find((edge: { source: string; target: string }) => edge.source === 'file:src/router/index.ts' && edge.target === 'file:src/router/guards.ts')
    graph.edges = [...original, { ...first, source: first.target, target: first.source }]
    graph.summary = { ...originalSummary, edges: originalSummary.edges + 1 }
    try {
      await openWorkspace(page, 'en', theme)
      const canvas = page.getByTestId('graph-canvas')
      for (const style of ['chord', 'flow'] as const) {
        await choose(page, style)
        await expect(canvas.locator('.style-node')).toHaveCount(24)
        await expect(canvas.locator('[data-route="' + style + '"]').first()).toBeAttached()
        await expect(canvas.locator('[data-violation="true"]')).toHaveCount(1)
        await expect(canvas.locator('[data-cycle="true"]').first()).toBeAttached()
        await expect(canvas.getByTestId('workspace-edge-pulse').first()).toBeAttached()
        if (style === 'chord') {
          await expect(page.getByTestId('graph-chord-sector')).toHaveCount(9)
          await expect(page.getByTestId('graph-chord-arc')).toHaveCount(9)
          await expect(page.getByTestId('graph-chord-sector').filter({ hasText: 'src/' }).first()).toContainText('Files:')
        } else {
          await expect(page.getByTestId('graph-flow-stage').first()).toContainText('Step 0')
          await expect(page.getByTestId('graph-flow-stage').first()).toBeVisible()
          await expect(page.getByTestId('graph-flow-stage').last()).toContainText('External')
          await expect(canvas.locator('[data-route="flow"][data-reverse="true"]').first()).toBeAttached()
          const main = (await canvas.locator('.style-node[data-node-id="file:src/main.ts"]').boundingBox())!
          const api = (await canvas.locator('.style-node[data-node-id="file:src/api/client.ts"]').boundingBox())!
          expect(main.x).toBeLessThan(api.x)
        }
        if (theme === 'light') {
          await expect(canvas.locator('.sequence-title').first()).toHaveCSS('color', 'rgb(23, 41, 67)')
        }
        await pr3Shot(page, (style === 'chord' ? '0' + (theme === 'dark' ? '1' : '2') : '0' + (theme === 'dark' ? '3' : '4')) + '-' + style + '-' + theme + '.png')

        await canvas.evaluate(el => {
          ;(el as any).__pr3Edge = el.querySelector('.vue-flow__edge')
          ;(el as any).__pr3Node = el.querySelector('.style-node')
        })
        const router = canvas.locator('.style-node[data-node-id="file:src/router/index.ts"]')
        await router.hover()
        await expect(canvas).toHaveAttribute('data-path-active', 'true')
        await expect(router).toHaveClass(/is-highlight-path/)
        await expect(canvas.locator('.vue-flow__edge [data-route="' + style + '"].is-highlight-path').first()).toBeAttached()
        expect(await canvas.evaluate(el => (el as any).__pr3Edge.isConnected && (el as any).__pr3Node.isConnected)).toBe(true)
        await page.getByTestId('zoom-in').click()
        await page.getByTestId('zoom-fit').click()

        await page.reload()
        await expect(canvas).toHaveAttribute('data-layout', style, { timeout: 20000 })
        expect(await page.evaluate(() => localStorage.getItem('atlasmith.viewer.graphStyle'))).toBe(style)

        await page.getByTestId('workspace-inspector').getByTestId('inspector-show-on-map').first().click()
        await expect(page.getByTestId('graph-finding-focus-notice')).toContainText('src/main.ts')
        await expect(canvas.locator('.style-node[data-node-id="file:src/main.ts"]')).toBeInViewport()
        if (style === 'chord') {
          await page.reload()
          await expect(canvas).toHaveAttribute('data-layout', 'chord', { timeout: 20000 })
        }
      }
      await expect(page.getByTestId('dashboard-sidebar')).toBeVisible()
      expect(await page.evaluate(() => window.scrollY)).toBe(0)

      if (theme === 'dark') {
        await page.getByTestId('graph-style-trigger').click()
        const menu = page.getByTestId('graph-style-menu')
        await expect(menu.getByRole('menuitemradio')).toHaveCount(8)
        const dir = process.env.GRAPH_STYLES_PR3_SHOTS_DIR
        if (dir) {
          mkdirSync(dir, { recursive: true })
          await page.mouse.move(720, 895)
          await page.waitForTimeout(300)
          const popup = (await menu.boundingBox())!
          const trigger = (await page.getByTestId('graph-style-trigger').boundingBox())!
          const x = Math.max(0, Math.min(trigger.x, popup.x) - 12)
          const y = Math.max(0, Math.min(trigger.y, popup.y) - 12)
          const right = Math.min(1440, Math.max(trigger.x + trigger.width, popup.x + popup.width) + 12)
          const bottom = Math.min(900, popup.y + popup.height + 12)
          const data = await page.screenshot({ clip: { x, y, width: right - x, height: bottom - y } })
          const sheet = await page.context().newPage()
          try {
            const width = Math.ceil((right - x) * 1.5), height = Math.ceil((bottom - y) * 1.5)
            await sheet.setViewportSize({ width, height })
            await sheet.setContent('<html><body style="margin:0"><img style="display:block;width:' + width + 'px;height:' + height + 'px" src="data:image/png;base64,' + data.toString('base64') + '"></body></html>')
            await sheet.evaluate(() => Promise.all(Array.from(document.images).map(image => image.decode())))
            await sheet.screenshot({ path: join(dir, '06-style-switcher-crop.png') })
          } finally {
            await sheet.close()
          }
        }
        await page.keyboard.press('Escape')
      }
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await expect(canvas.getByTestId('workspace-edge-pulse')).toHaveCount(0)
      await choose(page, 'chord')
      await expect(canvas.getByTestId('workspace-edge-pulse')).toHaveCount(0)
      expect(errors).toEqual([])
    } finally {
      graph.edges = original
      graph.summary = originalSummary
    }
  })
}

test('Chord and Flow support Urdu RTL and the eight-item picker on a short pane', async ({ page }) => {
  await openWorkspace(page, 'ur', 'dark')
  const canvas = page.getByTestId('graph-canvas')
  await choose(page, 'chord')
  await expect(page.getByTestId('style-guides')).toHaveAttribute('dir', 'rtl')
  await expect(page.getByTestId('graph-style-trigger')).toContainText('دائرہ نما')
  await choose(page, 'flow')
  await expect(page.getByTestId('graph-style-trigger')).toContainText('بہاؤ')
  await expect(page.getByTestId('style-guides')).toHaveAttribute('dir', 'rtl')
  await page.waitForTimeout(500)
  const main = (await canvas.locator('.style-node[data-node-id="file:src/main.ts"]').boundingBox())!
  const api = (await canvas.locator('.style-node[data-node-id="file:src/api/client.ts"]').boundingBox())!
  expect(main.x).toBeGreaterThan(api.x)
  // Returning from Matrix remounts the canvas; it must fit automatically, without clicking Fit.
  await choose(page, 'matrix')
  await choose(page, 'flow')
  await expect.poll(async () => canvas.evaluate(el => {
    const box = el.getBoundingClientRect()
    const nodes = Array.from(el.querySelectorAll<HTMLElement>('.style-node'))
    if (nodes.length === 0) return false
    const pane = el.querySelector<HTMLElement>('.vue-flow__transformationpane')
    if (!pane || pane.style.transform === 'translate(0px, 0px) scale(1)') return false
    return nodes.every(node => {
      const r = node.getBoundingClientRect()
      return r.width > 0 && r.height > 0 && getComputedStyle(node).visibility !== 'hidden' &&
        r.left >= box.left - 1 && r.right <= box.right + 1 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1
    })
  })).toBe(true)

  await page.getByTestId('zoom-fit').click()
  await expect.poll(async () => {
    const stages = page.getByTestId('graph-flow-stage')
    const first = await stages.first().boundingBox()
    const last = await stages.last().boundingBox()
    const box = await canvas.boundingBox()
    return first && last && box ? (first.x + first.width - last.x) / box.width : 0
  }).toBeGreaterThan(0.75)
  await pr3Shot(page, '05-urdu-rtl-flow.png')

  await page.setViewportSize({ width: 800, height: 560 })
  for (const style of ['chord', 'flow']) {
    await page.getByTestId('graph-style-trigger').click()
    const menu = page.getByTestId('graph-style-menu')
    await expect(menu.getByRole('menuitemradio')).toHaveCount(8)
    await expect.poll(async () => menu.evaluate(el => {
      const box = el.getBoundingClientRect()
      const viewer = el.closest('.viewer')!.getBoundingClientRect()
      const footer = el.closest('.viewer')!.querySelector('footer.status')!.getBoundingClientRect()
      return box.bottom <= Math.min(viewer.bottom, footer.top, window.innerHeight) + 1
    })).toBe(true)
    const option = page.getByTestId('layout-' + style)
    await option.scrollIntoViewIfNeeded()
    await option.click()
    await expect(canvas).toHaveAttribute('data-layout', style)
    const issues = await page.evaluate(() => {
      const out: string[] = []
      for (const el of Array.from(document.querySelectorAll<HTMLElement>('.sequence-heading, .sequence-heading *, .graph-style-picker button'))) {
        const s = getComputedStyle(el)
        if (s.letterSpacing !== 'normal' && parseFloat(s.letterSpacing) !== 0) out.push('spacing: ' + el.textContent)
        if (s.textTransform !== 'none') out.push('transform: ' + el.textContent)
        if (parseFloat(s.lineHeight) < parseFloat(s.fontSize) * 1.6) out.push('line-height: ' + el.textContent)
      }
      return out
    })
    expect(issues).toEqual([])
  }
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
});

test('Chord and Flow cap edges on 78 files and more than 1000 links', async ({ page }) => {
  const originalNodes = graph.nodes, originalEdges = graph.edges, originalSummary = graph.summary, originalArchitecture = graph.architecture
  const template = originalNodes.find((n: { kind: string }) => n.kind === 'file')
  const edgeTemplate = originalEdges.find((edge: { type: string }) => edge.type === 'imports')
  const folders = ['api', 'components', 'services', 'stores', 'utils', 'views']
  const paths = Array.from({ length: 78 }, (_, i) => i === 0 ? 'src/main.ts' : 'src/' + folders[i % 6] + '/file-' + String(i).padStart(2, '0') + '.ts')
  graph.nodes = paths.map(path => ({ ...template, id: 'file:' + path, path, label: path.split('/').pop(), module: undefined }))
  graph.edges = []
  for (let step = 1; step < 78 && graph.edges.length < 1357; step++) {
    for (let i = 0; i < 78 && graph.edges.length < 1357; i++) {
      graph.edges.push({ ...edgeTemplate, source: 'file:' + paths[i], target: 'file:' + paths[(i + step) % 78] })
    }
  }
  graph.summary = { nodes: 78, edges: 1357, files: 78 }
  delete graph.architecture
  try {
    await openWorkspace(page)
    for (const style of ['chord', 'flow']) {
      await choose(page, style)
      await expect(page.getByTestId('graph-edge-cap-notice')).toBeVisible()
      const count = await page.locator('.vue-flow__edge').count()
      expect(count).toBeGreaterThan(0)
      expect(count).toBeLessThanOrEqual(1000)
      await page.getByTestId('workspace-inspector').getByTestId('inspector-show-on-map').first().click()
      await expect(page.locator('.style-node[data-node-id="file:src/main.ts"]')).toBeInViewport()
    }
  } finally {
    graph.nodes = originalNodes
    graph.edges = originalEdges
    graph.summary = originalSummary
    graph.architecture = originalArchitecture
  }
});
