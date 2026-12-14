import { describe, expect, it } from 'vitest'
import { createFileSourceFs } from '../../src/browser-scan/source-fs'

const bytes = (text: string) => new TextEncoder().encode(text)

describe('createFileSourceFs', () => {
  const picked = new File(['import "./b"'], 'a.ts')
  const files = [
    { path: 'src/a.ts', size: 12, source: picked as File | Uint8Array },
    { path: 'src/b.ts', size: 3, source: bytes('abc') as File | Uint8Array },
    { path: 'README.md', size: 2, source: bytes('hi') as File | Uint8Array }
  ]

  it('lists a tree built from names alone, and reads nothing until a file is opened', async () => {
    const opened: string[] = []
    const fs = createFileSourceFs(files, 'My Project', path => opened.push(path))
    expect(fs.root).toBe('/My Project')
    expect((await fs.readdir('/My Project')).sort()).toEqual(['README.md', 'src'])
    expect((await fs.readdir('/My Project/src')).sort()).toEqual(['a.ts', 'b.ts'])
    expect((await fs.lstat('/My Project/src')).isDirectory()).toBe(true)
    const stat = await fs.lstat('/My Project/src/a.ts')
    expect(stat.isFile()).toBe(true)
    expect(stat.size).toBe(12)
    expect(opened).toEqual([])
  })

  it('reads bytes on open, by position or in sequence', async () => {
    const opened: string[] = []
    const fs = createFileSourceFs(files, 'p', path => opened.push(path))
    const handle = await fs.openRead('/p/src/a.ts')
    expect(opened).toEqual(['/p/src/a.ts'])
    const buffer = new Uint8Array(4)
    expect((await handle.read(buffer, 0, 4, 1)).bytesRead).toBe(4)
    expect(new TextDecoder().decode(buffer)).toBe('mpor')
    const rest = new Uint8Array(64)
    expect((await handle.read(rest, 0, 64, null)).bytesRead).toBe(12)
    expect((await handle.read(rest, 0, 64, null)).bytesRead).toBe(0)
    await handle.close()
    await expect(handle.read(rest, 0, 1, null)).rejects.toMatchObject({ code: 'EBADF' })
  })

  it('answers like a filesystem when something is missing, or is not what was asked for', async () => {
    const fs = createFileSourceFs(files, 'p')
    await expect(fs.lstat('/p/nope.ts')).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(fs.readdir('/p/README.md')).rejects.toMatchObject({ code: 'ENOTDIR' })
    await expect(fs.openRead('/p/src')).rejects.toMatchObject({ code: 'EISDIR' })
    await expect(fs.readlink('/p/README.md')).rejects.toMatchObject({ code: 'EINVAL' })
    expect(await fs.realpath('/p/src/../README.md')).toBe('/p/README.md')
    await expect(fs.realpath('/p/../etc/passwd')).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('gives every entry its own inode', async () => {
    const fs = createFileSourceFs(files, 'p')
    const inodes = await Promise.all(['/p', '/p/src', '/p/src/a.ts', '/p/src/b.ts', '/p/README.md'].map(async path => (await fs.lstat(path)).ino))
    expect(new Set(inodes).size).toBe(inodes.length)
  })

  it('names the root safely', () => {
    expect(createFileSourceFs(files, '../x/y').root).toBe('/.._x_y')
    expect(createFileSourceFs(files, '  ').root).toBe('/project')
  })
})
