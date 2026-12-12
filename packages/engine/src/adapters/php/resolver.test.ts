import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { PhpResolver, parseComposerAutoload } from './resolver.js'

const file = (path: string) => ({ kind: 'file', path, provenance: 'EXTRACTED' })

test('parseComposerAutoload merges autoload and autoload-dev, longest prefix first', () => {
  const json = JSON.stringify({
    autoload: { 'psr-4': { 'App\\': 'src/', 'App\\Sub\\': ['lib/', 'lib2'] }, files: ['src/helpers.php'] },
    'autoload-dev': { 'psr-4': { 'App\\Tests\\': 'tests/' } }
  })
  assert.deepEqual(parseComposerAutoload(json), {
    psr4: [
      { prefix: 'App\\Tests\\', dirs: ['tests'] },
      { prefix: 'App\\Sub\\', dirs: ['lib', 'lib2'] },
      { prefix: 'App\\', dirs: ['src'] }
    ],
    files: ['src/helpers.php']
  })
  assert.deepEqual(parseComposerAutoload('{not json'), { psr4: [], files: [] })
})

describe('PhpResolver', () => {
  const files = new Set([
    'composer.json',
    'index.php',
    'src/helpers.php',
    'src/Util/Str.php',
    'src/Models/User.php',
    'tests/StrTest.php',
    'inc/config.php'
  ])
  const resolver = PhpResolver.create({
    files,
    ignoredPaths: ['vendor'],
    composers: new Map([
      ['.', parseComposerAutoload(JSON.stringify({
        autoload: { 'psr-4': { 'Mini\\': 'src/' }, files: ['src/helpers.php'] },
        'autoload-dev': { 'psr-4': { 'Mini\\Tests\\': 'tests/' } }
      }))]
    ])
  })

  test('resolves classes through psr-4 and autoload-dev, and directories as namespaces', () => {
    assert.deepEqual(resolver.resolveAll('Mini\\Util\\Str', 'index.php'), [file('src/Util/Str.php')])
    assert.deepEqual(resolver.resolveAll('Mini\\Tests\\StrTest', 'index.php'), [file('tests/StrTest.php')])
    assert.deepEqual(resolver.resolveAll('Mini\\Models', 'index.php'), [file('src/Models/User.php')])
    assert.deepEqual(resolver.resolveAll('Mini\\Missing', 'index.php'), [{ kind: 'unresolved', reason: 'not-found' }])
  })

  test('resolves functions and constants to autoload files and treats other namespaces as composer externals', () => {
    assert.deepEqual(resolver.resolveAll('function Mini\\Util\\slug', 'index.php'), [file('src/helpers.php')])
    assert.deepEqual(resolver.resolveAll('Monolog\\Logger', 'index.php'), [
      { kind: 'external', ecosystem: 'composer', name: 'Monolog\\Logger' }
    ])
    assert.deepEqual(resolver.resolveAll('DateTime', 'index.php'), [{ kind: 'external', ecosystem: 'composer', name: 'DateTime' }])
  })

  test('resolves literal include paths relative to the file, then the project root', () => {
    assert.deepEqual(resolver.resolveAll('__DIR__/src/helpers.php', 'index.php'), [file('src/helpers.php')])
    assert.deepEqual(resolver.resolveAll('inc/config.php', 'src/Util/Str.php'), [file('inc/config.php')])
    assert.deepEqual(resolver.resolveAll('../helpers.php', 'src/Util/Str.php'), [file('src/helpers.php')])
    assert.deepEqual(resolver.resolveAll('missing.php', 'index.php'), [{ kind: 'unresolved', reason: 'not-found' }])
    assert.deepEqual(resolver.resolveAll('../../../x.php', 'index.php'), [{ kind: 'unresolved', reason: 'outside-root' }])
    assert.deepEqual(resolver.resolveAll('__DIR__/vendor/autoload.php', 'index.php'), [
      { kind: 'external', ecosystem: 'composer', name: 'vendor/autoload.php' }
    ])
    assert.deepEqual(resolver.resolveAll(null, 'index.php'), [{ kind: 'unresolved', reason: 'non-literal-specifier' }])
  })

  test('without composer.json every name is a composer external', () => {
    const bare = PhpResolver.create({ files, ignoredPaths: [], composers: new Map() })
    assert.deepEqual(bare.resolveAll('Mini\\Util\\Str', 'index.php'), [
      { kind: 'external', ecosystem: 'composer', name: 'Mini\\Util\\Str' }
    ])
  })
})
