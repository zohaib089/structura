import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileId, GRAPH_SCHEMA_VERSION, type FileNode, type Graph, type ScanOutput, type SymbolKind, type SymbolNode } from '@atlasmith/engine'
import { COMMANDS } from './commands.js'
import { workspaceConsentStore } from './consent.js'
import {
  buildDuplicateWarning,
  DuplicateWarningNotifier,
  formatDuplicateWarningMessage,
  isTestOrExamplePath,
  isTrivialSymbolName,
  normalizeSymbolName,
  openDuplicateMatch,
  tokenizeSymbolName,
  workspaceDuplicateMuteStore
} from './duplicate-warning.js'
import { GraphSession, registerCommands, registerInvalidation } from './graph-session.js'
import { copy } from './messages.js'
import { createExtensionContext, createVsCodeMock, Uri } from './test-support/vscode-mock.js'
import type { Scanner } from './workspace-scan.js'

function makeFile(path: string, language = 'typescript'): FileNode {
  return {
    id: fileId(path),
    kind: 'file',
    path,
    label: path.split('/').at(-1) ?? path,
    language,
    lineCount: 40,
    parse: { status: 'parsed' }
  }
}

function makeSymbol(
  path: string,
  label: string,
  symbolKind: SymbolKind,
  options: { exported?: boolean; line?: number; paramCount?: number; parent?: string } = {}
): SymbolNode {
  const line = options.line ?? 1
  const node: SymbolNode = {
    id: `sym:${path}:${label}:${line}`,
    kind: 'symbol',
    file: fileId(path),
    label,
    symbolKind,
    exported: options.exported ?? true,
    span: { start: { line, col: 1 }, end: { line: line + 5, col: 1 } }
  }
  if (options.paramCount !== undefined) node.paramCount = options.paramCount
  if (options.parent !== undefined) node.parent = options.parent
  return node
}

function makeGraph(nodes: Array<FileNode | SymbolNode>): Graph {
  const files = nodes.filter((n) => n.kind === 'file').length
  return {
    schemaVersion: GRAPH_SCHEMA_VERSION,
    summary: { nodes: nodes.length, edges: 0, files },
    coverage: {
      files: { discovered: files, parsed: files, partial: 0, failed: 0, skipped: 0, ignored: 0 },
      byLanguage: [],
      skipped: [],
      failed: [],
      ignored: [],
      unresolved: [],
      accounting: { discovered: files, accounted: files }
    },
    nodes,
    edges: []
  }
}

test('tokenizeSymbolName and normalizeSymbolName handle camelCase, acronyms, snake_case, and kebab-case', () => {
  assert.deepEqual(tokenizeSymbolName('parseJSONInvoice'), ['parse', 'json', 'invoice'])
  assert.deepEqual(tokenizeSymbolName('parse_json_invoice'), ['parse', 'json', 'invoice'])
  assert.deepEqual(tokenizeSymbolName('parse-json-invoice'), ['parse', 'json', 'invoice'])
  assert.equal(normalizeSymbolName('formatCurrencyAmount'), 'formatcurrencyamount')
  assert.equal(normalizeSymbolName('format_currency_amount'), 'formatcurrencyamount')
})

test('isTrivialSymbolName filters short and generic boilerplate names while keeping domain names', () => {
  for (const name of ['id', 'fn', 'run', 'get', 'set', 'init', 'main', 'handler', 'render', 'setup', 'teardown', 'toString', 'constructor', 'config', 'utils', 'default', 'types']) {
    assert.equal(isTrivialSymbolName(name), true, `expected ${name} to be trivial`)
  }
  for (const name of ['formatCurrency', 'parse_json_invoice', 'validateEmailAddress', 'BillingLedger']) {
    assert.equal(isTrivialSymbolName(name), false, `expected ${name} to be non-trivial`)
  }
})

