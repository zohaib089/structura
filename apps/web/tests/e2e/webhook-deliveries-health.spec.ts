import { expect, test, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

// Optional screenshot capture: set CAPTURE_WEBHOOK_HEALTH_SCREENSHOTS=<directory>.
const shotsDir = process.env.CAPTURE_WEBHOOK_HEALTH_SCREENSHOTS?.trim() || ''

test.use({ colorScheme: 'dark', reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } })

async function setup(page: Page, theme: 'dark' | 'light' = 'dark') {
  await page.addInitScript(t => {
    localStorage.setItem('atlasmith-theme', t)
    localStorage.setItem('structura-theme', t)
    localStorage.setItem('structura-auth-session-v2', JSON.stringify({
      token: 'e2e-token',
      expiresAt: new Date(Date.now() + 3600e3).toISOString(),
      user: { id: 'user-1', fullName: 'Zohaib Khan', email: 'zohaib@example.test', company: 'Atlasmith', accountType: 'team', verified: true, createdAt: new Date().toISOString() }
    }))
  }, theme)

  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
  const now = ago(0)
  const hook = {
    id: 'hook-1', name: 'Architecture alerts', url: 'https://hooks.example.com/architecture/private',
    events: ['scan.completed', 'rules.violation'], secretPrefix: 'whsec_Exampl', enabled: true,
    lastTriggeredAt: ago(2), lastStatusCode: 200 as number | null, createdAt: now, updatedAt: now
  }
  const emptyHook = { ...hook, id: 'hook-2', name: 'Release pipeline', url: 'https://ci.example.com/atlasmith', lastTriggeredAt: null, lastStatusCode: null }
  const delivery = (id: string, event: string, statusCode: number | null, durationMs: number, minutes: number, error: string | null = null) => ({
    id, webhookId: 'hook-1', event, payload: {}, statusCode, delivered: statusCode === 200, durationMs, error, createdAt: ago(minutes)
  })
  let deliveries = [
    delivery('delivery-1', 'scan.completed', 200, 84, 2),
    delivery('delivery-2', 'rules.violation', 502, 312, 18, 'Endpoint responded with HTTP 502.'),
    delivery('delivery-3', 'webhook.test', 200, 46, 45),
    delivery('delivery-4', 'scan.completed', null, 5000, 90, 'Delivery timed out.')
  ]
  const projects = [
    { id: 'proj-alpha', name: 'Payments Core', description: 'Ledger and settlement API', scanCount: 8, latestScanId: 'scan-alpha', latestScanAt: ago(12) },
    { id: 'proj-beta', name: 'Mobile Checkout', description: 'New iOS and Android checkout service', scanCount: 0, latestScanId: null, latestScanAt: null },
    { id: 'proj-gamma', name: 'Analytics Pipeline', description: 'Warehouse ingestion workers', scanCount: 5, latestScanId: 'scan-gamma', latestScanAt: ago(180) }
  ].map(p => ({ ...p, created_at: now, updated_at: now }))

  const state = {
    limited: false,
    redeliveries: [] as string[],
    historyReads: 0,
    gate: Promise.resolve() as Promise<void>
  }

  await page.route('**/api/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const method = request.method()
    if (!path.startsWith('/api/')) return route.fallback()
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

    if (path === '/api/workspaces') return json({ success: true, workspaces: [{ id: 'ws-1', name: 'Core Platform', role: 'owner', plan: 'pro', created_at: now, updated_at: now }] })
    if (path === '/api/workspaces/ws-1/projects') return json({ success: true, projects })
    if (path === '/api/workspaces/ws-1/webhooks') return json({ success: true, webhooks: [hook, emptyHook] })
    const history = path.match(/^\/api\/workspaces\/ws-1\/webhooks\/([^/]+)\/deliveries$/)
    if (history && method === 'GET') {
      state.historyReads++
      return json({ success: true, deliveries: history[1] === 'hook-1' ? deliveries : [] })
    }
    const redeliver = path.match(/^\/api\/workspaces\/ws-1\/webhooks\/hook-1\/deliveries\/([^/]+)\/redeliver$/)
    if (redeliver && method === 'POST') {
      state.redeliveries.push(redeliver[1]!)
      await state.gate
      if (state.limited) {
        return route.fulfill({
          status: 429, contentType: 'application/json', headers: { 'retry-after': '60' },
          body: JSON.stringify({ success: false, message: 'Too many webhook tests. Try again later.' })
        })
      }
      const original = deliveries.find(d => d.id === redeliver[1])!
      const next = delivery('delivery-new-' + state.redeliveries.length, original.event, 200, 67, 0)
      deliveries = [next, ...deliveries]
      hook.lastStatusCode = 200
      hook.lastTriggeredAt = next.createdAt
      return json({ success: true, delivery: next })
    }
    if (path.endsWith('/rules')) return json({ success: true, rulesYaml: null, updatedAt: null, updatedBy: null })
    if (path.endsWith('/members')) return json({ success: true, members: [{ id: 'user-1', full_name: 'Zohaib Khan', email: 'zohaib@example.test', role: 'owner', created_at: now }] })
    if (path.includes('/tokens')) return json({ success: true, tokens: [] })
    return json({ success: true, projects: [], members: [], invitations: [], events: [], scans: [], tokens: [] })
  })
  return state
}

