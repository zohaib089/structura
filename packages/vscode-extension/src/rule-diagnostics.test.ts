import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { Graph, GraphEdge, GraphNode, ScanOutput } from '@atlasmith/engine'
import { GraphSession } from './graph-session.js'
import {
  buildRuleDiagnostics,
  diagnosticLine,
  resolveDiagnosticPath,
  RuleDiagnostics,
  type DiagnosticScanData
} from './rule-diagnostics.js'
import { createExtensionContext, createVsCodeMock, DiagnosticSeverity, Uri } from './test-support/vscode-mock.js'
import type { Scanner } from './workspace-scan.js'

const root = '/repo/demo'
const folder = (path = root, index = 0) => ({ uri: Uri.file(path), name: path.split('/').at(-1)!, index })

function file(path: string): GraphNode {
  return {
    id: 'file:' + path,
    kind: 'file',
    path,
    label: path.split('/').at(-1)!,
    language: 'typescript',
    lineCount: 20,
    parse: { status: 'parsed' }
  }
}

function edge(from: string, to: string, line = 3): GraphEdge {
  return {
    source: 'file:' + from,
    target: 'file:' + to,
    type: 'imports',
    provenance: 'EXTRACTED',
    specifier: './dependency',
    span: { start: { line, col: 1 }, end: { line, col: 30 } }
  }
}

function violation(overrides: Record<string, unknown> = {}) {
  return {
    from: 'ui',
    to: 'data',
    edgeKind: 'imports',
    file: 'src/a.ts',
    line: 3,
    rule: 'deny-list',
    provenance: 'EXTRACTED',
    ...overrides
  }
}

function graph(findings: unknown[] = [], cyclic = false): Graph {
  return {
    schemaVersion: 'graph.v1',
    summary: { nodes: 3, edges: cyclic ? 3 : 1, files: 3 },
    coverage: {
      files: { discovered: 3, parsed: 3, partial: 0, failed: 0, skipped: 0, ignored: 0 },
      byLanguage: [], skipped: [], failed: [], ignored: [], unresolved: [],
      accounting: { discovered: 3, accounted: 3 }
    },
    nodes: [file('src/a.ts'), file('src/b.ts'), file('src/c.ts')],
    edges: [
      edge('src/a.ts', 'src/b.ts'),
      ...(cyclic ? [edge('src/b.ts', 'src/c.ts', 4), edge('src/c.ts', 'src/a.ts', 5)] : [])
    ],
    architecture: {
      config: 'atlasmith.yml',
      modules: [],
      unassigned: [],
      findings: findings as NonNullable<NonNullable<Graph['architecture']>['findings']>,
      summary: { violations: findings.length, unassignedFiles: 0 }
    }
  }
}

function convert(data: DiagnosticScanData, path = root) {
  const vs = createVsCodeMock()
  return buildRuleDiagnostics(
    vs as unknown as typeof import('vscode'),
    folder(path) as unknown as import('vscode').WorkspaceFolder,
    data
  )
}

test('architecture violations map rule, severity, target, and import range', () => {
  const result = convert({
    graph: graph([
      violation(),
      violation({ file: 'src/c.ts', line: 8, rule: 'custom-warning', severity: 'warning' }),
      violation({ file: 'src/c.ts', line: 9, rule: 'custom-critical', severity: 'critical' }),
      violation({ file: 'src/c.ts', line: 10, rule: 'deny-undeclared' }),
      violation({ file: 'src/c.ts', line: undefined, rule: 'allow-list', severity: 'medium' }),
      violation({ file: 'src/c.ts', line: 12, rule: 'custom-error', severity: 'error' })
    ])
  })
  assert.equal(result[0]!.uri.fsPath, root + '/src/a.ts')
  const first = result[0]!.diagnostics[0]!
  assert.equal(first.source, 'Atlasmith')
  assert.equal(first.code, 'deny-list')
  assert.equal(first.severity, DiagnosticSeverity.Error)
  assert.deepEqual(
    [first.range.start.line, first.range.start.character, first.range.end.line, first.range.end.character],
    [2, 0, 2, 29]
  )
  assert.match(first.message, /deny-list/)
  assert.match(first.message, /src\/b\.ts/)
  assert.match(first.message, /Remove or redirect/)

  const others = result[1]!.diagnostics
  assert.deepEqual(
    others.map((item) => [item.code, item.severity, item.range.start.line]),
    [
      ['custom-warning', DiagnosticSeverity.Warning, 7],
      ['custom-critical', DiagnosticSeverity.Error, 8],
      ['deny-undeclared', DiagnosticSeverity.Warning, 9],
      ['allow-list', DiagnosticSeverity.Warning, 0],
      ['custom-error', DiagnosticSeverity.Error, 11]
    ]
  )
})

