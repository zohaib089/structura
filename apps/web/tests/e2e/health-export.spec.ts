import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

// Optional screenshot capture: set HEALTH_EXPORT_SHOTS=<directory>.
const shotsDir = process.env.HEALTH_EXPORT_SHOTS?.trim() || ''
test.use({ colorScheme: 'dark', reducedMotion: 'reduce', viewport: { width: 1440, height: 900 }, timezoneId: 'UTC' })

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()

async function signIn(page: Page, theme: 'dark' | 'light') {
  await page.addInitScript(t => {
    localStorage.setItem('atlasmith-theme', t)
    localStorage.setItem('structura-theme', t)
    localStorage.setItem('structura-auth-session-v2', JSON.stringify({
      token: 'e2e-token',
      expiresAt: new Date(Date.now() + 3600e3).toISOString(),
      user: { id: 'user-1', fullName: 'Taylor Engineer', email: 't@example.test', company: 'Example', accountType: 'team', verified: true, createdAt: new Date().toISOString() }
    }))
  }, theme)
}

type ExportMode = 'ok' | 'fail' | 'empty'

async function setupHome(page: Page, theme: 'dark' | 'light', mode: ExportMode = 'ok') {
  await signIn(page, theme)
  const now = ago(0)
  const health = mode === 'empty' ? [] : [
    { projectId: 'proj-payments', projectName: 'Payments Core', latestScanId: 'scan-payments', latestScanAt: ago(12), scanCount: 8, ruleBreaks: 0, circularLinks: 0, hotspots: 0, qualityScore: 96, healthStatus: 'healthy' },
    { projectId: 'proj-analytics', projectName: 'Analytics Pipeline', latestScanId: 'scan-analytics', latestScanAt: ago(60), scanCount: 5, ruleBreaks: 0, circularLinks: 2, hotspots: 3, qualityScore: 78, healthStatus: 'attention' },
    { projectId: 'proj-billing', projectName: 'Billing Gateway', latestScanId: 'scan-billing', latestScanAt: ago(180), scanCount: 3, ruleBreaks: 4, circularLinks: 1, hotspots: 2, qualityScore: 52, healthStatus: 'critical' }
  ]
  const projects = health.map(h => ({ id: h.projectId, name: h.projectName, description: '', scanCount: h.scanCount, latestScanId: h.latestScanId, latestScanAt: h.latestScanAt, created_at: ago(600), updated_at: ago(600) }))
  const exports: { url: string; auth: string }[] = []
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url())
    if (!url.pathname.startsWith('/api/')) return route.fallback()
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (url.pathname === '/api/workspaces') return json({ success: true, workspaces: [{ id: 'ws-1', name: 'Core Platform', role: 'owner', plan: 'pro', created_at: now, updated_at: now }] })
    if (url.pathname === '/api/workspaces/ws-1/projects') return json({ success: true, projects })
    if (url.pathname === '/api/workspaces/ws-1/health') {
      return json({ success: true, totals: { totalProjects: health.length, projectsWithScans: health.length, totalScans: 16, latestScanAt: health[0]?.latestScanAt ?? null, totalRuleBreaks: 4, totalCircularLinks: 3, totalHotspots: 5, averageQualityScore: 75.3 }, projects: health })
    }
    if (url.pathname === '/api/workspaces/ws-1/health/export') {
      exports.push({ url: url.pathname + url.search, auth: route.request().headers().authorization ?? '' })
      if (mode === 'fail') return json({ success: false, message: 'Unavailable' }, 503)
      const format = url.searchParams.get('format') ?? 'csv'
      return route.fulfill({
        status: 200,
        contentType: format === 'json' ? 'application/json' : 'text/csv',
        headers: { 'content-disposition': format === 'json' ? "attachment; filename*=UTF-8''atlasmith-workspace-health.json" : 'attachment; filename="atlasmith-workspace-health.csv"' },
        body: format === 'json' ? '{}' : 'project\n'
      })
    }
    if (url.pathname.endsWith('/rules')) return json({ success: true, rulesYaml: null, updatedAt: null, updatedBy: null })
    if (url.pathname.endsWith('/members')) return json({ success: true, members: [] })
    return json({ success: true, projects: [], members: [], invitations: [], events: [], scans: [], tokens: [] })
  })
  return exports
}

