import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { AdapterLoadError } from './adapter.js'
import type { GrammarId, GrammarManifest, GrammarSource } from './grammar-source.js'
import type { RuntimeOverrides } from './tree-sitter-runtime.js'

/** Files are only ever resolved from this package's own dependencies, never from the scanned repo. */
const GRAMMAR_SPECIFIERS: Readonly<Record<GrammarId, string>> = {
  typescript: '@vscode/tree-sitter-wasm/wasm/tree-sitter-typescript.wasm',
  tsx: '@vscode/tree-sitter-wasm/wasm/tree-sitter-tsx.wasm',
  javascript: '@vscode/tree-sitter-wasm/wasm/tree-sitter-javascript.wasm',
  python: '@vscode/tree-sitter-wasm/wasm/tree-sitter-python.wasm'
}
const CORE_WASM_SPECIFIER = 'web-tree-sitter/web-tree-sitter.wasm'

const nodeRequire = createRequire(import.meta.url)

/** Path of the packaged manifest: `<package root>/grammars.manifest.json` (same location from src/ and dist/). */
export const MANIFEST_PATH = resolve(dirname(fileURLToPath(import.meta.url)), '../../grammars.manifest.json')

let packagedManifest: GrammarManifest | undefined
export function loadPackagedManifest(adapterId = 'engine'): GrammarManifest {
  if (!packagedManifest) {
    try {
      const parsed = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')) as GrammarManifest
      if (parsed.manifestVersion !== 1 || typeof parsed.runtime?.sha256 !== 'string') throw new Error('unexpected manifest shape')
      packagedManifest = parsed
    } catch (error) {
      throw new AdapterLoadError(adapterId, 'MANIFEST_UNAVAILABLE', `Cannot read grammars.manifest.json (${(error as Error).message}). The installation is incomplete or tampered with.`, { cause: error })
    }
  }
  return packagedManifest
}

function readBytes(adapterId: string, path: string, what: string): Uint8Array {
  try {
    return readFileSync(path)
  } catch (error) {
    throw new AdapterLoadError(adapterId, 'WASM_NOT_FOUND', `Cannot read the ${what} (${path}). Reinstall dependencies (npm install).`, { cause: error })
  }
}

/** Reads the WASM files from this package's dependencies (or the test-hook paths in `overrides`). */
export function nodeGrammarSource(overrides: RuntimeOverrides = {}): GrammarSource {
  return {
    manifest: adapterId => loadPackagedManifest(adapterId),
    async coreWasm(adapterId) {
      let corePath: string
      try {
        corePath = overrides.resolveCoreWasm ? overrides.resolveCoreWasm() : nodeRequire.resolve(CORE_WASM_SPECIFIER)
      } catch (error) {
        throw new AdapterLoadError(adapterId, 'WASM_NOT_FOUND', `Cannot locate the tree-sitter core WASM (${CORE_WASM_SPECIFIER}). Reinstall dependencies (npm install).`, { cause: error })
      }
      return readBytes(adapterId, corePath, 'tree-sitter core WASM')
    },
    async grammarWasm(adapterId, grammar) {
      let wasmPath: string
      try {
        wasmPath = overrides.resolveGrammar ? overrides.resolveGrammar(grammar) : nodeRequire.resolve(GRAMMAR_SPECIFIERS[grammar])
      } catch (error) {
        throw new AdapterLoadError(adapterId, 'WASM_NOT_FOUND', `Cannot locate the ${grammar} grammar (${GRAMMAR_SPECIFIERS[grammar]}). Reinstall dependencies (npm install).`, { cause: error })
      }
      return readBytes(adapterId, wasmPath, `${grammar} grammar`)
    }
  }
}
