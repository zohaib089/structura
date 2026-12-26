import { expect, test, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

// Optional screenshot capture: set WEBHOOKS_SHOTS_DIR=<dir>.
const shotsDir = process.env.WEBHOOKS_SHOTS_DIR || ''
const SECRET = 'whsec_ExampleOnlySigningSecret0123456789ABCDEFG'
const now = new Date().toISOString()

interface Hook {
  id: string
  name: string
  url: string
  events: string[]
  secretPrefix: string
  enabled: boolean
  lastTriggeredAt: string | null
  lastStatusCode: number | null
  createdAt: string
  updatedAt: string
}

async function maybeShot(page: Page, filename: string, activity = false) {
  if (!shotsDir) return
  await page.addStyleTag({ content: '.toast-stack { display: none !important; }' })
  await page.mouse.move(0, 0)
  await page.evaluate(isActivity => {
    window.scrollTo({ top: 0, behavior: 'instant' })
    document.querySelectorAll<HTMLElement>('*').forEach(el => {
      if (el.scrollTop) el.scrollTop = 0
    })
    if (!isActivity) {
      const section = document.querySelector<HTMLElement>('[data-testid="webhooks-section"]')
      if (section) {
        const rect = section.getBoundingClientRect()
        // If the section is taller than the viewport, start at the secret banner's preceding boundary.
        const secret = section.querySelector<HTMLElement>('[data-testid="webhook-secret-banner"]')
        const top = rect.height <= window.innerHeight - 100 || !secret ? rect.top : secret.getBoundingClientRect().top - 8
        const delta = top - 88
        let parent: HTMLElement | null = section.parentElement
        while (parent) {
          const style = getComputedStyle(parent)
          if (/(auto|scroll)/.test(style.overflowY) && parent.scrollHeight > parent.clientHeight) {
            parent.scrollBy({ top: delta, behavior: 'instant' })
            return
          }
          parent = parent.parentElement
        }
        window.scrollBy({ top: delta, behavior: 'instant' })
      }
    }
  }, activity)
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(600)
  mkdirSync(shotsDir, { recursive: true })
  await page.screenshot({ path: join(shotsDir, filename), fullPage: false })
}

async function mockApp(page: Page, options: { theme?: 'dark' | 'light'; role?: 'owner' | 'admin' | 'member'; empty?: boolean; single?: boolean } = {}) {
  const { theme = 'dark', role = 'owner', empty = false } = options
  await page.addInitScript(t => {
    localStorage.setItem('atlasmith-theme', t)
    localStorage.setItem('structura-auth-session-v2', JSON.stringify({
      token: 'e2e-token',
      expiresAt: new Date(Date.now() + 3600e3).toISOString(),
      user: { id: 'user-1', fullName: 'Zohaib Khan', email: 'zohaib@example.test', company: 'Atlasmith', accountType: 'team', verified: true, createdAt: new Date().toISOString() }
    }))
  }, theme)

  const make = (id: string, name: string, url: string, extra: Partial<Hook> = {}): Hook => ({
    id, name, url, events: ['scan.completed', 'rules.violation'], secretPrefix: 'whsec_Exampl',
    enabled: true, lastTriggeredAt: null, lastStatusCode: null, createdAt: now, updatedAt: now, ...extra
  })
  let hooks: Hook[] = empty ? [] : [
    make('hook-1', 'Architecture alerts', 'https://hooks.example.com/architecture/private', { lastTriggeredAt: now, lastStatusCode: 200 }),
    make('hook-2', 'Release pipeline', 'https://ci.example.com/atlasmith/private', { events: ['scan.completed'], lastTriggeredAt: now, lastStatusCode: 502 })
  ]
  if (options.single) hooks = hooks.slice(0, 1)
  const calls: { method: string; path: string; body: unknown }[] = []
  const events = [
    { id: 'ev-1', actor_user_id: 'user-1', action: 'webhook.created', target_type: 'webhook', target_id: 'hook-1', details: { name: 'Architecture alerts' }, created_at: now },
    { id: 'ev-2', actor_user_id: 'user-1', action: 'webhook.updated', target_type: 'webhook', target_id: 'hook-1', details: { fields: ['enabled'] }, created_at: new Date(Date.now() - 3600e3).toISOString() },
    { id: 'ev-3', actor_user_id: 'user-1', action: 'webhook.deleted', target_type: 'webhook', target_id: 'hook-3', details: {}, created_at: new Date(Date.now() - 7200e3).toISOString() }
  ]

  await page.route('**/api/**', route => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname
    const method = request.method()
    if (!path.startsWith('/api/')) return route.fallback()
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

    const match = path.match(/^\/api\/workspaces\/[^/]+\/webhooks(?:\/([^/]+))?(?:\/(.*))?$/)
    if (match) {
      const body = request.postData() ? request.postDataJSON() as Record<string, unknown> : null
      calls.push({ method, path, body })
      const [, id, action] = match
      if (!id && method === 'GET') return json({ success: true, webhooks: hooks })
      if (!id && method === 'POST') {
        const created = make('hook-new', String(body?.name), String(body?.url), { events: body?.events as string[] })
        hooks = [created, ...hooks]
        return json({ success: true, webhook: { ...created, secret: SECRET } }, 201)
      }
      const hook = hooks.find(item => item.id === id)
      if (!hook) return json({ success: false, message: 'Webhook not found.' }, 404)
      if (action === 'deliveries') return json({ success: false, message: 'Not found.' }, 404)
      if (action === 'test' && method === 'POST') {
        hook.lastStatusCode = 200
        hook.lastTriggeredAt = new Date().toISOString()
        return json({ success: true, delivered: true, statusCode: 200, error: null })
      }
      if (method === 'PATCH') {
        Object.assign(hook, body)
        return json({ success: true, webhook: hook })
      }
      if (method === 'DELETE') {
        hooks = hooks.filter(item => item.id !== id)
        return json({ success: true })
      }
    }
    if (path.endsWith('/workspaces')) return json({ success: true, workspaces: [{ id: 'ws-1', name: 'Core Platform', role, plan: 'pro', created_at: now, updated_at: now }] })
    if (path.endsWith('/projects')) return json({ success: true, projects: [] })
    if (path.endsWith('/members')) return json({ success: true, members: [{ id: 'user-1', full_name: 'Zohaib Khan', email: 'zohaib@example.test', role: 'owner', created_at: now }] })
    if (path.endsWith('/audit')) {
      const filter = url.searchParams.get('action')
      return json({ success: true, events: filter ? events.filter(event => event.action === filter) : events, next_cursor: null })
    }
    if (path.endsWith('/scans')) return json({ success: true, scans: [] })
    if (path.includes('/tokens')) return json({ success: true, tokens: [] })
    return json({ success: true, projects: [], members: [], invitations: [], events: [], scans: [] })
  })
  return calls
}

