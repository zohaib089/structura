import { expect, test, type Page } from '@playwright/test'

type Role = 'owner' | 'admin' | 'member'

interface Options {
  signedIn?: boolean
  configured?: boolean
  plan?: 'free' | 'pro' | 'team'
  role?: Role
  hasCustomer?: boolean
  status?: string | null
  workspaces?: number
  /** Public GET /api/billing/config: configured flag; defaults to `configured`. */
  publicConfigured?: boolean
}

interface Calls {
  checkout: Array<Record<string, unknown>>
  portal: Array<Record<string, unknown>>
  planReads: number
  workspaceReads: number
  /** Plan returned by GET /api/workspaces; tests flip it to simulate a Stripe webhook landing. */
  workspacePlan: 'free' | 'pro' | 'team'
}

async function setup(page: Page, o: Options = {}): Promise<Calls> {
  const calls: Calls = { checkout: [], portal: [], planReads: 0, workspaceReads: 0, workspacePlan: o.plan ?? 'free' }
  if (o.signedIn !== false) {
    await page.addInitScript(() => {
      localStorage.setItem(
        'structura-auth-session-v2',
        JSON.stringify({
          token: 'e2e',
          expiresAt: new Date(Date.now() + 3600e3).toISOString(),
          user: { id: 'user-1', fullName: 'Taylor Engineer', email: 't@example.test', company: 'Example', accountType: 'individual', verified: true, createdAt: new Date().toISOString() }
        })
      )
      ;(window as unknown as { __billingUrls: string[] }).__billingUrls = []
      ;(window as unknown as { __atlasmithBillingNavigate: (u: string) => void }).__atlasmithBillingNavigate = (u) => {
        ;(window as unknown as { __billingUrls: string[] }).__billingUrls.push(u)
      }
    })
  }
  const now = new Date().toISOString()
  const count = o.workspaces ?? 1
  const workspaces = () => Array.from({ length: count }, (_, i) => ({
    id: 'workspace-' + (i + 1),
    name: i === 0 ? 'Atlasmith' : 'Second workspace',
    role: o.role ?? 'owner',
    plan: calls.workspacePlan,
    billing_status: calls.workspacePlan === 'free' ? null : 'active',
    seat_limit: calls.workspacePlan === 'team' ? 3 : null,
    created_at: now,
    updated_at: now
  }))
  await page.route('**/api/**', (route) => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    if (!path.startsWith('/api/')) return route.fallback()
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (path === '/api/workspaces') {
      calls.workspaceReads++
      return json({ success: true, workspaces: workspaces() })
    }
    if (path === '/api/billing/config') {
      const live = o.publicConfigured ?? o.configured ?? false
      const prices = { monthly: live, annual: live }
      return json({
        success: true,
        configured: live,
        plans: {
          free: { limits: {}, features: {}, prices: { monthly: false, annual: false } },
          pro: { limits: {}, features: {}, prices },
          team: { limits: {}, features: {}, prices }
        }
      })
    }
    if (/\/plan$/.test(path)) {
      calls.planReads++
      const plan = o.plan ?? 'free'
      return json({
        success: true,
        plan,
        limits: { serverScans: plan !== 'free', monthlyServerScans: plan === 'free' ? 0 : 100, monthlyServerScansPerSeat: null, savedBrowserScans: 3 },
        serverScansThisMonth: 12,
        savedBrowserScans: 1,
        usage: { month: '2026-12', serverScans: plan === 'free' ? 0 : 12, savedBrowserScans: 1, seats: 3 },
        features: {},
        billing: {
          configured: o.configured ?? true,
          status: o.status === undefined ? (plan === 'free' ? null : 'active') : o.status,
          interval: plan === 'free' ? null : 'month',
          seatLimit: plan === 'team' ? 3 : null,
          currentPeriodEnd: plan === 'free' ? null : '2027-01-15T12:00:00.000Z',
          hasCustomer: o.hasCustomer ?? plan !== 'free'
        }
      })
    }
    if (path.endsWith('/billing/checkout')) {
      calls.checkout.push(req.postDataJSON())
      return json({ success: true, url: 'https://checkout.stripe.com/c/pay/cs_test_e2e', sessionId: 'cs_test_e2e' })
    }
    if (path.endsWith('/billing/portal')) {
      calls.portal.push(req.postDataJSON())
      return json({ success: true, url: 'https://billing.stripe.com/p/session/e2e' })
    }
    if (path.endsWith('/projects')) return json({ success: true, projects: [] })
    return json({ success: true, members: [], invitations: [], events: [], scans: [] })
  })
  return calls
}

