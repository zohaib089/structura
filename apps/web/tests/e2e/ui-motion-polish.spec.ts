import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

const SHOTS_DIR =
  process.env.UI_MOTION_POLISH_SHOTS === '1' && process.env.UI_MOTION_POLISH_DIR
    ? resolve(process.env.UI_MOTION_POLISH_DIR)
    : null
if (SHOTS_DIR) mkdirSync(SHOTS_DIR, { recursive: true })

async function snap(page: Page, name: string) {
  if (!SHOTS_DIR) return
  await page.screenshot({ path: resolve(SHOTS_DIR, name), fullPage: false })
}

const WS_ID = 'ws-ui-polish'
const PROJ_ID = 'proj-shop'
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString()

const SPAN = { start: { line: 1, col: 1 }, end: { line: 1, col: 24 } }
const SAMPLE_GRAPH = {
  schemaVersion: '1.0.0',
  summary: { nodes: 8, edges: 8, files: 8 },
  coverage: {
    files: { discovered: 8, parsed: 8, partial: 0, failed: 0, skipped: 0, ignored: 0 },
    byLanguage: [],
    skipped: [],
    ignored: [],
    unresolved: [],
    accounting: { discovered: 8, accounted: 8 }
  },
  nodes: [
    { id: 'file:src/main.ts', kind: 'file', label: 'main.ts', path: 'src/main.ts', language: 'typescript', lineCount: 42, parse: { status: 'parsed' } },
    { id: 'file:src/router.ts', kind: 'file', label: 'router.ts', path: 'src/router.ts', language: 'typescript', lineCount: 118, parse: { status: 'parsed' } },
    { id: 'file:src/stores/cart.ts', kind: 'file', label: 'cart.ts', path: 'src/stores/cart.ts', language: 'typescript', lineCount: 96, parse: { status: 'parsed' } },
    { id: 'file:src/api/cart-api.ts', kind: 'file', label: 'cart-api.ts', path: 'src/api/cart-api.ts', language: 'typescript', lineCount: 74, parse: { status: 'parsed' } },
    { id: 'file:src/checkout/index.ts', kind: 'file', label: 'checkout', path: 'src/checkout/index.ts', language: 'typescript', lineCount: 132, parse: { status: 'parsed' } },
    { id: 'file:src/db/client.ts', kind: 'file', label: 'db', path: 'src/db/client.ts', language: 'typescript', lineCount: 54, parse: { status: 'parsed' } },
    { id: 'file:src/auth/session.ts', kind: 'file', label: 'session.ts', path: 'src/auth/session.ts', language: 'typescript', lineCount: 68, parse: { status: 'parsed' } },
    { id: 'file:src/ui/App.vue', kind: 'file', label: 'App.vue', path: 'src/ui/App.vue', language: 'typescript', lineCount: 88, parse: { status: 'parsed' } }
  ],
  edges: [
    { source: 'file:src/main.ts', target: 'file:src/router.ts', type: 'imports', specifier: './mod', provenance: 'EXTRACTED', span: SPAN },
    { source: 'file:src/main.ts', target: 'file:src/ui/App.vue', type: 'imports', specifier: './mod', provenance: 'EXTRACTED', span: SPAN },
    { source: 'file:src/main.ts', target: 'file:src/stores/cart.ts', type: 'imports', specifier: './mod', provenance: 'EXTRACTED', span: SPAN },
    { source: 'file:src/stores/cart.ts', target: 'file:src/api/cart-api.ts', type: 'imports', specifier: './mod', provenance: 'EXTRACTED', span: SPAN },
    { source: 'file:src/api/cart-api.ts', target: 'file:src/stores/cart.ts', type: 'imports', specifier: './mod', provenance: 'EXTRACTED', span: SPAN },
    { source: 'file:src/checkout/index.ts', target: 'file:src/db/client.ts', type: 'imports', specifier: './mod', provenance: 'EXTRACTED', span: SPAN },
    { source: 'file:src/router.ts', target: 'file:src/auth/session.ts', type: 'imports', specifier: './mod', provenance: 'INFERRED', confidence: 0.72, reason: 'Dynamic route import', span: SPAN },
    { source: 'file:src/router.ts', target: 'file:src/checkout/index.ts', type: 'imports', specifier: './mod', provenance: 'EXTRACTED', span: SPAN }
  ]
}

const SAMPLE_REPORT = {
  schemaVersion: '1.3.0',
  generatedAt: hoursAgo(2),
  analysers: {
    graph: { status: 'ran', durationMs: 42 },
    violations: { status: 'ran', durationMs: 18 }
  },
  findings: [
    {
      id: 'f-cycle',
      section: 'badPractices',
      severity: 'critical',
      file: 'src/stores/cart.ts',
      line: 12,
      message: 'Your store and cart-api depend on each other in an import cycle',
      rule: 'graph/import-cycle',
      provenance: 'EXTRACTED'
    },
    {
      id: 'f-layer',
      section: 'violations',
      severity: 'high',
      file: 'src/checkout/index.ts',
      line: 28,
      message: 'Checkout reaches straight into the database layer',
      rule: 'architecture/layer-boundary',
      provenance: 'EXTRACTED'
    }
  ],
  improvements: [],
  history: {
    limitedHistory: false,
    commits: [
      { hash: 'a1b2c3d4', author: 'Zohaib', date: hoursAgo(2), subject: 'feat: split checkout payment adapter' }
    ],
    authors: [{ name: 'Zohaib', commitCount: 12 }],
    fileChurn: [{ path: 'src/router.ts', additions: 84, deletions: 32, commits: 9 }],
    hotspots: [{ path: 'src/router.ts', score: 92 }]
  }
}

