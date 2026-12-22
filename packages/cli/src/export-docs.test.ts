import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { CLI_BIN, CONFIG_FILE, GRAPH_FILE, PRODUCT_NAME } from '@atlasmith/engine'
import {
  escapeMarkdownCell,
  escapeMermaidLabel,
  formatMarkdownCode,
  renderArchitectureDocs
} from './export-docs.js'
import { exitCodeFor, run } from './run.js'

function makeNormalGraph() {
  return {
    schemaVersion: '1.7.0',
    summary: { files: 6, symbols: 3, edges: 7 },
    coverage: { parsed: 6, failed: 0, skipped: 0 },
    nodes: [
      { id: 'file:src/index.ts', kind: 'file', path: 'src/index.ts', label: 'index.ts', language: 'typescript', lineCount: 40, parse: { status: 'ok' }, entryCandidate: { reason: 'index' } },
      { id: 'file:src/core/service.ts', kind: 'file', path: 'src/core/service.ts', label: 'service.ts', language: 'typescript', lineCount: 80, parse: { status: 'ok' }, module: 'core' },
      { id: 'file:src/core/util.ts', kind: 'file', path: 'src/core/util.ts', label: 'util.ts', language: 'typescript', lineCount: 30, parse: { status: 'ok' }, module: 'core' },
      { id: 'file:src/api/routes.ts', kind: 'file', path: 'src/api/routes.ts', label: 'routes.ts', language: 'typescript', lineCount: 55, parse: { status: 'ok' }, module: 'api' },
      { id: 'file:src/api/cycle-a.ts', kind: 'file', path: 'src/api/cycle-a.ts', label: 'cycle-a.ts', language: 'typescript', lineCount: 20, parse: { status: 'ok' }, module: 'api' },
      { id: 'file:scripts/worker.py', kind: 'file', path: 'scripts/worker.py', label: 'worker.py', language: 'python', lineCount: 25, parse: { status: 'ok' }, module: 'scripts' },
      { id: 'sym:1', kind: 'symbol', path: 'src/core/service.ts', name: 'runService', label: 'runService' },
      { id: 'sym:2', kind: 'symbol', path: 'src/core/util.ts', name: 'formatResult', label: 'formatResult' },
      { id: 'sym:3', kind: 'symbol', path: 'src/api/routes.ts', name: 'registerRoutes', label: 'registerRoutes' }
    ],
    edges: [
      { source: 'file:src/index.ts', target: 'file:src/api/routes.ts', type: 'imports' },
      { source: 'file:src/index.ts', target: 'file:src/core/service.ts', type: 'imports' },
      { source: 'file:src/api/routes.ts', target: 'file:src/core/service.ts', type: 'imports' },
      { source: 'file:src/api/routes.ts', target: 'file:src/core/util.ts', type: 'imports' },
      { source: 'file:src/core/service.ts', target: 'file:src/core/util.ts', type: 'imports' },
      { source: 'file:src/api/routes.ts', target: 'file:src/api/cycle-a.ts', type: 'imports' },
      { source: 'file:src/api/cycle-a.ts', target: 'file:src/api/routes.ts', type: 'imports' },
      { source: 'file:src/core/service.ts', target: 'sym:1', type: 'contains' }
    ],
    architecture: {
      config: CONFIG_FILE,
      defaultPolicy: 'deny-undeclared',
      modules: [
        { name: 'api', paths: ['src/api/**'], allow: ['core'] },
        { name: 'core', paths: ['src/core/**'], allow: [] }
      ],
      unassigned: ['src/index.ts'],
      findings: [
        { from: 'scripts', to: 'core', edgeKind: 'imports', file: 'scripts/worker.py', line: 12, rule: 'deny-undeclared', provenance: 'EXTRACTED' },
        { from: 'api', to: 'scripts', edgeKind: 'imports', file: 'src/api/routes.ts', line: 4, rule: 'allow-list', provenance: 'EXTRACTED' }
      ],
      summary: { violations: 2, unassignedFiles: 1 }
    }
  }
}