test('isTestOrExamplePath identifies test, spec, fixture, mock, and example paths across languages', () => {
  const ignored = [
    'src/billing/format.test.ts',
    'src/billing/format.spec.tsx',
    'src/__tests__/billing.ts',
    'tests/test_billing.py',
    'pkg/billing/format_test.go',
    'src/test/java/com/acme/BillingTest.java',
    'examples/demo/main.go',
    'fixtures/sample.ts',
    'src/test-support/vscode-mock.ts'
  ]
  for (const path of ignored) {
    assert.equal(isTestOrExamplePath(path), true, `expected ${path} to be ignored`)
  }
  for (const path of ['src/billing/format.ts', 'src/latest/index.ts', 'pkg/server/contest.go']) {
    assert.equal(isTestOrExamplePath(path), false, `expected ${path} not to be ignored`)
  }
})

test('buildDuplicateWarning detects exact normalized duplicates across naming conventions and ranks deterministically', () => {
  const graph = makeGraph([
    makeFile('src/new/invoice.ts'),
    makeFile('src/legacy/invoice_helper.py', 'python'),
    makeFile('src/billing/currency.ts'),
    makeFile('src/checkout/pricing.ts'),
    makeSymbol('src/new/invoice.ts', 'parseJSONInvoice', 'function', { line: 12, paramCount: 2 }),
    makeSymbol('src/new/invoice.ts', 'calculateOrderTotalPrice', 'function', { line: 30, paramCount: 2 }),
    makeSymbol('src/legacy/invoice_helper.py', 'parse_json_invoice', 'function', { line: 8, paramCount: 2 }),
    makeSymbol('src/billing/currency.ts', 'parseJsonInvoice', 'function', { line: 20, paramCount: 1 }),
    makeSymbol('src/checkout/pricing.ts', 'calculateOrderTotal', 'function', { line: 14, paramCount: 2 })
  ])

  const warning = buildDuplicateWarning(graph, 'src/new/invoice.ts')
  assert.ok(warning)
  assert.equal(warning.targetPath, 'src/new/invoice.ts')
  assert.equal(warning.totalMatches, 3)

  // Exact normalized with matching paramCount (score 1.0) ranks first
  assert.equal(warning.matches[0]?.matchKind, 'exact-normalized')
  assert.equal(warning.matches[0]?.existingPath, 'src/legacy/invoice_helper.py')
  assert.equal(warning.matches[0]?.existingSymbol.label, 'parse_json_invoice')

  // Exact normalized with paramCount diff=1 ranks second
  assert.equal(warning.matches[1]?.matchKind, 'exact-normalized')
  assert.equal(warning.matches[1]?.existingPath, 'src/billing/currency.ts')

  // Similar-tokens match ranks third
  assert.equal(warning.matches[2]?.matchKind, 'similar-tokens')
  assert.equal(warning.matches[2]?.existingPath, 'src/checkout/pricing.ts')
  assert.equal(warning.matches[2]?.existingSymbol.label, 'calculateOrderTotal')
})

test('buildDuplicateWarning matches default-exported function with named function', () => {
  const graph = makeGraph([
    makeFile('src/a/slug.ts'),
    makeFile('src/b/slug.ts'),
    makeSymbol('src/a/slug.ts', 'slugifyHeadline', 'default', { line: 3, paramCount: 1 }),
    makeSymbol('src/b/slug.ts', 'slugifyHeadline', 'function', { line: 9, paramCount: 1 })
  ])
  const warning = buildDuplicateWarning(graph, 'src/a/slug.ts')
  assert.ok(warning)
  assert.equal(warning.matches.length, 1)
  assert.equal(warning.matches[0]?.existingPath, 'src/b/slug.ts')
})

