import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'

/** Optional screenshots: set ROLES_SHOTS to an output directory (never hardcoded here). */
const shots = process.env.ROLES_SHOTS
if (shots) mkdirSync(shots, { recursive: true })

async function snap(page: Page, name: string, target?: Locator) {
  if (!shots) return
  if (target) {
    await target.screenshot({ path: resolve(shots, name + '.png') })
    return
  }
  await page.screenshot({ path: resolve(shots, name + '.png'), fullPage: false })
}

const now = '2026-12-28T10:00:00.000Z'

interface MockState {
  restricted: boolean
  grants: Array<{ id: string; role: 'member'; project_role: 'viewer' | 'editor'; created_at: string }>
  putPayloads: unknown[]
  transferPayloads: unknown[]
}

async function setupMock(
  page: Page,
  options: { theme?: 'dark' | 'light'; initialRestricted?: boolean; initialGrants?: MockState['grants'] } = {}
): Promise<MockState> {
  const theme = options.theme ?? 'dark'
  await page.addInitScript((t) => {
    localStorage.setItem('structura-auth-session-v2', JSON.stringify({
      token: 'e2e-roles',
      expiresAt: new Date(Date.now() + 3600e3).toISOString(),
      user: {
        id: 'user-owner',
        fullName: 'Taylor Engineer',
        email: 'taylor@atlasmith.test',
        company: 'Atlasmith',
        accountType: 'team',
        verified: true,
        createdAt: '2026-01-15T00:00:00.000Z'
      }
    }))
    localStorage.setItem('structura-theme', t)
  }, theme)

  const state: MockState = {
    restricted: options.initialRestricted ?? true,
    grants: options.initialGrants ?? [
      { id: 'user-member-1', role: 'member', project_role: 'viewer', created_at: now }
    ],
    putPayloads: [],
    transferPayloads: []
  }

  const members = [
    { id: 'user-owner', full_name: 'Taylor Engineer', email: 'taylor@atlasmith.test', role: 'owner', created_at: '2026-01-15T00:00:00.000Z' },
    { id: 'user-admin', full_name: 'Morgan Admin', email: 'morgan@atlasmith.test', role: 'admin', created_at: '2026-02-01T00:00:00.000Z' },
    { id: 'user-member-1', full_name: 'Sam Designer', email: 'sam@atlasmith.test', role: 'member', created_at: '2026-03-10T00:00:00.000Z' },
    { id: 'user-member-2', full_name: 'Priya Developer', email: 'priya@atlasmith.test', role: 'member', created_at: '2026-04-05T00:00:00.000Z' }
  ]

  const project = {
    id: 'project-1',
    name: 'Core API',
    description: 'Primary backend service',
    created_at: now,
    updated_at: now
  }

  await page.route('**/api/**', route => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    if (!path.startsWith('/api/')) return route.fallback()
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

    if (path === '/api/workspaces') {
      return json({
        success: true,
        workspaces: [{
          id: 'workspace-1',
          name: 'Atlasmith Core',
          role: 'owner',
          plan: 'team',
          billing_status: 'active',
          seat_limit: 10,
          created_at: now,
          updated_at: now
        }]
      })
    }
    if (path === '/api/workspaces/workspace-1/projects') {
      return json({ success: true, projects: [project] })
    }
    if (path === '/api/workspaces/workspace-1/projects/project-1') {
      return json({ success: true, project })
    }
    if (path === '/api/workspaces/workspace-1/projects/project-1/access' && req.method() === 'GET') {
      return json({
        success: true,
        access: { restricted: state.restricted, members: state.grants }
      })
    }
    if (path === '/api/workspaces/workspace-1/projects/project-1/access' && req.method() === 'PUT') {
      const body = req.postDataJSON() as { restricted: boolean; grants?: Array<{ user_id: string; role: 'viewer' | 'editor' }> }
      state.putPayloads.push(body)
      state.restricted = body.restricted
      state.grants = (body.grants ?? []).map(g => ({
        id: g.user_id,
        role: 'member' as const,
        project_role: g.role,
        created_at: now
      }))
      return json({
        success: true,
        access: { restricted: state.restricted, members: state.grants }
      })
    }
    if (path === '/api/workspaces/workspace-1/members') {
      return json({ success: true, members })
    }
    if (path === '/api/workspaces/workspace-1/invitations') {
      return json({ success: true, invitations: [] })
    }
    if (path === '/api/workspaces/workspace-1/transfer-ownership' && req.method() === 'POST') {
      const body = req.postDataJSON() as { memberId: string }
      state.transferPayloads.push(body)
      return json({
        success: true,
        member: { id: body.memberId, role: 'owner', created_at: now },
        left: false
      })
    }
    return json({ success: true, projects: [project], members, invitations: [], events: [], scans: [] })
  })

  return state
}

test.use({ reducedMotion: 'reduce' })

