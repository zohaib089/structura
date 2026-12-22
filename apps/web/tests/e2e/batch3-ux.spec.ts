import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'

const SHOTS_DIR = process.env.BATCH3_UX_SHOTS ? resolve(process.env.BATCH3_UX_SHOTS) : null
if (SHOTS_DIR) mkdirSync(SHOTS_DIR, { recursive: true })

async function shot(page: Page, name: string, target?: Locator) {
  if (!SHOTS_DIR) return
  if (target) await target.screenshot({ path: resolve(SHOTS_DIR, name) })
  else await page.screenshot({ path: resolve(SHOTS_DIR, name) })
}

const now = new Date().toISOString()
const ago = (m: number) => new Date(Date.now() - m * 60_000).toISOString()
const PLAN = { success: true, plan: 'pro', limits: { serverScans: true, monthlyServerScans: 100, monthlyServerScansPerSeat: null, savedBrowserScans: 50 }, serverScansThisMonth: 3, savedBrowserScans: 1, usage: { month: '2026-12', serverScans: 3, savedBrowserScans: 1, seats: 2 }, features: {}, billing: { configured: true, status: 'active', interval: 'month', seatLimit: null, currentPeriodEnd: '2027-01-22T00:00:00.000Z', hasCustomer: true } }

function scan(id: string, minutesAgo: number, status = 'succeeded') {
  return { id, workspaceId: 'workspace-1', requestedBy: 'user-1', source: 'upload', url: null, branch: null, status, step: null, errorMessage: status === 'failed' ? 'Upload failed' : null, createdAt: ago(minutesAgo), updatedAt: ago(minutesAgo), startedAt: ago(minutesAgo), finishedAt: ago(minutesAgo) }
}

async function mockApi(page: Page, opts: { projects?: boolean } = {}) {
  await page.addInitScript(() => {
    localStorage.setItem('structura-auth-session-v2', JSON.stringify({
      token: 'e2e', expiresAt: new Date(Date.now() + 3600e3).toISOString(),
      user: { id: 'user-1', fullName: 'Taylor Engineer', email: 't@example.test', company: 'Example', accountType: 'individual', verified: true, createdAt: new Date().toISOString() }
    }))
  })
  const scans = [scan('aaaa1111-0000-4000-8000-000000000001', 5), scan('bbbb2222-0000-4000-8000-000000000002', 90, 'failed')]
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    if (!path.startsWith('/api/')) return route.fallback()
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (path === '/api/workspaces') return json({ success: true, workspaces: [{ id: 'workspace-1', name: 'Atlasmith', role: 'owner', plan: 'pro', billing_status: 'active', seat_limit: null, created_at: now, updated_at: now }] })
    if (path === '/api/billing/config') return json({ success: true, configured: true })
    if (/\/plan$/.test(path)) return json(PLAN)
    if (path.endsWith('/members')) return json({ success: true, members: [], invitations: [] })
    if (path.endsWith('/projects')) return json({ success: true, projects: opts.projects ? [{ id: 'project-1', name: 'atlas-web', description: '', created_at: now, updated_at: now }] : [] })
    if (path.endsWith('/scans')) return json({ success: true, scans })
    if (path.includes('digest-settings')) return json({ success: true, settings: { workspaceId: 'workspace-1', enabled: false, dayOfWeek: 1, hourUtc: 9, updatedBy: null, updatedAt: null } })
    if (path.endsWith('/api-tokens')) return json({ success: true, apiTokens: [] })
    return json({ success: true, projects: [], members: [], invitations: [], events: [], scans: [] })
  })
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 })
})

