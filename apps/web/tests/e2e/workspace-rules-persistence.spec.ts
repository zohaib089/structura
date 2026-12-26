import { expect, test, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

// Optional screenshot capture: set RULES_PERSISTENCE_SHOTS_DIR=<dir>.
const shotsDir = process.env.RULES_PERSISTENCE_SHOTS_DIR || ''

async function maybeShot(page: Page, filename: string) {
  if (!shotsDir) return
  await page.addStyleTag({ content: '.toast-stack { display: none !important; }' })
  await page.mouse.move(0, 0)
  await page.evaluate(() => {
    window.scrollTo({ top: 0, behavior: 'instant' })
    document.querySelectorAll<HTMLElement>('*').forEach(el => {
      if (el.scrollTop) el.scrollTop = 0
    })
  })
  await page.waitForTimeout(600)
  mkdirSync(shotsDir, { recursive: true })
  await page.screenshot({ path: join(shotsDir, filename), fullPage: false })
}

const now = new Date().toISOString()

const savedYaml = [
  '# Atlasmith architecture rules. Commit this file as atlasmith.yml at the repository root.',
  'architecture:',
  '  defaultPolicy: deny-undeclared',
  '  layers:',
  '    - name: presentation',
  '      paths:',
  '        - "src/presentation/**"',
  '      allow:',
  '        - application',
  '        - domain',
  '      deny:',
  '        - infrastructure',
  '    - name: application',
  '      paths:',
  '        - "src/application/**"',
  '      allow:',
  '        - domain',
  '      deny:',
  '        - presentation',
  '        - infrastructure',
  '    - name: domain',
  '      paths:',
  '        - "src/domain/**"',
  '      allow: []',
  '      deny:',
  '        - presentation',
  '        - application',
  '        - infrastructure',
  '    - name: infrastructure',
  '      paths:',
  '        - "src/infrastructure/**"',
  '      allow:',
  '        - domain',
  '        - application',
  ''
].join('\n')

interface MockOptions {
  theme?: 'dark' | 'light'
  role?: 'owner' | 'admin' | 'member'
  saved?: boolean
  rejectSave?: boolean
  calls?: string[]
}

async function mockApp(page: Page, options: MockOptions = {}) {
  const { theme = 'dark', role = 'owner', saved = true, rejectSave = false, calls = [] } = options
  await page.addInitScript(t => {
    localStorage.setItem('atlasmith-theme', t)
    localStorage.setItem(
      'structura-auth-session-v2',
      JSON.stringify({
        token: 'e2e-token',
        expiresAt: new Date(Date.now() + 3600e3).toISOString(),
        user: {
          id: 'user-1',
          fullName: 'Zohaib Khan',
          email: 'zohaib@example.test',
          company: 'Atlasmith',
          accountType: 'team',
          verified: true,
          createdAt: new Date().toISOString()
        }
      })
    )
  }, theme)

  let current: string | null = saved ? savedYaml : null
  const workspaces = [{ id: 'ws-1', name: 'Core Platform', role, plan: 'pro', created_at: now, updated_at: now }]
  const projects = [{ id: 'proj-1', name: 'Checkout API', description: 'Core payment orchestration', created_at: now, updated_at: now }]
  const members = [{ id: 'user-1', full_name: 'Zohaib Khan', email: 'zohaib@example.test', role: 'owner', created_at: now }]
  const events = [
    { id: 'ev-1', actor_user_id: 'user-1', action: 'rules.updated', target_type: 'rules', target_id: 'ws-1', details: { byteLength: 640 }, created_at: now },
    { id: 'ev-2', actor_user_id: 'user-1', action: 'rules.cleared', target_type: 'rules', target_id: 'ws-1', details: {}, created_at: new Date(Date.now() - 3600e3).toISOString() },
    { id: 'ev-3', actor_user_id: 'user-1', action: 'scan.created', target_type: 'scan', target_id: 'scan-1', details: { scan_id: 'scan-1' }, created_at: new Date(Date.now() - 7200e3).toISOString() }
  ]

  await page.route('**/api/**', route => {
    const request = route.request()
    const url = new URL(request.url())
    if (!url.pathname.startsWith('/api/')) return route.fallback()
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (/\/workspaces\/[^/]+\/rules$/.test(url.pathname)) {
      calls.push(request.method())
      if (request.method() === 'PUT') {
        if (rejectSave) {
          return json({ success: false, code: 'INVALID_RULES_YAML', message: 'rulesYaml is invalid.' }, 400)
        }
        current = (request.postDataJSON() as { rulesYaml: string }).rulesYaml
        return json({ success: true, rulesYaml: current, updatedAt: new Date().toISOString(), updatedBy: 'user-1' })
      }
      if (request.method() === 'DELETE') {
        current = null
        return json({ success: true })
      }
      return json({
        success: true,
        rulesYaml: current,
        updatedAt: current ? '2026-12-20T10:30:00.000Z' : null,
        updatedBy: current ? 'user-1' : null
      })
    }
    if (url.pathname.endsWith('/workspaces')) return json({ success: true, workspaces })
    if (url.pathname.endsWith('/projects')) return json({ success: true, projects })
    if (url.pathname.endsWith('/members')) return json({ success: true, members })
    if (url.pathname.endsWith('/audit')) return json({ success: true, events, next_cursor: null })
    if (url.pathname.endsWith('/scans')) return json({ success: true, scans: [] })
    if (url.pathname.includes('/tokens')) return json({ success: true, tokens: [] })
    if (url.pathname.includes('/weekly-digest')) return json({ success: true, config: { enabled: false, weekday: 1, hourUtc: 9, recipients: [] } })
    return json({ success: true })
  })
  return calls
}

test.describe('Workspace rules persistence', () => {
  test('loads saved rules, saves edits, and clears with inline confirmation', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const calls = await mockApp(page, { theme: 'dark' })
    await page.goto('/en/w/ws-1/rules')
    await expect(page.getByTestId('workspace-rules-page')).toBeVisible({ timeout: 15000 })
    await expect(page.getByTestId('dashboard-sidebar')).toBeVisible()
    await expect(page.getByTestId('rules-saved-badge')).toContainText('Saved to workspace')
    await expect(page.getByTestId('rules-saved-updated')).toContainText('Last updated')
    await expect(page.getByTestId('rules-yaml')).toContainText('- name: domain')
    await expect(page.getByTestId('rules-preset-clean')).toHaveAttribute('aria-checked', 'true')
    await maybeShot(page, 'rules-saved-dark.png')

    await page.getByTestId('rules-preset-monorepo').click()
    await expect(page.getByTestId('rules-unsaved-badge')).toBeVisible()
    await expect(page.getByTestId('rules-yaml')).toContainText('- name: core')
    await page.getByTestId('rules-save-workspace').click()
    await expect(page.getByTestId('rules-saved-badge')).toContainText('Saved to workspace')
    await expect(page.getByTestId('rules-yaml')).toContainText('- name: core')
    expect(calls).toContain('PUT')

    await page.getByTestId('rules-clear-saved').click()
    await expect(page.getByTestId('rules-clear-confirm')).toContainText('Clear the saved workspace rules?')
    expect(calls).not.toContain('DELETE')
    await page.getByTestId('rules-clear-cancel').click()
    await expect(page.getByTestId('rules-clear-confirm')).toHaveCount(0)
    await page.getByTestId('rules-clear-saved').click()
    await page.getByTestId('rules-clear-confirm-button').click()
    await expect(page.getByTestId('rules-not-saved-badge')).toBeVisible()
    await expect(page.getByTestId('rules-clear-saved')).toHaveCount(0)
    expect(calls).toContain('DELETE')
  })

  test('shows an inline error on 400 INVALID_RULES_YAML', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockApp(page, { saved: false, rejectSave: true })
    await page.goto('/en/w/ws-1/rules')
    await expect(page.getByTestId('rules-not-saved-badge')).toBeVisible({ timeout: 15000 })
    await page.getByTestId('rules-save-workspace').click()
    const alert = page.getByTestId('rules-save-error')
    await expect(alert).toBeVisible()
    await expect(alert).toHaveAttribute('role', 'alert')
    await expect(alert).toContainText('The server rejected the rules as invalid')
  })

  test('members see a read-only notice without write buttons', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockApp(page, { role: 'member' })
    await page.goto('/en/w/ws-1/rules')
    await expect(page.getByTestId('rules-saved-badge')).toBeVisible({ timeout: 15000 })
    await expect(page.getByTestId('rules-readonly-notice')).toContainText('Only workspace owners and admins can save rules')
    await expect(page.getByTestId('rules-save-workspace')).toHaveCount(0)
    await expect(page.getByTestId('rules-clear-saved')).toHaveCount(0)
  })

  test('light mode and Urdu RTL saved state', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockApp(page, { theme: 'light' })
    await page.goto('/en/w/ws-1/rules')
    await expect(page.getByTestId('rules-saved-badge')).toBeVisible({ timeout: 15000 })
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    await maybeShot(page, 'rules-saved-light.png')

    await mockApp(page, { theme: 'dark' })
    await page.goto('/ur/w/ws-1/rules')
    await expect(page.getByTestId('rules-saved-badge')).toBeVisible({ timeout: 15000 })
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
    await expect(page.getByTestId('rules-yaml')).toHaveAttribute('dir', 'ltr')
    const sidebar = (await page.getByTestId('dashboard-sidebar').boundingBox())!
    expect(sidebar.x).toBeGreaterThan(1000)
    await maybeShot(page, 'rules-saved-urdu-rtl.png')

    await page.goto('/hi/w/ws-1/rules')
    await expect(page.getByTestId('rules-saved-badge')).toBeVisible({ timeout: 15000 })
  })

  test('activity log shows plain-language rules events', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockApp(page)
    await page.goto('/en/w/ws-1/activity')
    const updated = page.locator('[data-action="rules.updated"]')
    const cleared = page.locator('[data-action="rules.cleared"]')
    await expect(updated).toBeVisible({ timeout: 15000 })
    await expect(updated).toContainText('Zohaib Khan updated the workspace architecture rules')
    await expect(updated).toContainText('Rules updated')
    await expect(cleared).toContainText('Zohaib Khan cleared the saved workspace architecture rules')
    await expect(cleared).toContainText('Rules cleared')
    await expect(page.locator('body')).not.toContainText('rules.updated')
    await expect(page.locator('body')).not.toContainText('rules.cleared')
    await maybeShot(page, 'activity-rules-events-dark.png')

    await page.goto('/ur/w/ws-1/activity')
    await expect(page.locator('[data-action="rules.updated"]')).toContainText('قواعد', { timeout: 15000 })
  })
})
