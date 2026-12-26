import { expect, test, type Page } from '@playwright/test'
import { strToU8, zipSync } from 'fflate'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

// Optional screenshot capture: set RULES_RAW_YAML_SHOTS_DIR=<dir>.
const shotsDir = process.env.RULES_RAW_YAML_SHOTS_DIR || ''

async function maybeShot(page: Page, filename: string) {
  if (!shotsDir) return
  await page.addStyleTag({ content: '.toast-stack { display: none !important; }' })
  await page.mouse.move(0, 0)
  await page.evaluate(() => {
    window.scrollTo({ top: 0, behavior: 'instant' })
    document.querySelectorAll<HTMLElement>('*').forEach(el => {
      if (el.scrollTop) el.scrollTop = 0
    })
  })
  await page.waitForTimeout(500)
  mkdirSync(shotsDir, { recursive: true })
  await page.screenshot({ path: join(shotsDir, filename), fullPage: false })
}

const now = new Date().toISOString()

const initialSavedYaml = [
  '# Atlasmith architecture rules',
  'architecture:',
  '  defaultPolicy: deny-undeclared',
  '  layers:',
  '    - name: ui',
  '      paths:',
  '        - "src/ui/**"',
  '      allow:',
  '        - api',
  '      deny:',
  '        - db',
  '    - name: api',
  '      paths:',
  '        - "src/api/**"',
  '      allow:',
  '        - db',
  '    - name: db',
  '      paths:',
  '        - "src/db/**"',
  '      allow: []',
  ''
].join('\n')

const customEditedYaml = [
  'architecture:',
  '  defaultPolicy: allow-undeclared',
  '  layers:',
  '    - name: ui',
  '      paths:',
  '        - "src/ui/**"',
  '        - "packages/components/**"',
  '      deny:',
  '        - db',
  '    - name: db',
  '      paths:',
  '        - "src/db/**"',
  '      policy: deny-undeclared',
  ''
].join('\n')

function makeFixtureZipWithoutConfig() {
  const archive = zipSync({
    'demo-app/package.json': strToU8(JSON.stringify({ name: 'demo-app', version: '1.0.0' })),
    'demo-app/src/ui/app.ts': strToU8("import { query } from '../db/client'\nexport const run = () => query()\n"),
    'demo-app/src/db/client.ts': strToU8('export function query() { return 42 }\n')
  })
  return {
    name: 'demo-app.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from(archive)
  }
}

