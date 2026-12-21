import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { CONFIG_FILE, fileId, readGraph, type ArchitectureFinding, type GraphEdge, type GraphNode } from '@atlasmith/engine'
import {
  architectureFindings,
  changeScopeCheck,
  fileDeps,
  impactLite,
  listModules,
  ENTRY_POINTS_MAX_LIMIT,
  entryPoints,
  isTestPath,
  McpToolError,
  PATH_BETWEEN_MAX_HOPS,
  PATH_BETWEEN_MAX_PATHS,
  pathBetween,
  PROJECT_HEALTH_MAX_LIMIT,
  projectHealth,
  symbolLookup,
  symbolMatchScore
} from './tools.js'

const here = dirname(fileURLToPath(import.meta.url))
const canaryPath = join(here, '../../../engine/schema-fixtures/v1.0.0.graph.json')
const canary = readGraph(readFileSync(canaryPath, 'utf8')).graph

function withArchitecture(findings: ArchitectureFinding[] | undefined): typeof canary {
  return {
    ...canary,
    architecture: {
      config: CONFIG_FILE,
      modules: [
        { name: 'app', paths: ['src/**'] },
        { name: 'vendor', paths: ['ext/**'] }
      ],
      unassigned: ['misc.ts'],
      ...(findings && findings.length > 0 ? { findings } : {}),
      summary: { violations: findings?.length ?? 0, unassignedFiles: 1 }
    },
    nodes: canary.nodes.map(node =>
      node.kind === 'file' && node.path === 'src/app.ts' ? { ...node, module: 'app' } : node
    )
  }
}

test('list_modules returns declared modules and counts', () => {
  const graph = withArchitecture(undefined)
  const result = listModules(graph)
  assert.equal(result.modules.length, 2)
  assert.equal(result.modules[0]?.name, 'app')
  assert.equal(result.modules[0]?.fileCount, 1)
  assert.deepEqual(result.unassigned, ['misc.ts'])
})

test('list_modules is empty without architecture section', () => {
  const result = listModules(canary)
  assert.deepEqual(result, { modules: [], unassigned: [] })
})

test('file_deps reports imports with provenance on canary', () => {
  const result = fileDeps(canary, 'src/app.ts')
  assert.equal(result.fileId, 'file:src/app.ts')
  assert.equal(result.imports.length, 1)
  assert.equal(result.imports[0]?.provenance, 'EXTRACTED')
  assert.equal(result.imports[0]?.peerId, 'ext:npm:left-pad')
  assert.equal(result.importers.length, 0)
})

test('file_deps rejects non-file refs', () => {
  assert.throws(() => fileDeps(canary, 'sym:src/app.ts#main'), McpToolError)
})

test('symbol_lookup finds main in canary', () => {
  const matches = symbolLookup(canary, 'main')
  assert.equal(matches.length, 1)
  assert.equal(matches[0]?.filePath, 'src/app.ts')
  assert.equal(matches[0]?.symbolKind, 'function')
})

test('architecture_findings returns findings or empty list', () => {
  assert.deepEqual(architectureFindings(canary), [])
  const finding = {
    from: 'app',
    to: 'vendor',
    edgeKind: 'imports' as const,
    file: 'src/app.ts',
    line: 1,
    rule: 'deny-list',
    provenance: 'EXTRACTED' as const
  }
  const graph = withArchitecture([finding])
  assert.deepEqual(architectureFindings(graph), [finding])
})

