import { describe, expect, it } from 'vitest'
import { collectFromDirectoryHandle, collectFromFileList, type DirectoryLike } from '../../src/browser-scan/collect'
import { ScanInputError } from '../../src/browser-scan/errors'

function pickedFile(path: string, content = 'x'): File {
  const file = new File([content], path.split('/').pop() as string)
  Object.defineProperty(file, 'webkitRelativePath', { value: path })
  return file
}

function failure(run: () => unknown): ScanInputError {
  try {
    run()
  } catch (error) {
    if (error instanceof ScanInputError) return error
    throw error
  }
  throw new Error('expected a ScanInputError')
}

describe('collectFromFileList', () => {
  it('drops the picked folder name and filters by name before counting', () => {
    const input = collectFromFileList([
      pickedFile('proj/src/a.ts'),
      pickedFile('proj/src/b.ts', 'bb'),
      pickedFile('proj/.env.local'),
      pickedFile('proj/deploy.key'),
      pickedFile('proj/node_modules/x/index.js'),
      pickedFile('proj/.git/config'),
      pickedFile('proj/dist/app.js')
    ])
    expect(input.name).toBe('proj')
    expect(input.files.map(file => file.path)).toEqual(['src/a.ts', 'src/b.ts'])
    expect(input.skipped).toEqual({ total: 5, sensitive: 2, ignored: 3, unsafe: 0 })
  })

  it('does not count skipped files against the limits', () => {
    const many = Array.from({ length: 200 }, (_, index) => pickedFile('p/node_modules/m/f' + index + '.js'))
    const input = collectFromFileList([pickedFile('p/a.ts'), ...many], { maxFiles: 5, maxSourceBytes: 100 })
    expect(input.files).toHaveLength(1)
  })

  it('stops with a clear error above the file limit and the size limit', () => {
    const files = Array.from({ length: 6 }, (_, index) => pickedFile('p/f' + index + '.ts'))
    const tooMany = failure(() => collectFromFileList(files, { maxFiles: 5, maxSourceBytes: 1000 }))
    expect(tooMany).toMatchObject({ code: 'too-many-files', limit: 5, count: 6 })
    const tooBig = failure(() => collectFromFileList([pickedFile('p/a.ts', 'x'.repeat(60)), pickedFile('p/b.ts', 'x'.repeat(60))], { maxFiles: 5, maxSourceBytes: 100 }))
    expect(tooBig).toMatchObject({ code: 'too-large', limit: 100, bytes: 120 })
  })

  it('skips paths that climb out of the folder and reports an empty pick', () => {
    expect(() => collectFromFileList([pickedFile('p/../evil.ts')])).toThrowError(ScanInputError)
    expect(failure(() => collectFromFileList([pickedFile('p/.env')])).code).toBe('empty')
  })
})

function dir(name: string, entries: Array<DirectoryLike | File>, visited?: string[]): DirectoryLike {
  return {
    name,
    values: async function* () {
      visited?.push(name)
      for (const entry of entries) {
        if (entry instanceof File) yield { kind: 'file' as const, name: entry.name, getFile: async () => entry }
        else yield { kind: 'directory' as const, name: entry.name, values: entry.values.bind(entry) }
      }
    }
  }
}

describe('collectFromDirectoryHandle', () => {
  it('never enters ignored folders and never opens sensitive files', async () => {
    const visited: string[] = []
    let opened = 0
    const secret = new File(['TOKEN=1'], '.env')
    secret.arrayBuffer = async () => {
      opened += 1
      return new ArrayBuffer(0)
    }
    const root = dir('proj', [
      new File(['a'], 'main.ts'),
      secret,
      dir('src', [new File(['b'], 'util.ts')], visited),
      dir('node_modules', [dir('react', [new File(['c'], 'index.js')], visited)], visited),
      dir('.git', [new File(['d'], 'HEAD')], visited)
    ])
    const input = await collectFromDirectoryHandle(root)
    expect(input.name).toBe('proj')
    expect(input.files.map(file => file.path).sort()).toEqual(['main.ts', 'src/util.ts'])
    expect(visited).toEqual(['src'])
    expect(opened).toBe(0)
    expect(input.skipped).toEqual({ total: 3, sensitive: 1, ignored: 2, unsafe: 0 })
  })

  it('applies the limits and can be aborted', async () => {
    const root = dir('p', [new File(['a'], 'a.ts'), new File(['b'], 'b.ts'), new File(['c'], 'c.ts')])
    await expect(collectFromDirectoryHandle(root, { maxFiles: 2, maxSourceBytes: 100 })).rejects.toMatchObject({ code: 'too-many-files' })
    const controller = new AbortController()
    controller.abort()
    await expect(collectFromDirectoryHandle(root, { maxFiles: 9, maxSourceBytes: 100 }, controller.signal)).rejects.toThrow()
  })
})