test('line conversion clamps missing and invalid lines', () => {
  assert.equal(diagnosticLine(1), 0)
  assert.equal(diagnosticLine(7), 6)
  for (const value of [undefined, null, 0, -4, NaN, Infinity, '3']) {
    assert.equal(diagnosticLine(value), 0)
  }
})

test('duplicate violations collapse while distinct violations remain', () => {
  const result = convert({
    graph: graph([
      violation({ severity: 'warning' }),
      violation({ file: root + '/src/a.ts', severity: 'error' }),
      violation({ to: 'billing' }),
      violation({ line: 4 })
    ])
  })
  assert.equal(result.length, 1)
  assert.equal(result[0]!.diagnostics.length, 3)
  assert.equal(result[0]!.diagnostics[0]!.severity, DiagnosticSeverity.Error)
})

test('import cycles become one warning showing the directed cycle', () => {
  const g = graph([], true)
  g.edges.push(edge('src/a.ts', 'src/b.ts', 6))
  const result = convert({
    graph: g,
    report: {
      findings: [{
        section: 'badPractices',
        severity: 'medium',
        file: 'src/b.ts',
        rule: 'graph/import-cycle',
        message: 'Import cycle: src/b.ts → src/c.ts → src/a.ts → src/b.ts',
        provenance: 'INFERRED'
      }]
    }
  })
  assert.equal(result.length, 1)
  assert.equal(result[0]!.uri.fsPath, root + '/src/a.ts')
  assert.equal(result[0]!.diagnostics.length, 1)
  const diagnostic = result[0]!.diagnostics[0]!
  assert.equal(diagnostic.code, 'cycle')
  assert.equal(diagnostic.source, 'Atlasmith')
  assert.equal(diagnostic.severity, DiagnosticSeverity.Warning)
  assert.equal(diagnostic.range.start.line, 2)
  assert.match(diagnostic.message, /src\/a\.ts → src\/b\.ts → src\/c\.ts → src\/a\.ts/)
  assert.match(diagnostic.message, /Remove one/)
})

test('acyclic graphs and structural edges do not produce cycle warnings', () => {
  assert.deepEqual(convert({ graph: graph() }), [])
  const g = graph()
  g.edges = [
    { source: 'file:src/a.ts', type: 'contains', target: 'file:src/b.ts', provenance: 'EXTRACTED' },
    { source: 'file:src/b.ts', type: 'contains', target: 'file:src/a.ts', provenance: 'EXTRACTED' }
  ]
  assert.deepEqual(convert({ graph: g }), [])
  g.edges = [edge('src/a.ts', 'src/a.ts', 2)]
  const self = convert({ graph: g })
  assert.equal(self[0]!.diagnostics[0]!.code, 'cycle')
  assert.match(self[0]!.diagnostics[0]!.message, /src\/a\.ts → src\/a\.ts/)
})

test('reports contribute architecture findings and cycles without unrelated noise', () => {
  const cycle = {
    section: 'badPractices',
    severity: 'high',
    file: 'src/a.ts',
    line: 6,
    rule: 'graph/import-cycle',
    message: 'Import cycle: src/a.ts → src/b.ts → src/a.ts'
  }
  const result = convert({
    graph: graph([violation()]),
    report: {
      findings: [
        { section: 'architecture', file: 'src/a.ts', line: 3, rule: 'deny-list', severity: 'high', message: 'Duplicate' },
        { section: 'architecture', file: 'src/b.ts', rule: 'boundary', severity: 'critical', message: 'Forbidden import.' },
        { section: 'architecture', file: 'src/c.ts', line: 2, rule: 'layering', severity: 'medium', message: 'Wrong layer.' },
        cycle,
        { ...cycle, file: 'src/b.ts', line: undefined, message: 'Import cycle: src/b.ts → src/a.ts → src/b.ts' },
        { section: 'violations', file: 'src/a.ts', rule: 'no-unused-vars', tool: 'eslint', severity: 'high', message: 'Unused' },
        { section: 'security', file: 'src/a.ts', rule: 'secret', severity: 'critical', message: 'Secret' },
        { section: 'badPractices', file: 'src/a.ts', rule: 'graph/large-file', severity: 'high', message: 'Large file' },
        { section: 'architecture', file: '../outside.ts', rule: 'deny-list', severity: 'high', message: 'Outside' }
      ]
    }
  })
  const all = result.flatMap((entry) => entry.diagnostics.map((diagnostic) => ({ file: entry.uri.fsPath, diagnostic })))
  assert.equal(all.length, 4)
  assert.deepEqual(
    all.map(({ diagnostic }) => [diagnostic.code, diagnostic.severity, diagnostic.range.start.line]),
    [
      ['deny-list', DiagnosticSeverity.Error, 2],
      ['cycle', DiagnosticSeverity.Warning, 5],
      ['boundary', DiagnosticSeverity.Error, 0],
      ['layering', DiagnosticSeverity.Warning, 1]
    ]
  )
  assert.ok(all.every(({ file }) => file.startsWith(root + '/')))
})