test('impact_lite walks reverse import chains among files', () => {
  const graph = {
    ...canary,
    nodes: [
      ...canary.nodes,
      {
        id: 'file:src/util.ts',
        kind: 'file' as const,
        path: 'src/util.ts',
        label: 'util.ts',
        language: 'typescript',
        lineCount: 1,
        parse: { status: 'parsed' as const }
      },
      {
        id: 'file:src/entry.ts',
        kind: 'file' as const,
        path: 'src/entry.ts',
        label: 'entry.ts',
        language: 'typescript',
        lineCount: 1,
        parse: { status: 'parsed' as const }
      }
    ],
    edges: [
      ...canary.edges,
      {
        source: 'file:src/app.ts',
        type: 'imports' as const,
        target: 'file:src/util.ts',
        provenance: 'EXTRACTED' as const,
        span: { start: { line: 1, col: 1 }, end: { line: 1, col: 1 } },
        specifier: './util'
      },
      {
        source: 'file:src/entry.ts',
        type: 'imports' as const,
        target: 'file:src/app.ts',
        provenance: 'EXTRACTED' as const,
        span: { start: { line: 1, col: 1 }, end: { line: 1, col: 1 } },
        specifier: './app'
      }
    ]
  }
  const result = impactLite(graph, 'src/util.ts', 3, 10)
  assert.deepEqual(
    result.dependents.map(item => ({ path: item.path, depth: item.depth })),
    [
      { path: 'src/app.ts', depth: 1 },
      { path: 'src/entry.ts', depth: 2 }
    ]
  )
})

test('impact_lite returns empty dependents when nothing imports the file', () => {
  const result = impactLite(canary, 'src/app.ts', 2, 10)
  assert.equal(result.truncated, false)
  assert.deepEqual(result.dependents, [])
})

test('change_scope_check flags out-of-plan changes from a diff or a file list', () => {
  const diff = [
    'diff --git a/src/app.ts b/src/app.ts',
    '--- a/src/app.ts',
    '+++ b/src/app.ts',
    '@@ -1 +1 @@',
    '-a',
    '+b',
    'diff --git a/src/other.ts b/src/other.ts',
    'new file mode 100644',
    '--- /dev/null',
    '+++ b/src/other.ts',
    '@@ -0,0 +1 @@',
    '+x',
    ''
  ].join('\n')
  const fromDiff = changeScopeCheck(canary, { plan: ['src/app.ts', 'src/missing.ts'], diff })
  assert.deepEqual(fromDiff.inPlan.map(change => change.path), ['src/app.ts'])
  assert.deepEqual(fromDiff.outOfPlan.map(change => [change.path, change.status, change.impact.inGraph]), [['src/other.ts', 'added', false]])
  assert.deepEqual(fromDiff.untouchedPlan, ['src/missing.ts'])
  const fromFiles = changeScopeCheck(canary, { plan: ['lib/**'], files: ['src/app.ts'], depth: 1, top: 2 })
  assert.equal(fromFiles.depthLimit, 1)
  assert.deepEqual(fromFiles.outOfPlan.map(change => change.path), ['src/app.ts'])
  assert.equal(fromFiles.outOfPlan[0]?.impact.inGraph, true)
})

test('change_scope_check rejects missing change sets and bad options', () => {
  assert.throws(() => changeScopeCheck(canary, { plan: ['src/**'] }), McpToolError)
  assert.throws(() => changeScopeCheck(canary, { plan: ['../x'], files: ['a.ts'] }), McpToolError)
  assert.throws(() => changeScopeCheck(canary, { plan: ['src/**'], files: ['a.ts'], depth: 99 }), McpToolError)
})

test('change_scope_check uses baseGraphPath for a file missing from the head graph', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mcp-base-'))
  try {
    const basePath = join(dir, 'base.graph.json')
    writeFileSync(basePath, JSON.stringify(canary))
    const head = { ...canary, nodes: canary.nodes.filter(node => !(node.kind === 'file' && node.path === 'src/app.ts')), edges: canary.edges.filter(edge => edge.source !== 'file:src/app.ts' && edge.target !== 'file:src/app.ts') }
    const diff = ['diff --git a/src/app.ts b/src/app.ts', 'deleted file mode 100644', '--- a/src/app.ts', '+++ /dev/null', '@@ -1 +0,0 @@', '-x', ''].join('\n')
    const without = changeScopeCheck(head, { plan: ['lib/**'], diff })
    assert.equal(without.outOfPlan[0]?.status, 'deleted')
    assert.equal(without.outOfPlan[0]?.impact.inGraph, false)
    assert.equal(without.outOfPlan[0]?.impact.radiusFrom, 'head')
    const withBase = changeScopeCheck(head, { plan: ['lib/**'], diff, baseGraphPath: basePath })
    assert.equal(withBase.outOfPlan[0]?.impact.inGraph, true)
    assert.equal(withBase.outOfPlan[0]?.impact.radiusFrom, 'base')
    assert.throws(() => changeScopeCheck(head, { plan: ['lib/**'], diff, baseGraphPath: join(dir, 'missing.json') }), McpToolError)
    const badPath = join(dir, 'bad.json')
    writeFileSync(badPath, '{not json')
    assert.throws(() => changeScopeCheck(head, { plan: ['lib/**'], diff, baseGraphPath: badPath }), McpToolError)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})


