import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

const SHOTS_DIR = process.env.DASHBOARD_POLISH_SHOTS ? resolve(process.env.DASHBOARD_POLISH_SHOTS) : null
if (SHOTS_DIR) mkdirSync(SHOTS_DIR, { recursive: true })

async function shot(page: Page, name: string) {
  if (SHOTS_DIR) await page.screenshot({ path: resolve(SHOTS_DIR, name) })
}

/** Zoomed crop around a locator with padding. */
async function cropShot(page: Page, name: string, selector: string, padding = 24) {
  if (!SHOTS_DIR) return
  const box = (await page.locator(selector).boundingBox())!
  const viewport = page.viewportSize()!
  const x = Math.max(0, box.x - padding)
  const y = Math.max(0, box.y - padding)
  await page.screenshot({
    path: resolve(SHOTS_DIR, name),
    clip: { x, y, width: Math.min(viewport.width - x, box.width + padding * 2), height: Math.min(viewport.height - y, box.height + padding * 2) }
  })
}

const now = new Date().toISOString()
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()

async function mockApi(page: Page, opts: { theme?: 'light' | 'dark'; configured?: boolean; plan?: 'free' | 'pro' } = {}) {
  await page.addInitScript(({ theme }) => {
    localStorage.setItem('structura-auth-session-v2', JSON.stringify({
      token: 'e2e', expiresAt: new Date(Date.now() + 3600e3).toISOString(),
      user: { id: 'user-1', fullName: 'Taylor Engineer', email: 't@example.test', company: 'Example', accountType: 'individual', verified: true, createdAt: new Date().toISOString() }
    }))
    if (theme) localStorage.setItem('theme', theme)
  }, { theme: opts.theme ?? 'dark' })
  const configured = opts.configured ?? true
  const plan = opts.plan ?? 'free'
  const PLAN = { success: true, plan, limits: { serverScans: true, monthlyServerScans: 100, monthlyServerScansPerSeat: null, savedBrowserScans: 50 }, serverScansThisMonth: 3, savedBrowserScans: 1, usage: { month: '2026-12', serverScans: 3, savedBrowserScans: 1, seats: 2 }, features: {}, billing: { configured, status: null, interval: null, seatLimit: null, currentPeriodEnd: null, hasCustomer: false } }
  const events = [
    { id: 'ev-1', actor_user_id: 'user-1', action: 'scan.deleted', target_type: 'scan', target_id: '7c9e6679-7425-40de-944b-e07fc1f90ae7', details: { project_id: 'project-1' }, created_at: ago(20) },
    { id: 'ev-2', actor_user_id: 'user-2', action: 'member.invited', target_type: 'invite', target_id: 'inv-1', details: { email: 'sam@example.test' }, created_at: ago(120) },
    { id: 'ev-3', actor_user_id: 'user-1', action: 'scan.created', target_type: 'scan', target_id: 'aaaa1111-0000-4000-8000-000000000001', details: { project_id: 'project-1' }, created_at: daysAgo(1) },
    { id: 'ev-4', actor_user_id: 'user-2', action: 'member.role_changed', target_type: 'member', target_id: 'user-1', details: { member_id: 'user-1', to: 'admin' }, created_at: daysAgo(1) },
    { id: 'ev-5', actor_user_id: 'user-1', action: 'project.deleted', target_type: 'project', target_id: 'project-9', details: { name: 'legacy-api' }, created_at: daysAgo(4) }
  ]
  await page.route('**/api/**', route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (!path.startsWith('/api/')) return route.fallback()
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (path === '/api/workspaces') return json({ success: true, workspaces: [
      { id: 'workspace-1', name: 'Atlasmith', role: 'owner', plan, billing_status: null, seat_limit: null, created_at: now, updated_at: now },
      { id: 'workspace-2', name: 'Side project', role: 'admin', plan: 'free', billing_status: null, seat_limit: null, created_at: now, updated_at: now }
    ] })
    if (path === '/api/billing/config') return json({ success: true, configured })
    if (/\/plan$/.test(path)) return json(PLAN)
    if (path.endsWith('/members')) return json({ success: true, members: [
      { id: 'user-1', full_name: 'Taylor Engineer', email: 't@example.test', role: 'owner', created_at: now },
      { id: 'user-2', full_name: 'Sam Designer', email: 'sam@example.test', role: 'member', created_at: now }
    ], invitations: [] })
    if (path.endsWith('/projects')) return json({ success: true, projects: [{ id: 'project-1', name: 'atlas-web', description: '', created_at: now, updated_at: now }] })
    if (path.endsWith('/audit')) return json({ success: true, events, next_cursor: null })
    if (path.endsWith('/scans')) return json({ success: true, scans: [] })
    if (path.includes('digest-settings')) return json({ success: true, settings: { workspaceId: 'workspace-1', enabled: true, dayOfWeek: 1, hourUtc: 9, updatedBy: null, updatedAt: null } })
    if (path.endsWith('/api-tokens')) return json({ success: true, apiTokens: [] })
    return json({ success: true, projects: [], members: [], invitations: [], events: [], scans: [] })
  })
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 })
})

