import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

const SHOTS_DIR = process.env.DANGER_ZONE_SHOTS ? resolve(process.env.DANGER_ZONE_SHOTS) : null
if (SHOTS_DIR) mkdirSync(SHOTS_DIR, { recursive: true })

async function shot(page: Page, name: string) {
  if (SHOTS_DIR) await page.screenshot({ path: resolve(SHOTS_DIR, name) })
}

/** Zoomed crop around a locator, with padding, via a clip (keeps page context around the control). */
async function cropShot(page: Page, name: string, selector: string, padding = 24) {
  if (!SHOTS_DIR) return
  const box = (await page.locator(selector).boundingBox())!
  const viewport = page.viewportSize()!
  const x = Math.max(0, box.x - padding)
  const y = Math.max(0, box.y - padding)
  await page.screenshot({
    path: resolve(SHOTS_DIR, name),
    clip: {
      x,
      y,
      width: Math.min(viewport.width - x, box.width + padding * 2),
      height: Math.min(viewport.height - y, box.height + padding * 2)
    }
  })
}

const now = new Date().toISOString()
const PLAN = { success: true, plan: 'pro', limits: { serverScans: true, monthlyServerScans: 100, monthlyServerScansPerSeat: null, savedBrowserScans: 50 }, serverScansThisMonth: 3, savedBrowserScans: 1, usage: { month: '2026-12', serverScans: 3, savedBrowserScans: 1, seats: 2 }, features: {}, billing: { configured: true, status: 'active', interval: 'month', seatLimit: null, currentPeriodEnd: '2027-01-22T00:00:00.000Z', hasCustomer: true } }

type DeleteOutcome = 'ok' | 'last'

async function mockApi(page: Page, opts: { outcome?: DeleteOutcome; workspaces?: number; theme?: 'light' | 'dark' } = {}) {
  const count = opts.workspaces ?? 2
  await page.addInitScript(theme => {
    localStorage.setItem('structura-auth-session-v2', JSON.stringify({
      token: 'e2e', expiresAt: new Date(Date.now() + 3600e3).toISOString(),
      user: { id: 'user-1', fullName: 'Taylor Engineer', email: 't@example.test', company: 'Example', accountType: 'individual', verified: true, createdAt: new Date().toISOString() }
    }))
    if (theme) localStorage.setItem('theme', theme)
  }, opts.theme ?? null)
  let deleted = false
  const all = [
    { id: 'workspace-1', name: 'Atlasmith', role: 'owner', plan: 'pro', billing_status: 'active', seat_limit: null, created_at: now, updated_at: now },
    { id: 'workspace-2', name: 'Side project', role: 'owner', plan: 'free', billing_status: null, seat_limit: null, created_at: now, updated_at: now }
  ].slice(0, count)
  const deletes: string[] = []
  await page.route('**/api/**', route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (!path.startsWith('/api/')) return route.fallback()
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (path === '/api/workspaces/workspace-1' && request.method() === 'DELETE') {
      deletes.push(path)
      if (opts.outcome === 'last') {
        return json({ success: false, code: 'LAST_WORKSPACE_CANNOT_BE_DELETED', message: 'You cannot delete your only workspace. Create another workspace first.' }, 409)
      }
      deleted = true
      return json({ success: true, deletedWorkspaceId: 'workspace-1' })
    }
    if (path === '/api/workspaces') return json({ success: true, workspaces: deleted ? all.filter(w => w.id !== 'workspace-1') : all })
    if (path === '/api/billing/config') return json({ success: true, configured: true })
    if (/\/plan$/.test(path)) return json(PLAN)
    if (path.endsWith('/members')) return json({ success: true, members: [], invitations: [] })
    if (path.endsWith('/projects')) return json({ success: true, projects: [] })
    if (path.endsWith('/scans')) return json({ success: true, scans: [] })
    if (path.includes('digest-settings')) return json({ success: true, settings: { workspaceId: 'workspace-1', enabled: false, dayOfWeek: 1, hourUtc: 9, updatedBy: null, updatedAt: null } })
    if (path.endsWith('/api-tokens')) return json({ success: true, apiTokens: [] })
    return json({ success: true, projects: [], members: [], invitations: [], events: [], scans: [] })
  })
  return deletes
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 })
})

