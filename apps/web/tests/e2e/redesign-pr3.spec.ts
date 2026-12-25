import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

const SHOTS_DIR = process.env.REDESIGN_PR3_SHOTS ? resolve(process.env.REDESIGN_PR3_SHOTS) : null
if (SHOTS_DIR) mkdirSync(SHOTS_DIR, { recursive: true })

async function snap(page: Page, name: string) {
  if (!SHOTS_DIR) return
  await page.screenshot({ path: resolve(SHOTS_DIR, name), fullPage: false })
}

const WS_ID = 'ws-redesign-pr3'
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
      severity: 'critical',
      file: 'src/checkout/index.ts',
      line: 28,
      message: 'Checkout reaches straight into the database layer',
      rule: 'architecture/layer-boundary',
      provenance: 'EXTRACTED'
    },
    {
      id: 'f-hotspot',
      section: 'history',
      severity: 'high',
      file: 'src/router.ts',
      message: 'router.ts is a hotspot that many files rely on',
      rule: 'history/hotspot',
      provenance: 'INFERRED'
    },
    {
      id: 'f-unused',
      section: 'removals',
      severity: 'low',
      file: 'src/auth/session.ts',
      message: 'Legacy session helper appears unused',
      rule: 'graph/unused-export',
      provenance: 'EXTRACTED'
    }
  ],
  improvements: [],
  history: {
    limitedHistory: false,
    commits: [
      { hash: 'a1b2c3d4', author: 'Zohaib', date: hoursAgo(2), subject: 'feat: split checkout payment adapter' },
      { hash: 'e5f6a7b8', author: 'Zohaib', date: hoursAgo(14), subject: 'fix: guard cart hydration on refresh' }
    ],
    authors: [{ name: 'Zohaib', commitCount: 12 }],
    fileChurn: [{ path: 'src/router.ts', additions: 84, deletions: 32, commits: 9 }],
    hotspots: [
      { path: 'src/router.ts', score: 92 },
      { path: 'src/stores/cart.ts', score: 74 }
    ]
  }
}

async function mockWorkspaceApi(
  page: Page,
  opts: { emptyScans?: boolean; failGraphOnce?: boolean } = {}
) {
  const now = new Date().toISOString()
  let graphFailed = false

  await page.addInitScript(() => {
    localStorage.setItem(
      'structura-auth-session-v2',
      JSON.stringify({
        token: 'e2e-pr3',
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
            name: 'Acme workspace',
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

    if (path === `/api/workspaces/${WS_ID}/projects`) {
      return json({
        success: true,
        projects: [
          {
            id: PROJ_ID,
            workspace_id: WS_ID,
            name: 'shop-web',
            description: 'Storefront web application',
            created_at: hoursAgo(72),
            updated_at: hoursAgo(2)
          }
        ]
      })
    }

    if (path === `/api/workspaces/${WS_ID}/scans`) {
      if (opts.emptyScans) {
        return json({ success: true, scans: [] })
      }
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
            projectId: PROJ_ID,
            requestedBy: 'user-1',
            source: 'git',
            url: 'https://github.com/acme/shop-web',
            branch: 'release/v2',
            status: 'succeeded',
            step: null,
            errorMessage: null,
            createdAt: hoursAgo(26),
            updatedAt: hoursAgo(26),
            startedAt: hoursAgo(26),
            finishedAt: hoursAgo(26)
          }
        ]
      })
    }

    if (path.endsWith('/graph')) {
      if (opts.failGraphOnce && !graphFailed) {
        graphFailed = true
        return json({ success: false, message: 'Temporary graph service outage' }, 503)
      }
      return json({ success: true, graph: SAMPLE_GRAPH })
    }

    if (path.endsWith('/report')) {
      return json({ success: true, report: SAMPLE_REPORT })
    }

    if (path.includes('/file-meta')) {
      return json({ success: true, summary: 'Handles shopping cart state and API synchronization.' })
    }

    return json({ success: true })
  })
}