test('sidebar WORKSPACE group has only Projects and Scans; both pages offer a scan CTA to /new', async ({ page }) => {
  await mockApi(page)
  await page.goto('/en/w/workspace-1')
  await expect(page.getByTestId('nav-projects')).toBeVisible()
  await expect(page.getByTestId('nav-scans')).toBeVisible()
  await expect(page.getByTestId('nav-open-project')).toHaveCount(0)
  const workLinks = page.locator('.nav-group').first().locator('.nav-link')
  await expect(workLinks).toHaveCount(2)
  const projectsCta = page.getByTestId('projects-open-cta')
  await expect(projectsCta).toBeVisible()
  await expect(projectsCta).toHaveAttribute('href', '/en/w/workspace-1/new')

  await page.getByTestId('nav-scans').click()
  const scansCta = page.getByTestId('scans-new-scan-cta')
  await expect(scansCta).toBeVisible()
  await expect(scansCta).toHaveAttribute('href', '/en/w/workspace-1/new')
  await shot(page, 'sidebar-scans-cta-dark.png')
  await scansCta.click()
  await expect(page).toHaveURL(/\/en\/w\/workspace-1\/new$/)
  await expect(page.getByTestId('nav-projects')).toHaveClass(/active|is-active|router-link-active/)
})

test('Members role select uses an inset custom chevron in LTR and RTL', async ({ page }) => {
  await mockApi(page)
  for (const lang of ['en', 'ur'] as const) {
    await page.goto('/' + lang + '/w/workspace-1/members')
    const select = page.locator('select.dash-select').first()
    await expect(select).toBeVisible()
    const style = await select.evaluate(el => {
      const cs = getComputedStyle(el)
      return { appearance: cs.appearance, padEnd: parseFloat(cs.paddingInlineEnd) }
    })
    expect(style.appearance).toBe('none')
    expect(style.padEnd).toBeGreaterThanOrEqual(32)
    const wrap = page.locator('.dash-select-wrap').first()
    const chevron = await wrap.evaluate(el => {
      const cs = getComputedStyle(el, '::after')
      return { content: cs.content, inlineEnd: cs.insetInlineEnd }
    })
    expect(chevron.content).not.toBe('none')
    // In LTR the chevron's inset-inline-end resolves to the right edge; in RTL to the left edge.
    const wrapBox = (await wrap.boundingBox())!
    const selectBox = (await select.boundingBox())!
    expect(Math.abs(wrapBox.width - selectBox.width)).toBeLessThan(2)
  }
  await page.goto('/en/w/workspace-1/members')
  await expect(page.locator('select.dash-select').first()).toBeVisible()
  await shot(page, 'members-dark.png')
  await cropShot(page, 'members-select-zoom.png', '.dash-select-wrap >> nth=0', 40)
})

