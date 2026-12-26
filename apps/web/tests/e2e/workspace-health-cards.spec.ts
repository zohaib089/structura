import { expect, test, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

// Optional screenshot capture: set CAPTURE_WORKSPACE_HEALTH_CARDS=<directory>.
const shotsDir = process.env.CAPTURE_WORKSPACE_HEALTH_CARDS?.trim() || ''

test.use({ colorScheme: 'dark', reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } })

async function setup(page: Page, theme: 'dark' | 'light' = 'dark') {
  await page.addInitScript(t => {
    localStorage.setItem('atlasmith-theme', t)
    localStorage.setItem('structura-theme', t)
    localStorage.setItem('structura-auth-session-v2', JSON.stringify({
      token: 'e2e-token',
      expiresAt: new Date(Date.now() + 3600e3).toISOString(),
      user: { id: 'user-1', fullName: 'Zohaib Khan', email: 'zohaib@example.test', company: 'Atlasmith', accountType: 'team', verified: true, createdAt: new Date().toISOString() }
    }))
  }, theme)

  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
  const now = ago(0)
  const health = [
    { projectId: 'proj-payments', projectName: 'Payments Core', description: 'Ledger and settlement API', latestScanId: 'scan-payments' as string | null, latestScanAt: ago(12) as string | null, scanCount: 8, ruleBreaks: 0, circularLinks: 0, hotspots: 0, qualityScore: 96 as number | null, healthStatus: 'healthy' },
    { projectId: 'proj-analytics', projectName: 'Analytics Pipeline', description: 'Warehouse ingestion workers', latestScanId: 'scan-analytics', latestScanAt: ago(60), scanCount: 5, ruleBreaks: 0, circularLinks: 2, hotspots: 3, qualityScore: 78, healthStatus: 'attention' },
    { projectId: 'proj-billing', projectName: 'Billing Gateway', description: 'Invoices and payment routing', latestScanId: 'scan-billing', latestScanAt: ago(180), scanCount: 3, ruleBreaks: 4, circularLinks: 1, hotspots: 2, qualityScore: 52, healthStatus: 'critical' },
    { projectId: 'proj-mobile', projectName: 'Mobile Checkout', description: 'New checkout service', latestScanId: null, latestScanAt: null, scanCount: 0, ruleBreaks: 0, circularLinks: 0, hotspots: 0, qualityScore: null, healthStatus: 'unscanned' }
  ]
  const projects = health.map(h => ({
    id: h.projectId, name: h.projectName, description: h.description, scanCount: h.scanCount,
    latestScanId: h.latestScanId, latestScanAt: h.latestScanAt, created_at: ago(600), updated_at: ago(600)
  }))
  const state = { fail: false, requests: 0 }

  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (!path.startsWith('/api/')) return route.fallback()
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (path === '/api/workspaces') return json({ success: true, workspaces: [{ id: 'ws-1', name: 'Core Platform', role: 'owner', plan: 'pro', created_at: now, updated_at: now }] })
    if (path === '/api/workspaces/ws-1/projects') return json({ success: true, projects })
    if (path === '/api/workspaces/ws-1/health') {
      state.requests++
      if (state.fail) return json({ success: false, message: 'Unavailable' }, 503)
      return json({
        success: true,
        totals: { totalProjects: 4, projectsWithScans: 3, totalScans: 16, latestScanAt: health[0]!.latestScanAt, totalRuleBreaks: 4, totalCircularLinks: 3, totalHotspots: 5, averageQualityScore: 75.3 },
        projects: health.map(h => Object.fromEntries(Object.entries(h).filter(([key]) => key !== 'description')))
      })
    }
    if (path.endsWith('/rules')) return json({ success: true, rulesYaml: null, updatedAt: null, updatedBy: null })
    if (path.endsWith('/members')) return json({ success: true, members: [] })
    return json({ success: true, projects: [], members: [], invitations: [], events: [], scans: [], tokens: [] })
  })
  return state
}

async function capture(page: Page, filename: string) {
  if (!shotsDir) return
  await page.addStyleTag({ content: '.toast-stack { display: none !important; }' })
  await page.mouse.move(0, 0)
  await page.evaluate(() => document.fonts.ready)
  await page.evaluate(() => {
    const el = document.querySelector<HTMLElement>('[data-testid="workspace-health"]')
    if (!el) return
    const delta = el.getBoundingClientRect().top - 72
    let parent: HTMLElement | null = el.parentElement
    while (parent) {
      const style = getComputedStyle(parent)
      if (/(auto|scroll)/.test(style.overflowY) && parent.scrollHeight > parent.clientHeight) {
        parent.scrollBy({ top: delta, behavior: 'instant' })
        return
      }
      parent = parent.parentElement
    }
    window.scrollBy({ top: delta, behavior: 'instant' })
  })
  await page.waitForTimeout(600)
  mkdirSync(shotsDir, { recursive: true })
  await page.screenshot({ path: join(shotsDir, filename), fullPage: false })
}