function makeReport() {
  return {
    score: 84,
    grade: 'B',
    findings: [
      { severity: 'low', rule: 'dead-file', file: 'scripts/worker.py', message: 'Unused helper script' },
      { severity: 'high', rule: 'cycle', files: ['src/api/routes.ts', 'src/api/cycle-a.ts'], message: 'Import loop between routes and cycle-a' }
    ]
  }
}

function createIo(cwd: string) {
  const out: string[] = []
  const err: string[] = []
  return {
    io: { cwd, stdout: (text: string) => out.push(text), stderr: (text: string) => err.push(text) },
    out,
    err
  }
}

async function exitCode(promise: Promise<number>): Promise<number> {
  try { return await promise } catch (error) { return exitCodeFor(error) }
}

test('renders complete architecture guide for a normal graph with report.json', () => {
  const md = renderArchitectureDocs(makeNormalGraph(), makeReport())
  assert.match(md, new RegExp(`^# ${PRODUCT_NAME} Architecture Guide`))
  assert.ok(md.includes(`(${CLI_BIN} export-docs)`))
  assert.ok(md.includes('| Files | 6 |'))
  assert.ok(md.includes('| Symbols | 3 |'))
  assert.ok(md.includes('| Dependency links | 7 |'))
  assert.ok(md.includes('| Import cycles | 1 |'))
  assert.ok(md.includes('| Architecture drift findings | 2 |'))
  assert.ok(md.includes('| Languages | python, typescript |'))
  assert.ok(md.includes('| Quality | B (84/100) |'))
  assert.ok(md.includes('| Report findings | 2 (1 high, 1 low) |'))

  // Entry points, Mermaid module map, key hubs, dependency loops, drift & report findings
  assert.ok(md.includes('## Entry Points'))
  assert.ok(md.includes('## Module Map'))
  assert.ok(md.includes('```mermaid\nflowchart LR'))
  assert.ok(md.includes('## Key Hub Files'))
  assert.ok(md.includes('`src/core/service.ts`'))
  assert.ok(md.includes('`src/core/util.ts`'))
  assert.ok(md.includes('## Dependency Loops'))
  assert.ok(md.includes('Detected 1 import cycle:'))
  assert.ok(md.includes('`src/api/cycle-a.ts` -> `src/api/routes.ts` -> `src/api/cycle-a.ts`'))
  assert.ok(md.includes('## Architecture Rules & Drift Findings'))
  assert.ok(md.includes('Detected 2 architecture drift findings:'))
  assert.ok(md.includes('### Analysis Report Findings'))
  assert.ok(md.includes('Import loop between routes and cycle-a'))
})

test('handles empty graph gracefully without broken tables or empty Mermaid errors', () => {
  const md = renderArchitectureDocs({ nodes: [], edges: [] })
  assert.ok(md.includes('| Files | 0 |'))
  assert.ok(md.includes('| Symbols | 0 |'))
  assert.ok(md.includes('| Dependency links | 0 |'))
  assert.ok(md.includes('| Languages | None |'))
  assert.ok(md.includes('No entry points detected.'))
  assert.ok(md.includes('No modules to display.'))
  assert.ok(!md.includes('```mermaid'))
  assert.ok(md.includes('No hub files detected (no internal import links).'))
  assert.ok(md.includes('None detected.'))
  assert.ok(md.includes('No architecture drift findings detected.'))
})

test('produces byte-identical Markdown when nodes, edges, and findings are reversed', () => {
  const graph = makeNormalGraph()
  const report = makeReport()
  const reversedGraph = {
    ...graph,
    nodes: [...graph.nodes].reverse(),
    edges: [...graph.edges].reverse(),
    architecture: {
      ...graph.architecture,
      findings: [...graph.architecture.findings].reverse()
    }
  }
  const reversedReport = {
    ...report,
    findings: [...report.findings].reverse()
  }

  const first = renderArchitectureDocs(graph, report)
  const second = renderArchitectureDocs(reversedGraph, reversedReport)
  assert.equal(first, second)
})