test('project Access panel grants, changes Viewer/Editor roles, and removes access (dark theme)', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.setViewportSize({ width: 1440, height: 960 })
  const state = await setupMock(page, { theme: 'dark' })

  await page.goto('/en/w/workspace-1/projects/project-1/access')
  const panel = page.getByTestId('project-access-page')
  await expect(panel).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('project-access-list')).toBeVisible()

  // Initial state: Sam Designer is Viewer, Priya Developer is not granted, Owner & Admin are always on
  await expect(panel).toContainText('Owners and admins can always see this project.')
  const roleSelects = panel.getByTestId('project-access-role')
  await expect(roleSelects).toHaveCount(1)
  await expect(roleSelects.first()).toHaveValue('viewer')

  await snap(page, '01-access-panel-dark')
  await snap(page, '06-access-controls-crop', page.getByTestId('project-access-list'))

  // Grant access to Priya Developer and change Sam Designer from Viewer to Editor
  await panel.getByTestId('project-access-grant').click()
  await expect(panel.getByTestId('project-access-role')).toHaveCount(2)
  await panel.getByTestId('project-access-role').first().selectOption('editor')

  await panel.getByTestId('project-access-save').click()
  await expect(panel.getByTestId('project-access-success')).toBeVisible()
  expect(state.putPayloads[0]).toEqual({
    restricted: true,
    member_ids: ['user-member-1', 'user-member-2'],
    grants: [
      { user_id: 'user-member-1', role: 'editor' },
      { user_id: 'user-member-2', role: 'viewer' }
    ]
  })

  // Remove Priya Developer's grant and save
  await panel.getByTestId('project-access-remove').last().click()
  await panel.getByTestId('project-access-save').click()
  await expect(panel.getByTestId('project-access-success')).toBeVisible()
  expect(state.putPayloads[1]).toEqual({
    restricted: true,
    member_ids: ['user-member-1'],
    grants: [{ user_id: 'user-member-1', role: 'editor' }]
  })
})

test('project Access panel renders cleanly in light theme, Urdu (RTL), and Hindi', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 })

  // Light theme (en)
  await page.emulateMedia({ colorScheme: 'light' })
  await setupMock(page, { theme: 'light' })
  await page.goto('/en/w/workspace-1/projects/project-1/access')
  await expect(page.getByTestId('project-access-list')).toBeVisible({ timeout: 20_000 })
  await snap(page, '02-access-panel-light')

  // Urdu (ur, dark)
  await page.emulateMedia({ colorScheme: 'dark' })
  await setupMock(page, { theme: 'dark' })
  await page.goto('/ur/w/workspace-1/projects/project-1/access')
  const urPanel = page.getByTestId('project-access-page')
  await expect(urPanel).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('project-access-list')).toBeVisible()
  const urTypography = await urPanel.evaluate(el => {
    const cs = getComputedStyle(el)
    return {
      dir: document.documentElement.dir,
      letterSpacing: cs.letterSpacing,
      lineHeight: parseFloat(cs.lineHeight),
      fontSize: parseFloat(cs.fontSize)
    }
  })
  expect(urTypography.dir).toBe('rtl')
  expect(urTypography.lineHeight / urTypography.fontSize).toBeGreaterThanOrEqual(1.6)
  await snap(page, '03-access-panel-ur')

  // Hindi (hi, dark)
  await page.goto('/hi/w/workspace-1/projects/project-1/access')
  const hiPanel = page.getByTestId('project-access-page')
  await expect(hiPanel).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('project-access-list')).toBeVisible()
  const hiTypography = await hiPanel.evaluate(el => {
    const cs = getComputedStyle(el)
    return {
      letterSpacing: cs.letterSpacing,
      lineHeight: parseFloat(cs.lineHeight),
      fontSize: parseFloat(cs.fontSize)
    }
  })
  expect(hiTypography.lineHeight / hiTypography.fontSize).toBeGreaterThanOrEqual(1.5)
  await snap(page, '04-access-panel-hi')
})

test('ownership transfer shows control only for existing admins and opens confirm dialog naming them', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.setViewportSize({ width: 1440, height: 960 })
  const state = await setupMock(page, { theme: 'dark' })

  await page.goto('/en/w/workspace-1/members')
  const membersPage = page.getByTestId('members-page')
  await expect(membersPage).toBeVisible({ timeout: 20_000 })

  const transferButtons = membersPage.getByTestId('transfer-ownership-button')
  await expect(transferButtons).toHaveCount(1)
  await snap(page, '07-transfer-button-crop', transferButtons.first().locator('..'))

  await transferButtons.first().click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('Make Morgan Admin the owner?')
  await expect(dialog).toContainText('The selected admin will become the owner of this workspace, and you will become an admin.')
  await expect(dialog.getByRole('checkbox')).toHaveCount(0)
  await snap(page, '05-transfer-confirm-dialog')

  await dialog.getByTestId('confirm-accept').click()
  await expect(dialog).toBeHidden()
  expect(state.transferPayloads).toEqual([{ memberId: 'user-admin' }])
})
