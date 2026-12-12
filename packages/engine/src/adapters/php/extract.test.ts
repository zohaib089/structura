import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { LIMITS } from '../../limits.js'
import type { ExtractLimits } from '../adapter.js'
import { createPhpAdapter } from './adapter.js'
import { extractPhp, parsePhpUse } from './extract.js'

const limits: ExtractLimits = {
  maxIdentifierLength: LIMITS.maxIdentifierLength.default,
  maxSymbolsPerFile: LIMITS.maxSymbolsPerFile.default,
  maxEdgesPerFile: LIMITS.maxEdgesPerFile.default
}

const rows = (content: string, cap?: Partial<ExtractLimits>) =>
  extractPhp(content, { ...limits, ...cap }).references.map(r => ({ specifier: r.specifier, names: r.names, kind: r.importKind }))

describe('parsePhpUse', () => {
  test('expands grouped, aliased, function and const clauses', () => {
    assert.deepEqual(parsePhpUse(' App\\Models\\{User, Post as P, function helper, const MAX}'), [
      { kind: 'class', name: 'App\\Models\\User' },
      { kind: 'class', name: 'App\\Models\\Post', alias: 'P' },
      { kind: 'function', name: 'App\\Models\\helper' },
      { kind: 'const', name: 'App\\Models\\MAX' }
    ])
    assert.deepEqual(parsePhpUse(' \\A\\B, C\\D as E'), [
      { kind: 'class', name: 'A\\B' },
      { kind: 'class', name: 'C\\D', alias: 'E' }
    ])
  })
})

describe('extractPhp', () => {
  test('parses use statements and literal require/include forms', () => {
    const src = `<?php
namespace App;
use Foo\\Bar;
use function Foo\\baz;
use Foo\\{A, B as C};
require 'a.php';
require_once __DIR__ . '/b.php';
include("c.php");
include_once dirname(__FILE__) . '/d.php';
`
    assert.deepEqual(rows(src), [
      { specifier: 'Foo\\Bar', names: undefined, kind: 'static' },
      { specifier: 'function Foo\\baz', names: undefined, kind: 'static' },
      { specifier: 'Foo\\A', names: undefined, kind: 'static' },
      { specifier: 'Foo\\B', names: ['C'], kind: 'static' },
      { specifier: 'a.php', names: undefined, kind: 'require' },
      { specifier: '__DIR__/b.php', names: undefined, kind: 'require' },
      { specifier: 'c.php', names: undefined, kind: 'require' },
      { specifier: '__DIR__/d.php', names: undefined, kind: 'require' }
    ])
  })

  test('marks computed paths non-literal and skips closures, trait uses, comments, strings and HTML', () => {
    const src = `<html>use Html\\Nope; <?php
// use Commented\\One;
# require 'hash.php';
$s = "use Str\\Nope;";
$f = function () use ($x) { return 1; };
class T { use Helper; }
require $path;
require 'a' . $suffix;
require "x/$dir/y.php";
?>`
    assert.deepEqual(rows(src), [
      { specifier: null, names: undefined, kind: 'require' },
      { specifier: null, names: undefined, kind: 'require' },
      { specifier: null, names: undefined, kind: 'require' }
    ])
  })

  test('reads use inside a braced namespace block and honours the edge cap', () => {
    assert.deepEqual(rows('<?php namespace A { use B\\C; class X { use T; } }').map(r => r.specifier), ['B\\C'])
    const capped = extractPhp('<?php use A\\B; use C\\D;', { ...limits, maxEdgesPerFile: 1 })
    assert.equal(capped.references.length, 1)
    assert.equal(capped.omitted.edges, 1)
  })
})

test('createPhpAdapter parse matches extractPhp', async () => {
  const adapter = createPhpAdapter()
  await adapter.load()
  const outcome = await adapter.parse({ path: 'a.php', content: '<?php use A\\B;', language: 'php', limits })
  assert.equal(outcome.ok, true)
  if (outcome.ok) assert.deepEqual(outcome.result.references.map(r => r.specifier), ['A\\B'])
})
