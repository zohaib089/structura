import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { LIMITS } from '../../limits.js'
import type { ExtractLimits } from '../adapter.js'
import { createSwiftAdapter } from './adapter.js'
import { extractSwift } from './extract.js'

const limits: ExtractLimits = {
  maxIdentifierLength: LIMITS.maxIdentifierLength.default,
  maxSymbolsPerFile: LIMITS.maxSymbolsPerFile.default,
  maxEdgesPerFile: LIMITS.maxEdgesPerFile.default
}

const imports = (content: string): Array<{ specifier: string | null; names?: string[] }> =>
  extractSwift(content, limits).references.map(reference => ({
    specifier: reference.specifier,
    ...(reference.names ? { names: reference.names } : {})
  }))

describe('extractSwift', () => {
  test('reads plain, submodule, testable and attributed imports', () => {
    const src = `import Foundation
import UIKit.UIView
@testable import Core
@_exported import Networking
@preconcurrency import Dispatch
@_spi(Internal) import Kit
public import Api
internal import Impl
`
    assert.deepEqual(imports(src), [
      { specifier: 'Foundation' },
      { specifier: 'UIKit.UIView' },
      { specifier: 'Core', names: ['@testable'] },
      { specifier: 'Networking', names: ['@_exported'] },
      { specifier: 'Dispatch', names: ['@preconcurrency'] },
      { specifier: 'Kit', names: ['@_spi'] },
      { specifier: 'Api' },
      { specifier: 'Impl' }
    ])
  })

  test('reads kinded module-level imports', () => {
    assert.deepEqual(imports('import struct Foundation.Date\nimport func Darwin.getpid\n@testable import class Core.Thing\n'), [
      { specifier: 'Foundation.Date', names: ['struct'] },
      { specifier: 'Darwin.getpid', names: ['func'] },
      { specifier: 'Core.Thing', names: ['@testable', 'class'] }
    ])
    // A module that happens to be called like a kind keyword.
    assert.deepEqual(imports('import protocol\n'), [{ specifier: 'protocol' }])
  })

  test('keeps imports inside #if, semicolons and comments around them', () => {
    const src = `/* import Hidden */ import A; import B // import C
#if canImport(UIKit)
import UIKit
#else
import AppKit
#endif
`
    assert.deepEqual(imports(src).map(item => item.specifier), ['A', 'B', 'UIKit', 'AppKit'])
  })

  test('ignores strings, nested scopes and non-import declarations', () => {
    const src = `import Real
let a = "import Fake"
let b = """
import AlsoFake
"""
let c = #"import Raw \\(x)"#
let d = "x \\(foo("import Nested")) y"
/* outer /* nested */ import Commented */
@main struct App {
    func run() { }
}
func helper() {
    import Inner
}
`
    assert.deepEqual(imports(src).map(item => item.specifier), ['Real'])
    assert.equal(extractSwift(src, limits).syntaxErrorCount, 0)
  })

  test('reports spans, malformed imports and honours the edge cap', () => {
    const result = extractSwift('import A.B\nimport \n', limits)
    assert.equal(result.references[0]?.span.start.line, 1)
    assert.equal(result.references[0]?.span.start.col, 8)
    assert.ok(result.syntaxErrorCount > 0)
    const capped = extractSwift('import A\nimport B\n', { ...limits, maxEdgesPerFile: 1 })
    assert.equal(capped.references.length, 1)
    assert.equal(capped.omitted.edges, 1)
  })

  test('adapter parses through the adapter contract', async () => {
    const adapter = createSwiftAdapter()
    await adapter.load()
    const outcome = await adapter.parse({ path: 'a.swift', content: '@testable import Core', language: 'swift', limits })
    assert.equal(outcome.ok, true)
    if (outcome.ok) assert.equal(outcome.result.references[0]?.specifier, 'Core')
  })
})