async function setupMockWorkspace(
  page: Page,
  options: { theme?: 'dark' | 'light'; savedRulesYaml?: string | null } = {}
) {
  const { theme = 'dark', savedRulesYaml = initialSavedYaml } = options
  let currentRules: string | null = savedRulesYaml
  const savedGraphs: unknown[] = []
  const putPayloads: string[] = []
  let rulesGetCount = 0

  await page.addInitScript(t => {
    localStorage.setItem('atlasmith-theme', t)
    localStorage.setItem(
      'structura-auth-session-v2',
      JSON.stringify({
        token: 'e2e-token',
        expiresAt: new Date(Date.now() + 3600e3).toISOString(),
        user: {
          id: 'user-1',
          fullName: 'Zohaib Khan',
          email: 'zohaib@example.test',
          company: 'Atlasmith',
          accountType: 'team',
          verified: true,
          createdAt: new Date().toISOString()
        }
      })
    )
  }, theme)

  const workspaces = [{ id: 'ws-1', name: 'Core Platform', role: 'owner', plan: 'pro', created_at: now, updated_at: now }]
  const projects = [{ id: 'proj-1', name: 'Checkout API', description: 'Core payment orchestration', created_at: now, updated_at: now }]

  await page.route('**/api/**', route => {
    const req = route.request()
    const url = new URL(req.url())
    if (!url.pathname.startsWith('/api/')) return route.fallback()
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

    if (/\/workspaces\/[^/]+\/rules$/.test(url.pathname)) {
      if (req.method() === 'GET') {
        rulesGetCount += 1
        return json({
          success: true,
          rulesYaml: currentRules,
          updatedAt: currentRules ? now : null,
          updatedBy: currentRules ? 'user-1' : null
        })
      }
      if (req.method() === 'PUT') {
        const body = req.postDataJSON() as { rulesYaml?: string }
        currentRules = body.rulesYaml ?? ''
        putPayloads.push(currentRules)
        return json({ success: true, rulesYaml: currentRules, updatedAt: now, updatedBy: 'user-1' })
      }
    }

    if (url.pathname === '/api/workspaces/ws-1/scans/browser' && req.method() === 'POST') {
      const body = req.postDataJSON()
      savedGraphs.push(body)
      return json(
        {
          success: true,
          scan: {
            id: 'scan-browser-rules-1',
            workspaceId: 'ws-1',
            projectId: 'default',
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
        },
        201
      )
    }

    if (url.pathname === '/api/workspaces/ws-1/scans/scan-browser-rules-1') {
      return json({
        success: true,
        scan: {
          id: 'scan-browser-rules-1',
          workspaceId: 'ws-1',
          projectId: 'default',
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
      })
    }

    if (url.pathname === '/api/workspaces/ws-1/scans/scan-browser-rules-1/graph') {
      return json({ success: true, graph: savedGraphs[0] ?? { schemaVersion: '1.0.0', nodes: [], edges: [] } })
    }

    if (url.pathname === '/api/workspaces/ws-1/scans/scan-browser-rules-1/report') {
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

    if (url.pathname === '/api/auth/me') {
      return json({
        success: true,
        user: {
          id: 'user-1',
          fullName: 'Zohaib Khan',
          email: 'zohaib@example.test',
          company: 'Atlasmith',
          accountType: 'team',
          verified: true
        }
      })
    }
    if (url.pathname === '/api/workspaces') return json({ success: true, workspaces })
    if (/\/workspaces\/[^/]+\/entitlements$/.test(url.pathname)) {
      return json({ success: true, entitlements: { scope: 'hosted', plan: 'pro', limits: { projects: 50, scansPerMonth: 500, seats: 25 } } })
    }
    if (/\/workspaces\/[^/]+\/projects$/.test(url.pathname)) return json({ success: true, projects })
    if (/\/workspaces\/[^/]+\/scans$/.test(url.pathname)) return json({ success: true, scans: [] })
    if (/\/workspaces\/[^/]+\/members$/.test(url.pathname)) return json({ success: true, members: [] })
    return json({ success: true })
  })

  return {
    getSavedGraphs: () => savedGraphs,
    getPutPayloads: () => putPayloads,
    getRulesGetCount: () => rulesGetCount
  }
}

test.describe('Rules Raw YAML editor mode and browser scan workspace rules auto-apply', () => {
  test('toggles Raw YAML mode, validates live, saves edited YAML, and preserves custom YAML when switching back', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const state = await setupMockWorkspace(page, { theme: 'dark' })

    await page.goto('/en/w/ws-1/rules', { waitUntil: 'networkidle' })
    await expect(page.getByTestId('rules-mode-toggle')).toBeVisible()

    // Switch to Raw YAML editor mode
    await page.getByTestId('rules-mode-raw').click()
    await expect(page.getByTestId('rules-raw-editor-panel')).toBeVisible()
    await expect(page.getByTestId('rules-yaml-valid-badge')).toBeVisible()

    // Capture dark-mode Raw YAML screenshot if requested
    await maybeShot(page, 'rules-raw-yaml-dark.png')

    // Introduce invalid YAML -> inline rose alert + Save disabled
    const textarea = page.getByTestId('rules-raw-textarea')
    await textarea.fill('architecture:\n  layers:\n    - name: ui\n      match: "src/**"\n')
    await expect(page.getByTestId('rules-yaml-invalid-badge')).toBeVisible()
    await expect(page.getByTestId('rules-yaml-validation-error')).toBeVisible()
    await expect(page.getByTestId('rules-save-workspace')).toBeDisabled()

    // Fix with valid custom YAML -> Valid badge + Save enabled -> Save to workspace
    await textarea.fill(customEditedYaml)
    await expect(page.getByTestId('rules-yaml-valid-badge')).toBeVisible()
    await expect(page.getByTestId('rules-save-workspace')).toBeEnabled()
    await page.getByTestId('rules-save-workspace').click()
    await expect.poll(() => state.getPutPayloads().length).toBe(1)
    expect(state.getPutPayloads()[0]).toBe(customEditedYaml)

    // Switch back to Visual builder -> custom YAML preserved notice shown without data loss
    await page.getByTestId('rules-mode-visual').click()
    await expect(page.getByTestId('rules-custom-preserved-notice')).toBeVisible()
    await page.getByTestId('rules-keep-raw-yaml').click()
    await expect(textarea).toHaveValue(customEditedYaml)
  })

  test('renders Raw YAML editor cleanly in light mode and Urdu RTL with LTR textarea', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await setupMockWorkspace(page, { theme: 'light' })
    await page.goto('/en/w/ws-1/rules', { waitUntil: 'networkidle' })
    await page.getByTestId('rules-mode-raw').click()
    await expect(page.getByTestId('rules-raw-textarea')).toBeVisible()
    await maybeShot(page, 'rules-raw-yaml-light.png')

    // Urdu RTL (dark mode)
    await setupMockWorkspace(page, { theme: 'dark' })
    await page.goto('/ur/w/ws-1/rules', { waitUntil: 'networkidle' })
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
    await page.getByTestId('rules-mode-raw').click()
    const textarea = page.getByTestId('rules-raw-textarea')
    await expect(textarea).toBeVisible()
    await expect(textarea).toHaveAttribute('dir', 'ltr')
    await maybeShot(page, 'rules-raw-yaml-urdu-rtl.png')
  })

  test('auto-applies saved workspace rules on local browser zip scan and shows Applied workspace rules status', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const state = await setupMockWorkspace(page, { theme: 'dark', savedRulesYaml: initialSavedYaml })

    await page.goto('/en/w/ws-1/new', { waitUntil: 'networkidle' })
    await expect(page.getByTestId('open-project-panel')).toBeVisible()
    await page.getByRole('tab', { name: /zip/i }).click()

    const zipInput = page.locator('[data-testid="open-zip-source"] input[type="file"]')
    await zipInput.setInputFiles(makeFixtureZipWithoutConfig())

    // Wait for completion toast carrying "Applied workspace rules" and navigation to saved scan
    await expect(page.locator('.toast-stack .toast-item__title').filter({ hasText: /Applied workspace rules/i })).toBeVisible({ timeout: 60000 })
    await page.waitForURL(/\/scans\/scan-browser-rules-1/, { timeout: 60000 })

    expect(state.getRulesGetCount()).toBeGreaterThanOrEqual(1)
    expect(state.getSavedGraphs().length).toBe(1)
    const graph = state.getSavedGraphs()[0] as { nodes?: unknown[]; architecture?: { modules?: unknown[] } }
    expect(Array.isArray(graph.nodes) && graph.nodes.length > 0).toBe(true)
  })
})
