import { expect, test, type Page } from '@playwright/test'

// Screenshots are written only when SCAN_COMPARE_SHOTS names a folder.
const shotsDir = process.env.SCAN_COMPARE_SHOTS ?? ''
const shot = (name: string) => (shotsDir ? { path: shotsDir.replace(/\/$/, '') + '/' + name } : {})

const now = new Date().toISOString()
function scan(id: string, ageDays: number) {
  const at = new Date(Date.now() - ageDays * 864e5).toISOString()
  return { id, workspaceId: 'workspace-1', requestedBy: 'user-1', source: 'git', url: 'https://github.com/acme/app', branch: 'main', status: 'succeeded', step: null, errorMessage: null, createdAt: at, updatedAt: at, startedAt: at, finishedAt: at, projectId: 'default' }
}
const scans = [scan('scan-new', 0), scan('scan-prev', 2), scan('scan-old', 5)]
const count = (base: number, head: number) => ({ base, head, delta: head - base })
const list = <T>(items: T[], total = items.length) => ({ items, total, truncated: total > items.length })
const finding = (key: string, severity: string, message: string, file: string) => ({ key, section: 'cycles', severity, rule: null, files: [file], message })

function compareBody(base: string, withReports: boolean) {
  return {
    success: true,
    projectId: 'default',
    base: { scanId: base, createdAt: now },
    head: { scanId: 'scan-new', createdAt: now },
    compare: {
      graph: {
        nodes: count(40, 42), edges: count(60, 63), files: count(40, 42), internalEdges: count(50, 52),
        addedFiles: list(['src/billing/invoice.ts', 'src/billing/tax.ts']),
        removedFiles: list(['src/legacy/old-api.ts']),
        addedEdges: list([{ from: 'src/billing/invoice.ts', to: 'src/billing/tax.ts', kind: 'imports' }, { from: 'src/ui/page.ts', to: 'src/billing/invoice.ts', kind: 'imports' }], 250),
        removedEdges: list([{ from: 'src/ui/page.ts', to: 'src/legacy/old-api.ts', kind: 'imports' }])
      },
      report: withReports
        ? {
            base: true, head: true,
            newFindings: list([finding('n1', 'high', 'Import loop between invoice and tax', 'src/billing/invoice.ts')]),
            resolvedFindings: list([finding('r1', 'medium', 'Import loop in legacy', 'src/legacy/old-api.ts')]),
            findings: count(4, 4),
            bySeverity: { critical: count(0, 0), high: count(1, 2), medium: count(2, 1), low: count(1, 1), info: count(0, 0) },
            cycles: count(1, 1)
          }
        : { base: false, head: true, newFindings: null, resolvedFindings: null, findings: null, bySeverity: null, cycles: null }
    }
  }
}

async function mockApi(page: Page, options: { compareStatus?: number } = {}) {
  const requests: string[] = []
  await page.addInitScript(() => {
    localStorage.setItem('structura-auth-session-v2', JSON.stringify({
      token: 'e2e', expiresAt: new Date(Date.now() + 3600e3).toISOString(),
      user: { id: 'user-1', fullName: 'Taylor Engineer', email: 't@example.test', company: 'Example', accountType: 'individual', verified: true, createdAt: new Date().toISOString() }
    }))
  })
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url())
    if (!url.pathname.startsWith('/api/')) return route.fallback()
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (url.pathname.endsWith('/scans/compare')) {
      requests.push(url.search)
      if (options.compareStatus === 403) {
        return json({ success: false, code: 'PLAN_UPGRADE_REQUIRED', message: 'This feature is not included in the workspace plan.', plan: 'free' }, 403)
      }
      const base = url.searchParams.get('base') ?? ''
      return json(compareBody(base, base === 'scan-prev'))
    }
    if (url.pathname.endsWith('/diff')) {
      return json({ success: true, projectId: 'default', base: { scanId: 'scan-prev', createdAt: now }, head: { scanId: 'scan-new', createdAt: now }, diff: {
        base: { schemaVersion: '1', files: 40, dependencies: 60, architecture: false }, head: { schemaVersion: '1', files: 42, dependencies: 63, architecture: false },
        edges: { added: [], removed: [] }, cycles: { introduced: [], resolved: [] }, violations: { introduced: [], fixed: [] },
        summary: { edgesAdded: 0, edgesRemoved: 0, cyclesIntroduced: 0, cyclesResolved: 0, violationsIntroduced: 0, violationsFixed: 0, modulesChanged: 0 }
      } })
    }
    if (url.pathname.endsWith('/scans')) return json({ success: true, scans })
    if (url.pathname.endsWith('/workspaces')) {
      return json({ success: true, workspaces: [{ id: 'workspace-1', name: 'Atlasmith', role: 'owner', plan: 'pro', created_at: now, updated_at: now }] })
    }
    if (url.pathname.endsWith('/projects')) {
      return json({ success: true, projects: [{ id: 'default', name: 'Atlasmith', description: '', created_at: now, updated_at: now }] })
    }
    return json({ success: true })
  })
  return requests
}

const comparePath = (locale: string) => `/${locale}/w/workspace-1/projects/default/scans/scan-new/compare`

test('shows project totals, file and link lists, truncation and findings', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1100 })
  const requests = await mockApi(page)
  await page.goto(comparePath('en'))
  const overview = page.getByTestId('compare-overview')
  await expect(page.getByTestId('compare-card-files')).toContainText('+2')
  await expect(page.getByTestId('compare-card-files')).toContainText('40 → 42')
  await expect(page.getByTestId('compare-card-findings')).toContainText('0')
  expect(requests[0]).toBe('?base=scan-prev&head=scan-new')
  await expect(page.getByTestId('compare-list-added-files').locator('bdi', { hasText: 'src/billing/tax.ts' })).toBeVisible()
  await expect(page.getByTestId('compare-list-added-edges').getByTestId('compare-truncated')).toHaveText('Showing 2 of 250.')
  await expect(page.getByTestId('compare-findings-new')).toContainText('Import loop between invoice and tax')
  await expect(page.getByTestId('compare-findings-resolved')).toContainText('Import loop in legacy')
  await overview.screenshot(shot('en-overview.png'))
  await page.getByTestId('compare-overview-cards').screenshot(shot('en-cards-crop.png'))
  await page.screenshot({ ...shot('en-full.png'), fullPage: true })

  await page.getByTestId('compare-base').selectOption('scan-old')
  await expect(page.getByTestId('compare-missing-report')).toContainText('has no saved report')
  expect(requests).toContain('?base=scan-old&head=scan-new')
})

test('shows the Pro upgrade card on 403 PLAN_UPGRADE_REQUIRED', async ({ page }) => {
  await mockApi(page, { compareStatus: 403 })
  await page.goto(comparePath('en'))
  const upgrade = page.getByTestId('compare-overview-upgrade')
  await expect(upgrade).toContainText('Compare project totals with Pro')
  await expect(upgrade.getByRole('link', { name: 'Upgrade to Pro' })).toHaveAttribute('href', '/en/pricing?workspace=workspace-1')
  await upgrade.screenshot(shot('free-403-upgrade-crop.png'))
})

test('reads right to left in Urdu', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1100 })
  await mockApi(page)
  await page.goto(comparePath('ur'))
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await expect(page.getByTestId('compare-overview')).toContainText('پروجیکٹ کا کل')
  await expect(page.getByTestId('compare-list-added-files').locator('bdi', { hasText: 'src/billing/invoice.ts' })).toBeVisible()
  await page.getByTestId('compare-overview').screenshot(shot('ur-rtl-overview.png'))
})