test('buildDuplicateWarning excludes self-matches, test saved files, and test candidate files', () => {
  const graph = makeGraph([
    makeFile('src/billing/format.ts'),
    makeFile('src/billing/format.test.ts'),
    makeFile('examples/billing/format.ts'),
    makeSymbol('src/billing/format.ts', 'formatCurrency', 'function', { line: 5 }),
    makeSymbol('src/billing/format.ts', 'format_currency', 'function', { line: 25 }),
    makeSymbol('src/billing/format.test.ts', 'formatCurrency', 'function', { line: 10 }),
    makeSymbol('examples/billing/format.ts', 'formatCurrency', 'function', { line: 10 })
  ])

  assert.equal(buildDuplicateWarning(graph, 'src/billing/format.ts'), null)
  assert.equal(buildDuplicateWarning(graph, 'src/billing/format.test.ts'), null)
  assert.equal(buildDuplicateWarning(graph, 'examples/billing/format.ts'), null)
})

test('buildDuplicateWarning enforces false-positive guardrails (trivial names, mismatched kinds, low overlap, nested locals)', () => {
  const graph = makeGraph([
    makeFile('src/a/mod.ts'),
    makeFile('src/b/mod.ts'),
    // Trivial / short
    makeSymbol('src/a/mod.ts', 'init', 'function'),
    makeSymbol('src/b/mod.ts', 'init', 'function'),
    makeSymbol('src/a/mod.ts', 'handler', 'function'),
    makeSymbol('src/b/mod.ts', 'handler', 'function'),
    makeSymbol('src/a/mod.ts', 'run', 'function'),
    makeSymbol('src/b/mod.ts', 'run', 'function'),
    // Mismatched kinds
    makeSymbol('src/a/mod.ts', 'InvoiceSummary', 'type'),
    makeSymbol('src/b/mod.ts', 'InvoiceSummary', 'function'),
    makeSymbol('src/a/mod.ts', 'CustomerRecord', 'interface'),
    makeSymbol('src/b/mod.ts', 'CustomerRecord', 'class'),
    makeSymbol('src/a/mod.ts', 'unknownThing', 'unknown'),
    makeSymbol('src/b/mod.ts', 'unknownThing', 'unknown'),
    // Low token overlap (Jaccard 2/4 = 0.5 < 0.75)
    makeSymbol('src/a/mod.ts', 'calculateOrderTax', 'function', { paramCount: 2 }),
    makeSymbol('src/b/mod.ts', 'calculateInvoiceTax', 'function', { paramCount: 2 }),
    // Large paramCount mismatch on similar-tokens match
    makeSymbol('src/a/mod.ts', 'formatUserDisplayName', 'function', { paramCount: 1 }),
    makeSymbol('src/b/mod.ts', 'formatUserName', 'function', { paramCount: 5 }),
    // Non-exported nested symbol
    makeSymbol('src/a/mod.ts', 'computeInnerChecksum', 'function', { exported: false, parent: 'sym:outer' }),
    makeSymbol('src/b/mod.ts', 'computeInnerChecksum', 'function', { exported: true })
  ])

  assert.equal(buildDuplicateWarning(graph, 'src/a/mod.ts'), null)
})

