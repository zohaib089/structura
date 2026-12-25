import { expect, test, type Page } from '@playwright/test'
import { mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const shotsEnabled = process.env.SIDEBAR_FINDINGS_SHOTS === '1'
const shotsDir = process.env.SIDEBAR_FINDINGS_SHOTS_DIR || 'test-results/sidebar-findings-shots'

async function maybeShot(page: Page, filename: string) {
  if (!shotsEnabled) return
  mkdirSync(shotsDir, { recursive: true })
  await page.screenshot({ path: join(shotsDir, filename), fullPage: false })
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

test('Dashboard Home renders persistent side navigation (dark + light) and collapse persists', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await mockApp(page, { theme: 'dark' })
  await page.goto('/en/w/ws-1')

  const sidebar = page.getByTestId('dashboard-sidebar')
  await expect(sidebar).toBeVisible({ timeout: 15000 })
  for (const id of ['nav-projects', 'nav-scans', 'nav-rules', 'nav-members', 'nav-activity', 'nav-billing', 'nav-settings']) {
    await expect(page.getByTestId(id)).toBeVisible()
  }

  const expandedBox = (await sidebar.boundingBox())!
  expect(expandedBox.width).toBeGreaterThanOrEqual(220)
  await maybeShot(page, 'dashboard-home-sidebar-dark.png')

  // Collapse to 64px rail and verify persistence across reload
  await page.getByTestId('sidebar-collapse-toggle').click()
  await expect.poll(async () => (await sidebar.boundingBox())?.width ?? 999).toBeLessThanOrEqual(72)
  await page.reload()
  await expect(sidebar).toBeVisible({ timeout: 15000 })
  await expect.poll(async () => (await sidebar.boundingBox())?.width ?? 999).toBeLessThanOrEqual(72)

  // Expand again and capture light theme
  await page.getByTestId('sidebar-collapse-toggle').click()
  await expect.poll(async () => (await sidebar.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(220)
  await page.getByTestId('topbar-theme-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await page.waitForTimeout(200)
  await maybeShot(page, 'dashboard-home-sidebar-light.png')
})

test('Recent scan click opens Project Workspace with sidebar rail and concrete Suggested Fix code diff', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await mockApp(page, { theme: 'dark' })
  await page.goto('/en/w/ws-1')

  const openBtn = page.getByTestId('recent-scan-open').first()
  await expect(openBtn).toBeVisible({ timeout: 15000 })
  await openBtn.click()

  await expect(page).toHaveURL(/\/en\/w\/ws-1\/projects\/proj-1\/graph\?scan=scan-1/)
  await expect(page.getByTestId('dashboard-sidebar')).toBeVisible()
  const inspector = page.getByTestId('workspace-inspector')
  await expect(inspector).toBeVisible({ timeout: 15000 })
  await expect(inspector).toContainText('packages/tool/src/index.ts')
  await expect(inspector).toContainText('import {')
  await maybeShot(page, 'workspace-sidebar-findings-dark.png')
})

test('Scan Report expands top finding Suggested Fix with syntax-colored code-diff card', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await mockApp(page, { theme: 'dark' })
  await page.goto('/en/w/ws-1/projects/proj-1/scans/scan-1/findings')

  const firstFix = page.getByTestId('fix-suggestion').first()
  await expect(firstFix).toBeVisible({ timeout: 15000 })
  await expect(firstFix).toHaveAttribute('open', '')
  const diff = firstFix.getByTestId('fix-suggestion-diff')
  await expect(diff).toBeVisible()
  await expect(diff).toContainText('packages/tool/src/index.ts')
  await maybeShot(page, 'scan-report-fix-snippet-dark.png')
})

test('Settings Danger Zone displays 409 ACTIVE_SUBSCRIPTION alert banner with Go to Plan & billing link', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await mockApp(page, { theme: 'dark', activeSubscriptionDelete: true })
  await page.goto('/en/w/ws-1/settings')

  await page.getByTestId('settings-danger-delete').click()
  await page.getByTestId('settings-danger-confirm-input').fill('Core Platform')
  await page.getByTestId('settings-danger-confirm-delete').click()

  const banner = page.getByTestId('settings-danger-active-subscription')
  await expect(banner).toBeVisible({ timeout: 10000 })
  const billingLink = page.getByTestId('settings-danger-billing-link')
  await expect(billingLink).toHaveAttribute('href', '/en/w/ws-1/billing')
  await banner.scrollIntoViewIfNeeded()
  await maybeShot(page, 'settings-active-subscription-dark.png')
})

test('Urdu RTL mirrors persistent sidebar to the right with zero overlap; Hindi renders cleanly', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await mockApp(page, { theme: 'dark' })

  // Urdu RTL
  await page.goto('/ur/w/ws-1')
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  const sidebar = page.getByTestId('dashboard-sidebar')
  await expect(sidebar).toBeVisible({ timeout: 15000 })
  await expect(page.getByTestId('projects-recent-scans')).toBeVisible({ timeout: 15000 })
  await page.waitForTimeout(450)
  const urBox = (await sidebar.boundingBox())!
  await maybeShot(page, 'dashboard-sidebar-urdu-rtl.png')
  expect(urBox.x).toBeGreaterThan(1000)

  // Hindi
  await page.goto('/hi/w/ws-1')
  await expect(page.locator('html')).toHaveAttribute('lang', 'hi')
  await expect(sidebar).toBeVisible({ timeout: 15000 })
  await expect(page.getByTestId('projects-recent-scans')).toBeVisible({ timeout: 15000 })
  await page.waitForTimeout(450)
  const hiBox = (await sidebar.boundingBox())!
  await maybeShot(page, 'dashboard-sidebar-hindi.png')
  expect(hiBox.x).toBeLessThan(20)
})