test('Activity groups events by day, shows category badges and scan id pills, and names the actor once', async ({ page }) => {
  await mockApi(page)
  await page.goto('/en/w/workspace-1/activity')
  const list = page.getByTestId('activity-list')
  await expect(list).toBeVisible()
  await expect(page.getByTestId('activity-row')).toHaveCount(5)
  const days = page.getByTestId('activity-day-group')
  await expect(days).toHaveCount(3)
  await expect(days.nth(0)).toHaveText(/today/i)
  await expect(days.nth(1)).toHaveText(/yesterday/i)
  await expect(page.locator('[data-testid="activity-action-filter"].dash-select')).toHaveCount(1)
  await expect(page.locator('[data-testid="activity-project-filter"].dash-select')).toHaveCount(1)
  await expect(page.getByTestId('activity-scan-id')).toHaveCount(2)
  await expect(page.getByTestId('activity-scan-id').first().locator('bdi[dir="ltr"]')).toHaveText('7c9e6679')
  await expect(page.getByTestId('activity-category').first()).not.toBeEmpty()
  const first = page.getByTestId('activity-row').first()
  expect(((await first.textContent()) ?? '').split('Taylor Engineer').length - 1).toBe(1)
  await expect(first.getByTestId('activity-time')).toHaveAttribute('title', /.+/)
  const rowBox = (await first.boundingBox())!
  const timeBox = (await first.getByTestId('activity-time').boundingBox())!
  expect(timeBox.x + timeBox.width).toBeGreaterThan(rowBox.x + rowBox.width - 40)
  const deletedIcon = first.locator('.activity-icon')
  await expect(deletedIcon).toHaveClass(/activity-icon--danger/)
  await shot(page, 'activity-overhaul-dark.png')

  await page.goto('/ur/w/workspace-1/activity')
  await expect(page.getByTestId('activity-day-group').first()).not.toBeEmpty()
  await shot(page, 'activity-overhaul-ur-dark.png')
})

test('Settings uses a full-width two-column grid with themed checkboxes and selects', async ({ page }) => {
  await mockApi(page)
  await page.goto('/en/w/workspace-1/settings')
  const section = page.getByTestId('settings-page')
  await expect(section).toBeVisible()
  const sectionBox = (await section.boundingBox())!
  expect(sectionBox.width).toBeGreaterThan(720)
  const digest = (await page.getByTestId('weekly-digest-section').boundingBox())!
  const access = (await page.getByTestId('settings-access-card').boundingBox())!
  expect(Math.abs(digest.y - access.y)).toBeLessThan(4)
  expect(access.x).toBeGreaterThan(digest.x + digest.width - 2)
  const members = page.getByTestId('settings-manage-members')
  await expect(members).toBeVisible()
  await expect(members).toHaveAttribute('href', '/en/w/workspace-1/members')
  const danger = (await page.locator('.settings-danger').boundingBox())!
  expect(danger.width).toBeGreaterThan(sectionBox.width - 4)
  await expect(page.locator('[data-testid="digest-enabled"].dash-check')).toHaveCount(1)
  const appearance = await page.getByTestId('digest-enabled').evaluate(el => getComputedStyle(el).appearance)
  expect(appearance).toBe('none')
  await expect(page.locator('select.dash-select')).toHaveCount(3)
  const scope = page.locator('input.dash-check[data-testid^="api-token-scope-"]')
  expect(await scope.count()).toBeGreaterThan(0)
  await shot(page, 'settings-grid-dark.png')

  await page.goto('/ur/w/workspace-1/settings')
  await expect(page.getByTestId('settings-access-card')).toBeVisible()
  await shot(page, 'settings-grid-ur-dark.png')
})

test('Plan & billing shows stat tiles, info callout and themed plan cards without the inner heading', async ({ page }) => {
  await mockApi(page, { configured: false })
  await page.goto('/en/w/workspace-1/billing')
  const panel = page.getByTestId('billing-panel')
  await expect(panel).toBeVisible()
  await expect(panel.locator('.billing-panel__title')).toHaveCount(0)
  await expect(page.getByTestId('billing-stat')).toHaveCount(3)
  const notice = page.getByTestId('plan-picker-unconfigured')
  await expect(notice).toBeVisible()
  await expect(notice.locator('svg')).toHaveCount(1)
  const pro = page.getByTestId('plan-card-pro')
  await expect(pro.locator('.plan-card__check').first()).toBeVisible()
  await expect(pro).toContainText(/most popular/i)
  const proBtn = page.getByTestId('plan-picker-upgrade-pro')
  await expect(proBtn).toHaveClass(/plan-card__button--muted/)
  const bg = await proBtn.evaluate(el => getComputedStyle(el).backgroundColor)
  expect(bg).not.toBe('rgb(255, 255, 255)')
  await expect(page.locator('.plan-card__seats-row')).toHaveCount(1)
  await shot(page, 'billing-redesign-dark.png')

  await mockApi(page, { configured: true, theme: 'light' })
  await page.goto('/en/w/workspace-1/billing')
  await expect(page.getByTestId('plan-picker-upgrade-pro')).toHaveClass(/plan-card__button--primary/)
  await expect(page.getByTestId('plan-picker-upgrade-team')).toHaveClass(/plan-card__button--secondary/)
  await shot(page, 'billing-redesign-light.png')
})
