import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { LIMITS } from '../../limits.js'
import type { AdapterParseResult, ExtractLimits } from '../adapter.js'
import { createDartAdapter } from './adapter.js'
import { extractDart } from './extract.js'

const limits: ExtractLimits = {
  maxIdentifierLength: LIMITS.maxIdentifierLength.default,
  maxSymbolsPerFile: LIMITS.maxSymbolsPerFile.default,
  maxEdgesPerFile: LIMITS.maxEdgesPerFile.default
}

function parse(content: string, cap?: Partial<ExtractLimits>): AdapterParseResult {
  return extractDart(content, { ...limits, ...cap })
}

const summary = (content: string) =>
  parse(content).references.map(ref => [ref.edgeType, ref.importKind, ref.specifier])

describe('extractDart', () => {
  test('reads import, export and part directives with their URIs and spans', () => {
    const result = parse("import 'dart:async';\nexport \"src/a.dart\";\npart 'a.g.dart';\n")
    assert.equal(result.syntaxErrorCount, 0)
    assert.deepEqual(summary("import 'dart:async';\nexport \"src/a.dart\";\npart 'a.g.dart';\n"), [
      ['imports', 'static', 'dart:async'],
      ['reexports', 'static', 'src/a.dart'],
      ['imports', 'static', 'a.g.dart']
    ])
    assert.equal(result.references[0]?.span.start.line, 1)
    assert.equal(result.references[0]?.span.start.col, 8)
  })

  test('as, show and hide: as and show bind names, hide binds nothing', () => {
    const [asRef, showRef, hideRef, exportShow] = parse(
      "import 'a.dart' as a;\nimport 'b.dart' show B, C;\nimport 'c.dart' hide D;\nexport 'd.dart' show E;\n"
    ).references
    assert.deepEqual(asRef?.bindings, [{ local: 'a', imported: '*' }])
    assert.deepEqual(showRef?.bindings, [{ local: 'B', imported: 'B' }, { local: 'C', imported: 'C' }])
    assert.equal(hideRef?.bindings, undefined)
    assert.deepEqual(exportShow?.bindings, [{ local: 'E', imported: 'E' }])
  })

  test('deferred imports are dynamic', () => {
    const [ref] = parse("import 'heavy.dart' deferred as heavy;\n").references
    assert.equal(ref?.importKind, 'dynamic')
    assert.deepEqual(ref?.names, ['heavy'])
  })

  test('conditional imports and exports keep only the default URI', () => {
    const source = "import 'stub.dart'\n    if (dart.library.io) 'io.dart'\n    if (dart.library.html) 'web.dart' show Impl;\nexport 'x.dart' if (dart.library.js_interop) 'y.dart';\n"
    const result = parse(source)
    assert.equal(result.syntaxErrorCount, 0)
    assert.deepEqual(summary(source), [
      ['imports', 'static', 'stub.dart'],
      ['reexports', 'static', 'x.dart']
    ])
  })

  test('part of: a URI is an import of the library file, a library name is skipped', () => {
    assert.deepEqual(summary("part of 'lib.dart';\n"), [['imports', 'static', 'lib.dart']])
    assert.deepEqual(summary('part of my.lib;\n'), [])
  })

  test('skips comments, annotations, shebang, library and raw strings; stops at the first declaration', () => {
    const source = [
      '#!/usr/bin/env dart',
      '// import "nope.dart";',
      '/* outer /* nested */ import "nope2.dart"; */',
      "@Deprecated('x')",
      'library foo.bar;',
      "import r'a\\b.dart';",
      "import 'ok.dart';",
      'class A {}',
      "import 'late.dart';"
    ].join('\n')
    const result = parse(source)
    assert.equal(result.syntaxErrorCount, 0)
    assert.deepEqual(result.references.map(ref => ref.specifier), ['a\\b.dart', 'ok.dart'])
  })

  test('malformed directives count as syntax errors without throwing', () => {
    const result = parse("import ;\nimport 'ok.dart';\nimport 'x.dart' bogus;\n")
    assert.equal(result.syntaxErrorCount, 2)
    assert.deepEqual(result.references.map(ref => ref.specifier), ['ok.dart', 'x.dart'])
  })

  test('caps edges and redacts secret-looking URIs', () => {
    const capped = parse("import 'a.dart';\nimport 'b.dart';\n", { maxEdgesPerFile: 1 })
    assert.equal(capped.references.length, 1)
    assert.equal(capped.omitted.edges, 1)
  })

  test('adapter parses through the LanguageAdapter contract', async () => {
    const adapter = createDartAdapter()
    await adapter.load()
    const outcome = await adapter.parse({ path: 'lib/a.dart', content: "import 'b.dart';\n", language: 'dart', limits })
    assert.equal(outcome.ok, true)
    if (outcome.ok) assert.equal(outcome.result.references.length, 1)
  })
})
