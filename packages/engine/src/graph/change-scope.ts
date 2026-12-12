import ignore from 'ignore'
import { compareStrings, fileId } from './ids.js'
import { IMPACT_DEFAULT_DEPTH, IMPACT_MAX_DEPTH, walkFileImpact } from './impact.js'
import { indexNodes } from './resolve-ref.js'
import type { Graph, GraphNode } from './types.js'

/** Number of example dependent paths listed per radius bucket by default. */
export const CHANGE_SCOPE_DEFAULT_TOP = 5
export const CHANGE_SCOPE_MAX_TOP = 100

export type ChangeStatus = 'added' | 'modified' | 'deleted' | 'renamed'

export interface ChangedFile {
  /** Repo-relative POSIX path after the change (the old path for deletes). */
  path: string
  status: ChangeStatus
  /** Only for renames: the path before the change. */
  oldPath?: string
}

export interface ChangeScopeBucket {
  count: number
  /** First paths in (depth, path) order. */
  top: string[]
}

export interface ChangeScopeImpact {
  /** False when none of the change's paths is a file node in the graph (new files, or a graph from the other side of the change). */
  inGraph: boolean
  /**
   * Graph the radius came from: "head" (the scanned graph), "base" (the base graph only), or "head+base"
   * (a rename whose new path is in the head graph and whose old path is only in the base graph).
   * "head" when neither graph has the file.
   */
  radiusFrom: ChangeScopeRadiusFrom
  /** Files that import the changed file directly. */
  direct: ChangeScopeBucket
  /** Files reached through two or more import hops, within the depth limit. */
  transitive: ChangeScopeBucket
}

export interface OutOfPlanChange extends ChangedFile {
  impact: ChangeScopeImpact
}

export interface ChangeScopeResult {
  plan: string[]
  changedFiles: number
  depthLimit: number
  inPlan: ChangedFile[]
  outOfPlan: OutOfPlanChange[]
  /** Plan entries that matched no changed path. Informational only. */
  untouchedPlan: string[]
}

export interface ChangeScopeOptions {
  depth?: number
  top?: number
  /**
   * Graph of the tree before the change. Used only for paths that are missing from the head graph
   * (deleted files, and the old path of a rename), so they get a real impact radius.
   */
  baseGraph?: Graph
}

/** Which graph an impact radius was computed from. */
export type ChangeScopeRadiusFrom = 'head' | 'base' | 'head+base'

export class ChangeScopeUsageError extends Error {
  readonly exitCode = 2
  constructor(message: string) {
    super(message)
    this.name = 'ChangeScopeUsageError'
  }
}

function toPosix(value: string): string {
  return value.split('\\').join('/')
}

function normalizePlanEntry(raw: string): string | undefined {
  let entry = toPosix(raw.trim())
  while (entry.startsWith('./')) entry = entry.slice(2)
  while (entry.length > 1 && entry.endsWith('/')) entry = entry.slice(0, -1)
  if (entry === '' || entry === '.' || entry === '/') return undefined
  if (entry.startsWith('!')) throw new ChangeScopeUsageError('plan entries cannot be negated: "' + raw.trim() + '"')
  if (entry.split('/').includes('..')) throw new ChangeScopeUsageError('plan entries must stay inside the repo: "' + raw.trim() + '"')
  return entry.startsWith('/') ? entry.slice(1) : entry
}

/** Sorted, de-duplicated, normalised plan entries. Blank entries are dropped. */
export function normalizePlan(entries: readonly string[]): string[] {
  const out = new Set<string>()
  for (const raw of entries) {
    if (typeof raw !== 'string') throw new ChangeScopeUsageError('plan entries must be strings')
    const entry = normalizePlanEntry(raw)
    if (entry !== undefined) out.add(entry)
  }
  return [...out].sort(compareStrings)
}

/**
 * Parse a plan file: a JSON array of strings, a JSON object with a "plan" or "files" array,
 * or plain text with one path or glob per line ("#" starts a comment line).
 */
export function parseChangePlan(text: string): string[] {
  const trimmed = text.replace(/^\uFEFF/, '').trim()
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    let value: unknown
    try {
      value = JSON.parse(trimmed)
    } catch {
      throw new ChangeScopeUsageError('plan is not valid JSON')
    }
    const list = Array.isArray(value)
      ? value
      : value && typeof value === 'object'
        ? ((value as { plan?: unknown }).plan ?? (value as { files?: unknown }).files)
        : undefined
    if (!Array.isArray(list) || !list.every(item => typeof item === 'string')) {
      throw new ChangeScopeUsageError('plan JSON must be an array of strings or an object with a "plan" or "files" array')
    }
    return normalizePlan(list as string[])
  }
  return normalizePlan(trimmed.split(/\r?\n/).filter(line => !line.trim().startsWith('#')))
}

