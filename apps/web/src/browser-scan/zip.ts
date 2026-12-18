import { Unzip, UnzipInflate, UnzipPassThrough, unzipSync, type UnzipFileInfo } from 'fflate'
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

/** Bytes pushed into the streaming reader at a time, so a bomb is stopped soon after it passes its declared size. */
const STREAM_CHUNK_BYTES = 64 * 1024

/**
 * Reads a zip into memory with its safety checks. Everything is decided from the archive's index (names and sizes)
 * before any entry is unpacked, so a skipped entry costs nothing:
 * - too many entries, or an archive over the size limit, is refused;
 * - an absolute path, a `..`, a drive letter or a control character anywhere in the archive refuses the whole archive;
 * - folders, ignored paths and sensitive files (.env, keys, certificates) are never unpacked;
 * - the files that would be unpacked must fit the file-count and size limits, and a large entry that claims to
 *   shrink by more than maxZipRatio is refused as a zip bomb;
 * - unpacking streams each entry and counts the bytes that really come out: an entry that gives more than the size it
 *   declares, or more than the size limit in total, stops the read as a zip bomb.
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
    if (slash === -1) {
      if (!skipReason(checked.path)) hasTopLevelFile = true
    } else {
      const top = checked.path.slice(0, slash)
      if (top !== '__MACOSX') topFolders.add(top)
    }
    return true
  }

  // First pass: list the index only (no entry is unpacked) and decide what to unpack.
  const names: Array<{ raw: string; path: string; size: number }> = []
  try {
    unzipSync(bytes, {
      filter: info => {
        if (!filter(info)) return false
        if (info.originalSize > limits.zipRatioFloorBytes && info.originalSize / Math.max(info.size, 1) > limits.maxZipRatio) {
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
    const preReason = skipReason(entry.path)
    if (preReason) {
      skipped[preReason === 'sensitive-file' ? 'sensitive' : 'ignored'] += 1
      skipped.total += 1
      continue
    }
    const path = strip && entry.path.startsWith(`${strip}/`) ? entry.path.slice(strip.length + 1) : entry.path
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

  // Second pass: unpack only what passed, streaming, and count what really comes out.
  const declared = new Map(names.map(entry => [entry.raw, entry.size]))
  const unpacked = new Map<string, Uint8Array[]>()
  let total = 0
  let bomb: ScanInputError | null = null
  const unzip = new Unzip(file => {
    if (!wanted.has(file.name) || bomb) return
    const limit = declared.get(file.name) ?? 0
    const chunks: Uint8Array[] = []
    let size = 0
    unpacked.set(file.name, chunks)
    file.ondata = (error, chunk) => {
      if (error) throw error
      if (bomb) return
      size += chunk.length
      total += chunk.length
      if (size > limit || total > limits.maxSourceBytes) {
        bomb = new ScanInputError('zip-bomb', { path: file.name.slice(0, 120) })
        file.terminate()
        return
      }
      if (chunk.length > 0) chunks.push(chunk.slice())
    }
    file.start()
  })
  unzip.register(UnzipInflate)
  unzip.register(UnzipPassThrough)
  try {
    for (let offset = 0; offset < bytes.length && !bomb; offset += STREAM_CHUNK_BYTES) {
      const end = Math.min(offset + STREAM_CHUNK_BYTES, bytes.length)
      unzip.push(bytes.subarray(offset, end), end === bytes.length)
    }
  } catch (error) {
    if (error instanceof ScanInputError) throw error
    throw new ScanInputError('zip-invalid')
  }
  if (bomb) throw bomb

  const files: ScanInputFile[] = []
  for (const [raw, path] of wanted) {
    const chunks = unpacked.get(raw)
    if (!chunks) throw new ScanInputError('zip-invalid', { path })
    const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
    const data = new Uint8Array(length)
    let offset = 0
    for (const chunk of chunks) {
      data.set(chunk, offset)
      offset += chunk.length
    }
    files.push({ path, size: data.length, source: data })
  }
  return { name: '', files, skipped, rootFolder: strip }
}