async function capture(page: Page, filename: string, target: 'webhooks' | 'projects') {
  if (!shotsDir) return
  const hideToasts = await page.addStyleTag({ content: '.toast-stack { display: none !important; }' })
  await page.mouse.move(0, 0)
  await page.evaluate(kind => {
    const el = document.querySelector<HTMLElement>(kind === 'webhooks' ? '[data-testid="webhook-row"]' : '[data-testid="projects-home"]')
    if (!el) return
    const delta = kind === 'webhooks' ? el.getBoundingClientRect().top - 76 : 0
    let parent: HTMLElement | null = el.parentElement
    while (parent) {
      const style = getComputedStyle(parent)
      if (/(auto|scroll)/.test(style.overflowY) && parent.scrollHeight > parent.clientHeight) {
        if (kind === 'webhooks') parent.scrollBy({ top: delta, behavior: 'instant' })
        else parent.scrollTo({ top: 0, behavior: 'instant' })
        return
      }
      parent = parent.parentElement
    }
    if (kind === 'webhooks') window.scrollBy({ top: delta, behavior: 'instant' })
    else window.scrollTo({ top: 0, behavior: 'instant' })
  }, target)
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(600)
  mkdirSync(shotsDir, { recursive: true })
  await page.screenshot({ path: join(shotsDir, filename), fullPage: false })
  await hideToasts.evaluate(el => (el as Element).remove())
}

test('delivery history expands, redelivers with a live prepend and handles rate limits', async ({ page }) => {
  const state = await setup(page)
  await page.goto('/en/w/ws-1/settings')
  const row = page.getByTestId('webhook-row').first()
  await expect(row).toBeVisible({ timeout: 20_000 })
  await row.getByTestId('webhook-history').click()
  const panel = row.getByTestId('webhook-history-panel')
  const rows = panel.getByTestId('webhook-delivery-row')
  await expect(rows).toHaveCount(4)
  await expect(panel.getByTestId('delivery-event')).toHaveText(['Scan completed', 'Architecture rule violation', 'Test ping', 'Scan completed'])
  await expect(panel.getByTestId('delivery-status')).toHaveText(['200 OK', '502', '200 OK', 'Network error'])
  await expect(rows.nth(1).getByTestId('delivery-duration')).toHaveText('312 ms')
  await expect(rows.nth(1).getByTestId('delivery-error')).toBeVisible()
  await expect(rows.nth(3).getByTestId('delivery-error')).toContainText('Delivery timed out.')
  await capture(page, 'webhooks-deliveries-dark.png', 'webhooks')

  let release!: () => void
  state.gate = new Promise<void>(resolve => { release = resolve })
  const button = rows.nth(1).getByTestId('webhook-redeliver')
  await button.click()
  await expect(button).toBeDisabled()
  await expect(button.getByTestId('inline-spinner')).toBeVisible()
  release()
  await expect(rows).toHaveCount(5)
  await expect(rows.first()).toHaveAttribute('data-delivery-id', 'delivery-new-1')
  await expect(rows.first().getByTestId('delivery-event')).toHaveText('Architecture rule violation')
  await expect(page.getByText('Delivery resent').first()).toBeVisible()
  await expect(row.getByTestId('webhook-status')).toHaveText('200 OK')
  expect(state.redeliveries).toEqual(['delivery-2'])
  expect(state.historyReads).toBe(1)

  state.limited = true
  await rows.first().getByTestId('webhook-redeliver').click()
  await expect(panel.getByTestId('webhook-redeliver-error')).toContainText('Too many deliveries.')
  await expect(rows).toHaveCount(5)
  await expect(rows.first().getByTestId('webhook-redeliver')).toBeEnabled()

  const second = page.getByTestId('webhook-row').nth(1)
  await second.getByTestId('webhook-history').click()
  await expect(second.getByTestId('webhook-history-empty')).toHaveText('No deliveries yet.')
})

