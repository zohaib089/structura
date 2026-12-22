import { resolve } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'

/** Optional screenshots: set SHARE_LINKS_SHOTS to an output directory (never hardcoded here). */
const shots = process.env.SHARE_LINKS_SHOTS
async function snap(page: Page, name: string, target?: Locator) {
  if (!shots) return
  const clip = target ? await target.boundingBox() : null
  await page.screenshot({ path: resolve(shots, name + '.png'), fullPage: true, ...(clip ? { clip: { x: Math.max(0, clip.x - 8), y: Math.max(0, clip.y - 8), width: clip.width + 16, height: clip.height + 16 } } : {}) })
}

const TOKEN = 'Zx9_shareTOKENabcdefghijklmnopqrstuvwxyz012'
const now = new Date().toISOString()
const file = (path: string) => ({ id: 'file:' + path, kind: 'file', path, label: path.split('/').pop(), language: 'typescript', lineCount: 10, parse: { status: 'parsed' } })
const imp = (a: string, b: string) => ({ source: 'file:' + a, target: 'file:' + b, type: 'imports', provenance: 'EXTRACTED', specifier: './x', span: { start: { line: 1, col: 1 }, end: { line: 1, col: 20 } } })
const files = ['apps/web/src/main.ts', 'apps/api/src/server.ts', 'packages/engine/src/index.ts']
const graph = {
  schemaVersion: '1.0.0', summary: { nodes: 3, edges: 2, files: 3 },
  coverage: { files: { discovered: 3, parsed: 3, partial: 0, failed: 0, skipped: 0, ignored: 0 }, byLanguage: [], skipped: [], ignored: [], unresolved: [], accounting: { discovered: 3, accounted: 3 } },
  nodes: files.map(file),
  edges: [imp(files[0] as string, files[2] as string), imp(files[1] as string, files[2] as string)]
}
const report = {
  schemaVersion: '1.0.0', generatedAt: now, analysers: {}, history: null, improvements: [],
  findings: [
    { id: 'f1', section: 'security', severity: 'critical', file: 'apps/api/src/server.ts', line: 12, message: 'Untrusted path join', provenance: 'EXTRACTED' },
    { id: 'f2', section: 'violations', severity: 'high', file: 'apps/web/src/main.ts', message: 'Import cycle through engine', rule: 'graph/import-cycle', provenance: 'EXTRACTED' }
  ]
}

async function mockApi(page: Page, role: 'owner' | 'admin' | 'member') {
  await page.addInitScript(() => {
    localStorage.setItem('structura-auth-session-v2', JSON.stringify({
      token: 'e2e', expiresAt: new Date(Date.now() + 3600e3).toISOString(),
      user: { id: 'user-1', fullName: 'Taylor Engineer', email: 't@example.test', company: 'Example', accountType: 'individual', verified: true, createdAt: new Date().toISOString() }
    }))
  })
  const links: Array<Record<string, unknown>> = [
    { id: '00000000-0000-4000-8000-000000000001', label: 'Old audit', expiresAt: null, revokedAt: now, createdAt: now, createdBy: 'user-1', viewCount: 5, lastAccessedAt: '2026-12-20T10:00:00.000Z' }
  ]
  const requests: Array<{ method: string; body: unknown }> = []
  await page.route('**/api/**', route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (!path.startsWith('/api/')) return route.fallback()
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (path === '/api/workspaces') return json({ success: true, workspaces: [{ id: 'workspace-1', name: 'Atlasmith', role, plan: 'pro', billing_status: 'active', seat_limit: null, created_at: now, updated_at: now }] })
    if (path.endsWith('/share-links') && request.method() === 'POST') {
      const body = request.postDataJSON() as { label: string | null; expiresInDays: number | null }
      requests.push({ method: 'POST', body })
      const created = { id: '00000000-0000-4000-8000-000000000002', label: body.label, expiresAt: new Date(Date.now() + (body.expiresInDays ?? 0) * 864e5).toISOString(), revokedAt: null, createdAt: now, createdBy: 'user-1', viewCount: links.length === 1 ? 1 : 0, lastAccessedAt: null }
      links.unshift(created)
      return json({ success: true, shareLink: { ...created, token: TOKEN } }, 201)
    }
    if (path.endsWith('/share-links')) return json({ success: true, shareLinks: links })
    if (path.includes('/share-links/') && request.method() === 'DELETE') {
      const id = path.split('/').pop()
      const target = links.find(link => link.id === id)
      if (target) target.revokedAt = new Date().toISOString()
      requests.push({ method: 'DELETE', body: id })
      return json({ success: true, shareLink: target })
    }
    if (path.endsWith('/graph')) return json({ success: true, graph })
    if (path.endsWith('/report')) return json({ success: true, report })
    if (path.endsWith('/scans')) return json({ success: true, scans: [{ id: 'scan-1', workspaceId: 'workspace-1', projectId: 'project-1', requestedBy: 'user-1', source: 'browser', url: null, branch: null, status: 'succeeded', step: null, errorMessage: null, createdAt: now, updatedAt: now, startedAt: now, finishedAt: now }] })
    return json({ success: true, projects: [], members: [], invitations: [], events: [], scans: [] })
  })
  return requests
}

