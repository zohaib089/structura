import { expect, test, type Page } from '@playwright/test'
import { changeScopeFixture } from '../support/change-scope-fixture'

async function sideways(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
}

/** True when a nav row's children spill past the nav itself. */
async function navOverflows(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const nav = document.querySelector('.landing-nav') as HTMLElement | null
    if (!nav) return true
    const box = nav.getBoundingClientRect()
    return [...nav.querySelectorAll<HTMLElement>('a, button, select')].some((el) => {
      const r = el.getBoundingClientRect()
      if (r.width === 0 || r.height === 0) return false
      return r.right > box.right + 1 || r.left < box.left - 1 || r.height > 48
    })
  })
}

for (const locale of ['en', 'fr', 'pt', 'ur']) {
  test(`pricing page and landing nav fit without overflow in ${locale}`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto('/' + locale + '/pricing')
    await expect(page.getByTestId('pricing-page')).toBeVisible()
    await expect(page.getByTestId('tier-pro')).toBeVisible()
    expect(await sideways(page)).toBeLessThanOrEqual(0)
    expect(await navOverflows(page)).toBe(false)
    await page.goto('/' + locale)
    await page.waitForLoadState('networkidle')
    for (const width of [960, 1024, 1120, 1200, 1279, 1280, 1366, 1440, 1600, 1700, 1800, 1920]) {
      await page.setViewportSize({ width, height: 900 })
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      if (width >= 1200) await expect(page.getByTestId('nav-pricing')).toBeVisible()
      await expect(page.getByTestId('nav-try-scan')).toBeVisible()
      await expect(page.getByTestId('nav-login')).toBeVisible()
      expect(await navOverflows(page), locale + ' ' + width).toBe(false)
      expect(await sideways(page), locale + ' ' + width).toBeLessThanOrEqual(0)
    }
  })
}

test('landing nav: Try the scan opens /scan and Log in opens the login page', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/fr')
  const nav = page.locator('.landing-nav')
  await expect(nav.getByText('GitHub')).toHaveCount(0)
  await expect(page.getByTestId('nav-try-scan')).toHaveAttribute('href', '/fr/scan')
  await expect(page.getByTestId('nav-login')).toHaveAttribute('href', '/fr/auth/login')
  await page.getByTestId('nav-login').click()
  await expect(page).toHaveURL(/\/fr\/auth\/login$/)
})

test('billing toggle switches Pro between annual and monthly', async ({ page }) => {
  await page.goto('/en/pricing')
  const pro = page.getByTestId('tier-pro').getByTestId('tier-price')
  await expect(pro).toContainText('$12')
  await page.getByTestId('billing-monthly').click()
  await expect(pro).toContainText('$15')
  await page.getByTestId('pricing-start-free').click()
  await expect(page).toHaveURL(/\/en\/scan$/)
})

test('landing footer links to pricing', async ({ page }) => {
  await page.goto('/en')
  await page.getByTestId('footer-pricing').click()
  await expect(page).toHaveURL(/\/en\/pricing$/)
})

test('a Free workspace sees change scope as a Pro teaser', async ({ page }) => {
  const now = new Date().toISOString()
  const scan = {
    id: 'scan-new', workspaceId: 'workspace-1', requestedBy: 'user-1', source: 'git', url: 'https://github.com/acme/app', branch: 'main',
    status: 'succeeded', step: null, errorMessage: null, createdAt: now, updatedAt: now, startedAt: now, finishedAt: now, projectId: 'default'
  }
  await page.addInitScript(() => {
    localStorage.setItem(
      'structura-auth-session-v2',
      JSON.stringify({
        token: 'e2e',
        expiresAt: new Date(Date.now() + 3600e3).toISOString(),
        user: { id: 'user-1', fullName: 'Taylor Engineer', email: 't@example.test', company: 'Example', accountType: 'individual', verified: true, createdAt: new Date().toISOString() }
      })
    )
  })
  await page.route('**/api/**', (route) => {
    const url = new URL(route.request().url())
    if (!url.pathname.startsWith('/api/')) return route.fallback()
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    if (url.pathname.endsWith('/report')) {
      return json({ success: true, report: { schemaVersion: '1.3.0', generatedAt: now, analysers: {}, history: null, findings: [], improvements: [], changeScope: changeScopeFixture } })
    }
    if (url.pathname.endsWith('/scans')) return json({ success: true, scans: [scan] })
    if (url.pathname.endsWith('/workspaces')) {
      // No plan field yet: the dashboard treats the workspace as Free.
      return json({ success: true, workspaces: [{ id: 'workspace-1', name: 'Atlasmith', role: 'owner', created_at: now, updated_at: now }] })
    }
    if (url.pathname.endsWith('/projects')) {
      return json({ success: true, projects: [{ id: 'default', name: 'Atlasmith', description: '', created_at: now, updated_at: now }] })
    }
    return json({ success: true })
  })
  await page.goto('/en/w/workspace-1/projects/default/scans/scan-new')
  const locked = page.getByTestId('change-scope-locked')
  await expect(locked).toBeVisible()
  await expect(locked.getByTestId('pro-badge')).toBeVisible()
  await expect(page.getByTestId('change-scope')).toHaveCount(0)
  await locked.getByTestId('pro-upgrade-link').click()
  await expect(page).toHaveURL(/\/en\/pricing$/)
})
