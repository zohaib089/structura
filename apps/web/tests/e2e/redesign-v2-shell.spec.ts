import { expect, test, type Page } from '@playwright/test'
import { mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const shotsEnabled = process.env.REDESIGN_V2_SHOTS === '1'
const shotsDir = process.env.REDESIGN_V2_SHOTS_DIR || 'test-results/redesign-v2-shots'

async function maybeShot(page: Page, filename: string) {
  if (!shotsEnabled) return
  mkdirSync(shotsDir, { recursive: true })
  await page.mouse.move(720, 890)
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(700)
  await page.screenshot({ path: join(shotsDir, filename), fullPage: false, animations: 'disabled' })
}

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
async function expectWidth(page: Page, width: number) {
  await expect.poll(async () => (await page.getByTestId('dashboard-sidebar').boundingBox())?.width).toBe(width)
}

for (const theme of ['dark', 'light'] as const) {
  test('Redesign v2 Home uses a 220px grouped sidebar in ' + theme + ' mode', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockApp(page, { theme })
    await page.goto('/en/w/ws-1')
    const sidebar = page.getByTestId('dashboard-sidebar')
    await expect(sidebar).toBeVisible({ timeout: 15000 })
    await expect(page.getByTestId('projects-recent-scans')).toBeVisible({ timeout: 15000 })
    await expectWidth(page, 220)
    await expect(page.getByTestId('sidebar-work-group')).toContainText('Work')
    await expect(page.getByTestId('sidebar-manage-group')).toContainText('Manage')
    await expect(page.getByTestId('nav-projects')).toHaveAttribute('aria-current', 'page')
    const style = await sidebar.evaluate(el => {
      const s = getComputedStyle(el)
      return { filter: s.backdropFilter, image: s.backgroundImage }
    })
    expect(style.filter).toContain('blur')
    expect(style.image).toContain('gradient')
    await maybeShot(page, theme === 'dark' ? '01-home-dark.png' : '02-home-light.png')

    await page.getByTestId('sidebar-collapse-toggle').click()
    await expectWidth(page, 68)
    await page.getByTestId('sidebar-collapse-toggle').click()
    await expectWidth(page, 220)
  })
}

test('Redesign v2 Workspace starts as a 68px rail and toggles independently', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await mockApp(page, { theme: 'dark' })
  await page.goto('/en/w/ws-1/projects/proj-1/graph?scan=scan-1')
  await expect(page.getByTestId('workspace-inspector')).toBeVisible({ timeout: 15000 })
  await expectWidth(page, 68)
  await maybeShot(page, '03-workspace-rail-dark.png')

  await page.getByTestId('nav-projects').hover()
  const tip = page.getByTestId('sidebar-rail-tooltip')
  await expect(tip).toHaveText('Projects')
  expect((await tip.boundingBox())!.x).toBeGreaterThanOrEqual(68)

  await page.getByTestId('sidebar-collapse-toggle').click()
  await expectWidth(page, 220)
  await page.getByTestId('sidebar-collapse-toggle').click()
  await expectWidth(page, 68)

  await page.getByTestId('nav-projects').click()
  await expectWidth(page, 220)
  await page.goto('/en/w/ws-1/projects/proj-1/scans/scan-1/findings')
  await expect(page.getByTestId('dashboard-sidebar')).toBeVisible({ timeout: 15000 })
  await expectWidth(page, 68)

  await page.emulateMedia({ reducedMotion: 'reduce' })
  const duration = await page.getByTestId('dashboard-sidebar').evaluate(el => getComputedStyle(el).transitionDuration)
  expect(duration.split(',').every(value => parseFloat(value) === 0)).toBe(true)
});

test('Redesign v2 Urdu RTL mirrors the sidebar and rail tooltips without overlap', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await mockApp(page, { theme: 'dark' })
  await page.goto('/ur/w/ws-1')
  const sidebar = page.getByTestId('dashboard-sidebar')
  await expect(sidebar).toBeVisible({ timeout: 15000 })
  await expect(page.getByTestId('projects-recent-scans')).toBeVisible({ timeout: 15000 })
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await expectWidth(page, 220)
  const box = (await sidebar.boundingBox())!
  expect(Math.round(box.x + box.width)).toBe(1440)
  expect(Math.round(box.x)).toBe(1220)

  const link = page.getByTestId('nav-projects')
  const iconBox = (await link.locator('svg').boundingBox())!
  const labelBox = (await link.locator('.dash-sidebar__label').boundingBox())!
  expect(iconBox.x).toBeGreaterThanOrEqual(labelBox.x + labelBox.width)

  const problems = await sidebar.evaluate(el => {
    const issues: string[] = []
    const nodes = Array.from(el.querySelectorAll<HTMLElement>(
      '.dash-sidebar__section, .dash-sidebar__link, .dash-sidebar__ws-btn, .dash-sidebar__privacy, .dash-sidebar__profile-row'
    ))
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i]!.getBoundingClientRect()
      const style = getComputedStyle(nodes[i]!)
      if (style.letterSpacing !== 'normal' && parseFloat(style.letterSpacing) !== 0) issues.push('letter spacing')
      if (style.textTransform !== 'none') issues.push('text transform')
      if (i > 0) {
        const prev = nodes[i - 1]!.getBoundingClientRect()
        if (a.top < prev.bottom - 1) issues.push('overlap: ' + nodes[i]!.textContent)
      }
    }
    const side = getComputedStyle(el)
    if (side.borderLeftWidth !== '1px' || side.borderRightWidth !== '0px') issues.push('border direction')
    return issues
  })
  expect(problems).toEqual([])
  await maybeShot(page, '04-home-urdu-rtl.png')

  await page.goto('/ur/w/ws-1/projects/proj-1/graph?scan=scan-1')
  await expect(sidebar).toBeVisible({ timeout: 15000 })
  await expectWidth(page, 68)
  await page.getByTestId('nav-projects').hover()
  const tip = page.getByTestId('sidebar-rail-tooltip')
  await expect(tip).toBeVisible()
  const tipBox = (await tip.boundingBox())!
  expect(tipBox.x + tipBox.width).toBeLessThanOrEqual(1372)
  await page.getByTestId('sidebar-collapse-toggle').click()
  await expectWidth(page, 220)
});