async function createWebhook(page: Page) {
  await page.getByTestId('webhook-name').fill('Team notifications')
  await page.getByTestId('webhook-url').fill('https://hooks.example.com/atlasmith')
  await page.getByTestId('webhook-event-rules.violation').check()
  await page.getByTestId('webhook-create').click()
  await expect(page.getByTestId('webhook-secret')).toHaveText(SECRET)
}

test.use({ colorScheme: 'dark', reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } })

test('owner creates, copies, tests, pauses and deletes a webhook', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const calls = await mockApp(page, { empty: true })
  await page.goto('/en/w/ws-1/settings')
  const section = page.getByTestId('webhooks-section')
  await expect(section.getByTestId('webhook-empty')).toBeVisible({ timeout: 20_000 })

  await section.getByTestId('webhook-name').fill('Invalid endpoint')
  await section.getByTestId('webhook-url').fill('http://hooks.example.com/insecure')
  await section.getByTestId('webhook-create').click()
  await expect(section.getByTestId('webhook-create-error')).toContainText('valid public HTTPS URL')

  await createWebhook(page)
  expect(calls.find(call => call.method === 'POST')?.body).toEqual({
    name: 'Team notifications', url: 'https://hooks.example.com/atlasmith', events: ['scan.completed', 'rules.violation']
  })
  const banner = section.getByTestId('webhook-secret-banner')
  await expect(banner).toContainText('Shown once')
  await banner.getByTestId('webhook-copy').click()
  await expect(banner.getByTestId('webhook-copy')).toContainText('Copied')
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(SECRET)
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }))
  expect(stored).not.toContain(SECRET)

  const row = section.getByTestId('webhook-row')
  await expect(row).toHaveCount(1)
  await expect(row.getByTestId('webhook-row-url')).toHaveText('https://hooks.example.com/••••••')
  await expect(row.getByTestId('webhook-delivery')).toContainText('Never triggered')

  await row.getByTestId('webhook-test').click()
  await expect(row.getByTestId('webhook-status')).toHaveText('200 OK')
  await expect(page.getByText('Test delivery succeeded').first()).toBeVisible()

  await row.getByTestId('webhook-toggle').click()
  await expect(row.getByTestId('webhook-toggle')).toHaveAttribute('aria-checked', 'false')
  expect(calls.find(call => call.method === 'PATCH')?.body).toEqual({ enabled: false })
  await expect(row.getByTestId('webhook-toggle')).toBeEnabled()
  await row.getByTestId('webhook-toggle').click()
  await expect(row.getByTestId('webhook-toggle')).toHaveAttribute('aria-checked', 'true')

  await row.getByTestId('webhook-history').click()
  await expect(row.getByTestId('webhook-history-panel')).toContainText('No delivery history available.')

  await banner.getByTestId('webhook-dismiss').click()
  await expect(banner).toHaveCount(0)

  page.on('dialog', dialog => { throw new Error('Unexpected browser dialog: ' + dialog.message()) })
  await row.getByTestId('webhook-delete').click()
  await expect(row.getByTestId('webhook-delete-confirm')).toBeVisible()
  await row.getByTestId('webhook-delete-cancel').click()
  expect(calls.filter(call => call.method === 'DELETE')).toHaveLength(0)
  await row.getByTestId('webhook-delete').click()
  await row.getByTestId('webhook-delete-yes').click()
  await expect(section.getByTestId('webhook-empty')).toBeVisible()
  expect(calls.filter(call => call.method === 'DELETE')).toHaveLength(1)
})

