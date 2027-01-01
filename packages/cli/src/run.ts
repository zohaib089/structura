import { dirname, resolve, join } from 'node:path'
import { access, stat, writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { CLI_BIN, CONFIG_FILE, ENV_PREFIX, GRAPH_FILE, OUT_DIR, PRODUCT_NAME, RECEIPT_FILE, RUN_FILE } from '@atlasmith/engine'
import { runScanAnalysis } from '@atlasmith/scan-analysis'
import {
  AccountingError,
  ArchitectureConfigError,
  GraphReadError,
  GraphVersionUnsupported,
  InterruptedError,
  MaxFilesExceeded,
  OutputRefusedError,
  ScanRootError,
  StrictCoverageError,
  ChangeScopeUsageError,
  checkChangeScope,
  escapeTerminal,
  scanRepository,
  type LimitOverrides,
  type ScanOptions
} from '@atlasmith/engine'
import { runBench } from './bench/command.js'
import { exportCommandExitCode, runExport } from './export-commands.js'
import { graphCommandExitCode, runExplain, runQuery } from './graph-commands.js'
import {
  assertChangeScopeSource,
  changeScopePayload,
  loadBaseGraph,
  loadChangeScopeInputs,
  runChangeScope,
  type ChangeScopeSource
} from './change-scope-command.js'
import { runDiff } from './diff-command.js'
import { runCi } from './ci-command.js'
import { runRules } from './rules-suggest-command.js'
import { runFix } from './fix-command.js'
import { impactCommandExitCode, runImpact } from './impact-command.js'
import { runInitConfig } from './init-config-command.js'
import { runInitAgent } from './init-agent-command.js'
import { runCompare } from './compare-command.js'
import { fixSuggestionsFor, formatFixSuggestions } from './fix-suggestions-output.js'
import { runExportHtml } from './export-html-command.js'
import { runExportSarif } from './export-sarif-command.js'
import { runExportDocs } from './export-docs.js'
import { runDocs } from './docs-command.js'
import { runHistory } from './history-command.js'
import { runTestsFor } from './tests-for-command.js'
import { mcpCommandExitCode, runMcp } from './mcp-command.js'
import { loadReceiptKey, receiptCommandExitCode, receiptSignerFrom, receiptTimeFrom, runVerify } from './receipt-command.js'
import { resolveScanTarget } from './scan-target.js'
import { escapeTerminalLines, escapeTerminalMultiline } from './terminal.js'

import { EXIT, UsageError, type RunIo } from './cli-io.js'
export { EXIT, UsageError, type RunIo }

export function exitCodeFor(error: unknown): number {
  const exportCode = exportCommandExitCode(error)
  if (exportCode !== undefined) return exportCode
  const graphCode = graphCommandExitCode(error) ?? mcpCommandExitCode(error) ?? impactCommandExitCode(error) ?? receiptCommandExitCode(error)
  if (graphCode !== undefined) return graphCode
  if (error instanceof GraphReadError || error instanceof GraphVersionUnsupported) return EXIT.usage
  if (error instanceof UsageError || error instanceof OutputRefusedError) return EXIT.usage
  if (error instanceof MaxFilesExceeded || error instanceof ScanRootError) return EXIT.usage
  if (error instanceof ArchitectureConfigError) return EXIT.usage
  if (error instanceof AccountingError) return EXIT.accounting
  if (error instanceof StrictCoverageError) return EXIT.strict
  if (error instanceof InterruptedError) return EXIT.interrupted
  if (error && typeof error === 'object' && 'exitCode' in error && typeof (error as { exitCode: unknown }).exitCode === 'number') {
    return (error as { exitCode: number }).exitCode
  }
  return EXIT.runtime
}

function helpText(): string {
  return [
    `${PRODUCT_NAME} — local repository graph`,
    '',
    `Usage: ${CLI_BIN} scan [path|git-url]`,
    `       ${CLI_BIN} query <graph.json> [--kind <kind>] [--type <type>] [--from <id|path>] [--to <id|path>] [--path <glob>] [--limit <n>] [--json]`,
    `       ${CLI_BIN} explain <graph.json> <id|path> [--json]`,
    `       ${CLI_BIN} export --format <mermaid|structurizr|likec4|obsidian|svg> [--graph <path>] [--out <path>]`,
    `       ${CLI_BIN} impact <file|symbol> [--depth <n>] [--graph <path>] [--json]`,
    `       ${CLI_BIN} tests-for (<file>... | --base <ref>) [--depth <n>] [--limit <n>] [--graph <path>] [--format text|json|paths] [--json]`,
    `       ${CLI_BIN} change-scope [<path|glob>...] [--plan <file>] (--diff <file> | --range <base..head>) [--graph <path>] [--base-graph <graph.json> | --base <ref>] [--depth <n>] [--top <n>] [--json] [--warn-only]`,
    `       ${CLI_BIN} diff --base <ref|dir|graph.json> [--head <ref|dir|graph.json>] [--json] [--max-edges <n>] [--fail-on-new-cycles] [--fail-on-new-violations]`,
    `       ${CLI_BIN} fix [dir] [--rule <id>|--cycle] [--diff|--apply] [--json]`,
    `       ${CLI_BIN} rules suggest [dir] [--write] [--force]`,
    `       ${CLI_BIN} ci --base <ref|dir|graph.json> [--head <ref|dir|graph.json>] [--out <file>] [--fail-on-rule-breaks]`,
    `       ${CLI_BIN} verify <receipt> [--path <dir>] [--key-file <path>] [--require-signature] [--skip-outputs] [--json]`,
    `       ${CLI_BIN} bench --questions <file.json> [--graph <graph.json>] [--dry-run]`,
    `       ${CLI_BIN} mcp [--graph <path>]`,
    `       ${CLI_BIN} init-config [dir] [--out <path>] [--stdout] [--force]`,
    `       ${CLI_BIN} init-agent --cursor|--claude [dir] [--force]`,
    `       ${CLI_BIN} compare <base> <head> [--format markdown|json] [--fail-on-new-findings]`,
    `       ${CLI_BIN} export-html <scan-dir|graph.json> [--out <file.html>] [--stdout]`,
    `       ${CLI_BIN} export-sarif <scan-dir|report.json> [--out <file.sarif.json>] [--stdout]`,
    `       ${CLI_BIN} docs [dir] [--out <docs-dir>] [--check] [--json]`,
    `       ${CLI_BIN} export-docs <scan-dir|graph.json> [--out <file.md>]`,
    `       ${CLI_BIN} history [dir] [--since <days|date>] [--max-commits <n>] [--limit <n>] [--graph <graph.json>] [--no-graph] [--format text|json] [--show-emails] [--out <path>]`,
    '',
    'Options:',
    '  --out <path>          Output directory, or a .json file path (default: <root>/' + OUT_DIR + ')',
    '  --meta <path>         Write run metadata to this path',
    '  --no-meta             Do not write ' + RUN_FILE,
    '  --no-receipt          Do not write ' + RECEIPT_FILE,
    '  --receipt <path>      Write the scan receipt to this path',
    '  --receipt-key-file <path>  Sign the receipt with this key (or set ' + ENV_PREFIX + 'RECEIPT_KEY)',
    '  --json                Print run metadata to stdout',
    '  --strict              Exit ' + String(EXIT.strict) + ' when coverage thresholds fail',
    '  --strict-architecture Exit ' + String(EXIT.strict) + ' when declared architecture rules fail',
    '  --config <path>       Declared architecture config (default: <root>/' + CONFIG_FILE + ')',
    '  --include <glob>      Re-include files ignored by defaults or gitignore (repeatable)',
    '  --cache-dir <path>    Read and write the content cache here (default: OS cache, outside the root)',
    '  --cache <path>        Incremental rescan manifest (default: <out>/cache.json)',
    '  --no-cache            Do not read or write caches',
    '  --doc-summaries       Write sanitised docSummary fields (off by default)',
    '  --no-doc-summaries    Accepted no-op; doc summaries are off by default',
    '  --verbose             Include cache hit/miss/removed counts in the summary',
    '  --max-file-size <n>   Max file size in bytes',
    '  --parse-timeout <n>   Per-file parse timeout in milliseconds',
    '  --max-files <n>       Max discovered entries',
    '  --max-depth <n>       Max directory depth',
    '  --jobs <n>            Parser worker count',
    '  --branch <name>       Git branch to clone when scanning an https GitHub/GitLab URL',
    '  --report              Write report.json next to graph.json (offline analysis)',
    '  --fixes               Show deterministic fix suggestions for findings (with --json: adds fixSuggestions)',
    '  --scope-plan <file>   With --report: plan file (one path or glob per line, or JSON) for a changeScope section (repeatable)',
    '  --scope-diff <file>   With --report: unified diff of the change set for the changeScope section',
    '  --scope-range <r>     With --report: git range base..head of the change set for the changeScope section',
    '  --scope-base-graph <f> With --report: graph.json from before the change, for the radius of deleted or renamed-away files',
    '  --scope-base <ref>    With --report: git ref from before the change; exported read-only and scanned for the same purpose',
    '  -h, --help            Show this help',
    '',
    'Query reads an existing graph.json (nodes by default; edges when --type, --from, or --to is set).',
    'Explain prints one node: kind, label, span, provenance, edges by type, and file coverage.',
    'Export converts graph.json into mermaid, Structurizr DSL, LikeC4, Obsidian notes, or SVG.',
    'Change-scope compares a plan (paths, globs or a plan file) with a diff or git range: files changed outside the plan, their dependents, and untouched plan entries. Exit ' + String(EXIT.scope) + ' when files changed outside the plan; --warn-only exits 0.',
    'Impact walks import/reexport paths upstream and downstream of a file or symbol (default graph: <cwd>/' + OUT_DIR + '/' + GRAPH_FILE + ').',
    'CI renders a plain-English pull request feedback comment comparing base and head (git refs, directories, or graph.json files): new and resolved rule breaks, circular links and hotspots, and the quality score change. --head defaults to the current directory; --fail-on-rule-breaks exits ' + String(EXIT.strict) + ' when the head adds rule breaks.',
    'Diff compares two graphs (a graph.json, a directory, or a git ref) and reports dependency, cycle, rule-violation and coupling changes. --head defaults to the current directory; exit ' + String(EXIT.strict) + ' with a --fail-on-new-* flag when it trips.',
    `Default export graph path: <cwd>/${OUT_DIR}/${GRAPH_FILE}. Obsidian requires --out directory.`,
    'MCP runs a read-only Model Context Protocol server over graph.json on stdio (default graph: <cwd>/' + OUT_DIR + '/' + GRAPH_FILE + ').',
    'Init-config scans [dir] (default .) and writes a starter ' + CONFIG_FILE + ' that locks the current architecture (deny-undeclared, one module per top-level folder, allow = imports seen today). --stdout prints it; an existing file needs --force.',
    `Exit codes: 0 ok, 1 runtime, 2 usage or unsupported graph, 3 accounting failure, 4 --strict, 5 change-scope outside plan, 6 verify mismatch, 130 interrupted.`,
    `Repo config ${CONFIG_FILE} may only lower limits. graph.json is ${GRAPH_FILE}.`
  ].join('\n')
}

function integerFlag(value: string | undefined, flag: string): number | undefined {
  if (value === undefined) return undefined
  if (!/^[0-9]+$/.test(value)) throw new UsageError(`${flag} expects a positive integer`)
  const parsed = Number(value)
  if (parsed <= 0) throw new UsageError(`${flag} expects a positive integer`)
  if (!Number.isSafeInteger(parsed)) throw new UsageError(`${flag} is out of range`)
  return parsed
}

const SCAN_NUMERIC_FLAGS = new Set(['--max-file-size', '--parse-timeout', '--max-files', '--max-depth', '--jobs'])
const SCAN_VALUE_FLAGS = new Set(['out', 'meta', 'receipt', 'receipt-key-file', 'config', 'include', 'cache-dir', 'cache', 'max-file-size', 'parse-timeout', 'max-files', 'max-depth', 'jobs', 'branch', 'scope-plan', 'scope-diff', 'scope-range', 'scope-base-graph', 'scope-base'].map(name => `--${name}`))

/** Report invalid numeric values before parseArgs rejects negative values as ambiguous. */
function checkScanNumericArgs(args: readonly string[]): void {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string
    if (arg === '--') break
    const equals = arg.indexOf('=')
    const flag = equals < 0 ? arg : arg.slice(0, equals)
    if (SCAN_NUMERIC_FLAGS.has(flag)) {
      const value = equals < 0 ? args[++i] : arg.slice(equals + 1)
      if (value === undefined) throw new UsageError(`${flag} expects a positive integer`)
      integerFlag(value, flag)
    } else if (equals < 0 && SCAN_VALUE_FLAGS.has(flag)) {
      i++
    }
  }
}

