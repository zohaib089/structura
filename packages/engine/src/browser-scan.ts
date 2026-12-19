/**
 * `@atlasmith/engine/browser-scan`: scan a `SourceFs` (an in-memory tree, or a browser file handle adapter) with no
 * `node:` import anywhere in the module graph. CI bundles this entry for the browser and fails on any Node built-in.
 *
 * The graph is byte-identical to a Node scan of the same tree. Nothing is written: no graph.json, run.json, receipt
 * or cache. The caller keeps `ScanOutput.graphJson`.
 */
import type { GrammarSource } from './adapters/grammar-source.js'
import type { ParseWorkerHost } from './adapters/worker-host.js'
import type { SourceFs } from './fs/source-fs.js'
import { browserPlatform } from './runtime/browser-platform.js'
import { scanWithPlatform, type ScanOptions, type ScanOutput } from './scan/scan-core.js'

export {
  bytesGrammarSource,
  grammarUrlsUnder,
  urlGrammarSource,
  CORE_WASM_FILE,
  GRAMMAR_FILES,
  GRAMMAR_IDS,
  type GrammarBytes,
  type GrammarId,
  type GrammarManifest,
  type GrammarSource,
  type GrammarUrls
} from './adapters/grammar-source.js'
export { GRAMMAR_PINS } from './adapters/grammar-pins.js'
export { webWorkerHost, type ParseWorkerHandle, type ParseWorkerHost, type WebWorkerLike } from './adapters/worker-host.js'
export { startBrowserParseWorker, type WorkerScopeLike } from './adapters/browser-parse-worker.js'
export { createMemorySourceFs, type MemorySourceFsInput } from './fs/memory-source-fs.js'
export type { SourceFileHandle, SourceFs, SourceStat } from './fs/source-fs.js'
export { InterruptedError, OutputRefusedError } from './scan/errors.js'
export type { RunMeta, ScanOutput } from './scan/scan-core.js'
export { browserPlatform, type BrowserPlatformOptions } from './runtime/browser-platform.js'
export {
  DEFAULT_REACH_MAX_DEPTH,
  MINIMAL_START_REACH,
  isPythonDunderMainPath,
  isSideFolderPath,
  rankEntryCandidates,
  selectDefaultEntryPoint,
  type RankedEntryCandidate
} from './graph/entry-ranking.js'

/** Options for a browser scan: the graph-shaping scan options, minus everything that names a file to write. */
export type BrowserScanOptions = Omit<ScanOptions, 'fs' | 'outDir' | 'graphPath' | 'metaPath' | 'cacheDir' | 'cachePath' | 'noCache' | 'receiptPath' | 'receiptSigner'> & {
  fs: SourceFs
  grammars: GrammarSource
  /** Web Worker parser isolates. Omitted parses in-process. */
  parseWorkers?: ParseWorkerHost
}

/** Scans `root` (an absolute POSIX path inside `options.fs`). */
export function browserScan(root: string, options: BrowserScanOptions): Promise<ScanOutput> {
  const { fs, grammars, parseWorkers, ...scanOptions } = options
  const platform = browserPlatform({ fs, grammars, ...(parseWorkers ? { parseWorkers } : {}) })
  return scanWithPlatform(platform, root, { ...scanOptions, fs, noCache: true, metaPath: null, receiptPath: null })
}
