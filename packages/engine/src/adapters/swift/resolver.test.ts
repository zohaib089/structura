import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { parseSwiftPackageManifest } from './manifest.js'
import { SwiftResolver } from './resolver.js'

const MANIFEST = `// swift-tools-version:5.9
import PackageDescription
// .target(name: "Commented")
let package = Package(
    name: "Mini",
    targets: [
        .target(name: "Core", dependencies: [.product(name: "Algorithms", package: "swift-algorithms")]),
        .target(name: "Net", dependencies: ["Core", .target(name: "Util"), .byName(name: "Misc")], path: "Sources/Networking", exclude: ["Skip"]),
        .executableTarget(name: "App", dependencies: ["Core"], sources: ["Main"]),
        .testTarget(name: "CoreTests", dependencies: ["Core"]),
        .binaryTarget(name: "Blob", path: "Blob.xcframework"),
    ]
)
`

describe('parseSwiftPackageManifest', () => {
  test('reads target kinds, paths, sources, excludes and dependencies', () => {
    const targets = parseSwiftPackageManifest(MANIFEST)
    assert.deepEqual(targets.map(target => [target.name, target.kind]), [
      ['Core', 'regular'],
      ['Net', 'regular'],
      ['App', 'executable'],
      ['CoreTests', 'test'],
      ['Blob', 'binary']
    ])
    assert.deepEqual(targets[0]?.dependencies, [{ kind: 'product', name: 'Algorithms', package: 'swift-algorithms' }])
    assert.deepEqual(targets[1]?.dependencies, [
      { kind: 'target', name: 'Core' },
      { kind: 'target', name: 'Util' },
      { kind: 'target', name: 'Misc' }
    ])
    assert.equal(targets[1]?.path, 'Sources/Networking')
    assert.deepEqual(targets[1]?.exclude, ['Skip'])
    assert.deepEqual(targets[2]?.sources, ['Main'])
  })

  test('ignores computed targets and malformed manifests', () => {
    assert.deepEqual(parseSwiftPackageManifest('let x = 1'), [])
    assert.deepEqual(parseSwiftPackageManifest('let package = Package(name: "A", targets: makeTargets())'), [])
    assert.deepEqual(parseSwiftPackageManifest('let package = Package(name: "A", targets: [.target(name: "A", dependencies: ['), [])
  })
})

const files = new Set([
  'Package.swift',
  'Sources/Core/Core.swift',
  'Sources/Core/Deep/More.swift',
  'Sources/Networking/Client.swift',
  'Sources/Networking/Skip/Old.swift',
  'Sources/App/Main/main.swift',
  'Sources/App/Other/Other.swift',
  'Tests/CoreTests/CoreTests.swift',
  'Extras/Sources/Widgets/Widget.swift',
  'Extras/Tests/WidgetsTests/WidgetTests.swift'
])

const resolver = SwiftResolver.create({
  files,
  ignoredPaths: ['Hidden'],
  manifests: new Map([['.', parseSwiftPackageManifest(MANIFEST.replace('.binaryTarget', '.target(name: "Gone", path: "Hidden/Gone"),\n        .binaryTarget'))]])
})

const paths = (outcomes: ReturnType<SwiftResolver['resolveAll']>): string[] =>
  outcomes.map(outcome => (outcome.kind === 'file' ? outcome.path : `${outcome.kind}`))

describe('SwiftResolver', () => {
  test('maps a module to every file of its target folder, including nested folders', () => {
    assert.deepEqual(paths(resolver.resolveAll('Core', 'Sources/App/Main/main.swift')), [
      'Sources/Core/Core.swift',
      'Sources/Core/Deep/More.swift'
    ])
    assert.deepEqual(paths(resolver.resolveAll('Core.Thing', 'Tests/CoreTests/CoreTests.swift')), [
      'Sources/Core/Core.swift',
      'Sources/Core/Deep/More.swift'
    ])
  })

  test('honours path, exclude and sources from the manifest', () => {
    assert.deepEqual(paths(resolver.resolveAll('Net', 'Sources/App/Main/main.swift')), ['Sources/Networking/Client.swift'])
    assert.deepEqual(paths(resolver.resolveAll('App', 'Tests/CoreTests/CoreTests.swift')), ['Sources/App/Main/main.swift'])
  })

  test('does not link a file to itself and falls back to the default layout without a manifest', () => {
    assert.deepEqual(paths(resolver.resolveAll('Core', 'Sources/Core/Core.swift')), ['Sources/Core/Deep/More.swift'])
    assert.deepEqual(paths(resolver.resolveAll('Widgets', 'Extras/Tests/WidgetsTests/WidgetTests.swift')), [
      'Extras/Sources/Widgets/Widget.swift'
    ])
  })

  test('marks product dependencies and system or unknown modules as external', () => {
    assert.deepEqual(resolver.resolveAll('Algorithms', 'Sources/Core/Core.swift'), [
      { kind: 'external', ecosystem: 'swiftpm', name: 'Algorithms' }
    ])
    assert.deepEqual(resolver.resolveAll('Foundation', 'Sources/Core/Core.swift'), [
      { kind: 'external', ecosystem: 'swift', name: 'Foundation' }
    ])
    assert.deepEqual(resolver.resolveAll('Blob', 'Sources/Core/Core.swift'), [
      { kind: 'external', ecosystem: 'swiftpm', name: 'Blob' }
    ])
  })

  test('reports ignored targets and bad specifiers', () => {
    assert.deepEqual(resolver.resolveAll('Gone', 'Sources/Core/Core.swift'), [{ kind: 'unresolved', reason: 'target-ignored' }])
    assert.deepEqual(resolver.resolveAll(null, 'a.swift'), [{ kind: 'unresolved', reason: 'non-literal-specifier' }])
    assert.deepEqual(resolver.resolveAll('1bad', 'a.swift'), [{ kind: 'unresolved', reason: 'not-found' }])
  })
})
