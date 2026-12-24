import { resolve } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'

/** Optional screenshots: set DASHBOARD_UX_SHOTS to an output directory (never hardcoded here). */
const shots = process.env.DASHBOARD_UX_SHOTS
async function snap(page: Page, name: string, target?: Locator) {
  if (!shots) return
  if (target) {
    await target.screenshot({ path: resolve(shots, name + '.png') })
    return
  }
  await page.screenshot({ path: resolve(shots, name + '.png'), fullPage: true })
}

const now = new Date().toISOString()
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
const PLAN = { success: true, plan: 'pro', limits: { serverScans: true, monthlyServerScans: 100, monthlyServerScansPerSeat: null, savedBrowserScans: 50 }, serverScansThisMonth: 3, savedBrowserScans: 1, usage: { month: '2026-12', serverScans: 3, savedBrowserScans: 1, seats: 2 }, features: {}, billing: { configured: true, status: 'active', interval: 'month', seatLimit: null, currentPeriodEnd: '2027-01-22T00:00:00.000Z', hasCustomer: true } }

function scan(id: string, minutesAgo: number) {
  return { id, workspaceId: 'workspace-1', requestedBy: 'user-1', source: 'git', url: 'https://github.com/example/atlas-web.git', branch: 'main', status: 'succeeded', step: null, errorMessage: null, createdAt: ago(minutesAgo), updatedAt: ago(minutesAgo), startedAt: ago(minutesAgo), finishedAt: ago(minutesAgo) }
}

async function mockApi(page: Page, role: 'owner' | 'admin' | 'member') {
  await page.addInitScript(() => {
    localStorage.setItem('structura-auth-session-v2', JSON.stringify({
      token: 'e2e', expiresAt: new Date(Date.now() + 3600e3).toISOString(),
      user: { id: 'user-1', fullName: 'Taylor Engineer', email: 't@example.test', company: 'Example', accountType: 'individual', verified: true, createdAt: new Date().toISOString() }
    }))
  })
  const scans = [scan('aaaa1111-0000-4000-8000-000000000001', 5), scan('bbbb2222-0000-4000-8000-000000000002', 90)]
  const deleted: string[] = []
  const events = [
    { id: 'ev-1', actor_user_id: 'user-1', action: 'scan.deleted', target_type: 'scan', target_id: '7c9e6679-7425-40de-944b-e07fc1f90ae7', details: { project_id: 'project-1' }, created_at: ago(2) },
    { id: 'ev-2', actor_user_id: 'user-1', action: 'scan.created', target_type: 'scan', target_id: 'aaaa1111-0000-4000-8000-000000000001', details: { project_id: 'project-1' }, created_at: ago(5) },
    { id: 'ev-3', actor_user_id: 'user-1', action: 'project.deleted', target_type: 'project', target_id: 'project-9', details: { name: 'legacy-api' }, created_at: ago(30) },
    { id: 'ev-4', actor_user_id: 'user-1', action: 'project.created', target_type: 'project', target_id: 'project-1', details: { name: 'atlas-web' }, created_at: ago(60) }
  ]
  await page.route('**/api/**', route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (!path.startsWith('/api/')) return route.fallback()
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (path === '/api/workspaces') return json({ success: true, workspaces: [{ id: 'workspace-1', name: 'Atlasmith', role, plan: 'pro', billing_status: 'active', seat_limit: null, created_at: now, updated_at: now }] })
    if (path === '/api/billing/config') return json({ success: true, configured: true })
    if (/\/plan$/.test(path)) return json(PLAN)
    if (path.endsWith('/members')) return json({ success: true, members: [{ id: 'user-1', full_name: 'Taylor Engineer', email: 't@example.test', role, created_at: now }], invitations: [] })
    if (path.endsWith('/projects')) return json({ success: true, projects: [{ id: 'project-1', name: 'atlas-web', description: '', created_at: now, updated_at: now }] })
    if (path.endsWith('/audit')) return json({ success: true, events, next_cursor: null })
    const del = path.match(/\/scans\/([^/]+)$/)
    if (del && request.method() === 'DELETE') {
      deleted.push(del[1])
      const index = scans.findIndex(s => s.id === del[1])
      if (index >= 0) scans.splice(index, 1)
      return route.fulfill({ status: 204, body: '' })
    }
    if (path.endsWith('/scans')) return json({ success: true, scans })
    if (path.includes('digest-settings')) return json({ success: true, settings: { workspaceId: 'workspace-1', enabled: false, dayOfWeek: 1, hourUtc: 9, updatedBy: null, updatedAt: null } })
    if (path.endsWith('/api-tokens')) return json({ success: true, apiTokens: [] })
    return json({ success: true, projects: [], members: [], invitations: [], events: [], scans: [] })
  })
  return { deleted }
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 })
})