const SPAN = { start: { line: 1, col: 1 }, end: { line: 1, col: 1 } }

function fileNode(path: string, extra: Record<string, unknown> = {}) {
  return {
    id: 'file:' + path,
    kind: 'file' as const,
    path,
    label: path.split('/').at(-1) ?? path,
    language: 'typescript',
    lineCount: 1,
    parse: { status: 'parsed' as const },
    ...extra
  }
}

function importEdge(from: string, to: string) {
  return {
    source: 'file:' + from,
    type: 'imports' as const,
    target: 'file:' + to,
    provenance: 'EXTRACTED' as const,
    span: SPAN,
    specifier: './' + to
  }
}

function symbolNode(file: string, label: string) {
  return {
    id: 'sym:' + file + '#' + label,
    kind: 'symbol' as const,
    label,
    symbolKind: 'function' as const,
    exported: true,
    file: 'file:' + file,
    span: SPAN
  }
}

const symbolGraph = {
  ...canary,
  nodes: [
    ...canary.nodes,
    fileNode('src/user.ts'),
    fileNode('src/b/user.ts'),
    symbolNode('src/user.ts', 'getUser'),
    symbolNode('src/user.ts', 'getUserById'),
    symbolNode('src/b/user.ts', 'getUser'),
    symbolNode('src/user.ts', 'resetUserGate')
  ] as typeof canary.nodes
}

test('symbol_lookup keeps exact matching by default (string and options forms)', () => {
  assert.deepEqual(symbolLookup(symbolGraph, 'getUser').map(m => m.filePath), ['src/b/user.ts', 'src/user.ts'])
  const viaOptions = symbolLookup(symbolGraph, { name: 'getUser' }) as Array<{ filePath: string; score?: number }>
  assert.deepEqual(viaOptions.map(m => m.filePath), ['src/b/user.ts', 'src/user.ts'])
  assert.equal(viaOptions[0]?.score, undefined)
  assert.equal(symbolLookup(symbolGraph, 'getuser').length, 0)
})

test('symbol_lookup substring mode is case-insensitive and ranked deterministically', () => {
  const result = symbolLookup(symbolGraph, { name: 'user', match: 'substring' }) as Array<{ label: string; filePath: string }>
  assert.deepEqual(
    result.map(m => m.label + '@' + m.filePath),
    ['getUser@src/b/user.ts', 'getUser@src/user.ts', 'getUserById@src/user.ts', 'resetUserGate@src/user.ts']
  )
})

test('symbol_lookup fuzzy mode ranks exact, prefix, then subsequence matches', () => {
  const result = symbolLookup(symbolGraph, { name: 'gUsr', match: 'fuzzy' }) as Array<{ label: string; score?: number }>
  assert.deepEqual(result.map(m => m.label), ['getUser', 'getUser', 'getUserById'])
  const exactFirst = symbolLookup(symbolGraph, { name: 'getUser', match: 'fuzzy', limit: 3 }) as Array<{ label: string; score?: number }>
  assert.deepEqual(exactFirst.map(m => [m.label, m.score]), [['getUser', 0], ['getUser', 0], ['getUserById', 2]])
  assert.equal(symbolMatchScore('resetUserGate', 'rug', 'fuzzy') !== undefined, true)
  assert.equal(symbolMatchScore('main', 'xyz', 'fuzzy'), undefined)
})

