import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { BRAND } from '../../../../packages/brand/src/brand'

const sampleGraphJson = readFileSync(resolve('fixtures/sample-graph.json'), 'utf8')

function fulfillScans(route: import('@playwright/test').Route, scans: unknown[]) {
  return route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ success: true, scans })
  })
}

function mockWorkspaceScans(page: Page, scans: unknown[] = []) {
  return page.route('**/api/workspaces/workspace-1/scans', route => fulfillScans(route, scans))
}

function mockScanGraph(page: Page) {
  return page.route('**/api/workspaces/workspace-1/scans/**/graph', route =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, graph: JSON.parse(sampleGraphJson) })
    })
  )
}

function mockScanReport(page: Page) {
  return page.route('**/api/workspaces/workspace-1/scans/**/report', route =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        report: {
          schemaVersion: '1.0.0',
          generatedAt: new Date().toISOString(),
          analysers: {},
          history: null,
          findings: [],
          improvements: []
        }
      })
    })
  )
}

test('landing page presents the product, the three calls to action and its section navigation', async ({ page }) => {
  // Section links sit in the nav from 1200px (narrower screens reach them from the hero and footer).
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')

  const nav = page.getByRole('banner')
  await expect(nav.getByRole('link', { name: 'Try the scan' })).toBeVisible()
  await expect(nav.getByRole('link', { name: 'Log in' })).toHaveAttribute('href', '/en/auth/login')
  await expect(nav.getByRole('link', { name: 'GitHub' })).toHaveCount(0)
  await expect(nav.getByRole('link', { name: 'Try the viewer' })).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 1, name: /See how your code fits together/ })).toBeVisible()

  const hero = page.locator('#top')
  await expect(hero.getByRole('link', { name: 'Try the viewer' })).toBeVisible()
  await expect(hero.getByRole('link', { name: 'Self-host' })).toHaveCount(0)
  await expect(page.locator('#self-host')).toHaveCount(0)
  await expect(hero.getByRole('link', { name: 'GitHub' })).toHaveAttribute('href', BRAND.repoUrl)
  await expect(page.locator('[data-testid="landing-radial"]')).toBeVisible()
  await expect(page.getByText('Sample data — a made-up project')).toBeVisible()
  await expect(page.getByTestId('landing-below-hero')).toBeVisible()
  await expect(page.getByRole('heading', { name: /Drop your code\. See the map\./ })).toBeVisible()
  await expect(page.getByText('Your code never leaves your machine.')).toBeVisible()
  await expect(page.getByText('Trusted by forward-thinking teams')).toHaveCount(0)

  const hasHorizontalScroll = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth
  )
  expect(hasHorizontalScroll).toBe(false)

  await nav.getByRole('link', { name: 'How it works' }).click()
  await expect(page).toHaveURL(/#how$/)
  await expect(page.locator('#how').getByRole('heading', { name: /Drop your code\. See the map\./ })).toBeVisible()
})

test('landing finding card copies the suggested fix and shows a confirmation toast', async ({ page }) => {
  await page.goto('/en')

  await page.getByTestId('landing-copy-fix').click()
  await expect(page.getByTestId('landing-copy-fix')).toContainText('Copied')
  await expect(page.getByRole('region', { name: 'Notifications' }).getByText('Suggested fix copied to clipboard')).toBeVisible()
})

test('landing stacks on narrow screens without horizontal scrolling', async ({ page }) => {
  for (const width of [390, 820]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/en')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    )
    expect(overflow, `no horizontal scroll at ${width}px`).toBeLessThanOrEqual(0)
  }
})

test('authenticated landing page hides guest authentication links', async ({ page }) => {
  await page.addInitScript(() => {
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
    body: JSON.stringify({ success: true, workspaces: [] })
  }))

  await page.goto('/en/pricing')
  await expect(page.getByTestId('nav-dashboard')).toHaveAttribute('href', '/en/w/pending')
  await expect(page.getByTestId('nav-login')).toHaveCount(0)

  await page.goto('/en')

  // Signed-in visitors to the landing route are sent to their workspace dashboard.
  await expect(page).toHaveURL(/\/en\/w\/pending$/)
  await page.getByTestId('avatar-menu-trigger').click()
  await expect(page.getByTestId('avatar-logout')).toBeVisible()
  await expect(page.getByRole('banner').getByRole('link', { name: 'Log in' })).toHaveCount(0)
  await expect(page.getByRole('banner').getByRole('link', { name: 'Launch app' })).toHaveCount(0)
  const footer = page.getByRole('contentinfo')
  await expect(footer.getByRole('link', { name: 'Request access' })).toHaveCount(0)
  await expect(footer.getByRole('link', { name: 'Log in' })).toHaveCount(0)
  await expect(footer.getByRole('link', { name: 'Sign up' })).toHaveCount(0)
  await expect(footer.getByRole('link', { name: 'Verify email' })).toHaveCount(0)
})

