import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { DartResolver, parseDartPubspec, type DartPackage } from './resolver.js'

const FILES = [
  'lib/app.dart',
  'lib/src/a.dart',
  'lib/src/b.dart',
  'test/a_test.dart',
  'packages/core/lib/core.dart',
  'packages/core/lib/src/x.dart',
  'packages/core/lib/ignored/skip.dart',
  'packages/core/pubspec.yaml'
]

function resolver(packages: Record<string, DartPackage>): DartResolver {
  return DartResolver.create({
    files: new Set(FILES),
    ignoredPaths: ['packages/core/lib/ignored'],
    packages: new Map(Object.entries(packages))
  })
}

const root: DartPackage = { name: 'my_app', dependencies: ['http', 'core'] }
const core: DartPackage = { name: 'core', dependencies: ['meta'] }
const r = resolver({ '.': root, 'packages/core': core })

describe('parseDartPubspec', () => {
  test('reads the name and dependency keys from all dependency sections', () => {
    const parsed = parseDartPubspec(
      [
        'name: "my_app" # the app',
        'environment:',
        '  sdk: ">=3.0.0 <4.0.0"',
        'dependencies:',
        '  flutter:',
        '    sdk: flutter',
        '  http: ^1.0.0',
        '  # comment',
        '  path:',
        '    path: ../path',
        'dev_dependencies:',
        '  test: ^1.0.0',
        'dependency_overrides:',
        '  meta: any',
        'flutter:',
        '  uses-material-design: true'
      ].join('\n')
    )
    assert.equal(parsed.name, 'my_app')
    assert.deepEqual(parsed.dependencies, ['flutter', 'http', 'meta', 'path', 'test'])
  })

  test('tolerates empty or odd files', () => {
    assert.deepEqual(parseDartPubspec(''), { dependencies: [] })
    assert.deepEqual(parseDartPubspec('dependencies: {}\n'), { dependencies: [] })
  })
})

describe('DartResolver', () => {
  test('dart: libraries are externals', () => {
    assert.deepEqual(r.resolveAll('dart:io', 'lib/app.dart'), [{ kind: 'external', ecosystem: 'dart', name: 'dart:io' }])
    assert.deepEqual(r.resolveAll('dart:', 'lib/app.dart'), [{ kind: 'unresolved', reason: 'unsupported-specifier' }])
  })

  test('package:<own name> maps to lib/, including a workspace package in a subfolder', () => {
    assert.deepEqual(r.resolveAll('package:my_app/src/a.dart', 'test/a_test.dart'), [
      { kind: 'file', path: 'lib/src/a.dart', provenance: 'EXTRACTED' }
    ])
    assert.deepEqual(r.resolveAll('package:core/src/x.dart', 'lib/app.dart'), [
      { kind: 'file', path: 'packages/core/lib/src/x.dart', provenance: 'EXTRACTED' }
    ])
    assert.deepEqual(r.resolveAll('package:my_app/missing.dart', 'lib/app.dart'), [{ kind: 'unresolved', reason: 'not-found' }])
    assert.deepEqual(r.resolveAll('package:my_app/../test/a_test.dart', 'lib/app.dart'), [{ kind: 'unresolved', reason: 'outside-root' }])
    assert.deepEqual(r.resolveAll('package:core/ignored/skip.dart', 'lib/app.dart'), [{ kind: 'unresolved', reason: 'target-ignored' }])
  })

  test('other packages are external when declared, unresolved when not', () => {
    assert.deepEqual(r.resolveAll('package:http/http.dart', 'lib/app.dart'), [{ kind: 'external', ecosystem: 'pub', name: 'http' }])
    assert.deepEqual(r.resolveAll('package:meta/meta.dart', 'packages/core/lib/core.dart'), [
      { kind: 'external', ecosystem: 'pub', name: 'meta' }
    ])
    assert.deepEqual(r.resolveAll('package:meta/meta.dart', 'lib/app.dart'), [{ kind: 'unresolved', reason: 'not-found' }])
    assert.deepEqual(r.resolveAll('package:nodeps', 'lib/app.dart'), [{ kind: 'unresolved', reason: 'unsupported-specifier' }])
  })

  test('without any pubspec, package: URIs are externals', () => {
    const bare = resolver({})
    assert.deepEqual(bare.resolveAll('package:anything/a.dart', 'lib/app.dart'), [
      { kind: 'external', ecosystem: 'pub', name: 'anything' }
    ])
  })

  test('relative URIs resolve from the importing file', () => {
    assert.deepEqual(r.resolveAll('b.dart', 'lib/src/a.dart'), [{ kind: 'file', path: 'lib/src/b.dart', provenance: 'EXTRACTED' }])
    assert.deepEqual(r.resolveAll('../app.dart', 'lib/src/a.dart'), [{ kind: 'file', path: 'lib/app.dart', provenance: 'EXTRACTED' }])
    assert.deepEqual(r.resolveAll('nope.dart', 'lib/src/a.dart'), [{ kind: 'unresolved', reason: 'not-found' }])
    assert.deepEqual(r.resolveAll('../../../x.dart', 'lib/src/a.dart'), [{ kind: 'unresolved', reason: 'outside-root' }])
    assert.deepEqual(r.resolveAll('https://x.test/a.dart', 'lib/app.dart'), [{ kind: 'unresolved', reason: 'unsupported-specifier' }])
    assert.deepEqual(r.resolveAll(null, 'lib/app.dart'), [{ kind: 'unresolved', reason: 'non-literal-specifier' }])
  })
})
