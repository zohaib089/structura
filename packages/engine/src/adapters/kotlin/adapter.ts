import type { AdapterFileInput, AdapterParseOutcome, LanguageAdapter } from '../adapter.js'
import { extractKotlin } from './extract.js'

export const KOTLIN_ADAPTER_ID = 'kotlin'
export const KOTLIN_ADAPTER_VERSION = '1.0.0'

export function createKotlinAdapter(): LanguageAdapter {
  return {
    id: KOTLIN_ADAPTER_ID,
    version: KOTLIN_ADAPTER_VERSION,
    languageIds: ['kotlin'],
    async load(): Promise<void> {
      // Import extraction is a text scan; there is no grammar to load.
    },
    parse(input: AdapterFileInput): Promise<AdapterParseOutcome> {
      try {
        return Promise.resolve({ ok: true, result: extractKotlin(input.content, input.limits) })
      } catch (error) {
        const message = error instanceof Error ? error.message : 'kotlin parse failed'
        return Promise.resolve({ ok: false, reason: 'parser-error', message })
      }
    }
  }
}
