import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { LIMITS } from '../../limits.js'
import type { ExtractLimits } from '../adapter.js'
import { extractScala, scanScala } from './extract.js'
import { ScalaResolver, parseSbtDependencies } from './resolver.js'

const limits: ExtractLimits = {
  maxIdentifierLength: LIMITS.maxIdentifierLength.default,
  maxSymbolsPerFile: LIMITS.maxSymbolsPerFile.default,
  maxEdgesPerFile: LIMITS.maxEdgesPerFile.default
}

const specs = (content: string) => extractScala(content, limits).references.map(ref => ref.specifier)
const lines = (...parts: string[]) => parts.join('\n')

describe('extractScala', () => {
  test('reads plain, wildcard, selector, given and comma-separated imports', () => {
    assert.deepEqual(
      specs(lines(
        'import scala.collection.mutable',
        'import java.util.{List, Map => JMap, _}',
        'import cats.syntax.all.*, cats.data.EitherT',
        'import a.b.*',
        'import a.b.given',
        'import a.c.{given, given Ord, D}'
      )),
      ['scala.collection.mutable', 'java.util.List', 'java.util.Map', 'java.util.*', 'cats.syntax.all.*', 'cats.data.EitherT', 'a.b.*', 'a.b.*', 'a.c.*', 'a.c.*', 'a.c.D']
    )
    assert.deepEqual(extractScala('class A\n', limits).symbols, [])
  })

  test('counts imports nested in blocks and skips comments and strings', () => {
    assert.deepEqual(
      specs(lines(
        'object O {',
        '  def f = {',
        '    import inner.Deep',
        '  }',
        '}',
        '// import commented.Out',
        '/* outer /* import nested.Out */ */',
        'val s = "import in.string"',
        'val t = """import in.triple',
        'import also.triple"""',
        "val c = '\"'",
        'import kept.One'
      )),
      ['inner.Deep', 'kept.One']
    )
  })

  test('package clauses: chained, nested and package objects', () => {
    assert.equal(scanScala(lines('package com.example', 'package util', 'class A')).packageName, 'com.example.util')
    assert.equal(scanScala(lines('package a {', '  package b {', '    class In', '  }', '}')).packageName, 'a.b')
    assert.equal(scanScala(lines('package a', 'package b.c', 'def f = 1')).packageName, 'a.b.c')
    assert.deepEqual(scanScala(lines('package com.example', 'package util', 'class Top', 'object Outer { class Hidden }')).topLevel, ['Outer', 'Top'])
  })
})

describe('ScalaResolver', () => {
  const files = new Set([
    'src/main/scala/com/example/mini/App.scala',
    'src/main/scala/com/example/mini/model/Models.scala',
    'src/main/scala/com/example/mini/util/Strings.scala',
    'src/test/scala/com/example/mini/AppSpec.scala',
    'build.sbt'
  ])
  const r = new ScalaResolver({
    files,
    ignoredPaths: [],
    packages: new Map([
      ['src/main/scala/com/example/mini/App.scala', 'com.example.mini'],
      ['src/main/scala/com/example/mini/model/Models.scala', 'com.example.mini.model'],
      ['src/main/scala/com/example/mini/util/Strings.scala', 'com.example.mini.util'],
      ['src/test/scala/com/example/mini/AppSpec.scala', 'com.example.mini']
    ]),
    topLevel: new Map([
      ['com.example.mini.App', ['src/main/scala/com/example/mini/App.scala']],
      ['com.example.mini.model.User', ['src/main/scala/com/example/mini/model/Models.scala']]
    ]),
    dependencies: new Set(parseSbtDependencies('libraryDependencies ++= Seq(\n  "org.typelevel" %% "cats-core" % "2.12.0",\n  "org.scalatest" %% "scalatest" % "3.2.19" % Test\n)\n// "org.unused" %% "unused" % "1.0"\n'))
  })
  const file = (path: string) => ({ kind: 'file', path, provenance: 'EXTRACTED' })
  const from = 'src/test/scala/com/example/mini/AppSpec.scala'

  test('reads build.sbt dependencies as text', () => {
    assert.deepEqual(parseSbtDependencies('"org.typelevel" %% "cats-core" % "2.12.0"\n// "org.unused" %% "unused" % "1.0"\n'), ['cats-core', 'org.typelevel'])
  })

  test('resolves types, top-level names and wildcards across source sets', () => {
    assert.deepEqual(r.resolveAll('com.example.mini.util.Strings', from), [file('src/main/scala/com/example/mini/util/Strings.scala')])
    assert.deepEqual(r.resolveAll('com.example.mini.model.User', from), [file('src/main/scala/com/example/mini/model/Models.scala')])
    assert.deepEqual(r.resolveAll('com.example.mini.App', from), [file('src/main/scala/com/example/mini/App.scala')])
    assert.deepEqual(r.resolveAll('com.example.mini.*', 'src/main/scala/com/example/mini/App.scala'), [
      file('src/test/scala/com/example/mini/AppSpec.scala')
    ])
  })

  test('externals use maven; unknown names are unresolved', () => {
    assert.deepEqual(r.resolveAll('scala.collection.mutable', from), [{ kind: 'external', ecosystem: 'maven', name: 'scala.collection.mutable' }])
    assert.deepEqual(r.resolveAll('java.util.Locale', from), [{ kind: 'external', ecosystem: 'maven', name: 'java.util.Locale' }])
    assert.deepEqual(r.resolveAll('cats.syntax.all.*', from), [{ kind: 'external', ecosystem: 'maven', name: 'cats.syntax.all.*' }])
    assert.deepEqual(r.resolveAll('org.scalatest.funsuite.AnyFunSuite', from), [{ kind: 'external', ecosystem: 'maven', name: 'org.scalatest.funsuite.AnyFunSuite' }])
    assert.deepEqual(r.resolveAll('org.unused.Thing', from), [{ kind: 'unresolved', reason: 'not-found' }])
    assert.deepEqual(r.resolveAll('com.example.mini.missing.Thing', from), [{ kind: 'unresolved', reason: 'not-found' }])
  })
})
