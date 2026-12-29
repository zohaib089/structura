import { resolve } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { connectedAccountMessages, formatConnectedAccountMessage } from '../../src/services/connected-accounts-messages'

/** Optional screenshots: set CONNECTED_ACCOUNTS_SHOTS to an output directory. */
const shots = process.env.CONNECTED_ACCOUNTS_SHOTS
const en = connectedAccountMessages('en')
const authorizeUrl = 'https://gitlab.com/oauth/authorize?client_id=test&state=linked-test'

interface Identity {
  provider: 'github' | 'google' | 'gitlab'
  login: string | null
  email: string | null
  linkedAt: string
}

async function mockApi(page: Page, options: {
  theme?: 'dark' | 'light'
  locale?: string
  enabled?: string[]
  single?: boolean
  refuseDelete?: boolean
  startStatus?: number
} = {}) {
  await page.addInitScript(({ theme, locale }) => {
    localStorage.setItem('atlasmith-auth-session-v2', JSON.stringify({
      token: 'e2e-session', expiresAt: new Date(Date.now() + 3600e3).toISOString(),
      user: { id: 'user-1', fullName: 'Taylor Engineer', email: 'taylor@example.test', company: 'Example', accountType: 'individual', verified: true, createdAt: new Date().toISOString() }
    }))
    localStorage.setItem('atlasmith-theme', theme)
    localStorage.setItem('atlasmith-locale', locale)
  }, { theme: options.theme ?? 'dark', locale: options.locale ?? 'en' })

  const github: Identity = { provider: 'github', login: 'octocat', email: 'octocat@example.test', linkedAt: '2026-11-12T12:00:00.000Z' }
  const google: Identity = { provider: 'google', login: null, email: 'taylor.engineer@example.test', linkedAt: '2026-12-03T12:00:00.000Z' }
  const state = {
    identities: options.single ? [github] : [github, google],
    starts: [] as { method: string; authorization: string | undefined; provider: string; returnPath: string | null }[],
    deletes: [] as string[],
    lists: 0,
  }
  const enabled = options.enabled ?? ['github', 'google', 'gitlab']
  const now = new Date().toISOString()

  await page.route('**/api/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (!path.startsWith('/api/')) return route.fallback()
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

    if (path === '/api/workspaces') {
      return json({ success: true, workspaces: [
        { id: 'workspace-1', name: 'Atlas Platform', role: 'owner', plan: 'pro', billing_status: 'active', seat_limit: null, created_at: now, updated_at: now },
        { id: 'workspace-2', name: 'Design Systems', role: 'member', plan: 'pro', billing_status: 'active', seat_limit: null, created_at: now, updated_at: now }
      ] })
    }
    if (path === '/api/auth/config') {
      return json({ success: true, githubLogin: enabled.includes('github'), googleLogin: enabled.includes('google'), gitlabLogin: enabled.includes('gitlab') })
    }
    if (path === '/api/auth/identities' && request.method() === 'GET') {
      state.lists++
      const canUnlink = Object.fromEntries(state.identities.map(identity => [
        identity.provider, !options.single && state.identities.length > 1
      ]))
      return json({ success: true, identities: state.identities, canUnlink })
    }
    const start = path.match(/^\/api\/auth\/(github|google|gitlab)\/link\/start$/)
    if (start) {
      state.starts.push({ method: request.method(), authorization: request.headers()['authorization'], provider: start[1]!, returnPath: new URL(request.url()).searchParams.get('return') })
      if (options.startStatus) return json({ success: false, message: 'Not found.' }, options.startStatus)
      return json({ success: true, authorizeUrl })
    }
    if (path.startsWith('/api/auth/identities/') && request.method() === 'DELETE') {
      const provider = path.split('/').pop()!
      state.deletes.push(provider)
      if (options.refuseDelete) {
        return json({ success: false, code: 'LAST_SIGN_IN_METHOD', message: 'You cannot unlink your last sign-in method.' }, 409)
      }
      state.identities = state.identities.filter(identity => identity.provider !== provider)
      const canUnlink = Object.fromEntries(state.identities.map(identity => [identity.provider, !options.single && state.identities.length > 1]))
      return json({ success: true, identities: state.identities, canUnlink })
    }
    return json({ success: true, projects: [], members: [], invitations: [], events: [], scans: [], tokens: [], webhooks: [] })
  })
  await page.route('https://gitlab.com/oauth/authorize**', route =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>GitLab authorization</title><h1>GitLab authorization</h1>' })
  )
  return state
}

const settings = '/en/w/workspace-1/settings'
const cardOf = (page: Page) => page.getByTestId('connected-accounts')

async function openSettings(page: Page, path = settings) {
  await page.goto(path)
  await expect(cardOf(page)).toBeVisible({ timeout: 20_000 })
  await expect(cardOf(page).locator('.connected__row').first()).toBeVisible()
}