const billingUrls = (page: Page) => page.evaluate(() => (window as unknown as { __billingUrls: string[] }).__billingUrls)

test('unconfigured billing keeps Coming soon on pricing', async ({ page }) => {
  await setup(page, { configured: false })
  await page.goto('/en/pricing')
  await expect(page.getByTestId('pricing-coming-soon')).toHaveCount(2)
  await expect(page.getByTestId('pricing-upgrade-pro')).toHaveCount(0)
})

test('signed-out visitors keep Coming soon when billing is not configured', async ({ page }) => {
  await setup(page, { signedIn: false, publicConfigured: false })
  await page.goto('/en/pricing')
  await expect(page.getByTestId('pricing-coming-soon')).toHaveCount(2)
  await expect(page.getByTestId('pricing-signin-upgrade-pro')).toHaveCount(0)
})

test('signed-out visitors see live upgrade buttons that sign in and return to pricing', async ({ page }) => {
  await setup(page, { signedIn: false, publicConfigured: true })
  const config = page.waitForResponse('**/api/billing/config')
  await page.goto('/en/pricing')
  await config
  await expect(page.getByTestId('pricing-coming-soon')).toHaveCount(0)
  const pro = page.getByTestId('pricing-signin-upgrade-pro')
  await expect(pro).toHaveText('Sign in to upgrade')
  await expect(page.getByTestId('pricing-signin-upgrade-team')).toBeVisible()
  await expect(pro).toHaveAttribute('href', '/en/auth/login?redirect=%2Fen%2Fpricing')
})

test('signed-in paid workspace marks Current plan and links Manage billing', async ({ page }) => {
  await setup(page, { plan: 'pro' })
  await page.goto('/en/pricing?workspace=workspace-1')
  const pro = page.getByTestId('tier-pro')
  await expect(pro.getByTestId('pricing-current-plan')).toHaveText('Current plan')
  await expect(pro).toHaveClass(/tier--current/)
  await pro.getByTestId('pricing-manage-billing').click()
  await expect(page).toHaveURL(/\/en\/w\/workspace-1\/billing$/)
  await expect(page.getByTestId('billing-panel')).toBeInViewport()
})

