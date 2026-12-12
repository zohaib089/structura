import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { LIMITS } from '../../limits.js'
import type { ExtractLimits } from '../adapter.js'
import { createCCppAdapter } from './adapter.js'
import { extractCInclude, stripCComments } from './extract.js'

const limits: ExtractLimits = {
  maxIdentifierLength: LIMITS.maxIdentifierLength.default,
  maxSymbolsPerFile: LIMITS.maxSymbolsPerFile.default,
  maxEdgesPerFile: LIMITS.maxEdgesPerFile.default
}

const specifiers = (content: string, cap?: Partial<ExtractLimits>) =>
  extractCInclude(content, { ...limits, ...cap }).references.map(r => r.specifier)

describe('extractCInclude', () => {
  test('reads quote and angle includes, including spacing, include_next and a trailing comment', () => {
    const source = [
      '#include "util.h"',
      '  #  include <stdio.h>',
      '#include_next <limits.h>',
      '#include <sys/types.h> // trailing',
      '#include "sub/dir/x.hpp" /* c */'
    ].join('\n')
    assert.deepEqual(specifiers(source), ['"util.h"', '<stdio.h>', '<limits.h>', '<sys/types.h>', '"sub/dir/x.hpp"'])
  })

  test('ignores commented-out includes and raw string bodies; computed includes are non-literal', () => {
    const source = [
      '// #include "a.h"',
      '/* #include "b.h"',
      '#include "c.h" */',
      'const char* s = R"x(',
      '#include "d.h"',
      ')x";',
      '#define HEADER "e.h"',
      '#include HEADER',
      '#include MACRO(foo)',
      'int x = 1\'000; char q = \'"\';',
      '#include "kept.h"'
    ].join('\n')
    assert.deepEqual(specifiers(source), [null, null, '"kept.h"'])
  })

  test('reports the span of the directive and respects the edge cap and identifier length', () => {
    const result = extractCInclude('int a;\n#include "x.h"\n', limits)
    assert.equal(result.references[0]?.span.start.line, 2)
    assert.equal(result.references[0]?.importKind, 'static')
    assert.deepEqual(specifiers('#include "a.h"\n#include "b.h"\n', { maxEdgesPerFile: 1 }), ['"a.h"'])
    assert.equal(extractCInclude('#include "a.h"\n#include "b.h"\n', { ...limits, maxEdgesPerFile: 1 }).omitted.edges, 1)
    assert.notEqual(specifiers(`#include "${'a'.repeat(300)}.h"`, { maxIdentifierLength: 20 })[0], `"${'a'.repeat(300)}.h"`)
  })

  test('stripCComments keeps length and newlines', () => {
    const text = 'a // x\nb /* y\nz */ c "//"'
    const stripped = stripCComments(text)
    assert.equal(stripped.length, text.length)
    assert.equal(stripped.split('\n').length, text.split('\n').length)
    assert.ok(stripped.includes('"//"'))
  })

  test('the adapter serves both c and cpp', async () => {
    const adapter = createCCppAdapter()
    assert.deepEqual([...adapter.languageIds], ['c', 'cpp'])
    await adapter.load()
    const outcome = await adapter.parse({ path: 'a.c', content: '#include <stdio.h>\n', language: 'c', limits } as never)
    assert.equal(outcome.ok, true)
  })
})
