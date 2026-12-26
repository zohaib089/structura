import { expect, test, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

const shotsDir = process.env.REDESIGN_V2_HOME_SHOTS_DIR?.trim() || ''

test.use({ viewport: { width: 1440, height: 900 }, reducedMotion: 'no-preference' })

async function setup(page: Page, theme: 'dark' | 'light' = 'dark') {
  await page.addInitScript(t => {
    localStorage.setItem('atlasmith-theme', t)
    localStorage.setItem('structura-theme', t)
    localStorage.setItem('structura-auth-session-v2', JSON.stringify({
      token: 'e2e-token',
      expiresAt: new Date(Date.now() + 3600e3).toISOString(),
      user: { id: 'user-1', fullName: 'Zohaib Khan', email: 'zohaib@example.test', company: 'Atlasmith', accountType: 'team', verified: true, createdAt: new Date().toISOString() }
    }))
  }, theme)

  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
  const now = ago(0)
  const health = [
    { projectId: 'proj-payments', projectName: 'Payments Core', description: 'Ledger and settlement API', latestScanId: 'scan-payments' as string | null, latestScanAt: ago(12) as string | null, scanCount: 8, ruleBreaks: 0, circularLinks: 0, hotspots: 0, qualityScore: 96 as number | null, healthStatus: 'healthy' },
    { projectId: 'proj-analytics', projectName: 'Analytics Pipeline', description: 'Warehouse ingestion workers', latestScanId: 'scan-analytics', latestScanAt: ago(60), scanCount: 5, ruleBreaks: 0, circularLinks: 2, hotspots: 3, qualityScore: 78, healthStatus: 'attention' },
    { projectId: 'proj-billing', projectName: 'Billing Gateway', description: 'Invoices and payment routing', latestScanId: 'scan-billing', latestScanAt: ago(180), scanCount: 3, ruleBreaks: 4, circularLinks: 1, hotspots: 2, qualityScore: 52, healthStatus: 'critical' },
    { projectId: 'proj-mobile', projectName: 'Mobile Checkout', description: 'New checkout service', latestScanId: null, latestScanAt: null, scanCount: 0, ruleBreaks: 0, circularLinks: 0, hotspots: 0, qualityScore: null, healthStatus: 'unscanned' }
  ]
  const projects = health.map(h => ({
    id: h.projectId, name: h.projectName, description: h.description, scanCount: h.scanCount,
    latestScanId: h.latestScanId, latestScanAt: h.latestScanAt, created_at: ago(600), updated_at: ago(600)
  }))
  const scans = health.slice(0, 3).map(h => ({
    id: h.latestScanId, workspaceId: 'ws-1', projectId: h.projectId, requestedBy: 'user-1',
    source: 'browser', url: h.projectName, branch: 'main', status: 'succeeded', step: null,
    errorMessage: null, createdAt: h.latestScanAt, updatedAt: h.latestScanAt,
    startedAt: h.latestScanAt, finishedAt: h.latestScanAt
  }))
  const state = { fail: false, requests: 0 }

  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (!path.startsWith('/api/')) return route.fallback()
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (path === '/api/workspaces') return json({ success: true, workspaces: [{ id: 'ws-1', name: 'Core Platform', role: 'owner', plan: 'pro', created_at: now, updated_at: now }] })
    if (path === '/api/workspaces/ws-1/projects') return json({ success: true, projects })
    if (path === '/api/workspaces/ws-1/health') {
      state.requests++
      if (state.fail) return json({ success: false, message: 'Unavailable' }, 503)
      return json({
        success: true,
        totals: { totalProjects: 4, projectsWithScans: 3, totalScans: 16, latestScanAt: health[0]!.latestScanAt, totalRuleBreaks: 4, totalCircularLinks: 3, totalHotspots: 5, averageQualityScore: 75.3 },
        projects: health.map(h => Object.fromEntries(Object.entries(h).filter(([key]) => key !== 'description')))
      })
    }
    if (path.endsWith('/rules')) return json({ success: true, rulesYaml: null, updatedAt: null, updatedBy: null })
    if (path.endsWith('/members')) return json({ success: true, members: [] })
    return json({ success: true, projects: [], members: [], invitations: [], events: [], scans, tokens: [] })
  })
  return state
}