test.describe('Redesign PR 3 — Project Workspace (Map | Findings | History)', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
  })

  test('renders full-width Nucleus Map, Inspector Drawer, Findings, and History views', async ({ page }) => {
    await mockWorkspaceApi(page)
    await page.goto(`/en/w/${WS_ID}/projects/${PROJ_ID}/graph`)

    await expect(page.getByTestId('workspace-topbar')).toBeVisible()
    await expect(page.getByTestId('workspace-project-name')).toHaveText('shop-web')
    await expect(page.getByTestId('workspace-inspector')).toBeVisible()
    await expect(page.getByTestId('inspector-critical-pill')).toContainText('2 critical')
    await expect(page.getByTestId('inspector-finding-detail')).toBeVisible()
    await expect(page.locator('.vue-flow')).toBeVisible()

    // Let layout settle before capturing dark Map + Inspector screenshot
    await page.waitForTimeout(400)
    await snap(page, 'workspace-map-dark.png')

    // Capture zoomed crop of the map toolbar / zoom pad / controls
    if (SHOTS_DIR) {
      const paneBox = await page.locator('.ws-canvas-pane').boundingBox()
      if (paneBox) {
        await page.screenshot({
          path: resolve(SHOTS_DIR, 'workspace-controls-zoom.png'),
          clip: { x: paneBox.x, y: paneBox.y, width: paneBox.width, height: 148 }
        })
      }
    }

    // Copy fix triggers toast feedback
    await page.getByTestId('inspector-copy-fix').click()
    await expect(page.locator('[data-toast-region]').first()).toContainText('Copied')

    // Collapse & expand inspector drawer
    await page.getByTestId('inspector-collapse-btn').click()
    await expect(page.getByTestId('workspace-inspector')).toHaveCount(0)
    await page.getByTestId('inspector-expand-btn').click()
    await expect(page.getByTestId('workspace-inspector')).toBeVisible()

    // Switch to Findings view
    await page.getByTestId('workspace-tab-findings').click()
    await expect(page.getByTestId('workspace-findings-view')).toBeVisible()
    await expect(page.getByTestId('findings-cards-grid').locator('article')).toHaveCount(4)
    await page.waitForTimeout(250)
    await snap(page, 'workspace-findings-dark.png')

    // Filter findings
    await page.getByTestId('findings-search-input').fill('checkout')
    await expect(page.getByTestId('findings-cards-grid').locator('article')).toHaveCount(1)
    await page.getByTestId('findings-search-input').fill('')

    // Switch to History view
    await page.getByTestId('workspace-tab-history').click()
    await expect(page.getByTestId('workspace-history-view')).toBeVisible()
    await expect(page.getByTestId('history-snapshots-list').locator('li')).toHaveCount(2)

    // Snapshot selector switches scan and notifies via toast
    await page.getByTestId('workspace-snapshot-select').selectOption('scan-prev-02')
    await expect(page.locator('[data-toast-region]').first()).toContainText('Switched scan snapshot.')

    // Rescan CTA navigates to the scan flow
    await page.getByTestId('workspace-rescan-btn').click()
    await expect(page).toHaveURL(new RegExp(`/en/w/${WS_ID}/new`))
  })

  test('renders branded empty state when project has no scans', async ({ page }) => {
    await mockWorkspaceApi(page, { emptyScans: true })
    await page.goto(`/en/w/${WS_ID}/projects/${PROJ_ID}/graph`)
    await expect(page.getByTestId('workspace-empty')).toBeVisible()
    await expect(page.getByTestId('workspace-empty-scan-cta')).toHaveAttribute('href', `/en/w/${WS_ID}/new?projectId=${PROJ_ID}`)
  })

  test('renders ErrorState fallback on failure and recovers on Retry', async ({ page }) => {
    await mockWorkspaceApi(page, { failGraphOnce: true })
    await page.goto(`/en/w/${WS_ID}/projects/${PROJ_ID}/graph`)
    await expect(page.getByTestId('workspace-error')).toBeVisible()
    await page.getByTestId('workspace-error').getByRole('button', { name: /retry/i }).click()
    await expect(page.getByTestId('workspace-map-shell')).toBeVisible()
  })

  test('renders Urdu RTL workspace cleanly with zero horizontal overflow', async ({ page }) => {
    await mockWorkspaceApi(page)
    await page.goto(`/ur/w/${WS_ID}/projects/${PROJ_ID}/graph`)
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
    await expect(page.locator('html')).toHaveAttribute('lang', 'ur')
    await expect(page.getByTestId('workspace-inspector')).toBeVisible()
    await page.waitForTimeout(400)
    await snap(page, 'workspace-urdu-rtl.png')

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(overflow).toBeLessThanOrEqual(2)
  })

  test('renders Hindi workspace cleanly with zero horizontal overflow', async ({ page }) => {
    await mockWorkspaceApi(page)
    await page.goto(`/hi/w/${WS_ID}/projects/${PROJ_ID}/graph`)
    await expect(page.locator('html')).toHaveAttribute('lang', 'hi')
    await expect(page.getByTestId('workspace-inspector')).toBeVisible()
    await page.waitForTimeout(400)
    await snap(page, 'workspace-hindi.png')

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(overflow).toBeLessThanOrEqual(2)
  })
})
