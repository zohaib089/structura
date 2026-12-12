import type { AdapterFileInput, AdapterParseOutcome, LanguageAdapter } from '../adapter.js'
import { extractCSharp } from './extract.js'

export const CSHARP_ADAPTER_ID = 'csharp'
export const CSHARP_ADAPTER_VERSION = '1.0.0'

export function createCSharpAdapter(): LanguageAdapter {
  return {
    id: CSHARP_ADAPTER_ID,
    version: CSHARP_ADAPTER_VERSION,
    languageIds: ['csharp'],
    async load(): Promise<void> {
      // Directive extraction is a text scan; there is no grammar to load.
    },
    parse(input: AdapterFileInput): Promise<AdapterParseOutcome> {
      try {
        return Promise.resolve({ ok: true, result: extractCSharp(input.content, input.limits) })
      } catch (error) {
        const message = error instanceof Error ? error.message : 'csharp parse failed'
        return Promise.resolve({ ok: false, reason: 'parser-error', message })
      }
    }
  }
}
