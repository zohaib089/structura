import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { apiTokenMessages } from '../../src/services/api-token-messages'
import type { WebLocale } from '../../src/services/locale'

const shots = process.env.API_TOKEN_ROTATION_SHOTS
const OLD = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'
const NEW = '44444444-4444-4444-8444-444444444444'
const RAW = 'atm_RotatedExampleTokenValueForTests0001'
const now = new Date().toISOString()
const iso = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString()

async function mockApi(page: Page, theme: string, conflict?: 'TOKEN_REVOKED' | 'TOKEN_EXPIRED') {
  await page.addInitScript(t => {
    localStorage.setItem('atlasmith-theme', t)
    localStorage.setItem('structura-auth-session-v2', JSON.stringify({
      token: 'e2e', expiresAt: new Date(Date.now() + 3600e3).toISOString(),
      user: { id: 'user-1', fullName: 'Taylor Engineer', email: 't@example.test', company: 'Example', accountType: 'individual', verified: true, createdAt: new Date().toISOString() }
    }))
  }, theme)

  const tokens: Record<string, unknown>[] = [
    { id: OLD, label: 'GitHub Actions', tokenPrefix: 'atm_GhAcTiOn', scopes: ['scans:read', 'scans:write'], expiresAt: iso(80), lastUsedAt: iso(-1), revokedAt: null, createdAt: iso(-10), status: 'active' },
    { id: OTHER, label: 'Expired deployment', tokenPrefix: 'atm_ExPiReD0', scopes: ['scans:read'], expiresAt: iso(-5), lastUsedAt: null, revokedAt: null, createdAt: iso(-95), status: 'expired' }
  ]
  const events: Record<string, unknown>[] = [
    { id: 'ev-rules', actor_user_id: 'user-1', action: 'rules.updated', target_type: 'workspace', target_id: 'workspace-1', details: {}, created_at: now }
  ]
  const calls: string[] = []
  await page.route('**/api/**', route => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname
    if (!path.startsWith('/api/')) return route.fallback()
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (path.includes('/api-tokens')) calls.push(request.method() + ' ' + path)
    if (path === '/api/workspaces') return json({ success: true, workspaces: [{ id: 'workspace-1', name: 'Atlasmith', role: 'owner', plan: 'pro', billing_status: 'active', seat_limit: null, created_at: now, updated_at: now }] })
    if (path === '/api/workspaces/workspace-1/api-tokens/' + OLD + '/rotate' && request.method() === 'POST') {
      const old = tokens.find(t => t.id === OLD)!
      if (conflict) {
        if (conflict === 'TOKEN_REVOKED') Object.assign(old, { status: 'revoked', revokedAt: now })
        else Object.assign(old, { status: 'expired', expiresAt: iso(-1) })
        return json({ success: false, code: conflict, message: conflict === 'TOKEN_REVOKED' ? 'Revoked API tokens cannot be rotated.' : 'Expired API tokens cannot be rotated.' }, 409)
      }
      Object.assign(old, { status: 'revoked', revokedAt: now })
      const token = { ...old, id: NEW, tokenPrefix: RAW.slice(0, 12), expiresAt: iso(90), lastUsedAt: null, revokedAt: null, createdAt: now, status: 'active' }
      tokens.unshift(token)
      events.unshift({ id: 'ev-rotate', actor_user_id: 'user-1', action: 'api_token.rotated', target_type: 'api_token', target_id: NEW, details: { previousTokenId: OLD, newTokenId: NEW, name: old.label, scopes: old.scopes, tokenPrefix: token.tokenPrefix }, created_at: now })
      return json({ success: true, token, plaintext: RAW, rotatedFromTokenId: OLD })
    }
    if (path.endsWith('/api-tokens')) return json({ success: true, apiTokens: tokens })
    if (path.endsWith('/members')) return json({ success: true, members: [{ id: 'user-1', full_name: 'Taylor Engineer', email: 't@example.test', role: 'owner', created_at: now }] })
    if (path.endsWith('/audit')) {
      const filter = url.searchParams.get('action')
      return json({ success: true, events: filter ? events.filter(event => event.action === filter) : events, next_cursor: null })
    }
    if (path.includes('digest-settings')) return json({ success: true, settings: { workspaceId: 'workspace-1', enabled: false, dayOfWeek: 1, hourUtc: 9, updatedBy: null, updatedAt: null } })
    return json({ success: true, projects: [], members: [], invitations: [], events: [], scans: [] })
  })
  return { calls }
}

