import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { nodeGrammarSource } from '../adapters/node-grammar-source.js'
import { nodeWorkerHost } from '../adapters/node-worker-host.js'
import { nodeSourceFs } from '../fs/node-source-fs.js'
import { setSha256Factory } from './hash.js'
import { installPlatform, type EnginePlatform } from './platform.js'

function engineVersion(): string {
  try {
    const parsed = JSON.parse(readFileSync(fileURLToPath(new URL('../../package.json', import.meta.url)), 'utf8')) as { version?: string }
    return typeof parsed.version === 'string' ? parsed.version : '0.0.0'
  } catch {
    return '0.0.0'
  }
}

/**
 * Node: the local disk, native `node:path` (Windows semantics kept), grammars from this package's dependencies,
 * `worker_threads` parser isolates. Caches and output writes are added by the scan module (node-scan-services.ts).
 */
export const nodePlatform: EnginePlatform = {
  name: 'node',
  fs: nodeSourceFs,
  path,
  grammarSource: overrides => nodeGrammarSource(overrides),
  parseWorkers: nodeWorkerHost,
  engineVersion,
  memoryUsage: () => process.memoryUsage()
}

/** Makes Node the process default and hashes with `node:crypto` (same digests as the portable SHA-256, faster). */
export function installNodePlatform(): void {
  setSha256Factory(() => createHash('sha256'))
  installPlatform(nodePlatform)
}

installNodePlatform()