async function mockPublic(page: Page) {
  let authHeader: string | undefined
  await page.route('**/api/shared/**', route => {
    authHeader = route.request().headers().authorization
    const token = new URL(route.request().url()).pathname.split('/').pop()
    if (token !== TOKEN) return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ success: false, message: 'Shared scan not found.' }) })
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, scan: { id: 'scan-1', createdAt: now, label: 'Client review', projectName: 'Atlas Platform' }, graph, report }) })
  })
  return () => authHeader
}

test.use({ colorScheme: 'dark', reducedMotion: 'reduce', permissions: ['clipboard-read', 'clipboard-write'] })

test('owner creates, copies, lists and revokes a read-only share link', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const requests = await mockApi(page, 'owner')
  await page.goto('/en/w/workspace-1/projects/project-1/graph')
  await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-ready', 'true', { timeout: 20_000 })
  await page.getByTestId('share-scan-open').click()
  const dialog = page.getByTestId('share-scan-dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByTestId('share-link-row')).toHaveCount(1)
  await dialog.getByTestId('share-label-input').fill('Client review')
  await dialog.getByTestId('share-expiry-select').selectOption({ label: '7 days' })
  await dialog.getByTestId('share-create').click()
  const url = dialog.getByTestId('share-created-url')
  await expect(url).toHaveText(new RegExp('/shared/' + TOKEN + '$'))
  expect(requests[0]).toEqual({ method: 'POST', body: { label: 'Client review', expiresInDays: 7 } })
  await dialog.getByTestId('share-copy').click()
  await expect(dialog.getByTestId('share-copy')).toHaveText('Copied')
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(new RegExp('/shared/' + TOKEN + '$'))
  const rows = dialog.getByTestId('share-link-row')
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(0).getByTestId('share-link-status')).toHaveText('Active')
  await expect(rows.nth(1).getByTestId('share-link-status')).toHaveText('Revoked')
  await expect(rows.nth(0).getByTestId('share-link-views')).toHaveText('1 view')
  await expect(rows.nth(0).getByTestId('share-link-not-viewed')).toHaveText('Not viewed yet')
  await expect(rows.nth(1).getByTestId('share-link-views')).toHaveText('5 views')
  await expect(rows.nth(1).getByTestId('share-link-last-viewed')).toHaveText('Last viewed Dec 20, 2026')
  await snap(page, 'share-dialog-en', dialog)
  await snap(page, 'en-share-link-stats', dialog.getByTestId('share-link-list'))
  await rows.nth(0).getByTestId('share-revoke').click()
  await rows.nth(0).getByTestId('share-revoke-confirm').click()
  await expect(rows.nth(0).getByTestId('share-link-status')).toHaveText('Revoked')
  expect(requests[1]?.method).toBe('DELETE')
  await dialog.getByTestId('share-close').click()
  await expect(dialog).toBeHidden()

  await page.goto('/en/w/workspace-1/projects/project-1/scans/scan-1')
  await expect(page.getByTestId('scan-report')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('share-scan-open')).toBeVisible()

  await page.goto('/ur/w/workspace-1/projects/project-1/graph')
  await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-ready', 'true', { timeout: 20_000 })
  await page.getByTestId('share-scan-open').click()
  const urDialog = page.getByTestId('share-scan-dialog')
  await expect(urDialog).toHaveAttribute('dir', 'rtl')
  await urDialog.getByTestId('share-label-input').fill('کلائنٹ جائزہ')
  await urDialog.getByTestId('share-create').click()
  await expect(urDialog.getByTestId('share-created-url')).toBeVisible()
  const urRows = urDialog.getByTestId('share-link-row')
  await expect(urRows).toHaveCount(3)
  await expect(urRows.nth(0).getByTestId('share-link-views')).toHaveText('0 ویوز')
  await expect(urRows.nth(0).getByTestId('share-link-not-viewed')).toHaveText('ابھی تک نہیں دیکھا گیا')
  await expect(urRows.nth(2).getByTestId('share-link-views')).toHaveText('5 ویوز')
  await expect(urRows.nth(2).getByTestId('share-link-last-viewed')).toContainText('آخری بار دیکھا گیا')
  await expect(urRows.nth(2).locator('[data-testid="share-link-last-viewed"] bdi')).toHaveCount(1)
  await snap(page, 'ur-share-link-stats', urDialog.getByTestId('share-link-list'))
  await snap(page, 'share-dialog-ur-rtl', urDialog)
})