async function checkScanOutputDirectory(outDir: string, requested: string): Promise<void> {
  let current = outDir
  for (;;) {
    try {
      const info = await stat(current)
      if (!info.isDirectory()) {
        if (current === outDir) {
          throw new UsageError(`--out "${requested}" must be a directory, but it is an existing file`)
        }
        throw new UsageError(`--out "${requested}" cannot be used because its parent "${current}" is not a directory`)
      }
      return
    } catch (error) {
      if (error instanceof UsageError) throw error
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'ENOENT' && code !== 'ENOTDIR') return
    }
    const parent = dirname(current)
    if (parent === current) return
    current = parent
  }
}

export async function run(argv: readonly string[], io: RunIo = {
  stdout: text => process.stdout.write(text),
  stderr: text => process.stderr.write(text),
  cwd: process.cwd()
}): Promise<number> {
  try {
    if (argv.length === 0) {
      io.stderr(`${helpText()}\n`)
      return EXIT.usage
    }
    if (argv.includes('--help') || argv.includes('-h') || argv[0] === 'help') {
      io.stdout(`${helpText()}\n`)
      return EXIT.ok
    }
    const [command, ...rest] = argv
    if (command === 'query') return await runQuery(rest, io)
    if (command === 'explain') return await runExplain(rest, io)
    if (command === 'export') return await runExport(rest, io)
    if (command === 'impact') return await runImpact(rest, io)
    if (command === 'tests-for') return await runTestsFor(rest, io)
    if (command === 'change-scope') return await runChangeScope(rest, io)
    if (command === 'diff') return await runDiff(rest, io)
    if (command === 'ci') return await runCi(rest, io)
    if (command === 'verify') return await runVerify(rest, io)
    if (command === 'bench') return await runBench(rest, io)
    if (command === 'mcp') return await runMcp(rest, io)
    if (command === 'init-config') return await runInitConfig(rest, io)
    if (command === 'init-agent') return await runInitAgent(rest, io)
    if (command === 'rules') return await runRules(rest, io)
    if (command === 'fix') return await runFix(rest, io)
    if (command === 'compare') return await runCompare(rest, io)
    if (command === 'export-html') return await runExportHtml(rest, io)
    if (command === 'export-sarif') return await runExportSarif(rest, io)
    if (command === 'export-docs') return await runExportDocs(rest, io)
    if (command === 'docs') return await runDocs(rest, io)
    if (command === 'history') return await runHistory(rest, io)
    if (command !== 'scan') {
      throw new UsageError(`unknown command "${command}". Expected: scan, query, explain, export, impact, change-scope, diff, ci, verify, bench, mcp, init-config, init-agent, rules, fix, compare, export-html, export-sarif, export-docs, docs, history, tests-for`)
    }
    checkScanNumericArgs(rest)
    let parsed
    try {
      parsed = parseArgs({
      args: [...rest],
      allowPositionals: true,
      strict: true,
      options: {
        out: { type: 'string' },
        meta: { type: 'string' },
        'no-meta': { type: 'boolean', default: false },
        receipt: { type: 'string' },
        'no-receipt': { type: 'boolean', default: false },
        'receipt-key-file': { type: 'string' },
        json: { type: 'boolean', default: false },
        strict: { type: 'boolean', default: false },
        'strict-architecture': { type: 'boolean', default: false },
        config: { type: 'string' },
        include: { type: 'string', multiple: true },
        'cache-dir': { type: 'string' },
        cache: { type: 'string' },
        'no-cache': { type: 'boolean', default: false },
        'doc-summaries': { type: 'boolean', default: false },
        'no-doc-summaries': { type: 'boolean', default: false },
        verbose: { type: 'boolean', default: false },
        'max-file-size': { type: 'string' },
        'parse-timeout': { type: 'string' },
        'max-files': { type: 'string' },
        'max-depth': { type: 'string' },
        jobs: { type: 'string' },
        branch: { type: 'string' },
        report: { type: 'boolean', default: false },
        'scope-plan': { type: 'string', multiple: true },
        'scope-diff': { type: 'string' },
        'scope-range': { type: 'string' },
        'scope-base-graph': { type: 'string' },
        'scope-base': { type: 'string' },
        fixes: { type: 'boolean', default: false }
      }
    })
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && (error as { code: string }).code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION') {
        const message = 'message' in error && typeof (error as { message: unknown }).message === 'string'
          ? (error as { message: string }).message
          : 'unknown option'
        throw new UsageError(message)
      }
      throw error
    }
    if (parsed.values.meta !== undefined && parsed.values['no-meta']) throw new UsageError('--meta and --no-meta cannot be combined')
    if (parsed.values['cache-dir'] && parsed.values['no-cache']) throw new UsageError('--cache-dir and --no-cache cannot be combined')
    if (parsed.values.cache && parsed.values['no-cache']) throw new UsageError('--cache and --no-cache cannot be combined')
    if (parsed.values.receipt !== undefined && parsed.values['no-receipt']) throw new UsageError('--receipt and --no-receipt cannot be combined')
    if (parsed.values['no-receipt'] && parsed.values['receipt-key-file'] !== undefined) throw new UsageError('--receipt-key-file needs a receipt; remove --no-receipt')
    if (parsed.positionals.length > 1) throw new UsageError('scan accepts at most one path')
    const scopeSource: ChangeScopeSource = {
      planFiles: parsed.values['scope-plan'] ?? [],
      planEntries: [],
      diffFile: parsed.values['scope-diff'],
      range: parsed.values['scope-range'],
      baseGraphFile: parsed.values['scope-base-graph'],
      baseRef: parsed.values['scope-base']
    }
    const scopeBaseRequested = scopeSource.baseGraphFile !== undefined || scopeSource.baseRef !== undefined
    const scopeRequested = scopeBaseRequested || scopeSource.planFiles.length > 0 || scopeSource.diffFile !== undefined || scopeSource.range !== undefined
    if (scopeRequested) {
      if (!parsed.values.report) throw new UsageError('--scope-plan, --scope-diff, --scope-range, --scope-base-graph and --scope-base require --report')
      assertChangeScopeSource(scopeSource, {
        plan: 'the changeScope report section needs --scope-plan <file> as well as --scope-diff or --scope-range',
        change: 'the changeScope report section needs --scope-diff <file> or --scope-range <base..head> as well as --scope-plan'
      })
    }
    const limits: LimitOverrides = {}
    const maxFileSizeBytes = integerFlag(parsed.values['max-file-size'], '--max-file-size')
    const parseTimeoutMs = integerFlag(parsed.values['parse-timeout'], '--parse-timeout')
    const maxFiles = integerFlag(parsed.values['max-files'], '--max-files')
    const maxDepth = integerFlag(parsed.values['max-depth'], '--max-depth')
    const jobs = integerFlag(parsed.values.jobs, '--jobs')
    if (maxFileSizeBytes !== undefined) limits.maxFileSizeBytes = maxFileSizeBytes
    if (parseTimeoutMs !== undefined) limits.parseTimeoutMs = parseTimeoutMs
    if (maxFiles !== undefined) limits.maxFiles = maxFiles
    if (maxDepth !== undefined) limits.maxDepth = maxDepth
    if (jobs !== undefined) limits.jobs = jobs
    const targetArg = parsed.positionals[0] ?? '.'
    let outDir: string | undefined
    let graphPath: string | undefined
    if (parsed.values.out) {
      const resolvedOut = resolve(io.cwd, parsed.values.out)
      if (resolvedOut.endsWith('.json')) {
        graphPath = resolvedOut
        outDir = dirname(resolvedOut)
      } else {
        outDir = resolvedOut
      }
    }
    if (outDir !== undefined && parsed.values.out) await checkScanOutputDirectory(outDir, parsed.values.out)
    const scanOptions: ScanOptions = {
      outDir,
      graphPath,
      metaPath: parsed.values['no-meta'] ? null : (parsed.values.meta ? resolve(io.cwd, parsed.values.meta) : undefined),
      include: parsed.values.include,
      cacheDir: parsed.values['cache-dir'] ? resolve(io.cwd, parsed.values['cache-dir']) : undefined,
      cachePath: parsed.values.cache ? resolve(io.cwd, parsed.values.cache) : undefined,
      noCache: parsed.values['no-cache'],
      receiptPath: parsed.values['no-receipt'] ? null : (parsed.values.receipt ? resolve(io.cwd, parsed.values.receipt) : undefined),
      receiptTime: receiptTimeFrom(io.env ?? process.env),
      receiptSigner: parsed.values['no-receipt'] ? undefined : receiptSignerFrom(loadReceiptKey(io, parsed.values['receipt-key-file'])),
      docSummaries: parsed.values['doc-summaries'] === true && parsed.values['no-doc-summaries'] !== true,
      verbose: parsed.values.verbose,
      strict: parsed.values.strict,
      strictArchitecture: parsed.values['strict-architecture'],
      configPath: parsed.values.config,
      limits
    }
    const resolved = await resolveScanTarget(targetArg, {
      branch: parsed.values.branch,
      cwd: io.cwd
    })
    let cleanupClone = resolved.cleanup
    const onInterrupt = () => {
      void cleanupClone().finally(() => process.exit(EXIT.interrupted))
    }
    process.once('SIGINT', onInterrupt)
    let output
    try {
      output = await scanRepository(resolved.path, scanOptions)
    } catch (error) {
      if (outDir !== undefined && parsed.values.out && error && typeof error === 'object' && 'code' in error && error.code === 'ENOTDIR') {
        await checkScanOutputDirectory(outDir, parsed.values.out)
      }
      throw error
    } finally {
      process.off('SIGINT', onInterrupt)
      await cleanupClone()
      cleanupClone = async () => undefined
    }
    const summary = output.run.redactions > 0 ? `${output.summary}\nredactions: ${output.run.redactions}` : output.summary
    const fixSuggestions = parsed.values.fixes ? fixSuggestionsFor(output.graph) : undefined
    if (parsed.values.json) {
      io.stdout(`${JSON.stringify({ ...output.run, coverage: output.graph.coverage, ...(fixSuggestions ? { fixSuggestions } : {}) })}\n`)
      io.stderr(`${escapeTerminalMultiline(summary)}\n`)
    } else {
      io.stdout(`${escapeTerminalMultiline(summary)}\n`)
      io.stdout(`${escapeTerminal(`wrote ${output.graphPath}`)}\n`)
      if (output.receiptPath) io.stdout(`${escapeTerminal(`wrote ${output.receiptPath}${output.receipt?.signature ? ' (signed)' : ''}`)}\n`)
    }
    if (fixSuggestions) {
      // With --json, stdout stays pure JSON, so the human section goes to stderr beside the summary.
      const write = parsed.values.json ? io.stderr : io.stdout
      write(`${escapeTerminalMultiline(formatFixSuggestions(fixSuggestions))}\n`)
    }
    if (output.strictFailures.length > 0) {
      io.stderr(`${escapeTerminalLines(output.strictFailures)}\n`)
      return EXIT.strict
    }
    if (parsed.values.report) {
      const hasGit = await access(join(resolved.path, '.git')).then(() => true).catch(() => false)
      let changeScope
      if (scopeRequested) {
        const inputs = await loadChangeScopeInputs(io.cwd, resolved.path, scopeSource)
        try {
          const baseGraph = await loadBaseGraph(io.cwd, resolved.path, scopeSource)
          const result = checkChangeScope(output.graph, inputs.plan, inputs.changes, { baseGraph })
          changeScope = changeScopePayload(result, inputs)
        } catch (error) {
          if (error instanceof ChangeScopeUsageError) throw new UsageError(error.message)
          throw error
        }
      }
      const report = await runScanAnalysis({
        rootDir: resolved.path,
        graph: output.graph,
        hasGit,
        ...(changeScope ? { changeScope } : {})
      })
      const reportPath = join(dirname(output.graphPath), 'report.json')
      await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
      if (!parsed.values.json) {
        io.stdout(`${escapeTerminal(`wrote ${reportPath}`)}\n`)
      }
    }
    return EXIT.ok
  } catch (error) {
    const code = exitCodeFor(error)
    const message = error instanceof Error ? error.message : String(error)
    io.stderr(`${escapeTerminalMultiline(message)}\n`)
    return code
  }
}
