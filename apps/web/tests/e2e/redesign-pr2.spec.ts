import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

const SHOTS_DIR = process.env.REDESIGN_PR2_SHOTS ? resolve(process.env.REDESIGN_PR2_SHOTS) : null
if (SHOTS_DIR) mkdirSync(SHOTS_DIR, { recursive: true })

async function snap(page: Page, name: string) {
  if (!SHOTS_DIR) return
  await page.screenshot({ path: resolve(SHOTS_DIR, name), fullPage: false })
}

const WS_ID = 'ws-redesign-pr2'
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString()

async function mockDashboard(page: Page, opts: { locale?: string; plan?: 'free' | 'pro' } = {}) {
  const now = new Date().toISOString()
  await page.addInitScript(() => {
    localStorage.setItem(
      'structura-auth-session-v2',
      JSON.stringify({
        token: 'e2e-pr2',
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        user: {
          id: 'user-1',
          fullName: 'Zohaib',
          email: 'zohaib@atlasmith.dev',
          company: 'Atlasmith',
          accountType: 'individual',
          verified: true,
          createdAt: new Date().toISOString()
        }
      })
    )
    localStorage.setItem('theme', 'dark')
  })

  await page.route('**/api/**', route => {
    const url = new URL(route.request().url())
    const path = url.pathname
    if (!path.startsWith('/api/')) return route.fallback()
    const method = route.request().method()
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

    if (path === '/api/workspaces') {
      return json({
        success: true,
        workspaces: [
          {
            id: WS_ID,
            name: 'Acme workspace',
            role: 'owner',
            plan: opts.plan ?? 'free',
            billing_status: null,
            seat_limit: null,
            created_at: now,
            updated_at: now
          },
          {
            id: 'ws-2',
            name: 'Platform team',
            role: 'admin',
            plan: 'pro',
            billing_status: 'active',
            seat_limit: 5,
            created_at: now,
            updated_at: now
          }
        ]
      })
    }

    if (path === `/api/workspaces/${WS_ID}/projects`) {
      return json({
        success: true,
        projects: [
          {
            id: 'proj-shop',
            workspace_id: WS_ID,
            name: 'shop-web',
            description: 'Storefront web application',
            created_at: hoursAgo(72),
            updated_at: hoursAgo(2)
          },
          {
            id: 'proj-pay',
            workspace_id: WS_ID,
            name: 'payments-api',
            description: 'Billing and checkout service',
            created_at: hoursAgo(96),
            updated_at: hoursAgo(24)
          },
          {
            id: 'proj-ds',
            workspace_id: WS_ID,
            name: 'design-system',
            description: 'Shared UI component library',
            created_at: hoursAgo(120),
            updated_at: hoursAgo(72)
          }
        ]
      })
    }

    if (path === `/api/workspaces/${WS_ID}/scans` && method === 'GET') {
      return json({
        success: true,
        scans: [
          {
            id: 'scan-shop-1',
            workspaceId: WS_ID,
            projectId: 'proj-shop',
            requestedBy: 'user-1',
            source: 'git',
            url: 'https://github.com/acme/shop-web.git',
            branch: 'main',
            status: 'failed',
            step: null,
            errorMessage: 'Found 3 rule breaks and 1 circular link since the last scan',
            createdAt: hoursAgo(2),
            updatedAt: hoursAgo(2),
            startedAt: hoursAgo(2),
            finishedAt: hoursAgo(2)
          },
          {
            id: 'scan-pay-1',
            workspaceId: WS_ID,
            projectId: 'proj-pay',
            requestedBy: 'user-1',
            source: 'git',
            url: 'https://github.com/acme/payments-api.git',
            branch: 'main',
            status: 'succeeded',
            step: null,
            errorMessage: null,
            createdAt: hoursAgo(24),
            updatedAt: hoursAgo(24),
            startedAt: hoursAgo(24),
            finishedAt: hoursAgo(24)
          },
          {
            id: 'scan-ds-1',
            workspaceId: WS_ID,
            projectId: 'proj-ds',
            requestedBy: 'user-1',
            source: 'upload',
            url: null,
            branch: null,
            status: 'succeeded',
            step: null,
            errorMessage: null,
            createdAt: hoursAgo(72),
            updatedAt: hoursAgo(72),
            startedAt: hoursAgo(72),
            finishedAt: hoursAgo(72)
          }
        ]
      })
    }

    if (path.startsWith(`/api/workspaces/${WS_ID}/scans/`) && method === 'DELETE') {
      return json({ success: true })
    }

    return json({ success: true, members: [], invitations: [], events: [], scans: [], projects: [] })
  })
}

