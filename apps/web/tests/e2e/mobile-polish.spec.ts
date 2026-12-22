import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { expect, test, type Locator, type Page } from '@playwright/test'

const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '../..')
const viewerHtml = pathToFileURL(resolve(root, 'dist-viewer/index.html')).href
const shots = process.env.MOBILE_POLISH_SHOTS

type Box = { x: number; y: number; width: number; height: number }
async function box(locator: Locator): Promise<Box> {
  const b = await locator.boundingBox()
  expect(b).not.toBeNull()
  return b as Box
}
const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

async function snap(page: Page, name: string, clip?: Box) {
  if (!shots) return
  await page.screenshot({ path: resolve(shots, clip ? 'crops' : '.', name + '.png'), ...(clip ? { clip: { x: 0, y: Math.max(0, clip.y - 12), width: 390, height: clip.height + 24 } } : {}) })
}

test.use({ viewport: { width: 390, height: 844 }, colorScheme: 'dark', reducedMotion: 'reduce' })

for (const lang of ['en', 'ur'] as const) {
  test.describe(lang, () => {
    test.use({ locale: lang === 'ur' ? 'ur-PK' : 'en-US' })

    test('mobile toast sits below the top bar', async ({ page }) => {
      await page.goto('/' + lang)
      const toast = page.locator('[data-toast-region] .toast-item').first()
      await expect(toast).toBeVisible()
      const header = await box(page.locator('header.landing-nav'))
      const t = await box(toast)
      expect(overlaps(t, header)).toBe(false)
      expect(t.x).toBeGreaterThanOrEqual(0)
      expect(t.x + t.width).toBeLessThanOrEqual(390)
      await snap(page, 'toast-' + lang)
      await snap(page, 'toast-' + lang, { x: 0, y: 0, width: 390, height: t.y + t.height })
    })

    test('mobile viewer footer: Take a tour clears the edge legend', async ({ page }) => {
      await page.goto(viewerHtml + '?embedded=1')
      await page.getByTestId('file-input').setInputFiles(resolve(root, 'tests/e2e/fixtures/dense-graph.test-only.json'))
      await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-ready', 'true', { timeout: 20_000 })
      const chip = page.getByTestId('graph-tour-chip')
      await expect(chip).toBeVisible()
      const legend = page.getByTestId('edge-style-legend')
      const c = await box(chip)
      const l = await box(legend)
      const f = await box(page.locator('footer.status'))
      expect(overlaps(c, l)).toBe(false)
      expect(c.y + c.height).toBeLessThanOrEqual(f.y)
      expect(l.x).toBeGreaterThanOrEqual(0)
      expect(l.x + l.width).toBeLessThanOrEqual(390)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
      await snap(page, 'viewer-' + lang)
      await snap(page, 'viewer-footer-' + lang, { x: 0, y: c.y, width: 390, height: f.y + f.height - c.y })
    })
  })
}

for (const lang of ['en', 'ur'] as const) {
  test('mobile drawer: plan badge, Plan & billing and Upgrade; billing closes it and opens Plan & billing (' + lang + ')', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('structura-auth-session-v2', JSON.stringify({
        token: 'e2e', expiresAt: new Date(Date.now() + 3600e3).toISOString(),
        user: { id: 'user-1', fullName: 'Taylor Engineer', email: 't@example.test', company: 'Example', accountType: 'individual', verified: true, createdAt: new Date().toISOString() }
      }))
    })
    const now = new Date().toISOString()
    await page.route('**/api/**', route => {
      const path = new URL(route.request().url()).pathname
      if (!path.startsWith('/api/')) return route.fallback()
      const json = (body: unknown) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) })
      if (path === '/api/workspaces') return json({ success: true, workspaces: [{ id: 'workspace-1', name: 'Atlasmith', role: 'owner', plan: 'free', billing_status: null, seat_limit: null, created_at: now, updated_at: now }] })
      if (/\/plan$/.test(path)) return json({ success: true, plan: 'free', limits: { serverScans: false, monthlyServerScans: 0, monthlyServerScansPerSeat: null, savedBrowserScans: 3 }, serverScansThisMonth: 0, savedBrowserScans: 0, usage: { month: '2026-12', serverScans: 0, savedBrowserScans: 0, seats: 1 }, features: {}, billing: { configured: true, status: null, interval: null, seatLimit: null, currentPeriodEnd: null, hasCustomer: false } })
      return json({ success: true, projects: [], members: [], invitations: [], events: [], scans: [] })
    })
    await page.goto('/' + lang + '/w/workspace-1/activity')
    await page.getByTestId('shell-menu-button').click()
    const drawer = page.locator('#app-shell-sidebar')
    await expect(page.getByTestId('sidebar-plan-badge')).toBeVisible()
    await expect(page.getByTestId('nav-billing')).toBeVisible()
    await expect(page.getByTestId('sidebar-upgrade')).toBeVisible()
    for (const id of ['sidebar-plan-badge', 'nav-billing', 'sidebar-upgrade']) {
      const b = await box(page.getByTestId(id))
      expect(b.x).toBeGreaterThanOrEqual(0)
      expect(b.x + b.width).toBeLessThanOrEqual(390)
    }
    await snap(page, 'drawer-' + lang)
    const d = await box(drawer)
    await snap(page, 'drawer-' + lang, { x: 0, y: 0, width: 390, height: Math.min(d.height, 844) })
    await page.getByTestId('nav-billing').click()
    await expect(page).toHaveURL(/\/w\/workspace-1\/billing$/)
    await expect(page.getByTestId('shell-close-button')).toHaveCount(0)
    await expect(page.getByTestId('billing-panel')).toBeInViewport()
    // Re-tapping while already on Plan & billing still closes the drawer and reveals the panel.
    await page.mouse.wheel(0, -2000)
    await page.getByTestId('shell-menu-button').click()
    await page.getByTestId('nav-billing').click()
    await expect(page.getByTestId('shell-close-button')).toHaveCount(0)
    await expect(page.getByTestId('billing-panel')).toBeInViewport()
    await snap(page, 'billing-' + lang)
  })
}