test('projects empty state is a centred card with a CTA to Open project, and recent scans rows are structured', async ({ page }) => {
  await mockApi(page)
  await page.goto('/en/w/workspace-1')
  const empty = page.getByTestId('projects-empty')
  await expect(empty).toBeVisible()
  const box = (await empty.boundingBox())!
  expect(box.width).toBeLessThanOrEqual(30 * 16 + 1)
  const cta = empty.getByRole('link')
  await expect(cta).toHaveAttribute('href', /\/w\/workspace-1\/new$/)
  const border = await empty.evaluate(el => getComputedStyle(el).borderTopStyle)
  expect(border).toBe('solid')

  const recent = page.getByTestId('recent-workspace-scans')
  const item = recent.locator('.projects-home__strip-item').first()
  await expect(item).toBeVisible()
  expect(await item.evaluate(el => getComputedStyle(el).display)).toBe('grid')
  await expect(item.getByTestId('recent-scan-source')).toBeVisible()
  const time = item.locator('.projects-home__strip-time')
  expect(await time.evaluate(el => getComputedStyle(el).borderInlineStartStyle)).toBe('solid')
  const src = (await item.getByTestId('recent-scan-source').boundingBox())!
  const meta = (await item.getByTestId('recent-scan-meta').boundingBox())!
  expect(Math.abs((src.y + src.height / 2) - (meta.y + meta.height / 2))).toBeLessThan(6)
  await shot(page, 'projects-empty-en.png')
})

test('open project drop zone is well proportioned with source tabs', async ({ page }) => {
  await mockApi(page, { projects: true })
  await page.goto('/en/w/workspace-1/new')
  const card = page.getByTestId('open-project-card')
  await expect(card).toBeVisible()
  await expect(card.getByRole('tab')).toHaveCount(3)
  const drop = card.locator('.open-source__drop').first()
  const box = (await drop.boundingBox())!
  expect(box.height).toBeGreaterThanOrEqual(250)
  expect(box.width).toBeGreaterThan(500)
  await card.getByRole('tab').nth(1).click()
  await expect(card.getByRole('tab').nth(1)).toHaveAttribute('aria-selected', 'true')
  await card.getByRole('tab').nth(0).click()
  await shot(page, 'open-project-en.png')
})

test('settings token form controls are aligned and the danger zone is distinct', async ({ page }) => {
  await mockApi(page, { projects: true })
  await page.goto('/en/w/workspace-1/settings')
  const label = page.getByTestId('api-token-label')
  const expiry = page.getByTestId('api-token-expiry')
  await expect(label).toBeVisible()
  const a = (await label.boundingBox())!
  const b = (await expiry.boundingBox())!
  expect(Math.abs(a.height - b.height)).toBeLessThan(1)
  expect(Math.abs(a.y - b.y)).toBeLessThan(1)
  const danger = page.getByTestId('settings-danger-zone')
  await danger.scrollIntoViewIfNeeded()
  await expect(danger).toBeVisible()
  await expect(danger.getByRole('heading', { name: 'Danger zone' })).toBeVisible()
  await expect(page.getByTestId('settings-danger-action')).toHaveAttribute('href', /\/w\/workspace-1\/members/)
  expect(await danger.evaluate(el => getComputedStyle(el).borderTopStyle)).toBe('solid')
  await shot(page, 'settings-controls-zoom.png', page.getByTestId('api-token-form'))
  await page.screenshot(SHOTS_DIR ? { path: resolve(SHOTS_DIR, 'settings-danger-zone-en.png'), fullPage: true } : {})
})

test('graph filter drawer opens below the top bar and clear of the floating toolbar', async ({ page }) => {
  await page.goto('/en/viewer')
  await expect(page.locator('.canvas[data-ready="true"]')).toBeVisible({ timeout: 15000 })
  const rail = page.locator('aside.rail')
  const topbar = (await page.locator('header.topbar').boundingBox())!
  await page.getByTestId('graph-filter-toggle').click()
  await expect(rail).toHaveClass(/is-open/)
  await page.waitForTimeout(400)
  const r = (await rail.boundingBox())!
  expect(r.y).toBeGreaterThanOrEqual(topbar.y + topbar.height - 1)
  const bar = (await page.locator('.floating-bar').boundingBox())!
  expect(bar.x).toBeGreaterThanOrEqual(r.x + r.width)
  await shot(page, 'graph-left-drawer-en.png')
  await page.getByTestId('graph-filter-toggle').click()
  await expect(rail).not.toHaveClass(/is-open/)
})
