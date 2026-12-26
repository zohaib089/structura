import { expect, test, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

// Optional screenshot capture: set WEBHOOK_FILTER_SHOTS_DIR=<dir>.
const shotsDir = process.env.WEBHOOK_FILTER_SHOTS_DIR || ''
const CREATED_SECRET = 'whsec_CreatedExampleOnly0123456789ABCDEFG'
const ROTATED_SECRET = 'whsec_RotatedExampleOnly9876543210ZYXWVUT'
const P1 = '11111111-1111-4111-8111-111111111111'
const P2 = '22222222-2222-4222-8222-222222222222'
const P3 = '33333333-3333-4333-8333-333333333333'
const now = new Date().toISOString()

interface Hook {
  id: string
  name: string
  url: string
  events: string[]
  projectIds: string[]
  secretPrefix: string
  enabled: boolean
  lastTriggeredAt: string | null
  lastStatusCode: number | null
  createdAt: string
  updatedAt: string
}

async function mockApp(page: Page, theme: 'dark' | 'light' = 'dark') {
  await page.addInitScript(t => {
    localStorage.setItem('atlasmith-theme', t)
    localStorage.setItem('structura-auth-session-v2', JSON.stringify({
      token: 'e2e-token',
      expiresAt: new Date(Date.now() + 3600e3).toISOString(),
      user: { id: 'user-1', fullName: 'Zohaib Khan', email: 'zohaib@example.test', company: 'Atlasmith', accountType: 'team', verified: true, createdAt: new Date().toISOString() }
    }))
  }, theme)

  const make = (id: string, name: string, url: string, extra: Partial<Hook> = {}): Hook => ({
    id, name, url, events: ['scan.completed', 'rules.violation'], projectIds: [], secretPrefix: 'whsec_Exampl',
    enabled: true, lastTriggeredAt: now, lastStatusCode: 200, createdAt: now, updatedAt: now, ...extra
  })
  let hooks: Hook[] = [
    make('hook-1', 'Architecture alerts', 'https://hooks.example.com/architecture/private', { projectIds: [P1, P2] }),
    make('hook-2', 'Release pipeline', 'https://ci.example.com/atlasmith/private', { events: ['scan.completed'] })
  ]
  const projects = [[P1, 'Payments API'], [P2, 'Web storefront'], [P3, 'Mobile app']].map(([id, name]) => ({
    id, name, description: '', created_at: now, updated_at: now
  }))
  const calls: { method: string; path: string; body: unknown }[] = []
  const events: { id: string; actor_user_id: string; action: string; target_type: string; target_id: string; details: Record<string, unknown>; created_at: string }[] = [
    { id: 'ev-1', actor_user_id: 'user-1', action: 'webhook.created', target_type: 'webhook', target_id: 'hook-1', details: { name: 'Architecture alerts' }, created_at: now }
  ]
  const state = { failPatch: false, failRotate: false }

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
        const created = make('hook-new', String(body?.name), String(body?.url), {
          events: body?.events as string[], projectIds: (body?.projectIds as string[] | undefined) ?? []
        })
        hooks = [created, ...hooks]
        return json({ success: true, webhook: { ...created, secret: CREATED_SECRET } }, 201)
      }
      const hook = hooks.find(item => item.id === id)
      if (!hook) return json({ success: false, message: 'Webhook not found.' }, 404)
      if (action === 'deliveries') return json({
        success: true,
        deliveries: [{ id: 'delivery-1', webhookId: id, event: 'scan.completed', payload: {}, delivered: true, statusCode: 200, durationMs: 42, error: null, createdAt: now }]
      })
      if (action === 'rotate-secret' && method === 'POST') {
        if (state.failRotate) return json({ success: false, code: 'FORBIDDEN', message: 'Forbidden.' }, 403)
        hook.secretPrefix = 'whsec_Rotate'
        events.unshift({ id: 'ev-rotate', actor_user_id: 'user-1', action: 'webhook.secret_rotated', target_type: 'webhook', target_id: hook.id, details: { secret_prefix: hook.secretPrefix }, created_at: now })
        return json({ success: true, webhook: hook, signingSecret: ROTATED_SECRET })
      }
      if (method === 'PATCH') {
        if (state.failPatch) return json({ success: false, code: 'PROJECT_NOT_FOUND', message: 'Project not found.' }, 404)
        Object.assign(hook, body)
        return json({ success: true, webhook: hook })
      }
    }
    if (path.endsWith('/workspaces')) return json({ success: true, workspaces: [{ id: 'ws-1', name: 'Core Platform', role: 'owner', plan: 'pro', created_at: now, updated_at: now }] })
    if (path.endsWith('/projects')) return json({ success: true, projects })
    if (path.endsWith('/members')) return json({ success: true, members: [{ id: 'user-1', full_name: 'Zohaib Khan', email: 'zohaib@example.test', role: 'owner', created_at: now }] })
    if (path.endsWith('/audit')) {
      const filter = url.searchParams.get('action')
      return json({ success: true, events: filter ? events.filter(event => event.action === filter) : events, next_cursor: null })
    }
    if (path.endsWith('/scans')) return json({ success: true, scans: [] })
    if (path.includes('/tokens')) return json({ success: true, tokens: [] })
    return json({ success: true, projects: [], members: [], invitations: [], events: [], scans: [] })
  })
  return { calls, state }
}

