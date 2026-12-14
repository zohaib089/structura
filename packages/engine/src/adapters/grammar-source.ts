import { AdapterLoadError } from './adapter.js'
import { GRAMMAR_PINS } from './grammar-pins.js'

export const GRAMMAR_IDS = ['typescript', 'tsx', 'javascript', 'python'] as const
export type GrammarId = typeof GRAMMAR_IDS[number]

export interface GrammarManifest {
  manifestVersion: number
  runtime: { sha256: string; version: string }
  grammars: Record<string, { sha256: string; version: string }>
}

/**
 * Where the tree-sitter WASM bytes come from. A source only supplies bytes; `TreeSitterRuntime` checks every
 * buffer against the manifest's SHA-256 pin before it is instantiated, whatever the source.
 */
export interface GrammarSource {
  /** The pins to verify against. */
  manifest(adapterId: string): GrammarManifest
  coreWasm(adapterId: string): Promise<Uint8Array>
  grammarWasm(adapterId: string, grammar: GrammarId): Promise<Uint8Array>
}

/** File name of each grammar in `@vscode/tree-sitter-wasm/wasm/`, and of the core runtime. */
export const GRAMMAR_FILES: Readonly<Record<GrammarId, string>> = {
  typescript: 'tree-sitter-typescript.wasm',
  tsx: 'tree-sitter-tsx.wasm',
  javascript: 'tree-sitter-javascript.wasm',
  python: 'tree-sitter-python.wasm'
}
export const CORE_WASM_FILE = 'web-tree-sitter.wasm'

const notFound = (adapterId: string, what: string, detail: string, cause?: unknown): AdapterLoadError =>
  new AdapterLoadError(adapterId, 'WASM_NOT_FOUND', `Cannot load the ${what} (${detail}).`, cause === undefined ? undefined : { cause })

export interface GrammarBytes {
  core: Uint8Array
  grammars: Partial<Record<GrammarId, Uint8Array>>
}

/** Grammars already in memory (bundled, or read by the host). Pins default to the packaged manifest. */
export function bytesGrammarSource(bytes: GrammarBytes, manifest: GrammarManifest = GRAMMAR_PINS): GrammarSource {
  return {
    manifest: () => manifest,
    coreWasm: async () => bytes.core,
    async grammarWasm(adapterId, grammar) {
      const found = bytes.grammars[grammar]
      if (!found) throw notFound(adapterId, `${grammar} grammar`, 'no bytes were supplied')
      return found
    }
  }
}

export interface GrammarUrls {
  core: string | URL
  grammars: Partial<Record<GrammarId, string | URL>>
}

type FetchLike = (url: string) => Promise<{ ok: boolean; status: number; arrayBuffer(): Promise<ArrayBuffer> }>

/** The URL of every file under one base URL, using the published file names. */
export function grammarUrlsUnder(base: string | URL): GrammarUrls {
  const root = new URL(base.toString().endsWith('/') ? base.toString() : `${base.toString()}/`)
  const grammars: Partial<Record<GrammarId, URL>> = {}
  for (const id of GRAMMAR_IDS) grammars[id] = new URL(GRAMMAR_FILES[id], root)
  return { core: new URL(CORE_WASM_FILE, root), grammars }
}

/** Grammars fetched from URLs (a base URL, or one URL per file). Each response is checked against its pin. */
export function urlGrammarSource(
  urls: GrammarUrls | string | URL,
  options: { fetch?: FetchLike; manifest?: GrammarManifest } = {}
): GrammarSource {
  const resolved = typeof urls === 'string' || urls instanceof URL ? grammarUrlsUnder(urls) : urls
  const manifest = options.manifest ?? GRAMMAR_PINS
  const load = async (adapterId: string, what: string, url: string | URL | undefined): Promise<Uint8Array> => {
    if (url === undefined) throw notFound(adapterId, what, 'no URL was supplied')
    const fetchImpl = options.fetch ?? (globalThis.fetch as unknown as FetchLike | undefined)
    if (!fetchImpl) throw notFound(adapterId, what, 'fetch is not available')
    let response
    try {
      response = await fetchImpl(url.toString())
    } catch (error) {
      throw notFound(adapterId, what, url.toString(), error)
    }
    if (!response.ok) throw notFound(adapterId, what, `${url.toString()}: HTTP ${response.status}`)
    return new Uint8Array(await response.arrayBuffer())
  }
  return {
    manifest: () => manifest,
    coreWasm: adapterId => load(adapterId, 'tree-sitter core WASM', resolved.core),
    grammarWasm: (adapterId, grammar) => load(adapterId, `${grammar} grammar`, resolved.grammars[grammar])
  }
}
