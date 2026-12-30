import assert from 'node:assert/strict'
import test from 'node:test'
import type { Graph, ScanOutput } from '@atlasmith/engine'
import { GraphSession } from './graph-session.js'
import { healthScore, summarizeHealth, type LocalHealthSummary } from './health-summary.js'
import { HealthStatusBar, statusBarModel } from './status-bar.js'
import { createExtensionContext, createVsCodeMock, Uri } from './test-support/vscode-mock.js'
import type { Scanner } from './workspace-scan.js'

const root = '/repo/demo'

function health(overrides: Partial<LocalHealthSummary> = {}): LocalHealthSummary {
  return {
    root,
    scannedAt: '2026-12-28T12:00:00.000Z',
    files: 42,
    edges: 77,
    ruleBreaks: 0,
    cycles: 0,
    score: 100,
    qualityScore: null,
    ruleBreakItems: [],
    cycleItems: [],
    ...overrides
  }
}

test('health score is deterministic and clamped to 0–100', () => {
  assert.equal(healthScore(0, 0), 100)
  assert.equal(healthScore(2, 1), 87)
  assert.equal(healthScore(1, 0), 95)
  assert.equal(healthScore(30, 10), 0)
})

test('summarizeHealth counts files, links, rule breaks and cycles from the scan graph', () => {
  const file = (path: string) => ({ id: 'file:' + path, kind: 'file', path, label: path, language: 'typescript', lineCount: 1, parse: { status: 'parsed' } })
  const edge = (a: string, b: string) => ({ source: 'file:' + a, target: 'file:' + b, type: 'imports', provenance: 'EXTRACTED', specifier: './x', span: { start: { line: 1, col: 1 }, end: { line: 1, col: 9 } } })
  const graph = {
    schemaVersion: 'graph.v1',
    summary: { nodes: 3, edges: 3, files: 3 },
    nodes: [file('a.ts'), file('b.ts'), file('c.ts')],
    edges: [edge('a.ts', 'b.ts'), edge('b.ts', 'c.ts'), edge('c.ts', 'a.ts')],
    architecture: {
      config: 'atlasmith.yml', modules: [], unassigned: [],
      findings: [
        { from: 'ui', to: 'data', edgeKind: 'imports', file: 'a.ts', line: 1, rule: 'deny-list', provenance: 'EXTRACTED' },
        { from: 'ui', to: 'data', edgeKind: 'imports', file: 'a.ts', line: 1, rule: 'deny-list', provenance: 'EXTRACTED' }
      ],
      summary: { violations: 2, unassignedFiles: 0 }
    }
  }
  const summary = summarizeHealth(graph, root, new Date('2026-12-28T12:00:00Z'))
  assert.equal(summary.files, 3)
  assert.equal(summary.edges, 3)
  assert.equal(summary.ruleBreaks, 1)
  assert.equal(summary.cycles, 1)
  assert.deepEqual(summary.cycleItems, [['a.ts', 'b.ts', 'c.ts']])
  assert.equal(summary.score, 92)
})

test('clean scans show the score; findings show break and cycle counts', () => {
  const clean = statusBarModel('ready', health())
  assert.equal(clean.text, '$(pulse) Atlasmith: 100/100')
  const issues = statusBarModel('ready', health({ ruleBreaks: 2, cycles: 1, score: 87 }))
  assert.equal(issues.text, '$(warning) Atlasmith: 2 breaks · 1 cycle')
  assert.equal(statusBarModel('ready', health({ ruleBreaks: 1, score: 95 })).text, '$(warning) Atlasmith: 1 break')
  assert.equal(statusBarModel('ready', health({ cycles: 2, score: 94 })).text, '$(warning) Atlasmith: 2 cycles')
})

