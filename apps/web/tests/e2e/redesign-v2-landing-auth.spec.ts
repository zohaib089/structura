import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

const shotsDir = process.env.REDESIGN_V2_LANDING_AUTH_SHOTS_DIR

async function prepare(page: Page, theme: 'dark' | 'light') {
  await page.addInitScript(t => localStorage.setItem('atlasmith-theme', t), theme)
  await page.route('**/api/**', route => {
    if (!new URL(route.request().url()).pathname.startsWith('/api/')) return route.fallback()
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true }) })
  })
}

async function capture(page: Page, name: string) {
  if (!shotsDir) return
  mkdirSync(shotsDir, { recursive: true })
  await page.mouse.move(2, 898)
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(700)
  await page.screenshot({ path: join(shotsDir, name), fullPage: false, animations: 'disabled' })
}

async function scrollBelowHero(page: Page) {
  await page.getByTestId('landing-below-hero').evaluate(el => {
    const top = el.getBoundingClientRect().top + window.scrollY
    window.scrollTo({ top: top - 56, behavior: 'instant' })
  })
}

async function expectNoOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(0)
}

test.use({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', reducedMotion: 'no-preference' })

for (const theme of ['dark', 'light'] as const) {
  test(`v2 landing below-hero uses glass surfaces and orbiting Nucleus in ${theme} theme`, async ({ page }) => {
    await prepare(page, theme)
    await page.goto('/en')
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    const below = page.getByTestId('landing-below-hero')
    await expect(below).toBeVisible()
    await scrollBelowHero(page)
    await expect(below.locator('.bh-step')).toHaveCount(3)
    await expect(below.locator('.bh-privacy')).toBeVisible()
    await expect(below.locator('.bh-pricing')).toBeVisible()

    for (const selector of ['.bh-loop', '.bh-map', '.bh-finding', '.bh-privacy', '.bh-pricing']) {
      const style = await below.locator(selector).evaluate(el => {
        const cs = getComputedStyle(el)
        return { image: cs.backgroundImage, blur: cs.backdropFilter, color: cs.color }
      })
      expect(style.image).toContain('gradient')
      expect(style.blur).toContain('blur')
    }
    await expect(below).toHaveCSS('color', theme === 'dark' ? 'rgb(241, 243, 247)' : 'rgb(28, 37, 51)')
    await expect(below.locator('.v2-orbit').first()).toHaveCSS('animation-name', 'v2-public-orbit')
    await expect(page.getByTestId('below-hero-try-viewer')).toHaveAttribute('href', '/en/viewer')
    await expectNoOverflow(page)
    await capture(page, theme === 'dark' ? '01-landing-below-hero-dark.png' : '02-landing-below-hero-light.png')
  })

  test(`v2 split-screen auth preserves password, signup and OTP flows in ${theme} theme`, async ({ page }) => {
    await prepare(page, theme)
    await page.goto('/en/auth/login')
    const shell = page.getByTestId('auth-split-shell')
    await expect(shell).toBeVisible()
    await expect(shell).toHaveCSS('color', theme === 'dark' ? 'rgb(241, 243, 247)' : 'rgb(28, 37, 51)')
    const brand = (await shell.locator('.brand-panel').boundingBox())!
    const form = (await shell.locator('.form-panel').boundingBox())!
    expect(brand.x).toBeLessThan(form.x)
    await expect(page.getByTestId('auth-nucleus')).toBeVisible()
    await expect(shell.locator('.v2-orbit').first()).toHaveCSS('animation-name', 'v2-public-orbit')
    expect(await shell.locator('.form-panel__inner').evaluate(el => getComputedStyle(el).backdropFilter)).toContain('blur')
    if (theme === 'dark') await capture(page, '03-auth-dark.png')

    await shell.getByLabel('Work email').fill('person@example.test')
    await shell.getByLabel('Password', { exact: true }).fill('Example-password-123')
    await shell.locator('.mode-group button').nth(1).click()
    await expect(shell.locator('form')).toHaveAttribute('data-auth-view', 'signup')
    await shell.locator('.mode-group button').nth(0).click()
    await expect(shell.locator('form')).toHaveAttribute('data-auth-view', 'login')

    await page.goto('/en/auth/otp')
    const otp = shell.locator('form[data-auth-view="otp"]')
    await expect(otp).toBeVisible()
    await otp.getByLabel('One-time password').fill('123456')
    await expect(otp.getByLabel('One-time password')).toHaveValue('123456')
    await expect(otp.getByLabel('One-time password')).toHaveCSS('direction', 'ltr')
    await expectNoOverflow(page)
  })
}

test('v2 Urdu RTL mirrors landing and auth without overlapping text', async ({ page }) => {
  await prepare(page, 'dark')

  for (const route of ['/ur', '/ur/auth/login']) {
    await page.goto(route)
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
    const root = page.getByTestId(route === '/ur' ? 'landing-below-hero' : 'auth-split-shell')
    await expect(root).toBeVisible()

    const pairs = route === '/ur'
      ? [['.bh-map', '.bh-finding'], ['.bh-privacy', '.bh-pricing']]
      : [['.brand-panel', '.form-panel']]
    for (const [start, end] of pairs) {
      const a = (await root.locator(start).boundingBox())!
      const b = (await root.locator(end).boundingBox())!
      expect(a.x).toBeGreaterThanOrEqual(b.x + b.width - 1)
    }

    const problems = await root.evaluate(el => {
      const issues: string[] = []
      const elements = Array.from(el.querySelectorAll<HTMLElement>('h1, h2, h3, p, label, button, .bh-eyebrow, .brand-eyebrow'))
        .filter(node => node.getClientRects().length > 0 && !node.closest('.sr-only') && (node.textContent ?? '').trim())
      for (const node of elements) {
        const cs = getComputedStyle(node)
        if (cs.letterSpacing !== 'normal' && cs.letterSpacing !== '0px') issues.push(`tracking: ${node.textContent}`)
        if (cs.textTransform !== 'none') issues.push(`transform: ${node.textContent}`)
        if (parseFloat(cs.lineHeight) / parseFloat(cs.fontSize) < 1.5) issues.push(`line-height: ${node.textContent}`)
      }
      const groups = [
        ['.brand-panel__top', '.brand-hero', '.brand-constellation', '.value-list'],
        ['.form-top', '.form-header', '.auth-form'],
        ['.below-hero__head', '.bh-loop', '.bh-showcase', '.bh-bottom']
      ]
      for (const group of groups) {
        const nodes = group.map(s => el.querySelector(s)).filter((n): n is Element => !!n && n.getClientRects().length > 0)
        for (let i = 0; i < nodes.length; i++) {
          for (let j = i + 1; j < nodes.length; j++) {
            const a = nodes[i].getBoundingClientRect()
            const b = nodes[j].getBoundingClientRect()
            if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
                Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) {
              issues.push(`overlap: ${nodes[i].className} / ${nodes[j].className}`)
            }
          }
        }
      }
      return issues
    })
    expect(problems).toEqual([])
    await expectNoOverflow(page)
  }
  await capture(page, '04-auth-urdu-rtl.png')
})

test('v2 landing and auth disable motion when reduced motion is preferred', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await prepare(page, 'light')
  for (const [route, id] of [['/hi', 'landing-below-hero'], ['/hi/auth/otp', 'auth-split-shell']]) {
    await page.goto(route)
    const root = page.getByTestId(id)
    await expect(root).toBeVisible()
    const moving = await root.evaluate(el => Array.from(el.querySelectorAll('*')).filter(node => {
      const cs = getComputedStyle(node)
      return cs.animationName !== 'none' || cs.transitionDuration.split(',').some(d => parseFloat(d) > 0)
    }).length)
    expect(moving).toBe(0)
    const heading = root.locator(route === '/hi' ? '.bh-title' : 'h1')
    expect(['0px', 'normal']).toContain(await heading.evaluate(el => getComputedStyle(el).letterSpacing))
  }
})
