import type { SourceFileHandle, SourceFs } from '../fs/source-fs.js'
import { concatBytes, utf8Decode } from '../runtime/bytes.js'
import { createSha256 } from '../runtime/hash.js'
import { currentPlatform } from '../runtime/platform.js'
import type { FailReason, SkipReason } from '../graph/types.js'

export interface FileIdentity {
  dev: number
  ino: number
}

export type SafeReadResult =
  | { ok: true; content: Uint8Array }
  | { ok: false; status: 'skipped'; reason: SkipReason }
  | { ok: false; status: 'failed'; reason: FailReason }

const failure = (reason: FailReason): SafeReadResult => ({ ok: false, status: 'failed', reason })

/**
 * Reads a regular file without following a final-component symlink.
 *  1. `open(O_RDONLY | O_NOFOLLOW | O_NONBLOCK)`: a symlink swapped in after the walker's lstat fails with ELOOP.
 *  2. `fstat(fd)`: must be a regular file whose (dev, ino) equal the walker's lstat (else `changed-during-scan`).
 *  3. Reads from the descriptor only, never more than `maxBytes` (a file can grow after the stat).
 */
export async function readRegularFileSafely(absPath: string, expected: FileIdentity | undefined, maxBytes: number, fs: SourceFs = currentPlatform().fs): Promise<SafeReadResult> {
  let handle: SourceFileHandle | undefined
  try {
    handle = await fs.openRead(absPath)
    const stats = await handle.stat()
    if (!stats.isFile()) return { ok: false, status: 'skipped', reason: 'not-regular-file' }
    if (expected && (stats.dev !== expected.dev || stats.ino !== expected.ino)) return failure('changed-during-scan')
    if (stats.size > maxBytes) return { ok: false, status: 'skipped', reason: 'too-large' }
    const chunks: Uint8Array[] = []
    let total = 0
    for (;;) {
      const buffer = new Uint8Array(Math.min(64 * 1024, maxBytes + 1 - total))
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null)
      if (bytesRead === 0) break
      total += bytesRead
      if (total > maxBytes) return { ok: false, status: 'skipped', reason: 'too-large' }
      chunks.push(buffer.subarray(0, bytesRead))
    }
    return { ok: true, content: concatBytes(chunks, total) }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ELOOP' || code === 'EMLINK') return failure('changed-during-scan')
    if (code === 'ENOENT' || code === 'ENOTDIR') return failure('vanished')
    if (code === 'EACCES' || code === 'EPERM') return failure('permission-denied')
    if (code === 'EBUSY' || code === 'ETXTBSY') return { ok: false, status: 'skipped', reason: 'locked' }
    return failure('read-error')
  } finally {
    await handle?.close().catch(() => undefined)
  }
}

/**
 * SHA-256 of a regular file, streamed (no size cap, constant memory) with the same descriptor checks as
 * {@link readRegularFileSafely}: no symlink follow, regular file only, same device/inode as the walk saw.
 */
export async function hashRegularFileSafely(
  absPath: string,
  expected: FileIdentity | undefined,
  fs: SourceFs = currentPlatform().fs
): Promise<{ ok: true; sha256: string; size: number } | { ok: false; reason: string }> {
  let handle: SourceFileHandle | undefined
  try {
    handle = await fs.openRead(absPath)
    const stats = await handle.stat()
    if (!stats.isFile()) return { ok: false, reason: 'not-regular-file' }
    if (expected && (stats.dev !== expected.dev || stats.ino !== expected.ino)) return { ok: false, reason: 'changed-during-scan' }
    const hash = createSha256()
    const buffer = new Uint8Array(64 * 1024)
    let size = 0
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null)
      if (bytesRead === 0) break
      size += bytesRead
      hash.update(buffer.subarray(0, bytesRead))
    }
    return { ok: true, sha256: hash.digest('hex'), size }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return { ok: false, reason: 'vanished' }
    if (code === 'EACCES' || code === 'EPERM') return { ok: false, reason: 'permission-denied' }
    return { ok: false, reason: 'read-error' }
  } finally {
    await handle?.close().catch(() => undefined)
  }
}

/** Reads a small config/ignore file as text, or `undefined` when absent, a symlink, not regular, oversized or unreadable. */
export async function readConfigText(absPath: string, maxBytes: number, fs: SourceFs = currentPlatform().fs): Promise<string | undefined> {
  const result = await readRegularFileSafely(absPath, undefined, maxBytes, fs)
  return result.ok ? utf8Decode(result.content) : undefined
}
