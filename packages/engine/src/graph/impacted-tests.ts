/**
 * Find test files affected by a set of changed files. Pure and browser-safe.
 * Multi-source breadth-first walk over reverse imports/reexports edges between files.
 */
import { isExcludedHistoryPath } from '../analysis/git-history.js'
import { compareStrings } from './ids.js'
import { IMPACT_MAX_DEPTH, ImpactUsageError } from './impact.js'
import { isTestPath } from './test-path.js'
import type { Graph, GraphNode } from './types.js'

export const IMPACTED_TESTS_SCHEMA_VERSION = '1.0.0'
export const IMPACTED_TESTS_DEFAULT_DEPTH = 5
export const IMPACTED_TESTS_DEFAULT_LIMIT = 100

export interface ImpactedTest {
  /** Test file path, repo-relative POSIX. */
  test: string
  /** Minimum number of import hops from the test to a changed file (0 when the test itself changed). */
  distance: number
  /** The changed file reached by this shortest path. */
  changedFile: string
  /** One shortest path: test -> ... -> changedFile. */
  path: string[]
}

export interface ImpactedTestsResult {
  schemaVersion: '1.0.0'
  changedFiles: string[]
  /** Changed files that are not file nodes in the graph (deleted, unsupported, or not scanned). */
  unknownFiles: string[]
  depthLimit: number
  limit: number
  /** Number of impacted tests found within the depth limit, before applying the count limit. */
  total: number
  truncated: boolean
  tests: ImpactedTest[]
}

export interface ImpactedTestsOptions {
  depth?: number
  limit?: number
  /** Paths of deleted files: never emitted as runnable tests. */
  deleted?: readonly string[]
}

function normalize(path: string): string {
  let p = path.split('\\').join('/')
  while (p.startsWith('./')) p = p.slice(2)
  return p
}

function bound(value: number | undefined, fallback: number, name: string, max: number): number {
  if (value === undefined) return fallback
  if (!Number.isSafeInteger(value) || value < 1 || value > max) {
    throw new ImpactUsageError(name + ' expects an integer between 1 and ' + String(max))
  }
  return value
}

/** Data and documentation inside test folders are not runnable tests. */
function isCandidateTest(node: GraphNode & { kind: 'file' }): boolean {
  if (node.language === null) return false
  return isTestPath(node.path)
}

export function findImpactedTests(graph: Graph, changed: readonly string[], options: ImpactedTestsOptions = {}): ImpactedTestsResult {
  const depthLimit = bound(options.depth, IMPACTED_TESTS_DEFAULT_DEPTH, 'depth', IMPACT_MAX_DEPTH)
  const limit = bound(options.limit, IMPACTED_TESTS_DEFAULT_LIMIT, 'limit', Number.MAX_SAFE_INTEGER)
  const deleted = new Set((options.deleted ?? []).map(normalize))

  const nodes = new Map<string, GraphNode>()
  const files = new Map<string, GraphNode & { kind: 'file' }>()
  for (const node of graph.nodes) {
    nodes.set(node.id, node)
    if (node.kind === 'file' && !isExcludedHistoryPath(node.path)) files.set(node.path, node)
  }
  const owner = (id: string): string | undefined => {
    const node = nodes.get(id)
    if (node?.kind === 'file') return files.has(node.path) ? node.path : undefined
    if (node?.kind === 'symbol') {
      const file = nodes.get(node.file)
      if (file?.kind === 'file' && files.has(file.path)) return file.path
    }
    return undefined
  }

  const dependents = new Map<string, Set<string>>()
  for (const edge of graph.edges) {
    if (edge.type !== 'imports' && edge.type !== 'reexports') continue
    const from = owner(edge.source)
    const to = owner(edge.target)
    if (from === undefined || to === undefined || from === to) continue
    let set = dependents.get(to)
    if (!set) {
      set = new Set()
      dependents.set(to, set)
    }
    set.add(from)
  }

  const changedFiles = [...new Set(changed.map(normalize).filter(p => p.length > 0 && !isExcludedHistoryPath(p)))].sort(compareStrings)
  const unknownFiles = changedFiles.filter(p => !files.has(p))

  // next[file] is the file that file imports on the shortest path toward a changed file.
  const next = new Map<string, string | null>()
  const distance = new Map<string, number>()
  let frontier: string[] = []
  for (const p of changedFiles) {
    next.set(p, null)
    distance.set(p, 0)
    frontier.push(p)
  }

  for (let depth = 1; depth <= depthLimit && frontier.length > 0; depth += 1) {
    // Choose the smallest parent path for determinism regardless of edge order.
    const parents = new Map<string, string>()
    for (const current of frontier) {
      for (const dependent of dependents.get(current) ?? []) {
        if (distance.has(dependent)) continue
        const previous = parents.get(dependent)
        if (previous === undefined || compareStrings(current, previous) < 0) parents.set(dependent, current)
      }
    }
    const following = [...parents.keys()].sort(compareStrings)
    for (const file of following) {
      next.set(file, parents.get(file) ?? null)
      distance.set(file, depth)
    }
    frontier = following
  }

  const tests: ImpactedTest[] = []
  for (const [file, d] of distance) {
    if (deleted.has(file)) continue
    const node = files.get(file)
    if (!node || !isCandidateTest(node)) continue
    const path = [file]
    let cursor = file
    for (;;) {
      const n = next.get(cursor)
      if (n === undefined || n === null) break
      path.push(n)
      cursor = n
    }
    tests.push({ test: file, distance: d, changedFile: cursor, path })
  }
  tests.sort((a, b) => a.distance - b.distance || compareStrings(a.test, b.test))

  return {
    schemaVersion: IMPACTED_TESTS_SCHEMA_VERSION,
    changedFiles,
    unknownFiles,
    depthLimit,
    limit,
    total: tests.length,
    truncated: tests.length > limit,
    tests: tests.slice(0, limit)
  }
}