async function maybeShot(page: Page, filename: string, anchor: string) {
  if (!shotsDir) return
  await page.addStyleTag({ content: '.toast-stack { display: none !important; }' })
  await page.mouse.move(0, 0)
  await page.evaluate(selector => {
    const target = document.querySelector<HTMLElement>(selector)
    if (!target) return
    const delta = target.getBoundingClientRect().top - 88
    let parent: HTMLElement | null = target.parentElement
    while (parent) {
      const style = getComputedStyle(parent)
      if (/(auto|scroll)/.test(style.overflowY) && parent.scrollHeight > parent.clientHeight) {
        parent.scrollBy({ top: delta, behavior: 'instant' })
        return
      }
      parent = parent.parentElement
    }
    window.scrollBy({ top: delta, behavior: 'instant' })
  }, anchor)
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(600)
  mkdirSync(shotsDir, { recursive: true })
  await page.screenshot({ path: join(shotsDir, filename), fullPage: false })
}

const storage = (page: Page) => page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }))

test.use({ colorScheme: 'dark', reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } })

test('owner creates a project-scoped webhook and edits its projects inline', async ({ page }) => {
  const { calls, state } = await mockApp(page)
  await page.goto('/en/w/ws-1/settings')
  const section = page.getByTestId('webhooks-section')
  await expect(section.getByTestId('webhook-row')).toHaveCount(2, { timeout: 20_000 })
  await expect(section.getByTestId('webhook-create-scope-all')).toBeChecked()

  await section.getByTestId('webhook-name').fill('Mobile notifications')
  await section.getByTestId('webhook-url').fill('https://hooks.example.com/mobile')
  await section.getByTestId('webhook-create-scope-project-' + P3).check()
  await expect(section.getByTestId('webhook-create-scope-all')).not.toBeChecked()
  await section.getByTestId('webhook-create').click()
  await expect(section.getByTestId('webhook-secret')).toHaveText(CREATED_SECRET)
  expect(calls.find(call => call.method === 'POST')?.body).toEqual({
    name: 'Mobile notifications', url: 'https://hooks.example.com/mobile', events: ['scan.completed'], projectIds: [P3]
  })
  const row = section.locator('[data-webhook-id="hook-new"]')
  await expect(row.getByTestId('webhook-scope-project')).toHaveText(['Mobile app'])
  await section.getByTestId('webhook-dismiss').click()

  await row.getByTestId('webhook-edit-projects').click()
  await expect(row.getByTestId('webhook-edit-scope-project-' + P3)).toBeChecked()
  await row.getByTestId('webhook-edit-scope-project-' + P1).check()
  state.failPatch = true
  await row.getByTestId('webhook-scope-save').click()
  await expect(row.getByTestId('webhook-scope-error')).toContainText('no longer exist')
  await expect(row.getByTestId('webhook-scope-project')).toHaveText(['Mobile app'])

  state.failPatch = false
  await row.getByTestId('webhook-scope-save').click()
  await expect(row.getByTestId('webhook-scope-editor')).toHaveCount(0)
  await expect(row.getByTestId('webhook-scope-project')).toHaveText(['Mobile app', 'Payments API'])
  expect(calls.filter(call => call.method === 'PATCH').at(-1)?.body).toEqual({ projectIds: [P3, P1] })
  await expect(page.getByText('Webhook projects saved').first()).toBeVisible()

  await row.getByTestId('webhook-edit-projects').click()
  await row.getByTestId('webhook-edit-scope-all').check()
  await row.getByTestId('webhook-scope-save').click()
  await expect(row.getByTestId('webhook-scope-all')).toHaveText('All projects')
  expect(calls.filter(call => call.method === 'PATCH').at(-1)?.body).toEqual({ projectIds: [] })
})

