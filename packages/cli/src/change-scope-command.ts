import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import {
  CLI_BIN,
  GRAPH_FILE,
  OUT_DIR,
  ChangeScopeUsageError,
  checkChangeScope,
  escapeTerminal,
  normalizePlan,
  parseChangePlan,
  parseGitNameStatus,
  parseUnifiedDiff,
  readGraph,
  type ChangeScopeResult,
  type ChangedFile,
  type Graph
} from '@atlasmith/engine'
import { GitRangeError, readGitRangeNameStatus, type ChangeScopePayload } from '@atlasmith/scan-analysis'
import { EXIT, UsageError, type RunIo } from './run.js'

export interface ChangeScopeSource {
  planFiles: readonly string[]
  planEntries: readonly string[]
  diffFile?: string
  range?: string
}

export function changeScopeUsage(): string {
  return 'usage: ' + CLI_BIN + ' change-scope [<path|glob>...] [--plan <file>] (--diff <file> | --range <base..head>) [--graph <path>] [--depth <n>] [--top <n>] [--json] [--warn-only]'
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

export function formatChangeScopeHuman(result: ChangeScopeResult): string {
  const lines = [
    'change scope: ' + String(result.changedFiles) + ' changed, ' + String(result.inPlan.length) + ' in plan, ' + String(result.outOfPlan.length) + ' outside plan'
  ]
  if (result.outOfPlan.length > 0) {
    lines.push('', 'outside plan:')
    for (const change of result.outOfPlan) {
      const impact = change.impact
      const radius = impact.inGraph
        ? 'dependents: ' + String(impact.direct.count) + ' direct, ' + String(impact.transitive.count) + ' transitive (depth ' + String(result.depthLimit) + ')'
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
  return lines.join('\n')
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
    range: parsed.values.range
  }
  const usage = changeScopeUsage()
  assertChangeScopeSource(source, { plan: 'a plan is required\n' + usage, change: 'a change set is required\n' + usage })
  const depth = integerFlag(parsed.values.depth, '--depth')
  const top = integerFlag(parsed.values.top, '--top')
  const graphPath = parsed.values.graph ?? join(io.cwd, OUT_DIR, GRAPH_FILE)
  const graph = readGraphAt(io.cwd, graphPath)
  const inputs = await loadChangeScopeInputs(io.cwd, io.cwd, source)
  let result: ChangeScopeResult
  try {
    result = checkChangeScope(graph, inputs.plan, inputs.changes, { depth, top })
  } catch (error) {
    if (error instanceof ChangeScopeUsageError) throw new UsageError(error.message)
    throw error
  }
  if (parsed.values.json) {
    io.stdout(JSON.stringify(result) + '\n')
  } else {
    io.stdout(escapeTerminal(formatChangeScopeHuman(result)) + '\n')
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

function readGraphAt(cwd: string, graphPath: string): Graph {
  return readGraph(readTextFile(cwd, graphPath, 'graph')).graph
}