async function openHome(page: Page, locale: 'en' | 'ur' | 'hi' = 'en') {
  await page.goto('/' + locale + '/w/ws-1')
  await expect(page.getByTestId('workspace-health-metrics')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('project-card')).toHaveCount(4)
  await expect(page.getByTestId('recent-scan-row')).toHaveCount(3)
}

async function capture(page: Page, filename: string) {
  if (!shotsDir) return
  mkdirSync(shotsDir, { recursive: true })
  await page.mouse.move(0, 0)
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(700)
  await page.screenshot({ path: join(shotsDir, filename), fullPage: false, animations: 'disabled' })
}

for (const theme of ['dark', 'light'] as const) {
  test('Redesign v2 Dashboard Home renders glass surfaces and live health in ' + theme + ' mode', async ({ page }) => {
    const state = await setup(page, theme)
    await openHome(page)
    expect(state.requests).toBeGreaterThan(0)
    const home = page.getByTestId('projects-home')
    const drop = page.getByTestId('scan-drop-zone')
    const strip = page.getByTestId('workspace-health')
    await expect(strip).toHaveAttribute('data-health-source', 'live')
    for (const [id, value] of [
      ['health-total-projects', '4'], ['health-projects-with-scans', '3'], ['health-total-scans', '16'],
      ['health-total-rule-breaks', '4'], ['health-total-circular-links', '3'],
      ['health-total-hotspots', '5'], ['health-average-quality', '75.3/100']
    ]) await expect(strip.getByTestId(id!)).toHaveText(value!)

    for (const surface of [drop, strip, page.getByTestId('project-card').first(), page.getByTestId('projects-recent-scans'), page.getByTestId('recent-scan-row').first()]) {
      await expect(surface).toHaveCSS('background-image', /gradient/)
    }
    await expect(drop).toHaveCSS('backdrop-filter', /blur/)
    await expect(strip).toHaveCSS('backdrop-filter', /blur/)

    const pills = page.getByTestId('project-health-status')
    await expect(pills).toHaveText(['Healthy', 'Needs attention', 'Critical', 'Unscanned'])
    const icons = await pills.locator('svg[aria-hidden="true"]').evaluateAll(nodes => nodes.map(n => n.innerHTML))
    expect(new Set(icons).size).toBe(4)

    const orbits = home.locator('.dash-drop__art .nucleus-art__orbit, .dash-card__mini .nucleus-art__orbit')
    await expect(orbits).toHaveCount(5)
    for (const orbit of await orbits.all()) await expect(orbit).toHaveCSS('animation-name', 'am-orbit-spin')
    await expect.poll(async () => (await page.getByTestId('dashboard-sidebar').boundingBox())?.width).toBe(220)
    await capture(page, theme === 'dark' ? '01-dashboard-home-dark.png' : '02-dashboard-home-light.png')

    if (theme === 'dark') {
      await drop.dispatchEvent('dragover')
      await expect(drop).toHaveClass(/is-drag-active/)
      await expect(drop.locator('.dash-drop__scanline')).toHaveCSS('animation-name', 'v2-home-scan')
      await expect(drop.locator('.nucleus-art__orbit')).toHaveCSS('animation-duration', '8s')
      await drop.dispatchEvent('dragleave')
      await expect(drop).not.toHaveClass(/is-drag-active/)

      let release!: () => void
      const pending = new Promise<void>(resolve => { release = resolve })
      await page.route('**/api/**', async route => {
        if (route.request().method() !== 'POST') return route.fallback()
        await pending
        await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ success: false, message: 'Scan unavailable' }) })
      })
      await page.getByTestId('dropzone-repo-input').fill('https://github.com/example/shop-web')
      await page.getByTestId('dropzone-scan-repo').click()
      await expect(drop).toHaveClass(/is-busy/)
      await expect(drop).toHaveAttribute('aria-busy', 'true')
      await expect(page.getByTestId('dropzone-scan-status')).toBeVisible()
      await expect(drop.locator('.nucleus-art__orbit')).toHaveCSS('animation-duration', '3s')
      release()
      await expect(drop).not.toHaveClass(/is-busy/)
      await expect(page.getByTestId('dropzone-scan-status')).toHaveCount(0)

      await page.emulateMedia({ reducedMotion: 'reduce' })
      await drop.dispatchEvent('dragover')
      await expect(drop).toHaveClass(/is-drag-active/)
      const animated = await home.evaluate(el => Array.from(el.querySelectorAll('*')).filter(node => {
        const style = getComputedStyle(node)
        return style.animationName !== 'none'
      }).map(node => node.getAttribute('class')))
      expect(animated).toEqual([])
      await expect(drop.locator('.dash-drop__scanline')).toHaveCSS('animation-name', 'none')
    }
  })
}

