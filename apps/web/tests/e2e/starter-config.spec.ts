import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'

const shots = process.env.STARTER_CONFIG_SHOTS
async function snap(page: Page, name: string, target?: Locator) {
  if (!shots) return
  const clip = target ? await target.boundingBox() : null
  await page.screenshot({ path: resolve(shots, name + '.png'), ...(clip ? { clip: { x: Math.max(0, clip.x - 8), y: Math.max(0, clip.y - 8), width: clip.width + 16, height: clip.height + 16 } } : {}) })
}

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

async function mockApi(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('structura-auth-session-v2', JSON.stringify({
      token: 'e2e', expiresAt: new Date(Date.now() + 3600e3).toISOString(),
      user: { id: 'user-1', fullName: 'Taylor Engineer', email: 't@example.test', company: 'Example', accountType: 'individual', verified: true, createdAt: new Date().toISOString() }
    }))
  })
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    if (!path.startsWith('/api/')) return route.fallback()
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    if (path === '/api/workspaces') return json({ success: true, workspaces: [{ id: 'workspace-1', name: 'Atlasmith', role: 'owner', plan: 'pro', billing_status: 'active', seat_limit: null, created_at: now, updated_at: now }] })
    if (path.endsWith('/graph')) return json({ success: true, graph })
    if (path.endsWith('/scans')) return json({ success: true, scans: [{ id: 'scan-1', workspaceId: 'workspace-1', projectId: 'project-1', requestedBy: 'user-1', source: 'browser', url: null, branch: null, status: 'succeeded', step: null, errorMessage: null, createdAt: now, updatedAt: now, startedAt: now, finishedAt: now }] })
    return json({ success: true, projects: [], members: [], invitations: [], events: [], scans: [] })
  })
}

test.use({ colorScheme: 'dark', reducedMotion: 'reduce', permissions: ['clipboard-read', 'clipboard-write'] })

test('Lock architecture: preview, copy and download a starter config', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await mockApi(page)
  await page.goto('/en/w/workspace-1/projects/project-1/graph')
  await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-ready', 'true', { timeout: 20_000 })
  const trigger = page.getByTestId('starter-config-open')
  await expect(trigger).toHaveText('Lock architecture')
  await snap(page, 'toolbar-trigger', page.locator('.graph-level-bar'))

  await trigger.click()
  const dialog = page.getByTestId('starter-config-dialog')
  await expect(dialog).toBeVisible()
  const preview = page.getByTestId('starter-config-preview')
  await expect(preview).toContainText('defaultPolicy: deny-undeclared')
  await expect(preview).toContainText('- name: web')
  await expect(preview).toContainText('"apps/web/**"')
  await snap(page, 'dialog-dark')
  await snap(page, 'dialog-controls', page.locator('.starter-config-actions'))

  await page.getByTestId('starter-config-copy').click()
  await expect(dialog.getByRole('status')).toHaveText('Copied')
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('- name: engine')

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('starter-config-download').click()])
  expect(download.suggestedFilename()).toBe('atlasmith.yml')
  const text = await readFile(await download.path(), 'utf8')
  expect(text).toBe(await preview.textContent())

  await page.getByTestId('starter-config-close').click()
  await expect(dialog).toBeHidden()

  await page.goto('/ur/w/workspace-1/projects/project-1/graph')
  await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-ready', 'true', { timeout: 20_000 })
  await page.getByTestId('starter-config-open').click()
  await expect(page.getByTestId('starter-config-dialog')).toHaveAttribute('dir', 'rtl')
  await snap(page, 'dialog-ur-rtl')
})