const at = (day: number) => `2026-12-${day}T10:00:00.000Z`
const values = [
  { qualityScore: 58, ruleBreaks: 6, circularLinks: 3, hotspots: 3, healthStatus: 'critical', branch: 'main' },
  { qualityScore: 76, ruleBreaks: 2, circularLinks: 1, hotspots: 2, healthStatus: 'attention', branch: 'main' },
  { qualityScore: 93, ruleBreaks: 0, circularLinks: 0, hotspots: 0, healthStatus: 'healthy', branch: 'main' }
]
const points = values.map((v, i) => ({ scanId: i === 2 ? 'scan-new' : `scan-${i + 1}`, createdAt: at(22 + i), commitSha: null, ...v }))
const scans = points.map(p => ({
  id: p.scanId, workspaceId: 'workspace-1', requestedBy: 'user-1', source: 'git', url: 'https://github.com/acme/app', branch: p.branch,
  status: 'succeeded', step: null, errorMessage: null, createdAt: p.createdAt, updatedAt: p.createdAt, startedAt: p.createdAt,
  finishedAt: p.createdAt, projectId: 'proj-shop'
})).reverse()

async function setupHistory(page: Page, theme: 'dark' | 'light', mode: ExportMode = 'ok') {
  await signIn(page, theme)
  const exports: { url: string; auth: string }[] = []
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url())
    if (!url.pathname.startsWith('/api/')) return route.fallback()
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (url.pathname.endsWith('/health/export')) {
      exports.push({ url: url.pathname + url.search, auth: route.request().headers().authorization ?? '' })
      if (mode === 'fail') return json({ success: false, message: 'Unavailable' }, 500)
      const format = url.searchParams.get('format') ?? 'csv'
      return route.fulfill({
        status: 200,
        contentType: format === 'json' ? 'application/json' : 'text/csv',
        headers: { 'content-disposition': `attachment; filename="atlasmith-shop-web-health-history.${format}"` },
        body: format === 'json' ? '{}' : 'scan\n'
      })
    }
    if (url.pathname.endsWith('/health-history')) {
      return json({ success: true, projectId: 'proj-shop', points: mode === 'empty' ? [] : points, direction: mode === 'empty' ? 'insufficient_data' : 'improving' })
    }
    if (url.pathname.endsWith('/scans/trend')) return json({ success: true, projectId: 'proj-shop', points: [] })
    if (url.pathname.endsWith('/report')) {
      return json({ success: true, report: { schemaVersion: '1.3.0', generatedAt: at(26), analysers: {}, history: { limitedHistory: false, commits: [], authors: [], fileChurn: [], hotspots: [] }, findings: [], improvements: [] } })
    }
    if (url.pathname.endsWith('/scans')) return json({ success: true, scans })
    if (url.pathname.endsWith('/workspaces')) return json({ success: true, workspaces: [{ id: 'workspace-1', name: 'Atlasmith', role: 'owner', plan: 'pro', created_at: at(26), updated_at: at(26) }] })
    if (url.pathname.endsWith('/projects')) return json({ success: true, projects: [{ id: 'proj-shop', name: 'shop-web', description: '', created_at: at(26), updated_at: at(26) }] })
    return json({ success: true })
  })
  return exports
}

async function shot(page: Page, filename: string, clipTestId?: string) {
  if (!shotsDir) return
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(400)
  mkdirSync(shotsDir, { recursive: true })
  if (clipTestId) {
    const control = (await page.getByTestId(clipTestId).boundingBox())!
    const menu = (await page.getByTestId(clipTestId.replace('-trigger', '-menu')).boundingBox())!
    const x = Math.min(control.x, menu.x) - 24
    const y = Math.min(control.y, menu.y) - 24
    const right = Math.max(control.x + control.width, menu.x + menu.width) + 24
    const bottom = Math.max(control.y + control.height, menu.y + menu.height) + 24
    await page.screenshot({ path: join(shotsDir, filename), clip: { x, y, width: right - x, height: bottom - y } })
    return
  }
  await page.screenshot({ path: join(shotsDir, filename), fullPage: false })
}

