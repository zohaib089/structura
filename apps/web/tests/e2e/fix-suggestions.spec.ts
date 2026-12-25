import { expect, test, type Page } from '@playwright/test'
import { mkdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// Screenshots are written only when FIX_SUGGESTIONS_SHOTS names a folder.
const shotsDir = process.env.FIX_SUGGESTIONS_SHOTS ?? ''
const shot = (name: string) => (shotsDir ? { path: shotsDir.replace(/\/$/, '') + '/' + name } : {})

const now = new Date().toISOString()
const root = resolve(import.meta.dirname ?? '.', '../..')
const graph = JSON.parse(readFileSync(resolve(root, 'fixtures/graph-inferred-finding.json'), 'utf8'))

const findings = [
  {
    id: 'f-drift',
    section: 'violations',
    severity: 'high',
    file: 'packages/tool/src/index.ts',
    line: 1,
    message: 'Architecture drift: "tool" depends on "core" against the declared rules.',
    rule: 'architecture/deny-list',
    provenance: 'INFERRED'
  },
  {
    id: 'f-unused',
    section: 'removals',
    severity: 'low',
    file: 'packages/core/src/index.ts',
    message: 'File is not imported by any other file in the graph.',
    rule: 'graph/unused-file',
    provenance: 'INFERRED'
  },
  {
    id: 'f-other',
    section: 'security',
    severity: 'medium',
    file: 'packages/core/src/deep.ts',
    line: 4,
    message: 'Untrusted input reaches eval.',
    rule: 'security/eval',
    provenance: 'EXTRACTED'
  }
]

async function mockApi(page: Page, theme: 'light' | 'dark') {
  await page.addInitScript(t => {
    localStorage.setItem('atlasmith-theme', t)
    localStorage.setItem('structura-auth-session-v2', JSON.stringify({
      token: 'e2e', expiresAt: new Date(Date.now() + 3600e3).toISOString(),
      user: { id: 'user-1', fullName: 'Taylor Engineer', email: 't@example.test', company: 'Example', accountType: 'individual', verified: true, createdAt: new Date().toISOString() }
    }))
  }, theme)
  const scan = { id: 'scan-new', workspaceId: 'workspace-1', requestedBy: 'user-1', source: 'git', url: 'https://github.com/acme/app', branch: 'main', status: 'succeeded', step: null, errorMessage: null, createdAt: now, updatedAt: now, startedAt: now, finishedAt: now, projectId: 'default' }
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url())
    if (!url.pathname.startsWith('/api/')) return route.fallback()
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (url.pathname.endsWith('/scans/scan-new/report')) {
      return json({ success: true, report: { schemaVersion: '1.3.0', generatedAt: now, analysers: {}, history: null, findings, improvements: [] } })
    }
    if (url.pathname.endsWith('/scans/scan-new/graph')) return json({ success: true, graph })
    if (url.pathname.endsWith('/scans/scan-new')) return json({ success: true, scan })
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

const tabPath = (locale: string, tab: string) => '/' + locale + '/w/workspace-1/projects/default/scans/scan-new/' + tab

test.beforeAll(() => {
  if (shotsDir) mkdirSync(shotsDir, { recursive: true })
})

test('Findings show an expandable suggested fix with steps and a working Copy button (dark)', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.setViewportSize({ width: 1280, height: 900 })
  await mockApi(page, 'dark')
  await page.goto(tabPath('en', 'findings'))
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  const table = page.getByTestId('findings-table')
  await expect(table).toBeVisible({ timeout: 15000 })
  // Only supported findings get a suggestion.
  await expect(page.getByTestId('fix-suggestion')).toHaveCount(2)
  const details = table.getByTestId('fix-suggestion').filter({ hasText: 'Unused file' })
  await expect(details).not.toHaveAttribute('open', '')
  await details.getByTestId('fix-suggestion-toggle').click()
  await expect(details).toHaveAttribute('open', '')
  await expect(details.getByTestId('fix-suggestion-steps').locator('li')).toHaveCount(3)
  await details.scrollIntoViewIfNeeded()
  await page.screenshot(shot('scan-report-fix-suggestions-dark.png'))
  await details.getByTestId('fix-suggestion-copy').click()
  await expect(details.getByTestId('fix-suggestion-copy')).toContainText('Copied suggested fix')
  await expect(page.getByText('Copied suggested fix').first()).toBeVisible()
  const clip = await page.evaluate(() => navigator.clipboard.readText())
  expect(clip).toContain('packages/core/src/index.ts is not imported')
  expect(clip).toContain('Steps:')
  const box = await details.boundingBox()
  if (box && shotsDir) {
    await page.screenshot({
      path: shotsDir.replace(/\/$/, '') + '/scan-report-fix-suggestion-zoom.png',
      clip: { x: Math.max(0, box.x - 16), y: Math.max(0, box.y - 110), width: Math.min(1280 - Math.max(0, box.x - 16), box.width + 32), height: box.height + 126 }
    })
  }
})

test('Architecture tab shows drift suggestions with the config snippet (light)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await mockApi(page, 'light')
  await page.goto(tabPath('en', 'architecture'))
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  const drift = page.locator('tr.finding-fix-row').getByTestId('fix-suggestion')
  await expect(drift).toBeVisible({ timeout: 15000 })
  await drift.getByTestId('fix-suggestion-toggle').click()
  await expect(drift.getByTestId('fix-suggestion-snippet')).toContainText('allow:')
  await drift.scrollIntoViewIfNeeded()
  await page.evaluate(() => window.scrollBy(0, 160))
  await expect(page.getByTestId('architecture-other-fixes').getByTestId('fix-suggestion')).toHaveCount(2)
  await page.screenshot(shot('scan-report-fix-suggestions-light.png'))
})

test('Light mode findings render the top suggestion expanded by default with a code diff', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await mockApi(page, 'light')
  await page.goto(tabPath('en', 'findings'))
  const first = page.getByTestId('fix-suggestion').first()
  await expect(first).toBeVisible({ timeout: 15000 })
  await expect(first).toHaveAttribute('open', '')
  await expect(first.getByTestId('fix-suggestion-diff')).toBeVisible()
})

test('Urdu renders suggested fixes right to left with LTR code', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await mockApi(page, 'dark')
  await page.goto(tabPath('ur', 'architecture'))
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  const drift = page.locator('tr.finding-fix-row').getByTestId('fix-suggestion')
  await expect(drift).toBeVisible({ timeout: 15000 })
  await drift.getByTestId('fix-suggestion-toggle').click()
  await expect(drift.getByTestId('fix-suggestion-toggle')).toContainText('تجویز کردہ حل')
  await expect(drift.getByTestId('fix-suggestion-snippet')).toHaveAttribute('dir', 'ltr')
  await drift.scrollIntoViewIfNeeded()
  await page.screenshot(shot('scan-report-fix-suggestions-ur-rtl.png'))
})