test('signup route renders an improved authentication card', async ({ page }) => {
  await page.goto('/auth/signup')

  await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible()
  await expect(page.getByRole('checkbox', { name: 'I agree to the Terms and Privacy Policy.' })).not.toBeChecked()
  await expect(page.getByText(BRAND.tagline)).toBeVisible()
  await expect(page.getByLabel('Full name')).toBeVisible()
  await expect(page.getByRole('button', { name: /create personal account/i })).toBeVisible()

  const password = page.getByLabel('Password', { exact: true })
  await expect(password).toHaveAttribute('type', 'password')
  await page.getByRole('button', { name: 'Show password' }).first().click()
  await expect(password).toHaveAttribute('type', 'text')
  await page.getByRole('button', { name: 'Hide password' }).first().click()
  await expect(password).toHaveAttribute('type', 'password')
})

test('localized signup renders translated core auth copy and password controls', async ({ page }) => {
  await page.goto('/pt/auth/signup')

  await expect(page.getByRole('heading', { name: 'Crie sua conta' })).toBeVisible()
  await expect(page.getByLabel('Nome completo')).toBeVisible()
  await expect(page.getByLabel('E-mail profissional')).toBeVisible()
  await expect(page.getByText('Concordo com os Termos e a Política de Privacidade.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Mostrar senha' })).toHaveCount(2)
})

test('localized password recovery and verification flows render translated controls', async ({ page }) => {
  await page.goto('/es/auth/forgot-password')

  await expect(page.getByRole('heading', { name: 'Restablecer tu contraseña' })).toBeVisible()
  await expect(page.getByLabel('Correo de recuperación')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Enviar enlace de restablecimiento' })).toBeVisible()

  await page.goto('/ja/auth/verify-email?email=person%40example.test')
  await expect(page.getByRole('heading', { name: 'メールアドレスを確認' })).toBeVisible()
  await expect(page.getByLabel('確認コード')).toBeVisible()
  await expect(page.getByRole('button', { name: 'コードを再送信' })).toBeVisible()
})

test('password reset route reads the emailed address and offers new-password fields', async ({ page }) => {
  let submittedPayload: Record<string, string> | undefined
  await page.route('**/api/auth/reset-password', async (route) => {
    submittedPayload = route.request().postDataJSON() as Record<string, string>
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, message: 'Password reset successfully.' })
    })
  })
  await page.goto('/auth/reset-password?email=person%40example.test&token=reset-token')

  await expect(page.getByRole('heading', { name: 'Choose a new password' })).toBeVisible()
  await expect(page.getByLabel('New password', { exact: true })).toBeVisible()
  await expect(page.getByLabel('Confirm new password', { exact: true })).toBeVisible()
  await page.getByLabel('New password', { exact: true }).fill('NewPassword123!')
  await page.getByLabel('Confirm new password', { exact: true }).fill('NewPassword123!')
  await page.getByRole('button', { name: 'Set new password' }).click()

  await expect.poll(() => submittedPayload).toEqual({
    email: 'person@example.test',
    token: 'reset-token',
    password: 'NewPassword123!'
  })
  await expect(page).toHaveURL(/\/(?:[a-z]{2}(?:-[A-Za-z]+)?\/)?auth\/login$/)
})

test('auth card fits a mobile viewport without horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/auth/login')

  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
  const dimensions = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    content: document.documentElement.scrollWidth
  }))

  expect(dimensions.content).toBeLessThanOrEqual(dimensions.viewport)
})

/** Members/Settings moved from the sidebar into the top-bar Workspace menu. */
async function openWorkspaceAdmin(page: Page, testId: 'nav-members' | 'nav-settings') {
  await page.getByTestId('workspace-menu-trigger').click()
  await page.getByTestId('workspace-menu-panel').getByTestId(testId).click()
}

