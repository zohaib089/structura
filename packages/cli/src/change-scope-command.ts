import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import {
  CLI_BIN,
  GRAPH_FILE,
  OUT_DIR,
  ChangeScopeUsageError,
  checkChangeScope,
  normalizePlan,
  parseChangePlan,
  parseGitNameStatus,
  parseUnifiedDiff,
  readGraph,
  scanRepository,
  type ChangeScopeResult,
  type ChangedFile,
  type Graph
} from '@atlasmith/engine'
import { GitRangeError, readGitRangeNameStatus, type ChangeScopePayload } from '@atlasmith/scan-analysis'
import { GitRefError, exportGitRef, limitsFromEnv } from '@atlasmith/source-ingest'
import { EXIT, UsageError, type RunIo } from './run.js'
import { escapeTerminalLines } from './terminal.js'

export interface ChangeScopeSource {
  planFiles: readonly string[]
  planEntries: readonly string[]
  diffFile?: string
  range?: string
  /** graph.json of the tree before the change. */
  baseGraphFile?: string
  /** Git ref of the tree before the change: exported read-only with git archive, scanned, and removed. */
  baseRef?: string
}

export function changeScopeUsage(): string {
  return 'usage: ' + CLI_BIN + ' change-scope [<path|glob>...] [--plan <file>] (--diff <file> | --range <base..head>) [--graph <path>] [--base-graph <graph.json> | --base <ref>] [--depth <n>] [--top <n>] [--json] [--warn-only]'
}

function integerFlag(value: string | undefined, flag: string): number | undefined {
  if (value === undefined) return undefined
  if (!/^[0-9]+$/.test(value) || value === '0') throw new UsageError(flag + ' expects a positive integer')
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed)) throw new UsageError(flag + ' is out of range')
  return parsed
}

function readTextFile(cwd: string, path: string, label: string): string {
  try {
    return readFileSync(resolve(cwd, path), 'utf8')
  } catch {
    throw new UsageError('cannot read ' + label + ': ' + path)
  }
}

/** Validate the plan and change-set flags without reading anything. Shared by the command and "scan --report". */
export function assertChangeScopeSource(source: ChangeScopeSource, messages: { plan: string; change: string }): void {
  if (source.planFiles.length === 0 && source.planEntries.length === 0) throw new UsageError(messages.plan)
  if (source.diffFile !== undefined && source.range !== undefined) {
    throw new UsageError('give a diff file or a range, not both')
  }
  if (source.diffFile === undefined && source.range === undefined) throw new UsageError(messages.change)
}

/**
 * The base graph, when one was asked for: read from --base-graph, or built by exporting --base <ref> with a read-only
 * "git archive" into a temporary directory and scanning it there. Nothing is checked out and the working tree is not touched.
 */
export async function loadBaseGraph(cwd: string, rootDir: string, source: ChangeScopeSource): Promise<Graph | undefined> {
  if (source.baseGraphFile !== undefined && source.baseRef !== undefined) {
    throw new UsageError('give --base-graph or --base, not both')
  }
  if (source.baseGraphFile !== undefined) return readGraphAt(cwd, source.baseGraphFile, 'base graph')
  if (source.baseRef === undefined) return undefined
  let exported
  try {
    exported = await exportGitRef(rootDir, source.baseRef, limitsFromEnv())
  } catch (error) {
    if (error instanceof GitRefError) throw new UsageError('--base is not a git ref in ' + rootDir + ': ' + source.baseRef)
    throw error
  }
  const out = mkdtempSync(join(tmpdir(), 'change-scope-base-'))
  try {
    const output = await scanRepository(exported.directory, { outDir: out, metaPath: null, noCache: true })
    return readGraph(output.graphJson).graph
  } finally {
    rmSync(out, { recursive: true, force: true })
    await exported.cleanup()
  }
}

/** Read the plan and change set. A range is resolved with a read-only "git diff" inside rootDir. */
export async function loadChangeScopeInputs(
  cwd: string,
  rootDir: string,
  source: ChangeScopeSource
): Promise<{ plan: string[]; changes: ChangedFile[]; kind: 'range' | 'diff'; range?: string }> {
  try {
    const entries = [...source.planEntries]
    for (const file of source.planFiles) entries.push(...parseChangePlan(readTextFile(cwd, file, 'plan')))
    const plan = normalizePlan(entries)
    if (source.range !== undefined) {
      const changes = parseGitNameStatus(await readGitRangeNameStatus(rootDir, source.range))
      return { plan, changes, kind: 'range', range: source.range }
    }
    const changes = parseUnifiedDiff(readTextFile(cwd, source.diffFile as string, 'diff'))
    return { plan, changes, kind: 'diff' }
  } catch (error) {
    if (error instanceof ChangeScopeUsageError || error instanceof GitRangeError) throw new UsageError(error.message)
    throw error
  }
}

