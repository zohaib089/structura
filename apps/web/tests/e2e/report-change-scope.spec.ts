import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { changeScopeFixture } from '../support/change-scope-fixture'

const now = new Date().toISOString()
const scan = {
  id: 'scan-new', workspaceId: 'workspace-1', requestedBy: 'user-1', source: 'git', url: 'https://github.com/acme/app', branch: 'main',
  status: 'succeeded', step: null, errorMessage: null, createdAt: now, updatedAt: now, startedAt: now, finishedAt: now, projectId: 'default'
}
const scanPath = (locale: string) => '/' + locale + '/w/workspace-1/projects/default/scans/scan-new'
/** Set SCOPE_SHOTS_DIR to also write the four review screenshots. */
const shotsDir = process.env.SCOPE_SHOTS_DIR

async function mockReport(page: Page, withChangeScope: boolean) {
  await page.addInitScript(() => {
    localStorage.setItem(
      'structura-auth-session-v2',
      JSON.stringify({
        token: 'e2e',
        expiresAt: new Date(Date.now() + 3600e3).toISOString(),
        user: { id: 'user-1', fullName: 'Taylor Engineer', email: 't@example.test', company: 'Example', accountType: 'individual', verified: true, createdAt: new Date().toISOString() }
      })
    )
  })
  await page.route('**/api/**', (route) => {
    const url = new URL(route.request().url())
    if (!url.pathname.startsWith('/api/')) return route.fallback()
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    if (url.pathname.endsWith('/report')) {
      return json({
        success: true,
        report: {
          schemaVersion: '1.3.0',
          generatedAt: now,
          analysers: {},
          history: null,
          findings: [],
          improvements: [],
          ...(withChangeScope ? { changeScope: changeScopeFixture } : {})
        }
      })
    }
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

async function noSidewaysScroll(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
}

async function shoot(page: Page, panel: Locator, name: string) {
  if (!shotsDir) return
  mkdirSync(shotsDir, { recursive: true })
  // A tall viewport keeps the sticky header off the panel; the clip is the panel plus a small margin.
  const width = page.viewportSize()!.width
  await page.setViewportSize({ width, height: 2800 })
  await page.evaluate(() => window.scrollTo(0, 0))
  const box = (await panel.boundingBox())!
  const margin = 12
  const x = Math.max(0, box.x - margin)
  await page.screenshot({
    path: join(shotsDir, name + '.png'),
    clip: { x, y: Math.max(0, box.y - margin), width: Math.min(width - x, box.width + margin * 2), height: box.height + margin * 2 }
  })
}

test('shows the change scope panel with radius, source graph and not-in-graph marker', async ({ page }) => {
  await mockReport(page, true)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(scanPath('en'))
  const panel = page.getByTestId('change-scope')
  await expect(panel.getByRole('heading', { name: 'Change scope' })).toBeVisible()
  await expect(panel.getByTestId('change-scope-stats')).toContainText('Outside the plan')

  const rows = panel.getByTestId('change-scope-out-file')
  await expect(rows).toHaveCount(3)
  await expect(rows.nth(0)).toContainText('12 direct, 48 transitive dependents')
  await expect(rows.nth(1)).toContainText('Deleted')
  await expect(rows.nth(1)).toContainText('Counted in the graph from before the change')
  await expect(rows.nth(2).getByTestId('change-scope-not-in-graph')).toBeVisible()
  await expect(rows.nth(1).locator('code.path').first()).toHaveAttribute('title', /stripe-v1-compatibility-layer/)

  const toggle = panel.getByRole('button', { name: 'Show: Changed files in the plan' })
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(panel.getByTestId('change-scope-in')).toBeHidden()
  await toggle.click()
  await expect(panel.getByRole('button', { name: 'Hide: Changed files in the plan' })).toHaveAttribute('aria-expanded', 'true')
  await expect(panel.getByTestId('change-scope-in')).toContainText('src/billing/tax/vat-rates.ts')
  expect(await noSidewaysScroll(page)).toBeLessThanOrEqual(0)
  await shoot(page, panel, 'change-scope-en-desktop')
})

test('leaves the panel out when the report has no changeScope', async ({ page }) => {
  await mockReport(page, false)
  await page.goto(scanPath('en'))
  await expect(page.getByRole('tab', { name: /summary/i })).toBeVisible()
  await expect(page.getByTestId('change-scope')).toHaveCount(0)
})

test('reads right to left in Urdu and mirrors the row layout', async ({ page }) => {
  await mockReport(page, true)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(scanPath('ur'))
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  const panel = page.getByTestId('change-scope')
  await expect(panel.getByRole('heading', { name: 'تبدیلی کا دائرہ' })).toBeVisible()
  await expect(panel).not.toContainText('Change scope')

  const row = panel.getByTestId('change-scope-out-file').first()
  const what = await row.locator('.file__what').boundingBox()
  const radius = await row.locator('.file__radius').boundingBox()
  // In RTL the file column starts on the right, so the radius column sits to its left.
  expect(radius!.x).toBeLessThan(what!.x)
  const badge = await row.locator('.badge').first().boundingBox()
  const path = await row.locator('code.path').first().boundingBox()
  expect(badge!.x).toBeGreaterThan(path!.x)

  await panel.getByTestId('change-scope-in-toggle').click()
  expect(await noSidewaysScroll(page)).toBeLessThanOrEqual(0)
  await shoot(page, panel, 'change-scope-ur-desktop')
})

for (const locale of ['en', 'ur']) {
  test('fits a 390px phone in ' + locale + ': rows stack and nothing scrolls sideways', async ({ page }) => {
    await mockReport(page, true)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(scanPath(locale))
    const panel = page.getByTestId('change-scope')
    await expect(panel).toBeVisible()
    await panel.getByTestId('change-scope-in-toggle').click()

    const row = panel.getByTestId('change-scope-out-file').nth(1)
    const what = await row.locator('.file__what').boundingBox()
    const radius = await row.locator('.file__radius').boundingBox()
    expect(radius!.y).toBeGreaterThanOrEqual(what!.y + what!.height - 1)
    const panelBox = await panel.boundingBox()
    expect(what!.width).toBeLessThanOrEqual(panelBox!.width)

    const clipped = await panel.evaluate((element) => element.scrollWidth - element.clientWidth)
    expect(clipped).toBeLessThanOrEqual(0)
    expect(await noSidewaysScroll(page)).toBeLessThanOrEqual(0)
    await expect(row.locator('code.path').first()).toHaveAttribute('title', /stripe-v1-compatibility-layer/)
    await shoot(page, panel, 'change-scope-' + locale + '-phone')
  })
}
