import { expect, test, type Page } from '@playwright/test'
import { mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const webRoot = resolve(import.meta.dirname ?? '.', '../..')
const fixtureGraph = JSON.parse(readFileSync(resolve(webRoot, 'fixtures/graph-inferred-finding.json'), 'utf8'))

const CAPTURE_DIR = process.env.CAPTURE_SCREENSHOT_DIR?.trim() || ''

async function maybeCapture(page: Page, filename: string) {
  if (!CAPTURE_DIR) return
  mkdirSync(CAPTURE_DIR, { recursive: true })
  await page.screenshot({ path: join(CAPTURE_DIR, filename), fullPage: false })
}

async function setupMockApi(page: Page, options: { theme?: 'dark' | 'light' } = {}) {
  const createdScanBodies: Array<Record<string, unknown>> = []
  const graphRequests: string[] = []
  const projectScanRequests: string[] = []
  const workspaceScanRequests: string[] = []
  const now = '2026-12-25T18:00:00.000Z'

  await page.addInitScript((theme: 'dark' | 'light') => {
    localStorage.setItem(
      'structura-auth-session-v2',
      JSON.stringify({
        token: 'e2e-token',
        expiresAt: new Date(Date.now() + 3600e3).toISOString(),
        user: {
          id: 'user-1',
          fullName: 'Zohaib Engineer',
          email: 'zohaib@example.test',
          company: 'Atlasmith',
          accountType: 'individual',
          verified: true,
          createdAt: new Date().toISOString()
        }
      })
    )
    localStorage.setItem('atlasmith-theme', theme)
    localStorage.setItem('structura-theme', theme)
  }, options.theme ?? 'dark')

  const projects = [
    {
      id: 'proj-alpha',
      name: 'Payments Core',
      description: 'Ledger and settlement API',
      created_at: now,
      updated_at: now,
      scanCount: 1,
      latestScanId: 'scan-alpha-1',
      latestScanAt: now
    },
    {
      id: 'proj-beta',
      name: 'Mobile Checkout',
      description: 'New iOS/Android checkout service',
      created_at: now,
      updated_at: now,
      scanCount: 0,
      latestScanId: null,
      latestScanAt: null
    },
    {
      id: 'proj-gamma',
      name: 'Analytics Pipeline',
      description: 'Warehouse ingestion workers',
      created_at: now,
      updated_at: now,
      scanCount: 1,
      latestScanId: 'scan-gamma-1',
      latestScanAt: now
    }
  ]

  const scans = [
    {
      id: 'scan-alpha-1',
      workspaceId: 'ws-1',
      requestedBy: 'user-1',
      source: 'git',
      url: 'https://github.com/acme/payments-core.git',
      branch: 'main',
      status: 'succeeded',
      step: null,
      errorMessage: null,
      createdAt: now,
      updatedAt: now,
      startedAt: now,
      finishedAt: now,
      projectId: 'proj-alpha'
    },
    {
      id: 'scan-gamma-1',
      workspaceId: 'ws-1',
      requestedBy: 'user-1',
      source: 'git',
      url: 'https://github.com/acme/analytics-pipeline.git',
      branch: 'main',
      status: 'succeeded',
      step: null,
      errorMessage: null,
      createdAt: now,
      updatedAt: now,
      startedAt: now,
      finishedAt: now,
      projectId: 'proj-gamma'
    }
  ]

  const alphaGraph = {
    version: '1',
    root: 'payments-core',
    nodes: [
      { id: 'file:src/ledger.ts', kind: 'file', path: 'src/ledger.ts', label: 'ledger.ts' },
      { id: 'file:src/settlement.ts', kind: 'file', path: 'src/settlement.ts', label: 'settlement.ts' },
      { id: 'file:src/gateway.ts', kind: 'file', path: 'src/gateway.ts', label: 'gateway.ts' }
    ],
    edges: [
      { from: 'file:src/ledger.ts', to: 'file:src/settlement.ts', kind: 'imports' },
      { from: 'file:src/settlement.ts', to: 'file:src/gateway.ts', kind: 'imports' }
    ]
  }

  const gammaGraph = {
    version: '1',
    root: 'analytics-pipeline',
    nodes: [
      { id: 'file:src/ingest.ts', kind: 'file', path: 'src/ingest.ts', label: 'ingest.ts' },
      { id: 'file:src/warehouse.ts', kind: 'file', path: 'src/warehouse.ts', label: 'warehouse.ts' }
    ],
    edges: [{ from: 'file:src/ingest.ts', to: 'file:src/warehouse.ts', kind: 'imports' }]
  }

  await page.route('**/api/**', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const path = url.pathname
    if (!path.startsWith('/api/')) return route.fallback()
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

    if (path === '/api/workspaces') {
      return json({
        success: true,
        workspaces: [
          {
            id: 'ws-1',
            name: 'Atlasmith Studio',
            role: 'owner',
            plan: 'pro',
            billing_status: 'active',
            seat_limit: 5,
            created_at: now,
            updated_at: now
          }
        ]
      })
    }

    if (path === '/api/workspaces/ws-1/projects') {
      return json({ success: true, projects })
    }

    const projectScansMatch = path.match(/^\/api\/workspaces\/ws-1\/projects\/([^/]+)\/scans$/)
    if (projectScansMatch && req.method() === 'GET') {
      const projectId = decodeURIComponent(projectScansMatch[1]!)
      projectScanRequests.push(projectId + url.search)
      return json({ success: true, projectId, scans: scans.filter(s => s.projectId === projectId) })
    }

    if (path === '/api/workspaces/ws-1/scans' && req.method() === 'GET') {
      workspaceScanRequests.push(path)
      return json({ success: true, scans })
    }

    if (path === '/api/workspaces/ws-1/scans' && req.method() === 'POST') {
      const body = req.postDataJSON() as Record<string, unknown>
      createdScanBodies.push(body)
      return json(
        {
          success: true,
          scan: {
            id: 'scan-beta-new',
            workspaceId: 'ws-1',
            requestedBy: 'user-1',
            source: 'git',
            url: String(body.url ?? ''),
            branch: body.branch ?? 'main',
            status: 'succeeded',
            step: null,
            errorMessage: null,
            createdAt: now,
            updatedAt: now,
            startedAt: now,
            finishedAt: now,
            projectId: typeof body.project_id === 'string' ? body.project_id : null
          }
        },
        202
      )
    }

    if (path === '/api/workspaces/ws-1/scans/scan-alpha-1/graph') {
      graphRequests.push('scan-alpha-1')
      return json({ success: true, graph: fixtureGraph })
    }

    if (path === '/api/workspaces/ws-1/scans/scan-gamma-1/graph') {
      graphRequests.push('scan-gamma-1')
      return json({ success: true, graph: fixtureGraph })
    }

    if (path.endsWith('/report')) {
      return json({
        version: '1',
        scanId: path.includes('gamma') ? 'scan-gamma-1' : 'scan-alpha-1',
        findings: [
          {
            id: 'f-cycle-1',
            section: 'violations',
            severity: 'high',
            file: 'src/ledger.ts',
            message: 'Circular dependency between src/ledger.ts and src/settlement.ts.',
            rule: 'arch/no-cycles',
            provenance: 'EXTRACTED'
          }
        ],
        summary: { files: 3, edges: 2, findings: 1 }
      })
    }

    if (path === '/api/workspaces/ws-1/plan') {
      return json({
        success: true,
        plan: 'pro',
        entitlements: {
          plan: 'pro',
          savedBrowserScans: 10,
          monthlyServerScans: 50,
          seats: 5
        },
        usage: { serverScansThisMonth: 14, savedBrowserScans: 4, seats: 3 },
        billing: {
          status: 'active',
          currentPeriodEnd: '2027-01-25T00:00:00.000Z',
          seatLimit: 5,
          configured: true,
          hasCustomer: true
        }
      })
    }

    if (path === '/api/workspaces/ws-1/usage') {
      return json({
        success: true,
        plan: { tier: 'pro', billingStatus: 'active' },
        seats: { used: 3, limit: 5 },
        projects: { used: 3, limit: null },
        scans: {
          total: 42,
          last30Days: 14,
          savedBrowserScans: 4,
          savedBrowserScansLimit: 10
        },
        apiTokens: { active: 2 },
        shareLinks: { active: 5 }
      })
    }

    if (path === '/api/billing/config') {
      return json({
        success: true,
        configured: true,
        prices: { monthly: true, annual: true }
      })
    }

    return json({ success: true })
  })

  return { createdScanBodies, graphRequests, projectScanRequests, workspaceScanRequests }
}

