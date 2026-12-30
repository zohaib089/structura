import { mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { scanRepository } from '@atlasmith/engine'
import { expect, test, type Page } from '@playwright/test'
import { zipSync, type Zippable } from 'fflate'

const fixture = resolve('tests/e2e/fixtures/scan-project')

function listFiles(root: string, dir = root): string[] {
  return readdirSync(dir).flatMap(name => {
    const full = join(dir, name)
    return statSync(full).isDirectory() ? listFiles(root, full) : [relative(root, full).split('\\').join('/')]
  })
}

function fixtureZip(extra: Zippable = {}, prefix = ''): Buffer {
  const entries: Zippable = {}
  for (const path of listFiles(fixture)) entries[prefix + path] = new Uint8Array(readFileSync(join(fixture, path)))
  return Buffer.from(zipSync({ ...entries, ...extra }))
}

/** What the command-line engine finds in the same folder: the browser scan must match it. */
async function nodeScan() {
  const out = mkdtempSync(join(tmpdir(), 'atlasmith-browser-scan-'))
  const result = await scanRepository(fixture, { outDir: out, noCache: true })
  // The command line lists .env.example as a skipped file. The browser never lists files it will not read, so it has no node for it.
  return result.graph.nodes.filter(node => node.id !== 'file:.env.example')
}

async function expectGraph(page: Page, nodes: number) {
  const canvas = page.locator('[data-testid="graph-canvas"]')
  await expect(canvas).toHaveAttribute('data-ready', 'true', { timeout: 30_000 })
  await expect(canvas).toHaveAttribute('data-total-nodes', String(nodes))
}

test.describe('scan in the browser', () => {
  test('scans a picked folder and shows the same graph as the command line', async ({ page }) => {
    const errors: string[] = []
    const requests: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('request', request => requests.push(request.method() + ' ' + request.url()))
    const expected = await nodeScan()

    await page.goto('/en/scan')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Scan a project on this computer')
    await expect(page.getByTestId('scan-limits')).toContainText('5,000 files or 32 MB')
    await page.getByTestId('folder-input').setInputFiles(fixture)

    await expect(page.getByTestId('scan-done-title')).toContainText('scan-project', { timeout: 60_000 })
    await expectGraph(page, expected.length)
    // .env.example (sensitive) and generated/ (.gitignore) are never read.
    await expect(page.locator('.result-stats')).toContainText('9 files read, 2 skipped')
    expect(errors).toEqual([])
    // Nothing leaves the browser: only this page's own files and the grammar files were requested.
    const origin = new URL(page.url()).origin
    expect(requests.filter(request => !request.includes(origin) && !request.startsWith('GET data:'))).toEqual([])
    expect(requests.some(request => request.includes('/api/'))).toBe(false)
  })

  test('scans a zip and finds the same graph', async ({ page }) => {
    const expected = await nodeScan()
    await page.goto('/en/scan')
    await page.getByTestId('zip-input').setInputFiles({ name: 'scan-project.zip', mimeType: 'application/zip', buffer: fixtureZip({}, 'scan-project-main/') })
    await expect(page.getByTestId('scan-done-title')).toContainText('scan-project-main', { timeout: 60_000 })
    await expectGraph(page, expected.length)
    await expect(page.locator('.result-stats')).toContainText('9 files read, 2 skipped')
  })

  test('starts a new scan after a result', async ({ page }) => {
    await page.goto('/en/scan')
    await page.getByTestId('folder-input').setInputFiles(fixture)
    await expect(page.getByTestId('scan-done-title')).toBeVisible({ timeout: 60_000 })
    await page.getByTestId('scan-again').click()
    await expect(page.getByTestId('pick-folder')).toBeVisible()
  })

  test('cancel ends the scan and keeps nothing', async ({ page }) => {
    // A large source tree keeps the scan busy long enough to press Cancel.
    const big: Zippable = {}
    for (let index = 0; index < 4000; index += 1) big['src/m' + index + '.ts'] = new TextEncoder().encode('import { a } from "./m' + ((index + 1) % 4000) + '"\nexport const a' + index + ' = ' + index + '\n')
    await page.goto('/en/scan')
    await page.getByTestId('zip-input').setInputFiles({ name: 'big.zip', mimeType: 'application/zip', buffer: Buffer.from(zipSync(big)) })
    const cancel = page.getByTestId('cancel-scan')
    await expect(cancel).toBeVisible()
    await cancel.click()
    await expect(page.getByTestId('scan-cancelled')).toBeVisible()
    await expect(page.getByTestId('pick-folder')).toBeEnabled()
    await expect(page.locator('[data-testid="graph-canvas"]')).toHaveCount(0)
  })

  test('refuses a zip bomb and a zip with a path that leaves the project', async ({ page }) => {
    await page.goto('/en/scan')
    await page.getByTestId('zip-input').setInputFiles({ name: 'bomb.zip', mimeType: 'application/zip', buffer: fixtureZip({ 'zeros.txt': new Uint8Array(16 * 1024 * 1024) }) })
    await expect(page.getByTestId('scan-error')).toContainText('unpacks to far more than its size')

    await page.getByTestId('zip-input').setInputFiles({ name: 'evil.zip', mimeType: 'application/zip', buffer: fixtureZip({ '../outside.ts': new Uint8Array([49]) }) })
    await expect(page.getByTestId('scan-error')).toContainText('points outside the project')
    await expect(page.getByTestId('scan-error')).toContainText('../outside.ts')
    await expect(page.locator('[data-testid="graph-canvas"]')).toHaveCount(0)
  })

  test('stops above 5,000 files and points to the CLI', async ({ page }) => {
    const many: Zippable = {}
    for (let index = 0; index < 5_001; index += 1) many['f' + index + '.ts'] = new Uint8Array([49])
    await page.goto('/en/scan')
    await page.getByTestId('zip-input').setInputFiles({ name: 'many.zip', mimeType: 'application/zip', buffer: Buffer.from(zipSync(many, { level: 0 })) })
    const error = page.getByTestId('scan-error')
    await expect(error).toContainText('more than 5,000 files', { timeout: 60_000 })
    await expect(error).toContainText('up to 5,000')
    await expect(error).toContainText('npx atlasmith scan .')
  })

  test('reads in Urdu, right to left', async ({ page }) => {
    await page.goto('/ur/scan')
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('اس کمپیوٹر پر کسی پراجیکٹ کو اسکین کریں')
    await page.getByTestId('folder-input').setInputFiles(fixture)
    await expect(page.getByTestId('scan-done-title')).toContainText('scan-project', { timeout: 60_000 })
    await expect(page.locator('.result-stats')).toContainText('9')
  })
})
