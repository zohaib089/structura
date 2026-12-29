import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { OAUTH_ERROR_CODES } from '../../src/services/oauth-providers'
import type { OAuthAuthMessageKey } from '../../src/services/oauth-auth-messages'
import { oauthMessages } from '../../src/services/oauth-auth-messages'

const providers = [
  { id: 'github', name: 'GitHub', flag: 'githubLogin' },
  { id: 'google', name: 'Google', flag: 'googleLogin' },
  { id: 'gitlab', name: 'GitLab', flag: 'gitlabLogin' }
] as const
type Config = Partial<Record<(typeof providers)[number]['flag'], boolean>>
const allEnabled: Config = { githubLogin: true, googleLogin: true, gitlabLogin: true }

const shotsDir = process.env.OAUTH_PROVIDERS_SHOTS
const workspaceId = '11111111-1111-4111-8111-111111111111'
const token = 'e2e-oauth-session-token'
const profile = {
  id: '22222222-2222-4222-8222-222222222222',
  fullName: 'Octo Cat',
  email: 'octo@example.test',
  company: 'Acme Engineering',
  accountType: 'enterprise',
  verified: true,
  createdAt: '2026-01-01T00:00:00.000Z'
}

test.use({
  viewport: { width: 1440, height: 900 },
  locale: 'en-US',
  reducedMotion: 'reduce',
  deviceScaleFactor: 1
})

async function mockApi(page: Page, config: Config | 'error' = allEnabled, theme: 'dark' | 'light' = 'dark') {
  await page.addInitScript(t => localStorage.setItem('atlasmith-theme', t), theme)
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url())
    if (!url.pathname.startsWith('/api/')) return route.fallback()
    if (url.pathname === '/api/auth/config') {
      if (config === 'error') return route.abort()
      return route.fulfill({ json: { success: true, ...config } })
    }
    if (url.pathname === '/api/auth/me') {
      if (route.request().method() !== 'GET' || route.request().headers().authorization !== 'Bearer ' + token) {
        return route.fulfill({ status: 401, json: { success: false, message: 'An active session is required.' } })
      }
      return route.fulfill({ json: { success: true, user: profile } })
    }
    const startProvider = providers.find(provider => url.pathname === '/api/auth/' + provider.id + '/start')
    if (startProvider) {
      const destination = new URL(url.searchParams.get('return') || '/dashboard', url.origin)
      const expiresAt = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString()
      destination.hash = new URLSearchParams({ [startProvider.id + '_session']: token, expires_at: expiresAt }).toString()
      return route.fulfill({ status: 302, headers: { Location: destination.toString() } })
    }
    const workspace = {
      id: workspaceId,
      name: 'Acme Engineering',
      role: 'owner',
      plan: 'free',
      billing_status: null,
      seat_limit: 5,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z'
    }
    let body: Record<string, unknown> = { success: true }
    if (url.pathname === '/api/workspaces') body = { success: true, workspaces: [workspace] }
    else if (url.pathname === '/api/workspaces/' + workspaceId) body = { success: true, workspace }
    else if (url.pathname.endsWith('/scans')) body = { success: true, scans: [] }
    else if (url.pathname.endsWith('/projects')) body = { success: true, projects: [] }
    else if (url.pathname.endsWith('/members')) body = { success: true, members: [] }
    else if (url.pathname.endsWith('/invitations')) body = { success: true, invitations: [] }
    return route.fulfill({ json: body })
  })
}

async function capture(page: Page, name: string) {
  if (!shotsDir) return
  mkdirSync(shotsDir, { recursive: true })
  await page.mouse.move(2, 898)
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: join(shotsDir, name), animations: 'disabled' })
}


test('hides every provider when all are disabled or configuration fails', async ({ page }) => {
  await mockApi(page, { githubLogin: false, googleLogin: false, gitlabLogin: false })
  await page.goto('/en/auth/login')
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
  for (const provider of providers) await expect(page.getByTestId(provider.id + '-login')).toHaveCount(0)

  await page.unroute('**/api/**')
  await mockApi(page, 'error')
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
  for (const provider of providers) await expect(page.getByTestId(provider.id + '-login')).toHaveCount(0)
});

