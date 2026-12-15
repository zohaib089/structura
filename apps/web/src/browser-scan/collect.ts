import { ScanInputError } from './errors'
import { isIgnoredDirectoryName, skipReason } from './filters'
import { emptySkipped, type ScanInput, type ScanInputFile } from './input'
import { BROWSER_SCAN_LIMITS, type BrowserScanLimits } from './limits'
import { checkEntryPath } from './paths'

type Limits = Pick<BrowserScanLimits, 'maxFiles' | 'maxSourceBytes'>

/** Counts what the scan would read and stops at the limits, before any file is opened. */
export class InputBudget {
  files = 0
  bytes = 0
  private readonly limits: Limits
  constructor(limits: Limits = BROWSER_SCAN_LIMITS) {
    this.limits = limits
  }
  add(size: number): void {
    this.files += 1
    this.bytes += size
    if (this.files > this.limits.maxFiles) throw new ScanInputError('too-many-files', { count: this.files, limit: this.limits.maxFiles })
    if (this.bytes > this.limits.maxSourceBytes) throw new ScanInputError('too-large', { bytes: this.bytes, limit: this.limits.maxSourceBytes })
  }
}

/**
 * Files from a folder picked with the file input (webkitdirectory). The browser lists every file, node_modules
 * included; the filters drop those by name before the budget counts them. File contents are not read here.
 */
export function collectFromFileList(list: Iterable<File>, limits: Limits = BROWSER_SCAN_LIMITS): ScanInput {
  const picked = [...list]
  const first = picked.find(file => file.webkitRelativePath.includes('/'))
  const rootName = first ? (first.webkitRelativePath.split('/')[0] as string) : 'project'
  const budget = new InputBudget(limits)
  const skipped = emptySkipped()
  const files: ScanInputFile[] = []
  for (const file of picked) {
    const relative = file.webkitRelativePath || file.name
    const checked = checkEntryPath(relative.startsWith(rootName + '/') ? relative.slice(rootName.length + 1) : relative)
    if (!checked.ok) {
      skipped.unsafe += 1
      skipped.total += 1
      continue
    }
    const reason = skipReason(checked.path)
    if (reason) {
      skipped[reason === 'sensitive-file' ? 'sensitive' : 'ignored'] += 1
      skipped.total += 1
      continue
    }
    budget.add(file.size)
    files.push({ path: checked.path, size: file.size, source: file })
  }
  if (files.length === 0) throw new ScanInputError('empty')
  return { name: rootName, files, skipped }
}

/** The part of a directory handle the walk needs (FileSystemDirectoryHandle in the browser). */
export interface DirectoryLike {
  name: string
  values(): AsyncIterable<
    | { kind: 'file'; name: string; getFile(): Promise<File> }
    | { kind: 'directory'; name: string; values(): AsyncIterable<unknown> }
  >
}

/** Files from a folder picked with showDirectoryPicker. Ignored folders are never entered, so they cost nothing. */
export async function collectFromDirectoryHandle(root: DirectoryLike, limits: Limits = BROWSER_SCAN_LIMITS, signal?: AbortSignal): Promise<ScanInput> {
  const budget = new InputBudget(limits)
  const skipped = emptySkipped()
  const files: ScanInputFile[] = []
  const walk = async (directory: DirectoryLike, prefix: string, depth: number): Promise<void> => {
    if (depth > BROWSER_SCAN_LIMITS.maxPathDepth) return
    for await (const entry of directory.values() as AsyncIterable<{ kind: string; name: string; getFile?: () => Promise<File>; values?: () => AsyncIterable<unknown> }>) {
      signal?.throwIfAborted()
      const checked = checkEntryPath(entry.name)
      if (!checked.ok || checked.path.includes('/')) {
        skipped.unsafe += 1
        skipped.total += 1
        continue
      }
      const path = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.kind === 'directory') {
        // A top-level `vendor/` holds vendored dependencies (engine pattern `/vendor/`).
        if (isIgnoredDirectoryName(entry.name) || path === 'vendor') {
          skipped.ignored += 1
          skipped.total += 1
          continue
        }
        await walk(entry as unknown as DirectoryLike, path, depth + 1)
        continue
      }
      if (entry.kind !== 'file' || !entry.getFile) continue
      const reason = skipReason(path)
      if (reason) {
        skipped[reason === 'sensitive-file' ? 'sensitive' : 'ignored'] += 1
        skipped.total += 1
        continue
      }
      const file = await entry.getFile()
      budget.add(file.size)
      files.push({ path, size: file.size, source: file })
    }
  }
  await walk(root, '', 0)
  if (files.length === 0) throw new ScanInputError('empty')
  return { name: root.name || 'project', files, skipped }
}
