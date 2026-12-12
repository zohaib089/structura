import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const css = readFileSync(resolve(__dirname, '../../src/style.css'), 'utf8')

describe('RTL chevron flips', () => {
  it.each(['.report-header__back svg', '.head-back svg', '.projects-home__chevron svg', '.cta-arrow'])(
    'mirrors %s with a global html[dir=rtl] rule',
    (selector) => {
      const rule = new RegExp(`html\\[dir='rtl'\\] ${selector.replace(/[.\[\]]/g, '\\$&')}`)
      expect(css).toMatch(rule)
    }
  )

  it('uses scaleX(-1) for the report back chevron', () => {
    const block = css.slice(css.indexOf(".report-header__back svg"))
    expect(block.slice(0, block.indexOf('}'))).toContain('scaleX(-1)')
  })
})
