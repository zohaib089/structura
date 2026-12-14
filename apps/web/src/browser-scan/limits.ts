/**
 * Limits for scanning in the browser. The browser keeps every file it reads in memory, so these are much lower than
 * the command line's. Above them the scan stops before reading anything and points to the Atlasmith CLI.
 */
export const BROWSER_SCAN_LIMITS = {
  /** Files that would be scanned (after ignore rules and the sensitive-file filter). */
  maxFiles: 50_000,
  /** Total size of those files. */
  maxSourceBytes: 1024 * 1024 * 1024,
  /** Zip only: entries in the archive, counting folders and files we skip. */
  maxZipEntries: 250_000,
  /** Zip only: a single file above this size that compresses better than maxZipRatio is treated as a zip bomb. */
  zipRatioFloorBytes: 1024 * 1024,
  maxZipRatio: 200,
  /** Zip only: the archive itself (the whole file is read into memory). */
  maxZipBytes: 1024 * 1024 * 1024,
  maxPathLength: 1024,
  maxPathDepth: 64
} as const

export type BrowserScanLimits = { -readonly [K in keyof typeof BROWSER_SCAN_LIMITS]: number }
