import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ChangeScopeUsageError,
  changesFromPaths,
  checkChangeScope,
  parseChangePlan,
  parseGitNameStatus,
  parseUnifiedDiff,
  planEntryMatches
} from './change-scope.js'
import type { Graph } from './types.js'

const span = { start: { line: 1, col: 1 }, end: { line: 1, col: 1 } }

/** Import chain: entry -> app -> util -> core, plus side -> core. */
function chainGraph(): Graph {
  const file = (path: string) => ({
    id: 'file:' + path,
    kind: 'file' as const,
    path,
    label: path.split('/').pop() as string,
    language: 'typescript',
    lineCount: 1,
    parse: { status: 'parsed' as const }
  })
  const edge = (from: string, to: string) => ({
    source: 'file:' + from,
    type: 'imports' as const,
    target: 'file:' + to,
    provenance: 'EXTRACTED' as const,
    span,
    specifier: to
  })
  return {
    nodes: ['src/core.ts', 'src/util.ts', 'src/app.ts', 'src/entry.ts', 'src/side.ts', 'docs/readme.md'].map(file),
    edges: [
      edge('src/util.ts', 'src/core.ts'),
      edge('src/app.ts', 'src/util.ts'),
      edge('src/entry.ts', 'src/app.ts'),
      edge('src/side.ts', 'src/core.ts')
    ]
  } as unknown as Graph
}

test('parseChangePlan reads lines, comments and JSON forms', () => {
  assert.deepEqual(parseChangePlan('# plan\n./src/b.ts\n\nsrc/a.ts\nsrc/a.ts\nlib/\n'), ['lib', 'src/a.ts', 'src/b.ts'])
  assert.deepEqual(parseChangePlan('["src/b.ts","src/a.ts"]'), ['src/a.ts', 'src/b.ts'])
  assert.deepEqual(parseChangePlan('{"plan":["x/**"]}'), ['x/**'])
  assert.throws(() => parseChangePlan('{"plan":3}'), ChangeScopeUsageError)
  assert.throws(() => parseChangePlan('[1]'), ChangeScopeUsageError)
  assert.throws(() => parseChangePlan('../outside.ts'), ChangeScopeUsageError)
  assert.throws(() => parseChangePlan('!src/a.ts'), ChangeScopeUsageError)
})

test('plan entries are anchored at the repo root and cover directories and globs', () => {
  assert.equal(planEntryMatches('src/a.ts', 'src/a.ts'), true)
  assert.equal(planEntryMatches('a.ts', 'src/a.ts'), false)
  assert.equal(planEntryMatches('src', 'src/deep/a.ts'), true)
  assert.equal(planEntryMatches('src/**', 'src/deep/a.ts'), true)
  assert.equal(planEntryMatches('src/*.ts', 'src/deep/a.ts'), false)
  assert.equal(planEntryMatches('src/*.ts', 'src/a.ts'), true)
  assert.equal(planEntryMatches('src/a.t?', 'src/a.ts'), true)
  assert.equal(planEntryMatches('src', 'srcs/a.ts'), false)
})

const GIT_DIFF = [
  'diff --git a/src/mod.ts b/src/mod.ts',
  'index 111..222 100644',
  '--- a/src/mod.ts',
  '+++ b/src/mod.ts',
  '@@ -1,2 +1,2 @@',
  ' keep',
  '--- looks like a header but is a removed line',
  '+++ looks like a header but is an added line',
  'diff --git a/src/new.ts b/src/new.ts',
  'new file mode 100644',
  '--- /dev/null',
  '+++ b/src/new.ts',
  '@@ -0,0 +1 @@',
  '+export const x = 1',
  'diff --git a/src/gone.ts b/src/gone.ts',
  'deleted file mode 100644',
  '--- a/src/gone.ts',
  '+++ /dev/null',
  '@@ -1 +0,0 @@',
  '-old',
  'diff --git a/src/old name.ts b/src/new name.ts',
  'similarity index 90%',
  'rename from src/old name.ts',
  'rename to src/new name.ts',
  'diff --git a/pure-rename.ts b/moved/pure-rename.ts',
  'similarity index 100%',
  'rename from pure-rename.ts',
  'rename to moved/pure-rename.ts',
  'diff --git a/bin/tool.sh b/bin/tool.sh',
  'old mode 100644',
  'new mode 100755',
  'diff --git "a/caf\\303\\251.ts" "b/caf\\303\\251.ts"',
  'index 1..2 100644',
  '--- "a/caf\\303\\251.ts"',
  '+++ "b/caf\\303\\251.ts"',
  '@@ -1 +1 @@',
  '-a',
  '+b',
  'diff --git a/img.png b/img.png',
  'new file mode 100644',
  'Binary files /dev/null and b/img.png differ',
  ''
].join('\n')

