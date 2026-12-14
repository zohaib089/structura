import { concatBytes, utf8Decode } from '../runtime/bytes.js'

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
 * The Node implementation is `nodeSourceFs` (node-source-fs.ts); any other implementation (an in-memory tree, a browser file handle) plugs in here.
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

/** Reads from the current position to end of file and decodes UTF-8 (what `FileHandle.readFile({ encoding })` did). */
export async function readHandleText(handle: SourceFileHandle): Promise<string> {
  const chunks: Uint8Array[] = []
  const buffer = new Uint8Array(64 * 1024)
  let total = 0
  for (;;) {
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, null)
    if (bytesRead === 0) break
    chunks.push(buffer.slice(0, bytesRead))
    total += bytesRead
  }
  return utf8Decode(concatBytes(chunks, total))
}