test('tooltip lists files, links, rule breaks, cycles and score', () => {
  const tip = statusBarModel('ready', health({ files: 42, edges: 77, ruleBreaks: 2, cycles: 1, score: 87 })).tooltip
  for (const line of ['Files: 42', 'Links: 77', 'Rule breaks: 2', 'Cycles: 1', 'Score: 87/100']) assert.ok(tip.includes(line), line)
  assert.match(tip, /demo/)
})

test('idle, scanning and failed states have clear labels', () => {
  assert.equal(statusBarModel('idle', null).text, '$(pulse) Atlasmith')
  assert.match(statusBarModel('scanning', null).text, /scanning/)
  assert.match(statusBarModel('error', null).text, /scan failed/)
  assert.equal(statusBarModel('error', health()).text, '$(pulse) Atlasmith: 100/100')
})

test('status bar item is visible, bound to the project graph command, and hides on dispose', () => {
  const vs = createVsCodeMock()
  const bar = new HealthStatusBar(vs as unknown as typeof import('vscode'))
  const item = vs._statusBarItems[0]!
  assert.equal(vs._statusBarItems.length, 1)
  assert.equal(item.visible, true)
  assert.equal(item.command, 'atlasmith.showProjectGraph')
  assert.equal(item.text, '$(pulse) Atlasmith')
  bar.scanning()
  assert.match(item.text, /scanning/)
  bar.updated(health({ ruleBreaks: 2, cycles: 1, score: 87 }))
  assert.equal(item.text, '$(warning) Atlasmith: 2 breaks · 1 cycle')
  bar.cleared()
  assert.equal(item.text, '$(pulse) Atlasmith')
  bar.dispose()
  bar.dispose()
  assert.equal(item.disposed, true)
  assert.equal(item.visible, false)
})

function file(path: string) {
  return { id: 'file:' + path, kind: 'file', path, label: path, language: 'typescript', lineCount: 20, parse: { status: 'parsed' } }
}
function edge(a: string, b: string) {
  return { source: 'file:' + a, target: 'file:' + b, type: 'imports', provenance: 'EXTRACTED', specifier: './d', span: { start: { line: 3, col: 1 }, end: { line: 3, col: 30 } } }
}
function graph(cyclic: boolean, breaks: number): Graph {
  return {
    schemaVersion: 'graph.v1',
    summary: { nodes: 3, edges: cyclic ? 3 : 1, files: 3 },
    coverage: {
      files: { discovered: 3, parsed: 3, partial: 0, failed: 0, skipped: 0, ignored: 0 },
      byLanguage: [], skipped: [], failed: [], ignored: [], unresolved: [],
      accounting: { discovered: 3, accounted: 3 }
    },
    nodes: [file('src/a.ts'), file('src/b.ts'), file('src/c.ts')],
    edges: [edge('src/a.ts', 'src/b.ts'), ...(cyclic ? [edge('src/b.ts', 'src/c.ts'), edge('src/c.ts', 'src/a.ts')] : [])],
    architecture: {
      config: 'atlasmith.yml', modules: [], unassigned: [],
      findings: Array.from({ length: breaks }, (_, i) => ({ from: 'ui', to: 'data', edgeKind: 'imports', file: 'src/a.ts', line: 3 + i, rule: 'deny-list', provenance: 'EXTRACTED' })),
      summary: { violations: breaks, unassignedFiles: 0 }
    }
  } as unknown as Graph
}
function output(g: Graph): ScanOutput {
  return { graph: g, graphJson: JSON.stringify(g), graphPath: root + '/graph.json', run: {} as ScanOutput['run'], fileSummaries: {}, strictFailures: [], summary: 'ok', elapsedMs: 1, root }
}

