import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

const CAPTURE_SHOTS = process.env.REDESIGN_PR1_SHOTS === '1'
const SHOTS_DIR = process.env.REDESIGN_PR1_SHOTS_DIR || 'test-results/redesign-pr1'

async function maybeShot(page: Page, filename: string, opts?: { fullPage?: boolean }) {
  if (!CAPTURE_SHOTS) return
  mkdirSync(SHOTS_DIR, { recursive: true })
  await page.screenshot({ path: join(SHOTS_DIR, filename), fullPage: opts?.fullPage ?? false })
}

test.use({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' })

test('unauthenticated /w/* redirects to /:locale/auth?redirect=... and authenticated /auth redirects safely', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('atlasmith-theme', 'dark')
    localStorage.setItem('atlasmith-locale', 'en')
  })

  await page.goto('/w/workspace-1/scans?view=all')
  await expect(page).toHaveURL(/\/en\/auth\?redirect=/)
  expect(new URL(page.url()).searchParams.get('redirect')).toBe('/en/w/workspace-1/scans?view=all')
  await expect(page.getByTestId('auth-split-shell')).toBeVisible()

  // Seed authenticated session and verify safe ?redirect= vs rejected open redirect
  await page.evaluate(() => {
    localStorage.setItem('structura-auth-session-v2', JSON.stringify({
      token: 'e2e-session',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      user: {
        id: 'user-1',
        fullName: 'Taylor Engineer',
        email: 'taylor@example.test',
        company: 'Example',
        accountType: 'individual',
        verified: true,
        createdAt: new Date().toISOString()
      }
    }))
  })
  await page.route('**/api/workspaces', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      success: true,
      workspaces: [{
        id: 'workspace-1',
        name: 'Platform team',
        role: 'owner',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      }]
    })
  }))
  await page.route('**/api/workspaces/workspace-1/**', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ success: true, projects: [], scans: [], members: [], events: [] })
  }))

  await page.goto('/en/auth?redirect=%2Fen%2Fw%2Fworkspace-1%2Fscans')
  await expect(page).toHaveURL(/\/en\/w\/workspace-1\/scans$/)

  await page.goto('/en/auth?redirect=https%3A%2F%2Fevil.example%2Fphish')
  await expect(page).toHaveURL(/\/en\/w\/workspace-1$/)
})

test('unknown routes render the branded 404 Not Found fallback with recovery actions', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('atlasmith-theme', 'dark')
  })
  await page.goto('/en/this-route-does-not-exist')

  await expect(page.getByTestId('not-found-view')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'This route is off the map.' })).toBeVisible()
  await expect(page.getByTestId('not-found-home')).toHaveAttribute('href', '/en')
  await expect(page.getByTestId('not-found-viewer')).toHaveAttribute('href', '/en/viewer')

  await maybeShot(page, 'not-found-fallback-dark.png')
})

test('redesigned full-width below-hero landing renders loop, showcase, Copy fix, privacy, and pricing', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('atlasmith-theme', 'dark')
  })
  await page.goto('/en')

  const belowHero = page.getByTestId('landing-below-hero')
  await expect(belowHero).toBeVisible()
  await belowHero.evaluate((el) => el.scrollIntoView({ block: 'start' }))
  await page.waitForTimeout(350)

  await expect(belowHero.getByText('Drop a folder, zip, or repo')).toBeVisible()
  await expect(belowHero.getByText('See the Nucleus map')).toBeVisible()
  await expect(belowHero.getByText('Your store and cart-api depend on each other')).toBeVisible()
  await expect(belowHero.getByText('Your code never leaves your machine.')).toBeVisible()
  await expect(page.getByTestId('below-hero-try-viewer')).toHaveAttribute('href', '/en/viewer')
  await expect(page.getByTestId('below-hero-see-pricing')).toHaveAttribute('href', '/en/pricing')

  await maybeShot(page, 'landing-below-hero-dark.png')

  await page.getByTestId('landing-copy-fix').click()
  await expect(page.getByTestId('landing-copy-fix')).toContainText('Copied')
  await page.getByTestId('landing-show-on-map').click()
  await expect(page.getByTestId('showcase-map')).toHaveClass(/bh-map--pulsed/)
})

test('redesigned split-screen auth UI renders in English dark mode and Urdu RTL without fake OAuth buttons', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('atlasmith-theme', 'dark')
  })

  await page.goto('/en/auth')
  await expect(page.getByTestId('auth-split-shell')).toBeVisible()
  await expect(page.getByText('Local-first, zero code upload')).toBeVisible()
  await expect(page.getByTestId('auth-try-viewer-pill')).toHaveAttribute('href', '/en/viewer')
  await expect(page.getByRole('button', { name: /Continue with GitHub/i })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Continue with Google/i })).toHaveCount(0)
  await page.waitForTimeout(300)
  await maybeShot(page, 'auth-dark.png')

  await page.goto('/ur/auth')
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await expect(page.getByTestId('auth-split-shell')).toBeVisible()
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  )
  expect(overflow).toBeLessThanOrEqual(0)
  await page.waitForTimeout(300)
  await maybeShot(page, 'auth-urdu-rtl.png')
})