test('symbol_lookup batch mode returns one entry per symbol and validates input', () => {
  const result = symbolLookup(symbolGraph, { symbols: ['getUser', 'main', 'missing'] }) as Array<{ query: string; matches: unknown[] }>
  assert.deepEqual(result.map(r => [r.query, r.matches.length]), [['getUser', 2], ['main', 1], ['missing', 0]])
  assert.throws(() => symbolLookup(symbolGraph, { name: 'a', symbols: ['b'] }), McpToolError)
  assert.throws(() => symbolLookup(symbolGraph, {}), McpToolError)
  assert.throws(() => symbolLookup(symbolGraph, { symbols: [] }), McpToolError)
  assert.throws(() => symbolLookup(symbolGraph, { name: 'a', match: 'regex' as never }), McpToolError)
})

test('isTestPath recognises test conventions across languages', () => {
  for (const path of [
    'tests/test_app.py', 'pkg/test_models.py', 'pkg/models_test.py', 'src/__tests__/a.ts', 'src/a.test.ts',
    'src/a.spec.tsx', 'cmd/server/main_test.go', 'src/test/java/com/x/AppTest.java', 'src/x/AppTests.java',
    'app/src/x/MainTest.kt', 'spec/models/user_spec.rb', 'lib/widget_test.dart', 'test/helper.js'
  ]) assert.equal(isTestPath(path), true, path)
  for (const path of ['src/app.ts', 'manage.py', 'cmd/server/main.go', 'src/main/java/com/x/App.java', 'src/contest.ts', 'lib/latest.dart']) {
    assert.equal(isTestPath(path), false, path)
  }
})

test('impact_lite tags isTest and sorts by distance then path', () => {
  const graph = {
    ...canary,
    nodes: [
      ...canary.nodes,
      fileNode('src/util.ts'),
      fileNode('src/z.ts'),
      fileNode('src/util.test.ts'),
      fileNode('pkg/util_test.go'),
      fileNode('tests/test_deep.py')
    ] as typeof canary.nodes,
    edges: [
      ...canary.edges,
      importEdge('src/z.ts', 'src/util.ts'),
      importEdge('src/util.test.ts', 'src/util.ts'),
      importEdge('pkg/util_test.go', 'src/util.ts'),
      importEdge('tests/test_deep.py', 'src/z.ts')
    ]
  }
  const result = impactLite(graph, 'src/util.ts', 3, 10)
  assert.deepEqual(
    result.dependents.map(item => [item.path, item.distance, item.isTest]),
    [
      ['pkg/util_test.go', 1, true],
      ['src/util.test.ts', 1, true],
      ['src/z.ts', 1, false],
      ['tests/test_deep.py', 2, true]
    ]
  )
})

function entryGraph() {
  const entry = (reason: string) => ({ entryCandidate: { reason, provenance: 'INFERRED' } })
  return {
    ...canary,
    nodes: [
      fileNode('manage.py', { language: 'python', ...entry('conventional-name') }),
      fileNode('pkg/__main__.py', { language: 'python', ...entry('python-name-main') }),
      fileNode('project/urls.py', { language: 'python' }),
      fileNode('app/views.py', { language: 'python' }),
      fileNode('app/models.py', { language: 'python' }),
      fileNode('examples/demo.py', { language: 'python', ...entry('python-name-main') })
    ] as typeof canary.nodes,
    edges: [
      importEdge('manage.py', 'project/urls.py'),
      importEdge('project/urls.py', 'app/views.py'),
      importEdge('app/views.py', 'app/models.py')
    ]
  }
}

test('entry_points ranks the hub first, reports the default entry and honours limit', () => {
  const graph = entryGraph()
  const all = entryPoints(graph)
  assert.equal(all.total, 3)
  assert.equal(all.entries[0]?.path, 'manage.py')
  assert.equal(all.entries[0]?.rank, 1)
  assert.equal(all.defaultEntry?.path, 'manage.py')
  assert.equal(all.truncated, false)
  const one = entryPoints(graph, 1)
  assert.equal(one.entries.length, 1)
  assert.equal(one.truncated, true)
  assert.equal(entryPoints(graph, 10_000).limit, ENTRY_POINTS_MAX_LIMIT)
  assert.throws(() => entryPoints(graph, 0), McpToolError)
  assert.deepEqual(entryPoints(graph), all)
})


