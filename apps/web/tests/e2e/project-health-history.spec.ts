import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

// Optional screenshot capture: set CAPTURE_PROJECT_HEALTH_HISTORY=<directory>.
const shotsDir = process.env.CAPTURE_PROJECT_HEALTH_HISTORY?.trim() || ''
test.use({ colorScheme: 'dark', reducedMotion: 'reduce', viewport: { width: 1440, height: 900 }, timezoneId: 'UTC' })

const at = (day: number) => `2026-12-${day}T10:00:00.000Z`
const values = [
  { qualityScore: 58, ruleBreaks: 6, circularLinks: 3, hotspots: 3, healthStatus: 'critical', branch: 'main' },
  { qualityScore: 66, ruleBreaks: 4, circularLinks: 2, hotspots: 3, healthStatus: 'critical', branch: 'feature/checkout' },
  { qualityScore: 76, ruleBreaks: 2, circularLinks: 1, hotspots: 2, healthStatus: 'critical', branch: 'main' },
  { qualityScore: 84, ruleBreaks: 0, circularLinks: 1, hotspots: 1, healthStatus: 'attention', branch: 'feature/cleanup' },
  { qualityScore: 93, ruleBreaks: 0, circularLinks: 0, hotspots: 0, healthStatus: 'healthy', branch: 'main' }
]
const points = values.map((v, i) => ({ scanId: i === 4 ? 'scan-new' : `scan-${i + 1}`, createdAt: at(22 + i), commitSha: null, ...v }))
const scans = points.map(p => ({
  id: p.scanId, workspaceId: 'workspace-1', requestedBy: 'user-1', source: 'git',
  url: 'https://github.com/acme/app', branch: p.branch, status: 'succeeded', step: null,
  errorMessage: null, createdAt: p.createdAt, updatedAt: p.createdAt, startedAt: p.createdAt,
  finishedAt: p.createdAt, projectId: 'proj-shop'
})).reverse()

async function setup(page: Page, theme: 'dark' | 'light' = 'dark', mode: 'ok' | 'single' | 'error' = 'ok') {
  await page.addInitScript(t => {
    localStorage.setItem('atlasmith-theme', t)
    localStorage.setItem('structura-theme', t)
    localStorage.setItem('structura-auth-session-v2', JSON.stringify({
      token: 'e2e', expiresAt: new Date(Date.now() + 3600e3).toISOString(),
      user: { id: 'user-1', fullName: 'Taylor Engineer', email: 't@example.test', company: 'Example', accountType: 'individual', verified: true, createdAt: new Date().toISOString() }
    }))
  }, theme)
  const requests: string[] = []
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url())
    if (!url.pathname.startsWith('/api/')) return route.fallback()
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (url.pathname.endsWith('/health-history')) {
      requests.push(url.pathname + url.search)
      if (mode === 'error') return json({ success: false, message: 'Unavailable' }, 503)
      return json({
        success: true, projectId: 'proj-shop',
        points: mode === 'single' ? points.slice(-1) : points,
        direction: mode === 'single' ? 'insufficient_data' : 'improving'
      })
    }
    if (url.pathname.endsWith('/scans/trend')) {
      const selected = mode === 'single' ? points.slice(-1) : points
      return json({ success: true, projectId: 'proj-shop', points: selected.map((p, i) => ({
        scanId: p.scanId, createdAt: p.createdAt, source: 'git', fileCount: 40 + i, edgeCount: 60 + i,
        hasReport: true, cycleCount: p.circularLinks,
        findingCounts: { total: p.ruleBreaks + p.circularLinks, critical: 0, high: p.ruleBreaks, medium: p.circularLinks, low: 0, info: 0 }
      })) })
    }
    if (url.pathname.endsWith('/report')) {
      return json({
        success: true,
        report: {
          schemaVersion: '1.3.0', generatedAt: at(26), analysers: {},
          history: {
            limitedHistory: false,
            commits: [{ hash: 'a1b2c3d4e5f6', author: 'Taylor Engineer', date: at(26), subject: 'Remove remaining circular dependencies' }],
            authors: [], fileChurn: [], hotspots: []
          },
          findings: [], improvements: []
        }
      })
    }
    if (url.pathname.endsWith('/scans')) return json({ success: true, scans: mode === 'single' ? scans.slice(0, 1) : scans })
    if (url.pathname.endsWith('/workspaces')) {
      return json({ success: true, workspaces: [{ id: 'workspace-1', name: 'Atlasmith', role: 'owner', plan: 'pro', created_at: at(26), updated_at: at(26) }] })
    }
    if (url.pathname.endsWith('/projects')) {
      return json({ success: true, projects: [{ id: 'proj-shop', name: 'shop-web', description: '', created_at: at(26), updated_at: at(26) }] })
    }
    return json({ success: true })
  })
  return requests
}