test('admin rotates a signing secret after inline confirmation and sees the activity event', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const { calls, state } = await mockApp(page)
  page.on('dialog', dialog => { void dialog.dismiss(); throw new Error('Unexpected browser dialog') })
  await page.goto('/en/w/ws-1/settings')
  const section = page.getByTestId('webhooks-section')
  const row = section.locator('[data-webhook-id="hook-1"]')
  await expect(row).toBeVisible({ timeout: 20_000 })
  await row.getByTestId('webhook-history').click()
  await expect(row.getByTestId('webhook-delivery-row')).toHaveCount(1)

  await row.getByTestId('webhook-rotate').click()
  await expect(row.getByTestId('webhook-rotate-confirm')).toContainText('previous signing secret will stop working immediately')
  await row.getByTestId('webhook-rotate-cancel').click()
  expect(calls.filter(call => call.path.endsWith('/rotate-secret'))).toHaveLength(0)

  await row.getByTestId('webhook-rotate').click()
  state.failRotate = true
  await row.getByTestId('webhook-rotate-yes').click()
  await expect(row.getByTestId('webhook-rotate-error')).toBeVisible()
  state.failRotate = false
  await row.getByTestId('webhook-rotate-yes').click()

  const banner = section.getByTestId('webhook-secret-banner')
  await expect(banner.getByTestId('webhook-secret')).toHaveText(ROTATED_SECRET)
  await expect(banner).toContainText('New signing secret')
  await expect(banner).toContainText('shown once')
  await expect(row.getByTestId('webhook-delivery-row')).toHaveCount(1)
  await banner.getByTestId('webhook-copy').click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(ROTATED_SECRET)
  expect(await storage(page)).not.toContain(ROTATED_SECRET)
  await banner.getByTestId('webhook-dismiss').click()
  await expect(banner).toHaveCount(0)

  await page.goto('/en/w/ws-1/activity')
  const rotated = page.locator('[data-action="webhook.secret_rotated"]')
  await expect(rotated).toContainText('Zohaib Khan rotated a webhook signing secret', { timeout: 20_000 })
  await expect(rotated).toContainText('Webhook secret rotated')
  await expect(rotated.locator('svg.lucide-key-round')).toHaveCount(1)
  await expect(page.locator('body')).not.toContainText('webhook.secret_rotated')
  const filter = page.getByTestId('activity-action-filter')
  await expect(filter.locator('option[value="webhook.secret_rotated"]')).toHaveText('Webhook secret rotated')
  await filter.selectOption('webhook.secret_rotated')
  await expect(rotated).toBeVisible()
  await expect(page.locator('[data-action="webhook.created"]')).toHaveCount(0)
})

for (const view of [
  { locale: 'en', theme: 'dark', file: 'webhook-filter-rotate-dark.png' },
  { locale: 'en', theme: 'light', file: 'webhook-filter-rotate-light.png' },
  { locale: 'ur', theme: 'dark', file: 'webhook-filter-rotate-urdu-rtl.png' },
  { locale: 'hi', theme: 'light', file: '' }
] as const) {
  test('renders webhook project scope and rotation in ' + view.locale + ' ' + view.theme + ' mode', async ({ page }) => {
    await mockApp(page, view.theme)
    await page.goto('/' + view.locale + '/w/ws-1/settings')
    const section = page.getByTestId('webhooks-section')
    await expect(section.getByTestId('webhook-row')).toHaveCount(2, { timeout: 20_000 })
    await expect(page.locator('html')).toHaveAttribute('data-theme', view.theme)
    const row = section.locator('[data-webhook-id="hook-1"]')
    await expect(row.getByTestId('webhook-scope-project')).toHaveText(['Payments API', 'Web storefront'])

    if (view.theme === 'light') {
      await section.getByTestId('webhook-create-scope-project-' + P3).check()
      await row.getByTestId('webhook-edit-projects').click()
      await expect(row.getByTestId('webhook-scope-editor')).toBeVisible()
    } else {
      await row.getByTestId('webhook-rotate').click()
      await row.getByTestId('webhook-rotate-yes').click()
      await expect(section.getByTestId('webhook-secret')).toHaveText(ROTATED_SECRET)
      await expect(section.getByTestId('webhook-secret-banner').locator('bdi[dir="ltr"]')).toHaveCount(1)
      expect(await storage(page)).not.toContain(ROTATED_SECRET)
    }

    if (view.locale === 'ur') {
      await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
      await expect(row.getByTestId('webhook-row-url')).toHaveAttribute('dir', 'ltr')
      await expect(row.getByTestId('webhook-status').locator('bdi')).toHaveAttribute('dir', 'ltr')
      await expect(section.getByTestId('webhook-secret-banner')).toContainText('نئی دستخطی خفیہ کلید')
      const sidebar = (await page.getByTestId('dashboard-sidebar').boundingBox())!
      expect(sidebar.x).toBeGreaterThan(1000)
    }
    if (view.locale === 'hi' || view.locale === 'ur') {
      const typography = await row.getByTestId('webhook-scope-project').first().evaluate(el => {
        const style = getComputedStyle(el)
        return { spacing: style.letterSpacing, transform: style.textTransform, ratio: parseFloat(style.lineHeight) / parseFloat(style.fontSize) }
      })
      expect(['normal', '0px']).toContain(typography.spacing)
      expect(typography.transform).toBe('none')
      expect(typography.ratio).toBeGreaterThanOrEqual(1.6)
    }
    expect(await section.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    if (view.file) {
      await maybeShot(page, view.file, view.theme === 'light' ? '[data-testid="webhook-create-scope-picker"]' : '[data-testid="webhook-secret-banner"]')
    }
  })
}
