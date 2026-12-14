import { nodePlatform } from '../runtime/node-platform.js'
import type { EnginePlatform } from '../runtime/platform.js'
import { nodeScanServices } from './node-scan-services.js'
import { scanWithPlatform, type ScanOptions, type ScanOutput } from './scan-core.js'

export { discardOutputTemps } from './node-scan-services.js'
export {
  InterruptedError,
  NON_LITERAL_SPECIFIER,
  OutputRefusedError,
  scanWithPlatform,
  type RunMeta,
  type ScanOptions,
  type ScanOutput
} from './scan-core.js'

/** Node: local disk, native paths, worker_threads parsers, on-disk caches and output files. */
export const nodeScanPlatform: EnginePlatform = { ...nodePlatform, node: nodeScanServices }

/**
 * Scans `root` into a canonical graph.json. Repository code is never executed.
 * Accounting failures throw before a file is written. `--strict` failures are returned after the write.
 */
export function scanRepository(root: string, options: ScanOptions = {}): Promise<ScanOutput> {
  return scanWithPlatform(nodeScanPlatform, root, options)
}
