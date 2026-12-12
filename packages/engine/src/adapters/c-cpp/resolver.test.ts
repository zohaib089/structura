import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { CIncludeResolver, parseCompileCommands, splitCommand } from './resolver.js'

const file = (path: string) => ({ kind: 'file', path, provenance: 'EXTRACTED' })
const inferred = (path: string) => ({ kind: 'file', path, provenance: 'INFERRED', reason: 'src-root-guess', confidence: 0.6 })

test('splitCommand handles quotes and escapes', () => {
  assert.deepEqual(splitCommand('cc -I"a b" -DX=\\"y\\" -c m.c'), ['cc', '-Ia b', '-DX="y"', '-c', 'm.c'])
})

describe('parseCompileCommands', () => {
  const db = JSON.stringify([
    { directory: '/work/repo/build', file: '../src/main.c', command: 'cc -I../include -iquote ../src/private -isystem /usr/include -isystem ../third_party -c ../src/main.c' },
    { directory: '.', file: 'src/b.c', arguments: ['cc', '-I', 'include', '-Iinclude/extra', 'src/b.c'] },
    { directory: '/elsewhere', file: '/elsewhere/z.c', command: 'cc -Iinc z.c' }
  ])
  const parsed = parseCompileCommands(db, '.', '/work/repo')

  test('maps absolute and relative directories to repo paths and drops outside ones', () => {
    assert.deepEqual(parsed.perFile.get('src/main.c'), { quote: ['src/private'], angle: ['include', 'third_party'] })
    assert.deepEqual(parsed.perFile.get('src/b.c'), { quote: [], angle: ['include', 'include/extra'] })
    assert.equal(parsed.perFile.has('/elsewhere/z.c'), false)
    assert.deepEqual(parsed.global?.angle, ['include', 'third_party', 'include/extra'])
  })

  test('invalid input yields nothing', () => {
    assert.deepEqual(parseCompileCommands('nope', '.', '/r'), { perFile: new Map(), global: null })
    assert.deepEqual(parseCompileCommands('{}', '.', '/r'), { perFile: new Map(), global: null })
  })
})

describe('CIncludeResolver', () => {
  const files = new Set(['src/main.c', 'src/util.h', 'src/private/p.h', 'include/api.h', 'include/sub/x.h', 'third_party/t.h', 'vendor/v.h', 'top.h'])
  const configured = CIncludeResolver.create({
    files,
    ignoredPaths: ['vendor'],
    perFile: new Map([['src/main.c', { quote: ['src/private'], angle: ['include', 'third_party'] }]]),
    global: { quote: ['src/private'], angle: ['include', 'third_party'] }
  })

  test('quote includes look relative to the file first, then -iquote and -I dirs', () => {
    assert.deepEqual(configured.resolveAll('"util.h"', 'src/main.c'), [file('src/util.h')])
    assert.deepEqual(configured.resolveAll('"p.h"', 'src/main.c'), [file('src/private/p.h')])
    assert.deepEqual(configured.resolveAll('"api.h"', 'src/main.c'), [file('include/api.h')])
    assert.deepEqual(configured.resolveAll('"sub/x.h"', 'src/main.c'), [file('include/sub/x.h')])
    assert.deepEqual(configured.resolveAll('"nope.h"', 'src/main.c'), [{ kind: 'unresolved', reason: 'not-found' }])
  })

  test('angle includes search only the include dirs and fall back to a system external', () => {
    assert.deepEqual(configured.resolveAll('<api.h>', 'src/main.c'), [file('include/api.h')])
    assert.deepEqual(configured.resolveAll('<t.h>', 'src/main.c'), [file('third_party/t.h')])
    assert.deepEqual(configured.resolveAll('<util.h>', 'src/main.c'), [{ kind: 'external', ecosystem: 'system', name: 'util.h' }])
    assert.deepEqual(configured.resolveAll('<p.h>', 'src/main.c'), [{ kind: 'external', ecosystem: 'system', name: 'p.h' }])
    assert.deepEqual(configured.resolveAll('<stdio.h>', 'src/main.c'), [{ kind: 'external', ecosystem: 'system', name: 'stdio.h' }])
  })

  test('headers without a command use the union of all command dirs', () => {
    assert.deepEqual(configured.resolveAll('<api.h>', 'src/util.h'), [file('include/api.h')])
  })

  test('ignored, outside-root, absolute and non-literal specifiers', () => {
    const cfg = CIncludeResolver.create({ files: new Set(['src/main.c']), ignoredPaths: ['vendor'], perFile: new Map(), global: { quote: [], angle: ['vendor'] } })
    assert.deepEqual(cfg.resolveAll('<v.h>', 'src/main.c'), [{ kind: 'unresolved', reason: 'target-ignored' }])
    assert.deepEqual(configured.resolveAll('"../../../x.h"', 'src/main.c'), [{ kind: 'unresolved', reason: 'outside-root' }])
    assert.deepEqual(configured.resolveAll('"/usr/include/x.h"', 'src/main.c'), [{ kind: 'unresolved', reason: 'outside-root' }])
    assert.deepEqual(configured.resolveAll(null, 'src/main.c'), [{ kind: 'unresolved', reason: 'non-literal-specifier' }])
  })

  test('without a compilation database conventional dirs are guessed and marked inferred', () => {
    const guess = CIncludeResolver.create({ files, ignoredPaths: [], perFile: new Map(), global: null })
    assert.deepEqual(guess.resolveAll('"util.h"', 'src/main.c'), [file('src/util.h')])
    assert.deepEqual(guess.resolveAll('<api.h>', 'src/main.c'), [inferred('include/api.h')])
    assert.deepEqual(guess.resolveAll('"top.h"', 'src/main.c'), [inferred('top.h')])
    assert.deepEqual(guess.resolveAll('<vector>', 'src/main.c'), [{ kind: 'external', ecosystem: 'system', name: 'vector' }])
  })
})
