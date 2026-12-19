import { compareStrings } from './ids.js'
import { ENTRY_CONFIDENCE } from '../scan/entries.js'
import type { FileNode, Graph, GraphNode } from './types.js'

/**
 * A default start reaching at most this many nodes (itself included) counts as minimal reach,
 * for example a tiny `__main__.py` wrapper that only imports the package it launches.
 */
export const MINIMAL_START_REACH = 2

/** Default outbound BFS depth when measuring total reachable nodes (matches the radial viewer). */
export const DEFAULT_REACH_MAX_DEPTH = 6

/** Folders whose files are poor default entry points even when they link to many nodes. */
const SIDE_FOLDER = /(^|\/)(vendors?|vendored|third[_-]party|node_modules|tests?|testing|__tests__|examples?|samples?|demos?|benches?|benchmarks?|tools?|docs?|e2e|specs?)\//i

/** Python / Django architectural hub filenames preferred over tiny `__main__.py` wrappers. */
const PYTHON_HUB_NAMES = new Set([
  'manage.py',
  'wsgi.py',
  'asgi.py',
  'urls.py',
  'settings.py',
  'app.py',
  'main.py',
  'server.py',
  'cli.py'
])

export interface RankedEntryCandidate {
  id: string
  path: string
  /** Number of project-internal file nodes reachable via outgoing non-contains edges (including self). */
  internalFileReach: number
  /** Number of project-internal file and symbol nodes reachable via outgoing non-contains edges (including self). */
  internalReach: number
  /** Total nodes (including externals/unresolved) reachable within {@link DEFAULT_REACH_MAX_DEPTH} hops (including self). */
  totalReach: number
  /** Incoming non-contains edges targeting this file. */
  inDegree: number
  /** Outgoing non-contains edges leaving this file. */
  outDegree: number
  /** Highest entry-candidate confidence on this file, or 0 for non-entry hub fallbacks. */
  confidence: number
  /** True when the file carries scanner entry-candidate metadata. */
  isEntryCandidate: boolean
  /** True when the file lives under a side folder (tests, docs, examples, vendor, etc.). */
  isSideFile: boolean
  /** True when the file is a Python `__main__.py` module. */
  isPythonDunderMain: boolean
  /** True when the candidate reaches too little of the graph to be a useful default start. */
  isEffectiveDeadEnd: boolean
  /** Directory depth (0 for repo-root files). */
  depth: number
}

function baseName(path: string): string {
  const index = path.lastIndexOf('/')
  return index >= 0 ? path.slice(index + 1) : path
}

function pathDepth(path: string): number {
  let depth = 0
  for (let i = 0; i < path.length; i += 1) {
    if (path.charCodeAt(i) === 47) depth += 1
  }
  return depth
}

export function isSideFolderPath(path: string): boolean {
  return SIDE_FOLDER.test(path)
}

export function isPythonDunderMainPath(path: string): boolean {
  return baseName(path) === '__main__.py'
}

const GO_HUB_ENTRY = /^(?:main\.go|(?:[^/]+\/)*cmd\/[^/]+\/main\.go)$/
const RUST_HUB_ENTRY = /^(?:.+\/)?src\/(?:main|lib)\.rs$/
const JVM_HUB_ENTRY = /(?:^|\/)src\/main\/(?:java|kotlin)\/(?:.+\/)?(?:Main|[A-Z][A-Za-z0-9_]*Application)\.(?:java|kt)$/

function isArchitecturalHubPath(path: string): boolean {
  return (
    PYTHON_HUB_NAMES.has(baseName(path)) ||
    GO_HUB_ENTRY.test(path) ||
    RUST_HUB_ENTRY.test(path) ||
    JVM_HUB_ENTRY.test(path)
  )
}

function entryConfidenceOf(file: FileNode): number {
  if (file.entryCandidates && file.entryCandidates.length > 0) {
    let best = 0
    for (const candidate of file.entryCandidates) {
      if (candidate.confidence > best) best = candidate.confidence
    }
    return best
  }
  if (file.entryCandidate) {
    return ENTRY_CONFIDENCE[file.entryCandidate.reason] ?? 0
  }
  return 0
}

function hasEntryMetadata(file: FileNode): boolean {
  return Boolean(file.entryCandidate) || (file.entryCandidates !== undefined && file.entryCandidates.length > 0)
}

