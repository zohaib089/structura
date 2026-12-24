import { resolve } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'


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

const shotDir = process.env.DASHBOARD_POLISH_SHOTS
async function shot(page: Page, name: string, target?: Locator) {
  if (!shotDir) return
  if (target) await target.screenshot({ path: resolve(shotDir, name + '.png') })
  else await page.screenshot({ path: resolve(shotDir, name + '.png'), fullPage: true })
}

for (const lang of ['en', 'ur'] as const) {
  test('scan rows keep Delete inline on the row end and never select the row (' + lang + ')', async ({ page }) => {
    await mockApi(page, 'owner')
    await page.goto('/' + lang + '/w/workspace-1/scans')
    const rows = page.locator('.scan-list .rows > li')
    await expect(rows).toHaveCount(2)
    const row = rows.nth(1)
    const select = row.locator('.scan-row')
    const del = row.getByTestId('scan-delete-button')
    const a = (await select.boundingBox())!
    const b = (await del.boundingBox())!
    // Same line, vertically centred, on the inline end (right in LTR, left in RTL).
    expect(Math.abs(a.y + a.height / 2 - (b.y + b.height / 2))).toBeLessThan(4)
    if (lang === 'en') expect(b.x).toBeGreaterThan(a.x + a.width - 2)
    else expect(b.x + b.width).toBeLessThan(a.x + 2)
    const urlBefore = page.url()
    await del.click()
    await expect(row.getByTestId('scan-delete-yes')).toBeVisible()
    await expect(row).not.toHaveClass(/selected/)
    expect(page.url()).toBe(urlBefore)
    const y = (await row.getByTestId('scan-delete-yes').boundingBox())!
    // Re-measure the row: opening the confirmation can scroll the page (taller Urdu layout).
    const aAfter = (await select.boundingBox())!
    expect(Math.abs(aAfter.y + aAfter.height / 2 - (y.y + y.height / 2))).toBeLessThan(6)
    await shot(page, lang === 'en' ? 'scans-inline-actions-en' : 'scans-inline-actions-ur-rtl')
    if (lang === 'en') await shot(page, 'scans-inline-actions-zoom', page.locator('.scan-list .rows'))
    await row.getByTestId('scan-delete-cancel').click()
    await expect(row).not.toHaveClass(/selected/)
    expect(page.url()).toBe(urlBefore)
    await expect(del).toBeVisible()
  })
}
