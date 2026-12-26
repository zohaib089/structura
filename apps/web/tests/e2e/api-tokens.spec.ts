import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { apiTokenMessages } from '../../src/services/api-token-messages'
import { expect, test, type Locator, type Page } from '@playwright/test'

/** Optional screenshots: set API_TOKENS_SHOTS to an output directory (never hardcoded here). */
const shots = process.env.API_TOKENS_SHOTS
async function snap(page: Page, name: string, target?: Locator) {
  if (!shots) return
  if (target) {
    await target.screenshot({ path: resolve(shots, name + '.png') })
    return
  }
  await page.screenshot({ path: resolve(shots, name + '.png'), fullPage: true })
}

const now = new Date().toISOString()
const day = 86_400_000
const iso = (offsetDays: number) => new Date(Date.now() + offsetDays * day).toISOString()
const RAW = 'atm_Q2lQaXBlbGluZVRva2VuRXhhbXBsZVZhbHVlMDAx'

async function mockApi(page: Page, role: 'owner' | 'admin' | 'member') {
  await page.addInitScript(() => {
    localStorage.setItem('structura-auth-session-v2', JSON.stringify({
      token: 'e2e', expiresAt: new Date(Date.now() + 3600e3).toISOString(),
      user: { id: 'user-1', fullName: 'Taylor Engineer', email: 't@example.test', company: 'Example', accountType: 'individual', verified: true, createdAt: new Date().toISOString() }
    }))
  })
  const tokens: Record<string, unknown>[] = [
    { id: '11111111-1111-4111-8111-111111111111', label: 'GitHub Actions', tokenPrefix: 'atm_GhAcTiOn', scopes: ['scans:read', 'scans:write'], expiresAt: iso(80), lastUsedAt: iso(-1), revokedAt: null, createdAt: iso(-10), status: 'active' },
    { id: '22222222-2222-4222-8222-222222222222', label: 'Nightly report bot', tokenPrefix: 'atm_NiGhTlY', scopes: ['scans:read'], expiresAt: null, lastUsedAt: null, revokedAt: null, createdAt: iso(-3), status: 'active' },
    { id: '33333333-3333-4333-8333-333333333333', label: 'Old Jenkins', tokenPrefix: 'atm_JeNkInS0', scopes: ['scans:write'], expiresAt: iso(-5), lastUsedAt: iso(-40), revokedAt: null, createdAt: iso(-95), status: 'expired' }
  ]
  const calls: string[] = []
  const posts: unknown[] = []
  await page.route('**/api/**', route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (!path.startsWith('/api/')) return route.fallback()
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (path.includes('api-tokens')) calls.push(request.method() + ' ' + path)
    if (path === '/api/workspaces') return json({ success: true, workspaces: [{ id: 'workspace-1', name: 'Atlasmith', role, plan: 'pro', billing_status: 'active', seat_limit: null, created_at: now, updated_at: now }] })
    if (path.endsWith('/api-tokens') && request.method() === 'POST') {
      const body = request.postDataJSON() as { label: string; expiresInDays: number | null; scopes: string[] }
      posts.push(body)
      const created = { id: '44444444-4444-4444-8444-444444444444', label: body.label, tokenPrefix: RAW.slice(0, 12), scopes: body.scopes, expiresAt: body.expiresInDays ? iso(body.expiresInDays) : null, lastUsedAt: null, revokedAt: null, createdAt: now, status: 'active' }
      tokens.unshift(created)
      return json({ success: true, apiToken: { ...created, token: RAW } }, 201)
    }
    if (path.endsWith('/api-tokens')) return json({ success: true, apiTokens: tokens })
    const revoke = path.match(/\/api-tokens\/([^/]+)$/)
    if (revoke && request.method() === 'DELETE') {
      const t = tokens.find(x => x.id === revoke[1])
      if (!t) return json({ success: false, message: 'API token not found.' }, 404)
      Object.assign(t, { revokedAt: now, status: 'revoked' })
      return json({ success: true, apiToken: t })
    }
    if (path.includes('digest-settings')) return json({ success: true, settings: { workspaceId: 'workspace-1', enabled: false, dayOfWeek: 1, hourUtc: 9, updatedBy: null, updatedAt: null } })
    return json({ success: true, projects: [], members: [], invitations: [], events: [], scans: [] })
  })
  return { calls, posts }
}

