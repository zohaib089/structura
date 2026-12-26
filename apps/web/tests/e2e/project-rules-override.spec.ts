import { expect, test, type Page } from '@playwright/test'
import { strToU8, zipSync } from 'fflate'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

// Optional screenshot capture: set PROJECT_RULES_SHOTS_DIR=<dir>.
const shotsDir = process.env.PROJECT_RULES_SHOTS_DIR || ''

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

const projectYaml = initialSavedYaml.replaceAll('name: ui', 'name: frontend').replaceAll('src/ui/**', 'src/frontend/**')

async function setupMockWorkspace(
  page: Page,
  options: { theme?: 'dark' | 'light'; savedRulesYaml?: string | null; role?: 'owner' | 'member' } = {}
) {
  const { theme = 'dark', savedRulesYaml = initialSavedYaml, role = 'owner' } = options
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

  const workspaces = [{ id: 'ws-1', name: 'Core Platform', role, plan: 'pro', created_at: now, updated_at: now }]
  const projects = [
    { id: 'proj-1', name: 'Checkout API', description: 'Core payment orchestration', created_at: now, updated_at: now },
    { id: 'proj-2', name: 'Storefront', description: 'Customer storefront', created_at: now, updated_at: now }
  ]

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
            projectId: 'proj-1',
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
          projectId: 'proj-1',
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


async function setup(page: Page, options: { theme?: 'dark' | 'light'; role?: 'owner' | 'member'; override?: boolean } = {}) {
  const base = await setupMockWorkspace(page, options)
  const overrides: Record<string, string> = options.override === false ? {} : { 'proj-1': projectYaml }
  const calls: string[] = []
  let reject: { status: number; code: string } | null = null
  const events = [
    { id: 'ev-1', actor_user_id: 'user-1', action: 'project.rules.updated', target_type: 'project', target_id: 'proj-1', details: { projectId: 'proj-1', byteLength: 300 }, created_at: now },
    { id: 'ev-2', actor_user_id: 'user-1', action: 'project.rules.cleared', target_type: 'project', target_id: 'proj-2', details: { projectId: 'proj-2' }, created_at: now }
  ]
  await page.route('**/api/workspaces/ws-1/**', route => {
    const req = route.request()
    const url = new URL(req.url())
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    const match = /^\/api\/workspaces\/ws-1\/projects\/([^/]+)\/rules$/.exec(url.pathname)
    if (match) {
      const id = match[1]!
      const method = req.method()
      calls.push(method + ' ' + id)
      if (method === 'PUT') {
        if (reject) return json({ success: false, code: reject.code, message: 'Rejected' }, reject.status)
        overrides[id] = (req.postDataJSON() as { rulesYaml: string }).rulesYaml
      }
      if (method === 'DELETE') delete overrides[id]
      const override = overrides[id]
      return json({
        success: true,
        source: override ? 'project' : 'workspace',
        rulesYaml: override ?? initialSavedYaml,
        updatedAt: now,
        hasProjectOverride: Boolean(override)
      })
    }
    if (url.pathname === '/api/workspaces/ws-1/rules') calls.push(req.method() + ' workspace')
    if (url.pathname === '/api/workspaces/ws-1/members') {
      return json({ success: true, members: [{ id: 'user-1', full_name: 'Zohaib Khan', email: 'zohaib@example.test', role: 'owner', created_at: now }] })
    }
    if (url.pathname === '/api/workspaces/ws-1/audit') {
      const action = url.searchParams.get('action')
      return json({ success: true, events: events.filter(e => !action || e.action === action), next_cursor: null })
    }
    return route.fallback()
  })
  return {
    ...base,
    overrides,
    calls,
    rejectSaves(value: { status: number; code: string } | null) { reject = value }
  }
}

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
  await page.waitForTimeout(600)
  mkdirSync(shotsDir, { recursive: true })
  await page.screenshot({ path: join(shotsDir, filename), fullPage: false })
}