test('workspace paths resolve safely and reject traversal and outside paths', () => {
  assert.equal(resolveDiagnosticPath(root, 'src/a.ts'), 'src/a.ts')
  assert.equal(resolveDiagnosticPath(root, './src/a.ts'), 'src/a.ts')
  assert.equal(resolveDiagnosticPath(root, 'src\\a.ts'), 'src/a.ts')
  assert.equal(resolveDiagnosticPath(root, root + '/src/a.ts'), 'src/a.ts')
  assert.equal(resolveDiagnosticPath(root, 'src/..hidden.ts'), 'src/..hidden.ts')
  assert.equal(resolveDiagnosticPath('C:\\repo', 'C:\\repo\\src\\a.ts'), 'src/a.ts')
  assert.equal(resolveDiagnosticPath('C:\\repo', 'D:\\repo\\src\\a.ts'), undefined)

  const unsafe = [
    '', '   ', '.', root, '..', '../outside.ts', 'src/../../outside.ts',
    'src/../src/a.ts', '..\\outside.ts', '/etc/passwd', '/repo/demo-other/a.ts',
    'src/a.ts\0', 'src/\na.ts', 'C:\\outside.ts', 'C:outside.ts',
    'file:///repo/demo/src/a.ts', '\\\\server\\share\\a.ts', null, undefined, 42
  ]
  for (const value of unsafe) {
    assert.equal(resolveDiagnosticPath(root, value), undefined, String(value))
  }

  const result = convert({
    graph: graph(unsafe.map((file) => violation({ file }))),
    report: {
      findings: [{
        file: 'src/a.ts',
        rule: 'graph/import-cycle',
        message: 'Import cycle: src/a.ts → ../outside.ts → src/a.ts'
      }]
    }
  })
  assert.deepEqual(result, [])
})

