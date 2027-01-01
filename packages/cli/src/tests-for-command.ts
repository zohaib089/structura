import { readFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import {
  CLI_BIN,
  GRAPH_FILE,
  OUT_DIR,
  escapeTerminal,
  findImpactedTests,
  parseGitNameStatus,
  readGraph,
  type ChangedFile,
  type Graph,
  type ImpactedTestsResult
} from '@atlasmith/engine'
import { GitRangeError, readGitBaseChanges } from '@atlasmith/scan-analysis'
import { EXIT, UsageError, type RunIo } from './cli-io.js'
import { escapeTerminalLines } from './terminal.js'

const usage = (): string =>
  'usage: ' + CLI_BIN + ' tests-for (<file>... | --base <ref>) [--depth <n>] [--limit <n>] [--graph <path>] [--format text|json|paths] [--json]'

function integerFlag(value: string | undefined, flag: string): number | undefined {
  if (value === undefined) return undefined
  if (!/^[0-9]+$/.test(value) || value === '0') throw new UsageError(flag + ' expects a positive integer')
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed)) throw new UsageError(flag + ' is out of range')
  return parsed
}

/** Flatten git changes; include old paths so a graph scanned before the change still finds dependents. */
export function impactedTestsFromChanges(
  graph: Graph,
  changes: readonly ChangedFile[],
  options: { depth?: number; limit?: number } = {}
): ImpactedTestsResult {
  const paths: string[] = []
  const deleted: string[] = []
  for (const change of changes) {
    if (change.path.startsWith(OUT_DIR + '/')) continue
    if (change.status === 'deleted') {
      deleted.push(change.path)
      paths.push(change.path)
    } else {
      paths.push(change.path)
      if (change.oldPath !== undefined) {
        paths.push(change.oldPath)
        deleted.push(change.oldPath)
      }
    }
  }
  return findImpactedTests(graph, paths, { ...options, deleted })
}

export async function runTestsFor(argv: readonly string[], io: RunIo): Promise<number> {
  let parsed
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        base: { type: 'string' },
        depth: { type: 'string' },
        limit: { type: 'string' },
        graph: { type: 'string' },
        format: { type: 'string' },
        json: { type: 'boolean', default: false }
      }
    })
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error))
  }
  const values = parsed.values
  if ((values.base === undefined && parsed.positionals.length === 0) || (values.base !== undefined && parsed.positionals.length > 0)) {
    throw new UsageError(usage())
  }
  let format: 'text' | 'json' | 'paths' = values.json ? 'json' : 'text'
  if (values.format !== undefined) {
    if (values.format !== 'text' && values.format !== 'json' && values.format !== 'paths') {
      throw new UsageError('tests-for: --format expects text, json or paths')
    }
    if (values.json && values.format !== 'json') throw new UsageError('tests-for: --json conflicts with --format ' + values.format)
    format = values.format
  }
  const depth = integerFlag(values.depth, '--depth')
  const limit = integerFlag(values.limit, '--limit')
  const options = {
    ...(depth !== undefined ? { depth } : {}),
    ...(limit !== undefined ? { limit } : {})
  }

  const graphPath = values.graph ?? join(io.cwd, OUT_DIR, GRAPH_FILE)
  const resolvedGraph = resolve(io.cwd, graphPath)
  let text: string
  try {
    text = readFileSync(resolvedGraph, 'utf8')
  } catch {
    throw new UsageError('cannot read graph: ' + graphPath)
  }
  const graph = readGraph(text).graph
  const graphDir = dirname(resolvedGraph)
  const root = basename(graphDir) === OUT_DIR ? dirname(graphDir) : io.cwd

  let result: ImpactedTestsResult
  if (values.base !== undefined) {
    let raw: string
    try {
      raw = await readGitBaseChanges(root, values.base)
    } catch (error) {
      if (error instanceof GitRangeError) throw new UsageError(error.message)
      throw error
    }
    result = impactedTestsFromChanges(graph, parseGitNameStatus(raw), options)
  } else {
    const files = parsed.positionals.map(file => {
      if (isAbsolute(file)) return relative(root, file)
      const node = graph.nodes.find(n => n.id === file)
      return node?.kind === 'file' ? node.path : file
    })
    result = findImpactedTests(graph, files, options)
  }

  if (format === 'json') {
    io.stdout(JSON.stringify(result, null, 2) + '\n')
    return EXIT.ok
  }
  if (format === 'paths') {
    // Plain, unchanged paths for piping. Refuse paths that would break the line protocol or inject terminal controls.
    for (const row of result.tests) {
      if (escapeTerminal(row.test) !== row.test || /[\u2028\u2029]/.test(row.test)) {
        throw new UsageError('tests-for: cannot print an unsafe path in --format paths: ' + escapeTerminal(row.test) + ' (use --format json)')
      }
    }
    if (result.truncated) {
      io.stderr(CLI_BIN + ' tests-for: showing ' + String(result.tests.length) + ' of ' + String(result.total) + ' impacted tests; raise --limit to see all\n')
    }
    if (result.tests.length > 0) io.stdout(result.tests.map(row => row.test).join('\n') + '\n')
    return EXIT.ok
  }

  const lines: string[] = [
    'Impacted tests (' + String(result.total) + ') for ' + String(result.changedFiles.length) + ' changed file' + (result.changedFiles.length === 1 ? '' : 's') + ' (depth limit ' + String(result.depthLimit) + ')'
  ]
  if (result.tests.length === 0) lines.push('  (none)')
  for (const row of result.tests) lines.push('  distance ' + String(row.distance) + ': ' + row.test + (row.distance > 0 ? '  [' + row.path.join(' -> ') + ']' : ''))
  if (result.truncated) lines.push('  ...showing ' + String(result.tests.length) + ' of ' + String(result.total) + '; raise --limit to see all')
  if (result.unknownFiles.length > 0) lines.push('Not in graph: ' + result.unknownFiles.join(', '))
  io.stdout(escapeTerminalLines(lines) + '\n')
  return EXIT.ok
}