function pbGraph() {
  const file = (path: string) => ({
    id: 'file:' + path, kind: 'file' as const, path, label: path, language: 'typescript', lineCount: 1, parse: { status: 'parsed' as const }
  })
  const span = { start: { line: 1, col: 1 }, end: { line: 1, col: 1 } }
  const edge = (a: string, b: string) => ({
    source: 'file:' + a, type: 'imports' as const, target: 'file:' + b, provenance: 'EXTRACTED' as const, span, specifier: b
  })
  const sym = (path: string, label: string) => ({
    id: 'sym:' + path + '#' + label, kind: 'symbol' as const, label, symbolKind: 'function' as const, exported: true, file: 'file:' + path, span
  })
  const paths = ['a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.ts', 'lonely.ts', 'x1.ts', 'x2.ts', 'x3.ts', 'x4.ts', 'x5.ts']
  return {
    ...canary,
    nodes: [...paths.map(file), sym('a.ts', 'start'), sym('e.ts', 'finish'), sym('d.ts', 'finish')] as typeof canary.nodes,
    edges: [
      // a -> c -> e and a -> b -> e are both 2 hops; a -> d direct; e -> x1 -> ... -> x5 is a long chain.
      edge('a.ts', 'c.ts'), edge('a.ts', 'b.ts'), edge('b.ts', 'e.ts'), edge('c.ts', 'e.ts'), edge('a.ts', 'd.ts'),
      edge('e.ts', 'x1.ts'), edge('x1.ts', 'x2.ts'), edge('x2.ts', 'x3.ts'), edge('x3.ts', 'x4.ts'), edge('x4.ts', 'x5.ts')
    ]
  }
}

test('path_between finds direct and multi-hop paths with lexicographic tie-breaking', () => {
  const g = pbGraph()
  const direct = pathBetween(g, 'a.ts', 'd.ts')
  assert.equal(direct.reachable, true)
  assert.equal(direct.shortestHops, 1)
  assert.deepEqual(direct.paths, [{ hops: 1, files: ['a.ts', 'd.ts'] }])
  const multi = pathBetween(g, 'a.ts', 'e.ts')
  assert.equal(multi.shortestHops, 2)
  assert.deepEqual(multi.paths.map(p => p.files), [['a.ts', 'b.ts', 'e.ts'], ['a.ts', 'c.ts', 'e.ts']])
  assert.deepEqual(pathBetween(g, 'a.ts', 'e.ts'), multi)
  const self = pathBetween(g, 'b.ts', 'b.ts')
  assert.deepEqual([self.reachable, self.shortestHops, self.paths], [true, 0, [{ hops: 0, files: ['b.ts'] }]])
})

test('path_between resolves symbol names to defining files', () => {
  const result = pathBetween(pbGraph(), 'start', 'finish')
  assert.deepEqual(result.fromFiles, ['a.ts'])
  assert.deepEqual(result.toFiles, ['d.ts', 'e.ts'])
  assert.equal(result.shortestHops, 1)
  assert.deepEqual(result.paths.map(p => p.files), [['a.ts', 'd.ts']])
  assert.throws(() => pathBetween(pbGraph(), 'nope', 'a.ts'), McpToolError)
})

test('path_between honours maxHops and maxPaths with caps and reports unreachable', () => {
  const g = pbGraph()
  const one = pathBetween(g, 'a.ts', 'e.ts', { maxPaths: 1 })
  assert.equal(one.paths.length, 1)
  assert.equal(one.truncated, true)
  const far = pathBetween(g, 'a.ts', 'x5.ts', { maxHops: 3 })
  assert.deepEqual([far.reachable, far.paths], [false, []])
  assert.equal(pathBetween(g, 'a.ts', 'x5.ts').shortestHops, 7)
  const clamped = pathBetween(g, 'a.ts', 'e.ts', { maxHops: 999, maxPaths: 999 })
  assert.deepEqual([clamped.maxHops, clamped.maxPaths], [PATH_BETWEEN_MAX_HOPS, PATH_BETWEEN_MAX_PATHS])
  const none = pathBetween(g, 'e.ts', 'a.ts')
  assert.deepEqual([none.reachable, none.paths, none.shortestHops], [false, [], undefined])
  assert.equal(pathBetween(g, 'lonely.ts', 'a.ts').reachable, false)
  assert.throws(() => pathBetween(g, 'a.ts', 'e.ts', { maxHops: 0 }), McpToolError)
})