test('owner deletes a workspace after typing its name, sees a toast and lands in the next workspace', async ({ page }) => {
  const deletes = await mockApi(page)
  await page.goto('/en/w/workspace-1/settings')
  const zone = page.getByTestId('settings-danger-zone')
  await expect(zone).toBeVisible()
  await zone.scrollIntoViewIfNeeded()
  await expect(zone.getByRole('heading', { name: 'Danger zone' })).toBeVisible()
  await expect(page.getByTestId('settings-danger-delete')).toHaveText('Delete workspace')
  await expect(page.getByTestId('settings-danger-action')).toHaveAttribute('href', /\/w\/workspace-1\/members/)
  await shot(page, 'danger-zone-card-en.png')

  await page.getByTestId('settings-danger-delete').click()
  const confirm = page.getByTestId('settings-danger-confirm')
  await expect(confirm).toBeVisible()
  await expect(page.getByTestId('settings-danger-prompt')).toContainText('Type "Atlasmith" to confirm')
  await expect(page.getByTestId('settings-danger-confirm-input')).toBeFocused()
  const finalDelete = page.getByTestId('settings-danger-confirm-delete')
  await expect(finalDelete).toBeDisabled()
  await page.getByTestId('settings-danger-confirm-input').fill('atlasmith')
  await expect(finalDelete).toBeDisabled()
  await page.getByTestId('settings-danger-confirm-input').fill('Atlasmith')
  await expect(finalDelete).toBeEnabled()
  await cropShot(page, 'danger-zone-confirm-zoom.png', '[data-testid="settings-danger-zone"]')

  await finalDelete.click()
  await expect(page.getByText('Workspace deleted')).toBeVisible()
  await expect(page).toHaveURL(/\/en\/w\/workspace-2(\/|$)/)
  expect(deletes).toHaveLength(1)
})

test('409 LAST_WORKSPACE_CANNOT_BE_DELETED shows a friendly inline banner and an error toast', async ({ page }) => {
  await mockApi(page, { outcome: 'last', workspaces: 1 })
  await page.goto('/en/w/workspace-1/settings')
  const zone = page.getByTestId('settings-danger-zone')
  await expect(zone).toBeVisible()
  await expect(page.getByTestId('settings-danger-only-note')).toContainText('Create another workspace before deleting this one')
  await page.getByTestId('settings-danger-delete').click()
  await page.getByTestId('settings-danger-confirm-input').fill('Atlasmith')
  await page.getByTestId('settings-danger-confirm-delete').click()
  const banner = page.getByTestId('settings-danger-error')
  await expect(banner).toBeVisible()
  await expect(banner).toHaveText('You cannot delete your only workspace. Create another workspace first.')
  const toastRegion = page.getByRole('region', { name: 'Notifications' })
  await expect(toastRegion).toContainText('You cannot delete your only workspace.')
  await expect(page).toHaveURL(/\/en\/w\/workspace-1\/settings/)
  await zone.scrollIntoViewIfNeeded()
  await shot(page, 'danger-zone-409-error-en.png')
})

test('Urdu RTL renders the Danger Zone confirmation aligned to the start edge', async ({ page }) => {
  await mockApi(page)
  await page.goto('/ur/w/workspace-1/settings')
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  const zone = page.getByTestId('settings-danger-zone')
  await expect(zone).toBeVisible()
  await page.getByTestId('settings-danger-delete').click()
  await expect(page.getByTestId('settings-danger-confirm')).toBeVisible()
  await page.getByTestId('settings-danger-confirm-input').fill('Atlasmith')
  await expect(page.getByTestId('settings-danger-confirm-delete')).toBeEnabled()
  const zoneBox = (await zone.boundingBox())!
  const inputBox = (await page.getByTestId('settings-danger-confirm-input').boundingBox())!
  // RTL: the input hugs the right (start) edge of the card.
  expect(zoneBox.x + zoneBox.width - (inputBox.x + inputBox.width)).toBeLessThan(40)
  const deleteBox = (await page.getByTestId('settings-danger-delete').boundingBox())!
  // RTL: the actions sit at the end (left) side of the card.
  // RTL: the actions sit at the start (right) side of the card.
  expect(zoneBox.x + zoneBox.width - (deleteBox.x + deleteBox.width)).toBeLessThan(deleteBox.x - zoneBox.x)
  await zone.scrollIntoViewIfNeeded()
  await shot(page, 'danger-zone-ur-rtl.png')
})