function entryMatches(entry: string, path: string): boolean {
  try {
    // Anchor at the repo root (gitignore semantics would otherwise match "a.ts" in any folder).
    const matcher = ignore().add('/' + entry)
    return matcher.ignores(path) || matcher.ignores(path + '/')
  } catch {
    return false
  }
}

/**
 * Does a normalised plan entry cover a repo-relative path? Entries are literal paths, directories
 * (covering everything below them) or globs ("*", "**", "?"), all anchored at the repo root.
 */
export function planEntryMatches(entry: string, path: string): boolean {
  return entryMatches(entry, path)
}

// ---------------------------------------------------------------------------
// Change sets

function decodeQuoted(value: string): string {
  if (!(value.length >= 2 && value.startsWith('"') && value.endsWith('"'))) return value
  const bytes: number[] = []
  const encoder = new TextEncoder()
  const body = value.slice(1, -1)
  const simple: Record<string, number> = { n: 10, t: 9, r: 13, a: 7, b: 8, f: 12, v: 11, '"': 34, '\\': 92 }
  for (let index = 0; index < body.length; index += 1) {
    const ch = body[index] as string
    if (ch !== '\\') {
      bytes.push(...encoder.encode(ch))
      continue
    }
    const next = body[index + 1] ?? ''
    const octal = body.slice(index + 1, index + 4)
    if (/^[0-7]{3}$/.test(octal)) {
      bytes.push(parseInt(octal, 8))
      index += 3
    } else if (next in simple) {
      bytes.push(simple[next] as number)
      index += 1
    } else {
      bytes.push(92)
    }
  }
  return new TextDecoder().decode(new Uint8Array(bytes))
}

function cleanDiffPath(raw: string, stripPrefix: 'a/' | 'b/' | undefined): string | null {
  let value = raw.replace(/\t.*$/, '')
  value = decodeQuoted(value.trim())
  if (value === '/dev/null') return null
  if (stripPrefix && value.startsWith(stripPrefix)) value = value.slice(2)
  value = toPosix(value)
  while (value.startsWith('./')) value = value.slice(2)
  return value
}

interface DiffRecord {
  git: boolean
  header?: { oldPath: string; newPath: string }
  oldPath?: string | null
  newPath?: string | null
  newFile: boolean
  deleted: boolean
  renameFrom?: string
  renameTo?: string
  copyTo?: string
}

function parseGitHeader(rest: string): { oldPath: string; newPath: string } | undefined {
  if (rest.startsWith('"')) {
    const match = /^("(?:[^"\\]|\\.)*") (.+)$/.exec(rest)
    if (!match) return undefined
    const oldPath = cleanDiffPath(match[1] as string, 'a/')
    const newPath = cleanDiffPath(match[2] as string, 'b/')
    return oldPath && newPath ? { oldPath, newPath } : undefined
  }
  const quotedSecond = /^(.+?) ("(?:[^"\\]|\\.)*")$/.exec(rest)
  if (quotedSecond && rest.startsWith('a/')) {
    const oldPath = cleanDiffPath(quotedSecond[1] as string, 'a/')
    const newPath = cleanDiffPath(quotedSecond[2] as string, 'b/')
    return oldPath && newPath ? { oldPath, newPath } : undefined
  }
  if (!rest.startsWith('a/')) return undefined
  const half = (rest.length - 5) / 2
  if (Number.isInteger(half) && half > 0) {
    const oldPart = rest.slice(2, 2 + half)
    const newPart = rest.slice(2 + half + 1 + 2)
    if (rest.slice(2 + half, 2 + half + 3) === ' b/' && oldPart === newPart) return { oldPath: oldPart, newPath: newPart }
  }
  const split = rest.indexOf(' b/')
  if (split === -1) return undefined
  return { oldPath: rest.slice(2, split), newPath: rest.slice(split + 3) }
}

function finishRecord(record: DiffRecord): ChangedFile | undefined {
  if (record.renameFrom !== undefined && record.renameTo !== undefined) {
    const from = cleanDiffPath(record.renameFrom, undefined)
    const to = cleanDiffPath(record.renameTo, undefined)
    if (from && to) return { path: to, status: 'renamed', oldPath: from }
  }
  if (record.copyTo !== undefined) {
    const to = cleanDiffPath(record.copyTo, undefined)
    if (to) return { path: to, status: 'added' }
  }
  const oldPath = record.oldPath !== undefined ? record.oldPath : record.header?.oldPath ?? null
  const newPath = record.newPath !== undefined ? record.newPath : record.header?.newPath ?? null
  if (record.newFile || (record.oldPath === null && newPath)) return newPath ? { path: newPath, status: 'added' } : undefined
  if (record.deleted || (record.newPath === null && oldPath)) return oldPath ? { path: oldPath, status: 'deleted' } : undefined
  if (oldPath && newPath && oldPath !== newPath) return { path: newPath, status: 'renamed', oldPath }
  const path = newPath ?? oldPath
  return path ? { path, status: 'modified' } : undefined
}

