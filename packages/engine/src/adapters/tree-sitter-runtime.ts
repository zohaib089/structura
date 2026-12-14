import { Language, Parser } from 'web-tree-sitter'
import { sha256Hex } from '../runtime/hash.js'
import { utf8Encode } from '../runtime/bytes.js'
import { currentPlatform } from '../runtime/platform.js'
import { AdapterLoadError } from './adapter.js'
import { GRAMMAR_IDS, type GrammarId, type GrammarManifest, type GrammarSource } from './grammar-source.js'

export { GRAMMAR_IDS, type GrammarId, type GrammarManifest, type GrammarSource }

/**
 * Pinned grammar source: `@vscode/tree-sitter-wasm` (Microsoft, MIT) ships pre-built,
 * dependency-free WASM grammars compatible with `web-tree-sitter` 0.27. `tree-sitter-wasms@0.1.x`
 * was evaluated and rejected: its binaries use a dylink section web-tree-sitter 0.27 cannot load.
 *
 * Integrity (threat C-12): each `.wasm` is loaded ONCE into a buffer (from disk, from bytes or from a URL; see
 * {@link GrammarSource}), the SHA-256 of THAT buffer is compared with the manifest pin, and the same buffer is
 * instantiated. There is no hash-then-reopen window. Mismatch or a missing file is fatal. On Node, files are only
 * ever resolved from this package's own dependencies, never from the scanned repo.
 */
export interface RuntimeOverrides {
  /** Where WASM bytes come from. Default: the current platform's source (on Node, this package's dependencies). */
  source?: GrammarSource
  /** Test hook (Node source): map a grammar id to an absolute `.wasm` path. */
  resolveGrammar?: (grammar: GrammarId) => string
  /** Test hook (Node source): absolute path of the core `web-tree-sitter.wasm`. */
  resolveCoreWasm?: () => string
  /** Test hook: manifest to verify against (default: the source's manifest). */
  manifest?: GrammarManifest
}

/** The default grammar manifest of the current platform (on Node: the packaged grammars.manifest.json). */
export function loadManifest(adapterId = 'engine'): GrammarManifest {
  return currentPlatform().grammarSource({}).manifest(adapterId)
}

/** Stable fingerprint of the grammar set, part of every cache key. */
export function grammarFingerprint(manifest: GrammarManifest = loadManifest()): string {
  return sha256Hex(utf8Encode(JSON.stringify([manifest.runtime.sha256, ...Object.entries(manifest.grammars).sort().map(([name, entry]) => [name, entry.sha256])])))
}

function verified(adapterId: string, bytes: Uint8Array, expected: string | undefined, what: string): Uint8Array {
  const actual = sha256Hex(bytes)
  if (expected === undefined || actual !== expected) {
    throw new AdapterLoadError(adapterId, 'GRAMMAR_INTEGRITY', `The ${what} does not match grammars.manifest.json (expected ${expected ?? 'an entry'}, got ${actual}). Refusing to load it; reinstall dependencies.`)
  }
  return new Uint8Array(bytes)
}

let initPromise: Promise<void> | undefined

function initRuntime(adapterId: string, source: GrammarSource, manifest: GrammarManifest): Promise<void> {
  initPromise ??= (async () => {
    const wasmBinary = verified(adapterId, await source.coreWasm(adapterId), manifest.runtime.sha256, 'tree-sitter core WASM')
    try {
      // The bytes are supplied, so the runtime never fetches a file; naming it directly keeps web-tree-sitter from
      // building a URL from `import.meta.url`, which a classic-script (IIFE) bundle does not have.
      await Parser.init({ wasmBinary, locateFile: (name: string) => name })
    } catch (error) {
      throw new AdapterLoadError(adapterId, 'RUNTIME_INIT_FAILED', `Failed to initialise the tree-sitter WASM runtime: ${(error as Error).message}`, { cause: error })
    }
  })().catch(error => {
    initPromise = undefined // allow a retry; the failure is still reported to this caller
    throw error
  })
  return initPromise
}

/**
 * Lazily loads web-tree-sitter and grammar WASM files, one parser per grammar.
 * Failures are explicit `AdapterLoadError`s; the scan aborts instead of reporting "0 files parsed".
 */
export class TreeSitterRuntime {
  private readonly parsers = new Map<GrammarId, Promise<Parser>>()

  constructor(private readonly adapterId: string, private readonly overrides: RuntimeOverrides = {}) {}

  getParser(grammar: GrammarId): Promise<Parser> {
    let pending = this.parsers.get(grammar)
    if (!pending) {
      pending = this.createParser(grammar)
      this.parsers.set(grammar, pending)
      pending.catch(() => this.parsers.delete(grammar))
    }
    return pending
  }

  /** Drops every parser (used after a trap so the next file gets a fresh instance). */
  reset(): void {
    for (const pending of this.parsers.values()) void pending.then(parser => parser.delete()).catch(() => undefined)
    this.parsers.clear()
  }

  private async createParser(grammar: GrammarId): Promise<Parser> {
    const source = this.overrides.source ?? currentPlatform().grammarSource(this.overrides)
    const manifest = this.overrides.manifest ?? source.manifest(this.adapterId)
    await initRuntime(this.adapterId, source, manifest)
    const bytes = verified(this.adapterId, await source.grammarWasm(this.adapterId, grammar), manifest.grammars[grammar]?.sha256, `${grammar} grammar`)
    try {
      const language = await Language.load(bytes)
      const parser = new Parser()
      parser.setLanguage(language)
      return parser
    } catch (error) {
      throw new AdapterLoadError(this.adapterId, 'GRAMMAR_LOAD_FAILED', `Failed to load the ${grammar} grammar: ${(error as Error).message}`, { cause: error })
    }
  }
}
