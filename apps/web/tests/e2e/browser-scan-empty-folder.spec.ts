import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, test } from '@playwright/test'

let temp = ''
let empty = ''
let unsupported = ''
const fixture = resolve('tests/e2e/fixtures/scan-project')

test.beforeAll(() => {
  temp = mkdtempSync(join(tmpdir(), 'atlasmith-empty-folder-'))
  empty = join(temp, 'empty')
  unsupported = join(temp, 'unsupported')
  mkdirSync(empty)
  mkdirSync(unsupported)
  writeFileSync(join(unsupported, 'README.md'), '# Notes\n')
  writeFileSync(join(unsupported, 'notes.txt'), 'Plain text\n')
})
test.afterAll(() => {
  if (temp) rmSync(temp, { recursive: true, force: true })
})

test.describe('browser scan of a folder with nothing to read', () => {
  test('explains an empty folder and lets the user choose another folder', async ({ page }) => {
    await page.goto('/en/scan')
    await page.getByTestId('folder-input').setInputFiles(empty)
    const notice = page.getByTestId('scan-empty')
    await expect(notice.getByRole('status')).toContainText('This folder has no files Atlasmith can read.')
    await expect(notice).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByTestId('graph-canvas')).toHaveCount(0)

    await page.evaluate(() => {
      Object.defineProperty(window, 'showDirectoryPicker', { configurable: true, value: undefined })
    })
    const chooser = page.waitForEvent('filechooser')
    await notice.getByRole('button', { name: 'Choose another folder' }).click()
    await (await chooser).setFiles(fixture)
    await expect(page.getByTestId('scan-done-title')).toContainText('scan-project', { timeout: 60_000 })
    await expect(notice).toHaveCount(0)
  })

  test('explains a folder with no supported language and names the supported languages', async ({ page }) => {
    await page.goto('/en/scan')
    await page.getByTestId('folder-input').setInputFiles(unsupported)
    const notice = page.getByTestId('scan-empty')
    await expect(notice.getByRole('status')).toContainText('This folder has no files in a supported language.', { timeout: 30_000 })
    await expect(notice).toContainText('TypeScript, JavaScript')
    await expect(notice).toContainText('Python')
    await expect(page.getByTestId('scan-done-title')).toHaveCount(0)

    const screenshotDir = process.env.SCAN_SCREENSHOT_DIR
    if (screenshotDir) {
      mkdirSync(screenshotDir, { recursive: true })
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
      await page.screenshot({ path: join(screenshotDir, '01-en-dark.png'), fullPage: true })
      await page.getByTestId('theme-toggle').click()
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
      await page.screenshot({ path: join(screenshotDir, '02-en-light.png'), fullPage: true })
    }
  })

  test('shows the inline message for an empty folder from the directory picker', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, 'showDirectoryPicker', {
        configurable: true,
        value: async () => {
          const root = await navigator.storage.getDirectory()
          return root.getDirectoryHandle('empty-folder', { create: true })
        }
      })
    })
    await page.goto('/en/scan')
    await page.getByTestId('pick-folder').click()
    await expect(page.getByTestId('scan-empty').getByRole('status')).toContainText('This folder has no files Atlasmith can read.', { timeout: 30_000 })
  })

  test('shows the message in Urdu, right to left', async ({ page, browser }) => {
    await page.goto('/ur/scan')
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
    await page.getByTestId('folder-input').setInputFiles(unsupported)
    const notice = page.getByTestId('scan-empty')
    await expect(notice.getByRole('status')).toBeVisible({ timeout: 30_000 })
    await expect(notice.locator('bdi[dir="ltr"]')).toHaveText(['Atlasmith', /TypeScript, JavaScript/])
    await expect(notice.getByRole('button')).toHaveText('کوئی دوسرا فولڈر چنیں')
    for (const element of [notice, notice.locator('p').first(), notice.getByRole('button')]) {
      await expect(element).toHaveCSS('letter-spacing', 'normal')
      await expect(element).toHaveCSS('text-transform', 'none')
    }

    const screenshotDir = process.env.SCAN_SCREENSHOT_DIR
    if (screenshotDir) {
      mkdirSync(screenshotDir, { recursive: true })
      await page.evaluate(() => document.fonts.ready)
      await page.screenshot({ path: join(screenshotDir, '03-ur.png'), fullPage: true })

      const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, baseURL: test.info().project.use.baseURL })
      try {
        const zoom = await context.newPage()
        await zoom.goto('/en/scan')
        await zoom.getByTestId('folder-input').setInputFiles(empty)
        await expect(zoom.getByTestId('scan-empty')).toBeVisible()
        await zoom.evaluate(() => document.fonts.ready)
        const box = await zoom.getByTestId('scan-empty').boundingBox()
        if (!box) throw new Error('The empty-folder message is not visible')
        await zoom.screenshot({
          path: join(screenshotDir, '04-message-crop.png'),
          clip: { x: box.x - 12, y: box.y - 12, width: box.width + 24, height: box.height + 24 }
        })
      } finally {
        await context.close()
      }
    }
  })
})
