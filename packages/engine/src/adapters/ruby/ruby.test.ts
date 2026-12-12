import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { LIMITS } from '../../limits.js'
import type { AdapterParseResult, ExtractLimits } from '../adapter.js'
import { createRubyAdapter } from './adapter.js'
import { extractRuby } from './extract.js'
import { RubyResolver, parseGemfileGems, parseGemspec } from './resolver.js'

const limits: ExtractLimits = {
  maxIdentifierLength: LIMITS.maxIdentifierLength.default,
  maxSymbolsPerFile: LIMITS.maxSymbolsPerFile.default,
  maxEdgesPerFile: LIMITS.maxEdgesPerFile.default
}

function parse(content: string, cap?: Partial<ExtractLimits>): AdapterParseResult {
  return extractRuby(content, { ...limits, ...cap })
}

const summary = (content: string) => parse(content).references.map(ref => [ref.names?.[0], ref.importKind, ref.specifier])

describe('extractRuby', () => {
  test('reads require, require_relative, load and autoload with string literals', () => {
    assert.deepEqual(
      summary("require 'json'\nrequire_relative \"greeter\"\nload 'tasks.rb'\nautoload :Foo, 'foo/bar'\nKernel.require('set')\nrequire('yaml')\n"),
      [
        ['require', 'require', 'json'],
        ['require_relative', 'require', 'greeter'],
        ['load', 'dynamic', 'tasks.rb'],
        ['autoload', 'dynamic', 'foo/bar'],
        ['require', 'require', 'set'],
        ['require', 'require', 'yaml']
      ]
    )
    const [ref] = parse("x = 1; require 'json'\n").references
    assert.equal(ref?.span.start.line, 1)
    assert.equal(ref?.span.start.col, 16)
    assert.deepEqual(parse("class A\nend\n").symbols, [])
  })

  test('ignores comments, heredocs, strings, regexes and percent literals', () => {
    const source = [
      '#!/usr/bin/env ruby',
      "# require 'commented'",
      '=begin',
      "require 'in_block_comment'",
      '=end',
      'text = <<~RUBY',
      "  require 'in_heredoc'",
      'RUBY',
      "other = <<'SQL'",
      "require 'in_quoted_heredoc'",
      'SQL',
      "s = \"require 'in_string' #{require 'in_interpolation'}\"",
      "q = 'require \'in_single\''",
      "r = /require 'in_regex'/",
      "w = %w[require 'in_percent']",
      "c = ?'",
      "sym = :require",
      "require 'kept'",
      ''
    ].join('\n')
    assert.deepEqual(parse(source).references.map(ref => ref.specifier), ['kept'])
  })

  test('ignores dynamic arguments, other receivers and definitions', () => {
    const source = [
      'require name',
      'require "lib/#{name}"',
      "require 'a' + suffix",
      "require 'b'.freeze",
      "obj.require 'c'",
      "def require(path)",
      'end',
      "autoload? :X, 'x'",
      "require_relative",
      "require 'ok'",
      ''
    ].join('\n')
    assert.deepEqual(parse(source).references.map(ref => ref.specifier), ['ok'])
  })

  test('respects the edge cap and the adapter reports failures as outcomes', async () => {
    const capped = parse("require 'a'\nrequire 'b'\n", { maxEdgesPerFile: 1 })
    assert.equal(capped.references.length, 1)
    assert.equal(capped.omitted.edges, 1)
    const adapter = createRubyAdapter()
    const outcome = await adapter.parse({ path: 'lib/a.rb', content: "require 'b'\n", language: 'ruby', limits })
    assert.equal(outcome.ok, true)
  })
})

describe('RubyResolver', () => {
  const files = new Set([
    'lib/app.rb',
    'lib/app/util.rb',
    'lib/root_only.rb',
    'tasks/build.rb',
    'tasks/helper.rb',
    'app.rb',
    'gems/plug/lib/plug.rb'
  ])
  const r = new RubyResolver({
    files,
    ignoredPaths: ['lib/ignored'],
    manifests: {
      gemfileGems: new Set(['rake', 'rspec']),
      gemspecs: new Map([['.', 'my_gem'], ['gems/plug', 'plug']]),
      gemspecDependencies: new Set(['zeitwerk'])
    }
  })
  const file = (path: string) => [{ kind: 'file', path, provenance: 'EXTRACTED' }]

  test('reads gem names from Gemfile and gemspec text', () => {
    assert.deepEqual(parseGemfileGems("source 'https://x'\ngem 'rake'\n# gem 'commented'\ngroup :test do\n  gem \"rspec\", '~> 3' # note\nend\ngem name_var\n"), ['rake', 'rspec'])
    assert.deepEqual(parseGemspec("Gem::Specification.new do |s|\n  s.name = 'my_gem'\n  s.add_dependency 'zeitwerk'\n  s.add_development_dependency \"rubocop\"\nend\n"), {
      name: 'my_gem',
      dependencies: ['rubocop', 'zeitwerk']
    })
  })

  test('require_relative resolves against the file folder and adds .rb', () => {
    assert.deepEqual(r.resolveAll('helper', 'tasks/build.rb', 'require_relative'), file('tasks/helper.rb'))
    assert.deepEqual(r.resolveAll('../lib/app', 'tasks/build.rb', 'require_relative'), file('lib/app.rb'))
    assert.deepEqual(r.resolveAll('./util', 'lib/app/greeter.rb', 'require_relative'), file('lib/app/util.rb'))
    assert.deepEqual(r.resolveAll('nope', 'lib/app.rb', 'require_relative'), [{ kind: 'unresolved', reason: 'not-found' }])
    assert.deepEqual(r.resolveAll('../../../x', 'lib/app.rb', 'require_relative'), [{ kind: 'unresolved', reason: 'outside-root' }])
  })

  test('require resolves against lib/ then the repository root', () => {
    assert.deepEqual(r.resolveAll('app/util', 'tasks/build.rb'), file('lib/app/util.rb'))
    assert.deepEqual(r.resolveAll('tasks/helper', 'lib/app.rb'), file('tasks/helper.rb'))
    assert.deepEqual(r.resolveAll('plug', 'lib/app.rb'), file('gems/plug/lib/plug.rb'))
  })

  test('declared gems, stdlib and unknown features', () => {
    assert.deepEqual(r.resolveAll('rspec', 'lib/app.rb'), [{ kind: 'external', ecosystem: 'rubygems', name: 'rspec' }])
    assert.deepEqual(r.resolveAll('zeitwerk', 'lib/app.rb'), [{ kind: 'external', ecosystem: 'rubygems', name: 'zeitwerk' }])
    assert.deepEqual(r.resolveAll('json', 'lib/app.rb'), [{ kind: 'external', ecosystem: 'ruby', name: 'json' }])
    assert.deepEqual(r.resolveAll('net/http', 'lib/app.rb'), [{ kind: 'external', ecosystem: 'ruby', name: 'net' }])
    assert.deepEqual(r.resolveAll('unknown_feature', 'lib/app.rb'), [{ kind: 'unresolved', reason: 'not-found' }])
    assert.deepEqual(r.resolveAll(null, 'lib/app.rb'), [{ kind: 'unresolved', reason: 'non-literal-specifier' }])
    assert.deepEqual(r.resolveAll('/etc/x', 'lib/app.rb'), [{ kind: 'unresolved', reason: 'unsupported-specifier' }])
  })
})