async function openHistory(page: Page, locale: string) {
  await page.goto(`/${locale}/w/workspace-1/projects/proj-shop/scans/scan-new`)
  await page.locator('#report-tab-history').click()
  await expect(page.getByTestId('project-health-history')).toBeVisible({ timeout: 20_000 })
}

for (const theme of ['dark', 'light'] as const) {
  test(`workspace health strip exports CSV and JSON in ${theme} mode`, async ({ page }) => {
    const exports = await setupHome(page, theme)
    await page.goto('/en/w/ws-1')
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme, { timeout: 20_000 })
    const strip = page.getByTestId('workspace-health')
    const trigger = strip.getByTestId('health-export-workspace-trigger')
    await expect(trigger).toBeVisible({ timeout: 20_000 })
    await expect(trigger).toHaveAttribute('aria-haspopup', 'menu')
    await trigger.click()
    await expect(trigger).toHaveAttribute('aria-expanded', 'true')
    const menu = strip.getByTestId('health-export-workspace-menu')
    await expect(menu).toBeVisible()
    await expect(menu.getByRole('menuitem')).toHaveCount(2)
    await shot(page, theme === 'dark' ? '01-workspace-health-export-dark.png' : '02-workspace-health-export-light.png')
    if (theme === 'dark') await shot(page, '03-export-control-crop.png', 'health-export-workspace-trigger')

    const csvDownload = page.waitForEvent('download')
    await menu.getByTestId('health-export-workspace-csv').click()
    expect((await csvDownload).suggestedFilename()).toBe('atlasmith-workspace-health.csv')
    await expect(menu).toBeHidden()

    await trigger.click()
    const jsonDownload = page.waitForEvent('download')
    await strip.getByTestId('health-export-workspace-json').click()
    expect((await jsonDownload).suggestedFilename()).toBe('atlasmith-workspace-health.json')
    expect(exports.map(e => e.url)).toEqual([
      '/api/workspaces/ws-1/health/export?format=csv',
      '/api/workspaces/ws-1/health/export?format=json'
    ])
    expect(exports.every(e => e.auth === 'Bearer e2e-token')).toBe(true)
    await expect(strip.getByTestId('health-export-workspace-error')).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  })

  test(`project health history exports CSV and JSON in ${theme} mode`, async ({ page }) => {
    const exports = await setupHistory(page, theme)
    await openHistory(page, 'en')
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    const card = page.getByTestId('project-health-history')
    const trigger = card.getByTestId('health-export-project-trigger')
    await expect(trigger).toBeVisible()
    await trigger.click()
    await expect(card.getByTestId('health-export-project-menu')).toBeVisible()
    await shot(page, theme === 'dark' ? '04-project-history-export-dark.png' : '05-project-history-export-light.png')
    await page.keyboard.press('Escape')
    await expect(card.getByTestId('health-export-project-menu')).toBeHidden()
    await expect(trigger).toBeFocused()

    await trigger.click()
    const csvDownload = page.waitForEvent('download')
    await card.getByTestId('health-export-project-csv').click()
    expect((await csvDownload).suggestedFilename()).toBe('atlasmith-shop-web-health-history.csv')
    await trigger.click()
    const jsonDownload = page.waitForEvent('download')
    await card.getByTestId('health-export-project-json').click()
    expect((await jsonDownload).suggestedFilename()).toBe('atlasmith-shop-web-health-history.json')
    expect(exports.map(e => e.url)).toEqual([
      '/api/workspaces/workspace-1/projects/proj-shop/health/export?format=csv&limit=10',
      '/api/workspaces/workspace-1/projects/proj-shop/health/export?format=json&limit=10'
    ])
    expect(exports.every(e => e.auth === 'Bearer e2e-token')).toBe(true)
  })
}

