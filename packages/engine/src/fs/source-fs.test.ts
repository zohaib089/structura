import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { scanRepository } from '../scan/scan.js'
import { readRegularFileSafely, hashRegularFileSafely } from '../walker/safe-fs.js'
import { walkRepository } from '../walker/walk.js'
import { createMemorySourceFs } from './memory-source-fs.js'
import { nodeSourceFs } from './node-source-fs.js'

const FILES: Record<string, string> = {
  'package.json': '{"name":"demo","dependencies":{"left-pad":"1.0.0"}}\n',
  'tsconfig.json': '{"compilerOptions":{"baseUrl":".","paths":{"@lib/*":["src/lib/*"]}}}\n',
  '.gitignore': 'ignored/\n*.log\n',
  'src/main.ts': "import { helper } from '@lib/helper'\nimport { util } from './util'\nimport pad from 'left-pad'\nexport const value = helper() + util() + pad('x', 3)\n",
  'src/util.ts': 'export function util(): number {\n  return 2\n}\n',
  'src/lib/helper.ts': 'export function helper(): number {\n  return util2()\n}\nfunction util2(): number {\n  return 1\n}\n',
  'src/view.tsx': "import { util } from './util'\nexport const View = () => <div>{util()}</div>\n",
  'tools/run.py': 'import os\nfrom helpers import thing\n\ndef main():\n    return thing(os.getcwd())\n',
  'tools/helpers.py': 'def thing(value):\n    return value\n',
  'bin/launch': '#!/usr/bin/env python3\nprint("hi")\n',
  'docs/readme.md': '# demo\n',
  'ignored/skip.ts': 'export const skipped = 1\n',
  'debug.log': 'noise\n',
  '.env': 'TOKEN=should-never-be-read\n',
  'data/blob.bin': 'abc\u0000def'
}

function writeTree(root: string): void {
  for (const [path, data] of Object.entries(FILES)) {
    const abs = join(root, path)
    mkdirSync(dirname(abs), { recursive: true })
    writeFileSync(abs, data)
  }
  symlinkSync('src/util.ts', join(root, 'link.ts'))
}

const memoryTree = () => createMemorySourceFs({
  files: Object.fromEntries(Object.entries(FILES).map(([path, data]) => [`/repo/${path}`, data])),
  symlinks: { '/repo/link.ts': 'src/util.ts' }
})

test('a scan over the in-memory source gives the same graph bytes as a scan over the disk', async () => {
  const root = mkdtempSync(join(tmpdir(), 'source-fs-'))
  const out = mkdtempSync(join(tmpdir(), 'source-fs-out-'))
  try {
    writeTree(root)
    const disk = await scanRepository(root, { outDir: out, noCache: true, receiptPath: null, limits: { jobs: 1 } })
    const memory = await scanRepository('/repo', { fs: memoryTree(), outDir: out, noCache: true, receiptPath: null, limits: { jobs: 1 } })
    assert.equal(memory.graphJson, disk.graphJson)
    assert.deepEqual(memory.graph.coverage, disk.graph.coverage)
    // The fixture really exercises the paths that matter.
    const paths = disk.graph.nodes.flatMap(node => (node.kind === 'file' ? [node.path] : []))
    assert.ok(paths.includes('src/lib/helper.ts') && paths.includes('bin/launch'))
    assert.equal(paths.includes('ignored/skip.ts'), false)
    assert.ok(disk.graph.edges.some(edge => edge.type === 'imports' && edge.target === 'file:src/lib/helper.ts'))
    assert.equal(disk.graphJson.includes('should-never-be-read'), false)
  } finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(out, { recursive: true, force: true })
  }
})

test('the walk over the in-memory source matches the walk over the disk', async () => {
  const root = mkdtempSync(join(tmpdir(), 'source-fs-walk-'))
  try {
    writeTree(root)
    const disk = await walkRepository(root)
    const memory = await walkRepository('/repo', { fs: memoryTree() })
    const strip = (files: typeof disk.files) => files.map(({ path, size, language, disposition, skipReason }) => ({ path, size, language, disposition, skipReason }))
    assert.deepEqual(strip(memory.files), strip(disk.files))
    assert.deepEqual(memory.unnodedSkips, disk.unnodedSkips)
    assert.deepEqual([...memory.ignored], [...disk.ignored])
    assert.equal(memory.discovered, disk.discovered)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('safe reads keep their checks on a non-disk source: symlink, identity, size, special names', async () => {
  const fs = memoryTree()
  const stat = await fs.lstat('/repo/src/util.ts')
  const good = await readRegularFileSafely('/repo/src/util.ts', { dev: stat.dev, ino: stat.ino }, 1024, fs)
  assert.equal(good.ok, true)
  // A symlink in the final component is never followed.
  assert.deepEqual(await readRegularFileSafely('/repo/link.ts', undefined, 1024, fs), { ok: false, status: 'failed', reason: 'changed-during-scan' })
  // A different file than the walk saw.
  assert.deepEqual(await readRegularFileSafely('/repo/src/util.ts', { dev: stat.dev, ino: stat.ino + 99 }, 1024, fs), { ok: false, status: 'failed', reason: 'changed-during-scan' })
  assert.deepEqual(await readRegularFileSafely('/repo/src/main.ts', undefined, 10, fs), { ok: false, status: 'skipped', reason: 'too-large' })
  assert.deepEqual(await readRegularFileSafely('/repo/src', undefined, 1024, fs), { ok: false, status: 'skipped', reason: 'not-regular-file' })
  assert.deepEqual(await readRegularFileSafely('/repo/missing.ts', undefined, 1024, fs), { ok: false, status: 'failed', reason: 'vanished' })
  const hashed = await hashRegularFileSafely('/repo/src/util.ts', { dev: stat.dev, ino: stat.ino }, fs)
  assert.equal(hashed.ok && hashed.size, FILES['src/util.ts']!.length)
  assert.deepEqual(await hashRegularFileSafely('/repo/link.ts', undefined, fs), { ok: false, reason: 'read-error' })
})

test('the disk implementation reports the same errors for the same cases', async () => {
  const root = mkdtempSync(join(tmpdir(), 'source-fs-node-'))
  try {
    writeTree(root)
    assert.deepEqual(await readRegularFileSafely(join(root, 'link.ts'), undefined, 1024, nodeSourceFs), { ok: false, status: 'failed', reason: 'changed-during-scan' })
    assert.deepEqual(await readRegularFileSafely(join(root, 'src'), undefined, 1024), { ok: false, status: 'skipped', reason: 'not-regular-file' })
    assert.deepEqual(await readRegularFileSafely(join(root, 'nope'), undefined, 1024), { ok: false, status: 'failed', reason: 'vanished' })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('the memory source resolves symlinks like a filesystem', async () => {
  const fs = createMemorySourceFs({ files: { '/a/b/file.txt': 'x' }, symlinks: { '/a/ln': 'b', '/a/loop': 'loop' } })
  assert.equal(await fs.realpath('/a/ln/file.txt'), '/a/b/file.txt')
  assert.equal((await fs.lstat('/a/ln')).isSymbolicLink(), true)
  assert.equal(await fs.readlink('/a/ln'), 'b')
  assert.deepEqual((await fs.readdir('/a')).sort(), ['b', 'ln', 'loop'])
  await assert.rejects(fs.realpath('/a/loop'), { code: 'ELOOP' })
  await assert.rejects(fs.lstat('/a/missing'), { code: 'ENOENT' })
  await assert.rejects(fs.readdir('/a/b/file.txt'), { code: 'ENOTDIR' })
})
