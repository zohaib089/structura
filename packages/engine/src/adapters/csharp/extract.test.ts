import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { LIMITS } from '../../limits.js'
import type { ExtractLimits } from '../adapter.js'
import { createCSharpAdapter } from './adapter.js'
import { extractCSharp, readCSharpNamespaces } from './extract.js'

const limits: ExtractLimits = {
  maxIdentifierLength: LIMITS.maxIdentifierLength.default,
  maxSymbolsPerFile: LIMITS.maxSymbolsPerFile.default,
  maxEdgesPerFile: LIMITS.maxEdgesPerFile.default
}

const rows = (content: string, cap?: Partial<ExtractLimits>) =>
  extractCSharp(content, { ...limits, ...cap }).references.map(r => ({ specifier: r.specifier, names: r.names }))

describe('extractCSharp', () => {
  test('parses plain, global, static and alias using directives', () => {
    const src = `using System;
global using System.Linq;
using static System.Math;
using Json = Newtonsoft.Json.JsonConvert;
using Mini.Lib.Helpers;

namespace Mini.App { class P {} }
`
    assert.deepEqual(rows(src), [
      { specifier: 'System', names: undefined },
      { specifier: 'System.Linq', names: undefined },
      { specifier: 'System.Math', names: ['static'] },
      { specifier: 'Newtonsoft.Json.JsonConvert', names: ['Json'] },
      { specifier: 'Mini.Lib.Helpers', names: undefined }
    ])
    assert.equal(extractCSharp(src, limits).references[0]?.span.start.line, 1)
  })

  test('ignores comments, strings, using statements and using declarations', () => {
    const src = `// using Commented;
/* using Blocked; */
using Real.Ns;
class C {
  const string S = "using Nope;";
  const string V = @"using Verbatim;";
  void M() {
    using (var s = new Stream()) { }
    using var t = new Stream();
  }
}
`
    assert.deepEqual(rows(src), [{ specifier: 'Real.Ns', names: undefined }])
  })

  test('honours the per-file edge cap', () => {
    const capped = extractCSharp('using A;\nusing B;\n', { ...limits, maxEdgesPerFile: 1 })
    assert.equal(capped.references.length, 1)
    assert.equal(capped.omitted.edges, 1)
  })
})

describe('readCSharpNamespaces', () => {
  test('reads block, nested and file-scoped namespaces', () => {
    assert.deepEqual(readCSharpNamespaces('namespace A.B { namespace C { class X {} } }'), ['A.B', 'A.B.C'])
    assert.deepEqual(readCSharpNamespaces('namespace Mini.Lib;\nclass X {}\n'), ['Mini.Lib'])
    assert.deepEqual(readCSharpNamespaces('// namespace Nope;\nclass X { string s = "namespace Z {"; }'), [])
  })
})

test('createCSharpAdapter parse matches extractCSharp', async () => {
  const adapter = createCSharpAdapter()
  await adapter.load()
  const outcome = await adapter.parse({ path: 'A.cs', content: 'using System;\n', language: 'csharp', limits })
  assert.equal(outcome.ok, true)
  if (outcome.ok) assert.deepEqual(outcome.result.references.map(r => r.specifier), ['System'])
})