const expected = [
  { name: 'Payments Core', status: 'Healthy', cls: 'is-healthy', metrics: ['0', '0', '0'], score: '96/100', color: { dark: 'rgb(52, 211, 153)', light: 'rgb(4, 120, 87)' } },
  { name: 'Analytics Pipeline', status: 'Needs attention', cls: 'is-attention', metrics: ['0', '2', '3'], score: '78/100', color: { dark: 'rgb(251, 191, 36)', light: 'rgb(146, 64, 14)' } },
  { name: 'Billing Gateway', status: 'Critical', cls: 'is-critical', metrics: ['4', '1', '2'], score: '52/100', color: { dark: 'rgb(251, 113, 133)', light: 'rgb(190, 18, 60)' } },
  { name: 'Mobile Checkout', status: 'Unscanned', cls: 'is-none', metrics: ['—', '—', '—'], score: null, color: null }
]

for (const theme of ['dark', 'light'] as const) {
  test('workspace health cards show real metrics and status pills in ' + theme + ' mode', async ({ page }) => {
    const state = await setup(page, theme)
    await page.goto('/en/w/ws-1')
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme, { timeout: 20_000 })
    const strip = page.getByTestId('workspace-health')
    await expect(strip.getByTestId('health-total-rule-breaks')).toHaveText('4', { timeout: 20_000 })
    await expect(strip.getByTestId('health-total-projects')).toHaveText('4')
    await expect(strip.getByTestId('health-projects-with-scans')).toHaveText('3')
    await expect(strip.getByTestId('health-total-scans')).toHaveText('16')
    await expect(strip.getByTestId('health-total-circular-links')).toHaveText('3')
    await expect(strip.getByTestId('health-total-hotspots')).toHaveText('5')
    await expect(strip.getByTestId('health-average-quality')).toHaveText('75.3/100')
    await expect(strip.getByTestId('health-rules-link')).toBeVisible()
    await expect(strip.getByTestId('health-scans-link')).toBeVisible()
    await expect(page.getByTestId('project-card')).toHaveCount(4)

    for (const item of expected) {
      const card = page.getByTestId('project-card').filter({ has: page.getByRole('heading', { name: item.name, exact: true }) })
      const pill = card.getByTestId('project-health-status')
      await expect(pill).toHaveText(item.status)
      await expect(pill).toHaveClass(new RegExp(item.cls))
      if (item.color) await expect(pill).toHaveCSS('color', item.color[theme])
      await expect(card.locator('.dash-metric b')).toHaveText(item.metrics)
      if (item.score) await expect(card.getByTestId('project-quality-score')).toContainText(item.score)
      else await expect(card.getByTestId('project-quality-score')).toHaveCount(0)
    }
    await capture(page, 'workspace-health-cards-' + theme + '.png')

    if (theme === 'dark') {
      state.fail = true
      await page.reload()
      await expect(page.getByTestId('project-card')).toHaveCount(4, { timeout: 20_000 })
      await expect(strip.getByTestId('health-total-scans')).toHaveText('16')
      await expect(strip.getByTestId('workspace-health-metrics')).toHaveCount(0)
      await expect(page.getByTestId('project-quality-score')).toHaveCount(0)
    }
  })
}

test('Urdu workspace health cards isolate numeric values in RTL', async ({ page }) => {
  await setup(page)
  await page.goto('/ur/w/ws-1')
  const strip = page.getByTestId('workspace-health')
  await expect(strip.getByTestId('workspace-health-metrics')).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await expect(page.getByTestId('project-health-status')).toHaveText(['صحت مند', 'توجہ درکار ہے', 'سنگین', 'اسکین نہیں ہوا'])
  for (const id of ['health-total-rule-breaks', 'health-total-circular-links', 'health-total-hotspots', 'health-average-quality']) {
    await expect(strip.getByTestId(id).locator('bdi')).toHaveAttribute('dir', 'ltr')
  }
  await expect(strip.getByTestId('health-latest-scan').locator('bdi')).toHaveAttribute('dir', 'auto')
  for (const id of ['project-quality-score', 'project-rule-breaks', 'project-circular-links', 'project-hotspots']) {
    await expect(page.getByTestId(id).first().locator('bdi')).toHaveAttribute('dir', 'ltr')
  }
  const typography = await page.getByTestId('project-health-status').first().evaluate(el => {
    const style = getComputedStyle(el)
    return { spacing: style.letterSpacing, transform: style.textTransform, line: parseFloat(style.lineHeight) / parseFloat(style.fontSize) }
  })
  expect(['0px', 'normal']).toContain(typography.spacing)
  expect(typography.transform).toBe('none')
  expect(typography.line).toBeGreaterThanOrEqual(1.6)
  const sidebar = (await page.getByTestId('dashboard-sidebar').boundingBox())!
  const stripBox = (await strip.boundingBox())!
  expect(sidebar.x).toBeGreaterThan(stripBox.x)
  expect(stripBox.x + stripBox.width).toBeLessThanOrEqual(sidebar.x + 1)
  expect(await strip.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  await capture(page, 'workspace-health-cards-urdu-rtl.png')
})
