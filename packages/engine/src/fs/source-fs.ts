import { constants as fsConstants } from 'node:fs'
import { lstat, open, readdir, readlink, realpath } from 'node:fs/promises'

/** `O_NOFOLLOW` does not exist on Windows (value 0 there): TOCTOU protection is best effort on that platform. */
export const O_NOFOLLOW = fsConstants.O_NOFOLLOW ?? 0
const O_NONBLOCK = fsConstants.O_NONBLOCK ?? 0

/** The part of `fs.Stats` the engine reads. */
export interface SourceStat {
  isFile(): boolean
  isDirectory(): boolean
  isSymbolicLink(): boolean
  size: number
  dev: number
  ino: number
}

/** A read-only open file. */
export interface SourceFileHandle {
  stat(): Promise<SourceStat>
  /** Reads up to `length` bytes into `buffer` at `offset`. `position` null reads from the current position. */
  read(buffer: Uint8Array, offset: number, length: number, position: number | null): Promise<{ bytesRead: number }>
  close(): Promise<void>
}

/**
 * Where the engine reads source from: list, stat and read. Errors carry Node-style `code` values
 * (`ENOENT`, `ENOTDIR`, `ELOOP`, `EACCES`, ...) because the safety checks and skip reasons key on them.
 * Node is the default; any other implementation (an in-memory tree, a browser file handle) plugs in here.
 */
export interface SourceFs {
  /** Canonical absolute path with every symlink resolved. */
  realpath(path: string): Promise<string>
  /** Stat that does not follow a final symlink. */
  lstat(path: string): Promise<SourceStat>
  /** Entry names of a directory, in any order. */
  readdir(path: string): Promise<string[]>
  readlink(path: string): Promise<string>
  /**
   * Opens a file for reading and must not follow a symlink in the final component (`ELOOP`, like `O_NOFOLLOW`),
   * and must not block on special files.
   */
  openRead(path: string): Promise<SourceFileHandle>
}

export const nodeSourceFs: SourceFs = {
  realpath: path => realpath(path),
  lstat: path => lstat(path),
  readdir: path => readdir(path),
  readlink: path => readlink(path),
  openRead: path => open(path, fsConstants.O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
}

/** Reads from the current position to end of file and decodes UTF-8 (what `FileHandle.readFile({ encoding })` did). */
export async function readHandleText(handle: SourceFileHandle): Promise<string> {
  const chunks: Buffer[] = []
  const buffer = Buffer.allocUnsafe(64 * 1024)
  for (;;) {
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, null)
    if (bytesRead === 0) break
    chunks.push(Buffer.from(buffer.subarray(0, bytesRead)))
  }
  return Buffer.concat(chunks).toString('utf8')
}
