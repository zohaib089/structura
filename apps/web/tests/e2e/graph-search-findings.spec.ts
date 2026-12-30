import { resolve } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

const now = new Date().toISOString()
const files = ['src/adapters/http.ts', 'src/adapters/index.ts', 'src/adapters/storage.ts']
const file = (path: string) => ({ id: 'file:' + path, kind: 'file', path, label: path.split('/').pop(), language: 'typescript', lineCount: 10, parse: { status: 'parsed' } })
const fullGraph = {
  schemaVersion: '1.0.0', summary: { nodes: 3, edges: 0, files: 3 },
  coverage: { files: { discovered: 1, parsed: 1, partial: 0, failed: 0, skipped: 0, ignored: 0 }, byLanguage: [], skipped: [], ignored: [], unresolved: [], accounting: { discovered: 1, accounted: 1 } },
  nodes: files.map(file),
  edges: []
}
async function mockApi(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('structura-auth-session-v2', JSON.stringify({
      token: 'e2e', expiresAt: new Date(Date.now() + 3600e3).toISOString(),
      user: { id: 'user-1', fullName: 'Taylor Engineer', email: 't@example.test', company: 'Example', accountType: 'individual', verified: true, createdAt: new Date().toISOString() }
    }))
  })
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url())
    const path = url.pathname
    if (!path.startsWith('/api/')) return route.fallback()
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (path === '/api/workspaces') return json({ success: true, workspaces: [{ id: 'workspace-1', name: 'Atlasmith', role: 'owner', plan: 'pro', billing_status: 'active', seat_limit: null, created_at: now, updated_at: now }] })
    if (path.endsWith('/graph')) return json({ success: true, graph: fullGraph })
    if (path.endsWith('/scans')) return json({ success: true, scans: [{ id: 'scan-1', workspaceId: 'workspace-1', projectId: 'project-1', requestedBy: 'user-1', source: 'git', url: null, branch: null, status: 'succeeded', step: null, errorMessage: null, createdAt: now, updatedAt: now, startedAt: now, finishedAt: now }] })
    return json({ success: true, projects: [], members: [], invitations: [], events: [], scans: [] })
  })
}

test.use({ colorScheme: 'dark', reducedMotion: 'reduce', viewport: { width: 1280, height: 800 } })

for (const locale of ['en', 'ur']) {
  test(`graph search stays within the canvas beside the Findings panel in ${locale}`, async ({ page }) => {
    await mockApi(page)
    await page.goto(`/${locale}/w/workspace-1/projects/project-1/graph`)
    await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-ready', 'true', { timeout: 20_000 })
    const panel = page.getByTestId('workspace-inspector')
    const expand = page.getByTestId('inspector-expand-btn')
    await expect(panel.or(expand).first()).toBeVisible()
    if (!(await panel.isVisible())) await expand.click()
    await expect(panel).toBeVisible()

    await page.getByTestId('graph-search-open').click()
    const dialog = page.locator('.palette[role="dialog"]')
    await page.getByTestId('search-input').fill('adapters')
    await expect(dialog.getByTestId('search-results').locator('button')).toHaveCount(3)
    await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ur' ? 'rtl' : 'ltr')

    await expect.poll(async () => dialog.evaluate(el => {
      const d = el.getBoundingClientRect()
      const p = document.querySelector('[data-testid="workspace-inspector"]')!.getBoundingClientRect()
      const c = document.querySelector('.viewer')!.getBoundingClientRect()
      const intersects = d.left < p.right && d.right > p.left && d.top < p.bottom && d.bottom > p.top
      const inside = d.left >= c.left - 1 && d.right <= c.right + 1 && d.top >= c.top - 1 && d.bottom <= c.bottom + 1
      const centred = Math.abs((d.left + d.right) / 2 - (c.left + c.right) / 2) <= 2
      const unclipped = [...el.querySelectorAll('.path')].every(path => {
        const r = path.getBoundingClientRect()
        const top = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2)
        return r.left >= d.left && r.right <= d.right && !!top && el.contains(top)
      })
      return { intersects, inside, centred, unclipped }
    })).toEqual({ intersects: false, inside: true, centred: true, unclipped: true })

    const shots = process.env.QA_SMALL_FIXES_SHOTS
    if (shots) {
      await page.waitForTimeout(1000)
      await page.screenshot({
        path: resolve(shots, locale === 'en' ? '02-search-findings-open-dark.png' : '03-search-findings-open-ur.png'),
        animations: 'disabled'
      })
    }
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  })
}
