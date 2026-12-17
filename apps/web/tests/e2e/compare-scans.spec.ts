import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

// A real diff: engine output for the diff-mini fixture repositories (packages/test-fixtures/diff-mini).
const diff = JSON.parse(
  readFileSync(resolve('../../packages/test-fixtures/diff-mini/expected/diff.json'), 'utf8')
) as Record<string, unknown>

const now = new Date().toISOString()
const day = 864e5
function scan(id: string, ageDays: number, extra: Record<string, unknown> = {}) {
  const at = new Date(Date.now() - ageDays * day).toISOString()
  return {
    id,
    workspaceId: 'workspace-1',
    requestedBy: 'user-1',
    source: 'git',
    url: 'https://github.com/acme/app',
    branch: 'main',
    status: 'succeeded',
    step: null,
    errorMessage: null,
    createdAt: at,
    updatedAt: at,
    startedAt: at,
    finishedAt: at,
    projectId: 'default',
    ...extra
  }
}

const scans = [scan('scan-new', 0), scan('scan-prev', 2), scan('scan-old', 5)]

async function mockApi(page: Page, options: { diffStatus?: number; scanList?: unknown[] } = {}) {
  const requests: string[] = []
  await page.addInitScript(() => {
    localStorage.setItem(
      'structura-auth-session-v2',
      JSON.stringify({
        token: 'e2e',
        expiresAt: new Date(Date.now() + 3600e3).toISOString(),
        user: { id: 'user-1', fullName: 'Taylor Engineer', email: 't@example.test', company: 'Example', accountType: 'individual', verified: true, createdAt: new Date().toISOString() }
      })
    )
  })
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url())
    if (!url.pathname.startsWith('/api/')) return route.fallback()
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (url.pathname.endsWith('/diff')) {
      requests.push(url.pathname + url.search)
      if (options.diffStatus && options.diffStatus !== 200) {
        return json({ success: false, message: 'Scans are not comparable.' }, options.diffStatus)
      }
      const base = url.searchParams.get('base') ?? ''
      return json({
        success: true,
        projectId: 'default',
        base: { scanId: base, createdAt: now },
        head: { scanId: 'scan-new', createdAt: now },
        diff
      })
    }
    if (url.pathname.endsWith('/scans')) return json({ success: true, scans: options.scanList ?? scans })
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

const comparePath = (locale: string, query = '') =>
  `/${locale}/w/workspace-1/projects/default/scans/scan-new/compare${query}`

test('compares with the previous scan and explains the changes in plain words', async ({ page }) => {
  const requests = await mockApi(page)
  await page.goto(comparePath('en'))
  await expect(page.getByTestId('compare-sentence')).toHaveText('4 new links, 2 links removed, 1 new loop, 1 loop fixed, 2 new rule breaks, 1 rule break fixed')
  expect(requests[0]).toContain('/scans/scan-new/diff?base=scan-prev')
  await expect(page.getByTestId('compare-base')).toHaveValue('scan-prev')
  await expect(page.getByTestId('compare-added').locator('bdi', { hasText: 'src/core/helper.ts' }).first()).toBeVisible()
  await expect(page.getByTestId('compare-loops')).toContainText('A loop is a group of files that depend on each other in a circle')
  await expect(page.getByTestId('compare-rules')).toContainText('High')
  await expect(page.getByTestId('compare-loops-fixed')).toContainText('Fixed')

  await page.getByTestId('compare-base').selectOption('scan-old')
  await expect(page).toHaveURL(/base=scan-old/)
  await expect.poll(() => requests.some(request => request.includes('base=scan-old'))).toBe(true)
})

test('the scan report links to Compare scans', async ({ page }) => {
  await mockApi(page)
  await page.route('**/api/workspaces/workspace-1/scans/**/report', route =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, report: { schemaVersion: '1.0.0', generatedAt: now, analysers: {}, history: null, findings: [], improvements: [] } })
    })
  )
  await page.goto('/en/w/workspace-1/projects/default/scans/scan-new')
  await page.getByTestId('compare-scans-link').click()
  await expect(page).toHaveURL(/\/scans\/scan-new\/compare$/)
  await expect(page.getByTestId('compare-summary')).toBeVisible()
})

test('tells you what to do when the scans cannot be compared', async ({ page }) => {
  await mockApi(page, { diffStatus: 400 })
  await page.goto(comparePath('en'))
  const error = page.getByTestId('compare-error')
  await expect(error).toContainText('different projects')
  await expect(error.getByRole('button', { name: 'Choose another scan' })).toBeVisible()
  await expect(error.getByRole('link', { name: 'Back to the scan report' })).toBeVisible()
})

test('explains when there is no earlier scan', async ({ page }) => {
  await mockApi(page, { scanList: [scan('scan-new', 0)] })
  await page.goto(comparePath('en'))
  await expect(page.getByTestId('compare-no-base')).toContainText('Nothing to compare with yet')
  await expect(page.getByRole('link', { name: 'Scan again' })).toBeVisible()
})

test('reads right to left in Urdu and fits a 390px phone', async ({ page }) => {
  await mockApi(page)
  await page.setViewportSize({ width: 390, height: 800 })
  await page.goto(comparePath('ur'))
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await expect(page.getByTestId('compare-sentence')).toContainText('4')
  await expect(page.getByTestId('compare-sentence')).not.toContainText('new links')
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(0)
})


test('filters the new and removed links by file path', async ({ page }) => {
  await mockApi(page)
  await page.goto(comparePath('en'))
  const filter = page.getByTestId('compare-filter-input')
  await expect(page.getByLabel('Filter links by file path')).toBeVisible()
  await expect(page.getByTestId('compare-filter-count')).toHaveText('6 of 6 match')
  await filter.fill('store')
  await expect(page.getByTestId('compare-filter-count')).toHaveText('2 of 6 match')
  await expect(page.getByTestId('compare-added').locator('li')).toHaveCount(1)
  await expect(page.getByTestId('compare-removed').locator('li')).toHaveCount(1)
  await expect(page).toHaveURL(/q=store/)
  await filter.fill('helper')
  await expect(page.getByTestId('compare-filter-count')).toHaveText('2 of 6 match')
  await expect(page.getByTestId('compare-removed-none')).toBeVisible()
  await filter.fill('no-such-file')
  await expect(page.getByTestId('compare-filter-count')).toHaveText('0 of 6 match')
  await expect(page.getByTestId('compare-filter-none')).toContainText('No links match')
  await page.getByTestId('compare-filter-clear').click()
  await expect(page.getByTestId('compare-filter-count')).toHaveText('6 of 6 match')
  await expect(page).not.toHaveURL(/q=/)
})