test('members cannot see or request webhook settings', async ({ page }) => {
  const calls = await mockApp(page, { role: 'member' })
  await page.goto('/en/w/ws-1/settings')
  await expect(page.getByTestId('settings-access-card')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('webhooks-section')).toHaveCount(0)
  expect(calls).toEqual([])
})

for (const view of [
  { locale: 'en', theme: 'dark', file: 'webhooks-settings-dark.png' },
  { locale: 'en', theme: 'light', file: 'webhooks-settings-light.png' },
  { locale: 'ur', theme: 'dark', file: 'webhooks-settings-urdu-rtl.png' },
  { locale: 'hi', theme: 'dark', file: '' }
] as const) {
  test(`renders webhook settings in ${view.locale} ${view.theme} mode`, async ({ page }) => {
    const initial = view.locale === 'ur' ? 1 : 2
    await mockApp(page, { theme: view.theme, single: initial === 1 })
    await page.goto(`/${view.locale}/w/ws-1/settings`)
    const section = page.getByTestId('webhooks-section')
    await expect(section.getByTestId('webhook-row')).toHaveCount(initial, { timeout: 20_000 })
    await expect(page.locator('html')).toHaveAttribute('data-theme', view.theme)
    await createWebhook(page)
    await expect(section.getByTestId('webhook-row')).toHaveCount(initial + 1)
    if (view.locale === 'ur') {
      await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
      await expect(section.getByTestId('webhook-url')).toHaveAttribute('dir', 'ltr')
      await expect(section.getByTestId('webhook-row-url').first()).toHaveAttribute('dir', 'ltr')
      await expect(section.getByTestId('webhook-status').first().locator('bdi')).toHaveAttribute('dir', 'ltr')
      const sidebar = (await page.getByTestId('dashboard-sidebar').boundingBox())!
      expect(sidebar.x).toBeGreaterThan(1000)
    }
    const overflow = await section.evaluate(el => el.scrollWidth - el.clientWidth)
    expect(overflow).toBeLessThanOrEqual(1)
    if (view.file) await maybeShot(page, view.file)
  })
}

test('activity log shows plain-language webhook events and filters', async ({ page }) => {
  await mockApp(page)
  await page.goto('/en/w/ws-1/activity')
  const created = page.locator('[data-action="webhook.created"]')
  await expect(created).toBeVisible({ timeout: 20_000 })
  await expect(created).toContainText('Architecture alerts')
  await expect(created).toContainText('Webhook created')
  await expect(page.locator('[data-action="webhook.updated"]')).toContainText('Zohaib Khan updated a webhook')
  await expect(page.locator('[data-action="webhook.deleted"]')).toContainText('Zohaib Khan deleted a webhook')
  for (const action of ['webhook.created', 'webhook.updated', 'webhook.deleted']) {
    await expect(page.locator('body')).not.toContainText(action)
  }
  await maybeShot(page, 'activity-webhook-events-dark.png', true)

  const filter = page.getByTestId('activity-action-filter')
  await expect(filter.locator('option[value="webhook.created"]')).toHaveText('Webhook created')
  await expect(filter.locator('option[value="webhook.updated"]')).toHaveText('Webhook updated')
  await expect(filter.locator('option[value="webhook.deleted"]')).toHaveText('Webhook deleted')
  await filter.selectOption('webhook.deleted')
  await expect(page.locator('[data-action="webhook.created"]')).toHaveCount(0)
  await expect(page.locator('[data-action="webhook.deleted"]')).toBeVisible()

  await page.goto('/ur/w/ws-1/activity')
  await expect(page.locator('[data-action="webhook.updated"]')).toContainText('ویب ہک', { timeout: 15_000 })
})