test.use({ colorScheme: 'dark', reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } })

const variants: { locale: WebLocale; theme: string; file?: string }[] = [
  { locale: 'en', theme: 'dark', file: 'api-token-rotation-dark.png' },
  { locale: 'en', theme: 'light', file: 'api-token-rotation-light.png' },
  { locale: 'ur', theme: 'dark', file: 'api-token-rotation-urdu-rtl.png' },
  { locale: 'hi', theme: 'light' }
]

for (const v of variants) {
  test('rotates an API token and records activity (' + v.locale + ', ' + v.theme + ')', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    const { calls } = await mockApi(page, v.theme)
    const m = apiTokenMessages(v.locale)
    let dialogs = 0
    page.on('dialog', dialog => { dialogs++; void dialog.dismiss() })
    await page.goto('/' + v.locale + '/w/workspace-1/settings')
    const section = page.getByTestId('api-tokens-section')
    await expect(section).toBeVisible({ timeout: 20_000 })
    await expect(page.locator('html')).toHaveAttribute('data-theme', v.theme)
    await expect(page.locator('html')).toHaveAttribute('dir', v.locale === 'ur' ? 'rtl' : 'ltr')
    const row = (id: string) => section.locator('[data-testid="api-token-row"][data-token-id="' + id + '"]')
    await expect(row(OTHER).getByTestId('api-token-rotate')).toHaveCount(0)

    await row(OLD).getByTestId('api-token-rotate').click()
    const confirmation = row(OLD).getByTestId('api-token-rotate-confirm')
    await expect(confirmation).toContainText(m.rotateConfirm)
    if (v.locale === 'hi' || v.locale === 'ur') {
      await expect(confirmation.locator('p')).toHaveCSS('letter-spacing', /^(0px|normal)$/)
      await expect(confirmation.locator('p')).toHaveCSS('text-transform', 'none')
    }
    await confirmation.getByTestId('api-token-rotate-cancel').click()
    await expect(confirmation).toHaveCount(0)
    expect(calls.filter(c => c.startsWith('POST'))).toEqual([])

    await row(OLD).getByTestId('api-token-rotate').click()
    await row(OLD).getByTestId('api-token-rotate-yes').click()
    const banner = section.getByTestId('api-token-created')
    await expect(banner).toContainText(m.rotatedTitle)
    await expect(banner).toContainText(m.rotatedWarning)
    await expect(banner.getByTestId('api-token-raw')).toHaveText(RAW)
    await expect(banner.getByTestId('api-token-raw').locator('bdi')).toHaveAttribute('dir', 'ltr')
    await expect(section.getByTestId('api-token-row').first()).toHaveAttribute('data-token-id', NEW)
    await expect(row(NEW).getByTestId('api-token-status')).toHaveText(m.statusActive)
    await expect(row(OLD).getByTestId('api-token-status')).toHaveText(m.statusRevoked)
    await expect(row(OLD).getByTestId('api-token-revoked-at')).toBeVisible()
    await expect(row(OLD).getByTestId('api-token-rotate')).toHaveCount(0)
    expect(calls).toEqual([
      'GET /api/workspaces/workspace-1/api-tokens',
      'POST /api/workspaces/workspace-1/api-tokens/' + OLD + '/rotate'
    ])
    for (const code of await section.locator('[data-testid="api-token-prefix"] bdi, [data-testid="api-token-scope"] bdi').all()) {
      await expect(code).toHaveAttribute('dir', 'ltr')
    }
    const sidebar = await page.getByTestId('dashboard-sidebar').boundingBox()
    expect(sidebar).not.toBeNull()
    if (v.locale === 'ur') expect(sidebar!.x + sidebar!.width / 2).toBeGreaterThan(720)
    else expect(sidebar!.x + sidebar!.width / 2).toBeLessThan(720)
    const stored = () => page.evaluate(raw => {
      const values = [localStorage, sessionStorage].flatMap(s => Array.from({ length: s.length }, (_, i) => s.getItem(s.key(i) ?? '') ?? ''))
      return values.some(value => value.includes(raw))
    }, RAW)
    expect(await stored()).toBe(false)

    if (shots && v.file) {
      await page.addStyleTag({ content: '.toast-stack { display: none !important; }' })
      await page.mouse.move(0, 0)
      await banner.evaluate(el => {
        el.scrollIntoView({ block: 'start', behavior: 'instant' })
        const delta = el.getBoundingClientRect().top - 90
        let parent = el.parentElement
        while (parent && !(parent.scrollHeight > parent.clientHeight && /auto|scroll/.test(getComputedStyle(parent).overflowY))) parent = parent.parentElement
        ;(parent ?? document.scrollingElement)?.scrollBy({ top: delta, behavior: 'instant' })
      })
      await page.evaluate(() => document.fonts.ready)
      await page.waitForTimeout(300)
      await expect(banner).toBeInViewport({ ratio: 1 })
      await expect(row(NEW)).toBeInViewport({ ratio: 1 })
      await expect(row(OLD)).toBeInViewport({ ratio: 1 })
      mkdirSync(shots, { recursive: true })
      await page.screenshot({ path: resolve(shots, v.file), fullPage: false })
    }

    await banner.getByTestId('api-token-copy').click()
    await expect(banner.getByTestId('api-token-copy')).toHaveText(m.copied)
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(RAW)
    await banner.getByTestId('api-token-dismiss').click()
    await expect(banner).toHaveCount(0)
    await expect(page.locator('body')).not.toContainText(RAW)

    await page.goto('/' + v.locale + '/w/workspace-1/activity')
    const activity = page.locator('[data-action="api_token.rotated"]')
    await expect(activity).toBeVisible({ timeout: 20_000 })
    await expect(activity.locator('.activity-sentence')).toContainText('Taylor Engineer')
    await expect(activity.locator('.activity-sentence')).toContainText('GitHub Actions')
    await expect(activity.getByTestId('activity-category')).toHaveText(m.activityActionApiTokenRotated)
    await expect(activity.locator('svg')).toHaveClass(/lucide-refresh-cw/)
    const filter = page.getByTestId('activity-action-filter')
    await expect(filter.locator('option[value="api_token.rotated"]')).toHaveText(m.activityActionApiTokenRotated)
    await expect(filter).toBeEnabled()
    await filter.selectOption('api_token.rotated')
    await expect(page.getByTestId('activity-row')).toHaveCount(1)
    await expect(activity).toBeVisible()
    expect(dialogs).toBe(0)
  })
}

for (const code of ['TOKEN_REVOKED', 'TOKEN_EXPIRED'] as const) {
  test('shows localized feedback when rotation returns ' + code, async ({ page }) => {
    await mockApi(page, 'dark', code)
    await page.goto('/en/w/workspace-1/settings')
    const section = page.getByTestId('api-tokens-section')
    await expect(section).toBeVisible({ timeout: 20_000 })
    const row = section.locator('[data-token-id="' + OLD + '"]')
    await row.getByTestId('api-token-rotate').click()
    await row.getByTestId('api-token-rotate-yes').click()
    const m = apiTokenMessages('en')
    await expect(row.getByTestId('api-token-rotate-error')).toHaveText(code === 'TOKEN_REVOKED' ? m.rotateRevokedError : m.rotateExpiredError)
    await expect(row).toHaveAttribute('data-status', code === 'TOKEN_REVOKED' ? 'revoked' : 'expired')
    await expect(row.getByTestId('api-token-rotate')).toHaveCount(0)
    await expect(section.getByTestId('api-token-created')).toHaveCount(0)
  })
}
