import { mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

const shotsDir = process.env.HERO_LOGO_SHOTS_DIR

const now = new Date().toISOString()
const webRoot = resolve(import.meta.dirname ?? '.', '../..')
const graph = JSON.parse(readFileSync(resolve(webRoot, 'fixtures/graph-inferred-finding.json'), 'utf8'))

const findings = [
  {
    id: 'f-drift',
    section: 'violations',
    severity: 'critical',
    file: 'packages/tool/src/index.ts',
    line: 1,
    message: 'Architecture drift: "tool" depends on "core" against the declared rules.',
    rule: 'architecture/deny-list',
    provenance: 'INFERRED'
  },
  {
    id: 'f-unused',
    section: 'removals',
    severity: 'low',
    file: 'packages/core/src/index.ts',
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

test.use({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', reducedMotion: 'reduce' })

async function capture(page: Page, name: string) {
  if (!shotsDir) return
  mkdirSync(shotsDir, { recursive: true })
  await page.mouse.move(2, 898)
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(700)
  await page.screenshot({ path: join(shotsDir, name), fullPage: false, animations: 'disabled' })
}

async function visibleBrands(page: Page) {
  // Count navigation branding, excluding decorative Nucleus nodes inside graphs.
  return page.locator('svg.brand-mark').evaluateAll(elements => elements.filter(el => {
    if (el.closest('.vue-flow, .kind-mark')) return false
    const rect = el.getBoundingClientRect()
    return rect.width > 0 && rect.height > 0 && el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
  }).map(el => el.parentElement?.className?.toString() ?? ''))
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 800 }]) {
  test(`landing hero graph is centered beside the copy at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await page.goto('/')
    await expect(page.getByTestId('landing-radial')).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    const layout = await page.evaluate(() => {
      const rect = (selector: string) => {
        const r = document.querySelector(selector)!.getBoundingClientRect()
        return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, center: r.top + r.height / 2 }
      }
      return {
        hero: rect('.landing-hero'),
        copy: rect('.landing-hero__copy'),
        graph: rect('.landing-hero__graph'),
        nucleus: rect('.landing-hero .radial__nucleus'),
        foot: rect('.landing-hero__foot'),
        nodes: Array.from(document.querySelectorAll('.landing-hero .radial__node')).map(el => el.getBoundingClientRect().bottom)
      }
    })
    if (viewport.width === 1440) await capture(page, '01-landing-hero.png')
    expect(Math.abs(layout.graph.center - layout.copy.center)).toBeLessThanOrEqual(4)
    expect(Math.abs(layout.nucleus.center - layout.copy.center)).toBeLessThanOrEqual(4)
    expect(layout.graph.left).toBeGreaterThanOrEqual(layout.copy.right)
    expect(layout.graph.right).toBeLessThanOrEqual(viewport.width)
    expect(layout.graph.top).toBeGreaterThanOrEqual(layout.hero.top)
    expect(layout.graph.bottom).toBeLessThanOrEqual(layout.hero.bottom)
    expect(layout.graph.bottom).toBeLessThanOrEqual(layout.foot.top)
    for (const bottom of layout.nodes) expect(bottom).toBeLessThanOrEqual(layout.hero.bottom)
  })
}

test('login and signup show a single brand and retain navigation controls', async ({ page }) => {
  for (const mode of ['login', 'signup']) {
    await page.goto('/en/auth/' + mode)
    await expect(page.getByTestId('auth-split-shell')).toBeVisible()
    await expect(page.locator('form')).toHaveAttribute('data-auth-view', mode)
    if (mode === 'login') await capture(page, '02-auth-login.png')
    await expect.poll(async () => (await visibleBrands(page)).length).toBe(1)
    await expect(page.getByTestId('auth-back-home')).toBeVisible()
    await expect(page.getByRole('banner').getByRole('combobox')).toBeVisible()
    await expect(page.getByRole('banner').getByRole('button')).toBeVisible()
  }
})

test('dashboard home and project workspace show only the sidebar brand', async ({ page }) => {
  await mockApp(page)
  const sidebar = page.getByTestId('dashboard-sidebar')
  await page.goto('/en/w/ws-1')
  await expect(page.getByTestId('projects-recent-scans')).toBeVisible({ timeout: 15000 })
  await expect.poll(async () => (await sidebar.boundingBox())?.width).toBe(220)
  await capture(page, '03-dashboard-home.png')
  expect(await visibleBrands(page)).toHaveLength(1)
  await expect(sidebar.locator('svg.brand-mark')).toBeVisible()
  await expect(page.getByTestId('dashboard-topbar').locator('.dash-topbar__crumb')).toBeVisible()

  await page.goto('/en/w/ws-1/projects/proj-1/graph?scan=scan-1')
  await expect(page.getByTestId('workspace-inspector')).toBeVisible({ timeout: 15000 })
  await expect.poll(async () => (await sidebar.boundingBox())?.width).toBe(68)
  await capture(page, '04-dashboard-workspace.png')
  expect(await visibleBrands(page)).toHaveLength(1)
  await expect(sidebar.locator('svg.brand-mark')).toBeVisible()
  await expect(page.getByTestId('workspace-breadcrumb')).toBeVisible()

  await page.getByTestId('sidebar-collapse-toggle').click()
  await expect.poll(async () => (await sidebar.boundingBox())?.width).toBe(220)
  expect(await visibleBrands(page)).toHaveLength(1)

  await page.setViewportSize({ width: 800, height: 900 })
  await expect(sidebar).toBeHidden()
  await expect(page.getByTestId('topbar-brand-link')).toBeVisible()
  expect(await visibleBrands(page)).toHaveLength(1)
})

for (const theme of ['dark', 'light'] as const) {
  test(`landing hero Nucleus animates and remains interactive in ${theme} theme`, async ({ page }) => {
    await page.addInitScript(t => localStorage.setItem('atlasmith-theme', t), theme)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.goto('/en')
    const graph = page.getByTestId('landing-radial')
    await expect(graph).toBeVisible()
    await expect(page.getByTestId('hero-nucleus-halo')).toHaveCSS('animation-name', /hero-nucleus-core/)
    await expect(page.getByTestId('hero-nucleus-orbit')).toHaveCSS('animation-direction', 'normal')
    await expect(page.getByTestId('hero-nucleus-orbit-reverse')).toHaveCSS('animation-direction', 'reverse')
    await expect.poll(() => page.getByTestId('hero-edge-pulse').first().evaluate(el => el.getAnimations().length)).toBe(1)
    const properties = await graph.evaluate(el => [...new Set(
      Array.from(el.querySelectorAll('.hero-effects')).flatMap(layer => layer.getAnimations({ subtree: true }))
        .flatMap(animation => (animation.effect as KeyframeEffect).getKeyframes())
        .flatMap(frame => Object.keys(frame))
        .filter(key => !['offset', 'easing', 'composite', 'computedOffset'].includes(key))
    )].sort())
    expect(properties).toEqual(['opacity', 'transform'])

    const node = graph.locator('[data-node-id="12"]')
    await node.focus()
    await expect(graph).toHaveClass(/radial--dim/)
    await expect(page.getByTestId('landing-inspector')).toContainText('ScanReport')
    await node.press('Enter')
    await expect(node).toHaveAttribute('aria-pressed', 'true')

    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(page.getByTestId('hero-edge-pulse')).toHaveCount(0)
    await expect.poll(() => graph.evaluate(el =>
      Array.from(el.querySelectorAll('.hero-effects')).flatMap(layer => layer.getAnimations({ subtree: true })).length
    )).toBe(0)
    await expect(page.getByTestId('hero-nucleus-orbit')).toBeVisible()
  })
}
