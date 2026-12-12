import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { LIMITS } from '../../limits.js'
import type { ExtractLimits } from '../adapter.js'
import { extractLua } from './extract.js'
import { LuaResolver, parseRockspecDependencies } from './resolver.js'

const limits: ExtractLimits = {
  maxIdentifierLength: LIMITS.maxIdentifierLength.default,
  maxSymbolsPerFile: LIMITS.maxSymbolsPerFile.default,
  maxEdgesPerFile: LIMITS.maxEdgesPerFile.default
}

const lines = (...parts: string[]) => parts.join('\n')
const summary = (content: string) => extractLua(content, limits).references.map(ref => [ref.names?.[0], ref.specifier])

describe('extractLua', () => {
  test('reads require, dofile and loadfile with literal arguments', () => {
    assert.deepEqual(
      summary(lines('require "a"', "require 'b.c'", 'require("d")', 'require [[e.f]]', 'require [=[g]=]', "dofile('x.lua')", 'loadfile "y.lua"', 'require(modname)')),
      [['require', 'a'], ['require', 'b.c'], ['require', 'd'], ['require', 'e.f'], ['require', 'g'], ['dofile', 'x.lua'], ['loadfile', 'y.lua']]
    )
    assert.deepEqual(extractLua('local x = 1\n', limits).symbols, [])
  })

  test('skips comments, strings and method calls', () => {
    assert.deepEqual(
      summary(lines(
        '-- require "commented"',
        '--[[ require "block" ]]',
        '--[==[ require "level" ]==]',
        "local s = \"require 'in_string'\"",
        "local l = [==[ require 'in_long' ]==]",
        'local m = obj.require "method"',
        'local c = obj:require "method2"',
        'local f = require "kept" .. suffix',
        'require "also_kept"'
      )),
      [['require', 'also_kept']]
    )
  })
})

describe('LuaResolver', () => {
  const files = new Set(['main.lua', 'src/app/json.lua', 'src/app/util.lua', 'lua/vendor/init.lua', 'spec/helper.lua', 'lua/a/b.lua'])
  const r = new LuaResolver({ files, ignoredPaths: [], rockspecDependencies: new Set(['luasocket', 'penlight', 'pl', 'socket']) })
  const file = (path: string) => [{ kind: 'file', path, provenance: 'EXTRACTED' }]

  test('reads rockspec dependencies', () => {
    assert.deepEqual(parseRockspecDependencies("dependencies = {\n  'lua >= 5.1',\n  'luasocket >= 3.0',\n  \"penlight >= 1.13\" -- utilities\n}\n"), ['luasocket', 'penlight'])
  })

  test('resolves modules from root, src and lua, including init.lua', () => {
    assert.deepEqual(r.resolveAll('app.json', 'main.lua'), file('src/app/json.lua'))
    assert.deepEqual(r.resolveAll('vendor', 'main.lua'), file('lua/vendor/init.lua'))
    assert.deepEqual(r.resolveAll('a.b', 'main.lua'), file('lua/a/b.lua'))
  })

  test('dofile paths resolve relative to the file', () => {
    assert.deepEqual(r.resolveAll('helper.lua', 'spec/other.lua', 'dofile'), file('spec/helper.lua'))
    assert.deepEqual(r.resolveAll('spec/helper.lua', 'main.lua', 'loadfile'), file('spec/helper.lua'))
  })

  test('stdlib, rockspec dependencies and unknown modules', () => {
    assert.deepEqual(r.resolveAll('string', 'main.lua'), [{ kind: 'external', ecosystem: 'lua', name: 'string' }])
    assert.deepEqual(r.resolveAll('socket', 'main.lua'), [{ kind: 'external', ecosystem: 'luarocks', name: 'socket' }])
    assert.deepEqual(r.resolveAll('pl.pretty', 'main.lua'), [{ kind: 'external', ecosystem: 'luarocks', name: 'pl' }])
    assert.deepEqual(r.resolveAll('unknown_mod', 'main.lua'), [{ kind: 'unresolved', reason: 'not-found' }])
  })
})