test.use({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', reducedMotion: 'reduce' })

async function snap(page: Page, name: string) {
  if (!shots) return
  await page.evaluate(() => document.fonts.ready)
  await cardOf(page).evaluate(element => {
    window.scrollTo(0, 0)
    for (let parent = element.parentElement; parent; parent = parent.parentElement) parent.scrollTop = 0
    if (element.getBoundingClientRect().bottom > window.innerHeight) {
      element.scrollIntoView({ block: 'center', behavior: 'instant' })
    }
  })
  await page.screenshot({ path: resolve(shots, name), animations: 'disabled' })
}

test('lists connected accounts and hides disabled providers', async ({ page }) => {
  await mockApi(page)
  await openSettings(page)
  const card = cardOf(page)
  await expect(card.locator('.connected__row')).toHaveCount(3)
  await expect(page.getByTestId('connected-github')).toContainText('octocat')
  await expect(page.getByTestId('connected-google')).toContainText('taylor.engineer@example.test')
  await expect(page.getByTestId('connected-gitlab')).toContainText('Not connected')
  await expect(page.getByTestId('connected-github').locator('time')).toHaveAttribute('datetime', '2026-11-12T12:00:00.000Z')
  await expect(card.locator('.connected__icon svg')).toHaveCount(3)

  await page.route('**/api/auth/config', route => route.fulfill({
    json: { success: true, githubLogin: true, googleLogin: false, gitlabLogin: false }
  }))
  await page.reload()
  await expect(card.locator('.connected__row')).toHaveCount(1)
  await expect(page.getByTestId('connected-google')).toHaveCount(0)
  await expect(page.getByTestId('connected-gitlab')).toHaveCount(0)
})

test('starts an authenticated link and navigates to the provider', async ({ page }) => {
  const state = await mockApi(page)
  await openSettings(page, '/en/w/workspace-2/settings?tab=account')
  await page.getByRole('button', { name: 'Link GitLab', exact: true }).click()
  await expect(page).toHaveURL(authorizeUrl)
  expect(state.starts).toEqual([{ method: 'GET', authorization: 'Bearer e2e-session', provider: 'gitlab', returnPath: '/en/w/workspace-2/settings?tab=account' }])
})

test('shows an inline error when the provider is no longer available', async ({ page }) => {
  await mockApi(page, { startStatus: 404 })
  await openSettings(page)
  await page.getByRole('button', { name: 'Link GitLab', exact: true }).click()
  await expect(page.getByTestId('connected-gitlab-error')).toHaveText(formatConnectedAccountMessage(en.unavailable, 'GitLab'))
  await expect(page).toHaveURL(new RegExp('/en/w/workspace-1/settings$'))
})

test('returns to the previous workspace, shows the linked banner and cleans the URL', async ({ page }) => {
  await mockApi(page)
  await openSettings(page, '/en/w/workspace-2/settings')
  await openSettings(page, '/dashboard/settings?linked=gitlab&tab=account#security')
  await expect(page.getByTestId('connected-success')).toHaveText('GitLab is now connected.')
  await expect(page).toHaveURL(/\/en\/w\/workspace-2\/settings\?tab=account#security$/)
  await page.reload()
  await expect(cardOf(page)).toBeVisible()
  await expect(page.getByTestId('connected-success')).toHaveCount(0)
})

test('confirms or cancels unlinking inline with the keyboard', async ({ page }) => {
  const state = await mockApi(page)
  await openSettings(page)
  const unlink = page.getByRole('button', { name: 'Unlink GitHub', exact: true })
  await unlink.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('connected-github-cancel')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(unlink).toBeFocused()
  expect(state.deletes).toEqual([])

  await page.keyboard.press('Enter')
  await page.keyboard.press('Tab')
  await expect(page.getByTestId('connected-github-confirm')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('connected-github')).toContainText('Not connected')
  expect(state.deletes).toEqual(['github'])
  await expect(page.getByRole('button', { name: 'Link GitHub', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Unlink Google', exact: true })).toBeDisabled()
  expect(state.lists).toBe(1)
})

test('prevents unlinking the last sign-in method', async ({ page }) => {
  const state = await mockApi(page, { single: true })
  await openSettings(page)
  const button = page.getByRole('button', { name: 'Unlink GitHub', exact: true })
  await expect(button).toBeDisabled()
  await expect(button).toHaveAccessibleDescription(en.lastMethod)
  expect(state.deletes).toEqual([])
})

test('shows a server refusal to unlink the last sign-in method', async ({ page }) => {
  const state = await mockApi(page, { refuseDelete: true })
  await openSettings(page)
  await page.getByRole('button', { name: 'Unlink Google', exact: true }).click()
  await page.getByTestId('connected-google-confirm').click()
  await expect(page.getByTestId('connected-error')).toHaveText(en.lastMethod)
  await expect(page.getByRole('button', { name: 'Unlink Google', exact: true })).toBeDisabled()
  expect(state.deletes).toEqual(['google'])
})

const errors = [
  ['github_link_session', 'link_session', 'GitHub'],
  ['google_account_conflict', 'account_conflict', 'Google'],
  ['gitlab_already_linked', 'already_linked', 'GitLab'],
  ['github_state', 'state', 'GitHub'],
  ['google_denied', 'denied', 'Google'],
  ['gitlab_exchange_failed', 'exchange_failed', 'GitLab'],
  ['github_profile_failed', 'profile_failed', 'GitHub'],
  ['google_failed', 'failed', 'Google'],
  ['unexpected', 'genericError', '']
] as const

test('shows callback errors and cleans each one from the URL', async ({ page }) => {
  await mockApi(page)
  for (const [error, key, provider] of errors) {
    await openSettings(page, `/dashboard/settings?error=${error}`)
    await expect(page.getByTestId('connected-error')).toHaveText(formatConnectedAccountMessage(en[key], provider))
    await expect(page).toHaveURL(/\/en\/w\/workspace-1\/settings$/)
  }
})

for (const locale of ['ur', 'hi'] as const) {
  test(`renders ${locale} with safe typography and responsive controls`, async ({ page }) => {
    await mockApi(page, { locale })
    await openSettings(page, `/dashboard/settings?linked=github`)
    const copy = connectedAccountMessages(locale)
    const card = cardOf(page)
    await expect(card.getByRole('heading', { name: copy.title, exact: true })).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ur' ? 'rtl' : 'ltr')
    const styles = await card.locator('h2, h3, p, button').evaluateAll(elements =>
      elements.map(element => {
        const style = getComputedStyle(element)
        return {
          spacing: style.letterSpacing,
          ratio: parseFloat(style.lineHeight) / parseFloat(style.fontSize),
          transform: style.textTransform
        }
      })
    )
    for (const style of styles) {
      expect(style.spacing === 'normal' || parseFloat(style.spacing) >= 0).toBe(true)
      expect(style.ratio).toBeGreaterThanOrEqual(1.8)
      expect(style.transform).toBe('none')
    }
    await expect(page.getByTestId('connected-github').locator('bdi').filter({ hasText: 'octocat' })).toHaveCount(1)
    await page.setViewportSize({ width: 390, height: 844 })
    const overflow = await card.evaluate(element => element.scrollWidth - element.clientWidth)
    expect(overflow).toBeLessThanOrEqual(1)
  })
}

test.describe('screenshots', () => {
  test.skip(!shots, 'Screenshot capture is enabled only by CONNECTED_ACCOUNTS_SHOTS')

  for (const [name, locale, theme] of [
    ['01-connected-accounts-dark.png', 'en', 'dark'],
    ['02-connected-accounts-light.png', 'en', 'light'],
    ['03-connected-accounts-urdu-rtl.png', 'ur', 'dark'],
    ['04-connected-accounts-hindi.png', 'hi', 'dark']
  ] as const) {
    test(name, async ({ page }) => {
      await mockApi(page, { locale, theme })
      await openSettings(page, '/dashboard/settings?linked=google')
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
      await expect(page.getByTestId('connected-success')).toBeVisible()
      await snap(page, name)
    })
  }

  test('unlink confirmation', async ({ page }) => {
    await mockApi(page)
    await openSettings(page)
    await page.getByTestId('connected-github-unlink').click()
    await expect(page.getByTestId('connected-github-confirmation')).toBeVisible()
    await snap(page, '05-unlink-confirm.png')
  })

  test('connection error', async ({ page }) => {
    await mockApi(page)
    await openSettings(page, '/dashboard/settings?error=google_account_conflict')
    await expect(page.getByTestId('connected-error')).toBeVisible()
    await snap(page, '06-connected-accounts-error.png')
  })
})

test.describe('zoomed controls screenshot', () => {
  test.skip(!shots, 'Screenshot capture is enabled only by CONNECTED_ACCOUNTS_SHOTS')
  test.use({ deviceScaleFactor: 2 })

  test('row controls', async ({ page }) => {
    await mockApi(page)
    await openSettings(page)
    await page.evaluate(() => document.fonts.ready)
    await cardOf(page).scrollIntoViewIfNeeded()
    const boxes = await cardOf(page).locator('.connected__actions').evaluateAll(elements =>
      elements.map(element => {
        const rect = element.getBoundingClientRect()
        return { x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom }
      })
    )
    const x = Math.max(0, Math.min(...boxes.map(box => box.x)) - 24)
    const y = Math.max(0, Math.min(...boxes.map(box => box.y)) - 24)
    const right = Math.min(1440, Math.max(...boxes.map(box => box.right)) + 24)
    const bottom = Math.min(900, Math.max(...boxes.map(box => box.bottom)) + 24)
    await page.screenshot({
      path: resolve(shots!, '07-row-controls-crop.png'),
      clip: { x, y, width: right - x, height: bottom - y },
      animations: 'disabled'
    })
  })
})