test('session drives the status bar through scan, failure, workspace removal and dispose', async () => {
  const vs = createVsCodeMock({ folders: [{ uri: Uri.file(root), name: 'demo', index: 0 }], activeFile: root + '/src/a.ts' })
  const api = vs as unknown as typeof import('vscode')
  const bar = new HealthStatusBar(api)
  const item = vs._statusBarItems[0]!
  let scan: () => Promise<ScanOutput> = async () => output(graph(true, 2))
  const scanner: Scanner = {
    scan: () => scan(),
    fileInGraph: (_g, path) => ({ found: true, path }),
    toGraphPayload: (g) => g as unknown as ReturnType<Scanner['toGraphPayload']>
  }
  const session = new GraphSession({
    vscode: api,
    context: createExtensionContext(vs) as unknown as import('vscode').ExtensionContext,
    consent: { get: () => 'granted', set: () => {} },
    scanner,
    statusBar: bar
  })
  api.workspace.onDidChangeWorkspaceFolders((event) => session.workspaceFoldersChanged(event))
  await session.show('project')
  assert.equal(item.text, '$(warning) Atlasmith: 2 breaks · 1 cycle')
  assert.equal(session.latestHealth()?.score, 87)

  let sawScanning = false
  scan = async () => {
    sawScanning = /scanning/.test(item.text)
    return output(graph(false, 0))
  }
  session.invalidate()
  await session.refresh()
  assert.equal(sawScanning, true)
  assert.equal(item.text, '$(pulse) Atlasmith: 100/100')

  scan = async () => { throw new Error('boom') }
  session.invalidate()
  await session.refresh()
  assert.equal(item.text, '$(pulse) Atlasmith: 100/100')
  assert.match(String(item.tooltip), /could not finish/)

  vs._changeFolders([])
  assert.equal(item.text, '$(pulse) Atlasmith')
  assert.equal(session.latestHealth(), null)

  session.dispose()
  assert.equal(item.text, '$(pulse) Atlasmith')
})

test('status bar resets when folder changes select another workspace and shows its new cycle count', async () => {
  const first = { uri: Uri.file(root), name: 'demo', index: 0 }
  const second = { uri: Uri.file('/repo/second'), name: 'second', index: 1 }
  const vs = createVsCodeMock({ folders: [first] })
  const api = vs as unknown as typeof import('vscode')
  const bar = new HealthStatusBar(api)
  const item = vs._statusBarItems[0]!
  let cyclicSecond = false
  const session = new GraphSession({
    vscode: api,
    context: createExtensionContext(vs) as unknown as import('vscode').ExtensionContext,
    consent: { get: () => 'granted', set: () => {} },
    scanner: {
      scan: async ({ root: scanned }) => output(graph(scanned === root || cyclicSecond, 0)),
      fileInGraph: (_g, path) => ({ found: true, path }),
      toGraphPayload: (g) => g as unknown as ReturnType<Scanner['toGraphPayload']>
    },
    statusBar: bar
  })
  api.workspace.onDidChangeWorkspaceFolders((event) => session.workspaceFoldersChanged(event))
  await session.show('project')
  assert.equal(item.text, '$(warning) Atlasmith: 1 cycle')

  // Adding a folder after the current one leaves the selected workspace unchanged.
  vs._changeFolders([first, second])
  assert.equal(item.text, '$(warning) Atlasmith: 1 cycle')

  // Adding or moving another folder to the front changes the selected workspace.
  vs._changeFolders([{ ...second, index: 0 }, { ...first, index: 1 }])
  assert.equal(item.text, '$(pulse) Atlasmith')
  assert.equal(session.latestHealth(), null)
  await session.show('project')
  assert.equal(item.text, '$(pulse) Atlasmith: 100/100')
  assert.equal(session.latestHealth()?.root, '/repo/second')

  cyclicSecond = true
  vs._changeFolders([first])
  assert.equal(item.text, '$(pulse) Atlasmith')
  await session.show('project')
  assert.equal(item.text, '$(warning) Atlasmith: 1 cycle')

  vs._changeFolders([{ ...second, index: 0 }])
  assert.equal(item.text, '$(pulse) Atlasmith')
  await session.show('project')
  assert.equal(item.text, '$(warning) Atlasmith: 1 cycle')
  assert.match(String(item.tooltip), /second/)
  session.dispose()
  bar.dispose()
})
