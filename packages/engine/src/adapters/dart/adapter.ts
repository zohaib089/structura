import type { AdapterFileInput, AdapterParseOutcome, LanguageAdapter } from '../adapter.js'
import { extractDart } from './extract.js'

export const DART_ADAPTER_ID = 'dart'
export const DART_ADAPTER_VERSION = '1.0.0'

export function createDartAdapter(): LanguageAdapter {
  return {
    id: DART_ADAPTER_ID,
    version: DART_ADAPTER_VERSION,
    languageIds: ['dart'],
    async load(): Promise<void> {
      // Directive extraction is a text scan; there is no grammar to load.
    },
    parse(input: AdapterFileInput): Promise<AdapterParseOutcome> {
      try {
        return Promise.resolve({ ok: true, result: extractDart(input.content, input.limits) })
      } catch (error) {
        const message = error instanceof Error ? error.message : 'dart parse failed'
        return Promise.resolve({ ok: false, reason: 'parser-error', message })
      }
    }
  }
}