for (const provider of providers) {
  test('shows only ' + provider.name + ' when only its flag is enabled', async ({ page }) => {
    await mockApi(page, {
      githubLogin: provider.id === 'github',
      googleLogin: provider.id === 'google',
      gitlabLogin: provider.id === 'gitlab'
    })
    await page.goto('/en/auth/login')
    const link = page.getByRole('link', { name: 'Continue with ' + provider.name })
    await expect(link).toBeVisible()
    await expect(link).toHaveAttribute('href', '/api/auth/' + provider.id + '/start?return=%2Fen%2Fdashboard')
    for (const other of providers.filter(item => item.id !== provider.id)) {
      await expect(page.getByTestId(other.id + '-login')).toHaveCount(0)
    }
    await page.goto('/en/auth/login?redirect=' + encodeURIComponent('/en/w/' + workspaceId))
    await expect(link).toHaveAttribute('href', '/api/auth/' + provider.id + '/start?return=' + encodeURIComponent('/en/w/' + workspaceId))
    await page.goto('/en/auth/login?redirect=' + encodeURIComponent('https://evil.test/'))
    await expect(link).toHaveAttribute('href', '/api/auth/' + provider.id + '/start?return=%2Fen%2Fdashboard')
    await page.goto('/en/auth/signup')
    await expect(link).toBeVisible()
    await expect(page.getByTestId('oauth-login-list').locator('a')).toHaveCount(1)
  })

  test(provider.name + ' handoff stores the session, clears the fragment and lands on the dashboard', async ({ page }) => {
    await mockApi(page)
    const logs: string[] = []
    const profileRequests: string[] = []
    page.on('console', message => logs.push(message.text()))
    page.on('request', request => {
      if (new URL(request.url()).pathname === '/api/auth/me') profileRequests.push(request.headers().authorization || '')
    })
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString()
    await page.goto('/#' + new URLSearchParams({ [provider.id + '_session']: token, expires_at: expiresAt }).toString())
    await expect(page).toHaveURL(/\/en\/w\/(pending|11111111-1111-4111-8111-111111111111)$/)
    await expect(page.getByTestId('avatar-menu-trigger')).toBeVisible()
    expect(new URL(page.url()).hash).toBe('')
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('atlasmith-auth-session-v2') || 'null'))
    expect(stored).toEqual({ user: profile, token, expiresAt })
    expect(profileRequests).toContain('Bearer ' + token)
    expect(logs.join('\n')).not.toContain(token)

    await page.evaluate(() => localStorage.removeItem('atlasmith-auth-session-v2'))
    await page.goto('about:blank')
    await page.goto('/en/auth/login?redirect=' + encodeURIComponent('/en/w/' + workspaceId + '?source=' + provider.id))
    await page.getByRole('link', { name: 'Continue with ' + provider.name }).click()
    await expect(page).toHaveURL(new RegExp('/en/w/' + workspaceId + '[?]source=' + provider.id + '$'))
    await expect(page.getByTestId('avatar-menu-trigger')).toBeVisible()
    expect(new URL(page.url()).hash).toBe('')
  })

  test('shows friendly ' + provider.name + ' sign-in errors', async ({ page }) => {
    await mockApi(page)
    for (const code of OAUTH_ERROR_CODES) {
      const key = (provider.id + '_' + code) as OAuthAuthMessageKey
      await page.goto('/auth?error=' + key)
      const alert = page.getByTestId('github-auth-error')
      await expect(alert).toBeVisible()
      await expect(alert).toHaveAttribute('role', 'alert')
      await expect(alert).toContainText(oauthMessages('en')[key])
      await expect(page).toHaveURL(/\/en\/auth$/)
      if (key === 'google_account_conflict') await capture(page, '05-oauth-error.png')
    }
  })
}

