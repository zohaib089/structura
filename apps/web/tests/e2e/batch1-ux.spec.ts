import { resolve } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'


const now = new Date().toISOString()
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
const PLAN = { success: true, plan: 'pro', limits: { serverScans: true, monthlyServerScans: 100, monthlyServerScansPerSeat: null, savedBrowserScans: 50 }, serverScansThisMonth: 3, savedBrowserScans: 1, usage: { month: '2026-12', serverScans: 3, savedBrowserScans: 1, seats: 2 }, features: {}, billing: { configured: true, status: 'active', interval: 'month', seatLimit: null, currentPeriodEnd: '2027-01-22T00:00:00.000Z', hasCustomer: true } }

function scan(id: string, minutesAgo: number) {
  return { id, workspaceId: 'workspace-1', requestedBy: 'user-1', source: 'git', url: 'https://github.com/example/atlas-web.git', branch: 'main', status: 'succeeded', step: null, errorMessage: null, createdAt: ago(minutesAgo), updatedAt: ago(minutesAgo), startedAt: ago(minutesAgo), finishedAt: ago(minutesAgo) }
}

type AuditMode = 'ok' | 'slow' | 'forbidden' | 'plan' | 'error'
async function mockApi(page: Page, role: 'owner' | 'admin' | 'member', audit: AuditMode = 'ok') {
  await page.addInitScript(() => {
    localStorage.setItem('structura-auth-session-v2', JSON.stringify({
      token: 'e2e', expiresAt: new Date(Date.now() + 3600e3).toISOString(),
      user: { id: 'user-1', fullName: 'Taylor Engineer', email: 't@example.test', company: 'Example', accountType: 'individual', verified: true, createdAt: new Date().toISOString() }
    }))
  })
  const failed = { ...scan('cccc3333-0000-4000-8000-000000000003', 30), status: 'failed', errorMessage: 'git clone failed: fatal: unable to access https://github.com/example/atlas-web-monorepo-with-a-very-long-name.git/: The requested URL returned error: 403 while fetching refs/heads/main after 3 retries; check that the deploy key has read access and the repository still exists. Remote said: ' + 'remote: Repository not found or access denied for deploy key SHA256:9f2c... '.repeat(4) }
  const scans = [scan('aaaa1111-0000-4000-8000-000000000001', 5), failed, scan('bbbb2222-0000-4000-8000-000000000002', 90)]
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
    if (path.endsWith('/audit')) {
      if (audit === 'slow') return new Promise<void>(r => setTimeout(r, 1500)).then(() => json({ success: true, events, next_cursor: null }))
      if (audit === 'forbidden') return json({ success: false, code: 'FORBIDDEN', message: 'Workspace admin access is required.' }, 403)
      if (audit === 'plan') return json({ success: false, code: 'PLAN_UPGRADE_REQUIRED', message: 'Activity needs a paid plan.', plan: 'free' }, 403)
      if (audit === 'error') return json({ success: false, message: 'Internal error' }, 500)
      return json({ success: true, events, next_cursor: null })
    }
    const del = path.match(/\/scans\/([^/]+)$/)
    if (del && request.method() === 'DELETE') {
      return new Promise<void>(r => setTimeout(r, 600)).then(() => {
      deleted.push(del[1])
      const index = scans.findIndex(s => s.id === del[1])
      if (index >= 0) scans.splice(index, 1)
      return route.fulfill({ status: 204, body: '' })
      })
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

const shotDir = process.env.BATCH1_UX_SHOTS
async function shot(page: Page, name: string, target?: Locator) {
  if (!shotDir) return
  if (target) await target.screenshot({ path: resolve(shotDir, name + '.png') })
  else await page.screenshot({ path: resolve(shotDir, name + '.png'), fullPage: true })
}

test('logo in the signed-in graph viewer stays inside the workspace', async ({ page }) => {
  await mockApi(page, 'owner')
  await page.goto('/en/w/workspace-1/projects/project-1/graph')
  const logo = page.getByTestId('sidebar-brand-link')
  await expect(logo).toHaveAttribute('href', '/en/w/workspace-1')
  await logo.click()
  await expect(page).toHaveURL(/\/en\/w\/workspace-1\/?$/)
  expect(page.url()).not.toContain('/pricing')
})

test('/scans error callout expands and inline delete shows a spinner then a toast', async ({ page }) => {
  const { deleted } = await mockApi(page, 'owner')
  await page.goto('/en/w/workspace-1/scans')
  const callout = page.getByTestId('scan-error-callout')
  await expect(callout).toBeVisible()
  const text = callout.getByTestId('scan-error-text')
  const collapsed = (await text.boundingBox())!.height
  await callout.getByTestId('scan-error-toggle').click()
  await expect(callout.getByTestId('scan-error-toggle')).toHaveText('Show less')
  expect((await text.boundingBox())!.height).toBeGreaterThan(collapsed)
  const card = (await page.locator('.scan-list .rows').boundingBox())!
  const box = (await callout.boundingBox())!
  expect(box.x + box.width).toBeLessThanOrEqual(card.x + card.width + 1)
  await callout.getByTestId('scan-error-toggle').click()
  await expect(callout.getByTestId('scan-error-toggle')).toHaveText('Show more')

  const row = page.locator('.scan-list .rows > li').first()
  const urlBefore = page.url()
  await row.getByTestId('scan-delete-button').click()
  await row.getByTestId('scan-delete-yes').click()
  await expect(row.getByTestId('scan-delete-yes')).toBeDisabled()
  await shot(page, 'scans-error-delete-toast-en')
  await expect(page.locator('[data-toast-region]')).toContainText('Scan deleted')
  expect(deleted).toHaveLength(1)
  expect(page.url()).toBe(urlBefore)
  await callout.getByTestId('scan-error-toggle').click()
  await row.getByTestId('scan-delete-button').click()
  await shot(page, 'scans-error-delete-toast-en')
  await shot(page, 'scans-controls-zoom', page.locator('.scan-list'))
})

test('Urdu RTL: scans rows, sidebar, digest toggle and language list align to the inline edges', async ({ page }) => {
  await mockApi(page, 'owner')
  await page.goto('/ur/w/workspace-1/scans')
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  const rows = page.locator('.scan-list .rows > li')
  await expect(rows).toHaveCount(3)
  for (let i = 0; i < 3; i++) {
    const row = rows.nth(i)
    const del = (await row.getByTestId('scan-delete-button').boundingBox())!
    const pill = (await row.locator('.scan-meta').boundingBox())!
    // Delete sits on the inline end (left) and never overlaps the status badge.
    expect(del.x + del.width).toBeLessThanOrEqual(pill.x + 1)
    const r = (await row.boundingBox())!
    const main = (await row.locator('.scan-main').boundingBox())!
    expect(main.x + main.width).toBeLessThanOrEqual(r.x + r.width + 1)
  }
  await shot(page, 'scans-ur-rtl')

  await page.goto('/ur/w/workspace-1/settings')
  const toggle = page.getByTestId('digest-enabled')
  await expect(toggle).toBeVisible()
  const form = (await page.getByTestId('weekly-digest-form').boundingBox())!
  const t = (await toggle.boundingBox())!
  // RTL: the checkbox hugs the inline-start (right) edge of the form.
  expect(form.x + form.width - (t.x + t.width)).toBeLessThan(24)
  const select = page.locator('.topbar-locale select')
  expect(await select.evaluate(el => getComputedStyle(el).textAlign)).toBe('start')
  expect(await select.locator('option').first().evaluate(el => getComputedStyle(el).textAlign)).toBe('start')
  const brand = (await page.getByTestId('sidebar-brand-link').boundingBox())!
  const side = (await page.locator('#app-shell-sidebar').boundingBox())!
  expect(side.x + side.width - (brand.x + brand.width)).toBeLessThan(40)
  await shot(page, 'sidebar-lang-toggle-ur-rtl')
})

test('Activity shows a loader, then distinguishes role, plan and server errors', async ({ page }) => {
  await mockApi(page, 'owner', 'slow')
  await page.goto('/en/w/workspace-1/activity')
  await expect(page.getByTestId('activity-loading')).toBeVisible()
  await shot(page, 'activity-loading-en')
  await expect(page.getByTestId('activity-loading')).toBeHidden()
  await shot(page, 'activity-view-en')
})

for (const [mode, testId, text] of [
  ['forbidden', 'activity-forbidden', 'Only owners and admins'],
  ['plan', 'activity-plan-required', 'Upgrade to see who changed what.'],
  ['error', 'activity-error', 'Unable to load workspace activity.']
] as const) {
  test('Activity ' + mode + ' state for owners', async ({ page }) => {
    await mockApi(page, 'owner', mode)
    await page.goto('/en/w/workspace-1/activity')
    await expect(page.getByTestId(testId)).toContainText(text)
    if (mode !== 'forbidden') await expect(page.getByText('Only owners and admins can see workspace activity.')).toHaveCount(0)
    if (mode === 'plan') await expect(page.getByTestId('activity-plan-link')).toHaveAttribute('href', '/en/w/workspace-1/billing')
    await shot(page, 'activity-' + mode + '-en')
  })
}
