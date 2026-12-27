import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

const SHOTS_DIR = process.env.GRAPH_POLISH_SHOTS ? resolve(process.env.GRAPH_POLISH_SHOTS) : null
if (SHOTS_DIR) mkdirSync(SHOTS_DIR, { recursive: true })

type Node = Record<string, unknown>
type Edge = Record<string, unknown>

/** Deterministic multi-ring file graph (~50 files, 4 rings once expanded) with unresolved imports (hollow end markers). */
function multiRingGraph() {
  const nodes: Node[] = [{ id: 'dir:.', kind: 'directory', path: '.', label: '.' }, { id: 'dir:src', kind: 'directory', path: 'src', label: 'src' }]
  const edges: Edge[] = [{ source: 'dir:.', type: 'contains', target: 'dir:src', provenance: 'EXTRACTED' }]
  const names: Record<string, string[]> = {
    components: ['usePermissionStore.ts', 'AppLayout.vue', 'ForgotPasswordPage.vue', 'EmployeeProfile.vue', 'BaseIcon.vue', 'ToastStack.vue', 'SidebarNav.vue', 'UserMenu.vue', 'ConfirmDialog.vue', 'DataTable.vue', 'PaginationBar.vue', 'SearchInput.vue', 'ThemeToggle.vue', 'LocaleSwitcher.vue'],
    views: ['HomeView.vue', 'LoginView.vue', 'DashboardView.vue', 'SettingsView.vue', 'ScansView.vue', 'PricingView.vue', 'MembersView.vue', 'BillingView.vue', 'ReportView.vue', 'AuditView.vue', 'ProjectsView.vue', 'ProfileView.vue'],
    stores: ['session.ts', 'projects.ts', 'workspace.ts', 'billing.ts', 'theme.ts'],
    api: ['api.ts', 'client.ts', 'scans.ts', 'projects.ts', 'members.ts', 'tokens.ts'],
    utils: ['format.ts', 'theme.ts', 'dates.ts', 'storage.ts', 'guards.ts', 'validators.ts', 'csv.ts', 'currency.ts', 'slug.ts'],
    router: ['index.ts', 'routes.ts', 'guards.ts']
  }
  for (const d of Object.keys(names)) {
    nodes.push({ id: 'dir:src/' + d, kind: 'directory', path: 'src/' + d, label: d })
    edges.push({ source: 'dir:src', type: 'contains', target: 'dir:src/' + d, provenance: 'EXTRACTED' })
  }
  const files = ['src/index.ts', 'src/App.vue']
  for (const [d, list] of Object.entries(names)) for (const n of list) files.push('src/' + d + '/' + n)
  for (const f of files) {
    nodes.push({ id: 'file:' + f, kind: 'file', path: f, label: f.split('/').pop(), language: f.endsWith('.vue') ? 'vue' : 'typescript', lineCount: 120, parse: { status: 'parsed' } })
    edges.push({ source: 'dir:' + f.split('/').slice(0, -1).join('/'), type: 'contains', target: 'file:' + f, provenance: 'EXTRACTED' })
  }
  const span = { start: { line: 1, col: 1 }, end: { line: 1, col: 9 } }
  const imp = (a: string, b: string, p = 'EXTRACTED') => edges.push({ source: a, type: 'imports', target: b, provenance: p, specifier: b, span, ...(p === 'INFERRED' ? { confidence: 0.5, reason: 'alias-heuristic' } : {}) })
  const F = files.map((f) => 'file:' + f)
  const entry = 'file:src/index.ts'
  imp(entry, 'file:src/App.vue')
  for (const r of F.filter((f) => f !== entry && f !== 'file:src/App.vue').slice(0, 9)) imp(entry, r)
  for (let i = 0; i < F.length; i += 1) {
    for (let k = 1; k <= 4; k += 1) {
      const b = F[(i * 7 + k * 3 + 1) % F.length]!
      if (F[i] !== b && b !== entry) imp(F[i]!, b, k === 3 ? 'INFERRED' : 'EXTRACTED')
    }
  }
  for (const x of ['vue', 'pinia', 'vue-router']) nodes.push({ id: 'ext:npm:' + x, kind: 'external', ecosystem: 'npm', label: x })
  imp(entry, 'ext:npm:vue')
  imp('file:src/App.vue', 'ext:npm:pinia')
  imp('file:src/router/index.ts', 'ext:npm:vue-router')
  for (const [from, spec] of [['file:src/api/api.ts', './legacy'], ['file:src/views/HomeView.vue', '@/generated/schema'], ['file:src/components/BaseIcon.vue', './icons/missing']]) {
    const id = 'unresolved:' + from!.slice(5) + '::' + spec
    nodes.push({ id, kind: 'unresolved', label: spec, reason: 'not-found' })
    imp(from!, id)
  }
  const seen = new Set<string>()
  const dedup = edges.filter((e) => {
    const k = e.source + '|' + e.type + '|' + e.target
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
  return {
    schemaVersion: '1.0.0',
    summary: { nodes: nodes.length, edges: dedup.length, files: files.length },
    coverage: {
      files: { discovered: files.length, parsed: files.length, partial: 0, failed: 0, skipped: 0, ignored: 0 },
      byLanguage: [{ language: 'typescript', parsed: files.length, partial: 0, failed: 0, skipped: 0 }],
      skipped: [], ignored: [], unresolved: [{ reason: 'not-found', count: 3 }],
      accounting: { discovered: files.length, accounted: files.length }
    },
    nodes,
    edges: dedup
  }
}

async function openGraph(page: Page, expand = true) {
  await page.goto('/en/viewer')
  await expect(page.locator('.viewer')).toBeVisible()
  await page.locator('[data-testid="file-input"]').setInputFiles({ name: 'multi-ring.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(multiRingGraph())) })
  const canvas = page.locator('[data-testid="graph-canvas"]')
  await expect(canvas).toHaveAttribute('data-ready', 'true', { timeout: 30_000 })
  if (expand) {
    await page.getByTestId('graph-filter-toggle').click()
    await page.locator('.rail button', { hasText: /expand all/i }).first().click()
    await expect.poll(async () => Number(await canvas.getAttribute('data-visible-nodes'))).toBeGreaterThan(40)
    await page.getByTestId('graph-filter-toggle').click()
    await expect(page.locator('.rail')).not.toHaveClass(/is-open/)
  }
  await page.waitForTimeout(1200)
  return canvas
}

async function shot(page: Page, name: string, clip?: { x: number; y: number; width: number; height: number }) {
  if (!SHOTS_DIR) return
  await page.screenshot({ path: resolve(SHOTS_DIR, name), ...(clip ? { clip } : {}) })
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
})

test('initial framing and Fit to view keep radial nodes between the floating toolbar and the status bar', async ({ page }) => {
  const canvas = await openGraph(page)
  const bounds = async () => page.evaluate(() => {
    const c = document.querySelector('[data-testid="graph-canvas"]')!.getBoundingClientRect()
    const bar = document.querySelector('.floating-bar')!.getBoundingClientRect()
    const status = document.querySelector('.status')?.getBoundingClientRect()
    let top = Infinity, bottom = -Infinity
    document.querySelectorAll('.overview-node').forEach((el) => {
      const r = el.getBoundingClientRect()
      if (!r.width && !r.height) return
      top = Math.min(top, r.top)
      bottom = Math.max(bottom, r.bottom)
    })
    return { top, bottom, barBottom: bar.bottom, canvasBottom: c.bottom, statusTop: status?.top ?? c.bottom, rings: document.querySelectorAll('.ring-guides circle').length }
  })
  const initial = await bounds()
  expect(initial.rings).toBeGreaterThanOrEqual(3)
  expect(initial.top).toBeGreaterThanOrEqual(initial.barBottom)
  expect(initial.bottom).toBeLessThanOrEqual(Math.min(initial.canvasBottom, initial.statusTop))
  await shot(page, 'graph-radial-fit-dark.png')

  await page.getByRole('button', { name: /fit to view/i }).click()
  await page.waitForTimeout(800)
  const fitted = await bounds()
  expect(fitted.top).toBeGreaterThanOrEqual(fitted.barBottom)
  expect(fitted.bottom).toBeLessThanOrEqual(Math.min(fitted.canvasBottom, fitted.statusTop))
})

test('hovering a node keeps unresolved endpoints on unrelated edges', async ({ page }) => {
  await openGraph(page)
  const markers = () => page.evaluate(() => [...document.querySelectorAll('.vue-flow__edge .edge-unresolved-end')].map((c) => {
    const edge = c.closest('.vue-flow__edge')!
    const p = edge.querySelector<SVGPathElement>('.vue-flow__edge-path')!
    const end = p.getPointAtLength(p.getTotalLength())
    return {
      id: p.id,
      markerEnd: c.getAttribute('cx') + ',' + c.getAttribute('cy'),
      defined: Math.abs(Number(c.getAttribute('cx')) - end.x) < 1 && Math.abs(Number(c.getAttribute('cy')) - end.y) < 1,
      edgeOpacity: Number(getComputedStyle(edge).opacity),
      pathOpacity: Number(getComputedStyle(p).opacity)
    }
  }))
  const before = await markers()
  expect(before.length).toBeGreaterThanOrEqual(3)
  await expect(page.locator('.vue-flow__edge [marker-end]')).toHaveCount(0)
  for (const m of before) {
    expect(m.defined).toBe(true)
    expect(m.edgeOpacity).toBe(1)
  }

  await page.locator('.overview-node[data-node-id="file:src/components/SidebarNav.vue"] .kind-mark').first().hover()
  await expect(page.locator('[data-testid="graph-canvas"]')).toHaveAttribute('data-path-active', 'true')
  await page.waitForTimeout(500)
  const during = await markers()
  expect(during.map((m) => m.markerEnd).sort()).toEqual(before.map((m) => m.markerEnd).sort())
  for (const m of during) {
    expect(m.defined).toBe(true)
    expect(m.edgeOpacity).toBe(1)
    expect(m.pathOpacity).toBe(1)
  }
  const dimmed = await page.evaluate(() => [...document.querySelectorAll('.vue-flow__edge:not(.is-path) .vue-flow__edge-path')].map((p) => Number(getComputedStyle(p).strokeOpacity)))
  expect(dimmed.some((o) => o < 1)).toBe(true)
  await shot(page, 'graph-hover-markers-dark.png')

  await page.mouse.move(4, 450)
  await page.waitForTimeout(500)
  for (const m of await markers()) expect(m.edgeOpacity).toBe(1)
})

test('Filters drawer uses themed checkboxes and aligned Reset / Expand all buttons', async ({ page }) => {
  await openGraph(page, false)
  await page.getByTestId('graph-filter-toggle').click()
  const rail = page.locator('.rail')
  await expect(rail).toHaveClass(/is-open/)
  const boxes = rail.locator('input[type="checkbox"]')
  expect(await boxes.count()).toBeGreaterThanOrEqual(8)
  const first = boxes.first()
  expect(await first.evaluate((el) => getComputedStyle(el).appearance)).toBe('none')
  await expect(first).toBeChecked()
  await first.click()
  await expect(first).not.toBeChecked()
  await first.click()
  await expect(first).toBeChecked()

  const reset = rail.locator('button.rail-action', { hasText: /reset filters/i })
  const expand = rail.locator('button.rail-action', { hasText: /expand all/i })
  const a = (await reset.boundingBox())!
  const b = (await expand.boundingBox())!
  expect(Math.abs(a.x - b.x)).toBeLessThanOrEqual(1)
  expect(Math.abs(a.width - b.width)).toBeLessThanOrEqual(1)
  expect(Math.abs(a.height - b.height)).toBeLessThanOrEqual(1)
  expect(await reset.evaluate((el) => getComputedStyle(el).borderTopStyle)).toBe('solid')

  const railBox = (await rail.boundingBox())!
  const clip = { x: railBox.x, y: railBox.y, width: railBox.width, height: Math.min(railBox.height, b.y + b.height + 16 - railBox.y) }
  await shot(page, 'filters-drawer-dark-zoom.png', clip)
  await page.getByRole('button', { name: /switch to light theme/i }).click()
  await page.waitForTimeout(400)
  await shot(page, 'filters-drawer-light-zoom.png', clip)
})