test('parseUnifiedDiff handles git diffs: add, delete, rename, mode, binary, quoted paths', () => {
  assert.deepEqual(parseUnifiedDiff(GIT_DIFF), [
    { path: 'bin/tool.sh', status: 'modified' },
    { path: 'café.ts', status: 'modified' },
    { path: 'img.png', status: 'added' },
    { path: 'moved/pure-rename.ts', status: 'renamed', oldPath: 'pure-rename.ts' },
    { path: 'src/gone.ts', status: 'deleted' },
    { path: 'src/mod.ts', status: 'modified' },
    { path: 'src/new name.ts', status: 'renamed', oldPath: 'src/old name.ts' },
    { path: 'src/new.ts', status: 'added' }
  ])
})

test('parseUnifiedDiff handles plain diffs with timestamps and a/ b/ prefixes', () => {
  const plain = [
    '--- a/lib/x.ts\t2026-01-01 10:00:00',
    '+++ b/lib/x.ts\t2026-01-02 10:00:00',
    '@@ -1 +1 @@',
    '-a',
    '+b',
    '--- lib/old.ts',
    '+++ lib/renamed.ts',
    '@@ -1 +1 @@',
    '-a',
    '+b'
  ].join('\n')
  assert.deepEqual(parseUnifiedDiff(plain), [
    { path: 'lib/renamed.ts', status: 'renamed', oldPath: 'lib/old.ts' },
    { path: 'lib/x.ts', status: 'modified' }
  ])
  assert.deepEqual(parseUnifiedDiff(''), [])
})

test('parseGitNameStatus handles NUL separated renames, copies, deletes', () => {
  const text = ['M', 'a.ts', 'D', 'b.ts', 'A', 'c.ts', 'R087', 'd.ts', 'e.ts', 'C100', 'f.ts', 'g.ts', 'T', 'h.ts', ''].join('\0')
  assert.deepEqual(parseGitNameStatus(text), [
    { path: 'a.ts', status: 'modified' },
    { path: 'b.ts', status: 'deleted' },
    { path: 'c.ts', status: 'added' },
    { path: 'e.ts', status: 'renamed', oldPath: 'd.ts' },
    { path: 'g.ts', status: 'added' },
    { path: 'h.ts', status: 'modified' }
  ])
  assert.deepEqual(parseGitNameStatus(''), [])
})

test('checkChangeScope lists out-of-plan changes with impact radius and untouched plan entries', () => {
  const graph = chainGraph()
  const result = checkChangeScope(
    graph,
    ['src/core.ts', 'src/ghost.ts', 'docs/**'],
    changesFromPaths(['src/util.ts', 'src/core.ts', 'src/brand-new.ts'])
  )
  assert.equal(result.changedFiles, 3)
  assert.deepEqual(result.inPlan.map(change => change.path), ['src/core.ts'])
  assert.deepEqual(result.outOfPlan.map(change => change.path), ['src/brand-new.ts', 'src/util.ts'])
  assert.deepEqual(result.untouchedPlan, ['docs/**', 'src/ghost.ts'])
  const [added, util] = result.outOfPlan
  assert.equal(added?.impact.inGraph, false)
  assert.equal(added?.impact.direct.count, 0)
  assert.equal(util?.impact.inGraph, true)
  assert.deepEqual(util?.impact.direct, { count: 1, top: ['src/app.ts'] })
  assert.deepEqual(util?.impact.transitive, { count: 1, top: ['src/entry.ts'] })
})

test('impact radius respects depth and top, and ignores other changed files', () => {
  const graph = chainGraph()
  const changes = changesFromPaths(['src/core.ts', 'src/app.ts'])
  const shallow = checkChangeScope(graph, [], changes, { depth: 1, top: 1 })
  const core = shallow.outOfPlan.find(change => change.path === 'src/core.ts')
  assert.deepEqual(core?.impact.direct, { count: 2, top: ['src/side.ts'] })
  assert.equal(core?.impact.transitive.count, 0)
  const deep = checkChangeScope(graph, [], changes, { depth: 5 })
  const coreDeep = deep.outOfPlan.find(change => change.path === 'src/core.ts')
  // src/app.ts is itself changed, so it is not counted as a dependent of core.
  assert.deepEqual(coreDeep?.impact.direct.top, ['src/side.ts', 'src/util.ts'])
  assert.deepEqual(coreDeep?.impact.transitive.top, ['src/entry.ts'])
  assert.throws(() => checkChangeScope(graph, [], changes, { depth: 0 }), ChangeScopeUsageError)
  assert.throws(() => checkChangeScope(graph, [], changes, { top: 1000 }), ChangeScopeUsageError)
})