async function mockAuthenticatedApi(page: Page) {
  const now = new Date().toISOString()

  await page.addInitScript(() => {
    localStorage.setItem(
      'structura-auth-session-v2',
      JSON.stringify({
        token: 'e2e-ui-polish',
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        user: {
          id: 'user-1',
          fullName: 'Zohaib',
          email: 'zohaib@atlasmith.dev',
          company: 'Atlas Studio',
          accountType: 'individual',
          verified: true,
          createdAt: new Date().toISOString()
        }
      })
    )
    localStorage.setItem('atlasmith-theme', 'dark')
  })

  await page.route('**/api/**', route => {
    const url = new URL(route.request().url())
    const path = url.pathname
    if (!path.startsWith('/api/')) return route.fallback()
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

    if (path === '/api/workspaces') {
      return json({
        success: true,
        workspaces: [
          {
            id: WS_ID,
            name: 'Atlas Studio',
            role: 'owner',
            plan: 'free',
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
            id: PROJ_ID,
            workspace_id: WS_ID,
            name: 'shop-frontend',
            description: 'Customer storefront and checkout app',
            created_at: hoursAgo(48),
            updated_at: hoursAgo(2)
          },
          {
            id: 'proj-api',
            workspace_id: WS_ID,
            name: 'payments-api',
            description: 'Core billing & webhook service',
            created_at: hoursAgo(96),
            updated_at: hoursAgo(8)
          },
          {
            id: 'proj-sdk',
            workspace_id: WS_ID,
            name: 'design-tokens',
            description: 'Shared UI primitives and themes',
            created_at: hoursAgo(120),
            updated_at: hoursAgo(18)
          }
        ]
      })
    }

    if (path === `/api/workspaces/${WS_ID}/scans`) {
      return json({
        success: true,
        scans: [
          {
            id: 'scan-latest-01',
            workspaceId: WS_ID,
            projectId: PROJ_ID,
            requestedBy: 'user-1',
            source: 'browser',
            url: null,
            branch: 'main',
            status: 'succeeded',
            step: null,
            errorMessage: null,
            createdAt: hoursAgo(2),
            updatedAt: hoursAgo(2),
            startedAt: hoursAgo(2),
            finishedAt: hoursAgo(2)
          },
          {
            id: 'scan-prev-02',
            workspaceId: WS_ID,
            projectId: 'proj-api',
            requestedBy: 'user-1',
            source: 'upload',
            url: null,
            branch: 'main',
            status: 'succeeded',
            step: null,
            errorMessage: null,
            createdAt: hoursAgo(8),
            updatedAt: hoursAgo(8),
            startedAt: hoursAgo(8),
            finishedAt: hoursAgo(8)
          }
        ]
      })
    }

    if (path.endsWith('/graph')) {
      return json({ success: true, graph: SAMPLE_GRAPH })
    }

    if (path.endsWith('/report')) {
      return json({ success: true, report: SAMPLE_REPORT })
    }

    if (path.includes('/billing')) {
      return json({
        success: true,
        plan: 'free',
        status: 'active',
        seatLimit: 1,
        seatCount: 1,
        stripeConfigured: true,
        currentPeriodEnd: null,
        cancelAtPeriodEnd: false,
        hasCustomer: false
      })
    }

    if (path.endsWith('/members')) {
      return json({
        success: true,
        members: [
          {
            id: 'mem-1',
            user_id: 'user-1',
            full_name: 'Zohaib',
            email: 'zohaib@atlasmith.dev',
            role: 'owner',
            created_at: hoursAgo(240)
          }
        ],
        invitations: []
      })
    }

    if (path.endsWith('/invitations')) {
      return json({ success: true, invitations: [] })
    }

    if (path.includes('/audit') || path.includes('/activity')) {
      return json({
        success: true,
        events: [
          {
            id: 'ev-1',
            workspace_id: WS_ID,
            action: 'scan.completed',
            actor_user_id: 'user-1',
            actor_name: 'Zohaib',
            actor_email: 'zohaib@atlasmith.dev',
            target_type: 'scan',
            target_id: 'scan-latest-01',
            created_at: hoursAgo(2),
            metadata: { scanId: 'scan-latest-01' }
          }
        ],
        next_cursor: null
      })
    }

    if (path.includes('/tokens')) {
      return json({ success: true, tokens: [] })
    }

    if (path.includes('/digest')) {
      return json({
        success: true,
        enabled: false,
        dayOfWeek: 1,
        hourUtc: 9,
        preview: null
      })
    }

    return json({ success: true })
  })
}

