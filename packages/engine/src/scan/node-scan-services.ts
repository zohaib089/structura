import { constants as fsConstants } from 'node:fs'
import { lstat, mkdir, open, readFile, rename, unlink } from 'node:fs/promises'
import { join, relative, resolve, sep } from 'node:path'
import { ContentCache, defaultCacheDir } from '../cache/content-cache.js'
import { IncrementalScanCache } from '../cache/scan-cache.js'
import { O_NOFOLLOW } from '../fs/node-source-fs.js'
import { GraphVersionUnsupported } from '../graph/errors.js'
import { readCheckedInSchemaHash } from '../graph/hash.js'
import { readGraph } from '../graph/read.js'
import { RECEIPT_FORMAT } from '../receipt/receipt-core.js'
import type { NodeScanServices, ScanWritePlan } from '../runtime/platform.js'
import { OutputRefusedError } from './errors.js'

const pendingOutputTemps = new Set<string>()

/** Removes incomplete graph/run temp files (for example after SIGINT). */
export async function discardOutputTemps(): Promise<void> {
  await Promise.all([...pendingOutputTemps].map(path => unlink(path).catch(() => undefined)))
  pendingOutputTemps.clear()
}

async function assertReplaceable(path: string, kind: 'graph' | 'meta' | 'receipt'): Promise<void> {
  let stats
  try {
    stats = await lstat(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw error
  }
  if (stats.isSymbolicLink()) throw new OutputRefusedError(`refusing to overwrite a symlink at ${path}`)
  if (!stats.isFile()) throw new OutputRefusedError(`refusing to overwrite a non-file at ${path}`)
  const text = await readFile(path, 'utf8')
  if (kind === 'graph') {
    try {
      readGraph(text)
    } catch (error) {
      if (error instanceof GraphVersionUnsupported) throw error
      throw new OutputRefusedError('refusing to overwrite a file that is not a graph.json document')
    }
    return
  }
  if (kind === 'receipt') {
    let previous: unknown
    try {
      previous = JSON.parse(text)
    } catch {
      previous = undefined
    }
    if (!isRecord(previous) || previous.format !== RECEIPT_FORMAT || typeof previous.receiptHash !== 'string') {
      throw new OutputRefusedError('refusing to overwrite a file that is not a previous receipt.json')
    }
    return
  }
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch (error) {
    if (error instanceof SyntaxError) throw new OutputRefusedError('refusing to overwrite a file that is not a previous run.json')
    throw error
  }
  if (!isPreviousRunMeta(value)) throw new OutputRefusedError('refusing to overwrite a file that is not a previous run.json')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A previous run.json, recognised by shape. Any other file, including other JSON objects, is refused. */
function isPreviousRunMeta(value: unknown): boolean {
  if (!isRecord(value)) return false
  const cache = value.cache
  const memory = value.memory
  return value.command === 'scan'
    && typeof value.product === 'string'
    && typeof value.startedAt === 'string'
    && typeof value.finishedAt === 'string'
    && typeof value.elapsedMs === 'number'
    && typeof value.redactions === 'number'
    && typeof value.collapsedEdges === 'number'
    && Array.isArray(value.strictFailures)
    && isRecord(cache)
    && typeof cache.hits === 'number'
    && typeof cache.misses === 'number'
    && (cache.removed === undefined || typeof cache.removed === 'number')
    && (cache.extractionHits === undefined || typeof cache.extractionHits === 'number')
    && (cache.extractionMisses === undefined || typeof cache.extractionMisses === 'number')
    && isRecord(memory)
    && typeof memory.heapUsed === 'number'
    && typeof memory.rss === 'number'
    && typeof memory.external === 'number'
}

async function assertWritablePathComponents(rootAbs: string, targetPath: string): Promise<void> {
  const rel = relative(rootAbs, targetPath)
  if (rel.startsWith('..') || rel === '') return
  let acc = rootAbs
  for (const segment of rel.split(sep)) {
    acc = join(acc, segment)
    let stats
    try {
      stats = await lstat(acc)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
      throw error
    }
    if (stats.isSymbolicLink()) throw new OutputRefusedError(`refusing to write through a symlink at ${acc}`)
  }
}

async function writeExclusive(path: string, contents: string | readonly string[], temporaries: string[]): Promise<void> {
  await mkdir(resolve(path, '..'), { recursive: true })
  const temporary = `${path}.${process.pid}.tmp`
  temporaries.push(temporary)
  pendingOutputTemps.add(temporary)
  let handle
  try {
    handle = await open(temporary, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | O_NOFOLLOW, 0o644)
    if (typeof contents === 'string') await handle.writeFile(contents, 'utf8')
    else for (const piece of contents) await handle.write(piece, null, 'utf8')
    await handle.sync()
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ELOOP') throw new OutputRefusedError(`refusing to write through a symlink at ${path}`)
    throw error
  } finally {
    await handle?.close()
  }
  try {
    await rename(temporary, path)
    temporaries.pop()
    pendingOutputTemps.delete(temporary)
  } catch (error) {
    await unlink(temporary).catch(() => undefined)
    pendingOutputTemps.delete(temporary)
    temporaries.pop()
    throw error
  }
}

/** graph.json, then run.json, then receipt.json, then the incremental manifest; temp files are removed on failure. */
async function writeOutputs(plan: ScanWritePlan): Promise<void> {
  const temporaries: string[] = []
  try {
    await assertWritablePathComponents(plan.rootAbs, plan.graphPath)
    await assertReplaceable(plan.graphPath, 'graph')
    await writeExclusive(plan.graphPath, plan.graphPieces, temporaries)
    if (plan.run) {
      await assertWritablePathComponents(plan.rootAbs, plan.run.path)
      await assertReplaceable(plan.run.path, 'meta')
      await writeExclusive(plan.run.path, plan.run.json, temporaries)
    }
    if (plan.receipt) {
      await assertWritablePathComponents(plan.rootAbs, plan.receipt.path)
      await assertReplaceable(plan.receipt.path, 'receipt')
      await writeExclusive(plan.receipt.path, plan.receipt.json, temporaries)
    }
    if (plan.incremental) {
      await assertWritablePathComponents(plan.rootAbs, plan.incremental.path)
      await plan.incremental.cache.save(plan.incremental.path)
    }
  } catch (error) {
    await Promise.all(temporaries.map(path => unlink(path).catch(() => undefined)))
    throw error
  }
}

/** Caches, the checked-in schema hash and output writes: the disk-backed half of a Node scan. */
export const nodeScanServices: NodeScanServices = {
  defaultCacheDir,
  createContentCache: (directory, enabled, fs) => new ContentCache(directory, enabled, fs),
  loadIncrementalCache: async (path, header, fs) => await IncrementalScanCache.load(path, header, fs) ?? new IncrementalScanCache(header),
  checkedInSchemaHash: readCheckedInSchemaHash,
  writeOutputs
}
