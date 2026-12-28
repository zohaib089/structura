import { expect, test, type Page } from '@playwright/test'
import { mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const now = new Date().toISOString()
const webRoot = resolve(import.meta.dirname ?? '.', '../..')
const graph = JSON.parse(readFileSync(resolve(webRoot, 'tests/e2e/fixtures/dense-graph.test-only.json'), 'utf8'))

const files = [
  ['main.ts', 'typescript', 'TypeScript'],
  ['worker.py', 'python', 'Python'],
  ['App.vue', 'vue', 'Vue'],
  ['Dashboard.tsx', 'react', 'React'],
  ['header.component.ts', 'angular', 'Angular'],
  ['utils.js', 'javascript', 'JavaScript'],
  ['server.go', 'go', 'Go'],
  ['engine.rs', 'rust', 'Rust'],
  ['Service.java', 'java', 'Java'],
  ['report.pl', 'perl', 'Perl'],
  ['schema.sql', 'sql', 'SQL']
] as const

graph.nodes = [
  { id: 'dir:.', kind: 'directory', path: '.', label: '.' },
  ...files.map(([name], i) => ({
    id: 'file:' + name, kind: 'file', path: name, label: name, language: 'typescript', lineCount: 40,
    parse: { status: 'parsed' },
    ...(i === 0 ? { entryCandidate: { reason: 'conventional-name', provenance: 'INFERRED' } } : {})
  })),
  { id: 'ext:npm:axios', kind: 'external', ecosystem: 'npm', label: 'axios' },
  { id: 'unresolved:main.ts::./missing', kind: 'unresolved', label: './missing', reason: 'not-found' }
]
graph.edges = [
  ...files.map(([name]) => ({ source: 'dir:.', type: 'contains', target: 'file:' + name, provenance: 'EXTRACTED' })),
  ...graph.nodes.slice(2).map((node: { id: string; label: string }, i: number) => ({
    source: 'file:main.ts', type: 'imports', target: node.id, provenance: 'EXTRACTED', specifier: node.label,
    span: { start: { line: i + 1, col: 1 }, end: { line: i + 1, col: 9 } }
  }))
]
graph.summary = { nodes: graph.nodes.length, edges: graph.edges.length, files: files.length }
graph.coverage.files.discovered = files.length
graph.coverage.files.parsed = files.length
graph.coverage.byLanguage = [{ language: 'typescript', parsed: files.length, partial: 0, failed: 0, skipped: 0 }]
graph.coverage.accounting.discovered = files.length
graph.coverage.accounting.accounted = files.length

const findings = [
  { id: 'f-critical', section: 'violations', severity: 'critical', file: 'worker.py', line: 1, message: 'Architecture rule break.', rule: 'architecture/deny-list', provenance: 'INFERRED' },
  { id: 'f-high', section: 'violations', severity: 'high', file: 'App.vue', line: 1, message: 'Busy connection point.', rule: 'graph/hotspot', provenance: 'EXTRACTED' },
  { id: 'f-medium', section: 'violations', severity: 'medium', file: 'main.ts', line: 1, message: 'Possible cycle.', rule: 'graph/cycle', provenance: 'INFERRED' }
]

async function mockApp(page: Page, options: { theme?: 'dark' | 'light' } = {}) {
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
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await mockApp(page, { theme })
  await page.goto('/' + locale + '/w/ws-1/projects/proj-1/graph?scan=scan-1')
  await expect(page.getByTestId('workspace-inspector')).toBeVisible({ timeout: 15000 })
  await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-ready', 'true', { timeout: 20000 })
  await expect.poll(async () => (await page.getByTestId('dashboard-sidebar').boundingBox())?.width).toBe(68)
}

for (const theme of ['dark', 'light'] as const) {
  test('Workspace renders distinct file language icons in ' + theme + ' mode', async ({ page }) => {
    await openWorkspace(page, 'en', theme)
    const workspace = page.getByTestId('project-workspace-view')
    const full = workspace.getByTestId('graph-level-full')
    if (await full.getAttribute('aria-pressed') !== 'true') await full.click()
    await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-ready', 'true')

    for (const [name, id, label] of files) {
      const node = workspace.locator('.overview-node[data-node-id="file:' + name + '"]')
      await expect(node).toBeVisible()
      const icon = node.locator('.kind-mark svg[data-lang-icon]')
      await expect(icon).toHaveAttribute('data-lang-icon', id)
      await expect(icon).toHaveAttribute('aria-label', label)
      await expect(icon.locator('title')).toHaveText(label)
      await expect(icon).toBeVisible()
      const geometry = await icon.evaluate(el => {
        const a = el.getBoundingClientRect()
        const b = el.closest('.kind-mark')!.getBoundingClientRect()
        const style = getComputedStyle(el)
        return {
          fits: a.width > 0 && a.left >= b.left - 1 && a.right <= b.right + 1 && a.top >= b.top - 1 && a.bottom <= b.bottom + 1,
          color: style.color,
          filter: style.filter
        }
      })
      expect(geometry.fits).toBe(true)
      expect(geometry.filter).toBe('none')
    }

    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    const vue = workspace.locator('.overview-node[data-node-id="file:App.vue"]')
    await expect(vue.locator('[data-lang-icon]')).toHaveCSS('color', theme === 'dark' ? 'rgb(66, 211, 146)' : 'rgb(22, 134, 78)')
    await expect(vue.locator('.language-severity')).toHaveAttribute('data-severity', 'high')
    await expect(workspace.locator('.overview-node[data-node-id="file:worker.py"] .language-severity')).toHaveAttribute('data-severity', 'critical')
    const entry = workspace.locator('.overview-node.is-nucleus')
    await expect(entry.locator('[data-lang-icon]')).toHaveAttribute('data-lang-icon', 'typescript')
    await expect(workspace.locator('.overview-node[data-node-kind="external"] [data-lang-icon]')).toHaveAttribute('data-lang-icon', 'external')
    await expect(workspace.locator('.overview-node[data-node-kind="unresolved"] [data-lang-icon]')).toHaveAttribute('data-lang-icon', 'unresolved')

    const shotDir = process.env.NODE_LANG_ICON_SHOTS
    if (shotDir && shotDir !== '1') {
      const dir = shotDir
      mkdirSync(dir, { recursive: true })
      await page.mouse.move(720, 890)
      await page.evaluate(() => document.fonts.ready)
      await page.waitForTimeout(700)
      await page.screenshot({ path: join(dir, theme === 'dark' ? '01-node-lang-icons-dark.png' : '02-node-lang-icons-light.png') })
    }

    await entry.click()
    // Since the Graph Style picker (#280) the Linear option lives inside the picker menu.
    const linear = workspace.getByTestId('layout-linear')
    if (!(await linear.isVisible())) await workspace.getByTestId('graph-style-trigger').click()
    if (await linear.isVisible()) {
      await linear.click()
      await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-layout', 'linear')
      await expect(workspace.locator('.linear-pill[data-node-id="file:main.ts"] [data-lang-icon]')).toHaveAttribute('data-lang-icon', 'typescript')
      await expect(workspace.locator('.linear-pill[data-node-id="file:App.vue"] [data-lang-icon]')).toHaveAttribute('data-lang-icon', 'vue')
      // Layered, Folder Tree, Cluster, Chord and Flow share StyleGraphNode: every file pill carries its language icon.
      for (const style of ['layered', 'tree', 'cluster', 'chord', 'flow']) {
        const option = workspace.getByTestId('layout-' + style)
        if (!(await option.isVisible())) await workspace.getByTestId('graph-style-trigger').click()
        await option.click()
        await expect(workspace.getByTestId('graph-style-menu')).toHaveCount(0)
        for (const [name, id] of files) {
          const icon = workspace.locator('.style-node[data-node-id="file:' + name + '"] [data-lang-icon]')
          await expect(icon, style + ' ' + name).toHaveAttribute('data-lang-icon', id)
        }
        await expect(workspace.locator('.style-node.is-folder [data-lang-icon]')).toHaveCount(0)
        const overlaps = await workspace.locator('.style-node:has([data-lang-icon])').evaluateAll(nodes => nodes.filter(n => {
          const icon = n.querySelector('[data-lang-icon]')!.getBoundingClientRect()
          const label = n.querySelector('.style-node__label')?.getBoundingClientRect()
          const box = n.getBoundingClientRect()
          const hitsLabel = !!label && icon.right > label.left + 0.5 && label.right > icon.left + 0.5 && icon.bottom > label.top + 0.5 && label.bottom > icon.top + 0.5
          const clipped = icon.left < box.left - 1 || icon.right > box.right + 1 || icon.top < box.top - 1 || icon.bottom > box.bottom + 1
          return hitsLabel || clipped
        }).length)
        expect(overlaps, style + ' icon overlap/clipping').toBe(0)
      }
    } else {
      throw new Error('Linear layout control is not visible')
    }
  })
}