function sortChanges(changes: ChangedFile[]): ChangedFile[] {
  const seen = new Set<string>()
  const unique: ChangedFile[] = []
  for (const change of changes) {
    const key = [change.status, change.oldPath ?? '', change.path].join('\0')
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(change)
  }
  return unique.sort((left, right) =>
    compareStrings(left.path, right.path)
    || compareStrings(left.oldPath ?? '', right.oldPath ?? '')
    || compareStrings(left.status, right.status))
}

/**
 * Extract the changed files from a unified diff: "git diff" output (including renames, copies,
 * deletes, mode-only and binary changes) or a plain "diff -u" with ---/+++ headers.
 * Hunk bodies are skipped by line count, so content that looks like a header is never misread.
 */
export function parseUnifiedDiff(text: string): ChangedFile[] {
  const lines = text.split(/\r?\n/)
  const changes: ChangedFile[] = []
  let record: DiffRecord | undefined
  let remainingOld = 0
  let remainingNew = 0
  const flush = (): void => {
    if (!record) return
    const change = finishRecord(record)
    if (change) changes.push(change)
    record = undefined
  }
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] as string
    if (remainingOld > 0 || remainingNew > 0) {
      if (line.startsWith('\\')) continue
      const lead = line[0]
      if (lead === '-') remainingOld -= 1
      else if (lead === '+') remainingNew -= 1
      else {
        remainingOld -= 1
        remainingNew -= 1
      }
      continue
    }
    if (line.startsWith('diff --git ')) {
      flush()
      record = { git: true, newFile: false, deleted: false }
      const header = parseGitHeader(line.slice('diff --git '.length))
      if (header) record.header = header
      continue
    }
    if (line.startsWith('diff --cc ') || line.startsWith('diff --combined ')) {
      flush()
      continue
    }
    if (line.startsWith('--- ')) {
      const next = lines[index + 1]
      if (next !== undefined && next.startsWith('+++ ')) {
        if (!record || !record.git) {
          flush()
          record = { git: false, newFile: false, deleted: false }
        }
        const rawOld = line.slice(4)
        const rawNew = next.slice(4)
        const cleanOld = cleanDiffPath(rawOld, undefined)
        const cleanNew = cleanDiffPath(rawNew, undefined)
        const strip = record.git || (cleanOld?.startsWith('a/') && cleanNew?.startsWith('b/'))
        record.oldPath = strip ? cleanDiffPath(rawOld, 'a/') : cleanOld
        record.newPath = strip ? cleanDiffPath(rawNew, 'b/') : cleanNew
        index += 1
        continue
      }
    }
    const hunk = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line)
    if (hunk) {
      remainingOld = hunk[1] === undefined ? 1 : Number(hunk[1])
      remainingNew = hunk[2] === undefined ? 1 : Number(hunk[2])
      continue
    }
    if (!record) continue
    if (line.startsWith('new file mode')) record.newFile = true
    else if (line.startsWith('deleted file mode')) record.deleted = true
    else if (line.startsWith('rename from ')) record.renameFrom = line.slice('rename from '.length)
    else if (line.startsWith('rename to ')) record.renameTo = line.slice('rename to '.length)
    else if (line.startsWith('copy to ')) record.copyTo = line.slice('copy to '.length)
  }
  flush()
  return sortChanges(changes)
}

/**
 * Parse the output of "git diff --name-status -z -M": NUL separated status letters and paths.
 * Copies count as additions, type changes as modifications. Unmerged entries are skipped.
 */
export function parseGitNameStatus(text: string): ChangedFile[] {
  const tokens = text.split('\0')
  if (tokens.at(-1) === '') tokens.pop()
  const changes: ChangedFile[] = []
  for (let index = 0; index < tokens.length;) {
    const status = (tokens[index] ?? '').trim()
    index += 1
    const letter = status[0]
    if (letter === 'R' || letter === 'C') {
      const from = tokens[index]
      const to = tokens[index + 1]
      index += 2
      if (from === undefined || to === undefined) break
      changes.push(letter === 'R' ? { path: toPosix(to), status: 'renamed', oldPath: toPosix(from) } : { path: toPosix(to), status: 'added' })
      continue
    }
    const path = tokens[index]
    index += 1
    if (path === undefined) break
    if (letter === 'A') changes.push({ path: toPosix(path), status: 'added' })
    else if (letter === 'D') changes.push({ path: toPosix(path), status: 'deleted' })
    else if (letter === 'M' || letter === 'T') changes.push({ path: toPosix(path), status: 'modified' })
  }
  return sortChanges(changes)
}

