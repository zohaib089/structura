/**
 * Limits for scanning in the browser. The browser keeps every file it reads in memory, so these are much lower than
 * the command line's. Above them the scan stops before reading anything and points to the Atlasmith CLI.
 */
export const BROWSER_SCAN_LIMITS = {
  /** Files that would be scanned (after ignore rules and the sensitive-file filter). */
  maxFiles: 5_000,
  /** Total size of those files. */
  maxSourceBytes: 32 * 1024 * 1024,
  /** Zip only: entries in the archive, counting folders and files we skip. */
  maxZipEntries: 250_000,
  /**
   * Zip only: a single file above this unpacked size that compresses better than maxZipRatio is treated as a zip bomb.
   * Real repos have large, very repetitive files (vscode has a 1.3 MB bitmap at about 370:1), so the ratio is high
   * and only applies to big entries. The size limits and the streamed byte count bound everything else.
   */
  zipRatioFloorBytes: 1024 * 1024,
  maxZipRatio: 1000,
  /** Zip only: the archive itself (the whole file is read into memory). */
  maxZipBytes: 1024 * 1024 * 1024,
  maxPathLength: 1024,
  maxPathDepth: 64
} as const

export type BrowserScanLimits = { -readonly [K in keyof typeof BROWSER_SCAN_LIMITS]: number }

/** WebKit (Safari, and every browser on iPhone and iPad) used the most memory in the benchmark, so its limits are lower. */
export const WEBKIT_BROWSER_SCAN_LIMITS: BrowserScanLimits = {
  ...BROWSER_SCAN_LIMITS,
  maxFiles: 4_000,
  maxSourceBytes: 24 * 1024 * 1024
}

export interface BrowserIdentity {
  userAgent: string
  vendor?: string
  platform?: string
  maxTouchPoints?: number
}

/**
 * True for WebKit browsers: Safari on Mac, and every browser on iOS and iPadOS (all of them use WebKit there).
 * Chromium and Firefox on other systems are not WebKit.
 */
export function isWebKitBrowser(nav: BrowserIdentity): boolean {
  const ua = nav.userAgent
  if (/iPhone|iPad|iPod/.test(ua)) return true
  // iPadOS asks for desktop sites and reports itself as a Mac; a touch screen tells it apart.
  if (nav.platform === 'MacIntel' && (nav.maxTouchPoints ?? 0) > 1) return true
  if ((nav.vendor ?? '') === 'Apple Computer, Inc.') return true
  return /AppleWebKit/.test(ua) && /Safari/.test(ua) && !/Chrome|Chromium|CriOS|Edg|OPR|FxiOS|Firefox|Android/.test(ua)
}

/** The limits for the browser running this code. */
export function browserScanLimits(nav: BrowserIdentity | undefined = typeof navigator === 'undefined' ? undefined : navigator): BrowserScanLimits {
  return nav && isWebKitBrowser(nav) ? WEBKIT_BROWSER_SCAN_LIMITS : { ...BROWSER_SCAN_LIMITS }
}
