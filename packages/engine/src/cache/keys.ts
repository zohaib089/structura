import { sha256Hex } from '../runtime/hash.js'

/** Cache-key helpers with no disk access, shared by the Node caches and the portable scan core. */
export interface ScanCacheHeader {
  engineVersion: string
  schemaHash: string
  limitsTag: string
  grammarFingerprint: string
  architectureConfigHash: string
}

/** `isInsideRoot` for a given path separator. */
export function insideRootWith(sep: string): (root: string, candidate: string) => boolean {
  return (root, candidate) => candidate === root || candidate.startsWith(root.endsWith(sep) ? root : `${root}${sep}`)
}

export function contentHash(bytes: Uint8Array): string {
  return sha256Hex(bytes)
}

export function limitsTag(limits: { maxIdentifierLength: number; maxSymbolsPerFile: number; maxEdgesPerFile: number }): string {
  return `${limits.maxIdentifierLength}:${limits.maxSymbolsPerFile}:${limits.maxEdgesPerFile}`
}

export function scanCacheHeader(
  engineVersion: string,
  schemaHash: string,
  limits: { maxIdentifierLength: number; maxSymbolsPerFile: number; maxEdgesPerFile: number },
  grammarFingerprint: string,
  architectureConfigHash: string
): ScanCacheHeader {
  return {
    engineVersion,
    schemaHash,
    limitsTag: limitsTag(limits),
    grammarFingerprint,
    architectureConfigHash
  }
}
