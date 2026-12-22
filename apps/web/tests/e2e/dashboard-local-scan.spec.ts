import { expect, test, type Page } from '@playwright/test'
import { zipSync, strToU8 } from 'fflate'

const CAPTURE_DIR = process.env.CAPTURE_SHOTS || null
const REPORT_SHOTS = process.env.BROWSER_SCAN_REPORT_SHOTS || null
const REAL_ZIP = process.env.REAL_ZIP_PATH || null

async function shootToolbar(page: Page, dir: string, tag: string) {
  await page.waitForTimeout(800)
  await page.screenshot({ path: dir + '/' + tag + '-graph-full.png' })
  const box = await page.getByTestId('graph-view-report').boundingBox()
  if (!box) return
  const x = Math.max(0, box.x - 520)
  await page.screenshot({ path: dir + '/' + tag + '-toolbar-crop.png', clip: { x, y: Math.max(0, box.y - 24), width: Math.min(1280 - x, 760), height: 80 } })
}

function makeMacOsFixtureZip(): { name: string; mimeType: string; buffer: Buffer } {
  const bytes = zipSync({
    '__MACOSX/frontend/._package.json': strToU8('mac metadata'),
    '__MACOSX/frontend/src/._app.ts': strToU8('mac metadata'),
    '._frontend': strToU8('root appledouble'),
    'frontend/package.json': strToU8('{"name":"frontend","type":"module"}'),
    'frontend/src/._helper.ts': strToU8('appledouble'),
    'frontend/src/helper.ts': strToU8('export function greet(name: string) { return "hi " + name }\n'),
    'frontend/src/app.ts': strToU8('import { greet } from "./helper"\nexport const msg = greet("atlasmith")\n')
  })
  return { name: 'frontend.zip', mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) }
}

interface SavedState {
  reportMissing?: boolean
  savedGraph: { nodes: Array<{ id?: string; path?: string; kind?: string }>; edges: Array<unknown> } | null
  savedScan: Record<string, unknown> | null
}

async function setupDashboard(page: Page, options: { hitLimit?: boolean } = {}): Promise<SavedState> {
  await page.addInitScript(() => {
    localStorage.setItem(
      'structura-auth-session-v2',
      JSON.stringify({
        token: 'e2e-token',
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
      })
    )
  })

  const now = new Date().toISOString()
  const state: SavedState = { savedGraph: null, savedScan: null }

  await page.route('**/api/**', async (route) => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    if (!path.startsWith('/api/')) return route.fallback()
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

    if (path === '/api/workspaces') {
      return json({
        success: true,
        workspaces: [{ id: 'workspace-1', name: 'Atlasmith', role: 'owner', plan: 'free', created_at: now, updated_at: now }]
      })
    }
    if (path === '/api/workspaces/workspace-1/plan') {
      return json({
        success: true,
        plan: 'free',
        limits: { serverScans: false, monthlyServerScans: 0, monthlyServerScansPerSeat: null, savedBrowserScans: 3 },
        serverScansThisMonth: 0,
        savedBrowserScans: options.hitLimit ? 3 : 1,
        usage: { month: '2026-12', serverScans: 0, savedBrowserScans: options.hitLimit ? 3 : 1, seats: 1 },
        features: {},
        billing: { configured: true, status: null, interval: null, seatLimit: null, currentPeriodEnd: null, hasCustomer: false }
      })
    }
    if (path === '/api/workspaces/workspace-1/projects') {
      return json({ success: true, projects: [] })
    }
    if (path === '/api/workspaces/workspace-1/scans/browser' && req.method() === 'POST') {
      if (options.hitLimit) {
        return json(
          {
            success: false,
            code: 'PLAN_LIMIT_REACHED',
            plan: 'free',
            limit: 3,
            used: 3,
            message: 'Free workspaces can save up to 3 browser scans.'
          },
          403
        )
      }
      const raw = req.postData() ?? '{}'
      state.savedGraph = JSON.parse(raw) as SavedState['savedGraph']
      state.savedScan = {
        id: 'scan-browser-1',
        workspaceId: 'workspace-1',
        requestedBy: 'user-1',
        source: 'browser',
        url: null,
        branch: null,
        status: 'succeeded',
        step: null,
        errorMessage: null,
        createdAt: now,
        updatedAt: now,
        startedAt: now,
        finishedAt: now
      }
      return json({ success: true, scan: state.savedScan }, 201)
    }
    if (path === '/api/workspaces/workspace-1/scans') {
      return json({ success: true, scans: state.savedScan ? [state.savedScan] : [] })
    }
    if (path === '/api/workspaces/workspace-1/scans/scan-browser-1') {
      return json({ success: true, scan: state.savedScan })
    }
    if (path === '/api/workspaces/workspace-1/scans/scan-browser-1/graph') {
      return json({ success: true, graph: state.savedGraph })
    }
    if (path === '/api/workspaces/workspace-1/scans/scan-browser-1/report') {
      if (state.reportMissing) return json({ success: false, message: 'Report is not available for this scan.' }, 404)
      return json({
        success: true,
        report: {
          schemaVersion: '1.3.0',
          generatedAt: now,
          analysers: {},
          history: null,
          findings: [],
          improvements: []
        }
      })
    }
    return json({ success: true })
  })

  return state
}

