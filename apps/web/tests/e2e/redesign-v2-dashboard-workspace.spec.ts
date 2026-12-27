import { expect, test, type Page } from '@playwright/test'
import { mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const shotsEnabled = process.env.REDESIGN_V2_WORKSPACE_SHOTS === '1'
const shotsDir = process.env.REDESIGN_V2_WORKSPACE_SHOTS_DIR || 'test-results/redesign-v2-workspace-shots'

async function maybeShot(page: Page, filename: string) {
  if (!shotsEnabled) return
  mkdirSync(shotsDir, { recursive: true })
  await page.mouse.move(720, 890)
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(700)
  await page.screenshot({ path: join(shotsDir, filename), fullPage: false, animations: 'allow' })
}

const now = new Date().toISOString()
const webRoot = resolve(import.meta.dirname ?? '.', '../..')
const graph = JSON.parse(readFileSync(resolve(webRoot, 'tests/e2e/fixtures/dense-graph.test-only.json'), 'utf8'))

const findings = [
  {
    id: 'f-drift',
    section: 'violations',
    severity: 'critical',
    file: 'src/main.ts',
    line: 1,
    message: 'Architecture drift: "main" depends on "session" against the declared rules.',
    rule: 'architecture/deny-list',
    provenance: 'INFERRED'
  },
  {
    id: 'f-high',
    section: 'violations',
    severity: 'high',
    file: 'src/router/index.ts',
    message: 'Router is a busy connection point.',
    rule: 'graph/hotspot',
    provenance: 'EXTRACTED'
  },
  {
    id: 'f-medium',
    section: 'violations',
    severity: 'medium',
    file: 'src/stores/session.ts',
    message: 'Session and sign-in may loop.',
    rule: 'graph/cycle',
    provenance: 'INFERRED'
  },
  {
    id: 'f-unused',
    section: 'removals',
    severity: 'low',
    file: 'src/App.vue',
    message: 'File is not imported by any other file in the graph.',
    rule: 'graph/unused-file',
    provenance: 'INFERRED'
  }
]

async function mockApp(page: Page, options: { theme?: 'dark' | 'light'; activeSubscriptionDelete?: boolean } = {}) {
  const theme = options.theme ?? 'dark'
  await page.addInitScript(t => {
    localStorage.setItem('atlasmith-theme', t)
    if (!sessionStorage.getItem('e2e-init')) {
      localStorage.removeItem('atlasmith-dashboard-sidebar-collapsed')
      sessionStorage.setItem('e2e-init', '1')
    }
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

  const workspaces = [
    { id: 'ws-1', name: 'Core Platform', role: 'owner', plan: 'pro', created_at: now, updated_at: now },
    { id: 'ws-2', name: 'Sandbox Labs', role: 'owner', plan: 'free', created_at: now, updated_at: now }
  ]
  const projects = [
    { id: 'proj-1', name: 'Checkout API', description: 'Core payment & order orchestration', created_at: now, updated_at: now },
    { id: 'proj-2', name: 'Web Dashboard', description: 'Customer portal frontend', created_at: now, updated_at: now }
  ]
  const scans = [
    {
      id: 'scan-1',
      workspaceId: 'ws-1',
      projectId: 'proj-1',
      requestedBy: 'user-1',
      source: 'browser',
      url: 'checkout-api',
      branch: 'main',
      status: 'succeeded',
      step: null,
      errorMessage: null,
      createdAt: now,
      updatedAt: now,
      startedAt: now,
      finishedAt: now
    }
  ]

  await page.route('**/api/**', route => {
    const url = new URL(route.request().url())
    if (!url.pathname.startsWith('/api/')) return route.fallback()
    const method = route.request().method()
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

    if (method === 'DELETE' && url.pathname.endsWith('/workspaces/ws-1') && options.activeSubscriptionDelete) {
      return json(
        {
          success: false,
          code: 'ACTIVE_SUBSCRIPTION',
          message: "Cancel this workspace's active subscription in Plan & billing before deleting the workspace."
        },
        409
      )
    }

    if (url.pathname.endsWith('/workspaces')) return json({ success: true, workspaces })
    if (url.pathname.endsWith('/projects')) return json({ success: true, projects })
    if (url.pathname.endsWith('/scans/scan-1/report')) {
      return json({
        success: true,
        report: {
          schemaVersion: '1.3.0',
          generatedAt: now,
          analysers: {},
          history: null,
          findings,
          improvements: []
        }
      })
    }
    if (url.pathname.endsWith('/scans/scan-1/graph')) return json({ success: true, graph })
    if (url.pathname.endsWith('/scans/scan-1')) return json({ success: true, scan: scans[0] })
    if (url.pathname.endsWith('/scans')) return json({ success: true, scans })
    if (url.pathname.includes('/tokens')) return json({ success: true, tokens: [] })
    if (url.pathname.includes('/weekly-digest')) return json({ success: true, config: { enabled: false, weekday: 1, hourUtc: 9, recipients: [] } })
    return json({ success: true })
  })
}

async function openWorkspace(page: Page, locale = 'en', theme: 'dark' | 'light' = 'dark') {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await mockApp(page, { theme })
  await page.goto('/' + locale + '/w/ws-1/projects/proj-1/graph?scan=scan-1')
  await expect(page.getByTestId('workspace-inspector')).toBeVisible({ timeout: 15000 })
  await expect(page.getByTestId('graph-canvas')).toHaveAttribute('data-ready', 'true', { timeout: 20000 })
  await expect.poll(async () => (await page.getByTestId('dashboard-sidebar').boundingBox())?.width).toBe(68)
}

async function captureControls(page: Page) {
  if (!shotsEnabled) return
  mkdirSync(shotsDir, { recursive: true })
  await page.mouse.move(720, 890)
  const selectors = ['.graph-level-bar', '.ws-page .floating-bar', '.ws-page .vue-flow__panel.zoom', '.ws-page footer.status']
  const images: { data: string; width: number; height: number }[] = []
  for (const selector of selectors) {
    const locator = page.locator(selector).first()
    await expect(locator).toBeVisible()
    const box = (await locator.boundingBox())!
    const buffer = await locator.screenshot({ animations: 'allow' })
    images.push({ data: buffer.toString('base64'), width: Math.ceil(box.width), height: Math.ceil(box.height) })
  }
  const sheet = await page.context().newPage()
  try {
    const width = Math.max(...images.map(image => image.width)) + 48
    const height = images.reduce((sum, image) => sum + image.height, 0) + 48 + 20 * (images.length - 1)
    await sheet.setViewportSize({ width, height })
    await sheet.setContent(
      '<html><body style="margin:0;padding:24px;background:#05070b;display:flex;flex-direction:column;align-items:flex-start;gap:20px;box-sizing:border-box">' +
      images.map(image => '<img style="display:block;width:' + image.width + 'px;height:' + image.height + 'px" src="data:image/png;base64,' + image.data + '">').join('') +
      '</body></html>'
    )
    await sheet.evaluate(() => Promise.all(Array.from(document.images).map(image => image.decode())))
    await sheet.screenshot({ path: join(shotsDir, '04-workspace-controls-legend-crop.png'), fullPage: true })
  } finally {
    await sheet.close()
  }
}

for (const theme of ['dark', 'light'] as const) {
  test('Redesign v2 Workspace shows traveling pulses, legend and distinct severities in ' + theme + ' mode', async ({ page }) => {
    await openWorkspace(page, 'en', theme)
    const workspace = page.getByTestId('project-workspace-view')
    const pulse = workspace.getByTestId('workspace-edge-pulse').first()
    await expect(pulse).toBeAttached()
    const motion = await pulse.evaluate(el => {
      const style = getComputedStyle(el)
      const track = el.closest<HTMLElement>('.graph-pulse-track')!
      const edge = [...document.querySelectorAll<HTMLElement>('.vue-flow__edge')].find(e => e.dataset.id === track.dataset.edgeId)
      const base = edge?.querySelector('.vue-flow__edge-path')
      const animations = el.getAnimations()
      const frames = animations.flatMap(a => (a.effect as KeyframeEffect).getKeyframes())
      return {
        animations: animations.length,
        properties: [...new Set(frames.flatMap(f => Object.keys(f).filter(k => !['offset', 'computedOffset', 'easing', 'composite'].includes(k))))].sort(),
        pointerEvents: style.pointerEvents,
        samePath: track.dataset.path === base?.getAttribute('d'),
        transform: style.transform
      }
    })
    expect(motion.animations).toBe(1)
    expect(motion.properties).toEqual(['opacity', 'transform'])
    expect(motion.pointerEvents).toBe('none')
    expect(motion.samePath).toBe(true)
    await expect.poll(() => pulse.evaluate(el => getComputedStyle(el).transform)).not.toBe(motion.transform)

    const living = workspace.getByTestId('workspace-living-nucleus')
    await expect(living).toBeAttached()
    const orbits = living.locator('.living-nucleus__orbit')
    await expect(orbits).toHaveCount(2)
    await expect(orbits.first()).toHaveCSS('animation-name', /^living-nucleus-orbit/)
    await expect(living.locator('.living-nucleus__halo')).toHaveCSS('animation-name', /^living-nucleus-core/)
    await expect(living).toHaveCSS('pointer-events', 'none')

    const legend = workspace.getByTestId('edge-style-legend')
    await expect(legend).toBeVisible()
    for (const label of ['Found in the code', 'Likely', "Couldn't confirm"]) {
      await expect(legend).toContainText(label)
    }
    const legendFits = await legend.evaluate(el => {
      const footer = el.closest('footer')!.getBoundingClientRect()
      const items = Array.from(el.querySelectorAll('.edge-key')).map(item => item.getBoundingClientRect())
      return items.every((item, i) =>
        item.top >= footer.top - 1 && item.bottom <= footer.bottom + 1 &&
        item.left >= footer.left - 1 && item.right <= footer.right + 1 &&
        items.every((other, j) => i === j || item.right <= other.left + 1 || other.right <= item.left + 1 ||
          item.bottom <= other.top + 1 || other.bottom <= item.top + 1)
      )
    })
    expect(legendFits).toBe(true)

    const inspector = page.getByTestId('workspace-inspector')
    const colors: string[] = []
    const icons: string[] = []
    for (const [severity, word] of [['critical', 'Critical'], ['high', 'High'], ['medium', 'Medium'], ['low', 'Low']]) {
      const badge = inspector.locator('.ws-finding .ws-sev--' + severity).first()
      await expect(badge).toContainText(word!)
      await expect(badge.locator('svg')).toBeVisible()
      colors.push(await badge.evaluate(el => getComputedStyle(el).color))
      icons.push((await badge.locator('svg').getAttribute('class')) ?? '')
    }
    expect(new Set(colors).size).toBe(4)
    expect(new Set(icons).size).toBe(4)

    for (const selector of ['.floating-bar', '.vue-flow__panel.zoom']) {
      const filter = await workspace.locator(selector).first().evaluate(el => getComputedStyle(el).backdropFilter)
      expect(filter).toContain('blur')
    }
    await expect(workspace.locator('.ws-code').first()).toBeVisible()
    await maybeShot(page, theme === 'dark' ? '01-workspace-dark.png' : '02-workspace-light.png')
    if (theme === 'dark') await captureControls(page)

    const zoom = () => page.evaluate(() => Number(/scale\(([\d.]+)\)/.exec(document.querySelector('.vue-flow__transformationpane')?.getAttribute('style') ?? '')?.[1] ?? NaN))
    const before = await zoom()
    expect(Number.isFinite(before)).toBe(true)
    await workspace.getByTestId('zoom-in').click()
    await expect.poll(zoom).toBeGreaterThan(before)
    await workspace.getByTestId('zoom-fit').click()

    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(pulse).toBeHidden()
    await expect.poll(() => living.evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0)
    await expect(living.locator('.living-nucleus__halo')).toBeVisible()
    await expect(workspace.locator('.vue-flow__edge-path').first()).toBeVisible()
  })
}

test('Redesign v2 Workspace confirms copying and marking fixes and shows scan progress', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await mockApp(page)
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/**/scans/scan-1/graph*', async route => {
    await gate
    await route.fallback()
  })
  await page.goto('/en/w/ws-1/projects/proj-1/graph?scan=scan-1')
  const progress = page.getByTestId('workspace-scan-progress')
  await expect(progress).toBeVisible({ timeout: 15000 })
  await expect(progress.getByRole('progressbar')).toBeVisible()
  release()

  const inspector = page.getByTestId('workspace-inspector')
  await expect(inspector).toBeVisible({ timeout: 15000 })
  await expect(progress).toHaveCount(0)
  const finding = page.getByTestId('inspector-finding-f-drift')
  const copy = finding.getByTestId('inspector-copy-fix')
  await copy.click()
  await expect(copy).toHaveText('Copied')
  await expect(copy).toHaveClass(/is-copied/)
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('src/main.ts')
  await expect(finding.locator('.ws-code')).toBeVisible()

  const fixed = finding.getByTestId('inspector-mark-fixed')
  await fixed.click()
  await expect(finding).toHaveClass(/is-fixed/)
  await expect(fixed).toHaveAttribute('aria-pressed', 'true')
  await expect(finding.getByTestId('workspace-fixed-badge')).toHaveText('Marked as fixed')
  await expect(finding.getByTestId('workspace-fixed-badge')).toHaveCSS('color', 'rgb(85, 223, 176)')
  await expect(page.locator('.ws-page .edge-heal').first()).toBeAttached()

  await page.getByTestId('workspace-tab-findings').click()
  const findingsView = page.getByTestId('workspace-findings-view')
  await expect(findingsView.getByTestId('workspace-fixed-badge')).toHaveText('Marked as fixed')
  await findingsView.locator('.ws-fcard.is-fixed .is-fixed-action').click()
  await expect(findingsView.getByTestId('workspace-fixed-badge')).toHaveCount(0)

  await page.getByTestId('workspace-tab-map').click()
  await page.getByTestId('workspace-rescan-btn').click()
  await expect(page).not.toHaveURL(/\/projects\/proj-1\/graph/)
});

