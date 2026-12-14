import { unzipSync, type UnzipFileInfo } from 'fflate'
import { InputBudget } from './collect'
import { ScanInputError } from './errors'
import { skipReason } from './filters'
import { emptySkipped, type ScanInput, type ScanInputFile } from './input'
import { BROWSER_SCAN_LIMITS, type BrowserScanLimits } from './limits'
import { checkEntryPath } from './paths'

type ZipLimits = Pick<BrowserScanLimits, 'maxFiles' | 'maxSourceBytes' | 'maxZipEntries' | 'zipRatioFloorBytes' | 'maxZipRatio' | 'maxZipBytes'>

/** "My Project.zip" -> "My Project". */
export function zipProjectName(fileName: string): string {
  return fileName.replace(/\.zip$/i, '').trim() || 'project'
}

/**
 * Reads a zip into memory with its safety checks. Everything is decided from the archive's index (names and sizes)
 * before any entry is unpacked, so a skipped entry costs nothing:
 * - too many entries, or an archive over the size limit, is refused;
 * - an absolute path, a `..`, a drive letter or a control character anywhere in the archive refuses the whole archive;
 * - folders, ignored paths and sensitive files (.env, keys, certificates) are never unpacked;
 * - the files that would be unpacked must fit the file-count and size limits, and a large entry that claims to
 *   shrink by more than maxZipRatio is refused as a zip bomb;
 * - an entry that does not unpack to the size it declares is refused.
 * A single top-level folder shared by every file (the GitHub download layout) is removed from the paths.
 */
export function readZip(bytes: Uint8Array, limits: ZipLimits = BROWSER_SCAN_LIMITS): ScanInput & { rootFolder: string | null } {
  if (bytes.length > limits.maxZipBytes) throw new ScanInputError('zip-too-large', { bytes: bytes.length, limit: limits.maxZipBytes })
  const budget = new InputBudget(limits)
  const skipped = emptySkipped()
  const wanted = new Map<string, string>()
  const topFolders = new Set<string>()
  let entries = 0
  let hasTopLevelFile = false

  const filter = (info: UnzipFileInfo): boolean => {
    entries += 1
    if (entries > limits.maxZipEntries) throw new ScanInputError('zip-too-many-entries', { count: entries, limit: limits.maxZipEntries })
    const checked = checkEntryPath(info.name)
    if (!checked.ok) {
      if (checked.reason === 'empty') return false
      throw new ScanInputError('zip-unsafe-path', { path: info.name.slice(0, 120) })
    }
    if (info.name.endsWith('/') || info.name.endsWith('\\')) return false
    if (info.compression !== 0 && info.compression !== 8) throw new ScanInputError('zip-unsupported', { path: checked.path })
    const slash = checked.path.indexOf('/')
    if (slash === -1) hasTopLevelFile = true
    else topFolders.add(checked.path.slice(0, slash))
    return true
  }

  // First pass: list the index only (no entry is unpacked) and decide what to unpack.
  const names: Array<{ raw: string; path: string; size: number }> = []
  try {
    unzipSync(bytes, {
      filter: info => {
        if (!filter(info)) return false
        if (info.originalSize > limits.zipRatioFloorBytes && info.size > 0 && info.originalSize / info.size > limits.maxZipRatio) {
          throw new ScanInputError('zip-bomb', { path: info.name.slice(0, 120) })
        }
        names.push({ raw: info.name, path: (checkEntryPath(info.name) as { path: string }).path, size: info.originalSize })
        return false
      }
    })
  } catch (error) {
    if (error instanceof ScanInputError) throw error
    throw new ScanInputError('zip-invalid')
  }

  const strip = !hasTopLevelFile && topFolders.size === 1 ? ([...topFolders][0] as string) : null
  for (const entry of names) {
    const path = strip ? entry.path.slice(strip.length + 1) : entry.path
    if (!path) continue
    const reason = skipReason(path)
    if (reason) {
      skipped[reason === 'sensitive-file' ? 'sensitive' : 'ignored'] += 1
      skipped.total += 1
      continue
    }
    budget.add(entry.size)
    wanted.set(entry.raw, path)
  }
  if (wanted.size === 0) throw new ScanInputError('empty')

  // Second pass: unpack only what passed.
  const files: ScanInputFile[] = []
  let unpacked: Record<string, Uint8Array>
  try {
    unpacked = unzipSync(bytes, { filter: info => wanted.has(info.name) })
  } catch {
    throw new ScanInputError('zip-invalid')
  }
  const declared = new Map(names.map(entry => [entry.raw, entry.size]))
  for (const [raw, path] of wanted) {
    const data = unpacked[raw]
    if (!data || data.length !== declared.get(raw)) throw new ScanInputError('zip-invalid', { path })
    files.push({ path, size: data.length, source: data })
  }
  return { name: '', files, skipped, rootFolder: strip }
}
