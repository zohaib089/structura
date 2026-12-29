import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { githubMessages, type GithubAuthMessageKey } from '../../src/services/github-auth-messages'

const shotsDir = process.env.GITHUB_LOGIN_SHOTS
const workspaceId = '11111111-1111-4111-8111-111111111111'
const token = 'e2e-github-session-token'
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

async function mockApi(page: Page, config: boolean | 'error' = true, theme: 'dark' | 'light' = 'dark') {
  await page.addInitScript(t => localStorage.setItem('atlasmith-theme', t), theme)
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url())
    if (!url.pathname.startsWith('/api/')) return route.fallback()
    if (url.pathname === '/api/auth/config') {
      if (config === 'error') return route.abort()
      return route.fulfill({ json: { success: true, githubLogin: config } })
    }
    if (url.pathname === '/api/auth/me') {
      if (route.request().method() !== 'GET' || route.request().headers().authorization !== 'Bearer ' + token) {
        return route.fulfill({ status: 401, json: { success: false, message: 'An active session is required.' } })
      }
      return route.fulfill({ json: { success: true, user: profile } })
    }
    if (url.pathname === '/api/auth/github/start') {
      const destination = new URL(url.searchParams.get('return') || '/dashboard', url.origin)
      const expiresAt = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString()
      destination.hash = new URLSearchParams({ github_session: token, expires_at: expiresAt }).toString()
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

test('hides Continue with GitHub when the feature is disabled or config fails', async ({ page }) => {
  await mockApi(page, false)
  await page.goto('/en/auth/login')
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
  await expect(page.getByTestId('github-login')).toHaveCount(0)

  await page.unroute('**/api/**')
  await mockApi(page, 'error')
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
  await expect(page.getByTestId('github-login')).toHaveCount(0)
})

for (const theme of ['dark', 'light'] as const) {
  test('shows Continue with GitHub with a safe return link in ' + theme + ' theme', async ({ page }) => {
    await mockApi(page, true, theme)
    await page.goto('/en/auth/login')
    const link = page.getByRole('link', { name: 'Continue with GitHub' })
    await expect(link).toBeVisible()
    await expect(link).toHaveAttribute('href', '/api/auth/github/start?return=%2Fen%2Fdashboard')
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await capture(page, theme === 'dark' ? '01-auth-github-dark.png' : '02-auth-github-light.png')

    if (shotsDir && theme === 'dark') {
      await link.hover()
      const box = await link.boundingBox()
      expect(box).not.toBeNull()
      if (box) {
        // Enlarge the rendered link for a detailed crop without changing application styles.
        await page.addStyleTag({ content: '[data-testid="github-login"] { zoom: 1.6; }' })
        const zoomed = await link.boundingBox()
        if (zoomed) {
          const x = Math.max(0, zoomed.x - 16)
          const y = Math.max(0, zoomed.y - 16)
          await page.screenshot({
            path: join(shotsDir, '06-github-button-crop.png'),
            clip: {
              x,
              y,
              width: Math.min(1440 - x, zoomed.width + 32),
              height: Math.min(900 - y, zoomed.height + 32)
            },
            animations: 'disabled'
          })
        }
      }
    }

    await page.goto('/en/auth/login?redirect=%2Fen%2Fw%2F' + workspaceId)
    await expect(link).toHaveAttribute('href', '/api/auth/github/start?return=' + encodeURIComponent('/en/w/' + workspaceId))
    await page.goto('/en/auth/login?redirect=' + encodeURIComponent('https://evil.test/'))
    await expect(link).toHaveAttribute('href', '/api/auth/github/start?return=%2Fen%2Fdashboard')
  })
}

test('GitHub sign-in stores the session, clears the fragment, and lands on the dashboard', async ({ page }) => {
  await mockApi(page)
  const logs: string[] = []
  page.on('console', message => logs.push(message.text()))

  await page.goto('/en/auth/login?redirect=' + encodeURIComponent('/en/w/' + workspaceId + '?source=github'))
  await page.getByRole('link', { name: 'Continue with GitHub' }).click()

  await expect(page).toHaveURL(/\/en\/w\/11111111-1111-4111-8111-111111111111\?source=github$/)
  await expect(page.getByTestId('avatar-menu-trigger')).toBeVisible()
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('atlasmith-auth-session-v2') || 'null'))
  expect(stored.token).toBe(token)
  expect(stored.user).toEqual(profile)
  await page.getByTestId('avatar-menu-trigger').click()
  await expect(page.getByTestId('avatar-menu-panel')).toContainText(profile.fullName)
  await expect(page.getByTestId('avatar-menu-panel')).toContainText(profile.email)
  expect(Date.parse(stored.expiresAt)).toBeGreaterThan(Date.now())
  expect(logs.join('\n')).not.toContain(token)

  await page.evaluate(() => localStorage.removeItem('atlasmith-auth-session-v2'))
  const expiresAt = new Date(Date.now() + 60_000).toISOString()
  await page.goto('about:blank')
  await page.goto('/dashboard#' + new URLSearchParams({ github_session: token, expires_at: expiresAt }).toString())
  await expect(page).toHaveURL(/\/en\/w\/(pending|11111111-1111-4111-8111-111111111111)$/)
  await expect(page.getByTestId('avatar-menu-trigger')).toBeVisible()
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('atlasmith-auth-session-v2') || 'null')?.token)).toBe(token)
  expect(new URL(page.url()).hash).toBe('')
  await page.getByTestId('avatar-menu-trigger').click()
  await expect(page.getByTestId('avatar-menu-panel')).toContainText(profile.fullName)
  await expect(page.getByTestId('avatar-menu-panel')).toContainText(profile.email)
})

