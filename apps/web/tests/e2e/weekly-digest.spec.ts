import { resolve } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'

/** Optional screenshots: set WEEKLY_DIGEST_SHOTS to an output directory (never hardcoded here). */
const shots = process.env.WEEKLY_DIGEST_SHOTS
async function snap(page: Page, name: string, target?: Locator) {
  if (!shots) return
  if (target) {
    await target.screenshot({ path: resolve(shots, name + '.png') })
    return
  }
  await page.screenshot({ path: resolve(shots, name + '.png'), fullPage: true })
}

const now = new Date().toISOString()
const preview = {
  success: true,
  generatedAt: now,
  windowDays: 7,
  summary: { projectCount: 2, scannedProjectCount: 2, totalFindings: 17, criticalCount: 2, highCount: 5, driftCount: 3, improvingCount: 1, regressingCount: 1, stableCount: 0, baselineCount: 0, headline: '' },
  projects: [
    { projectId: 'p1', projectName: 'Atlas Platform', latestScanId: 's2', latestScanAt: now, priorScanId: 's1', priorScanAt: now, fileCount: 1240, edgeCount: 3410, hasReport: true, findingCounts: { total: 12, critical: 2, high: 4, medium: 4, low: 2, info: 0 }, driftCount: 2, delta: { fileCount: 18, edgeCount: 42, totalFindings: 3, critical: 1, high: 1, driftCount: 1, riskScore: 41 }, healthDirection: 'regressing' },
    { projectId: 'p2', projectName: 'apps/docs-site', latestScanId: 's4', latestScanAt: now, priorScanId: 's3', priorScanAt: now, fileCount: 310, edgeCount: 702, hasReport: true, findingCounts: { total: 5, critical: 0, high: 1, medium: 2, low: 2, info: 0 }, driftCount: 1, delta: { fileCount: -6, edgeCount: -11, totalFindings: -4, critical: 0, high: -1, driftCount: 0, riskScore: -14 }, healthDirection: 'improving' }
  ]
}

async function mockApi(page: Page, role: 'owner' | 'admin' | 'member', options: { empty?: boolean; mailer?: boolean } = {}) {
  await page.addInitScript(() => {
    localStorage.setItem('structura-auth-session-v2', JSON.stringify({
      token: 'e2e', expiresAt: new Date(Date.now() + 3600e3).toISOString(),
      user: { id: 'user-1', fullName: 'Taylor Engineer', email: 't@example.test', company: 'Example', accountType: 'individual', verified: true, createdAt: new Date().toISOString() }
    }))
  })
  const state = { enabled: false, dayOfWeek: 1, hourUtc: 9 }
  const calls: string[] = []
  const puts: unknown[] = []
  await page.route('**/api/**', route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (!path.startsWith('/api/')) return route.fallback()
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (path.includes('digest')) calls.push(request.method() + ' ' + path)
    if (path === '/api/workspaces') return json({ success: true, workspaces: [{ id: 'workspace-1', name: 'Atlasmith', role, plan: 'pro', billing_status: 'active', seat_limit: null, created_at: now, updated_at: now }] })
    if (path.endsWith('/digest-settings') && request.method() === 'PUT') {
      const body = request.postDataJSON() as typeof state
      puts.push(body)
      Object.assign(state, body)
      return json({ success: true, settings: { workspaceId: 'workspace-1', ...state, updatedBy: 'user-1', updatedAt: now } })
    }
    if (path.endsWith('/digest-settings')) return json({ success: true, settings: { workspaceId: 'workspace-1', ...state, updatedBy: null, updatedAt: null } })
    if (path.endsWith('/digest/send-test') && request.method() === 'POST') {
      const mailer = options.mailer !== false
      return json({ ...preview, success: true, sent: mailer, deliveredTo: 't@example.test', mailerConfigured: mailer, preview })
    }
    if (path.endsWith('/digest/preview')) {
      return json(options.empty ? { success: true, generatedAt: now, windowDays: 7, summary: { projectCount: 0 }, projects: [] } : preview)
    }
    return json({ success: true, projects: [], members: [], invitations: [], events: [], scans: [] })
  })
  return { calls, puts }
}

test.use({ colorScheme: 'dark', reducedMotion: 'reduce' })

