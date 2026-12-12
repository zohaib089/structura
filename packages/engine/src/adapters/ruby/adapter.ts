import type { AdapterFileInput, AdapterParseOutcome, LanguageAdapter } from '../adapter.js'
import { extractRuby } from './extract.js'

export const RUBY_ADAPTER_ID = 'ruby'
export const RUBY_ADAPTER_VERSION = '1.0.0'

export function createRubyAdapter(): LanguageAdapter {
  return {
    id: RUBY_ADAPTER_ID,
    version: RUBY_ADAPTER_VERSION,
    languageIds: ['ruby'],
    async load(): Promise<void> {
      // Require extraction is a text scan; there is no grammar to load.
    },
    parse(input: AdapterFileInput): Promise<AdapterParseOutcome> {
      try {
        return Promise.resolve({ ok: true, result: extractRuby(input.content, input.limits) })
      } catch (error) {
        const message = error instanceof Error ? error.message : 'ruby parse failed'
        return Promise.resolve({ ok: false, reason: 'parser-error', message })
      }
    }
  }
}
