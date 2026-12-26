import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

// Optional screenshot capture: set CAPTURE_SCAN_DRIFT_COMPARE=<directory>.
const shotsDir = process.env.CAPTURE_SCAN_DRIFT_COMPARE?.trim() || ''
test.use({ colorScheme: 'dark', reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } })

const baseAt = '2026-12-24T10:00:00.000Z'
const headAt = '2026-12-26T10:00:00.000Z'
function scan(id: string, at: string) {
  return { id, workspaceId: 'workspace-1', requestedBy: 'user-1', source: 'git', url: 'https://github.com/acme/app', branch: 'main', status: 'succeeded', step: null, errorMessage: null, createdAt: at, updatedAt: at, startedAt: at, finishedAt: at, projectId: 'proj-shop' }
}
const rule = (name: string, source: string, target: string) => ({ key: JSON.stringify([name, source, target]), rule: name, source, target, message: `${source} -> ${target} (${name})` })
const cycle = (...nodes: string[]) => ({ key: JSON.stringify(nodes), nodes })
const count = (base: number, head: number) => ({ base, head, delta: head - base })
const empty = { items: [], total: 0, truncated: false }

const payload = {
  success: true,
  projectId: 'proj-shop',
  base: { scanId: 'scan-prev', createdAt: baseAt, ruleBreaks: 3, circularLinks: 2, hotspots: 2, qualityScore: 80, nodeCount: 40, edgeCount: 60 },
  head: { scanId: 'scan-new', createdAt: headAt, ruleBreaks: 1, circularLinks: 1, hotspots: 2, qualityScore: 86, nodeCount: 42, edgeCount: 61 },
  delta: { ruleBreaks: -2, circularLinks: -1, hotspots: 0, qualityScore: 6, nodeCount: 2, edgeCount: 1 },
  trend: 'improved',
  newRuleBreaks: [rule('architecture/ui-no-database', 'src/ui/checkout.ts', 'src/db/client.ts')],
  resolvedRuleBreaks: [
    rule('architecture/domain-no-ui', 'src/domain/order.ts', 'src/ui/App.vue'),
    rule('architecture/layer-boundary', 'src/api/cart.ts', 'src/ui/cart.ts'),
    rule('architecture/layer-boundary', 'src/domain/user.ts', 'src/api/session.ts')
  ],
  newCycles: [cycle('src/billing/invoice.ts', 'src/billing/tax.ts')],
  resolvedCycles: [
    cycle('src/api/cart-api.ts', 'src/stores/cart.ts'),
    cycle('src/legacy/a.ts', 'src/legacy/b.ts')
  ],
  compare: {
    graph: {
      nodes: count(40, 42), edges: count(60, 61), files: count(40, 42), internalEdges: count(60, 61),
      addedFiles: empty, removedFiles: empty, addedEdges: empty, removedEdges: empty
    },
    report: { base: true, head: true, newFindings: empty, resolvedFindings: empty, findings: count(3, 1), bySeverity: null, cycles: count(2, 1) }
  }
}

async function setup(page: Page, theme: 'dark' | 'light' = 'dark', mode: 'ok' | 'insufficient' | 'single' | 'error' = 'ok') {
  await page.addInitScript(t => {
    localStorage.setItem('atlasmith-theme', t)
    localStorage.setItem('structura-theme', t)
    localStorage.setItem('structura-auth-session-v2', JSON.stringify({
      token: 'e2e', expiresAt: new Date(Date.now() + 3600e3).toISOString(),
      user: { id: 'user-1', fullName: 'Taylor Engineer', email: 't@example.test', company: 'Example', accountType: 'individual', verified: true, createdAt: new Date().toISOString() }
    }))
  }, theme)
  const requests: string[] = []
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url())
    if (!url.pathname.startsWith('/api/')) return route.fallback()
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (url.pathname.endsWith('/scans/compare')) {
      requests.push(url.pathname + url.search)
      if (mode === 'insufficient') return json({ success: false, code: 'INSUFFICIENT_SCANS', message: 'At least two succeeded scans are required to compare this project.' }, 409)
      if (mode === 'error') return json({ success: false, message: 'Unavailable' }, 503)
      return json(payload)
    }
    if (url.pathname.endsWith('/report')) {
      return json({ success: true, report: { schemaVersion: '1.3.0', generatedAt: headAt, analysers: {}, history: null, findings: [], improvements: [] } })
    }
    if (url.pathname.endsWith('/scans')) {
      const head = scan('scan-new', headAt)
      return json({ success: true, scans: mode === 'single' ? [head] : [head, scan('scan-prev', baseAt)] })
    }
    if (url.pathname.endsWith('/workspaces')) {
      return json({ success: true, workspaces: [{ id: 'workspace-1', name: 'Atlasmith', role: 'owner', plan: 'pro', created_at: headAt, updated_at: headAt }] })
    }
    if (url.pathname.endsWith('/projects')) {
      return json({ success: true, projects: [{ id: 'proj-shop', name: 'shop-web', description: '', created_at: headAt, updated_at: headAt }] })
    }
    return json({ success: true })
  })
  return requests
}

const reportPath = (locale: string) => `/${locale}/w/workspace-1/projects/proj-shop/scans/scan-new`