test('symbolic links cannot attach diagnostics outside the workspace', () => {
  const temp = mkdtempSync(join(tmpdir(), 'atlasmith-diagnostics-'))
  try {
    const workspace = join(temp, 'workspace')
    const outside = join(temp, 'outside')
    mkdirSync(workspace)
    mkdirSync(outside)
    writeFileSync(join(workspace, 'inside.ts'), '')
    writeFileSync(join(outside, 'secret.ts'), '')
    symlinkSync(outside, join(workspace, 'escape'))
    symlinkSync(join(workspace, 'inside.ts'), join(workspace, 'alias.ts'))

    const result = convert({
      graph: {
        nodes: [],
        edges: [],
        architecture: {
          findings: [
            violation({ file: 'escape/secret.ts' }),
            violation({ file: 'alias.ts' })
          ]
        }
      }
    }, workspace)
    assert.deepEqual(result.map((entry) => entry.uri.fsPath), [join(workspace, 'alias.ts')])
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
})

function output(g: Graph): ScanOutput {
  return {
    graph: g,
    graphJson: JSON.stringify(g),
    graphPath: '/tmp/graph.json',
    run: {} as ScanOutput['run'],
    fileSummaries: {},
    strictFailures: [],
    summary: 'ok',
    elapsedMs: 1,
    root
  }
}

function setup() {
  const other = '/repo/other'
  const vs = createVsCodeMock({ folders: [folder(), folder(other, 1)], activeFile: root + '/src/a.ts' })
  const api = vs as unknown as typeof import('vscode')
  const context = createExtensionContext(vs)
  let scan: () => Promise<ScanOutput> = async () => output(graph([violation()], true))
  const scanner: Scanner = {
    scan: () => scan(),
    fileInGraph: (_graph, path) => ({ found: true, path }),
    toGraphPayload: (g) => ({
      schemaVersion: g.schemaVersion,
      summary: g.summary,
      coverage: g.coverage,
      nodes: g.nodes,
      edges: g.edges
    })
  }
  const diagnostics = new RuleDiagnostics(api)
  const session = new GraphSession({
    vscode: api,
    context: context as unknown as import('vscode').ExtensionContext,
    consent: { get: () => 'granted', set: () => {} },
    scanner,
    diagnostics
  })
  context.subscriptions.push(diagnostics, diagnostics.collection,
    api.workspace.onDidChangeWorkspaceFolders((event) => session.workspaceFoldersChanged(event)), session)
  const collection = vs._diagnosticCollections[0]!
  return {
    vs, context, session, diagnostics, collection, other,
    setScan(next: () => Promise<ScanOutput>) { scan = next }
  }
}

test('rescans replace diagnostics and a clean scan clears them', async () => {
  const h = setup()
  assert.equal(h.collection.name, 'atlasmith')
  await h.session.show('project')
  assert.equal(h.collection.entries.size, 1)
  assert.equal(h.collection.get(Uri.file(root + '/src/a.ts'))?.length, 2)

  await h.session.refresh()
  assert.equal(h.collection.get(Uri.file(root + '/src/a.ts'))?.length, 2)

  h.setScan(async () => output(graph([violation({ file: 'src/c.ts', line: 2 })])))
  h.session.invalidate()
  await h.session.refresh()
  assert.deepEqual([...h.collection.entries.keys()], [root + '/src/c.ts'])
  assert.equal(h.collection.get(Uri.file(root + '/src/c.ts'))?.length, 1)

  h.setScan(async () => output(graph()))
  await h.session.refresh()
  assert.equal(h.collection.entries.size, 0)
  h.session.dispose()
})

test('removing the scanned workspace clears diagnostics and discards an in-flight result', async () => {
  const h = setup()
  await h.session.show('project')
  assert.equal(h.collection.entries.size, 1)

  // Removing an unrelated workspace folder leaves the current diagnostics alone.
  h.vs._changeFolders([folder()])
  assert.equal(h.collection.entries.size, 1)

  let finish!: (value: ScanOutput) => void
  h.setScan(() => new Promise<ScanOutput>((resolve) => { finish = resolve }))
  const pending = h.session.refresh()
  h.vs._changeFolders([folder(h.other, 1)])
  assert.equal(h.collection.entries.size, 0)
  finish(output(graph([violation()], true)))
  await pending
  assert.equal(h.collection.entries.size, 0)
  assert.equal(h.session.getState().kind, 'empty-folder')
  h.session.dispose()
})

test('switching to another workspace clears previous diagnostics before scanning', async () => {
  const h = setup()
  await h.session.show('project')
  assert.equal(h.collection.entries.size, 1)

  let finish!: (value: ScanOutput) => void
  h.setScan(() => new Promise<ScanOutput>((resolve) => { finish = resolve }))
  h.vs._setActiveFile(h.other + '/src/a.ts')
  const pending = h.session.show('project')
  assert.equal(h.collection.entries.size, 0)
  await Promise.resolve()
  finish(output(graph([violation()])))
  await pending
  assert.deepEqual([...h.collection.entries.keys()], [h.other + '/src/a.ts'])
  h.session.dispose()
})

test('extension subscription disposal clears diagnostics and ignores late scans', async () => {
  const h = setup()
  await h.session.show('project')
  assert.equal(h.collection.entries.size, 1)

  let finish!: (value: ScanOutput) => void
  h.setScan(() => new Promise<ScanOutput>((resolve) => { finish = resolve }))
  const pending = h.session.refresh()
  for (const disposable of h.context.subscriptions) disposable.dispose()
  assert.equal(h.collection.entries.size, 0)
  assert.equal(h.collection.disposed, true)

  finish(output(graph([violation()])))
  await pending
  h.diagnostics.update(folder() as unknown as import('vscode').WorkspaceFolder, { graph: graph([violation()]) })
  assert.equal(h.collection.entries.size, 0)
  h.session.dispose()
})
