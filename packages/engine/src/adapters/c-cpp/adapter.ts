import type { AdapterFileInput, AdapterParseOutcome, LanguageAdapter } from '../adapter.js'
import { extractCInclude } from './extract.js'

export const C_CPP_ADAPTER_ID = 'c-cpp'
export const C_CPP_ADAPTER_VERSION = '1.0.0'

/** One adapter for both languages: `#include` handling is identical in C and C++. */
export function createCCppAdapter(): LanguageAdapter {
  return {
    id: C_CPP_ADAPTER_ID,
    version: C_CPP_ADAPTER_VERSION,
    languageIds: ['c', 'cpp'],
    async load(): Promise<void> {
      // Directive extraction is a text scan; there is no grammar to load.
    },
    parse(input: AdapterFileInput): Promise<AdapterParseOutcome> {
      try {
        return Promise.resolve({ ok: true, result: extractCInclude(input.content, input.limits) })
      } catch (error) {
        const message = error instanceof Error ? error.message : 'c/c++ parse failed'
        return Promise.resolve({ ok: false, reason: 'parser-error', message })
      }
    }
  }
}