interface ReachIndex {
  nodesById: Map<string, GraphNode>
  outgoing: Map<string, string[]>
  incomingCount: Map<string, number>
}

function buildReachIndex(graph: Graph): ReachIndex {
  const nodesById = new Map<string, GraphNode>()
  for (const node of graph.nodes) nodesById.set(node.id, node)

  const outgoing = new Map<string, string[]>()
  const incomingCount = new Map<string, number>()
  for (const edge of graph.edges) {
    if (edge.type === 'contains') continue
    let list = outgoing.get(edge.source)
    if (!list) {
      list = []
      outgoing.set(edge.source, list)
    }
    list.push(edge.target)
    incomingCount.set(edge.target, (incomingCount.get(edge.target) ?? 0) + 1)
  }
  return { nodesById, outgoing, incomingCount }
}

function measureReach(index: ReachIndex, startId: string): { internalFileReach: number; internalReach: number; totalReach: number } {
  // Total reach within DEFAULT_REACH_MAX_DEPTH hops (all node kinds).
  const totalDepth = new Map<string, number>([[startId, 0]])
  const totalQueue = [startId]
  let head = 0
  while (head < totalQueue.length) {
    const current = totalQueue[head]!
    head += 1
    const depth = totalDepth.get(current)!
    if (depth >= DEFAULT_REACH_MAX_DEPTH) continue
    for (const next of index.outgoing.get(current) ?? []) {
      if (!index.nodesById.has(next) || totalDepth.has(next)) continue
      totalDepth.set(next, depth + 1)
      totalQueue.push(next)
    }
  }

  // Project-internal reach (files and symbols, unbounded BFS over internal edges).
  const seenInternal = new Set<string>([startId])
  const internalQueue = [startId]
  let fileCount = index.nodesById.get(startId)?.kind === 'file' ? 1 : 0
  head = 0
  while (head < internalQueue.length) {
    const current = internalQueue[head]!
    head += 1
    for (const next of index.outgoing.get(current) ?? []) {
      if (seenInternal.has(next)) continue
      const kind = index.nodesById.get(next)?.kind
      if (kind !== 'file' && kind !== 'symbol') continue
      seenInternal.add(next)
      if (kind === 'file') fileCount += 1
      internalQueue.push(next)
    }
  }

  return {
    internalFileReach: fileCount,
    internalReach: seenInternal.size,
    totalReach: totalDepth.size
  }
}

function buildCandidate(index: ReachIndex, file: FileNode): RankedEntryCandidate {
  const reach = measureReach(index, file.id)
  const isEntry = hasEntryMetadata(file)
  const isDunderMain = isPythonDunderMainPath(file.path)
  const isEffectiveDeadEnd =
    reach.totalReach <= MINIMAL_START_REACH ||
    (isDunderMain && reach.internalFileReach <= MINIMAL_START_REACH)
  return {
    id: file.id,
    path: file.path,
    internalFileReach: reach.internalFileReach,
    internalReach: reach.internalReach,
    totalReach: reach.totalReach,
    inDegree: index.incomingCount.get(file.id) ?? 0,
    outDegree: (index.outgoing.get(file.id) ?? []).length,
    confidence: entryConfidenceOf(file),
    isEntryCandidate: isEntry,
    isSideFile: isSideFolderPath(file.path),
    isPythonDunderMain: isDunderMain,
    isEffectiveDeadEnd,
    depth: pathDepth(file.path)
  }
}

function compareDunderVsArchitectural(a: RankedEntryCandidate, b: RankedEntryCandidate): number {
  if (a.isPythonDunderMain === b.isPythonDunderMain) return 0
  const dunder = a.isPythonDunderMain ? a : b
  const other = a.isPythonDunderMain ? b : a
  // Deprioritize a tiny/nested __main__.py behind a real Python/Django architectural entry point
  // whenever the other candidate has at least equal internal reach, or when __main__.py is a small
  // wrapper (<= 3 files) compared against a connected architectural hub (manage.py, wsgi.py, etc.).
  const otherWins =
    other.internalFileReach >= dunder.internalFileReach ||
    (dunder.isEffectiveDeadEnd && isArchitecturalHubPath(other.path)) ||
    (dunder.internalFileReach <= 3 && isArchitecturalHubPath(other.path) && other.internalFileReach >= 2)
  if (!otherWins) return 0
  return a.isPythonDunderMain ? 1 : -1
}

