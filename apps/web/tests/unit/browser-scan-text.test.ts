import { describe, expect, it } from 'vitest'
import { inputErrorText } from '../../src/browser-scan/error-text'
import { formatBytes } from '../../src/browser-scan/format'
import { WEB_LOCALES } from '../../src/services/locale'
import { localScanEn, localScanMessages } from '../../src/services/local-scan-messages'

const tokens = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort()

describe('browser scan text', () => {
  it('formats sizes', () => {
    expect(formatBytes(0, 'en')).toBe('0 B')
    expect(formatBytes(1536, 'en')).toBe('1.5 KB')
    expect(formatBytes(1024 ** 3, 'en')).toBe('1 GB')
    expect(formatBytes(250 * 1024 * 1024, 'en')).toBe('250 MB')
  })

  it.each(WEB_LOCALES.map(locale => locale.tag))('has every message with the same placeholders in %s', tag => {
    const messages = localScanMessages(tag)
    for (const [key, value] of Object.entries(localScanEn)) {
      expect(tokens(messages[key as keyof typeof localScanEn]), tag + ' ' + key).toEqual(tokens(value))
    }
  })

  it.each(WEB_LOCALES.map(locale => locale.tag))('points to the Atlasmith CLI when a project is over the limit, in %s', tag => {
    const messages = localScanMessages(tag)
    const cases = [
      { type: 'input-error' as const, code: 'too-many-files' as const, count: 50_001, limit: 50_000 },
      { type: 'input-error' as const, code: 'too-large' as const, bytes: 2 * 1024 ** 3, limit: 1024 ** 3 },
      { type: 'input-error' as const, code: 'zip-too-large' as const, bytes: 2 * 1024 ** 3, limit: 1024 ** 3 },
      { type: 'input-error' as const, code: 'zip-too-many-entries' as const, count: 300_000, limit: 250_000 }
    ]
    for (const error of cases) {
      const text = inputErrorText(error, messages, tag)
      expect(text, tag + ' ' + error.code).toContain('npx atlasmith scan .')
      expect(text).toContain('Atlasmith')
      expect(text).not.toMatch(/\{\w+\}/)
      expect(text).not.toMatch(/structura/i)
    }
  })

  it.each(WEB_LOCALES.map(locale => locale.tag))('shows the real file limit in %s', tag => {
    const number = new Intl.NumberFormat(tag)
    const text = inputErrorText({ type: 'input-error', code: 'too-many-files', count: 5_001, limit: 5_000 }, localScanMessages(tag), tag)
    expect(text).toContain(number.format(5_000))
    expect(text).not.toContain(number.format(5_001))
  })

  it('shows the limit numbers in the sentence', () => {
    expect(inputErrorText({ type: 'input-error', code: 'too-large', bytes: 1.5 * 1024 ** 3, limit: 1024 ** 3 }, localScanMessages('en'), 'en')).toContain('1.5 GB')
  })

  it('isolates the path of an unsafe zip entry', () => {
    const text = inputErrorText({ type: 'input-error', code: 'zip-unsafe-path', path: '../evil.ts' }, localScanMessages('ur'), 'ur')
    expect(text).toContain('\u2068../evil.ts\u2069')
  })
})