test('renames need both paths in plan; deletes use the graph that still has the file', () => {
  const graph = chainGraph()
  const rename = [{ path: 'src/moved.ts', status: 'renamed' as const, oldPath: 'src/util.ts' }]
  const half = checkChangeScope(graph, ['src/moved.ts'], rename)
  assert.equal(half.outOfPlan.length, 1)
  assert.equal(half.outOfPlan[0]?.impact.direct.top[0], 'src/app.ts')
  assert.deepEqual(half.untouchedPlan, [])
  const full = checkChangeScope(graph, ['src/moved.ts', 'src/util.ts'], rename)
  assert.equal(full.outOfPlan.length, 0)
  assert.equal(full.inPlan.length, 1)
  const deleted = checkChangeScope(graph, [], [{ path: 'src/core.ts', status: 'deleted' }])
  assert.equal(deleted.outOfPlan[0]?.impact.direct.count, 2)
})

test('results are deterministic regardless of input order', () => {
  const graph = chainGraph()
  const forward = checkChangeScope(graph, ['b/**', 'a/**'], changesFromPaths(['src/util.ts', 'src/core.ts', 'src/app.ts']))
  const backward = checkChangeScope(graph, ['a/**', 'b/**'], changesFromPaths(['src/app.ts', 'src/core.ts', 'src/util.ts']))
  assert.equal(JSON.stringify(forward), JSON.stringify(backward))
})

/** Same nodes as chainGraph, minus the listed paths (and edges touching them). */
function withoutFiles(graph: Graph, removed: string[]): Graph {
  const ids = new Set(removed.map(path => 'file:' + path))
  return {
    ...graph,
    nodes: graph.nodes.filter(node => !ids.has(node.id)),
    edges: graph.edges.filter(edge => !ids.has(edge.source) && !ids.has(edge.target))
  } as Graph
}

test('a deleted file gets its radius from the base graph, and none without it', () => {
  const base = chainGraph()
  const head = withoutFiles(base, ['src/core.ts'])
  const deleted = [{ path: 'src/core.ts', status: 'deleted' as const }]
  const without = checkChangeScope(head, [], deleted)
  assert.equal(without.outOfPlan[0]?.impact.inGraph, false)
  assert.equal(without.outOfPlan[0]?.impact.radiusFrom, 'head')
  assert.equal(without.outOfPlan[0]?.impact.direct.count, 0)
  const withBase = checkChangeScope(head, [], deleted, { baseGraph: base })
  const impact = withBase.outOfPlan[0]?.impact
  assert.equal(impact?.inGraph, true)
  assert.equal(impact?.radiusFrom, 'base')
  assert.deepEqual(impact?.direct, { count: 2, top: ['src/side.ts', 'src/util.ts'] })
  assert.deepEqual(impact?.transitive, { count: 2, top: ['src/app.ts', 'src/entry.ts'] })
  // Without a base graph, output differs only by the new radiusFrom field.
  const plain = checkChangeScope(base, [], changesFromPaths(['src/util.ts']))
  assert.equal(plain.outOfPlan[0]?.impact.radiusFrom, 'head')
})

test('a rename uses the head graph for the new path and the base graph for the old path', () => {
  const base = chainGraph()
  const head = withoutFiles(base, ['src/util.ts'])
  const headWithNew = {
    ...head,
    nodes: [...head.nodes, { id: 'file:src/moved.ts', kind: 'file', path: 'src/moved.ts', label: 'moved.ts', language: 'typescript', lineCount: 1, parse: { status: 'parsed' } }]
  } as Graph
  const rename = [{ path: 'src/moved.ts', status: 'renamed' as const, oldPath: 'src/util.ts' }]
  const noBase = checkChangeScope(headWithNew, [], rename)
  assert.equal(noBase.outOfPlan[0]?.impact.radiusFrom, 'head')
  assert.equal(noBase.outOfPlan[0]?.impact.direct.count, 0)
  const withBase = checkChangeScope(headWithNew, [], rename, { baseGraph: base })
  assert.equal(withBase.outOfPlan[0]?.impact.radiusFrom, 'head+base')
  assert.deepEqual(withBase.outOfPlan[0]?.impact.direct, { count: 1, top: ['src/app.ts'] })
  assert.deepEqual(withBase.outOfPlan[0]?.impact.transitive, { count: 1, top: ['src/entry.ts'] })
  // A base graph never overrides a path the head graph has.
  const modified = checkChangeScope(base, [], changesFromPaths(['src/core.ts']), { baseGraph: withoutFiles(base, ['src/util.ts']) })
  assert.equal(modified.outOfPlan[0]?.impact.radiusFrom, 'head')
  assert.equal(modified.outOfPlan[0]?.impact.direct.count, 2)
})
