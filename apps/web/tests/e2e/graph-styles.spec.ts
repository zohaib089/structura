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
  await expect(menu.getByRole('menuitemradio')).toHaveCount(4)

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
    for (const style of ['radial', 'linear', 'layered', 'tree']) {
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