test('dashboard displays real workspace and project states instead of fabricated metrics', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 })
  await page.addInitScript(() => {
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
  await page.route('**/api/workspaces', async route => {
    await new Promise(resolve => setTimeout(resolve, 1500))
    await route.fulfill({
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
    })
  })
  await page.route('**/api/workspaces/workspace-1/projects', async route => {
    if (route.request().method() === 'POST') {
      await new Promise(resolve => setTimeout(resolve, 1000))
      const payload = route.request().postDataJSON() as { name: string; description: string }
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          project: {
            id: 'project-1',
            name: payload.name,
            description: payload.description,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString()
          }
        })
      })
      return
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, projects: [] })
    })
  })

  await mockWorkspaceScans(page)

  await page.goto('/dashboard')

  const dashboardBounds = await page.getByTestId('dashboard-shell').evaluate(element => {
    const bounds = element.getBoundingClientRect()
    return { width: bounds.width, viewportWidth: document.documentElement.clientWidth }
  })
  expect(dashboardBounds.width).toBeGreaterThan(1400)
  expect(dashboardBounds.width).toBe(dashboardBounds.viewportWidth)
  await page.getByTestId('avatar-menu-trigger').click()
  await expect(page.getByTestId('avatar-logout')).toBeVisible()
  await expect(page.getByRole('banner').getByRole('link', { name: 'Log in' })).toHaveCount(0)
  await expect(page.getByRole('banner').getByRole('link', { name: 'Launch app' })).toHaveCount(0)

  const localeControl = await page.getByRole('combobox', { name: 'Language' }).evaluate(element => {
    const control = element as HTMLSelectElement
    const wrapper = control.parentElement
    return {
      appearance: getComputedStyle(control).appearance,
      inlineEndPadding: Number.parseFloat(getComputedStyle(control).paddingInlineEnd),
      arrowInset: wrapper ? getComputedStyle(wrapper, '::after').insetInlineEnd : ''
    }
  })
  expect(localeControl.appearance).toBe('none')
  expect(localeControl.inlineEndPadding).toBeGreaterThan(20)
  expect(localeControl.arrowInset).not.toBe('')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('avatar-menu-panel')).toHaveCount(0)

  const loadingRegion = page.getByRole('status', { name: 'Loading your workspaces...' })
  await expect(loadingRegion).toBeVisible()
  await expect(loadingRegion.locator('.hex-loader__mark')).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'App navigation' }).getByRole('link', { name: 'Projects' })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByTestId('workspace-menu-trigger')).toContainText('Platform team')
  await expect(page.getByRole('heading', { name: 'No projects yet' })).toBeVisible()
  await page.getByTestId('projects-new-toggle').click()
  await page.getByLabel('Project name').fill('Source analyzer')
  const createSubmit = page.locator('[data-testid="projects-create-form"] button[type="submit"]')
  await createSubmit.click()
  await expect(createSubmit).toBeDisabled()
  await expect(createSubmit).toHaveAttribute('aria-busy', 'true')
  await expect(page.getByRole('heading', { name: 'Source analyzer' })).toBeVisible()
  await expect(page.getByTestId('project-card').locator('.dash-card__time')).toHaveText('No scans yet')
  await expect(page.getByRole('status', { name: 'Project created.' })).toBeVisible()
})

test('authenticated navbar logs out instead of showing launch links', async ({ page }) => {
  await page.addInitScript(() => {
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
  await page.route('**/api/auth/logout', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ success: true, message: 'Signed out successfully.' })
  }))
  await page.route('**/api/workspaces', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ success: true, workspaces: [] })
  }))

  await page.goto('/dashboard')
  await page.getByTestId('avatar-menu-trigger').click()
  await expect(page.getByTestId('avatar-logout')).toBeVisible()
  await page.getByTestId('avatar-logout').click()

  await expect(page).toHaveURL(/\/en\/auth\/login$/)
  await expect(page.getByRole('banner').getByRole('link', { name: 'Log in' })).toBeVisible()
  await expect(page.getByRole('banner').getByRole('link', { name: 'Try the scan' })).toHaveAttribute('href', '/en/scan')
  await expect(page.getByRole('banner').getByRole('link', { name: 'Launch app' })).toHaveCount(0)
  await expect(page.getByRole('banner').locator('a[href*="plan=enterprise"]')).toHaveCount(0)
})