test.use({ colorScheme: 'dark', reducedMotion: 'reduce' })

test('owner creates, copies, lists and revokes API tokens', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.setViewportSize({ width: 1440, height: 1000 })
  const { posts } = await mockApi(page, 'owner')
  await page.goto('/en/w/workspace-1/settings')
  const section = page.getByTestId('api-tokens-section')
  await expect(section).toBeVisible({ timeout: 20_000 })
  await expect(section.getByRole('heading', { name: 'API tokens' })).toBeVisible()
  const rows = section.getByTestId('api-token-row')
  await expect(rows).toHaveCount(3)
  await expect(rows.nth(0).getByTestId('api-token-prefix')).toContainText('atm_GhAcTiOn')
  await expect(rows.nth(0).getByTestId('api-token-scope')).toHaveText(['Read scans & reports scans:read', 'Upload CI scans scans:write'])
  await expect(rows.nth(1).getByTestId('api-token-last-used')).toHaveText('Never used')
  await expect(rows.nth(1).getByTestId('api-token-expires')).toHaveText('No expiry')
  await expect(rows.nth(2).getByTestId('api-token-status')).toHaveText('Expired')

  const create = section.getByTestId('api-token-create')
  await expect(create).toBeDisabled()
  await section.getByTestId('api-token-label').fill('  Release pipeline ')
  await section.getByTestId('api-token-scope-scans-write').check()
  await section.getByTestId('api-token-expiry').selectOption({ label: '1 year' })
  await create.click()
  const banner = section.getByTestId('api-token-created')
  await expect(banner).toContainText('Copy it now: this token is shown only once.')
  await expect(banner.getByTestId('api-token-raw')).toHaveText(RAW)
  expect(posts).toEqual([{ label: 'Release pipeline', expiresInDays: 365, scopes: ['scans:read', 'scans:write'] }])
  await banner.getByTestId('api-token-copy').click()
  await expect(banner.getByTestId('api-token-copy')).toHaveText('Copied')
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(RAW)
  await expect(rows).toHaveCount(4)
  await snap(page, 'en-controls-zoom', section.locator('form, [data-testid="api-token-created"]').first())
  await snap(page, 'en-banner-zoom', banner)

  const target = rows.filter({ hasText: 'GitHub Actions' })
  await target.getByTestId('api-token-revoke').click()
  await expect(target.getByTestId('api-token-revoke-confirm')).toBeVisible()
  await snap(page, 'en-api-tokens', section)
  await target.getByTestId('api-token-revoke-yes').click()
  await expect(target.getByTestId('api-token-status')).toHaveText('Revoked')
  await expect(target.getByTestId('api-token-revoke')).toHaveCount(0)
})

test('Urdu renders right-to-left with LTR-isolated tokens', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1600 })
  await mockApi(page, 'admin')
  await page.goto('/ur/w/workspace-1/settings')
  const section = page.getByTestId('api-tokens-section')
  await expect(section).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await expect(section.getByRole('heading', { name: 'API ٹوکن' })).toBeVisible()
  await expect(section.getByTestId('api-token-prefix').first().locator('bdi')).toHaveAttribute('dir', 'ltr')
  await expect(section.getByTestId('api-token-row').nth(1).getByTestId('api-token-last-used')).toHaveText('کبھی استعمال نہیں ہوا')
  await section.getByTestId('api-token-label').fill('CI')
  await section.getByTestId('api-token-create').click()
  await expect(section.getByTestId('api-token-raw').locator('bdi')).toHaveAttribute('dir', 'ltr')
  await expect(section.getByTestId('api-token-created')).toContainText('صرف ایک بار')
  await snap(page, 'ur-controls-zoom', section.getByTestId('api-token-form'))
  await snap(page, 'ur-banner-zoom', section.getByTestId('api-token-created'))
  await snap(page, 'ur-api-tokens', section)
})

test('regular members do not see the section or call the API', async ({ page }) => {
  const { calls } = await mockApi(page, 'member')
  await page.goto('/en/w/workspace-1/settings')
  await expect(page.getByText('Member', { exact: false }).first()).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('api-tokens-section')).toHaveCount(0)
  expect(calls).toEqual([])
})

