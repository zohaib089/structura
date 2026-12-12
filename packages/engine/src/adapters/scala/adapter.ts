import type { AdapterFileInput, AdapterParseOutcome, LanguageAdapter } from '../adapter.js'
import { extractScala } from './extract.js'

export const SCALA_ADAPTER_ID = 'scala'
export const SCALA_ADAPTER_VERSION = '1.0.0'

export function createScalaAdapter(): LanguageAdapter {
  return {
    id: SCALA_ADAPTER_ID,
    version: SCALA_ADAPTER_VERSION,
    languageIds: ['scala'],
    async load(): Promise<void> {
      // Import extraction is a text scan; there is no grammar to load.
    },
    parse(input: AdapterFileInput): Promise<AdapterParseOutcome> {
      try {
        return Promise.resolve({ ok: true, result: extractScala(input.content, input.limits) })
      } catch (error) {
        const message = error instanceof Error ? error.message : 'scala parse failed'
        return Promise.resolve({ ok: false, reason: 'parser-error', message })
      }
    }
  }
}