test('sanitizes special characters in Markdown tables and Mermaid labels', () => {
  const tricky = 'mod|a"b[c]d-->e`f\ng'
  const mermaidLabel = escapeMermaidLabel(tricky)
  assert.ok(!mermaidLabel.includes('\n'))
  assert.ok(!mermaidLabel.includes('"'))
  assert.ok(!mermaidLabel.includes('['))
  assert.ok(!mermaidLabel.includes(']'))
  assert.ok(!mermaidLabel.includes('|'))
  assert.ok(!mermaidLabel.includes('-->'))
  assert.ok(!mermaidLabel.includes('`'))

  const cell = escapeMarkdownCell(tricky)
  assert.ok(!cell.includes('\n'))
  assert.ok(cell.includes('\\|'))

  const codeCell = formatMarkdownCode(tricky, true)
  assert.ok(!codeCell.includes('\n'))
  assert.ok(codeCell.startsWith('``'))
  assert.ok(codeCell.endsWith('``'))

  const graph = {
    nodes: [
      { id: 'f1', kind: 'file', path: 'mod|a"b[c]d-->e/file`1\nname.ts', label: 'file1', language: 'ts', module: tricky },
      { id: 'f2', kind: 'file', path: 'safe/other.ts', label: 'other', language: 'ts', module: 'safe' }
    ],
    edges: [
      { source: 'f1', target: 'f2', type: 'imports' }
    ]
  }
  const md = renderArchitectureDocs(graph)
  const mermaidMatch = md.match(/```mermaid\n([\s\S]*?)\n```/)
  assert.ok(mermaidMatch, 'expected Mermaid block')
  const mermaidBody = mermaidMatch[1] as string
  for (const line of mermaidBody.split('\n')) {
    if (line.trim().startsWith('M')) {
      assert.match(line.trim(), /^M\d+(?:\["[^"]*"\]| -->\|\d+\| M\d+)$/)
    }
  }
})

test('CLI export-docs supports stdout, --out with nested dirs, direct graph.json, and error exit 2', async () => {
  const root = mkdtempSync(join(tmpdir(), 'export-docs-'))
  mkdirSync(join(root, 'scan'))
  mkdirSync(join(root, 'empty'))
  writeFileSync(join(root, 'scan', GRAPH_FILE), JSON.stringify(makeNormalGraph()))
  writeFileSync(join(root, 'scan', 'report.json'), JSON.stringify(makeReport()))
  writeFileSync(join(root, 'bad.json'), '{not-json')
  writeFileSync(join(root, 'not-a-graph.json'), JSON.stringify({ hello: 'world' }))

  // Stdout from scan dir (includes report.json)
  const stdoutRun = createIo(root)
  assert.equal(await run(['export-docs', 'scan'], stdoutRun.io), 0)
  const printed = stdoutRun.out.join('')
  assert.ok(printed.includes(`# ${PRODUCT_NAME} Architecture Guide\n`))
  assert.ok(!printed.includes('\\u{a}'), 'stdout must preserve real newlines')
  assert.ok(printed.includes('| Quality | B (84/100) |'))

  // --out to nested path from direct graph.json
  const outRun = createIo(root)
  const nestedOut = join('docs', 'arch', 'guide.md')
  assert.equal(await run(['export-docs', join('scan', GRAPH_FILE), '--out', nestedOut], outRun.io), 0)
  assert.ok(outRun.out.join('').includes('Wrote '))
  const written = readFileSync(join(root, nestedOut), 'utf8')
  assert.ok(written.includes(`# ${PRODUCT_NAME} Architecture Guide`))
  assert.ok(!written.includes('| Quality |'), 'direct graph.json does not auto-load sibling report.json')

  // Help mentions export-docs
  const helpRun = createIo(root)
  assert.equal(await run(['--help'], helpRun.io), 0)
  assert.ok(helpRun.out.join('').includes('export-docs'))

  // Invalid invocations exit 2
  const errIo = createIo(root).io
  for (const args of [
    [],
    ['scan', 'extra'],
    ['missing-dir'],
    ['empty'],
    ['bad.json'],
    ['not-a-graph.json'],
    ['scan', '--bogus'],
    ['scan', '--out', '']
  ]) {
    assert.equal(await exitCode(run(['export-docs', ...args], errIo)), 2, `expected exit 2 for: ${args.join(' ')}`)
  }
})
