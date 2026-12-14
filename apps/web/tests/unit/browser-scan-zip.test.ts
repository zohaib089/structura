import { zipSync, type Zippable } from 'fflate'
import { describe, expect, it } from 'vitest'
import { ScanInputError } from '../../src/browser-scan/errors'
import { BROWSER_SCAN_LIMITS } from '../../src/browser-scan/limits'
import { readZip, zipProjectName } from '../../src/browser-scan/zip'

const text = (value: string) => new TextEncoder().encode(value)
const zip = (entries: Zippable) => zipSync(entries)
const limits = { ...BROWSER_SCAN_LIMITS }
function failure(run: () => unknown): ScanInputError {
  try {
    run()
  } catch (error) {
    if (error instanceof ScanInputError) return error
    throw error
  }
  throw new Error('expected a ScanInputError')
}

describe('readZip', () => {
  it('reads files, strips one shared top folder, and skips ignored and sensitive entries without unpacking them', () => {
    const result = readZip(zip({
      'repo-main/src/a.ts': text('export const a = 1'),
      'repo-main/src/b.ts': text("import { a } from './a'"),
      'repo-main/.env': text('TOKEN=x'),
      'repo-main/server.pem': text('-----BEGIN-----'),
      'repo-main/node_modules/x/index.js': text('x'),
      'repo-main/dist/out.js': text('x'),
      'repo-main/.git/HEAD': text('ref'),
      'repo-main/package-lock.json': text('{}')
    }))
    expect(result.rootFolder).toBe('repo-main')
    expect(result.files.map(file => file.path).sort()).toEqual(['src/a.ts', 'src/b.ts'])
    expect(result.skipped).toEqual({ total: 6, sensitive: 2, ignored: 4, unsafe: 0 })
    const a = result.files.find(file => file.path === 'src/a.ts')
    expect(new TextDecoder().decode(a?.source as Uint8Array)).toBe('export const a = 1')
    expect(a?.size).toBe(18)
  })

  it('keeps paths as they are when files sit at the top level', () => {
    const result = readZip(zip({ 'a.ts': text('1'), 'src/b.ts': text('2') }))
    expect(result.rootFolder).toBeNull()
    expect(result.files.map(file => file.path).sort()).toEqual(['a.ts', 'src/b.ts'])
  })

  it('names the project after the zip file', () => {
    expect(zipProjectName('My App.zip')).toBe('My App')
    expect(zipProjectName('.zip')).toBe('project')
  })

  it.each([
    ['../evil.ts'],
    ['src/../../evil.ts'],
    ['/etc/cron.d/evil'],
    ['C:/Windows/evil.ts'],
    ['C:\\Windows\\evil.ts'],
    ['src\\..\\..\\evil.ts']
  ])('refuses the whole archive for the path %j', name => {
    const error = failure(() => readZip(zip({ 'ok.ts': text('1'), [name]: text('x') })))
    expect(error.code).toBe('zip-unsafe-path')
    expect(error.path).toBe(name)
  })

  it('refuses a path even when its folder would be ignored', () => {
    expect(failure(() => readZip(zip({ 'ok.ts': text('1'), 'node_modules/../../evil.ts': text('x') }))).code).toBe('zip-unsafe-path')
  })

  it('refuses a zip bomb before unpacking it', () => {
    const bomb = zip({ 'ok.ts': text('1'), 'zeros.txt': new Uint8Array(8 * 1024 * 1024) })
    expect(bomb.length).toBeLessThan(100 * 1024)
    const error = failure(() => readZip(bomb))
    expect(error.code).toBe('zip-bomb')
    expect(error.path).toBe('zeros.txt')
  })

  it('does not call small, highly compressible files a bomb', () => {
    const result = readZip(zip({ 'zeros.txt': new Uint8Array(512 * 1024), 'a.ts': text('1') }))
    expect(result.files).toHaveLength(2)
  })

  it('stops at the entry limit, counting folders and skipped files', () => {
    const entries: Zippable = {}
    for (let index = 0; index < 12; index += 1) entries['node_modules/m' + index + '/i.js'] = text('x')
    entries['a.ts'] = text('1')
    const error = failure(() => readZip(zip(entries), { ...limits, maxZipEntries: 10 }))
    expect(error.code).toBe('zip-too-many-entries')
    expect(error.limit).toBe(10)
  })

  it('stops at the file limit, counting only files that would be scanned', () => {
    const entries: Zippable = {}
    for (let index = 0; index < 5; index += 1) entries['f' + index + '.ts'] = text('x')
    for (let index = 0; index < 50; index += 1) entries['node_modules/m' + index + '.js'] = text('x')
    expect(readZip(zip(entries), { ...limits, maxFiles: 5 }).files).toHaveLength(5)
    const error = failure(() => readZip(zip(entries), { ...limits, maxFiles: 4 }))
    expect(error.code).toBe('too-many-files')
    expect(error.limit).toBe(4)
    expect(error.count).toBe(5)
  })

  it('stops at the source size limit using sizes from the index', () => {
    const error = failure(() => readZip(zip({ 'a.ts': text('x'.repeat(600)), 'b.ts': text('y'.repeat(600)) }), { ...limits, maxSourceBytes: 1000 }))
    expect(error.code).toBe('too-large')
    expect(error.bytes).toBe(1200)
    expect(error.limit).toBe(1000)
  })

  it('refuses an archive over the archive size limit', () => {
    const error = failure(() => readZip(zip({ 'a.ts': text('x'.repeat(300)) }), { ...limits, maxZipBytes: 100 }))
    expect(error.code).toBe('zip-too-large')
  })

  it('reports damaged files and empty selections plainly', () => {
    expect(failure(() => readZip(text('this is not a zip file at all'))).code).toBe('zip-invalid')
    expect(failure(() => readZip(zip({ 'node_modules/a.js': text('x'), '.env': text('x') }))).code).toBe('empty')
  })

  it('never unpacks more than the size the index declared, so the size limits hold even if the index lies', () => {
    const bytes = zip({ 'a.ts': text('x'.repeat(200)) })
    // The central directory is at the end: claim a smaller uncompressed size (offset 24 in the central header).
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    let index = bytes.length - 22
    while (index > 0 && view.getUint32(index, true) !== 0x06054b50) index -= 1
    const central = view.getUint32(index + 16, true)
    view.setUint32(central + 24, 50, true)
    const result = readZip(bytes)
    expect(result.files[0]?.size).toBe(50)
    expect((result.files[0]?.source as Uint8Array).length).toBe(50)
  })
})
