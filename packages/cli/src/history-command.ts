import { readFile, stat, writeFile, mkdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import {
  CLI_BIN,
  GRAPH_FILE,
  HISTORY_DEFAULTS,
  OUT_DIR,
  PRODUCT_NAME,
  computeHistoryInsights,
  escapeTerminal,
  parseHistoryLog,
  readGraph,
  type Graph,
  type HistoryInsights
} from '@atlasmith/engine'
import { hashGitAuthorEmail, readGitHistoryLog } from '@atlasmith/scan-analysis'
import { UsageError, type RunIo } from './cli-io.js'
import { escapeTerminalMultiline } from './terminal.js'

export function historyUsage(): string {
  return (
    `Usage: ${CLI_BIN} history [dir] [--since <days|date>] [--max-commits <n>] [--limit <n>] ` +
    '[--graph <graph.json>] [--no-graph] [--format text|json] [--json] [--show-emails] [--out <path>]'
  )
}

export interface HistoryCommandOptions {
  dir: string
  sinceDays?: number
  since?: string
  maxCommits: number
  limit: number
  graphPath?: string
  noGraph: boolean
  showEmails: boolean
  format: 'text' | 'json'
  out?: string
}

const DATE_LIKE = /^\d{4}-\d{2}-\d{2}(?:[T ].*)?$/

export function parseHistoryArgs(args: readonly string[], cwd: string): HistoryCommandOptions {
  let parsed
  try {
    parsed = parseArgs({
      args: [...args],
      allowPositionals: true,
      strict: true,
      options: {
        since: { type: 'string' },
        'max-commits': { type: 'string' },
        limit: { type: 'string' },
        graph: { type: 'string' },
        'no-graph': { type: 'boolean' },
        format: { type: 'string' },
        'show-emails': { type: 'boolean' },
        json: { type: 'boolean' },
        out: { type: 'string' },
        help: { type: 'boolean', short: 'h' }
      }
    })
  } catch (error) {
    throw new UsageError('history: ' + (error instanceof Error ? error.message : String(error)))
  }
  if (parsed.values.help) throw new UsageError(historyUsage())
  if (parsed.positionals.length > 1) throw new UsageError('history: expected at most one directory. ' + historyUsage())
  const positive = (value: string | undefined, name: string, fallback: number, max: number): number => {
    if (value === undefined) return fallback
    const n = Number(value)
    if (!Number.isInteger(n) || n < 1 || n > max) throw new UsageError(`history: --${name} expects an integer between 1 and ${max}`)
    return n
  }
  const options: HistoryCommandOptions = {
    dir: resolve(cwd, parsed.positionals[0] ?? '.'),
    maxCommits: positive(parsed.values['max-commits'], 'max-commits', HISTORY_DEFAULTS.maxCommits, 100_000),
    limit: positive(parsed.values.limit, 'limit', HISTORY_DEFAULTS.limit, 1000),
    noGraph: parsed.values['no-graph'] === true,
    showEmails: parsed.values['show-emails'] === true,
    format: parsed.values.json ? 'json' : 'text'
  }
  if (parsed.values.format !== undefined) {
    if (parsed.values.format !== 'text' && parsed.values.format !== 'json') throw new UsageError('history: --format expects text or json')
    options.format = parsed.values.format
  }
  if (parsed.values.since !== undefined) {
    const since = parsed.values.since.trim()
    if (/^\d+$/.test(since)) options.sinceDays = positive(since, 'since', HISTORY_DEFAULTS.windowDays, 36_500)
    else if (DATE_LIKE.test(since) && !Number.isNaN(Date.parse(since))) options.since = since
    else throw new UsageError('history: --since expects a number of days or a date (YYYY-MM-DD)')
  } else options.sinceDays = HISTORY_DEFAULTS.windowDays
  if (parsed.values.graph !== undefined) options.graphPath = resolve(cwd, parsed.values.graph)
  if (parsed.values.out !== undefined) {
    if (parsed.values.out.trim() === '') throw new UsageError('history: --out requires a non-empty path')
    options.out = resolve(cwd, parsed.values.out)
  }
  return options
}

async function loadGraphIfPresent(path: string): Promise<Graph | null> {
  try {
    if (!(await stat(path)).isFile()) return null
    return readGraph(await readFile(path, 'utf8')).graph
  } catch {
    return null
  }
}

interface BuildHistoryOptions {
  dir: string
  sinceDays?: number
  since?: string
  maxCommits?: number
  limit?: number
  graphPath?: string
  noGraph?: boolean
  now?: () => Date
}

/** Compute history insights with hashed author emails (shared by the CLI command and the MCP tool). */
export async function buildHistoryInsights(options: BuildHistoryOptions): Promise<HistoryInsights> {
  return loadHistoryInsights(options, false)
}

async function loadHistoryInsights(options: BuildHistoryOptions, showEmails: boolean): Promise<HistoryInsights> {
  const read = await readGitHistoryLog({
    dir: options.dir,
    ...(options.since !== undefined ? { since: options.since } : { sinceDays: options.sinceDays ?? HISTORY_DEFAULTS.windowDays }),
    maxCommits: options.maxCommits ?? HISTORY_DEFAULTS.maxCommits,
    ...(options.now ? { now: options.now } : {})
  })
  let graph: Graph | null = null
  if (read.available && !options.noGraph) {
    const candidates = options.graphPath ? [options.graphPath] : [join(read.repoRoot ?? options.dir, OUT_DIR, GRAPH_FILE)]
    for (const candidate of candidates) {
      graph = await loadGraphIfPresent(candidate)
      if (graph) break
    }
  }
  const commits = read.available ? parseHistoryLog(read.log) : []
  return computeHistoryInsights(commits, {
    root: read.repoRoot ?? options.dir,
    sinceDays: read.sinceDays,
    since: read.since,
    maxCommits: read.maxCommits,
    ...(options.limit !== undefined ? { limit: options.limit } : {}),
    trackedFiles: read.trackedFiles ? new Set(read.trackedFiles) : null,
    graph,
    shallow: read.shallow,
    hashAuthorEmail: hashGitAuthorEmail,
    showEmails,
    warnings: read.warnings,
    available: read.available
  })
}

const pct = (v: number): string => Math.round(v * 100) + '%'

export function formatHistoryText(result: HistoryInsights): string {
  const lines: string[] = []
  lines.push(`${PRODUCT_NAME} git-history insights: ${result.root}`)
  const window = result.window.sinceDays !== null ? `last ${result.window.sinceDays} days` : `since ${result.window.since ?? ''}`
  lines.push(
    `Window: ${window} (cap ${result.window.maxCommits} commits) | commits analysed: ${result.commitsAnalysed}${result.truncated ? ' (truncated)' : ''}` +
      ` | files: ${result.filesAnalysed} | project bus factor: ${result.projectBusFactor ?? 'n/a'} | graph: ${result.graphLoaded ? 'loaded' : 'not loaded'}`
  )
  for (const warning of result.warnings) lines.push(`Warning [${warning.code}]: ${warning.message}`)
  if (!result.available) return lines.join('\n') + '\n'

  lines.push('', 'Risky files (churn x graph hotspot):')
  if (result.riskyFiles.length === 0) lines.push('  (none)')
  for (const row of result.riskyFiles) {
    lines.push(
      `  ${String(row.risk).padStart(3)}  ${row.path}  (commits ${row.commits}, hotspot ${row.hotspotScore ?? 'n/a'}${row.graphHotspot ? ', graph hotspot >= ' + result.thresholds.graphHotspotThreshold : ''})`
    )
  }
  lines.push('', 'Churn (most changed files):')
  if (result.churn.length === 0) lines.push('  (none)')
  for (const row of result.churn) {
    lines.push(`  ${row.commits} commits  +${row.added}/-${row.deleted}  ${row.path}  (last ${row.lastTouched.slice(0, 10)})`)
  }
  lines.push('', `Co-change pairs (support >= ${result.thresholds.coChangeMinSupport}, confidence >= ${result.thresholds.coChangeMinConfidence}):`)
  if (result.coChange.length === 0) lines.push('  (none)')
  for (const row of result.coChange) {
    const link = row.noImportEdge === null ? '' : row.noImportEdge ? '  [no import edge]' : '  [linked by import]'
    lines.push(`  ${row.support} shared  ${pct(row.confidence)}  ${row.a} <-> ${row.b}${link}`)
  }
  lines.push('', `Bus factor (one author >= ${pct(result.thresholds.busFactorShare)} of commits, >= ${result.thresholds.busFactorMinCommits} commits):`)
  if (result.busFactor.length === 0) lines.push('  (none)')
  for (const row of result.busFactor) {
    lines.push(`  ${row.path}  ${row.topAuthor.name} <${row.topAuthor.email !== undefined ? row.topAuthor.email : 'email-hash:' + (row.topAuthor.id ?? '')}> ${pct(row.topAuthor.share)} of ${row.commits} commits (${row.authors} author${row.authors === 1 ? '' : 's'})`)
  }
  lines.push('', `Bug-fix hotspots (fix commits >= ${result.thresholds.fixMinCommits}):`)
  if (result.fixHotspots.length === 0) lines.push('  (none)')
  for (const row of result.fixHotspots) {
    lines.push(`  ${row.fixCommits} fix commits of ${row.commits} (${pct(row.fixShare)})  ${row.path}`)
  }
  return lines.join('\n') + '\n'
}

export async function runHistory(args: readonly string[], io: RunIo): Promise<number> {
  const options = parseHistoryArgs(args, io.cwd)
  try {
    if (!(await stat(options.dir)).isDirectory()) throw new UsageError(`history: not a directory: ${options.dir}`)
  } catch (error) {
    if (error instanceof UsageError) throw error
    throw new UsageError(`history: cannot read directory: ${options.dir}`)
  }
  const result = await loadHistoryInsights(options, options.showEmails)
  const output = options.format === 'json' ? JSON.stringify(result, null, 2) + '\n' : formatHistoryText(result)
  if (options.out !== undefined) {
    try {
      await mkdir(dirname(options.out), { recursive: true })
      await writeFile(options.out, output, 'utf8')
    } catch {
      throw new UsageError(`history: cannot write ${options.out}`)
    }
    io.stdout(escapeTerminal(`Wrote ${options.out}`) + '\n')
    return 0
  }
  io.stdout(escapeTerminalMultiline(output.replace(/\n$/, '')) + '\n')
  return 0
}
