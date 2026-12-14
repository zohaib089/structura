import { utf8ByteLength, utf8Encode } from '../runtime/bytes.js'
import type { SourceFileHandle, SourceFs, SourceStat } from './source-fs.js'

type Entry =
  | { kind: 'file'; data: Uint8Array; ino: number }
  | { kind: 'dir'; ino: number }
  | { kind: 'symlink'; target: string; ino: number }

export interface MemorySourceFsInput {
  /** POSIX absolute path to file contents. Parent directories are created implicitly. */
  files: Record<string, string | Uint8Array>
  /** POSIX absolute link path to its target (absolute, or relative to the link's directory). */
  symlinks?: Record<string, string>
}

function fsError(code: string, path: string): NodeJS.ErrnoException {
  return Object.assign(new Error(`${code}: ${path}`), { code })
}

function parentOf(path: string): string {
  const index = path.lastIndexOf('/')
  return index <= 0 ? '/' : path.slice(0, index)
}

function normalize(path: string): string {
  const out: string[] = []
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') out.pop()
    else out.push(part)
  }
  return `/${out.join('/')}`
}

/**
 * A read-only in-memory tree that behaves like a small POSIX filesystem: directories, files and symlinks, with
 * stable `dev` and `ino` values. Used to scan without touching disk (tests, the browser).
 */
export function createMemorySourceFs(input: MemorySourceFsInput): SourceFs {
  const entries = new Map<string, Entry>()
  let nextIno = 1
  const ensureDir = (path: string): void => {
    if (entries.has(path)) return
    if (path !== '/') ensureDir(parentOf(path))
    entries.set(path, { kind: 'dir', ino: nextIno++ })
  }
  ensureDir('/')
  for (const [raw, data] of Object.entries(input.files)) {
    const path = normalize(raw)
    ensureDir(parentOf(path))
    entries.set(path, { kind: 'file', data: typeof data === 'string' ? utf8Encode(data) : new Uint8Array(data), ino: nextIno++ })
  }
  for (const [raw, target] of Object.entries(input.symlinks ?? {})) {
    const path = normalize(raw)
    ensureDir(parentOf(path))
    entries.set(path, { kind: 'symlink', target, ino: nextIno++ })
  }

  const statOf = (entry: Entry): SourceStat => ({
    isFile: () => entry.kind === 'file',
    isDirectory: () => entry.kind === 'dir',
    isSymbolicLink: () => entry.kind === 'symlink',
    // Like POSIX: a symlink's size is the byte length of its target.
    size: entry.kind === 'file' ? entry.data.length : entry.kind === 'symlink' ? utf8ByteLength(entry.target) : 0,
    dev: 1,
    ino: entry.ino
  })

  /** Resolves every symlink, including the last component when `followLast` is set. */
  const resolve = (raw: string, followLast: boolean, depth = 0): string => {
    if (depth > 32) throw fsError('ELOOP', raw)
    const parts = normalize(raw).split('/').filter(Boolean)
    let current = '/'
    for (let index = 0; index < parts.length; index += 1) {
      const next = current === '/' ? `/${parts[index]}` : `${current}/${parts[index]}`
      const entry = entries.get(next)
      const last = index === parts.length - 1
      if (entry?.kind === 'symlink' && (!last || followLast)) {
        const target = entry.target.startsWith('/') ? entry.target : `${current}/${entry.target}`
        const rest = parts.slice(index + 1).join('/')
        return resolve(rest ? `${target}/${rest}` : target, followLast, depth + 1)
      }
      if (!entry) {
        if (last) return next
        throw fsError('ENOENT', raw)
      }
      if (!last && entry.kind !== 'dir') throw fsError('ENOTDIR', raw)
      current = next
    }
    return current
  }

  const lookup = (raw: string, followLast: boolean): Entry => {
    const path = resolve(raw, followLast)
    const entry = entries.get(path)
    if (!entry) throw fsError('ENOENT', raw)
    return entry
  }

  return {
    async realpath(path) {
      const resolved = resolve(path, true)
      if (!entries.has(resolved)) throw fsError('ENOENT', path)
      return resolved
    },
    async lstat(path) {
      return statOf(lookup(path, false))
    },
    async readdir(path) {
      const resolved = resolve(path, true)
      const entry = entries.get(resolved)
      if (!entry) throw fsError('ENOENT', path)
      if (entry.kind !== 'dir') throw fsError('ENOTDIR', path)
      const prefix = resolved === '/' ? '/' : `${resolved}/`
      const names: string[] = []
      for (const key of entries.keys()) {
        if (key !== resolved && key.startsWith(prefix) && !key.slice(prefix.length).includes('/')) names.push(key.slice(prefix.length))
      }
      return names
    },
    async readlink(path) {
      const entry = lookup(path, false)
      if (entry.kind !== 'symlink') throw fsError('EINVAL', path)
      return entry.target
    },
    async openRead(path): Promise<SourceFileHandle> {
      const entry = lookup(path, false)
      if (entry.kind === 'symlink') throw fsError('ELOOP', path)
      let position = 0
      let closed = false
      return {
        async stat() {
          return statOf(entry)
        },
        async read(buffer, offset, length, at) {
          if (closed) throw fsError('EBADF', path)
          if (entry.kind !== 'file') throw fsError('EISDIR', path)
          const start = at ?? position
          const slice = entry.data.subarray(start, start + length)
          buffer.set(slice, offset)
          if (at === null) position += slice.length
          return { bytesRead: slice.length }
        },
        async close() {
          closed = true
        }
      }
    }
  }
}