test('dashboard navigation opens graph insights and manages workspace invitations', async ({ page }) => {
  await page.addInitScript(() => {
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
  await page.route('**/api/workspaces/workspace-1/projects', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ success: true, projects: [] })
  }))
  await page.route('**/api/workspaces/workspace-1/members', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      success: true,
      members: [{
        id: 'user-1',
        full_name: 'Taylor Engineer',
        email: 'taylor@example.test',
        role: 'owner',
        created_at: '2026-01-15T00:00:00.000Z'
      }, {
        id: 'user-2',
        full_name: 'Jordan Writer',
        email: 'jordan@example.test',
        role: 'member',
        created_at: '2026-02-02T00:00:00.000Z'
      }]
    })
  }))
  const invitations: Array<{
    id: string
    email: string
    role: 'member'
    created_at: string
    expires_at: string
    inviter_name: string
  }> = []
  await page.route('**/api/workspaces/workspace-1/invitations', async route => {
    if (route.request().method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, invitations })
      })
      return
    }

    const { email } = route.request().postDataJSON() as { email: string }
    const invitation = {
      id: 'invitation-1',
      email,
      role: 'member' as const,
      created_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      inviter_name: 'Taylor Engineer'
    }
    invitations.push(invitation)
    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, invitation })
    })
  })
  await page.route('**/api/workspaces/workspace-1/invitations/invitation-1', async route => {
    if (route.request().method() === 'DELETE') {
      invitations.splice(0)
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true })
      })
    }
  })

  await page.route('**/api/workspaces/workspace-1/members/user-2', async route => {
    if (route.request().method() === 'PATCH') {
      const { role } = route.request().postDataJSON() as { role: string }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          member: { id: 'user-2', role, created_at: '2026-02-02T00:00:00.000Z' }
        })
      })
      return
    }
    await route.fallback()
  })

  const succeededScan = {
    id: 'scan-1',
    workspaceId: 'workspace-1',
    requestedBy: 'user-1',
    source: 'git',
    url: 'https://github.com/acme/sample',
    branch: 'main',
    status: 'succeeded',
    step: null,
    errorMessage: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    startedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString()
  }
  await mockScanGraph(page)
  await mockScanReport(page)
  await mockWorkspaceScans(page, [succeededScan])

  await page.goto('/en/w/workspace-1')

  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.getByTestId('dashboard-greeting')).toBeVisible()
  await expect(page.getByRole('main').getByRole('heading', { name: 'Your projects', exact: true })).toBeVisible()
  const dashboardNavigation = page.getByRole('navigation', { name: 'App navigation' })
  await dashboardNavigation.getByRole('link', { name: 'Projects' }).click()
  await expect(page.getByRole('heading', { name: 'No projects yet' })).toBeVisible()
  await dashboardNavigation.getByRole('link', { name: 'Scans' }).click()
  await expect(page.getByRole('heading', { name: 'Open a project' })).toBeVisible()
  // Graph insights only appears after the scans list loads and selects a succeeded scan.
  const graphInsights = page.getByRole('tab', { name: 'Graph insights' })
  await expect(graphInsights).toBeVisible()
  await graphInsights.click()
  await expect(page).toHaveURL(/\/en\/w\/workspace-1\/projects\/default\/scans\/scan-1\/graph/)
  await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-ready', 'true', { timeout: 15_000 })

  await openWorkspaceAdmin(page, 'nav-members')
  // Sidebar user card also shows "Taylor Engineer"; wait for Members, then assert the member row in main.
  const inviteEmail = page.getByLabel('Invite by email')
  await expect(inviteEmail).toBeVisible()
  const taylorRow = page.getByRole('main').locator('.team-list .team-item').filter({ hasText: 'Taylor Engineer' })
  await expect(taylorRow).toBeVisible()
  await expect(taylorRow.getByText('Joined')).toBeVisible()
  await expect(page.getByRole('main').getByRole('button', { name: 'Leave workspace' })).toBeVisible()

  const jordanRow = page.getByRole('main').locator('.team-list .team-item').filter({ hasText: 'Jordan Writer' })
  await jordanRow.getByLabel('Role for Jordan Writer').selectOption('admin')
  const confirm = page.getByRole('dialog', { name: 'Change this person’s role?' })
  await expect(confirm).toBeVisible()
  await confirm.getByRole('button', { name: 'Change role' }).click()
  await expect(page.getByText('Role updated.')).toBeVisible()
  await expect(jordanRow.getByLabel('Role for Jordan Writer')).toHaveValue('admin')

  await inviteEmail.fill('new.member@example.test')
  await page.getByRole('button', { name: 'Send invitation' }).click()
  await expect(page.getByText('Invitation email sent.')).toBeVisible()
  await expect(page.getByRole('main').getByText('new.member@example.test')).toBeVisible()
  await page.getByRole('button', { name: 'Revoke invitation' }).click()
  await expect(page.getByRole('main').getByText('There are no pending invitations.')).toBeVisible()

  await openWorkspaceAdmin(page, 'nav-settings')
  await expect(page).toHaveURL(/\/en\/w\/workspace-1\/settings$/)
  await page.getByRole('main').getByRole('link', { name: 'Manage members' }).click()
  await expect(page).toHaveURL(/\/en\/w\/workspace-1\/members$/)

  await dashboardNavigation.getByRole('link', { name: 'Projects' }).click()
  await expect(page.getByTestId('dashboard-greeting')).toBeVisible()
  await page.getByTestId('avatar-menu-trigger').click()
  await expect(page.getByTestId('avatar-logout')).toBeVisible()
})

