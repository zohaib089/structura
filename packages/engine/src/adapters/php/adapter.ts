import type { AdapterFileInput, AdapterParseOutcome, LanguageAdapter } from '../adapter.js'
import { extractPhp } from './extract.js'

export const PHP_ADAPTER_ID = 'php'
export const PHP_ADAPTER_VERSION = '1.0.0'

export function createPhpAdapter(): LanguageAdapter {
  return {
    id: PHP_ADAPTER_ID,
    version: PHP_ADAPTER_VERSION,
    languageIds: ['php'],
    async load(): Promise<void> {
      // Statement extraction is a text scan; there is no grammar to load.
    },
    parse(input: AdapterFileInput): Promise<AdapterParseOutcome> {
      try {
        return Promise.resolve({ ok: true, result: extractPhp(input.content, input.limits) })
      } catch (error) {
        const message = error instanceof Error ? error.message : 'php parse failed'
        return Promise.resolve({ ok: false, reason: 'parser-error', message })
      }
    }
  }
}