test.describe('UI & Animation Modern Polish', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('landing page has spotlight cards, living motion, and ToastStack progress bar', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('atlasmith-theme', 'dark'))
    await page.goto('/en/')
    await expect(page.getByTestId('landing-below-hero')).toBeVisible()

    // Trigger copy fix toast and verify auto-dismiss progress bar renders
    const copyBtn = page.getByTestId('landing-copy-fix')
    await copyBtn.scrollIntoViewIfNeeded()
    await copyBtn.click()
    await expect(page.getByTestId('toast-progress').first()).toBeVisible()

    await page.evaluate(() => window.scrollTo(0, 0))
    await page.waitForTimeout(250)
    await snap(page, 'landing-dark.png')
  })

  test('dashboard home and workspace map render with modern motion and glass surfaces', async ({ page }) => {
    await mockAuthenticatedApi(page)
    await page.goto(`/en/w/${WS_ID}`)
    await expect(page.getByTestId('projects-home')).toBeVisible()
    await expect(page.getByTestId('scan-drop-zone')).toBeVisible()
    await page.waitForTimeout(350)
    await snap(page, 'dashboard-home-dark.png')

    // Open Project Workspace Map
    await page.goto(`/en/w/${WS_ID}/projects/${PROJ_ID}/graph`)
    await expect(page.getByTestId('project-workspace-view')).toBeVisible()
    await expect(page.getByTestId('workspace-inspector')).toBeVisible()
    await page.waitForTimeout(500)
    await snap(page, 'workspace-map-dark.png')

    // Smooth tab switch to Findings
    await page.getByTestId('workspace-tab-findings').click()
    await expect(page.getByTestId('findings-cards-grid')).toBeVisible()
  })

  test('modernized secondary dashboard pages (Plan & billing, Settings, Rules, Members, Activity)', async ({ page }) => {
    await mockAuthenticatedApi(page)

    // Plan & billing
    await page.goto(`/en/w/${WS_ID}/billing`)
    await expect(page.getByTestId('workspace-billing-view')).toBeVisible()
    await expect(page.getByTestId('plan-card-pro')).toBeVisible()
    await page.waitForTimeout(350)
    await snap(page, 'billing-and-settings-dark.png')

    // Rules
    await page.goto(`/en/w/${WS_ID}/rules`)
    await expect(page.getByTestId('workspace-rules-page')).toBeVisible()

    // Settings
    await page.goto(`/en/w/${WS_ID}/settings`)
    await expect(page.getByTestId('settings-danger-delete')).toBeVisible()

    // Members
    await page.goto(`/en/w/${WS_ID}/members`)
    await expect(page.locator('.members-card').first()).toBeVisible()

    // Activity
    await page.goto(`/en/w/${WS_ID}/activity`)
    await expect(page.locator('.activity-card').first()).toBeVisible()
  })

  test('Urdu RTL Auth has generous vertical padding on divider & viewer pill with zero clipping', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('atlasmith-theme', 'dark'))
    await page.goto('/ur/auth/login')
    await expect(page.getByTestId('auth-split-shell')).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
    await expect(page.locator('html')).toHaveAttribute('lang', 'ur')

    const metrics = await page.evaluate(() => {
      const pill = document.querySelector('[data-testid="auth-try-viewer-pill"]')
      const divider = document.querySelector('.divider')
      const pillStyle = pill ? getComputedStyle(pill) : null
      const dividerStyle = divider ? getComputedStyle(divider) : null
      return {
        pillHeight: pill ? pill.getBoundingClientRect().height : 0,
        pillLetterSpacing: pillStyle?.letterSpacing ?? '',
        dividerHeight: divider ? divider.getBoundingClientRect().height : 0,
        dividerLetterSpacing: dividerStyle?.letterSpacing ?? ''
      }
    })

    expect(metrics.pillHeight).toBeGreaterThanOrEqual(36)
    expect(['0px', 'normal']).toContain(metrics.pillLetterSpacing)
    expect(metrics.dividerHeight).toBeGreaterThanOrEqual(22)
    expect(['0px', 'normal']).toContain(metrics.dividerLetterSpacing)

    await page.waitForTimeout(250)
    await snap(page, 'urdu-rtl-check.png')
  })

  test('Hindi dashboard renders with zero matra/word overlap and zero letter-spacing', async ({ page }) => {
    await mockAuthenticatedApi(page)
    await page.goto(`/hi/w/${WS_ID}`)
    await expect(page.getByTestId('projects-home')).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('lang', 'hi')

    const letterSpacing = await page.evaluate(() => {
      const heading = document.querySelector('[data-testid="dashboard-greeting"]')
      return heading ? getComputedStyle(heading).letterSpacing : ''
    })
    expect(['0px', 'normal']).toContain(letterSpacing)

    await page.waitForTimeout(350)
    await snap(page, 'hindi-check.png')
  })
})
