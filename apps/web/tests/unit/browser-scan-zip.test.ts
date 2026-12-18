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

  it('stops when an entry unpacks to more than the size the index declared, so a lying index cannot hide a bomb', () => {
    const bytes = zip({ 'a.ts': text('x'.repeat(200)) })
    lieAboutSize(bytes, 0, 50)
    const error = failure(() => readZip(bytes))
    expect(error.code).toBe('zip-bomb')
  })

  it('reads a normally compressed zip of a big repo, including a large, very repetitive file', () => {
    // Like vscode's 1.3 MB bitmap, which shrinks about 370:1 and used to be refused as a zip bomb.
    const bitmap = new Uint8Array(1307136)
    for (let i = 0; i < bitmap.length; i += 1) bitmap[i] = i % 4096 < 4000 ? 255 : (i * 7) % 251
    const entries: Zippable = { 'repo-main/resources/big.bmp': bitmap }
    for (let i = 0; i < 300; i += 1) entries['repo-main/src/f' + i + '.ts'] = text(('export const value' + i + ' = ' + i + '\n').repeat(40))
    const bytes = zip(entries)
    const result = readZip(bytes)
    expect(result.files).toHaveLength(301)
    expect((result.files.find(file => file.path === 'resources/big.bmp')?.source as Uint8Array).length).toBe(bitmap.length)
  })

  it('still refuses a single huge zero-filled entry', () => {
    const bomb = zip({ 'ok.ts': text('1'), 'big.bin': new Uint8Array(20 * 1024 * 1024) })
    expect(failure(() => readZip(bomb)).code).toBe('zip-bomb')
  })

  it('refuses a 42.zip-style bomb at the level where the zeros are, and reads the outer zip of small nested zips', () => {
    const leaf = zip({ '0.bin': new Uint8Array(4 * 1024 * 1024) })
    expect(failure(() => readZip(leaf)).code).toBe('zip-bomb')
    let outer: Uint8Array = leaf
    for (let level = 0; level < 3; level += 1) {
      const next: Zippable = {}
      for (let i = 0; i < 8; i += 1) next[i + '.zip'] = outer
      outer = zip(next)
    }
    // Nested zips are never unpacked again, so the outer zip only holds 8 small zip files.
    const result = readZip(outer)
    expect(result.files).toHaveLength(8)
  })

  it('stops while streaming when the unpacked files together pass the size limit, even if the index understates them', () => {
    const bytes = zip({ 'a.ts': text('a'.repeat(3000)), 'b.ts': text('b'.repeat(3000)) })
    // Declare 10 bytes each in the index so the size check before unpacking passes, with a 4,000 byte limit.
    lieAboutSize(bytes, 0, 10)
    lieAboutSize(bytes, 1, 10)
    const error = failure(() => readZip(bytes, { ...limits, maxSourceBytes: 4000 }))
    expect(error.code).toBe('zip-bomb')
  })

  it('ignores macOS __MACOSX and AppleDouble ._* entries and still strips a single root folder', () => {
    const bytes = zip({
      '__MACOSX/frontend/._package.json': text('mac metadata'),
      '__MACOSX/frontend/src/._main.ts': text('mac metadata'),
      '._frontend': text('root appledouble'),
      'frontend/.DS_Store': text('finder'),
      'frontend/package.json': text('{"name":"frontend"}'),
      'frontend/src/._helper.ts': text('appledouble inside root'),
      'frontend/src/main.ts': text('export const ok = true\n')
    })
    const result = readZip(bytes)
    expect(result.rootFolder).toBe('frontend')
    expect(result.files.map(file => file.path).sort()).toEqual(['package.json', 'src/main.ts'])
    expect(result.files.some(file => file.path.includes('__MACOSX') || file.path.includes('._'))).toBe(false)
    expect(result.skipped.ignored).toBe(5)
  })
})

/** Rewrites the uncompressed size of the n-th central directory header. */
function lieAboutSize(bytes: Uint8Array, n: number, size: number): void {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let index = bytes.length - 22
  while (index > 0 && view.getUint32(index, true) !== 0x06054b50) index -= 1
  let central = view.getUint32(index + 16, true)
  for (let i = 0; i < n; i += 1) {
    const nameLen = view.getUint16(central + 28, true)
    const extraLen = view.getUint16(central + 30, true)
    const commentLen = view.getUint16(central + 32, true)
    central += 46 + nameLen + extraLen + commentLen
  }
  view.setUint32(central + 24, size, true)
}
