import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'

const now = new Date().toISOString()
const scan = {
  id: 'scan-new', workspaceId: 'workspace-1', requestedBy: 'user-1', source: 'git', url: 'https://github.com/acme/app', branch: 'main',
  status: 'succeeded', step: null, errorMessage: null, createdAt: now, updatedAt: now, startedAt: now, finishedAt: now, projectId: 'default'
}
const scanPath = (locale: string) => '/' + locale + '/w/workspace-1/projects/default/scans/scan-new'
/** Set QA_SHOTS_DIR to also write review screenshots. */
const shotsDir = process.env.QA_SHOTS_DIR

async function mockReport(page: Page, plan: 'free' | 'pro') {
  await page.addInitScript(() => {
    localStorage.setItem('atlasmith-theme', 'dark')
    localStorage.setItem(
      'structura-auth-session-v2',
      JSON.stringify({
        token: 'e2e',
        expiresAt: new Date(Date.now() + 3600e3).toISOString(),
        user: { id: 'user-1', fullName: 'Taylor Engineer', email: 't@example.test', company: 'Example', accountType: 'individual', verified: true, createdAt: new Date().toISOString() }
      })
    )
  })
  await page.route('**/api/**', (route) => {
    const url = new URL(route.request().url())
    if (!url.pathname.startsWith('/api/')) return route.fallback()
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    if (url.pathname.endsWith('/ask')) {
      return json({ success: true, intent: 'fallback', answer: 'The project looks healthy overall.', citations: [], suggestions: [] })
    }
    if (url.pathname.endsWith('/report')) {
      return json({ success: true, report: { schemaVersion: '1.3.0', generatedAt: now, analysers: {}, history: null, findings: [], improvements: [] } })
    }
    if (url.pathname.endsWith('/scans')) return json({ success: true, scans: [scan] })
    if (url.pathname.endsWith('/workspaces')) {
      return json({ success: true, workspaces: [{ id: 'workspace-1', name: 'Atlasmith', role: 'owner', plan, created_at: now, updated_at: now }] })
    }
    if (url.pathname.endsWith('/projects')) {
      return json({ success: true, projects: [{ id: 'default', name: 'Atlasmith', description: '', created_at: now, updated_at: now }] })
    }
    return json({ success: true })
  })
}

async function ask(panel: Locator, text: string) {
  await panel.getByTestId('ask-input').locator('input').fill(text)
  await panel.getByTestId('ask-submit').click()
  await expect(panel.getByTestId('ask-answer')).toBeVisible()
}

async function shoot(page: Page, panel: Locator, name: string) {
  if (!shotsDir) return
  mkdirSync(join(shotsDir, 'crops'), { recursive: true })
  await panel.scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(shotsDir, name + '.png') })
  await panel.screenshot({ path: join(shotsDir, 'crops', name + '-crop.png') })
}

test('Free: counts down three questions, then shows Upgrade to Pro', async ({ page }) => {
  await mockReport(page, 'free')
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(scanPath('en'))
  const panel = page.getByTestId('ask-about-project')
  await expect(panel.getByTestId('ask-quota')).toHaveText('3 of 3 free questions left this session')
  await ask(panel, 'How healthy is this project?')
  await expect(panel.getByTestId('ask-quota')).toHaveText('2 of 3 free questions left this session')
  await shoot(page, panel, 'qa-free-2-left-dark')
  await ask(panel, 'Where are the hotspots?')
  await ask(panel, 'What should I fix first?')
  await expect(panel.getByTestId('ask-form')).toHaveCount(0)
  const limit = panel.getByTestId('ask-limit')
  await expect(limit).toContainText('Free includes 3 plain-English questions per session')
  await shoot(page, panel, 'qa-free-limit-dark')
  // Survives a reload: the count lives in sessionStorage.
  await page.reload()
  await expect(page.getByTestId('ask-limit')).toBeVisible()
  const upgrade = page.getByTestId('ask-limit').getByTestId('pro-upgrade-link')
  await expect(upgrade).toHaveText('Upgrade to Pro')
  await upgrade.click()
  await expect(page).toHaveURL(/\/en\/pricing\?workspace=workspace-1$/)
})

test('Free in Urdu: the at-limit card reads right to left', async ({ page }) => {
  await mockReport(page, 'free')
  await page.addInitScript(() => sessionStorage.setItem('atlasmith.freeQaQuestionsUsed', '3'))
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(scanPath('ur'))
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  const panel = page.getByTestId('ask-about-project')
  await expect(panel.getByTestId('pro-upgrade-link')).toHaveText('Pro میں اپ گریڈ کریں')
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  await shoot(page, panel, 'qa-free-limit-ur-rtl')
})

test('Pro: no counter, no upgrade card, questions keep flowing', async ({ page }) => {
  await mockReport(page, 'pro')
  await page.addInitScript(() => sessionStorage.setItem('atlasmith.freeQaQuestionsUsed', '9'))
  await page.goto(scanPath('en'))
  const panel = page.getByTestId('ask-about-project')
  await expect(panel.getByTestId('ask-form')).toBeVisible()
  await ask(panel, 'How healthy is this project?')
  await expect(panel.getByTestId('ask-quota')).toHaveCount(0)
  await expect(panel.getByTestId('pro-upgrade-prompt')).toHaveCount(0)
  await expect(panel.getByTestId('ask-submit')).toBeVisible()
})