test('rejects malformed and conflicting session fragments', async ({ page }) => {
  await mockApi(page)
  const expiresAt = new Date(Date.now() + 60_000).toISOString()
  const cases = [
    { hash: new URLSearchParams({ google_session: token }).toString(), message: oauthMessages('en').google_failed },
    { hash: new URLSearchParams([['gitlab_session', token], ['gitlab_session', token], ['expires_at', expiresAt]]).toString(), message: oauthMessages('en').gitlab_failed },
    { hash: new URLSearchParams({ google_session: token, gitlab_session: token, expires_at: expiresAt }).toString(), message: oauthMessages('en').oauth_failed }
  ]
  for (const item of cases) {
    await page.goto('/en/dashboard#' + item.hash)
    await expect(page.getByTestId('github-auth-error')).toContainText(item.message)
    await expect(page).toHaveURL(/\/en\/auth$/)
    expect(await page.evaluate(() => localStorage.getItem('atlasmith-auth-session-v2'))).toBeNull()
    await page.goto('about:blank')
  }
  await page.goto('/auth?error=unknown_error')
  await expect(page.getByTestId('github-auth-error')).toContainText(oauthMessages('en').github_failed)
});

for (const { locale, theme } of [
  { locale: 'en', theme: 'dark' },
  { locale: 'en', theme: 'light' },
  { locale: 'ur', theme: 'dark' },
  { locale: 'hi', theme: 'dark' }
] as const) {
  test('renders all three providers in ' + locale + ' ' + theme + ' without clipping', async ({ page }) => {
    await mockApi(page, allEnabled, theme)
    await page.goto('/' + locale + '/auth')
    const list = page.getByTestId('oauth-login-list')
    await expect(list.locator('a')).toHaveCount(3)
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ur' ? 'rtl' : 'ltr')
    const links = list.locator('a')
    for (const [index, provider] of providers.entries()) {
      const link = links.nth(index)
      await expect(link).toHaveAttribute('data-testid', provider.id + '-login')
      await expect(link.locator('bdi')).toHaveText(provider.name)
      await expect(link.locator('svg')).toBeVisible()
      const styles = await link.evaluate(el => {
        const cs = getComputedStyle(el)
        const box = el.getBoundingClientRect()
        const children = [...el.children].map(child => child.getBoundingClientRect())
        return {
          spacing: cs.letterSpacing,
          lineHeight: parseFloat(cs.lineHeight) / parseFloat(cs.fontSize),
          transform: cs.textTransform,
          fits: children.every(child => child.left >= box.left && child.right <= box.right && child.top >= box.top && child.bottom <= box.bottom)
        }
      })
      expect(styles.fits).toBe(true)
      if (locale === 'ur' || locale === 'hi') {
        expect(styles.spacing === 'normal' || parseFloat(styles.spacing) >= 0).toBe(true)
        expect(styles.lineHeight).toBeGreaterThanOrEqual(1.6)
        expect(styles.transform).toBe('none')
      }
    }
    await list.scrollIntoViewIfNeeded()
    const name = locale === 'ur' ? '03-oauth-urdu-rtl.png'
      : locale === 'hi' ? '04-oauth-hindi.png'
      : theme === 'dark' ? '01-oauth-buttons-dark.png' : '02-oauth-buttons-light.png'
    await capture(page, name)
  })
}

test.describe('button crop', () => {
  test.use({ deviceScaleFactor: 3 })
  test('renders the three provider icons inline', async ({ page }) => {
    await mockApi(page)
    await page.goto('/en/auth')
    const list = page.getByTestId('oauth-login-list')
    await expect(list.locator('svg')).toHaveCount(3)
    await expect(list.locator('img')).toHaveCount(0)
    if (shotsDir) {
      mkdirSync(shotsDir, { recursive: true })
      await list.scrollIntoViewIfNeeded()
      await page.mouse.move(2, 898)
      await page.evaluate(() => document.fonts.ready)
      const box = await list.boundingBox()
      expect(box).not.toBeNull()
      if (box) {
        await page.screenshot({
          path: join(shotsDir, '06-oauth-buttons-crop.png'),
          clip: { x: Math.max(0, box.x - 12), y: Math.max(0, box.y - 12), width: box.width + 24, height: box.height + 24 },
          animations: 'disabled'
        })
      }
    }
  })
})