export function changeScopePayload(
  result: ChangeScopeResult,
  source: { kind: 'range' | 'diff'; range?: string }
): ChangeScopePayload {
  return {
    source: source.range === undefined ? { kind: source.kind } : { kind: source.kind, range: source.range },
    plan: result.plan,
    changedFiles: result.changedFiles,
    depthLimit: result.depthLimit,
    inPlan: result.inPlan,
    outOfPlan: result.outOfPlan,
    untouchedPlan: result.untouchedPlan
  }
}

const STATUS_LETTER = { added: 'A', modified: 'M', deleted: 'D', renamed: 'R' } as const

function describe(change: ChangedFile): string {
  const path = change.oldPath === undefined ? change.path : change.oldPath + ' -> ' + change.path
  return STATUS_LETTER[change.status] + ' ' + path
}

function formatChangeScopeHumanLines(result: ChangeScopeResult): string[] {
  const lines = [
    'change scope: ' + String(result.changedFiles) + ' changed, ' + String(result.inPlan.length) + ' in plan, ' + String(result.outOfPlan.length) + ' outside plan'
  ]
  if (result.outOfPlan.length > 0) {
    lines.push('', 'outside plan:')
    for (const change of result.outOfPlan) {
      const impact = change.impact
      const from = impact.radiusFrom === 'head' ? '' : ' from the ' + (impact.radiusFrom === 'base' ? 'base' : 'head and base') + ' graph'
      const radius = impact.inGraph
        ? 'dependents: ' + String(impact.direct.count) + ' direct, ' + String(impact.transitive.count) + ' transitive (depth ' + String(result.depthLimit) + ')' + from
        : 'not in graph'
      lines.push('  ' + describe(change) + '  [' + radius + ']')
      if (impact.direct.top.length > 0) lines.push('    direct: ' + impact.direct.top.join(', ') + (impact.direct.count > impact.direct.top.length ? ', ...' : ''))
      if (impact.transitive.top.length > 0) lines.push('    transitive: ' + impact.transitive.top.join(', ') + (impact.transitive.count > impact.transitive.top.length ? ', ...' : ''))
    }
  }
  if (result.untouchedPlan.length > 0) {
    lines.push('', 'plan entries not touched (info):')
    for (const entry of result.untouchedPlan) lines.push('  ' + entry)
  }
  return lines
}

export function formatChangeScopeHuman(result: ChangeScopeResult): string {
  return formatChangeScopeHumanLines(result).join('\n')
}

export async function runChangeScope(argv: readonly string[], io: RunIo): Promise<number> {
  let parsed
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        plan: { type: 'string', multiple: true },
        diff: { type: 'string' },
        range: { type: 'string' },
        graph: { type: 'string' },
        'base-graph': { type: 'string' },
        base: { type: 'string' },
        depth: { type: 'string' },
        top: { type: 'string' },
        json: { type: 'boolean', default: false },
        'warn-only': { type: 'boolean', default: false }
      }
    })
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && String((error as { code: string }).code).startsWith('ERR_PARSE_ARGS')) {
      const message = 'message' in error && typeof (error as { message: unknown }).message === 'string'
        ? (error as { message: string }).message
        : 'unknown option'
      throw new UsageError(message)
    }
    throw error
  }
  const source: ChangeScopeSource = {
    planFiles: parsed.values.plan ?? [],
    planEntries: parsed.positionals,
    diffFile: parsed.values.diff,
    range: parsed.values.range,
    baseGraphFile: parsed.values['base-graph'],
    baseRef: parsed.values.base
  }
  const usage = changeScopeUsage()
  assertChangeScopeSource(source, { plan: 'a plan is required\n' + usage, change: 'a change set is required\n' + usage })
  const depth = integerFlag(parsed.values.depth, '--depth')
  const top = integerFlag(parsed.values.top, '--top')
  const graphPath = parsed.values.graph ?? join(io.cwd, OUT_DIR, GRAPH_FILE)
  const graph = readGraphAt(io.cwd, graphPath)
  const inputs = await loadChangeScopeInputs(io.cwd, io.cwd, source)
  const baseGraph = await loadBaseGraph(io.cwd, io.cwd, source)
  let result: ChangeScopeResult
  try {
    result = checkChangeScope(graph, inputs.plan, inputs.changes, { depth, top, baseGraph })
  } catch (error) {
    if (error instanceof ChangeScopeUsageError) throw new UsageError(error.message)
    throw error
  }
  if (parsed.values.json) {
    io.stdout(JSON.stringify(result) + '\n')
  } else {
    io.stdout(escapeTerminalLines(formatChangeScopeHumanLines(result)) + '\n')
  }
  if (result.outOfPlan.length > 0) {
    if (parsed.values['warn-only']) {
      io.stderr('warning: ' + String(result.outOfPlan.length) + ' file(s) changed outside the plan\n')
      return EXIT.ok
    }
    return EXIT.scope
  }
  return EXIT.ok
}

function readGraphAt(cwd: string, graphPath: string, label = 'graph'): Graph {
  return readGraph(readTextFile(cwd, graphPath, label)).graph
}
