import type { AdapterFileInput, AdapterParseOutcome, LanguageAdapter } from '../adapter.js'
import { extractSwift } from './extract.js'

export const SWIFT_ADAPTER_ID = 'swift'
export const SWIFT_ADAPTER_VERSION = '1.0.0'

export function createSwiftAdapter(): LanguageAdapter {
  return {
    id: SWIFT_ADAPTER_ID,
    version: SWIFT_ADAPTER_VERSION,
    languageIds: ['swift'],
    async load(): Promise<void> {
      // Import extraction is a text scan; there is no grammar to load.
    },
    parse(input: AdapterFileInput): Promise<AdapterParseOutcome> {
      try {
        return Promise.resolve({ ok: true, result: extractSwift(input.content, input.limits) })
      } catch (error) {
        const message = error instanceof Error ? error.message : 'swift parse failed'
        return Promise.resolve({ ok: false, reason: 'parser-error', message })
      }
    }
  }
}
