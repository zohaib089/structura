import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { GitRefError, exportGitRef, limitsFromEnv } from '@atlasmith/source-ingest'
import {
  CLI_BIN,
  diffGraphs,
  readGraph,
  scanRepository,
  type Graph,
  type GraphDiff,
  type GraphDiffModule
} from '@atlasmith/engine'
import { EXIT, UsageError, type RunIo } from './run.js'
import { escapeTerminalLines } from './terminal.js'

/** Lines of added or removed edges shown in the human report before it says "N more". The JSON output is never cut. */
const HUMAN_EDGE_LIMIT = 50

function integerFlag(value: string | undefined, flag: string): number | undefined {
  if (value === undefined) return undefined
  if (!/^[0-9]+$/.test(value) || value === '0') throw new UsageError(`${flag} expects a positive integer`)
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed)) throw new UsageError(`${flag} is out of range`)
  return parsed
}

async function scanDirectory(dir: string): Promise<Graph> {
  const out = mkdtempSync(join(tmpdir(), 'arch-diff-out-'))
  try {
    const output = await scanRepository(dir, { outDir: out, metaPath: null, noCache: true })
    return readGraph(output.graphJson).graph
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
}

/**
 * A `--base` / `--head` value is, in order: a graph.json file, a directory (scanned in place), or a git ref in the
 * repository at the current directory (exported with `git archive` into a temporary directory and scanned there).
 * Nothing is checked out, and the working tree is never modified.
 */
async function loadGraphInput(spec: string, flag: string, cwd: string): Promise<Graph> {
  const path = resolve(cwd, spec)
  if (existsSync(path)) {
    const stat = statSync(path)
    if (stat.isDirectory()) return scanDirectory(path)
    let text: string
    try {
      text = readFileSync(path, 'utf8')
    } catch {
      throw new UsageError(`cannot read ${flag}: ${spec}`)
    }
    return readGraph(text).graph
  }
  let exported
  try {
    exported = await exportGitRef(cwd, spec, limitsFromEnv())
  } catch (error) {
    if (error instanceof GitRefError) throw new UsageError(`${flag} is not a graph.json, a directory, or a git ref in ${cwd}: ${spec}`)
    throw error
  }
  try {
    return await scanDirectory(exported.directory)
  } finally {
    await exported.cleanup()
  }
}

function signed(value: number): string {
  return value > 0 ? `+${value}` : String(value)
}

function cell(value: number | null): string {
  return value === null ? '-' : String(value)
}

function moduleLine(row: GraphDiffModule): string {
  const part = (label: string, metric: GraphDiffModule['fanIn']): string => `${label} ${cell(metric.base)}->${cell(metric.head)} (${signed(metric.delta)})`
  return `  ${row.module}: ${part('fan-in', row.fanIn)}, ${part('fan-out', row.fanOut)}, ${part('instability', row.instability)}`
}

function limited(lines: string[], limit: number): string[] {
  return lines.length <= limit ? lines : [...lines.slice(0, limit), `  ... ${lines.length - limit} more`]
}

function formatDiffHumanLines(diff: GraphDiff): string[] {
  const { summary } = diff
  const edgeLine = (sign: '+' | '-') => (edge: GraphDiff['edges']['added'][number]) => `  ${sign} ${edge.from} -> ${edge.to}${edge.type === 'reexports' ? ' (reexport)' : ''}`
  const lines = [
    `Architecture diff (base ${diff.base.schemaVersion} -> head ${diff.head.schemaVersion})`,
    `files ${diff.base.files} -> ${diff.head.files}, dependencies ${diff.base.dependencies} -> ${diff.head.dependencies}`,
    '',
    `Dependencies: +${summary.edgesAdded} added, -${summary.edgesRemoved} removed`,
    ...limited(diff.edges.added.map(edgeLine('+')), HUMAN_EDGE_LIMIT),
    ...limited(diff.edges.removed.map(edgeLine('-')), HUMAN_EDGE_LIMIT),
    '',
    `Cycles: ${summary.cyclesIntroduced} new, ${summary.cyclesResolved} resolved`,
    ...diff.cycles.introduced.map(cycle => `  + ${cycle.join(' <-> ')}`),
    ...diff.cycles.resolved.map(cycle => `  - ${cycle.join(' <-> ')}`),
    '',
    `Rule violations: ${summary.violationsIntroduced} new, ${summary.violationsFixed} fixed${diff.base.architecture && diff.head.architecture ? '' : ' (architecture config missing on one side)'}`,
    ...diff.violations.introduced.map(item => `  + ${item.from} -> ${item.to} (${item.rule}) at ${item.file}:${item.line}`),
    ...diff.violations.fixed.map(item => `  - ${item.from} -> ${item.to} (${item.rule}) at ${item.file}:${item.line}`),
    '',
    `Coupling (${diff.moduleSource === 'declared' ? 'declared modules' : 'top-level folders'}): ${summary.modulesChanged} changed`,
    ...diff.modules.map(moduleLine)
  ]
  return lines
}

export function formatDiffHuman(diff: GraphDiff): string {
  return formatDiffHumanLines(diff).join('\n')
}

/** Reasons `--fail-on-*` flags trip, in a stable order. Empty when the diff passes. */
export function diffFailures(diff: GraphDiff, failOnCycles: boolean, failOnViolations: boolean): string[] {
  const failures: string[] = []
  if (failOnCycles && diff.summary.cyclesIntroduced > 0) failures.push(`${diff.summary.cyclesIntroduced} new import cycle(s)`)
  if (failOnViolations && diff.summary.violationsIntroduced > 0) failures.push(`${diff.summary.violationsIntroduced} new architecture violation(s)`)
  return failures
}

export async function runDiff(argv: readonly string[], io: RunIo): Promise<number> {
  let parsed
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        base: { type: 'string' },
        head: { type: 'string' },
        json: { type: 'boolean', default: false },
        'max-edges': { type: 'string' },
        'fail-on-new-cycles': { type: 'boolean', default: false },
        'fail-on-new-violations': { type: 'boolean', default: false }
      }
    })
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && typeof (error as { code: unknown }).code === 'string' && (error as { code: string }).code.startsWith('ERR_PARSE_ARGS')) {
      const message = 'message' in error && typeof (error as { message: unknown }).message === 'string' ? (error as { message: string }).message : 'invalid option'
      throw new UsageError(message)
    }
    throw error
  }
  if (parsed.positionals.length > 0 || parsed.values.base === undefined) {
    throw new UsageError(`usage: ${CLI_BIN} diff --base <ref|dir|graph.json> [--head <ref|dir|graph.json>] [--json] [--max-edges <n>] [--fail-on-new-cycles] [--fail-on-new-violations]`)
  }
  const maxEdges = integerFlag(parsed.values['max-edges'], '--max-edges')
  const base = await loadGraphInput(parsed.values.base, '--base', io.cwd)
  const head = await loadGraphInput(parsed.values.head ?? '.', '--head', io.cwd)
  const diff = diffGraphs(base, head, { maxEdges })
  if (parsed.values.json) io.stdout(`${JSON.stringify(diff)}\n`)
  else io.stdout(`${escapeTerminalLines(formatDiffHumanLines(diff))}\n`)
  const failures = diffFailures(diff, parsed.values['fail-on-new-cycles'] === true, parsed.values['fail-on-new-violations'] === true)
  if (failures.length > 0) {
    io.stderr(`${CLI_BIN} diff: failing on ${failures.join(' and ')}\n`)
    return EXIT.strict
  }
  return EXIT.ok
}