test('Settings and Plan & billing are separate pages with distinct workspace menu state', async ({ page }) => {
  await mockApi(page, 'owner')
  await page.goto('/en/w/workspace-1/settings')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Settings')
  await page.getByTestId('workspace-menu-trigger').click()
  await expect(page.getByTestId('nav-settings')).toHaveAttribute('aria-current', 'page')
  await expect(page.getByTestId('nav-billing')).not.toHaveAttribute('aria-current', 'page')
  await expect(page.getByTestId('billing-panel')).toHaveCount(0)
  await snap(page, 'settings-en')

  await page.getByTestId('nav-billing').click()
  await expect(page).toHaveURL(/\/en\/w\/workspace-1\/billing$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Plan & billing')
  await expect(page.getByTestId('billing-panel')).toBeVisible()
  await page.getByTestId('workspace-menu-trigger').click()
  await expect(page.getByTestId('nav-billing')).toHaveAttribute('aria-current', 'page')
  await expect(page.getByTestId('nav-settings')).not.toHaveAttribute('aria-current', 'page')
  await expect(page.getByTestId('weekly-digest-section')).toHaveCount(0)
  await snap(page, 'billing-en')
})

test('Stripe return lands on Plan & billing and legacy settings#billing links redirect', async ({ page }) => {
  await mockApi(page, 'owner')
  await page.goto('/en/w/workspace-1/billing?checkout=success')
  await expect(page.getByTestId('checkout-return-banner')).toBeVisible()
  await page.getByTestId('checkout-return-dismiss').click()
  await expect(page).toHaveURL(/\/en\/w\/workspace-1\/billing$/)
  await page.goto('/en/w/workspace-1/settings#billing')
  await expect(page).toHaveURL(/\/en\/w\/workspace-1\/billing$/)
  await expect(page.getByTestId('billing-panel')).toBeVisible()
})

test('landing page has no self-hosting section or links', async ({ page }) => {
  await page.goto('/en')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.locator('#self-host')).toHaveCount(0)
  await expect(page.locator('a[href*="self-host"]')).toHaveCount(0)
  await expect(page.getByText(/self-host/i)).toHaveCount(0)
  await snap(page, 'landing-no-selfhost-en')
})

for (const lang of ['en', 'ur'] as const) {
  test('Activity renders project and scan events (' + lang + ')', async ({ page }) => {
    await mockApi(page, 'owner')
    await page.goto('/' + lang + '/w/workspace-1/activity')
    const list = page.getByTestId('activity-list')
    await expect(list.getByTestId('activity-row')).toHaveCount(4)
    if (lang === 'en') {
      // Names and ids are wrapped in Unicode isolates (the plain-text twin of <bdi>); compare without them.
      const text = (await list.textContent())!.replace(/[\u2068\u2069]/g, '')
      expect(text).toContain('Taylor Engineer deleted scan 7c9e6679 from atlas-web')
      expect(text).toContain('Taylor Engineer added scan aaaa1111 to atlas-web')
      expect(text).toContain('Taylor Engineer deleted project legacy-api')
      expect(text).toContain('Taylor Engineer created project atlas-web')
    } else {
      await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
      await expect(list).toContainText('حذف کیا')
      await expect(list).toContainText('بنایا')
      await expect(list).not.toContainText('made a change')
    }
    await snap(page, 'activity-' + (lang === 'en' ? 'en' : 'ur-rtl'))
  })

  test('owner deletes a scan with inline confirmation (' + lang + ')', async ({ page }) => {
    const { deleted } = await mockApi(page, 'owner')
    await page.goto('/' + lang + '/w/workspace-1/scans')
    const rows = page.locator('.scan-list .rows > li')
    await expect(rows).toHaveCount(2)
    const second = rows.nth(1)
    await second.getByTestId('scan-delete-button').click()
    await expect(second.getByTestId('scan-delete-yes')).toBeVisible()
    await expect(second).toContainText(lang === 'en' ? 'Delete this scan?' : 'یہ اسکین حذف کریں؟')
    await snap(page, 'scan-delete-' + (lang === 'en' ? 'en' : 'ur-rtl'))
    if (lang === 'en') await snap(page, 'scan-delete-zoom', second)
    await second.getByTestId('scan-delete-yes').click()
    await expect(rows).toHaveCount(1)
    expect(deleted).toEqual(['bbbb2222-0000-4000-8000-000000000002'])
  })
}

test('admin sees Delete, regular member does not', async ({ page, browser }) => {
  await mockApi(page, 'admin')
  await page.goto('/en/w/workspace-1/scans')
  await expect(page.getByTestId('scan-delete-button').first()).toBeVisible()
  const memberPage = await browser.newPage()
  await mockApi(memberPage, 'member')
  await memberPage.goto('/en/w/workspace-1/scans')
  await expect(memberPage.locator('.scan-list .rows > li')).toHaveCount(2)
  await expect(memberPage.getByTestId('scan-delete-button')).toHaveCount(0)
  await memberPage.close()
})