test('regular members do not see the Share button', async ({ page }) => {
  await mockApi(page, 'member')
  await page.goto('/en/w/workspace-1/projects/project-1/graph')
  await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-ready', 'true', { timeout: 20_000 })
  await expect(page.getByTestId('starter-config-open')).toBeVisible()
  await expect(page.getByTestId('share-scan-open')).toHaveCount(0)
})

test('unauthenticated visitors see a read-only shared scan with an interactive graph', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const authHeader = await mockPublic(page)
  await page.goto('/shared/' + TOKEN)
  await expect(page).toHaveURL(new RegExp('/en/shared/' + TOKEN + '$'))
  await expect(page.getByTestId('shared-readonly-badge')).toHaveText('Read-only')
  await expect(page.getByTestId('shared-summary')).toContainText('Atlas Platform')
  await expect(page.getByTestId('shared-stats')).toContainText('3')
  await expect(page.getByTestId('shared-finding')).toHaveCount(2)
  await expect(page.getByTestId('shared-finding').first()).toContainText('Untrusted path join')
  await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-ready', 'true', { timeout: 20_000 })
  expect(authHeader()).toBeUndefined()
  await expect(page.locator('.workspace-picker, [data-testid="share-scan-open"], [data-testid="starter-config-open"]')).toHaveCount(0)
  await page.getByTestId('shared-graph').scrollIntoViewIfNeeded()
  await snap(page, 'shared-view-en', page.getByTestId('shared-scan-view'))

  await page.goto('/ur/shared/' + TOKEN)
  await expect(page.getByTestId('shared-scan-view')).toHaveAttribute('dir', 'rtl')
  await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-ready', 'true', { timeout: 20_000 })
  await snap(page, 'shared-view-ur-rtl', page.getByTestId('shared-scan-view'))
})

test('an expired or invalid token shows the friendly not-found state', async ({ page }) => {
  await mockPublic(page)
  await page.goto('/en/shared/expired-token')
  await expect(page.getByTestId('shared-not-found')).toContainText('This link is invalid or has expired')
  await expect(page).toHaveURL(/\/en\/shared\/expired-token$/)
  await expect(page.getByTestId('shared-home-link')).toHaveAttribute('href', '/en')
  await snap(page, 'shared-expired-en')
})
