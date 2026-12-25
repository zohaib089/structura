import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'

const shots = process.env.AUTH_DASH_SHOTS

type Box = { x: number; y: number; width: number; height: number }
async function box(locator: Locator): Promise<Box> {
  const b = await locator.boundingBox()
  expect(b).not.toBeNull()
  return b as Box
}

async function snap(page: Page, name: string, clip?: Box) {
  if (!shots) return
  mkdirSync(resolve(shots, 'crops'), { recursive: true })
  await page.screenshot({
    path: resolve(shots, clip ? 'crops' : '.', name + '.png'),
    ...(clip ? { clip } : {})
  })
}

const WS_ID = '7f2d2a1a-bb30-4658-a059-f2bc85b99ae5'

async function seedAuthedDashboard(page: Page, railCollapsed: boolean) {
  const now = new Date().toISOString()
  await page.addInitScript((rail: boolean) => {
    localStorage.setItem('structura-auth-session-v2', JSON.stringify({
      token: 'e2e',
      expiresAt: new Date(Date.now() + 3600e3).toISOString(),
      user: {
        id: 'user-1',
        fullName: 'Zohaib',
        email: 'zohaib@example.test',
        company: 'Atlasmith',
        accountType: 'individual',
        verified: true,
        createdAt: new Date().toISOString()
      }
    }))
    if (localStorage.getItem('atlasmith.shell.sidebarRail') === null) localStorage.setItem('atlasmith.shell.sidebarRail', rail ? '1' : '0')
  }, railCollapsed)

  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    if (!path.startsWith('/api/')) return route.fallback()
    const json = (body: unknown) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) })
    if (path === '/api/workspaces') {
      return json({
        success: true,
        workspaces: [{
          id: WS_ID,
          name: 'Structura Workspace',
          role: 'owner',
          plan: 'free',
          billing_status: null,
          seat_limit: null,
          created_at: now,
          updated_at: now
        }]
      })
    }
    if (path.endsWith('/projects')) {
      return json({
        success: true,
        projects: [
          { id: 'proj-1', workspace_id: WS_ID, name: 'test', description: 'Primary Atlasmith workspace repository', created_at: now, updated_at: now },
          { id: 'proj-2', workspace_id: WS_ID, name: 'atlasmith-web', description: 'Frontend graph viewer and dashboard', created_at: now, updated_at: now }
        ]
      })
    }
    if (path.endsWith('/scans')) {
      return json({
        success: true,
        scans: [
          { id: 'scan-1', workspaceId: WS_ID, status: 'completed', sourceType: 'github', repositoryUrl: 'https://github.com/zohaib089/structura', createdAt: now }
        ]
      })
    }
    return json({ success: true, projects: [], members: [], invitations: [], events: [], scans: [] })
  })
}

test.use({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', reducedMotion: 'reduce' })

test('auth navbar drops Launch app and ?plan=enterprise, matching the decluttered nav', async ({ page }) => {
  await page.goto('/en/auth/login')
  const nav = page.getByRole('banner')
  await expect(nav).toBeVisible()
  await expect(nav.getByTestId('auth-nav-try-scan')).toHaveAttribute('href', '/en/scan')
  await expect(nav.getByTestId('auth-nav-login')).toHaveAttribute('href', '/en/auth/login')
  await expect(nav.getByRole('link', { name: 'Launch app' })).toHaveCount(0)
  await expect(nav.locator('a[href*="plan=enterprise"]')).toHaveCount(0)

  await snap(page, 'auth-login-desktop')
  const navBox = await box(nav)
  await snap(page, 'auth-login-navbar', { x: 0, y: 0, width: 1440, height: Math.ceil(navBox.height) + 12 })
})

test('dashboard fills full viewport width with 56px top bar and mobile-to-desktop resize', async ({ page }) => {
  await seedAuthedDashboard(page, false)
  await page.goto(`/en/w/${WS_ID}`)
  await expect(page.getByTestId('projects-home')).toBeVisible()

  const topbar = await box(page.getByTestId('dashboard-topbar'))
  const main = await box(page.locator('.dash-shell__main'))
  const home = await box(page.getByTestId('projects-home'))
  const sidebarBox = await box(page.getByTestId('dashboard-sidebar'))
  expect(topbar.width + sidebarBox.width).toBeGreaterThanOrEqual(1430)
  expect(topbar.height).toBeLessThanOrEqual(60)
  expect(main.width + sidebarBox.width).toBeGreaterThanOrEqual(1430)
  expect(home.width).toBeGreaterThan(1050)

  await snap(page, 'dashboard-expanded-desktop')

  await page.setViewportSize({ width: 800, height: 900 })
  await page.getByTestId('shell-menu-button').click()
  await expect(page.getByTestId('mobile-nav-drawer')).toBeVisible()
  await page.setViewportSize({ width: 1440, height: 900 })
  const mainAfterResize = await box(page.locator('.dash-shell__main'))
  const sidebarAfterResize = await box(page.getByTestId('dashboard-sidebar'))
  expect(mainAfterResize.width + sidebarAfterResize.width).toBeGreaterThanOrEqual(1430)
})