function compareEntryCandidates(a: RankedEntryCandidate, b: RankedEntryCandidate): number {
  if (a.isSideFile !== b.isSideFile) return a.isSideFile ? 1 : -1
  if (a.isEffectiveDeadEnd !== b.isEffectiveDeadEnd) return a.isEffectiveDeadEnd ? 1 : -1

  const dunderOrder = compareDunderVsArchitectural(a, b)
  if (dunderOrder !== 0) return dunderOrder

  if (a.internalFileReach !== b.internalFileReach) return b.internalFileReach - a.internalFileReach
  if (a.totalReach !== b.totalReach) return b.totalReach - a.totalReach
  if (a.confidence !== b.confidence) return b.confidence - a.confidence
  if (a.isPythonDunderMain !== b.isPythonDunderMain) return a.isPythonDunderMain ? 1 : -1
  if (a.depth !== b.depth) return a.depth - b.depth
  if (a.inDegree !== b.inDegree) return b.inDegree - a.inDegree
  return compareStrings(a.path, b.path)
}

function compareFallbackHubs(a: RankedEntryCandidate, b: RankedEntryCandidate): number {
  if (a.isSideFile !== b.isSideFile) return a.isSideFile ? 1 : -1
  if (a.internalFileReach !== b.internalFileReach) return b.internalFileReach - a.internalFileReach
  if (a.internalReach !== b.internalReach) return b.internalReach - a.internalReach
  const aHub = isArchitecturalHubPath(a.path)
  const bHub = isArchitecturalHubPath(b.path)
  if (aHub !== bHub) return aHub ? -1 : 1
  if (a.isPythonDunderMain !== b.isPythonDunderMain) return a.isPythonDunderMain ? 1 : -1
  if (a.inDegree !== b.inDegree) return b.inDegree - a.inDegree
  if (a.depth !== b.depth) return a.depth - b.depth
  return compareStrings(a.path, b.path)
}

/**
 * Ranks all file nodes marked as entry candidates in `graph`, placing high-reachability
 * non-test architectural entry points ahead of tiny `__main__.py` wrappers and dead-end files.
 */
export function rankEntryCandidates(graph: Graph): RankedEntryCandidate[] {
  const index = buildReachIndex(graph)
  const entries: RankedEntryCandidate[] = []
  for (const node of graph.nodes) {
    if (node.kind !== 'file') continue
    if (!hasEntryMetadata(node)) continue
    entries.push(buildCandidate(index, node))
  }
  entries.sort(compareEntryCandidates)
  return entries
}

/**
 * Selects the default starting file for `graph`:
 *  1. The highest-ranked non-side, non-dead-end entry candidate (deprioritizing tiny `__main__.py` wrappers).
 *  2. If every entry candidate is a dead-end or side file (or none exist), the strongest non-side internal hub
 *     that reaches more project files than the best entry candidate.
 *  3. Otherwise the top entry candidate, or the first file node in canonical path order.
 */
export function selectDefaultEntryPoint(graph: Graph): RankedEntryCandidate | null {
  const index = buildReachIndex(graph)
  const files: FileNode[] = []
  const entries: RankedEntryCandidate[] = []
  for (const node of graph.nodes) {
    if (node.kind !== 'file') continue
    files.push(node)
    if (hasEntryMetadata(node)) entries.push(buildCandidate(index, node))
  }
  if (files.length === 0) return null

  entries.sort(compareEntryCandidates)
  const topEntry = entries[0]
  if (topEntry && !topEntry.isSideFile && !topEntry.isEffectiveDeadEnd) {
    return topEntry
  }

  let bestHub: RankedEntryCandidate | null = null
  for (const file of files) {
    const candidate = buildCandidate(index, file)
    if (candidate.internalFileReach <= 1 && candidate.internalReach <= 1) continue
    if (!bestHub || compareFallbackHubs(candidate, bestHub) < 0) {
      bestHub = candidate
    }
  }

  if (bestHub) {
    if (!topEntry) return bestHub
    if (topEntry.isSideFile && !bestHub.isSideFile) return bestHub
    if (bestHub.internalFileReach > topEntry.internalFileReach || bestHub.totalReach > topEntry.totalReach) {
      return bestHub
    }
  }

  if (topEntry) return topEntry
  files.sort((a, b) => compareStrings(a.path, b.path))
  return buildCandidate(index, files[0]!)
}