test('failed exports show inline errors and empty states disable or hide export', async ({ page }) => {
  await setupHome(page, 'dark', 'fail')
  await page.goto('/en/w/ws-1')
  const trigger = page.getByTestId('health-export-workspace-trigger')
  await expect(trigger).toBeVisible({ timeout: 20_000 })
  await trigger.click()
  await page.getByTestId('health-export-workspace-csv').click()
  await expect(page.getByTestId('health-export-workspace-error')).toHaveText('Could not export workspace health. Try again.')
  await expect(trigger).toBeEnabled()

  const emptyPage = await page.context().newPage()
  await setupHome(emptyPage, 'dark', 'empty')
  await emptyPage.goto('/en/w/ws-1')
  const emptyTrigger = emptyPage.getByTestId('health-export-workspace-trigger')
  await expect(emptyTrigger).toBeVisible({ timeout: 20_000 })
  await expect(emptyTrigger).toBeDisabled()
  await emptyPage.close()

  const historyPage = await page.context().newPage()
  await setupHistory(historyPage, 'light', 'fail')
  await openHistory(historyPage, 'en')
  await historyPage.getByTestId('health-export-project-trigger').click()
  await historyPage.getByTestId('health-export-project-json').click()
  await expect(historyPage.getByTestId('health-export-project-error')).toHaveText('Could not export health history. Try again.')
  await historyPage.close()

  const noHistory = await page.context().newPage()
  await setupHistory(noHistory, 'dark', 'empty')
  await openHistory(noHistory, 'en')
  await expect(noHistory.getByTestId('health-history-hint')).toBeVisible()
  await expect(noHistory.getByTestId('health-export-project')).toHaveCount(0)
  await noHistory.close()
})

test('Urdu RTL export menus stay aligned without overlap or clipping', async ({ page }) => {
  await setupHome(page, 'dark')
  await page.goto('/ur/w/ws-1')
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl', { timeout: 20_000 })
  const strip = page.getByTestId('workspace-health')
  const trigger = strip.getByTestId('health-export-workspace-trigger')
  await expect(trigger).toBeVisible({ timeout: 20_000 })
  await expect(trigger).toContainText('برآمد')
  await trigger.click()
  const menu = strip.getByTestId('health-export-workspace-menu')
  await expect(menu).toBeVisible()
  await expect(menu.locator('bdi[dir="ltr"]').filter({ hasText: /^CSV$/ })).toHaveCSS('direction', 'ltr')
  await expect(trigger).toHaveCSS('letter-spacing', 'normal')
  const triggerBox = (await trigger.boundingBox())!
  const menuBox = (await menu.boundingBox())!
  // Menu aligns to the inline end of the trigger and stays inside the viewport.
  expect(Math.abs(menuBox.x - triggerBox.x)).toBeLessThanOrEqual(2)
  expect(menuBox.x).toBeGreaterThanOrEqual(0)
  expect(menuBox.y).toBeGreaterThanOrEqual(triggerBox.y + triggerBox.height)
  const sidebar = (await page.getByTestId('dashboard-sidebar').boundingBox())!
  expect(sidebar.x).toBeGreaterThan(menuBox.x + menuBox.width - 1)
  const label = (await trigger.locator('.hx__trigger-label').boundingBox())!
  expect(label.x).toBeGreaterThanOrEqual(triggerBox.x - 1)
  expect(label.x + label.width).toBeLessThanOrEqual(triggerBox.x + triggerBox.width + 1)
  await shot(page, '06-urdu-rtl-health-export.png')

  const history = await page.context().newPage()
  await setupHistory(history, 'dark')
  await openHistory(history, 'ur')
  const card = history.getByTestId('project-health-history')
  const hTrigger = card.getByTestId('health-export-project-trigger')
  await hTrigger.click()
  const hMenu = card.getByTestId('health-export-project-menu')
  await expect(hMenu).toBeVisible()
  const hb = (await hTrigger.boundingBox())!
  const mb = (await hMenu.boundingBox())!
  expect(Math.abs(mb.x - hb.x)).toBeLessThanOrEqual(2)
  expect(mb.x).toBeGreaterThanOrEqual(0)
  const cardBox = (await card.boundingBox())!
  expect(mb.y + mb.height).toBeLessThanOrEqual(cardBox.y + cardBox.height + 1)
  expect(await history.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  await history.close()
})