test('localized routes set the document language and right-to-left direction', async ({ page }) => {
  await page.goto('/ur')

  await expect(page).toHaveURL(/\/ur$/)
  await expect(page.locator('html')).toHaveAttribute('lang', 'ur')
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
})

test('language selector changes locale and preserves the current URL state', async ({ page }) => {
  await page.goto('/en?campaign=launch#contact')

  await page.getByRole('combobox', { name: 'Language' }).selectOption('ja')

  await expect(page).toHaveURL(/\/ja\?campaign=launch#contact$/)
  await expect(page.locator('html')).toHaveAttribute('lang', 'ja')
  await expect(page.getByRole('combobox', { name: '言語' })).toHaveValue('ja')
})

test('authentication navigation keeps the selected locale', async ({ page }) => {
  await page.goto('/pt/auth/login')
  await page.getByRole('button', { name: 'Cadastrar-se' }).click()

  await expect(page).toHaveURL(/\/pt\/auth\/signup$/)
  await expect(page.locator('html')).toHaveAttribute('lang', 'pt')
})

test('authentication navigation preserves a workspace invitation token', async ({ page }) => {
  await page.goto('/en/auth/login?invitation=invite-token-for-test')
  await page.getByRole('button', { name: 'Sign up' }).click()

  await expect(page).toHaveURL(/\/en\/auth\/signup\?invitation=invite-token-for-test$/)
})

test('signup and email verification preserve an invitation until the user logs in', async ({ page }) => {
  await page.route('**/api/auth/signup', route => route.fulfill({
    status: 201,
    contentType: 'application/json',
    body: JSON.stringify({ success: true, message: 'Verification email sent.' })
  }))
  await page.route('**/api/auth/verify-email', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ success: true, message: 'Email verified.' })
  }))

  await page.goto('/en/auth/login?invitation=invite-token-for-test')
  await page.getByRole('button', { name: 'Sign up' }).click()
  await page.getByLabel('Full name').fill('Taylor Engineer')
  await page.getByLabel('Work email').fill('invitee@example.test')
  await page.getByLabel('Password', { exact: true }).fill('StrongPassword1!')
  await page.getByLabel('Confirm', { exact: true }).fill('StrongPassword1!')
  await page.getByRole('checkbox', { name: 'I agree to the Terms and Privacy Policy.' }).check()
  await page.getByRole('button', { name: 'Create personal account' }).click()

  await expect(page).toHaveURL(/\/en\/auth\/verify-email\?email=invitee@example\.test&invitation=invite-token-for-test$/)
  await page.getByLabel('Verification code').fill('123456')
  await page.getByRole('button', { name: 'Verify email' }).click()
  await expect(page).toHaveURL(/\/en\/auth\/login\?invitation=invite-token-for-test$/)
})

test('dashboard accepts an invitation after authentication and removes its token from the URL', async ({ page }) => {
  await page.addInitScript(() => {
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
  await page.route('**/api/workspace-invitations/accept', async route => {
    const { token } = route.request().postDataJSON() as { token: string }
    expect(token).toBe('invite-token-for-test')
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, workspaceId: 'workspace-1' })
    })
  })
  await page.route('**/api/workspaces', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      success: true,
      workspaces: [{
        id: 'workspace-1',
        name: 'Platform team',
        role: 'member',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      }]
    })
  }))
  await page.route('**/api/workspaces/workspace-1/projects', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ success: true, projects: [] })
  }))
  await page.route('**/api/workspaces/workspace-1/members', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ success: true, members: [] })
  }))
  await mockWorkspaceScans(page)

  await page.goto('/en/w/pending?invitation=invite-token-for-test')

  await expect(page).toHaveURL(/\/en\/w\/workspace-1\/members$/)
  await expect(page.getByText('Workspace invitation accepted.')).toBeVisible()
  await page.getByTestId('workspace-menu-trigger').click()
  await expect(page.getByTestId('nav-members')).toHaveAttribute('aria-current', 'page')
})

test('legacy protected URLs redirect to a localized authentication route', async ({ page }) => {
  await page.goto('/dashboard?next=projects')

  await expect(page).toHaveURL(/\/en\/auth\?redirect=/)
  expect(new URL(page.url()).searchParams.get('redirect')).toBe('/en/w/pending?next=projects')
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
})