test('Redesign v2 Workspace mirrors Urdu RTL with readable non-Latin typography', async ({ page }) => {
  await openWorkspace(page, 'ur', 'dark')
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  const sidebar = (await page.getByTestId('dashboard-sidebar').boundingBox())!
  const inspector = (await page.getByTestId('workspace-inspector').boundingBox())!
  const canvas = (await page.locator('.ws-canvas-pane').boundingBox())!
  expect(Math.round(sidebar.x + sidebar.width)).toBe(1440)
  expect(inspector.x).toBeLessThan(canvas.x)
  expect(canvas.x + canvas.width).toBeLessThanOrEqual(sidebar.x + 1)

  const workspace = page.getByTestId('project-workspace-view')
  const legend = workspace.getByTestId('edge-style-legend')
  await expect(legend).toContainText('کوڈ میں ملا')
  await expect(legend).toContainText('ممکنہ')
  await expect(legend).toContainText('تصدیق نہیں ہو سکی')
  await expect(workspace.locator('.ws-code').first()).toHaveCSS('direction', 'ltr')

  const problems = await workspace.evaluate(el => {
    const issues: string[] = []
    const elements = Array.from(el.querySelectorAll<HTMLElement>(
      '.ws-sev, .ws-btn, .ws-lbl, .ws-finding__title, .ws-inspector__title, .edge-key, .sev-key, .graph-level-toggle button'
    ))
    for (const item of elements) {
      const style = getComputedStyle(item)
      if (style.letterSpacing !== 'normal' && parseFloat(style.letterSpacing) !== 0) issues.push('letter spacing: ' + item.textContent)
      if (style.textTransform !== 'none') issues.push('text transform: ' + item.textContent)
      if (parseFloat(style.lineHeight) < parseFloat(style.fontSize) * 1.6) issues.push('line height: ' + item.textContent)
    }
    const groups = ['.status-edges', '.ws-finding__actions', '.status']
    for (const group of groups) {
      for (const container of Array.from(el.querySelectorAll<HTMLElement>(group))) {
        const children = Array.from(container.children).filter(child => {
          const box = child.getBoundingClientRect()
          return box.width > 2 && box.height > 2 && getComputedStyle(child).visibility !== 'hidden'
        })
        for (let i = 0; i < children.length; i++) {
          for (let j = i + 1; j < children.length; j++) {
            const a = children[i]!.getBoundingClientRect()
            const b = children[j]!.getBoundingClientRect()
            if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
                Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) {
              issues.push('overlap: ' + group + ': ' + children[i]!.textContent + ' / ' + children[j]!.textContent)
            }
          }
        }
      }
    }
    const footer = el.querySelector('footer.status')!.getBoundingClientRect()
    for (const item of Array.from(el.querySelectorAll('.status-edges .edge-key, .status-severity .sev-key'))) {
      const box = item.getBoundingClientRect()
      if (box.top < footer.top - 1 || box.bottom > footer.bottom + 1 || box.left < footer.left - 1 || box.right > footer.right + 1) {
        issues.push('clipped legend: ' + item.textContent)
      }
    }
    return issues
  })
  expect(problems).toEqual([])
  const footer = (await workspace.locator('footer.status').boundingBox())!
  expect(footer.y + footer.height).toBeLessThanOrEqual(901)
  await maybeShot(page, '03-workspace-urdu-rtl.png')

  await page.goto('/hi/w/ws-1/projects/proj-1/graph?scan=scan-1')
  await expect(page.getByTestId('workspace-inspector')).toBeVisible({ timeout: 15000 })
  await expect(page.getByTestId('edge-style-legend')).toContainText('कोड में मिला')
  await expect(page.locator('.ws-inspector .ws-finding .ws-sev').first()).toHaveCSS('letter-spacing', /^(0px|normal)$/)
});
