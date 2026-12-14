import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { posix as nodePosix } from 'node:path'
import test from 'node:test'
import { GRAMMAR_PINS } from '../adapters/grammar-pins.js'
import { NODE_BUILTIN_MODULES } from '../data/node-builtins.js'
import { PYTHON_STDLIB_MODULES } from '../data/python-stdlib.js'
import { ENGINE_VERSION } from '../version.js'
import { latin1Decode, utf8ByteLength, utf8Decode } from './bytes.js'
import { portableSha256 } from './hash.js'
import { posix } from './posix-path.js'
import { Sha256 } from './sha256.js'

const packageFile = (rel: string): string => readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8')

test('portable SHA-256 matches node:crypto byte for byte (block edges, streaming, UTF-8 strings)', () => {
  for (const size of [0, 1, 55, 56, 57, 63, 64, 65, 119, 120, 127, 128, 1000, 65_537]) {
    const data = randomBytes(size)
    assert.equal(new Sha256().update(data).digest('hex'), createHash('sha256').update(data).digest('hex'), `size ${size}`)
  }
  const portable = portableSha256()
  const native = createHash('sha256')
  for (let index = 0; index < 40; index += 1) {
    const chunk = randomBytes(index * 13)
    portable.update(chunk)
    native.update(chunk)
    const text = `é ${index} \u{1F600} \ud800 x`
    portable.update(text)
    native.update(text)
  }
  assert.equal(portable.digest('hex'), native.digest('hex'))
})

test('portable POSIX path functions match node:path posix', () => {
  const samples = ['', '.', '..', '/', '//', '/a/b', 'a/b/', 'a/../..', '../a/./b', '/a/../../b', 'a//b', './x', 'x/.', '/a/b/../c/./d/', 'foo/bar/../../..', '..a/b..', '...', 'a/.../b', '//a//b//']
  for (const a of samples) {
    for (const fn of ['normalize', 'dirname', 'basename', 'isAbsolute'] as const) assert.equal(posix[fn](a), nodePosix[fn](a), `${fn}(${a})`)
    for (const b of samples) {
      assert.equal(posix.join(a, b), nodePosix.join(a, b), `join(${a}, ${b})`)
      if (a.startsWith('/')) {
        assert.equal(posix.resolve(a, b), nodePosix.resolve(a, b), `resolve(${a}, ${b})`)
        if (b.startsWith('/')) assert.equal(posix.relative(a, b), nodePosix.relative(a, b), `relative(${a}, ${b})`)
      }
    }
  }
})

test('byte helpers decode like Buffer (invalid UTF-8, BOM, latin1, byte length)', () => {
  for (let index = 0; index < 5000; index += 1) {
    const bytes = randomBytes(index % 48)
    assert.equal(utf8Decode(bytes), bytes.toString('utf8'))
    assert.equal(latin1Decode(bytes), bytes.toString('latin1'))
    const text = bytes.toString('utf16le')
    assert.equal(utf8ByteLength(text), Buffer.byteLength(text))
  }
  const bom = Buffer.from([0xef, 0xbb, 0xbf, 0x61])
  assert.equal(utf8Decode(bom), bom.toString('utf8'))
})

test('bundled copies stay identical to the packaged files (grammar pins, data lists, version)', () => {
  const manifest = JSON.parse(packageFile('grammars.manifest.json')) as { manifestVersion: number; runtime: { sha256: string; version: string }; grammars: Record<string, { sha256: string; version: string }> }
  assert.deepEqual(GRAMMAR_PINS, {
    manifestVersion: manifest.manifestVersion,
    runtime: { sha256: manifest.runtime.sha256, version: manifest.runtime.version },
    grammars: Object.fromEntries(Object.entries(manifest.grammars).map(([id, entry]) => [id, { sha256: entry.sha256, version: entry.version }]))
  })
  assert.deepEqual(NODE_BUILTIN_MODULES, (JSON.parse(packageFile('data/node-builtins.json')) as { modules: string[] }).modules)
  assert.deepEqual(PYTHON_STDLIB_MODULES, (JSON.parse(packageFile('data/python-stdlib.json')) as { modules: string[] }).modules)
  assert.equal(ENGINE_VERSION, (JSON.parse(packageFile('package.json')) as { version: string }).version)
})