function fixtureZip(withRepoRules = false) {
  const files: Record<string, Uint8Array> = {
    'demo-app/package.json': strToU8(JSON.stringify({ name: 'demo-app', version: '1.0.0' })),
    'demo-app/src/ui/app.ts': strToU8("import { query } from '../db/client'\nexport const run = () => query()\n"),
    'demo-app/src/db/client.ts': strToU8('export function query() { return 42 }\n')
  }
  if (withRepoRules) files['demo-app/atlasmith.yml'] = strToU8(initialSavedYaml)
  return { name: 'demo-app.zip', mimeType: 'application/zip', buffer: Buffer.from(zipSync(files)) }
}

test.describe('Project architecture rules overrides', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
  })

  test('switches to a project, saves and clears an override with fallback to workspace defaults', async ({ page }) => {
    const state = await setup(page)
    page.on('dialog', dialog => { throw new Error('Unexpected dialog: ' + dialog.message()) })
    await page.goto('/en/w/ws-1/rules')
    const scope = page.getByTestId('rules-scope-select')
    await expect(scope).toBeVisible({ timeout: 15000 })
    await scope.selectOption('proj-2')
    await expect(page.getByTestId('rules-project-source')).toHaveText('Inherited from workspace')
    await expect(page.getByTestId('rules-clear-project')).toHaveCount(0)

    await page.getByTestId('rules-mode-raw').click()
    const editor = page.getByTestId('rules-raw-textarea')
    await expect(editor).toHaveValue(initialSavedYaml)
    await editor.fill(customEditedYaml)

    state.rejectSaves({ status: 400, code: 'INVALID_RULES_YAML' })
    await page.getByTestId('rules-save-project').click()
    await expect(page.getByTestId('rules-save-error')).toContainText('The server rejected the rules as invalid')
    state.rejectSaves({ status: 413, code: 'RULES_YAML_TOO_LARGE' })
    await page.getByTestId('rules-save-project').click()
    await expect(page.getByTestId('rules-save-error')).toContainText('64 KiB')
    state.rejectSaves(null)

    await page.getByTestId('rules-save-project').click()
    await expect(page.getByTestId('rules-project-source')).toHaveText('Project override')
    await expect(page.getByRole('status', { name: 'Success: Project override saved' })).toBeVisible()
    expect(state.overrides['proj-2']).toBe(customEditedYaml)

    await page.getByTestId('rules-clear-project').click()
    await expect(page.getByTestId('rules-clear-confirm')).toBeVisible()
    expect(state.calls).not.toContain('DELETE proj-2')
    await page.getByTestId('rules-clear-cancel').click()
    await page.getByTestId('rules-clear-project').click()
    await page.getByTestId('rules-clear-confirm-button').click()
    await expect(page.getByTestId('rules-project-source')).toHaveText('Inherited from workspace')
    await expect(editor).toHaveValue(initialSavedYaml)
    expect(state.calls).toContain('DELETE proj-2')

    await scope.selectOption('')
    await expect(page.getByTestId('rules-saved-badge')).toContainText('Saved to workspace')
    await expect(editor).toHaveValue(initialSavedYaml)
    expect(state.calls.filter(c => c.endsWith('workspace') && !c.startsWith('GET'))).toEqual([])
  })

  test('members can view project rules but cannot change them', async ({ page }) => {
    await setup(page, { role: 'member' })
    await page.goto('/en/w/ws-1/rules')
    await page.getByTestId('rules-scope-select').selectOption('proj-1', { timeout: 15000 })
    await expect(page.getByTestId('rules-project-source')).toHaveText('Project override')
    await expect(page.getByTestId('rules-readonly-notice')).toContainText('Only workspace owners and admins')
    await expect(page.getByTestId('rules-save-project')).toHaveCount(0)
    await expect(page.getByTestId('rules-clear-project')).toHaveCount(0)
  })

  for (const variant of [
    { locale: 'en', theme: 'dark', project: 'proj-1', label: 'Project override', shot: 'project-rules-override-dark.png' },
    { locale: 'en', theme: 'light', project: 'proj-2', label: 'Inherited from workspace', shot: 'project-rules-inherited-light.png' },
    { locale: 'ur', theme: 'dark', project: 'proj-1', label: 'پروجیکٹ کے مخصوص قواعد', shot: 'project-rules-override-urdu-rtl.png' }
  ] as const) {
    test('renders ' + variant.locale + ' ' + variant.theme + ' project rules', async ({ page }) => {
      await setup(page, { theme: variant.theme })
      await page.goto('/' + variant.locale + '/w/ws-1/rules')
      const scope = page.getByTestId('rules-scope-select')
      await scope.selectOption(variant.project, { timeout: 15000 })
      await expect(page.getByTestId('rules-project-source')).toHaveText(variant.label)
      await expect(page.locator('html')).toHaveAttribute('data-theme', variant.theme)
      await expect(page.getByTestId('dashboard-sidebar')).toBeVisible()
      if (variant.locale === 'ur') {
        await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
        expect((await page.getByTestId('dashboard-sidebar').boundingBox())!.x).toBeGreaterThan(1000)
        await expect(scope).toHaveCSS('padding-left', '38px')
        await expect(page.getByTestId('rules-yaml')).toHaveAttribute('dir', 'ltr')
      }
      await maybeShot(page, variant.shot)
    })
  }

  for (const variant of [
    { name: 'project override', project: 'proj-1', repo: false, label: 'Applied project rules' },
    { name: 'inherited workspace rules', project: 'proj-2', repo: false, label: 'Applied workspace rules' },
    { name: 'repository rules', project: 'proj-1', repo: true, label: 'Applied repo atlasmith.yml' },
    { name: 'no selected project', project: '', repo: false, label: 'Applied workspace rules' }
  ]) {
    test('browser scan applies ' + variant.name, async ({ page }) => {
      const state = await setup(page)
      await page.goto('/en/w/ws-1/new' + (variant.project ? '?projectId=' + variant.project : ''), { waitUntil: 'networkidle' })
      await expect(page.getByTestId('open-project-panel')).toBeVisible()
      await page.getByRole('tab', { name: /zip/i }).click()
      await page.locator('[data-testid="open-zip-source"] input[type="file"]').setInputFiles(fixtureZip(variant.repo))
      await expect(page.getByText(variant.label, { exact: false }).first()).toBeVisible({ timeout: 60000 })
      await page.waitForURL(/\/scans\/scan-browser-rules-1/, { timeout: 60000 })
      if (variant.project) {
        expect(state.calls).toContain('GET ' + variant.project)
        expect(state.calls).not.toContain('GET workspace')
      } else {
        expect(state.calls).toContain('GET workspace')
      }
      expect(state.getSavedGraphs()).toHaveLength(1)
    })
  }

  test('activity log labels and filters project rules events', async ({ page }) => {
    await setup(page)
    await page.goto('/en/w/ws-1/activity')
    const updated = page.locator('[data-action="project.rules.updated"]')
    const cleared = page.locator('[data-action="project.rules.cleared"]')
    await expect(updated).toContainText('Zohaib Khan saved architecture rules for', { timeout: 15000 })
    await expect(updated).toContainText('Checkout API')
    await expect(updated).toContainText('Project rules updated')
    await expect(cleared).toContainText('Storefront')
    await expect(cleared).toContainText('Project rules override cleared')
    await page.getByTestId('activity-action-filter').selectOption('project.rules.cleared')
    await expect(updated).toHaveCount(0)
    await expect(cleared).toBeVisible()

    await page.goto('/ur/w/ws-1/activity')
    await expect(page.locator('[data-action="project.rules.updated"]')).toContainText('پروجیکٹ کے قواعد اپ ڈیٹ کیے گئے', { timeout: 15000 })
  })
})