test('DuplicateWarningNotifier deduplicates repeated saves, supports Mute action, and respects config toggle', async () => {
  const folder = { uri: Uri.file('/repo/demo'), name: 'demo', index: 0 }
  const vs = createVsCodeMock({ folders: [folder] })
  const context = createExtensionContext(vs)
  const muteStore = workspaceDuplicateMuteStore(context as unknown as import('vscode').ExtensionContext)
  const notifier = new DuplicateWarningNotifier({
    vscode: vs as unknown as typeof import('vscode'),
    muteStore
  })

  const graph = makeGraph([
    makeFile('src/new/money.ts'),
    makeFile('src/shared/money.ts'),
    makeSymbol('src/new/money.ts', 'formatCurrency', 'function', { line: 4, paramCount: 2 }),
    makeSymbol('src/shared/money.ts', 'formatCurrency', 'function', { line: 12, paramCount: 2 })
  ])

  // First notification shows with both actions
  const first = await notifier.notifyForFile(graph, 'src/new/money.ts', folder)
  assert.equal(first, 'shown')
  assert.equal(vs._warningDialogs.length, 1)
  assert.match(vs._warningDialogs[0]!.message, /formatCurrency/)
  assert.match(vs._warningDialogs[0]!.message, /src\/shared\/money\.ts/)
  assert.deepEqual(vs._warningDialogs[0]!.items, [copy('duplicateOpenExisting'), copy('duplicateMuteAction')])

  // Second save with identical duplicate set is deduplicated (no spam)
  const second = await notifier.notifyForFile(graph, 'src/new/money.ts', folder)
  assert.equal(second, 'skipped')
  assert.equal(vs._warningDialogs.length, 1)

  // Resetting and clicking "Mute warnings" persists mute state
  notifier.reset()
  vs._setWarningChoice(copy('duplicateMuteAction'))
  const third = await notifier.notifyForFile(graph, 'src/new/money.ts', folder)
  assert.equal(third, 'muted')
  assert.equal(muteStore.isMuted(folder.uri.toString()), true)

  // Subsequent notifications stay skipped while muted
  notifier.reset()
  const fourth = await notifier.notifyForFile(graph, 'src/new/money.ts', folder)
  assert.equal(fourth, 'skipped')

  // Unmuting but disabling via workspace setting also suppresses notifications
  await muteStore.setMuted(folder.uri.toString(), false)
  vs._setConfig('atlasmith.duplicateWarnings.enabled', false)
  const fifth = await notifier.notifyForFile(graph, 'src/new/money.ts', folder)
  assert.equal(fifth, 'skipped')
})

test('openDuplicateMatch opens real workspace file at symbol line and refuses traversal or symlink escape', async () => {
  const root = mkdtempSync(join(tmpdir(), 'atlasmith-dup-'))
  const outside = mkdtempSync(join(tmpdir(), 'atlasmith-outside-'))
  try {
    mkdirSync(join(root, 'src', 'shared'), { recursive: true })
    const targetFile = join(root, 'src', 'shared', 'money.ts')
    writeFileSync(targetFile, 'line1\nline2\nline3\nexport function formatCurrency() {}\nline5\n', 'utf8')
    const outsideFile = join(outside, 'secret.ts')
    writeFileSync(outsideFile, 'export const secret = 1\n', 'utf8')
    symlinkSync(outsideFile, join(root, 'src', 'shared', 'escape.ts'))

    const folder = { uri: Uri.file(root), name: 'demo', index: 0 }
    const vs = createVsCodeMock({ folders: [folder], warningChoice: copy('duplicateOpenExisting') })
    const context = createExtensionContext(vs)
    const notifier = new DuplicateWarningNotifier({
      vscode: vs as unknown as typeof import('vscode'),
      muteStore: workspaceDuplicateMuteStore(context as unknown as import('vscode').ExtensionContext)
    })

    const graph = makeGraph([
      makeFile('src/new/money.ts'),
      makeFile('src/shared/money.ts'),
      makeSymbol('src/new/money.ts', 'formatCurrency', 'function', { line: 2 }),
      makeSymbol('src/shared/money.ts', 'formatCurrency', 'function', { line: 4 })
    ])

    const outcome = await notifier.notifyForFile(graph, 'src/new/money.ts', folder)
    assert.equal(outcome, 'opened')
    assert.equal(vs._documents.length, 1)
    assert.equal(vs._documents[0]?.uri.fsPath, targetFile)
    // 1-based line 4 -> 0-based line 3
    assert.equal(vs._documents[0]?.selection?.start.line, 3)

    // Path traversal is refused
    const baseMatch = buildDuplicateWarning(graph, 'src/new/money.ts')!.matches[0]!
    const traversalOpened = await openDuplicateMatch(
      vs as unknown as typeof import('vscode'),
      folder,
      { ...baseMatch, existingPath: '../outside/secret.ts' }
    )
    assert.equal(traversalOpened, false)

    // Symlink escaping workspace root is refused
    const symlinkOpened = await openDuplicateMatch(
      vs as unknown as typeof import('vscode'),
      folder,
      { ...baseMatch, existingPath: 'src/shared/escape.ts' }
    )
    assert.equal(symlinkOpened, false)
    assert.equal(vs._documents.length, 1)
  } finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(outside, { recursive: true, force: true })
  }
})

