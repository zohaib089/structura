import { expect, test, type Page } from '@playwright/test'

// Screenshots are written only when SCAN_TREND_SHOTS names a folder.
const shotsDir = process.env.SCAN_TREND_SHOTS ?? ''
const shot = (name: string) => (shotsDir ? { path: shotsDir.replace(/\/$/, '') + '/' + name } : {})

const now = new Date().toISOString()
const at = (days: number) => new Date(Date.now() - days * 864e5).toISOString()
const fc = (total: number) => ({ total, critical: 0, high: total, medium: 0, low: 0, info: 0 })
const multi = [
  { scanId: 's1', createdAt: at(6), source: 'git', fileCount: 120, edgeCount: 300, hasReport: true, cycleCount: 4, findingCounts: fc(18) },
  { scanId: 's2', createdAt: at(4), source: 'browser', fileCount: 126, edgeCount: 310, hasReport: false, cycleCount: null, findingCounts: null },
  { scanId: 's3', createdAt: at(2), source: 'git', fileCount: 131, edgeCount: 322, hasReport: true, cycleCount: 3, findingCounts: fc(12) },
  { scanId: 'scan-new', createdAt: now, source: 'git', fileCount: 138, edgeCount: 329, hasReport: true, cycleCount: 2, findingCounts: fc(9) }
]

async function mockApi(page: Page, points: unknown[]) {
  await page.addInitScript(() => {
    localStorage.setItem('structura-auth-session-v2', JSON.stringify({
      token: 'e2e', expiresAt: new Date(Date.now() + 3600e3).toISOString(),
      user: { id: 'user-1', fullName: 'Taylor Engineer', email: 't@example.test', company: 'Example', accountType: 'individual', verified: true, createdAt: new Date().toISOString() }
    }))
  })
  const scan = { id: 'scan-new', workspaceId: 'workspace-1', requestedBy: 'user-1', source: 'git', url: 'https://github.com/acme/app', branch: 'main', status: 'succeeded', step: null, errorMessage: null, createdAt: now, updatedAt: now, startedAt: now, finishedAt: now, projectId: 'default' }
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url())
    if (!url.pathname.startsWith('/api/')) return route.fallback()
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (url.pathname.endsWith('/scans/trend')) return json({ success: true, projectId: 'default', points })
    if (url.pathname.endsWith('/scans/scan-new/report')) {
      return json({ success: true, report: { schemaVersion: '1.3.0', generatedAt: now, analysers: {}, history: null, findings: [], improvements: [] } })
    }
    if (url.pathname.endsWith('/scans/scan-new')) return json({ success: true, scan })
    if (url.pathname.endsWith('/scans')) return json({ success: true, scans: [scan] })
    if (url.pathname.endsWith('/workspaces')) {
      return json({ success: true, workspaces: [{ id: 'workspace-1', name: 'Atlasmith', role: 'owner', plan: 'pro', created_at: now, updated_at: now }] })
    }
    if (url.pathname.endsWith('/projects')) {
      return json({ success: true, projects: [{ id: 'default', name: 'Atlasmith', description: '', created_at: now, updated_at: now }] })
    }
    return json({ success: true })
  })
}

const historyPath = (locale: string) => `/${locale}/w/workspace-1/projects/default/scans/scan-new/history`

test('History tab shows Files, Links, Loops and Findings trend cards', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await mockApi(page, multi)
  await page.goto(historyPath('en'))
  const strip = page.getByTestId('scan-trend')
  await expect(strip.getByTestId('scan-trend-files')).toBeVisible({ timeout: 15000 })
  await expect(strip.getByTestId('scan-trend-files')).toContainText('138')
  await expect(strip.getByTestId('scan-trend-files').getByTestId('scan-trend-delta')).toContainText('+18')
  await expect(strip.getByTestId('scan-trend-links')).toContainText('+29')
  await expect(strip.getByTestId('scan-trend-loops').getByTestId('scan-trend-delta')).toContainText(/\u22122\W* since the first of 3 scans/)
  await expect(strip.getByTestId('scan-trend-findings')).toContainText('9')
  await expect(strip.getByTestId('scan-trend-findings').getByTestId('scan-trend-delta')).toContainText('\u22129')
  await expect(strip.locator('svg[role="img"] polyline')).toHaveCount(4)
  await expect(strip.getByTestId('scan-trend-files').locator('svg')).toHaveAttribute('aria-label', /Files across the last 4 scans, latest 138/)
  await page.screenshot(shot('en-history-full.png'))
  await strip.screenshot(shot('en-trend-cards-crop.png'))
})

test('a single scan shows a baseline note without a broken sparkline', async ({ page }) => {
  await mockApi(page, [multi[1]])
  await page.goto(historyPath('en'))
  await expect(page.getByTestId('scan-trend-single')).toBeVisible({ timeout: 15000 })
  await expect(page.getByTestId('scan-trend').locator('polyline')).toHaveCount(0)
  await expect(page.getByTestId('scan-trend-findings')).toContainText('No report')
  await page.getByTestId('scan-trend').screenshot(shot('en-trend-single.png'))
})

test('Urdu renders right to left with readable sparklines', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await mockApi(page, multi)
  await page.goto(historyPath('ur'))
  const strip = page.getByTestId('scan-trend')
  await expect(strip.getByTestId('scan-trend-files')).toBeVisible({ timeout: 15000 })
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await expect(strip).toContainText('اسکین کی صحت کا رجحان')
  await expect(strip.locator('svg[dir="ltr"] polyline')).toHaveCount(4)
  await page.screenshot(shot('ur-history-full.png'))
  await strip.screenshot(shot('ur-trend-cards-crop.png'))
})
