import { expect, test, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

// Optional screenshot capture: set RULES_BUILDER_SHOTS=1 and RULES_BUILDER_SHOTS_DIR=<dir>.
const shotsEnabled = process.env.RULES_BUILDER_SHOTS === '1'
const shotsDir = process.env.RULES_BUILDER_SHOTS_DIR || 'test-results/rules-builder-shots'

async function maybeShot(page: Page, filename: string) {
  if (!shotsEnabled) return
  await page.waitForTimeout(600)
  mkdirSync(shotsDir, { recursive: true })
  await page.screenshot({ path: join(shotsDir, filename), fullPage: false })
}

const now = new Date().toISOString()

async function mockApp(page: Page, theme: 'dark' | 'light' = 'dark') {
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

  const workspaces = [{ id: 'ws-1', name: 'Core Platform', role: 'owner', plan: 'pro', created_at: now, updated_at: now }]
  const projects = [{ id: 'proj-1', name: 'Checkout API', description: 'Core payment orchestration', created_at: now, updated_at: now }]

  await page.route('**/api/**', route => {
    const url = new URL(route.request().url())
    if (!url.pathname.startsWith('/api/')) return route.fallback()
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (url.pathname.endsWith('/workspaces')) return json({ success: true, workspaces })
    if (url.pathname.endsWith('/projects')) return json({ success: true, projects })
    if (url.pathname.endsWith('/scans')) return json({ success: true, scans: [] })
    if (url.pathname.includes('/tokens')) return json({ success: true, tokens: [] })
    if (url.pathname.includes('/weekly-digest')) return json({ success: true, config: { enabled: false, weekday: 1, hourUtc: 9, recipients: [] } })
    return json({ success: true })
  })
}

test.describe('Interactive architecture rules builder', () => {
  test('presets, add, toggle, remove, live YAML, copy and download', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockApp(page, 'dark')
    await page.goto('/en/w/ws-1/rules')

    await expect(page.getByTestId('workspace-rules-page')).toBeVisible({ timeout: 15000 })
    await expect(page.getByTestId('dashboard-sidebar')).toBeVisible()
    const yaml = page.getByTestId('rules-yaml')
    await expect(yaml).toContainText('- name: ui')
    await expect(yaml).toHaveAttribute('dir', 'ltr')

    // Preset switching
    await page.getByTestId('rules-preset-clean').click()
    await expect(yaml).toContainText('- name: domain')
    await expect(yaml).not.toContainText('- name: ui')
    await expect(page.getByTestId('rules-preset-clean')).toHaveAttribute('aria-checked', 'true')
    await page.getByTestId('rules-preset-monorepo').click()
    await expect(yaml).toContainText('- name: core')
    await page.getByTestId('rules-preset-web-api').click()
    await expect(yaml).toContainText('- name: ui')

    const rows = page.locator('[data-testid="rules-list"] > li.rb-rule:not(.rb-rule-leave-active)')
    const before = await rows.count()

    // Add
    await page.getByTestId('rules-add-from').selectOption('db')
    await page.getByTestId('rules-add-to').selectOption('api')
    await page.getByTestId('rules-add-action').selectOption('block')
    await page.getByTestId('rules-add-submit').click()
    await expect(rows).toHaveCount(before + 1)
    await expect(page.getByTestId('rules-rule-db->api')).toHaveAttribute('data-action', 'block')
    await expect(yaml).toContainText('deny:')

    // Toggle
    await page.getByTestId('rules-toggle-db->api').click()
    await expect(page.getByTestId('rules-rule-db->api')).toHaveAttribute('data-action', 'allow')

    // Remove
    await page.getByTestId('rules-remove-db->api').click()
    await expect(rows).toHaveCount(before)
    await page.getByTestId('rules-toggle-ui->db').click()
    await expect(page.getByTestId('rules-rule-ui->db')).toHaveAttribute('data-action', 'allow')
    await page.getByTestId('rules-toggle-ui->db').click()
    await expect(page.getByTestId('rules-rule-ui->db')).toHaveAttribute('data-action', 'block')

    // Copy
    await page.getByTestId('rules-copy-yaml').click()
    await expect(page.getByTestId('rules-copy-yaml')).toContainText('Copied')
    const clip = await page.evaluate(() => navigator.clipboard.readText())
    expect(clip).toBe(await yaml.textContent())

    // Download
    const downloadPromise = page.waitForEvent('download')
    await page.getByTestId('rules-download-yaml').click()
    const download = await downloadPromise
    expect(download.suggestedFilename()).toBe('atlasmith.yml')

    // Hide transient toasts so the YAML pane is unobstructed in the captured screenshot.
    await page.addStyleTag({ content: '.toast-stack { display: none !important; }' })
    await page.mouse.move(0, 0)
    await page.evaluate(() => {
      window.scrollTo({ top: 0, behavior: 'instant' })
      document.querySelectorAll<HTMLElement>('*').forEach(el => { if (el.scrollTop) el.scrollTop = 0 })
    })
    await maybeShot(page, 'rules-dark.png')
  })

  test('light mode, Urdu RTL and Hindi render the builder', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockApp(page, 'dark')
    await page.goto('/en/w/ws-1/rules')
    await expect(page.getByTestId('rules-builder')).toBeVisible({ timeout: 15000 })
    await page.getByTestId('topbar-theme-toggle').click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    await maybeShot(page, 'rules-light.png')
    await page.getByTestId('topbar-theme-toggle').click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await page.goto('/ur/w/ws-1/rules')
    await expect(page.getByTestId('rules-builder')).toBeVisible({ timeout: 15000 })
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
    await expect(page.getByTestId('rules-yaml')).toHaveAttribute('dir', 'ltr')
    const sidebar = (await page.getByTestId('dashboard-sidebar').boundingBox())!
    expect(sidebar.x).toBeGreaterThan(1000)
    await maybeShot(page, 'rules-urdu-rtl.png')

    // Urdu RTL: every builder <select> draws its chevron on the left with clear space before the text.
    for (const id of ['rules-add-from', 'rules-add-to', 'rules-add-action']) {
      const select = page.getByTestId(id)
      await expect(select).toBeVisible()
      const style = await select.evaluate(el => {
        const cs = getComputedStyle(el)
        return { paddingLeft: parseFloat(cs.paddingLeft), bg: cs.backgroundPosition }
      })
      expect(style.paddingLeft, id + ' left padding clears the chevron').toBeGreaterThanOrEqual(34)
      expect(style.bg.startsWith('12px') || style.bg.startsWith('left 12px'), id + ' chevron on the left: ' + style.bg).toBe(true)
    }
    if (process.env.PROJECT_API_WIRING_SHOTS_DIR) {
      mkdirSync(process.env.PROJECT_API_WIRING_SHOTS_DIR, { recursive: true })
      await page.getByTestId('rules-add-from').scrollIntoViewIfNeeded()
      await page.waitForTimeout(400)
      await page.screenshot({ path: join(process.env.PROJECT_API_WIRING_SHOTS_DIR, 'rules-urdu-rtl-select-fix.png') })
    }

    await page.goto('/hi/w/ws-1/rules')
    await expect(page.getByTestId('rules-builder')).toBeVisible({ timeout: 15000 })
    await maybeShot(page, 'rules-hindi.png')
  })
})