test('Urdu delivery history isolates technical values in RTL', async ({ page }) => {
  await setup(page)
  await page.goto('/ur/w/ws-1/settings')
  const row = page.getByTestId('webhook-row').first()
  await expect(row).toBeVisible({ timeout: 20_000 })
  await row.getByTestId('webhook-history').click()
  const panel = row.getByTestId('webhook-history-panel')
  await expect(panel.getByTestId('webhook-delivery-row')).toHaveCount(4)
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await expect(panel.getByTestId('delivery-event').nth(2)).toHaveText('آزمائشی پیغام')
  for (const id of ['delivery-status', 'delivery-duration']) {
    await expect(panel.getByTestId(id).first().locator('bdi')).toHaveAttribute('dir', 'ltr')
  }
  const typography = await panel.getByTestId('delivery-event').first().evaluate(el => {
    const style = getComputedStyle(el)
    return { spacing: style.letterSpacing, transform: style.textTransform, line: parseFloat(style.lineHeight) / parseFloat(style.fontSize) }
  })
  expect(['0px', 'normal']).toContain(typography.spacing)
  expect(typography.transform).toBe('none')
  expect(typography.line).toBeGreaterThanOrEqual(1.6)
  expect(await panel.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  await capture(page, 'webhooks-deliveries-urdu-rtl.png', 'webhooks')
})

for (const theme of ['dark', 'light'] as const) {
  test('workspace health strip shows project aggregates and quick links in ' + theme + ' mode', async ({ page }) => {
    await setup(page, theme)
    await page.goto('/en/w/ws-1')
    const strip = page.getByTestId('workspace-health')
    await expect(strip).toBeVisible({ timeout: 20_000 })
    await expect(strip.getByTestId('health-total-projects')).toHaveText('3')
    await expect(strip.getByTestId('health-projects-with-scans')).toHaveText('2')
    await expect(strip.getByTestId('health-total-scans')).toHaveText('13')
    await expect(strip.getByTestId('health-latest-scan').locator('time')).toBeVisible()
    const stripBox = (await strip.boundingBox())!
    const gridBox = (await page.getByTestId('projects-grid').boundingBox())!
    expect(stripBox.y + stripBox.height).toBeLessThanOrEqual(gridBox.y)
    await expect(page.getByTestId('dashboard-sidebar')).toBeVisible()
    await capture(page, 'projects-health-strip-' + theme + '.png', 'projects')

    await strip.getByTestId('health-rules-link').click()
    await expect(page).toHaveURL(/\/en\/w\/ws-1\/rules$/)
    await expect(page.getByTestId('workspace-rules-page')).toBeVisible()
    await page.goBack()
    await expect(strip).toBeVisible()
    await strip.getByTestId('health-scans-link').click()
    await expect(page).toHaveURL(/\/en\/w\/ws-1\/scans$/)
    await expect(page.getByTestId('projects-home')).toHaveCount(0)
    await expect(page.getByTestId('dashboard-sidebar')).toBeVisible()
  })
}
