import { Sha256 } from './sha256.js'

/** The part of a `node:crypto` Hash the engine uses. */
export interface Sha256Hasher {
  update(data: string | Uint8Array): Sha256Hasher
  digest(encoding: 'hex'): string
}

export type Sha256Factory = () => Sha256Hasher

/** Portable default: pure TypeScript, identical output to `node:crypto`. */
export const portableSha256: Sha256Factory = () => new Sha256()

let factory: Sha256Factory = portableSha256

/**
 * Selects the SHA-256 implementation. The Node entry point installs `node:crypto` (faster); the browser keeps the
 * portable one. Both give byte-identical digests, so this never changes a hash, cache key or graph.
 */
export function setSha256Factory(next: Sha256Factory): void {
  factory = next
}

export function createSha256(): Sha256Hasher {
  return factory()
}

export function sha256Hex(data: string | Uint8Array): string {
  return factory().update(data).digest('hex')
}
