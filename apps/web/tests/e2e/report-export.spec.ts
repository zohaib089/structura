import { expect, test, type Page } from '@playwright/test'

// Screenshots are written only when REPORT_EXPORT_SHOTS names a folder.
const shotsDir = process.env.REPORT_EXPORT_SHOTS ?? ''
const shot = (name: string) => (shotsDir ? { path: shotsDir.replace(/\/$/, '') + '/' + name } : {})

const now = new Date().toISOString()
const at = (days: number) => new Date(Date.now() - days * 864e5).toISOString()

async function mockApi(page: Page, exportStatus = 200) {
  await page.addInitScript(() => {
    localStorage.setItem('structura-auth-session-v2', JSON.stringify({
      token: 'e2e', expiresAt: new Date(Date.now() + 3600e3).toISOString(),
      user: { id: 'user-1', fullName: 'Taylor Engineer', email: 't@example.test', company: 'Example', accountType: 'individual', verified: true, createdAt: new Date().toISOString() }
    }))
  })
  const scan = { id: 'scan-new', workspaceId: 'workspace-1', requestedBy: 'user-1', source: 'git', url: 'https://github.com/acme/app', branch: 'main', status: 'succeeded', step: null, errorMessage: null, createdAt: now, updatedAt: now, startedAt: now, finishedAt: now, projectId: 'default' }
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url())
    if (!url.pathname.startsWith('/api/')) return route.fallback()
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (url.pathname.endsWith('/scans/scan-new/export')) {
      exportCalls.push({ format: url.searchParams.get('format') ?? '', auth: route.request().headers().authorization ?? '' })
      if (exportStatus !== 200) return json({ success: false, message: 'Server error.' }, exportStatus)
      const csv = url.searchParams.get('format') === 'csv'
      return route.fulfill({
        status: 200,
        headers: { 'content-disposition': `attachment; filename="atlasmith-findings-scan-new.${csv ? 'csv' : 'sarif.json'}"` },
        contentType: csv ? 'text/csv' : 'application/sarif+json',
        body: csv ? 'ruleId,severity\nA1,high\n' : '{"version":"2.1.0","runs":[]}'
      })
    }
    if (url.pathname.endsWith('/scans/scan-new/report')) {
      return json({ success: true, report: { schemaVersion: '1.3.0', generatedAt: now, analysers: {}, history: null, findings: [], improvements: [] } })
    }
    if (url.pathname.endsWith('/scans/scan-new')) return json({ success: true, scan })
    if (url.pathname.endsWith('/scans')) return json({ success: true, scans: [scan] })
    if (url.pathname.endsWith('/workspaces')) {
      return json({ success: true, workspaces: [{ id: 'workspace-1', name: 'Atlasmith', role: 'owner', plan: 'pro', created_at: now, updated_at: now }] })
    }
    if (url.pathname.endsWith('/projects')) {
      return json({ success: true, projects: [{ id: 'default', name: 'Atlasmith', description: '', created_at: now, updated_at: now }] })
    }
    return json({ success: true })
  })
}


const exportCalls: { format: string; auth: string }[] = []
const reportPath = (locale: string) => `/${locale}/w/workspace-1/projects/default/scans/scan-new`

test('Export menu downloads Findings CSV and SARIF with auth', async ({ page }) => {
  exportCalls.length = 0
  await page.setViewportSize({ width: 1280, height: 900 })
  await mockApi(page)
  await page.goto(reportPath('en'))
  await page.getByTestId('report-export-trigger').click({ timeout: 15000 })
  await expect(page.getByTestId('report-export-findings-csv')).toContainText('Findings (CSV)')
  await expect(page.getByTestId('report-export-findings-sarif')).toContainText('Findings (SARIF 2.1.0)')
  await expect(page.getByTestId('report-export-json')).toBeVisible()
  await page.screenshot(shot('en-export-open-full.png'))
  await page.locator('.export-menu__list').screenshot(shot('en-export-dropdown-crop.png'))
  for (const [format, name, text] of [['csv', 'atlasmith-findings-scan-new.csv', 'ruleId'], ['sarif', 'atlasmith-findings-scan-new.sarif.json', '2.1.0']] as const) {
    if (format === 'sarif') await page.getByTestId('report-export-trigger').click()
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('report-export-findings-' + format).click()])
    expect(download.suggestedFilename()).toBe(name)
    const stream = await download.createReadStream()
    let content = ''
    for await (const chunk of stream) content += chunk.toString()
    expect(content).toContain(text)
  }
  expect(exportCalls).toEqual([{ format: 'csv', auth: 'Bearer e2e' }, { format: 'sarif', auth: 'Bearer e2e' }])
})

test('Export shows an error when the download fails', async ({ page }) => {
  await mockApi(page, 500)
  await page.goto(reportPath('en'))
  await page.getByTestId('report-export-trigger').click({ timeout: 15000 })
  await page.getByTestId('report-export-findings-csv').click()
  await expect(page.getByText('Could not download findings')).toBeVisible()
})

test('Urdu renders the Export menu right to left', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await mockApi(page)
  await page.goto(reportPath('ur'))
  await page.getByTestId('report-export-trigger').click({ timeout: 15000 })
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await expect(page.getByTestId('report-export-findings-csv')).toContainText('نتائج (CSV)')
  await page.locator('.export-menu__list').screenshot(shot('ur-export-dropdown-crop.png'))
})