async function openHistory(page: Page, locale: string) {
  await page.goto(`/${locale}/w/workspace-1/projects/proj-shop/scans/scan-new`)
  await page.locator('#report-tab-history').click()
  await expect(page.locator('#report-panel-history')).toBeVisible()
}

for (const view of [
  { locale: 'en', theme: 'dark' as const, file: 'project-health-history-dark.png' },
  { locale: 'en', theme: 'light' as const, file: 'project-health-history-light.png' },
  { locale: 'ur', theme: 'dark' as const, file: 'project-health-history-urdu-rtl.png' }
]) {
  test(`health history shows trends and chronological scans in ${view.locale} ${view.theme}`, async ({ page }) => {
    const requests = await setup(page, view.theme)
    await openHistory(page, view.locale)
    const panel = page.locator('#report-panel-history')
    const card = panel.getByTestId('project-health-history')
    await expect(card).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('data-theme', view.theme)
    expect(requests).toEqual(['/api/workspaces/workspace-1/projects/proj-shop/health-history?limit=10'])

    const ur = view.locale === 'ur'
    await expect(card.getByRole('heading', { level: 2 })).toHaveText(ur ? 'وقت کے ساتھ صحت کا رجحان' : 'Health trend over time')
    await expect(card.getByTestId('health-history-direction')).toHaveText(ur ? 'بہتری ہو رہی ہے' : 'Improving')
    await expect(card.getByTestId('health-history-quality')).toBeVisible()
    await expect(card.getByTestId('health-history-line')).toHaveCount(1)
    await expect(card.getByTestId('health-history-area')).toHaveCount(1)
    await expect(card.getByTestId('health-history-dot')).toHaveCount(5)
    await expect(card.getByTestId('health-history-rule-bar')).toHaveCount(3)
    await expect(card.getByTestId('health-history-rule-zero')).toHaveCount(2)

    const rows = card.getByTestId('health-history-row')
    await expect(rows).toHaveCount(5)
    expect(await rows.locator('time').evaluateAll(els => els.map(el => el.getAttribute('datetime')))).toEqual(points.map(p => p.createdAt))
    if (!ur) {
      await expect(card.getByTestId('health-history-status')).toHaveText(['Critical', 'Critical', 'Critical', 'Needs attention', 'Healthy'])
      await expect(rows.last()).toContainText('93/100')
    }
    await expect(panel.getByText('Remove remaining circular dependencies')).toBeVisible()
    expect(await card.evaluate(el => {
      const next = el.nextElementSibling
      return Boolean(next && (el.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING))
    })).toBe(true)

    if (ur) {
      await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
      await expect(card).toHaveAttribute('dir', 'rtl')
      for (const text of ['feature/checkout', '93/100', '6']) {
        await expect(card.locator('td bdi[dir="ltr"]').filter({ hasText: new RegExp('^' + text + '$') }).first()).toHaveCSS('direction', 'ltr')
      }
      await expect(rows.first().locator('time bdi')).toHaveAttribute('dir', 'auto')
      const heading = card.getByRole('heading', { level: 2 })
      await expect(heading).toHaveCSS('letter-spacing', 'normal')
      await expect(heading).toHaveCSS('text-transform', 'none')
      const sidebar = (await page.getByTestId('dashboard-sidebar').boundingBox())!
      const box = (await card.boundingBox())!
      expect(sidebar.x).toBeGreaterThan(box.x)
      expect(box.x + box.width).toBeLessThanOrEqual(sidebar.x + 1)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    expect(await card.locator('.hh__table-wrap').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)

    if (shotsDir) {
      await page.mouse.move(0, 0)
      await page.evaluate(async () => { await document.fonts.ready })
      await card.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
      await page.waitForTimeout(400)
      mkdirSync(shotsDir, { recursive: true })
      await page.screenshot({ path: join(shotsDir, view.file), fullPage: false })
    }
  })
}

test('health history shows a Hindi hint for a single scan and hides on failure', async ({ page }) => {
  await setup(page, 'light', 'single')
  await openHistory(page, 'hi')
  const card = page.getByTestId('project-health-history')
  const hint = card.getByTestId('health-history-hint')
  await expect(hint).toHaveText('समय के साथ स्वास्थ्य के रुझान देखने के लिए कम से कम 2 स्कैन चलाएँ')
  await expect(hint).toHaveCSS('letter-spacing', 'normal')
  await expect(hint).toHaveCSS('text-transform', 'none')
  await expect(card.getByTestId('health-history-row')).toHaveCount(1)
  await page.route('**/api/**/health-history**', route => route.fulfill({ status: 503, contentType: 'application/json', body: '{}' }))
  const response = page.waitForResponse(r => r.url().includes('/health-history'))
  await openHistory(page, 'en')
  await response
  await expect(page.getByTestId('project-health-history')).toHaveCount(0)
  await expect(page.locator('#report-panel-history').getByText('Remove remaining circular dependencies')).toBeVisible()
})