const rulesShots = process.env.API_TOKEN_RULES_SCOPES_SHOTS
for (const variant of [
  { locale: 'en', theme: 'dark', file: 'api-token-rules-scopes-dark.png' },
  { locale: 'en', theme: 'light', file: 'api-token-rules-scopes-light.png' },
  { locale: 'ur', theme: 'dark', file: 'api-token-rules-scopes-urdu-rtl.png' },
  { locale: 'hi', theme: 'light', file: 'api-token-rules-scopes-hindi.png' }
] as const) {
  test('admin creates a rules-scoped API token (' + variant.locale + ', ' + variant.theme + ')', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.addInitScript(theme => localStorage.setItem('atlasmith-theme', theme), variant.theme)
    const { posts } = await mockApi(page, 'admin')
    await page.goto('/' + variant.locale + '/w/workspace-1/settings')
    const section = page.getByTestId('api-tokens-section')
    await expect(section).toBeVisible({ timeout: 20_000 })
    await expect(page.locator('html')).toHaveAttribute('data-theme', variant.theme)
    await expect(page.locator('html')).toHaveAttribute('dir', variant.locale === 'ur' ? 'rtl' : 'ltr')
    const m = apiTokenMessages(variant.locale)
    const box = (scope: string) => section.getByTestId('api-token-scope-' + scope.replace(':', '-'))
    await expect(box('scans:read')).toBeChecked()
    for (const scope of ['scans:write', 'rules:read', 'rules:write']) await expect(box(scope)).not.toBeChecked()

    await section.getByTestId('api-token-label').fill('Architecture rules automation')
    await box('scans:read').uncheck()
    await expect(section.getByTestId('api-token-create')).toBeDisabled()
    await box('rules:write').check()
    await box('rules:read').check()
    await section.getByTestId('api-token-create').click()
    expect(posts).toEqual([{ label: 'Architecture rules automation', expiresInDays: 90, scopes: ['rules:read', 'rules:write'] }])

    const created = section.getByTestId('api-token-row').first()
    await expect(created).toContainText('Architecture rules automation')
    await expect(created.getByTestId('api-token-scope')).toHaveText([
      m.scopeRulesRead + ' rules:read',
      m.scopeRulesWrite + ' rules:write'
    ])
    const codes = section.locator('[data-testid="api-token-form"] .tokens__code, [data-testid="api-token-scope"] bdi')
    await expect(section.getByTestId('api-token-form').locator('.tokens__code')).toHaveText(['scans:read', 'scans:write', 'rules:read', 'rules:write'])
    for (const code of await codes.all()) await expect(code).toHaveAttribute('dir', 'ltr')
    await expect(section.getByTestId('api-token-raw')).toHaveText(RAW)
    await expect(section.getByTestId('api-token-raw').locator('bdi')).toHaveAttribute('dir', 'ltr')
    expect(await page.evaluate(raw => JSON.stringify([localStorage, sessionStorage]).includes(raw), RAW)).toBe(false)

    if (variant.locale === 'ur' || variant.locale === 'hi') {
      for (const el of await section.locator('.tokens__check, .tokens__scope-description, [data-testid="api-token-scope"]').all()) {
        await expect(el).toHaveCSS('letter-spacing', /^(0px|normal)$/)
        await expect(el).toHaveCSS('text-transform', 'none')
      }
    }

    if (rulesShots && variant.locale !== 'hi') {
      if (variant.locale !== 'ur') await section.getByTestId('api-token-dismiss').click()
      await page.addStyleTag({ content: '.toast-stack { display: none !important; }' })
      await page.mouse.move(0, 0)
      await section.evaluate(el => {
        el.scrollIntoView({ block: 'start', behavior: 'instant' })
        const delta = el.getBoundingClientRect().top - 68
        let parent = el.parentElement
        while (parent && !(parent.scrollHeight > parent.clientHeight && /auto|scroll/.test(getComputedStyle(parent).overflowY))) parent = parent.parentElement
        ;(parent ?? document.scrollingElement)?.scrollBy({ top: delta, behavior: 'instant' })
      })
      await page.evaluate(() => document.fonts.ready)
      await page.waitForTimeout(300)
      mkdirSync(rulesShots, { recursive: true })
      await page.screenshot({ path: resolve(rulesShots, variant.file), fullPage: false })
    }
  })
}
