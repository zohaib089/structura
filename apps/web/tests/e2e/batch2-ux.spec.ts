import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

const SHOTS_DIR = process.env.BATCH2_UX_SHOTS ? resolve(process.env.BATCH2_UX_SHOTS) : null
if (SHOTS_DIR) mkdirSync(SHOTS_DIR, { recursive: true })

async function saveShot(page: Page, name: string, options?: { fullPage?: boolean; clip?: { x: number; y: number; width: number; height: number } }) {
  if (!SHOTS_DIR) return
  await page.screenshot({ path: resolve(SHOTS_DIR, name), ...options })
}

test.describe('Batch 2: Theme unification, landing below-hero, pricing contrast, auth errors, and graph UX', () => {
  test.use({ viewport: { width: 1280, height: 800 } })

  test('below-hero landing sections render balanced 3-column grids in light, dark, and Urdu RTL', async ({ page }) => {
    // Dark mode
    await page.addInitScript(() => {
      localStorage.setItem('atlasmith-theme', 'dark')
    })
    await page.goto('/en')
    await expect(page.locator('#how')).toBeVisible()
    await expect(page.locator('#product')).toBeVisible()

    const howColsDark = await page.locator('#how .how__steps').evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length)
    const connColsDark = await page.locator('[data-testid="landing-connections-grid"]').evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length)
    expect(howColsDark).toBe(3)
    expect(connColsDark).toBe(3)

    // Scroll to below-hero section ("Three steps..." + "Every connection is labelled") and capture dark shot
    await page.locator('#how').scrollIntoViewIfNeeded()
    await page.waitForTimeout(250)
    await saveShot(page, 'landing-below-hero-dark.png')

    // Switch to light mode via theme toggle
    await page.locator('header button[aria-label*="theme" i], header [data-testid="theme-toggle"]').first().click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    await page.locator('#product').scrollIntoViewIfNeeded()
    await page.waitForTimeout(250)
    await saveShot(page, 'landing-below-hero-light.png')

    // Urdu RTL check: code blocks remain dir="ltr" and no horizontal page overflow
    await page.goto('/ur')
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
    const rtlCodes = page.locator('[data-testid="landing-connections-grid"] code')
    await expect(rtlCodes).toHaveCount(3)
    for (let i = 0; i < 3; i += 1) {
      await expect(rtlCodes.nth(i)).toHaveAttribute('dir', 'ltr')
    }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2)
    expect(overflow).toBe(false)
  })

  test('visiting /scan and /viewer does NOT leak dark mode onto / or /pricing', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('atlasmith-theme', 'light')
    })
    await page.goto('/en')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')

    await page.goto('/en/scan')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')

    await page.goto('/en/viewer')
    await expect(page.locator('.viewer')).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')

    // Navigate back to / and /pricing — light theme must still hold!
    await page.goto('/en')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')

    await page.goto('/en/pricing')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  })

  test('/pricing dark mode has crisp readable contrast on tier cards and feature lists', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('atlasmith-theme', 'dark')
    })
    await page.goto('/en/pricing')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await expect(page.getByTestId('pricing-page')).toBeVisible()

    const featureColor = await page.locator('.tier__feature').first().evaluate((el) => getComputedStyle(el).color)
    // Crisp near-white text on dark card (#f3f5f8 -> rgb(243, 245, 248))
    expect(featureColor).toBe('rgb(243, 245, 248)')

    await page.locator('.pricing__tiers').scrollIntoViewIfNeeded()
    await page.waitForTimeout(200)
    await saveShot(page, 'pricing-dark.png')
  })

  test('/auth/login dark mode card matches theme and shows styled validation error banner on empty submit', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('atlasmith-theme', 'dark')
    })
    await page.route('**/api/auth/login', async (route) => {
      const body = route.request().postDataJSON() as { email?: string } | null
      if (!body?.email?.trim()) {
        return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ success: false, message: 'Email is required.' }) })
      }
      return route.fallback()
    })
    await page.goto('/en/auth/login')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

    // Form card must NOT be a stark white box in dark mode
    const cardBg = await page.locator('.form-panel__inner').evaluate((el) => getComputedStyle(el).backgroundColor)
    expect(cardBg).not.toBe('rgb(255, 255, 255)')

    // Submit empty form -> polished inline error banner with icon and role="alert"
    await page.locator('form.auth-form button[type="submit"]').click()
    const errorBanner = page.getByTestId('auth-form-error')
    await expect(errorBanner).toBeVisible()
    await expect(errorBanner).toHaveAttribute('role', 'alert')
    await expect(errorBanner.locator('svg.alert__icon')).toBeVisible()

    await saveShot(page, 'auth-login-dark-error.png')
  })

  test('graph viewer default view, frosted floating toolbar, and left/right panel mutual exclusion on 1280px', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('atlasmith-theme', 'dark')
    })
    await page.goto('/en/viewer')
    await expect(page.locator('.viewer')).toBeVisible()
    await expect(page.locator('.canvas[data-ready="true"]')).toBeVisible({ timeout: 15000 })
    await page.waitForTimeout(350)

    // Floating toolbar & zoom pad have backdrop-filter blur and elevation shadow
    const barStyles = await page.locator('.floating-bar').evaluate((el) => {
      const s = getComputedStyle(el)
      return { backdropFilter: s.backdropFilter || (s as unknown as { webkitBackdropFilter?: string }).webkitBackdropFilter || '', boxShadow: s.boxShadow }
    })
    expect(barStyles.backdropFilter).toContain('blur')
    expect(barStyles.boxShadow).not.toBe('none')

    const zoomStyles = await page.locator('.vue-flow__panel.zoom').evaluate((el) => {
      const s = getComputedStyle(el)
      return { backdropFilter: s.backdropFilter || (s as unknown as { webkitBackdropFilter?: string }).webkitBackdropFilter || '', boxShadow: s.boxShadow }
    })
    expect(zoomStyles.backdropFilter).toContain('blur')
    expect(zoomStyles.boxShadow).not.toBe('none')

    // Capture default graph view
    await saveShot(page, 'graph-default.png')

    // Capture zoomed crop of floating toolbar
    const barBox = await page.locator('.floating-bar').boundingBox()
    if (barBox) {
      await saveShot(page, 'graph-toolbar-zoom.png', {
        clip: {
          x: Math.max(0, Math.floor(barBox.x - 16)),
          y: Math.max(0, Math.floor(barBox.y - 12)),
          width: Math.min(1280, Math.ceil(barBox.width + 32)),
          height: Math.min(800, Math.ceil(barBox.height + 24))
        }
      })
    }

    // Panel mutual exclusion on 1280px viewport:
    // 1. Open left filter rail
    await page.getByTestId('graph-filter-toggle').click()
    await expect(page.locator('aside.rail')).toHaveClass(/is-open/)

    // 2. Open right Details inspector -> left rail MUST auto-collapse so canvas is never squeezed
    await page.locator('header .drawer-toggle').nth(1).click()
    await expect(page.locator('aside.inspector')).toHaveClass(/is-open/)
    await expect(page.locator('aside.rail')).not.toHaveClass(/is-open/)

    // 3. Re-open left filter rail -> right inspector MUST auto-collapse
    await page.getByTestId('graph-filter-toggle').click()
    await expect(page.locator('aside.rail')).toHaveClass(/is-open/)
    await expect(page.locator('aside.inspector')).not.toHaveClass(/is-open/)

    await page.waitForTimeout(250)
    await saveShot(page, 'graph-panels-interaction.png')
  })
})