function healthGraph(reverse: boolean): typeof canary {
  const file = (path: string): GraphNode => ({ id: fileId(path), kind: 'file', path, label: path, language: 'typescript', lineCount: 1, parse: { status: 'parsed' } })
  const imp = (a: string, b: string): GraphEdge => ({ source: fileId(a), target: fileId(b), type: 'imports', specifier: './x', provenance: 'EXTRACTED' }) as GraphEdge
  const nodes = [...canary.nodes, file('h/a.ts'), file('h/b.ts'), file('h/c.ts'), file('h/hub.ts')]
  const edges = [
    ...canary.edges,
    imp('h/a.ts', 'h/b.ts'),
    imp('h/b.ts', 'h/a.ts'),
    imp('h/a.ts', 'h/hub.ts'),
    imp('h/b.ts', 'h/hub.ts'),
    imp('h/c.ts', 'h/hub.ts')
  ]
  const findings: ArchitectureFinding[] = [
    { from: 'app', to: 'vendor', edgeKind: 'imports', file: 'src/z.ts', line: 2, rule: 'deny-list', provenance: 'EXTRACTED' },
    { from: 'app', to: 'vendor', edgeKind: 'imports', file: 'src/a.ts', line: 9, rule: 'undeclared', provenance: 'EXTRACTED' }
  ]
  const base = withArchitecture(reverse ? [...findings].reverse() : findings)
  return reverse ? { ...base, nodes: [...nodes].reverse(), edges: [...edges].reverse() } : { ...base, nodes, edges }
}

test('project_health summarizes hubs, cycles, drift, and counts deterministically', () => {
  const result = projectHealth(healthGraph(false))
  assert.equal(result.limit, 5)
  assert.equal(result.moduleCount, 2)
  assert.ok(result.fileCount >= 4)
  assert.equal(result.symbolCount, canary.nodes.filter(node => node.kind === 'symbol').length)
  assert.deepEqual(result.topHubs[0], { id: fileId('h/hub.ts'), path: 'h/hub.ts', importerCount: 3, outDegree: 0 })
  assert.ok(result.topCycles.some(cycle => cycle.includes('h/a.ts') && cycle.includes('h/b.ts')))
  assert.equal(result.cycleCount, result.topCycles.length)
  assert.deepEqual(result.findingCounts, { critical: 0, high: 1, medium: 1, low: 0, info: 0, total: 2, architectureDrift: 2 })
  assert.deepEqual(result.topDrift.map(finding => finding.file), ['src/a.ts', 'src/z.ts'])
  assert.deepEqual(projectHealth(healthGraph(true)), result)
})

test('project_health handles empty graphs and limit bounds', () => {
  const empty = projectHealth({ ...canary, nodes: [], edges: [], architecture: undefined })
  assert.deepEqual(
    [empty.fileCount, empty.symbolCount, empty.edgeCount, empty.moduleCount, empty.cycleCount, empty.findingCounts.total],
    [0, 0, 0, 0, 0, 0]
  )
  assert.deepEqual([empty.topHubs, empty.topCycles, empty.topDrift], [[], [], []])
  const one = projectHealth(healthGraph(false), 1)
  assert.deepEqual([one.limit, one.topHubs.length, one.topDrift.length], [1, 1, 1])
  assert.equal(projectHealth(healthGraph(false), 99).limit, PROJECT_HEALTH_MAX_LIMIT)
  assert.throws(() => projectHealth(canary, 0), McpToolError)
})
