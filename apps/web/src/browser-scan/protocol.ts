import type { ScanInputErrorCode } from './errors'

/** Which architecture rules source was applied during a local browser scan. */
export type ScanRulesSource = 'repo' | 'project' | 'workspace' | 'none'

/** What the page asks the scan worker to read. Pickers hand over their files, handle or zip; the worker lists and scans them. */
export type ScanRequest =
  | { kind: 'files'; files: File[]; workspaceRulesYaml?: string | null; savedRulesSource?: 'project' | 'workspace' }
  | { kind: 'directory'; handle: FileSystemDirectoryHandle; workspaceRulesYaml?: string | null; savedRulesSource?: 'project' | 'workspace' }
  | { kind: 'zip'; file: File; workspaceRulesYaml?: string | null; savedRulesSource?: 'project' | 'workspace' }

export type ScanPhase = 'listing' | 'reading' | 'building'

export interface ScanStats {
  name: string
  files: number
  bytes: number
  skipped: number
  sensitive: number
  elapsedMs: number
  rulesSource?: ScanRulesSource
}

export type ScanReply =
  | { type: 'progress'; phase: ScanPhase; read: number; total: number }
  /** The graph as UTF-8 JSON bytes, moved (not copied) from the worker. Never one giant string. */
  | { type: 'done'; graphBytes: Uint8Array; stats: ScanStats }
  /** The graph is too big to hand back, even as bytes. */
  | { type: 'graph-too-large' }
  | { type: 'input-error'; code: ScanInputErrorCode; count?: number; limit?: number; bytes?: number; path?: string }
  | { type: 'failed'; message: string }
