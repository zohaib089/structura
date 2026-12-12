import type { AdapterFileInput, AdapterParseOutcome, LanguageAdapter } from '../adapter.js'
import { extractLua } from './extract.js'

export const LUA_ADAPTER_ID = 'lua'
export const LUA_ADAPTER_VERSION = '1.0.0'

export function createLuaAdapter(): LanguageAdapter {
  return {
    id: LUA_ADAPTER_ID,
    version: LUA_ADAPTER_VERSION,
    languageIds: ['lua'],
    async load(): Promise<void> {
      // Require extraction is a text scan; there is no grammar to load.
    },
    parse(input: AdapterFileInput): Promise<AdapterParseOutcome> {
      try {
        return Promise.resolve({ ok: true, result: extractLua(input.content, input.limits) })
      } catch (error) {
        const message = error instanceof Error ? error.message : 'lua parse failed'
        return Promise.resolve({ ok: false, reason: 'parser-error', message })
      }
    }
  }
}
