import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { LIMITS } from '../../limits.js'
import type { ExtractLimits } from '../adapter.js'
import { createKotlinAdapter } from './adapter.js'
import { extractKotlin, readKotlinPackage, readKotlinTopLevelNames } from './extract.js'

const limits: ExtractLimits = {
  maxIdentifierLength: LIMITS.maxIdentifierLength.default,
  maxSymbolsPerFile: LIMITS.maxSymbolsPerFile.default,
  maxEdgesPerFile: LIMITS.maxEdgesPerFile.default
}

const imports = (content: string): Array<{ specifier: string | null; names?: string[] }> =>
  extractKotlin(content, limits).references.map(reference => ({
    specifier: reference.specifier,
    ...(reference.names ? { names: reference.names } : {})
  }))

describe('extractKotlin', () => {
  test('reads package, plain, wildcard and aliased imports without semicolons', () => {
    const src = `package com.example.app

import com.example.util.Helper
import com.example.util.*
import com.example.util.Helper as H
import kotlin.collections.List;

class A
`
    assert.equal(readKotlinPackage(src), 'com.example.app')
    assert.deepEqual(imports(src), [
      { specifier: 'com.example.util.Helper' },
      { specifier: 'com.example.util.*' },
      { specifier: 'com.example.util.Helper', names: ['H'] },
      { specifier: 'kotlin.collections.List' }
    ])
    assert.equal(extractKotlin(src, limits).syntaxErrorCount, 0)
  })

  test('skips file annotations, comments and a script shebang; ignores imports after code', () => {
    const src = `#!/usr/bin/env kotlin
/* header /* nested */ still comment */
@file:JvmName("X")
@file:Suppress("a", "b)")
package a.b // trailing
import \`my pkg\`.Thing
import c.D

fun f() {}
import not.Counted
`
    assert.equal(readKotlinPackage(src), 'a.b')
    assert.deepEqual(imports(src), [{ specifier: 'my pkg.Thing' }, { specifier: 'c.D' }])
  })

  test('files without a package or imports, and malformed imports', () => {
    assert.equal(readKotlinPackage('fun main() {}'), undefined)
    assert.deepEqual(imports('fun main() {}'), [])
    assert.ok(extractKotlin('import a.\nclass X', limits).syntaxErrorCount > 0)
  })

  test('honours the edge cap', () => {
    const result = extractKotlin('import a.A\nimport b.B\n', { ...limits, maxEdgesPerFile: 1 })
    assert.equal(result.references.length, 1)
    assert.equal(result.omitted.edges, 1)
  })

  test('lists non-private top-level declarations', () => {
    const src = `package p
class Foo
data class Bar(val x: Int)
fun interface Fn { fun run() }
fun <T> List<T>.ext() {}
fun String.shout() = this
private fun hidden() {}
const val MAX = 1
typealias Alias = String
    fun nested() {}
`
    assert.deepEqual(readKotlinTopLevelNames(src), ['Alias', 'Bar', 'Fn', 'Foo', 'MAX', 'ext', 'shout'])
  })

  test('adapter parses and reports through the adapter contract', async () => {
    const adapter = createKotlinAdapter()
    await adapter.load()
    const outcome = await adapter.parse({ path: 'A.kt', content: 'import a.B', language: 'kotlin', limits })
    assert.equal(outcome.ok, true)
    if (outcome.ok) assert.equal(outcome.result.references[0]?.specifier, 'a.B')
  })
})