test('owner edits schedule, saves with feedback and previews the digest', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  const { puts } = await mockApi(page, 'owner')
  await page.goto('/en/w/workspace-1/settings')
  const section = page.getByTestId('weekly-digest-section')
  await expect(section).toBeVisible({ timeout: 20_000 })
  await expect(section.getByRole('heading', { name: 'Weekly health digest' })).toBeVisible()
  await section.getByTestId('digest-enabled').check()
  await section.getByTestId('digest-day').selectOption('5')
  await section.getByTestId('digest-hour').selectOption('17')
  await expect(section.getByTestId('digest-schedule')).toContainText('Friday')
  await expect(section.getByTestId('digest-schedule')).toContainText('17:00 UTC')
  await section.getByTestId('digest-save').click()
  await expect(section.getByTestId('digest-saved')).toHaveText('Digest settings saved.')
  expect(puts).toEqual([{ enabled: true, dayOfWeek: 5, hourUtc: 17 }])
  await snap(page, 'en-controls-zoom', section.getByTestId('weekly-digest-form'))

  await section.getByTestId('digest-preview').click()
  const panel = section.getByTestId('digest-preview-panel')
  await expect(panel.locator('[data-stat="findings"] dd')).toHaveText('17')
  await expect(panel.getByText('Atlas Platform')).toBeVisible()
  await expect(panel.getByTestId('digest-deltas').first()).toContainText('+41')
  await expect(panel.getByTestId('digest-top-findings').first()).toContainText('Critical 2')
  await expect(panel.locator('.digest__badge--regressing')).toHaveText('Regressing')
  await snap(page, 'en-section-preview', section)
})

test('preview shows the empty state when there are no projects', async ({ page }) => {
  await mockApi(page, 'admin', { empty: true })
  await page.goto('/en/w/workspace-1/settings')
  const section = page.getByTestId('weekly-digest-section')
  await section.getByTestId('digest-preview').click()
  await expect(section.getByTestId('digest-preview-empty')).toContainText('No projects yet')
})

test('renders right-to-left in Urdu with isolated UTC times and numbers', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await mockApi(page, 'owner')
  await page.goto('/ur/w/workspace-1/settings')
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  const section = page.getByTestId('weekly-digest-section')
  await expect(section.getByRole('heading', { name: 'ہفتہ وار ہیلتھ ڈائجسٹ' })).toBeVisible({ timeout: 20_000 })
  await section.getByTestId('digest-enabled').check()
  await expect(section.getByTestId('digest-schedule').locator('bdi')).toHaveText('09:00 UTC')
  await snap(page, 'ur-controls-zoom', section.getByTestId('weekly-digest-form'))
  await section.getByTestId('digest-preview').click()
  const panel = section.getByTestId('digest-preview-panel')
  await expect(panel.getByText('ورک اسپیس کا مجموعہ')).toBeVisible()
  await expect(panel.locator('[data-stat="findings"] bdi')).toHaveText('17')
  await snap(page, 'ur-section-preview', section)
})

test('regular members do not see the section and trigger no digest calls', async ({ page }) => {
  const { calls } = await mockApi(page, 'member')
  await page.goto('/en/w/workspace-1/settings')
  await expect(page.locator('.settings-section')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('weekly-digest-section')).toHaveCount(0)
  expect(calls).toEqual([])
})

test('send test email shows the sent confirmation', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await mockApi(page, 'owner')
  await page.goto('/en/w/workspace-1/settings')
  const section = page.getByTestId('weekly-digest-section')
  await expect(section.getByTestId('digest-send-test')).toBeVisible({ timeout: 20_000 })
  await section.getByTestId('digest-send-test').click()
  const sent = section.getByTestId('digest-send-test-sent')
  await expect(sent).toHaveText('Test digest sent to t@example.test')
  await expect(sent.locator('bdi')).toHaveAttribute('dir', 'ltr')
  await snap(page, 'en-send-test', section)
})

test('unconfigured mailer shows a notice and the preview in Urdu RTL', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await mockApi(page, 'owner', { mailer: false })
  await page.goto('/ur/w/workspace-1/settings')
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  const section = page.getByTestId('weekly-digest-section')
  await expect(section.getByTestId('digest-send-test')).toHaveText('ٹیسٹ ای میل بھیجیں', { timeout: 20_000 })
  await section.getByTestId('digest-send-test').click()
  await expect(section.getByTestId('digest-send-test-unconfigured')).toBeVisible()
  await expect(section.getByTestId('digest-preview-panel').locator('[data-stat="findings"] bdi')).toHaveText('17')
  await snap(page, 'ur-send-test', section)
})
