import type { SourceFileHandle, SourceFs, SourceStat } from '@atlasmith/engine/browser-scan'
import type { ScanInputFile } from './input'

function fsError(code: string, path: string): Error & { code: string } {
  return Object.assign(new Error(`${code}: ${path}`), { code })
}

type Node = { kind: 'dir'; ino: number; children: Set<string> } | { kind: 'file'; ino: number; file: ScanInputFile }

export interface FileSourceFs extends SourceFs {
  /** The absolute path the engine should scan. */
  readonly root: string
}

/**
 * A read-only filesystem over the picked files, for the engine. The tree is built from names alone; a file's bytes
 * are read when the engine opens it (and `onRead` is called then), so ignored files are never read.
 * Nothing is writable and there are no symlinks.
 */
export function createFileSourceFs(files: readonly ScanInputFile[], rootName: string, onRead: (path: string) => void = () => undefined): FileSourceFs {
  const root = `/${rootName.replace(/[\\/\u0000-\u001f]/g, '_').trim() || 'project'}`
  const nodes = new Map<string, Node>()
  let nextIno = 1
  const ensureDir = (path: string): Node & { kind: 'dir' } => {
    const existing = nodes.get(path)
    if (existing) return existing as Node & { kind: 'dir' }
    const created: Node & { kind: 'dir' } = { kind: 'dir', ino: nextIno++, children: new Set() }
    nodes.set(path, created)
    if (path !== '/') {
      const slash = path.lastIndexOf('/')
      const parent = ensureDir(slash <= 0 ? '/' : path.slice(0, slash))
      parent.children.add(path.slice(slash + 1))
    }
    return created
  }
  ensureDir('/')
  ensureDir(root)
  for (const file of files) {
    const full = `${root}/${file.path}`
    const slash = full.lastIndexOf('/')
    const parent = ensureDir(full.slice(0, slash))
    parent.children.add(full.slice(slash + 1))
    nodes.set(full, { kind: 'file', ino: nextIno++, file })
  }

  const normalize = (path: string): string => {
    const out: string[] = []
    for (const part of path.split('/')) {
      if (part === '' || part === '.') continue
      if (part === '..') out.pop()
      else out.push(part)
    }
    return `/${out.join('/')}`
  }
  const lookup = (path: string): Node => {
    const node = nodes.get(normalize(path))
    if (!node) throw fsError('ENOENT', path)
    return node
  }
  const statOf = (node: Node): SourceStat => ({
    isFile: () => node.kind === 'file',
    isDirectory: () => node.kind === 'dir',
    isSymbolicLink: () => false,
    size: node.kind === 'file' ? node.file.size : 0,
    dev: 1,
    ino: node.ino
  })

  return {
    root,
    async realpath(path) {
      lookup(path)
      return normalize(path)
    },
    async lstat(path) {
      return statOf(lookup(path))
    },
    async readdir(path) {
      const node = lookup(path)
      if (node.kind !== 'dir') throw fsError('ENOTDIR', path)
      return [...node.children]
    },
    async readlink(path) {
      lookup(path)
      throw fsError('EINVAL', path)
    },
    async openRead(path): Promise<SourceFileHandle> {
      const node = lookup(path)
      if (node.kind !== 'file') throw fsError('EISDIR', path)
      onRead(path)
      let bytes: Uint8Array | null = null
      let position = 0
      let closed = false
      const load = async (): Promise<Uint8Array> => {
        if (bytes) return bytes
        const source = node.file.source
        bytes = source instanceof Uint8Array ? source : new Uint8Array(await source.arrayBuffer())
        return bytes
      }
      return {
        async stat() {
          return statOf(node)
        },
        async read(buffer, offset, length, at) {
          if (closed) throw fsError('EBADF', path)
          const data = await load()
          const start = at ?? position
          const slice = data.subarray(start, start + length)
          buffer.set(slice, offset)
          if (at === null) position += slice.length
          return { bytesRead: slice.length }
        },
        async close() {
          closed = true
          bytes = null
        }
      }
    }
  }
}