test('clears the GitHub session and shows an error when the current user cannot be loaded', async ({ page }) => {
  await mockApi(page)
  let requested = 0
  await page.route('**/api/auth/me', async route => {
    requested++
    expect(route.request().headers().authorization).toBe('Bearer ' + token)
    return route.fulfill({ status: 401, json: { success: false, message: 'An active session is required.' } })
  })
  const expiresAt = new Date(Date.now() + 60_000).toISOString()
  await page.goto('/en/dashboard#' + new URLSearchParams({ github_session: token, expires_at: expiresAt }).toString())
  await expect(page.getByTestId('github-auth-error')).toContainText(githubMessages('en').github_failed)
  await expect(page).toHaveURL(/\/en\/auth$/)
  expect(requested).toBe(1)
  expect(await page.evaluate(() => localStorage.getItem('atlasmith-auth-session-v2'))).toBeNull()
})

const errors: GithubAuthMessageKey[] = [
  'github_state',
  'github_denied',
  'github_unverified_email',
  'github_exchange_failed',
  'github_profile_failed',
  'github_account_conflict',
  'github_failed'
]

test('shows a friendly message for each GitHub sign-in error and unknown errors', async ({ page }) => {
  await mockApi(page)
  for (const code of [...errors, 'unknown_error']) {
    await page.goto('/auth?error=' + code)
    const alert = page.getByTestId('github-auth-error')
    await expect(alert).toBeVisible()
    await expect(alert).toHaveAttribute('role', 'alert')
    const expected = code === 'unknown_error'
      ? githubMessages('en').github_failed
      : githubMessages('en')[code as GithubAuthMessageKey]
    await expect(alert).toContainText(expected)
    await expect(page).toHaveURL(/\/en\/auth$/)
    if (code === 'github_account_conflict') await capture(page, '05-auth-github-error.png')
  }
})

for (const locale of ['ur', 'hi'] as const) {
  test('renders GitHub sign-in in ' + locale + ' without clipping', async ({ page }) => {
    await mockApi(page)
    await page.goto('/' + locale + '/auth')
    const link = page.getByTestId('github-login')
    await expect(link).toBeVisible()
    await expect(link).toContainText(githubMessages(locale).continue)
    await expect(link.locator('bdi')).toHaveText('GitHub')
    await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ur' ? 'rtl' : 'ltr')
    const style = await link.evaluate(el => {
      const cs = getComputedStyle(el)
      return { spacing: cs.letterSpacing, lineHeight: parseFloat(cs.lineHeight) / parseFloat(cs.fontSize), transform: cs.textTransform }
    })
    expect(style.spacing === 'normal' || parseFloat(style.spacing) >= 0).toBe(true)
    expect(style.lineHeight).toBeGreaterThanOrEqual(1.6)
    expect(style.transform).toBe('none')
    await link.scrollIntoViewIfNeeded()
    await capture(page, locale === 'ur' ? '03-auth-github-urdu-rtl.png' : '04-auth-github-hindi.png')
  })
}