/** A plain list of touched paths (no diff available): each counts as modified. */
export function changesFromPaths(paths: readonly string[]): ChangedFile[] {
  const changes: ChangedFile[] = []
  for (const raw of paths) {
    if (typeof raw !== 'string') throw new ChangeScopeUsageError('changed paths must be strings')
    let path = toPosix(raw.trim())
    while (path.startsWith('./')) path = path.slice(2)
    if (path === '') continue
    changes.push({ path, status: 'modified' })
  }
  return sortChanges(changes)
}

// ---------------------------------------------------------------------------
// Core

function boundedInt(value: number | undefined, name: string, fallback: number, max: number): number {
  if (value === undefined || value === null) return fallback
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw new ChangeScopeUsageError(name + ' expects a positive integer')
  }
  if (value > max) throw new ChangeScopeUsageError(name + ' must be at most ' + String(max))
  return value
}

function pathsOf(change: ChangedFile): string[] {
  return change.oldPath !== undefined ? [change.oldPath, change.path] : [change.path]
}

function impactOf(
  graph: Graph,
  nodesById: Map<string, GraphNode>,
  change: ChangedFile,
  changedPaths: ReadonlySet<string>,
  depthLimit: number,
  top: number,
  base?: { graph: Graph; nodesById: Map<string, GraphNode> }
): ChangeScopeImpact {
  const best = new Map<string, number>()
  let inGraph = false
  let usedHead = false
  let usedBase = false
  for (const path of pathsOf(change)) {
    const id = fileId(path)
    let walkGraph = graph
    let walkNodes = nodesById
    if (nodesById.get(id)?.kind === 'file') {
      usedHead = true
    } else if (base !== undefined && base.nodesById.get(id)?.kind === 'file') {
      walkGraph = base.graph
      walkNodes = base.nodesById
      usedBase = true
    } else {
      continue
    }
    inGraph = true
    const walk = walkFileImpact(walkGraph, id, 'downstream', { depthLimit })
    for (const entry of walk.paths) {
      const leaf = entry.nodes.at(-1)
      const node = leaf === undefined ? undefined : walkNodes.get(leaf)
      if (node?.kind !== 'file' || changedPaths.has(node.path)) continue
      const known = best.get(node.path)
      if (known === undefined || entry.depth < known) best.set(node.path, entry.depth)
    }
  }
  const ordered = [...best.entries()].sort((left, right) => left[1] - right[1] || compareStrings(left[0], right[0]))
  const direct = ordered.filter(([, depth]) => depth === 1).map(([path]) => path)
  const transitive = ordered.filter(([, depth]) => depth > 1).map(([path]) => path)
  const radiusFrom: ChangeScopeRadiusFrom = usedBase ? (usedHead ? 'head+base' : 'base') : 'head'
  return {
    inGraph,
    radiusFrom,
    direct: { count: direct.length, top: direct.slice(0, top) },
    transitive: { count: transitive.length, top: transitive.slice(0, top) }
  }
}

/**
 * Compare a change set with a plan. Pure and deterministic: the same inputs always give the same
 * result, in a stable order (changes by path, plan entries in code-unit order, dependents by depth then path).
 * A rename is in plan only when both its old and new path are covered by the plan.
 * Impact radius reuses the graph's import/reexport walk (downstream = dependents).
 */
export function checkChangeScope(
  graph: Graph,
  planInput: readonly string[],
  changesInput: readonly ChangedFile[],
  options: ChangeScopeOptions = {}
): ChangeScopeResult {
  const depthLimit = boundedInt(options.depth, 'depth', IMPACT_DEFAULT_DEPTH, IMPACT_MAX_DEPTH)
  const top = boundedInt(options.top, 'top', CHANGE_SCOPE_DEFAULT_TOP, CHANGE_SCOPE_MAX_TOP)
  const plan = normalizePlan(planInput)
  const changes = sortChanges([...changesInput])
  const nodesById = indexNodes(graph)
  const base = options.baseGraph === undefined ? undefined : { graph: options.baseGraph, nodesById: indexNodes(options.baseGraph) }
  const changedPaths = new Set(changes.flatMap(pathsOf))
  const touched = new Set<string>()
  const inPlan: ChangedFile[] = []
  const outOfPlan: OutOfPlanChange[] = []
  for (const change of changes) {
    const covered = pathsOf(change).map(path => plan.filter(entry => entryMatches(entry, path)))
    for (const entries of covered) for (const entry of entries) touched.add(entry)
    if (covered.every(entries => entries.length > 0)) {
      inPlan.push(change)
    } else {
      outOfPlan.push({ ...change, impact: impactOf(graph, nodesById, change, changedPaths, depthLimit, top, base) })
    }
  }
  return {
    plan,
    changedFiles: changes.length,
    depthLimit,
    inPlan,
    outOfPlan,
    untouchedPlan: plan.filter(entry => !touched.has(entry))
  }
}