test.describe('dashboard local Folder & Zip scan on Free workspace', () => {
  test('scans a macOS zip locally in the browser, strips single root folder, saves to workspace, and opens the report', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const state = await setupDashboard(page)
    await page.goto('/en/w/workspace-1/new', { waitUntil: 'networkidle' })
    await expect(page.getByTestId('open-project-panel')).toBeVisible()

    if (CAPTURE_DIR) {
      await page.screenshot({ path: CAPTURE_DIR + '/desktop-folder-tab.png' })
      const box = await page.getByTestId('open-project-panel').boundingBox()
      if (box) {
        await page.screenshot({
          path: CAPTURE_DIR + '/crops/open-project-controls.png',
          clip: {
            x: Math.max(0, box.x - 8),
            y: Math.max(0, box.y - 8),
            width: Math.min(1280, box.width + 16),
            height: Math.min(420, box.height + 16)
          }
        })
      }
    }

    await page.getByRole('tab', { name: /zip/i }).click()
    const zipInput = page.locator('[data-testid="open-zip-source"] input[type="file"]')
    await zipInput.setInputFiles(REAL_ZIP ? REAL_ZIP : makeMacOsFixtureZip())

    await page.waitForURL(/\/scans\/scan-browser-1/, { timeout: 60000 })
    expect(state.savedGraph).not.toBeNull()
    const nodes = state.savedGraph!.nodes
    const fileNodes = nodes.filter(n => typeof n.path === 'string' && n.path.length > 0)
    const badNodes = fileNodes.filter(n => n.path!.includes('__MACOSX') || n.path!.split('/').some(s => s.startsWith('._')))
    const prefixedNodes = fileNodes.filter(n => n.path!.startsWith('frontend/'))
    expect(nodes.length).toBeGreaterThan(0)
    expect(badNodes).toHaveLength(0)
    expect(prefixedNodes).toHaveLength(0)

    if (CAPTURE_DIR) {
      await page.waitForTimeout(1200)
      await page.screenshot({ path: CAPTURE_DIR + '/desktop-saved-scan-report.png' })
      console.log('REAL_ZIP_GRAPH_SUMMARY', JSON.stringify({
        nodes: nodes.length,
        edges: state.savedGraph!.edges.length,
        macosxNodes: badNodes.length,
        frontendPrefixed: prefixedNodes.length,
        fileNodes: fileNodes.length, sample: fileNodes.slice(0, 6).map(n => n.path)
      }))
    }
  })

  test('new browser scan opens the Project Report and toggles Graph <-> View report', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await setupDashboard(page)
    await page.goto('/en/w/workspace-1/new', { waitUntil: 'networkidle' })
    await page.getByRole('tab', { name: /zip/i }).click()
    await page.locator('[data-testid="open-zip-source"] input[type="file"]').setInputFiles(makeMacOsFixtureZip())
    await page.waitForURL(/\/scans\/scan-browser-1$/, { timeout: 60000 })
    await expect(page.getByText('We could not load this report')).toHaveCount(0)
    await page.goto('/en/w/workspace-1/projects/default/scans/scan-browser-1/graph', { waitUntil: 'networkidle' })
    const viewReport = page.getByTestId('graph-view-report')
    await expect(viewReport).toBeVisible({ timeout: 15000 })
    await expect(page.getByTestId('starter-config-open')).toBeVisible()
    if (REPORT_SHOTS) await shootToolbar(page, REPORT_SHOTS, 'en')
    await viewReport.click()
    await page.waitForURL(/\/scans\/scan-browser-1$/, { timeout: 15000 })
    await expect(page.getByText('We could not load this report')).toHaveCount(0)
    if (REPORT_SHOTS) {
      await page.goto('/ur/w/workspace-1/projects/default/scans/scan-browser-1/graph', { waitUntil: 'networkidle' })
      await expect(page.getByTestId('graph-view-report')).toBeVisible({ timeout: 15000 })
      await shootToolbar(page, REPORT_SHOTS, 'ur')
    }
  })

  test('browser scan report URL with no report (404) redirects to the graph without the connection error', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const state = await setupDashboard(page)
    await page.goto('/en/w/workspace-1/new', { waitUntil: 'networkidle' })
    await page.getByRole('tab', { name: /zip/i }).click()
    await page.locator('[data-testid="open-zip-source"] input[type="file"]').setInputFiles(makeMacOsFixtureZip())
    await page.waitForURL(/\/scans\/scan-browser-1$/, { timeout: 60000 })
    state.reportMissing = true
    await page.goto('/en/w/workspace-1/projects/default/scans/scan-browser-1', { waitUntil: 'networkidle' })
    await page.waitForURL(/\/scans\/scan-browser-1\/graph$/, { timeout: 15000 })
    await expect(page.getByText('We could not load this report')).toHaveCount(0)
    await expect(page.getByTestId('graph-level-toggle')).toBeVisible({ timeout: 15000 })
    await expect(page.getByTestId('graph-view-report')).toHaveCount(0)
  })

  test('shows NoticeDialog with upgrade link on 403 PLAN_LIMIT_REACHED (desktop and mobile)', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await setupDashboard(page, { hitLimit: true })
    await page.goto('/en/w/workspace-1/new', { waitUntil: 'networkidle' })
    await page.getByRole('tab', { name: /zip/i }).click()
    await page.locator('[data-testid="open-zip-source"] input[type="file"]').setInputFiles(makeMacOsFixtureZip())

    const dialog = page.getByTestId('notice-dialog')
    await expect(dialog).toBeVisible({ timeout: 30000 })
    await expect(dialog).toContainText('3')
    const upgradeLink = page.getByTestId('notice-dialog-upgrade')
    await expect(upgradeLink).toBeVisible()
    await expect(upgradeLink).toHaveAttribute('href', '/en/w/workspace-1/billing')

    if (CAPTURE_DIR) {
      await page.screenshot({ path: CAPTURE_DIR + '/desktop-plan-limit-dialog.png' })
      const box = await dialog.boundingBox()
      if (box) {
        await page.screenshot({
          path: CAPTURE_DIR + '/crops/plan-limit-dialog.png',
          clip: {
            x: Math.max(0, box.x - 16),
            y: Math.max(0, box.y - 16),
            width: Math.min(1280, box.width + 32),
            height: Math.min(800, box.height + 32)
          }
        })
      }
    }

    await page.getByTestId('notice-dialog-close').click()
    await expect(dialog).toBeHidden()

    // Mobile viewport check
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/en/w/workspace-1/new', { waitUntil: 'networkidle' })
    await expect(page.getByTestId('open-project-panel')).toBeVisible()
    if (CAPTURE_DIR) {
      await page.screenshot({ path: CAPTURE_DIR + '/mobile-folder-tab.png' })
    }
    await page.getByRole('tab', { name: /zip/i }).click()
    await page.locator('[data-testid="open-zip-source"] input[type="file"]').setInputFiles(makeMacOsFixtureZip())
    await expect(dialog).toBeVisible({ timeout: 30000 })
    if (CAPTURE_DIR) {
      await page.screenshot({ path: CAPTURE_DIR + '/mobile-plan-limit-dialog.png' })
    }
  })
})