async function capture(page: Page, filename: string) {
  if (!shotsDir) return
  await page.mouse.move(0, 0)
  await page.evaluate(async () => { await document.fonts.ready })
  await page.getByTestId('scan-drift').evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
  await page.waitForTimeout(400)
  mkdirSync(shotsDir, { recursive: true })
  await page.screenshot({ path: join(shotsDir, filename), fullPage: false })
}

for (const view of [
  { locale: 'en', theme: 'dark' as const, file: 'scan-drift-compare-dark.png' },
  { locale: 'en', theme: 'light' as const, file: 'scan-drift-compare-light.png' },
  { locale: 'ur', theme: 'dark' as const, file: 'scan-drift-compare-urdu-rtl.png' }
]) {
  test(`architecture drift shows trend, signed deltas and changes in ${view.locale} ${view.theme}`, async ({ page }) => {
    const requests = await setup(page, view.theme)
    await page.goto(reportPath(view.locale))
    const card = page.getByTestId('scan-report').getByTestId('scan-drift')
    await expect(card).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('data-theme', view.theme)
    expect(requests).toEqual(['/api/workspaces/workspace-1/projects/proj-shop/scans/compare'])

    const ur = view.locale === 'ur'
    await expect(card.getByRole('heading', { level: 2 })).toHaveText(ur ? 'پچھلے اسکین کے بعد سے آرکیٹیکچر میں تبدیلی' : 'Architecture drift since previous scan')
    await expect(card.getByTestId('drift-trend')).toHaveText(ur ? 'بہتری آئی' : 'Improved')
    const deltas = [
      ['ruleBreaks', '-2', 'is-good'], ['circularLinks', '-1', 'is-good'],
      ['hotspots', '0', 'is-neutral'], ['qualityScore', '+6', 'is-good']
    ] as const
    for (const [id, text, cls] of deltas) {
      const delta = card.getByTestId('drift-metric-' + id).getByTestId('drift-delta')
      await expect(delta).toHaveText(text)
      await expect(delta).toHaveClass(new RegExp(cls))
      await expect(delta).toHaveAttribute('dir', 'ltr')
    }
    const sections = [
      ['newRuleBreaks', 'New rule breaks', 'src/ui/checkout.ts'],
      ['resolvedRuleBreaks', 'Resolved rule breaks', 'src/domain/order.ts'],
      ['newCycles', 'New circular links', 'src/billing/invoice.ts'],
      ['resolvedCycles', 'Resolved circular links', 'src/legacy/a.ts']
    ] as const
    for (const [id, title, path] of sections) {
      const section = card.getByTestId('drift-' + id)
      await expect(section).toBeVisible()
      if (!ur) await expect(section.getByRole('heading')).toContainText(title)
      await expect(section.locator('bdi[dir="ltr"]').filter({ hasText: new RegExp('^' + path.replaceAll('.', '\\.') + '$') })).toBeVisible()
    }
    if (ur) {
      await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
      await expect(card).toHaveAttribute('dir', 'rtl')
      await expect(card.locator('bdi[dir="ltr"]').filter({ hasText: /^architecture\/ui-no-database$/ })).toHaveCSS('direction', 'ltr')
      await expect(card.getByRole('heading', { level: 2 })).toHaveCSS('letter-spacing', 'normal')
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    await capture(page, view.file)
  })
}

test('architecture drift handles insufficient scans and unavailable comparisons without blocking the report', async ({ page }) => {
  await setup(page, 'dark', 'insufficient')
  await page.goto(reportPath('hi'))
  const hindi = page.getByTestId('drift-hint')
  await expect(hindi).toHaveText('तुलना के लिए कम से कम 2 स्कैन आवश्यक हैं')
  await expect(hindi).toHaveCSS('letter-spacing', 'normal')
  await expect(hindi).toHaveCSS('text-transform', 'none')
  await page.goto(reportPath('en'))
  await expect(page.getByTestId('drift-hint')).toHaveText('Need at least 2 scans to compare')
})

test('architecture drift shows a hint for a single scan', async ({ page }) => {
  const requests = await setup(page, 'dark', 'single')
  await page.goto(reportPath('en'))
  await expect(page.getByTestId('drift-hint')).toHaveText('Need at least 2 scans to compare')
  expect(requests).toEqual([])
})

test('architecture drift hides silently when the comparison fails', async ({ page }) => {
  await setup(page, 'dark', 'error')
  const response = page.waitForResponse(r => r.url().includes('/scans/compare'))
  await page.goto(reportPath('en'))
  await response
  await expect(page.getByTestId('scan-report')).toBeVisible()
  await expect(page.getByTestId('scan-drift')).toHaveCount(0)
  await expect(page.getByTestId('drift-hint')).toHaveCount(0)
})

test('Hindi architecture drift uses anti-overlap typography', async ({ page }) => {
  await setup(page, 'light')
  await page.goto(reportPath('hi'))
  const card = page.getByTestId('scan-drift')
  await expect(card).toBeVisible()
  const heading = card.getByRole('heading', { level: 2 })
  await expect(heading).toHaveText('पिछले स्कैन के बाद आर्किटेक्चर में बदलाव')
  await expect(heading).toHaveCSS('letter-spacing', 'normal')
  await expect(heading).toHaveCSS('text-transform', 'none')
  const ratio = await heading.evaluate(el => parseFloat(getComputedStyle(el).lineHeight) / parseFloat(getComputedStyle(el).fontSize))
  expect(ratio).toBeGreaterThanOrEqual(1.69)
})
