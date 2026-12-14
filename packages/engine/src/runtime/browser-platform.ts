import type { GrammarSource } from '../adapters/grammar-source.js'
import type { ParseWorkerHost } from '../adapters/worker-host.js'
import type { SourceFs } from '../fs/source-fs.js'
import { ENGINE_VERSION } from '../version.js'
import type { EnginePlatform } from './platform.js'
import { posix } from './posix-path.js'

export interface BrowserPlatformOptions {
  /** The tree to scan, for example `createMemorySourceFs`. Paths are POSIX. */
  fs: SourceFs
  /** Grammar bytes or URLs; every buffer is checked against the bundled SHA-256 pins. */
  grammars: GrammarSource
  /** Web Worker parser isolates (`webWorkerHost`). Omitted parses in-process on the calling thread. */
  parseWorkers?: ParseWorkerHost
}

/** A platform with no `node:` dependency: POSIX paths, pure-TS SHA-256, no caches and no output files. */
export function browserPlatform(options: BrowserPlatformOptions): EnginePlatform {
  return {
    name: 'browser',
    fs: options.fs,
    path: posix,
    grammarSource: () => options.grammars,
    ...(options.parseWorkers ? { parseWorkers: options.parseWorkers } : {}),
    engineVersion: () => ENGINE_VERSION,
    memoryUsage: () => ({ heapUsed: 0, rss: 0, external: 0 })
  }
}
