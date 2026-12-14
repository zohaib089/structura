/** One file the scan may read. The bytes are read only when the engine opens the file. */
export interface ScanInputFile {
  /** Relative POSIX path inside the project, no leading slash. */
  path: string
  size: number
  /** A picked file (read lazily) or bytes already unpacked from a zip. */
  source: File | Uint8Array
}

export interface ScanInput {
  /** Folder or zip name without extension, shown in the result. */
  name: string
  files: ScanInputFile[]
  /** Entries skipped before reading, by reason. */
  skipped: { total: number; sensitive: number; ignored: number; unsafe: number }
}

export function emptySkipped(): ScanInput['skipped'] {
  return { total: 0, sensitive: 0, ignored: 0, unsafe: 0 }
}