test.describe('Project-scoped scans and live workspace usage UI', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('Project A opens its own scan, Project B shows clean empty state, and rescan attaches project_id', async ({ page }) => {
    const { createdScanBodies, graphRequests, projectScanRequests, workspaceScanRequests } = await setupMockApi(page, { theme: 'dark' })

    // 1. Open Project A -> loads scan-alpha-1 only
    await page.goto('/en/w/ws-1/projects/proj-alpha/graph')
    await expect(page.getByTestId('project-workspace-view')).toBeVisible()
    await expect(page.getByTestId('workspace-empty')).toHaveCount(0)
    await expect.poll(() => graphRequests).toContain('scan-alpha-1')
    expect(graphRequests).not.toContain('scan-gamma-1')
    expect(projectScanRequests.some(r => r.startsWith('proj-alpha'))).toBe(true)
    expect(workspaceScanRequests).toHaveLength(0)
    await page.waitForTimeout(300)
    await maybeCapture(page, 'project-a-own-scan-dark.png')

    // 2. Open Project B (0 scans) -> shows clean empty state and NEVER loads scan-alpha-1 or scan-gamma-1
    graphRequests.length = 0
    await page.goto('/en/w/ws-1/projects/proj-beta/graph')
    await expect(page.getByTestId('workspace-empty')).toBeVisible()
    expect(graphRequests).toHaveLength(0)
    expect(projectScanRequests.some(r => r.startsWith('proj-beta'))).toBe(true)
    expect(workspaceScanRequests).toHaveLength(0)
    await page.waitForTimeout(200)
    await maybeCapture(page, 'project-b-empty-state-dark.png')

    // 3. Click empty-state CTA -> lands on open-project?projectId=proj-beta and sends project_id on Git scan
    const emptyCta = page.getByTestId('workspace-empty-scan-cta')
    await expect(emptyCta).toHaveAttribute('href', /projectId=proj-beta/)
    await emptyCta.click()
    await expect(page).toHaveURL(/\/en\/w\/ws-1\/new\?projectId=proj-beta/)

    // Trigger Git scan form and confirm project_id is attached
    const gitTab = page.getByRole('tab').nth(2)
    await expect(gitTab).toBeVisible()
    await gitTab.click()
    const urlInput = page.locator('input[type="url"]').first()
    await expect(urlInput).toBeVisible()
    await urlInput.fill('https://github.com/acme/mobile-checkout')
    await urlInput.press('Enter')

    await expect.poll(() => createdScanBodies.length).toBeGreaterThan(0)
    expect(createdScanBodies[0]?.project_id).toBe('proj-beta')
  })

  test('Plan & billing renders live workspace usage cards in dark, light, Urdu RTL, and Hindi', async ({ page }) => {
    // Dark mode (English)
    await setupMockApi(page, { theme: 'dark' })
    await page.goto('/en/w/ws-1/billing')
    await expect(page.getByTestId('workspace-usage-panel')).toBeVisible()
    await expect(page.getByTestId('usage-card-seats')).toContainText('3')
    await expect(page.getByTestId('usage-card-seats')).toContainText('/ 5')
    await expect(page.getByTestId('usage-card-projects')).toContainText('3')
    await expect(page.getByTestId('usage-card-saved-browser-scans')).toContainText('4')
    await expect(page.getByTestId('usage-card-saved-browser-scans')).toContainText('/ 10')
    await expect(page.getByTestId('usage-card-scans-30d')).toContainText('14')
    await expect(page.getByTestId('usage-card-api-tokens')).toContainText('2')
    await expect(page.getByTestId('usage-card-share-links')).toContainText('5')
    await expect(page.getByTestId('usage-progress-bar')).toHaveCount(2)
    await page.waitForTimeout(250)
    await maybeCapture(page, 'billing-usage-dark.png')

    // Light mode (English) via real theme toggle button
    const themeToggle = page.locator('[data-testid="theme-toggle"], button[aria-label*="theme" i], button[aria-label*="light" i], button[aria-label*="dark" i], button[aria-label*="mode" i]').first()
    await themeToggle.click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    await page.waitForTimeout(250)
    await maybeCapture(page, 'billing-usage-light.png')

    // Switch back to Dark mode for Urdu RTL & Hindi
    await themeToggle.click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await page.goto('/ur/w/ws-1/billing')
    await expect(page.getByTestId('workspace-usage-panel')).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
    await page.waitForTimeout(250)
    await maybeCapture(page, 'billing-usage-urdu-rtl.png')

    // Hindi (Dark)
    await page.goto('/hi/w/ws-1/billing')
    await expect(page.getByTestId('workspace-usage-panel')).toBeVisible()
    await page.waitForTimeout(250)
    await maybeCapture(page, 'billing-usage-hindi.png')
  })
})

  test('Dashboard Home project cards use server-aggregated scanCount and latestScanId', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const { projectScanRequests } = await setupMockApi(page, { theme: 'dark' })
    await page.goto('/en/w/ws-1')
    const cards = page.getByTestId('project-card')
    await expect(cards).toHaveCount(3)
    const alpha = cards.filter({ hasText: 'Payments Core' })
    const beta = cards.filter({ hasText: 'Mobile Checkout' })
    const gamma = cards.filter({ hasText: 'Analytics Pipeline' })
    await expect(alpha.getByTestId('project-scan-count')).toContainText('1 scan')
    await expect(gamma.getByTestId('project-scan-count')).toContainText('1 scan')
    await expect(beta.getByTestId('project-scan-count')).toHaveCount(0)
    await expect(beta).toContainText('No scans yet')
    await expect(alpha.getByTestId('project-open-map')).toHaveAttribute('href', /\/projects\/proj-alpha\/graph\?scan=scan-alpha-1/)
    await expect(gamma.getByTestId('project-open-map')).toHaveAttribute('href', /\/projects\/proj-gamma\/graph\?scan=scan-gamma-1/)
    await expect(beta.getByTestId('project-open-map')).not.toHaveAttribute('href', /scan=/)
    await page.getByTestId('project-open-map').first().scrollIntoViewIfNeeded()
    await page.waitForTimeout(300)
    await maybeCapture(page, 'projects-home-dark.png')

    await alpha.getByTestId('project-open-map').click()
    await expect(page).toHaveURL(/\/projects\/proj-alpha\/graph\?scan=scan-alpha-1/)
    await expect(page.getByTestId('project-workspace-view')).toBeVisible()
    await expect.poll(() => projectScanRequests.some(r => r.startsWith('proj-alpha'))).toBe(true)
    await expect(page.getByTestId('workspace-empty')).toHaveCount(0)
    await page.waitForTimeout(400)
    await maybeCapture(page, 'project-workspace-dark.png')
  })