test('workspace menu shows the Free plan badge, Plan & billing and Upgrade', async ({ page }) => {
  await setup(page, { plan: 'free' })
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/en/w/workspace-1/settings')
  await page.getByTestId('workspace-menu-trigger').click()
  await expect(page.getByTestId('workspace-plan-badge')).toHaveText('Free')
  await expect(page.getByTestId('nav-billing')).toHaveText('Plan & billing')
  await expect(page.getByTestId('workspace-upgrade-link')).toHaveAttribute('href', '/en/w/workspace-1/billing')
  await page.getByTestId('nav-billing').click()
  await expect(page).toHaveURL(/\/en\/w\/workspace-1\/billing$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Plan & billing')
  await page.getByTestId('workspace-menu-trigger').click()
  await expect(page.getByTestId('nav-billing')).toHaveAttribute('aria-current', 'page')
  await expect(page.getByTestId('nav-settings')).not.toHaveAttribute('aria-current', 'page')
})

for (const plan of ['pro', 'team'] as const) {
  test(`workspace menu shows the ${plan} badge without Upgrade`, async ({ page }) => {
    await setup(page, { plan })
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/en/w/workspace-1')
    await page.getByTestId('workspace-menu-trigger').click()
    await expect(page.getByTestId('workspace-plan-badge')).toHaveText(plan === 'pro' ? 'Pro' : 'Team')
    await expect(page.getByTestId('nav-billing')).toBeVisible()
    await expect(page.getByTestId('workspace-upgrade-link')).toHaveCount(0)
  })
}

test('?checkout=success refreshes the workspace plan in the dashboard', async ({ page }) => {
  const calls = await setup(page, { plan: 'free' })
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/en/w/workspace-1/settings')
  await page.getByTestId('workspace-menu-trigger').click()
  await expect(page.getByTestId('workspace-plan-badge')).toHaveText('Free')
  calls.workspacePlan = 'pro'
  const before = calls.workspaceReads
  await page.goto('/en/w/workspace-1/billing?checkout=success')
  await expect.poll(() => calls.workspaceReads).toBeGreaterThan(before)
  await page.getByTestId('workspace-menu-trigger').click()
  await expect(page.getByTestId('workspace-plan-badge')).toHaveText('Pro')
  await expect(page.getByTestId('workspace-upgrade-link')).toHaveCount(0)
})

test('owner starts Pro checkout with the annual toggle and is sent to Stripe', async ({ page }) => {
  const calls = await setup(page, { plan: 'free' })
  await page.goto('/en/pricing')
  await expect(page.getByTestId('pricing-upgrade-pro')).toBeVisible()
  await expect(page.getByTestId('tier-free').getByTestId('pricing-current-plan')).toBeVisible()
  await page.getByTestId('pricing-upgrade-pro').click()
  await expect.poll(() => calls.checkout.length).toBe(1)
  expect(calls.checkout[0]).toMatchObject({ plan: 'pro', interval: 'year' })
  expect(calls.checkout[0]).not.toHaveProperty('seats')
  expect(String(calls.checkout[0].successUrl)).toMatch(/\/en\/pricing\?checkout=success&workspace=workspace-1$/)
  expect(String(calls.checkout[0].cancelUrl)).toMatch(/\/en\/pricing\?checkout=canceled&workspace=workspace-1$/)
  // The mock records the checkout request before sending its response; wait for the app to navigate.
  await expect.poll(() => billingUrls(page)).toEqual(['https://checkout.stripe.com/c/pay/cs_test_e2e'])
})

test('Team checkout sends monthly interval and seats capped at 500', async ({ page }) => {
  const calls = await setup(page, { plan: 'pro' })
  await page.goto('/en/pricing')
  await expect(page.getByTestId('tier-pro').getByTestId('pricing-current-plan')).toBeVisible()
  await expect(page.getByTestId('pricing-upgrade-pro')).toHaveCount(0)
  await page.getByTestId('billing-monthly').click()
  const seats = page.getByTestId('team-seats')
  await seats.fill('900')
  await seats.blur()
  await expect(seats).toHaveValue('500')
  await seats.fill('4')
  await page.getByTestId('pricing-upgrade-team').click()
  await expect.poll(() => calls.checkout.length).toBe(1)
  expect(calls.checkout[0]).toMatchObject({ plan: 'team', interval: 'month', seats: 4 })
})

test('a member sees who manages billing instead of upgrade buttons', async ({ page }) => {
  await setup(page, { role: 'member' })
  await page.goto('/en/pricing')
  await expect(page.getByTestId('pricing-admin-only').first()).toContainText('owner or admin')
  await expect(page.getByTestId('pricing-upgrade-pro')).toHaveCount(0)
})

test('checkout return banners show, refresh the plan and dismiss', async ({ page }) => {
  const calls = await setup(page, { plan: 'free' })
  await page.goto('/en/pricing?checkout=success&workspace=workspace-1')
  const banner = page.getByTestId('checkout-return-banner')
  await expect(banner).toHaveAttribute('data-state', 'success')
  await expect.poll(() => calls.planReads).toBeGreaterThanOrEqual(1)
  await page.getByTestId('checkout-return-dismiss').click()
  await expect(banner).toHaveCount(0)
  await expect(page).toHaveURL(/\/en\/pricing\?workspace=workspace-1$/)

  await page.goto('/en/pricing?checkout=canceled')
  await expect(page.getByTestId('checkout-return-banner')).toHaveAttribute('data-state', 'canceled')
  await expect(page.getByTestId('checkout-return-banner')).toContainText('canceled')
})

test('Plan & billing shows plan, status, renewal and usage, and open the billing portal', async ({ page }) => {
  const calls = await setup(page, { plan: 'team', status: 'past_due' })
  await page.goto('/en/w/workspace-1/billing')
  await expect(page.getByTestId('billing-plan')).toContainText('Team')
  await expect(page.getByTestId('billing-status')).toHaveText('Payment past due')
  await expect(page.getByTestId('billing-period-end')).toContainText('January')
  await expect(page.getByTestId('billing-usage')).toContainText('of')
  await page.getByTestId('billing-manage').click()
  await expect.poll(() => calls.portal.length).toBe(1)
  expect(String(calls.portal[0].returnUrl)).toMatch(/\/en\/w\/workspace-1\/billing$/)
  await expect.poll(() => billingUrls(page)).toEqual(['https://billing.stripe.com/p/session/e2e'])
})

test('a Free workspace picks Pro or Team inside the dashboard and checkout returns to Plan & billing', async ({ page }) => {
  const calls = await setup(page, { plan: 'free' })
  await page.goto('/en/w/workspace-1/billing')
  await expect(page.getByTestId('billing-plan')).toContainText('Free')
  await expect(page.getByTestId('billing-status')).toHaveText('No subscription')
  await expect(page.getByTestId('billing-usage')).toContainText('not included')
  await expect(page.getByTestId('billing-manage')).toHaveCount(0)
  await expect(page.getByTestId('workspace-billing-view')).toBeVisible()
  await expect(page.getByTestId('plan-card-pro')).toBeVisible()
  await expect(page.getByTestId('plan-card-team')).toBeVisible()
  const annual = await page.getByTestId('plan-card-pro').getByTestId('plan-card-price').innerText()
  await page.getByTestId('plan-picker-monthly').click()
  await expect(page.getByTestId('plan-card-pro').getByTestId('plan-card-price')).not.toHaveText(annual)
  // The summary columns spread across the card (no big empty gap at the end).
  const grid = (await page.getByTestId('billing-details').boundingBox())!
  const last = (await page.getByTestId('billing-usage').boundingBox())!
  expect(grid.x + grid.width - (last.x + last.width)).toBeLessThan(grid.width * 0.35)
  if (process.env.DASHBOARD_POLISH_SHOTS) {
    await page.getByTestId('plan-picker-annual').click()
    await page.screenshot({ path: process.env.DASHBOARD_POLISH_SHOTS + '/billing-in-dashboard-en.png', fullPage: true })
    await page.getByTestId('plan-picker-monthly').click()
  }
  await page.getByTestId('plan-picker-upgrade-pro').click()
  await expect.poll(() => calls.checkout.length).toBe(1)
  expect(calls.checkout[0].plan).toBe('pro')
  expect(calls.checkout[0].interval).toBe('month')
  expect(String(calls.checkout[0].successUrl)).toMatch(/\/en\/w\/workspace-1\/billing\?checkout=success$/)
  expect(String(calls.checkout[0].cancelUrl)).toMatch(/\/en\/w\/workspace-1\/billing\?checkout=canceled$/)
  await expect.poll(() => billingUrls(page)).toEqual(['https://checkout.stripe.com/c/pay/cs_test_e2e'])
  await expect(page).toHaveURL(/\/en\/w\/workspace-1\/billing/)
})

test('the in-dashboard plan picker explains when checkout is not configured', async ({ page }) => {
  const calls = await setup(page, { plan: 'free', configured: false })
  await page.goto('/ur/w/workspace-1/billing')
  await expect(page.getByTestId('plan-picker-unconfigured')).toBeVisible()
  // Checkout is unavailable: the notice explains it and both upgrade buttons are muted and aria-disabled.
  for (const plan of ['pro', 'team']) {
    const button = page.getByTestId('plan-picker-upgrade-' + plan)
    await expect(button).toBeVisible()
    await expect(button).toHaveAttribute('aria-disabled', 'true')
    await expect(button).toHaveClass(/plan-card__button--muted/)
  }
  // Activating a muted button anyway still explains it inline and never starts checkout.
  await page.getByTestId('plan-picker-upgrade-team').dispatchEvent('click')
  await expect(page.getByTestId('plan-picker-error')).toBeVisible()
  expect(calls.checkout.length).toBe(0)
})

test('a member sees billing details without billing actions', async ({ page }) => {
  await setup(page, { plan: 'pro', role: 'member' })
  await page.goto('/ur/w/workspace-1/billing')
  await expect(page.getByTestId('billing-details')).toBeVisible()
  await expect(page.getByTestId('billing-admin-only')).toBeVisible()
  await expect(page.getByTestId('billing-manage')).toHaveCount(0)
  await expect(page.getByTestId('plan-picker')).toHaveCount(0)
})

test('pricing upgrade buttons fit on mobile in Urdu', async ({ page }) => {
  await setup(page, { plan: 'free' })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/ur/pricing')
  await expect(page.getByTestId('pricing-upgrade-team')).toBeVisible()
  // Tier cards, buttons and the seat field stay inside the viewport (the comparison table scrolls inside its own box).
  const outside = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.tier, .tier__upgrade, .tier__seats input, .tier__current')].filter((el) => {
      const r = el.getBoundingClientRect()
      return r.width > 0 && (r.left < -1 || r.right > innerWidth + 1)
    }).length
  )
  expect(outside).toBe(0)
  const clipped = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.tier__upgrade')].some((el) => el.scrollWidth > el.clientWidth + 1)
  )
  expect(clipped).toBe(false)
})