test('Redesign v2 Dashboard Home mirrors in Urdu without overlapping text', async ({ page }) => {
  await setup(page, 'dark')
  await openHome(page, 'ur')
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  const sidebar = (await page.getByTestId('dashboard-sidebar').boundingBox())!
  expect(Math.round(sidebar.width)).toBe(220)
  expect(Math.round(sidebar.x)).toBe(1220)

  const content = (await page.locator('.dash-drop__content').boundingBox())!
  const art = (await page.locator('.dash-drop__art').boundingBox())!
  expect(art.x + art.width).toBeLessThanOrEqual(content.x + 1)
  const first = page.getByTestId('project-card').first()
  const mini = (await first.locator('.dash-card__mini').boundingBox())!
  const meta = (await first.locator('.dash-card__meta').boundingBox())!
  expect(meta.x + meta.width).toBeLessThanOrEqual(mini.x + 1)
  await expect(page.getByTestId('scan-drop-zone').locator('.dash-drop__scanline')).toHaveCount(1)
  await page.getByTestId('scan-drop-zone').dispatchEvent('dragover')
  await expect(page.locator('.dash-drop__scanline')).toHaveCSS('animation-name', 'v2-home-scan-rtl')
  await page.getByTestId('scan-drop-zone').dispatchEvent('dragleave')

  const check = async () => page.getByTestId('projects-home').evaluate(el => {
    const issues: string[] = []
    for (const node of Array.from(el.querySelectorAll<HTMLElement>('h1, h2, h3, p, span, small, a, button, select, dd, dt, b, strong, time'))) {
      if (!node.getClientRects().length || !node.textContent?.trim()) continue
      const style = getComputedStyle(node)
      if (style.letterSpacing !== 'normal' && parseFloat(style.letterSpacing) !== 0) issues.push('letter spacing: ' + node.textContent)
      if (style.textTransform !== 'none') issues.push('text transform: ' + node.textContent)
      if (parseFloat(style.lineHeight) / parseFloat(style.fontSize) < 1.5) issues.push('line height: ' + node.textContent)
    }
    const groups = [
      '.dash-greet > div', '.dash-drop__content', '.dash-drop__actions', '.dash-card',
      '.dash-card__top', '.dash-card__badges', '.dash-card__metrics', '.dash-card__foot',
      '.ws-health', '.ws-health__stats', '.ws-health__metric', '.dash-recent__row'
    ]
    for (const group of Array.from(el.querySelectorAll<HTMLElement>(groups.join(',')))) {
      const children = Array.from(group.children).filter(child => {
        const s = getComputedStyle(child)
        return child.getClientRects().length > 0 && s.position !== 'absolute' && !child.classList.contains('sr-only')
      })
      for (let i = 0; i < children.length; i++) {
        for (let j = i + 1; j < children.length; j++) {
          const a = children[i]!.getBoundingClientRect()
          const b = children[j]!.getBoundingClientRect()
          const x = Math.min(a.right, b.right) - Math.max(a.left, b.left)
          const y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
          if (x > 1 && y > 1) issues.push('overlap: ' + children[i]!.textContent?.trim() + ' / ' + children[j]!.textContent?.trim())
        }
      }
    }
    if (el.scrollWidth - el.clientWidth > 1) issues.push('horizontal overflow')
    return issues
  })
  await page.waitForTimeout(600)
  expect(await check()).toEqual([])
  await capture(page, '03-dashboard-home-urdu-rtl.png')

  await openHome(page, 'hi')
  await page.waitForTimeout(600)
  expect(await check()).toEqual([])
});
