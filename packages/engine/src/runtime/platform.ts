import type { GrammarSource } from '../adapters/grammar-source.js'
import type { RuntimeOverrides } from '../adapters/tree-sitter-runtime.js'
import type { ParseWorkerHost } from '../adapters/worker-host.js'
import type { ContentCache } from '../cache/content-cache.js'
import type { IncrementalScanCache, ScanCacheHeader } from '../cache/scan-cache.js'
import type { SourceFs } from '../fs/source-fs.js'
import type { PathOps } from './posix-path.js'

/** Files a scan writes. Only the Node platform writes; elsewhere the caller keeps `ScanOutput`. */
export interface ScanWritePlan {
  rootAbs: string
  graphPath: string
  graphPieces: readonly string[]
  run?: { path: string; json: string }
  receipt?: { path: string; json: string }
  incremental?: { path: string; cache: IncrementalScanCache }
}

/** Disk-backed services only the Node platform has: caches, the schema file and output writes. */
export interface NodeScanServices {
  defaultCacheDir(rootRealpath: string): string
  createContentCache(directory: string, enabled: boolean, fs: SourceFs): ContentCache
  loadIncrementalCache(path: string, header: ScanCacheHeader, fs: SourceFs): Promise<IncrementalScanCache>
  checkedInSchemaHash(): string
  writeOutputs(plan: ScanWritePlan): Promise<void>
}

/**
 * Everything the scan needs from its host. The scan core imports no `node:` module; Node supplies this from
 * node-platform.ts and the browser from browser-platform.ts.
 */
export interface EnginePlatform {
  readonly name: string
  /** Default source when the caller passes none. */
  readonly fs: SourceFs
  /** Path semantics of `fs` (native on Node, so Windows paths behave as before; POSIX in the browser). */
  readonly path: PathOps
  /** WASM grammar bytes. `overrides` carries Node test-hook paths; other platforms may ignore it. */
  grammarSource(overrides: RuntimeOverrides): GrammarSource
  /** Parser isolates. Undefined parses in-process (no worker to terminate a wedged grammar; timeouts still apply). */
  readonly parseWorkers?: ParseWorkerHost
  engineVersion(): string
  memoryUsage(): { heapUsed: number; rss: number; external: number }
  readonly node?: NodeScanServices
}

let installed: EnginePlatform | undefined

/** Sets the process default. Node entry points (`@atlasmith/engine`, the scan module, the parse worker) install Node. */
export function installPlatform(platform: EnginePlatform | undefined): void {
  installed = platform
}

/** The default platform, used where a caller passes no explicit source, path or grammar source. */
export function currentPlatform(): EnginePlatform {
  if (!installed) {
    throw new Error('No engine platform is installed. On Node import the engine package; in a browser use the browser-scan entry point.')
  }
  return installed
}
