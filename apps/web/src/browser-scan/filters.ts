/**
 * What the browser never reads. This runs on file names and sizes only, before any file is opened or unpacked.
 * The lists mirror the engine's (packages/engine/src/walker); tests/unit/browser-scan-filters.test.ts fails if they drift.
 * Project rules (.gitignore and the Atlasmith ignore file) are applied by the engine while it walks the tree.
 */

/** Folder names that are never scanned, at any depth. */
export const HARD_EXCLUDED_NAMES: readonly string[] = ['.git']

export const DEFAULT_IGNORED_DIRECTORIES: readonly string[] = [
  'node_modules', 'dist', 'build', 'coverage', '.next', '.nuxt', '.svelte-kit', '.turbo', '.cache', '.parcel-cache',
  '.venv', 'venv', '__pycache__', '.pytest_cache', '.mypy_cache', '.tox', '.idea', '.vscode', 'test-results', 'playwright-report',
  // Installed libraries and dependency folders.
  'site-packages', 'dist-packages', '__pypackages__', '.eggs', 'bower_components', 'jspm_packages', '.pnpm-store', '.yarn',
  'Pods', 'Carthage', '.bundle', '.gradle', '.m2', '.cargo', 'elm-stuff', '.dart_tool', '.pub-cache', '.stack-work', '_build',
  '__MACOSX'
]
/** Folder-name suffixes that are never entered (engine pattern `*.egg-info/`). */
export const DEFAULT_IGNORED_DIRECTORY_SUFFIXES: readonly string[] = ['.egg-info']
export const DEFAULT_IGNORED_FILE_NAMES: readonly string[] = ['.DS_Store', 'Thumbs.db', 'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml']
export const DEFAULT_IGNORED_PREFIXES: readonly string[] = ['._']
export const DEFAULT_IGNORED_SUFFIXES: readonly string[] = ['.tsbuildinfo', '.min.js', '.map']

const SENSITIVE_EXACT = new Set(['.env', '.npmrc', '.pypirc', '.netrc', '.htpasswd', '.git-credentials', 'credentials', 'credentials.json', 'secrets.json', 'service-account.json'])
const SENSITIVE_PREFIXES = ['.env.', 'id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519']
const SENSITIVE_SUFFIXES = ['.pem', '.key', '.p12', '.pfx', '.keystore', '.jks', '.ppk', '.kdbx']

/** Names of files that commonly hold secrets: private keys, certificates, .env files, credentials. */
export function isSensitiveFileName(name: string): boolean {
  const lower = name.toLowerCase()
  return SENSITIVE_EXACT.has(lower) || SENSITIVE_PREFIXES.some(prefix => lower.startsWith(prefix)) || SENSITIVE_SUFFIXES.some(suffix => lower.endsWith(suffix))
}

const directorySet = new Set([...HARD_EXCLUDED_NAMES, ...DEFAULT_IGNORED_DIRECTORIES])
const fileNameSet = new Set(DEFAULT_IGNORED_FILE_NAMES)

export type SkipReason = 'excluded-folder' | 'default-ignore' | 'sensitive-file'

/** True when a folder with this name (anywhere in the tree) is never entered. */
export function isIgnoredDirectoryName(name: string): boolean {
  return directorySet.has(name) || DEFAULT_IGNORED_DIRECTORY_SUFFIXES.some(suffix => name.length > suffix.length && name.endsWith(suffix))
}

/** Why a path is skipped before reading, or null when it may be read. `path` is relative and uses "/". */
export function skipReason(path: string): SkipReason | null {
  const segments = path.split('/')
  const name = segments[segments.length - 1] ?? ''
  for (let index = 0; index < segments.length - 1; index += 1) {
    const segment = segments[index] as string
    if (HARD_EXCLUDED_NAMES.includes(segment)) return 'excluded-folder'
    if (isIgnoredDirectoryName(segment)) return 'default-ignore'
  }
  // Go/PHP/Ruby vendored dependencies live in a top-level `vendor/`; a nested `vendor` can be source (e.g. Lua `lua/vendor`).
  if (segments[0] === 'vendor' && segments.length > 1) return 'default-ignore'
  if (isSensitiveFileName(name)) return 'sensitive-file'
  if (fileNameSet.has(name) || DEFAULT_IGNORED_PREFIXES.some(prefix => name.startsWith(prefix)) || DEFAULT_IGNORED_SUFFIXES.some(suffix => name.endsWith(suffix))) return 'default-ignore'
  return null
}