test.use({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', reducedMotion: 'reduce' })

test('renders full-width 56px top bar, workspace menu, avatar menu, drop zone, project cards, and recent scans', async ({ page }) => {
  await mockDashboard(page)
  await page.goto(`/en/w/${WS_ID}`)

  const topbar = page.getByTestId('dashboard-topbar')
  await expect(topbar).toBeVisible()
  const topbarBox = await topbar.boundingBox()
  expect(topbarBox).not.toBeNull()
  const sidebarBox = (await page.getByTestId('dashboard-sidebar').boundingBox())!
  expect(topbarBox!.width + sidebarBox.width).toBeGreaterThanOrEqual(1430)
  expect(topbarBox!.height).toBeLessThanOrEqual(60)

  await expect(page.getByTestId('nav-projects')).toBeVisible()
  await expect(page.getByTestId('nav-scans')).toBeVisible()
  await expect(page.getByTestId('nav-rules')).toBeVisible()

  await expect(page.getByTestId('scan-drop-zone')).toBeVisible()
  await expect(page.getByTestId('project-card')).toHaveCount(3)
  await expect(page.getByTestId('recent-scan-row')).toHaveCount(3)

  await snap(page, 'dashboard-home-dark.png')

  // Quick search live-filters projects
  await page.getByTestId('topbar-search').fill('payments')
  await expect(page.getByTestId('project-card')).toHaveCount(1)
  await page.getByTestId('topbar-search').fill('')
  await expect(page.getByTestId('project-card')).toHaveCount(3)

  // Workspace switcher menu exposes Members, Activity, Settings, Plan & billing
  await page.getByTestId('workspace-menu-trigger').click()
  await expect(page.getByTestId('workspace-menu-panel')).toBeVisible()
  await expect(page.getByTestId('nav-members')).toBeVisible()
  await expect(page.getByTestId('nav-activity')).toBeVisible()
  await expect(page.getByTestId('nav-settings')).toBeVisible()
  await expect(page.getByTestId('nav-billing')).toBeVisible()

  await snap(page, 'dashboard-workspace-menu-dark.png')

  // Close workspace dropdown before clicking sidebar Rules link
  await page.keyboard.press('Escape')
  await page.getByTestId('nav-rules').click()
  await expect(page.getByTestId('workspace-rules-page')).toBeVisible()

  // Avatar menu exposes theme toggle, 10 locales, and logout
  await page.getByTestId('avatar-menu-trigger').click()
  await expect(page.getByTestId('avatar-menu-panel')).toBeVisible()
  await expect(page.getByTestId('avatar-theme-toggle')).toBeVisible()
  await expect(page.getByTestId('avatar-locale-select').locator('option')).toHaveCount(10)
  await expect(page.getByTestId('avatar-logout')).toBeVisible()
})

test('Urdu RTL dashboard and auth pages have zero letter-spacing and clean non-overlapping typography', async ({ page }) => {
  await mockDashboard(page)
  await page.goto(`/ur/w/${WS_ID}`)
  await expect(page.getByTestId('projects-home')).toBeVisible()

  const htmlAttrs = await page.evaluate(() => ({
    lang: document.documentElement.lang,
    dir: document.documentElement.dir
  }))
  expect(htmlAttrs).toEqual({ lang: 'ur', dir: 'rtl' })

  const headingTracking = await page.getByTestId('dashboard-greeting').evaluate(el => {
    const cs = getComputedStyle(el)
    return { letterSpacing: cs.letterSpacing, lineHeight: parseFloat(cs.lineHeight), fontSize: parseFloat(cs.fontSize) }
  })
  expect(headingTracking.letterSpacing === 'normal' || headingTracking.letterSpacing === '0px').toBe(true)
  expect(headingTracking.lineHeight / headingTracking.fontSize).toBeGreaterThanOrEqual(1.45)

  await snap(page, 'dashboard-home-urdu-rtl.png')

})

test('Urdu RTL auth page has zero letter-spacing and clean non-overlapping typography', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('theme', 'dark'))
  await page.goto('/ur/auth/login')
  await expect(page.getByTestId('auth-split-shell')).toBeVisible()
  const authTracking = await page.locator('h1').first().evaluate(el => {
    const cs = getComputedStyle(el)
    return { letterSpacing: cs.letterSpacing, lineHeight: parseFloat(cs.lineHeight), fontSize: parseFloat(cs.fontSize) }
  })
  expect(authTracking.letterSpacing === 'normal' || authTracking.letterSpacing === '0px').toBe(true)
  expect(authTracking.lineHeight / authTracking.fontSize).toBeGreaterThanOrEqual(1.4)

  await snap(page, 'auth-urdu-rtl-fixed.png')
})

test('Hindi dashboard renders with zero letter-spacing and generous line-height', async ({ page }) => {
  await mockDashboard(page)
  await page.goto(`/hi/w/${WS_ID}`)
  await expect(page.getByTestId('projects-home')).toBeVisible()

  const lang = await page.evaluate(() => document.documentElement.lang)
  expect(lang).toBe('hi')

  const headingTracking = await page.getByTestId('dashboard-greeting').evaluate(el => {
    const cs = getComputedStyle(el)
    return { letterSpacing: cs.letterSpacing, lineHeight: parseFloat(cs.lineHeight), fontSize: parseFloat(cs.fontSize) }
  })
  expect(headingTracking.letterSpacing === 'normal' || headingTracking.letterSpacing === '0px').toBe(true)
  expect(headingTracking.lineHeight / headingTracking.fontSize).toBeGreaterThanOrEqual(1.35)

  await snap(page, 'dashboard-home-hindi.png')
})