test('formatDuplicateWarningMessage formats single and multiple match summaries cleanly', () => {
  const graph = makeGraph([
    makeFile('src/new/money.ts'),
    makeFile('src/a/money.ts'),
    makeFile('src/b/money.ts'),
    makeSymbol('src/new/money.ts', 'formatCurrency', 'function', { line: 1 }),
    makeSymbol('src/a/money.ts', 'formatCurrency', 'function', { line: 1 }),
    makeSymbol('src/b/money.ts', 'formatCurrency', 'function', { line: 1 })
  ])
  const warning = buildDuplicateWarning(graph, 'src/new/money.ts')!
  const text = formatDuplicateWarningMessage(warning)
  assert.match(text, /Atlasmith:/)
  assert.match(text, /\(\+1 more\)/)
})

test('GraphSession triggers duplicate warning after save rescan and toggleDuplicateWarnings command flips mute', async () => {
  const folder = { uri: Uri.file('/repo/demo'), name: 'demo', index: 0 }
  const vs = createVsCodeMock({ folders: [folder], activeFile: '/repo/demo/src/new/money.ts' })
  const context = createExtensionContext(vs)
  const consent = workspaceConsentStore(context as unknown as import('vscode').ExtensionContext)
  await consent.set(folder.uri.toString(), 'granted')

  const graph = makeGraph([
    makeFile('src/new/money.ts'),
    makeFile('src/shared/money.ts'),
    makeSymbol('src/new/money.ts', 'formatCurrency', 'function', { line: 2, paramCount: 2 }),
    makeSymbol('src/shared/money.ts', 'formatCurrency', 'function', { line: 9, paramCount: 2 })
  ])
  const output = {
    graph,
    artifacts: { graphPath: '/tmp/graph.json', reportPath: '/tmp/report.json', summaryPath: '/tmp/summary.md', manifestPath: '/tmp/manifest.json' },
    fileSummaries: {}
  } as unknown as ScanOutput
  const scanner: Scanner = {
    scan: async () => output,
    fileInGraph: (_g, path) => ({ found: true, path, id: fileId(path) }),
    toGraphPayload: (g) => g
  }

  const session = new GraphSession({
    vscode: vs as unknown as typeof import('vscode'),
    context: context as unknown as import('vscode').ExtensionContext,
    consent,
    scanner
  })
  const subs = [
    ...registerCommands(session, vs as unknown as typeof import('vscode')),
    ...registerInvalidation(session, vs as unknown as typeof import('vscode'))
  ]
  const original = GraphSession.prototype.scheduleRefresh
  GraphSession.prototype.scheduleRefresh = function (this: GraphSession, _delay?: number, relativePath?: string) {
    return original.call(this, 5, relativePath)
  }
  try {
    await vs.commands.executeCommand(COMMANDS.showProjectGraph)
    // Initial project open does not fire a save-time duplicate warning
    assert.equal(vs._warningDialogs.length, 0)

    // Saving a file triggers debounced rescan + duplicate warning
    vs._save('/repo/demo/src/new/money.ts')
    await new Promise((resolve) => setTimeout(resolve, 40))
    assert.equal(vs._warningDialogs.length, 1)
    assert.match(vs._warningDialogs[0]!.message, /formatCurrency/)

    // Toggle command mutes, then re-enables
    assert.equal(vs._commands.has(COMMANDS.toggleDuplicateWarnings), true)
    await vs.commands.executeCommand(COMMANDS.toggleDuplicateWarnings)
    assert.match(vs._messages.at(-1)?.message ?? '', /muted/)
    await vs.commands.executeCommand(COMMANDS.toggleDuplicateWarnings)
    assert.match(vs._messages.at(-1)?.message ?? '', /enabled/)
  } finally {
    GraphSession.prototype.scheduleRefresh = original
    session.dispose()
    for (const sub of subs) sub.dispose()
  }
})
