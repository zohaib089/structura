import type { ScanInputErrorCode } from './errors'

/** What the page asks the scan worker to read. Pickers hand over their files, handle or zip; the worker lists and scans them. */
export type ScanRequest =
  | { kind: 'files'; files: File[] }
  | { kind: 'directory'; handle: FileSystemDirectoryHandle }
  | { kind: 'zip'; file: File }

export type ScanPhase = 'listing' | 'reading' | 'building'

export interface ScanStats {
  name: string
  files: number
  bytes: number
  skipped: number
  sensitive: number
  elapsedMs: number
}

export type ScanReply =
  | { type: 'progress'; phase: ScanPhase; read: number; total: number }
  /** The graph as UTF-8 JSON bytes, moved (not copied) from the worker. Never one giant string. */
  | { type: 'done'; graphBytes: Uint8Array; stats: ScanStats }
  /** The graph is too big to hand back, even as bytes. */
  | { type: 'graph-too-large' }
  | { type: 'input-error'; code: ScanInputErrorCode; count?: number; limit?: number; bytes?: number; path?: string }
  | { type: 'failed'; message: string }
