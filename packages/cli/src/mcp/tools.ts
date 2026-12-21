import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  readGraph,
  ChangeScopeUsageError,
  GraphNodeNotFoundError,
  changesFromPaths,
  checkChangeScope,
  collectFileCycles,
  compareStrings,
  fileId,
  indexNodes,
  parseUnifiedDiff,
  rankEntryCandidates,
  selectDefaultEntryPoint,
  resolveNodeRef,
  walkFileImpact,
  type ArchitectureFinding,
  type ArchitectureModuleDecl,
  type ChangeScopeResult,
  type Graph,
  type GraphEdge,
  type GraphNode,
  type Provenance,
  type RankedEntryCandidate,
  type SymbolNode
} from '@atlasmith/engine'

export class McpToolError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'McpToolError'
  }
}

export interface ListedModule {
  name: string
  paths: readonly string[]
  allow?: readonly string[]
  deny?: readonly string[]
  policy?: ArchitectureModuleDecl['policy']
  fileCount: number
}

export interface ListModulesResult {
  modules: ListedModule[]
  unassigned: string[]
}

export interface FileDepEdge {
  peerId: string
  peerPath?: string
  type: 'imports' | 'reexports'
  direction: 'out' | 'in'
  provenance: Provenance
  confidence?: number
  reason?: string
  specifier?: string
}

export interface FileDepsResult {
  file: string
  fileId: string
  imports: FileDepEdge[]
  importers: FileDepEdge[]
}

export interface SymbolMatch {
  id: string
  label: string
  symbolKind: string
  exported: boolean
  file: string
  filePath: string
  span: SymbolNode['span']
}

export interface ImpactFile {
  path: string
  fileId: string
  depth: number
  /** Import hops from the target file (same value as depth). */
  distance: number
  /** True when the path follows a common test-file convention. */
  isTest: boolean
}

export interface ImpactLiteResult {
  file: string
  fileId: string
  depthLimit: number
  limit: number
  truncated: boolean
  dependents: ImpactFile[]
}

const IMPORT_TYPES = new Set(['imports', 'reexports'])

function filePathForNode(node: GraphNode | undefined): string | undefined {
  if (node?.kind === 'file') return node.path
  if (node?.kind === 'external') return undefined
  return undefined
}

function resolveFileRef(graph: Graph, ref: string): { id: string; path: string } {
  const nodesById = indexNodes(graph)
  const id = resolveNodeRef(graph, ref, nodesById)
  const node = nodesById.get(id)
  if (node?.kind !== 'file') throw new McpToolError(`"${ref}" is not a file node`)
  return { id, path: node.path }
}

function positiveInt(value: unknown, name: string, fallback: number): number {
  if (value === undefined || value === null) return fallback
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw new McpToolError(`${name} expects a positive integer`)
  }
  return value
}

function edgeToFileDep(
  edge: GraphEdge,
  direction: 'out' | 'in',
  nodesById: Map<string, GraphNode>
): FileDepEdge | undefined {
  if (!IMPORT_TYPES.has(edge.type)) return undefined
  const peerId = direction === 'out' ? edge.target : edge.source
  const peer = nodesById.get(peerId)
  const base: FileDepEdge = {
    peerId,
    peerPath: filePathForNode(peer),
    type: edge.type as 'imports' | 'reexports',
    direction,
    provenance: edge.provenance
  }
  if (edge.provenance === 'INFERRED') {
    base.confidence = edge.confidence
    base.reason = edge.reason
  }
  if ('specifier' in edge) base.specifier = edge.specifier
  return base
}

export function listModules(graph: Graph): ListModulesResult {
  const architecture = graph.architecture
  if (!architecture) return { modules: [], unassigned: [] }
  const counts = new Map<string, number>()
  for (const node of graph.nodes) {
    if (node.kind !== 'file' || !node.module) continue
    counts.set(node.module, (counts.get(node.module) ?? 0) + 1)
  }
  const modules = architecture.modules.map(mod => ({
    name: mod.name,
    paths: mod.paths,
    ...(mod.allow ? { allow: mod.allow } : {}),
    ...(mod.deny ? { deny: mod.deny } : {}),
    ...(mod.policy ? { policy: mod.policy } : {}),
    fileCount: counts.get(mod.name) ?? 0
  }))
  return { modules, unassigned: [...architecture.unassigned] }
}

export function fileDeps(graph: Graph, fileRef: string): FileDepsResult {
  const { id, path } = resolveFileRef(graph, fileRef)
  const nodesById = indexNodes(graph)
  const imports: FileDepEdge[] = []
  const importers: FileDepEdge[] = []
  for (const edge of graph.edges) {
    if (!IMPORT_TYPES.has(edge.type)) continue
    if (edge.source === id) {
      const mapped = edgeToFileDep(edge, 'out', nodesById)
      if (mapped) imports.push(mapped)
    }
    if (edge.target === id) {
      const mapped = edgeToFileDep(edge, 'in', nodesById)
      if (mapped) importers.push(mapped)
    }
  }
  imports.sort((left, right) => compareStrings(left.peerId, right.peerId))
  importers.sort((left, right) => compareStrings(left.peerId, right.peerId))
  return { file: path, fileId: id, imports, importers }
}

export type SymbolMatchMode = 'exact' | 'substring' | 'fuzzy'

export interface SymbolLookupOptions {
  name?: string
  symbols?: readonly string[]
  match?: SymbolMatchMode
  limit?: number
}

export interface RankedSymbolMatch extends SymbolMatch {
  /** Match quality, lower is better (0 = exact). Only set for substring and fuzzy modes. */
  score?: number
}

export interface SymbolBatchEntry {
  query: string
  matches: RankedSymbolMatch[]
}

const MATCH_MODES = new Set<SymbolMatchMode>(['exact', 'substring', 'fuzzy'])

/** Lower is better; undefined means no match. Deterministic. */
export function symbolMatchScore(label: string, query: string, mode: SymbolMatchMode): number | undefined {
  if (label === query) return 0
  if (mode === 'exact') return undefined
  const l = label.toLowerCase()
  const q = query.toLowerCase()
  if (l === q) return 1
  const at = l.indexOf(q)
  if (at === 0) return 2
  if (at > 0) return 3
  if (mode === 'substring') return undefined
  // Fuzzy: ordered subsequence match, scored by the characters skipped.
  let pos = -1
  let gaps = 0
  for (const ch of q) {
    const next = l.indexOf(ch, pos + 1)
    if (next < 0) return undefined
    gaps += next - pos - 1
    pos = next
  }
  return 10 + gaps + (l.length - q.length) / 1000
}

function toSymbolMatch(node: SymbolNode, nodesById: Map<string, GraphNode>): SymbolMatch {
  const fileNode = nodesById.get(node.file)
  const filePath = fileNode?.kind === 'file' ? fileNode.path : node.file
  return {
    id: node.id,
    label: node.label,
    symbolKind: node.symbolKind,
    exported: node.exported,
    file: node.file,
    filePath,
    span: node.span
  }
}

function lookupOne(
  graph: Graph,
  nodesById: Map<string, GraphNode>,
  name: string,
  mode: SymbolMatchMode,
  max: number
): RankedSymbolMatch[] {
  if (mode === 'exact') {
    const matches: SymbolMatch[] = []
    for (const node of graph.nodes) {
      if (node.kind !== 'symbol' || node.label !== name) continue
      matches.push(toSymbolMatch(node, nodesById))
      if (matches.length >= max) break
    }
    matches.sort((left, right) => compareStrings(left.id, right.id))
    return matches
  }
  const scored: RankedSymbolMatch[] = []
  for (const node of graph.nodes) {
    if (node.kind !== 'symbol') continue
    const score = symbolMatchScore(node.label, name, mode)
    if (score === undefined) continue
    scored.push({ ...toSymbolMatch(node, nodesById), score })
  }
  scored.sort(
    (left, right) =>
      (left.score ?? 0) - (right.score ?? 0) ||
      compareStrings(left.label, right.label) ||
      compareStrings(left.filePath, right.filePath) ||
      compareStrings(left.id, right.id)
  )
  return scored.slice(0, max)
}

/**
 * Look up symbols by label. A string name keeps the original exact-match behaviour.
 * Options add substring/fuzzy matching and batch lookups (one { query, matches } entry per symbol).
 */
export function symbolLookup(graph: Graph, name: string, limit?: number): SymbolMatch[]
export function symbolLookup(graph: Graph, options: SymbolLookupOptions): RankedSymbolMatch[] | SymbolBatchEntry[]
export function symbolLookup(
  graph: Graph,
  nameOrOptions: string | SymbolLookupOptions,
  limit?: number
): RankedSymbolMatch[] | SymbolBatchEntry[] {
  const options: SymbolLookupOptions =
    typeof nameOrOptions === 'string' ? { name: nameOrOptions, limit } : nameOrOptions
  const mode = options.match ?? 'exact'
  if (!MATCH_MODES.has(mode)) throw new McpToolError('match must be exact, substring or fuzzy')
  const max = positiveInt(options.limit, 'limit', 50)
  const hasSymbols = options.symbols !== undefined
  if (options.name !== undefined && hasSymbols) throw new McpToolError('give either name or symbols, not both')
  const nodesById = indexNodes(graph)
  if (hasSymbols) {
    const list = options.symbols
    if (!Array.isArray(list) || list.length === 0 || list.some(item => typeof item !== 'string' || item.length === 0)) {
      throw new McpToolError('symbols expects a non-empty list of non-empty strings')
    }
    return list.map(query => ({ query, matches: lookupOne(graph, nodesById, query, mode, max) }))
  }
  if (typeof options.name !== 'string' || options.name.length === 0) throw new McpToolError('name or symbols is required')
  return lookupOne(graph, nodesById, options.name, mode, max)
}

const TEST_DIR_SEGMENTS = new Set(['test', 'tests', '__tests__', 'spec', 'specs', 'testing', '__mocks__', 'e2e'])
const TEST_FILE_PATTERNS: readonly RegExp[] = [
  /[.](test|spec)[.][^/]+$/i,
  /_test[.](go|py|dart|rs|rb|exs|cc|cpp|c)$/,
  /^test_[^/]+[.]py$/,
  /_spec[.]rb$/,
  /(Test|Tests|IT|Spec)[.](java|kt|kts|scala|groovy|cs|swift)$/,
  /^conftest[.]py$/
]

/** True when a repo-relative path follows a common test-file convention across supported languages. */
export function isTestPath(path: string): boolean {
  const parts = path.split('/')
  const base = parts.at(-1) ?? path
  for (const segment of parts.slice(0, -1)) {
    if (TEST_DIR_SEGMENTS.has(segment.toLowerCase())) return true
  }
  return TEST_FILE_PATTERNS.some(pattern => pattern.test(base))
}

export interface EntryPointsResult {
  defaultEntry: RankedEntryCandidate | null
  total: number
  limit: number
  truncated: boolean
  entries: Array<RankedEntryCandidate & { rank: number }>
}

export const ENTRY_POINTS_MAX_LIMIT = 200

/** Ranked architectural entry points (highest reach, non-test first) plus the default start file. */
export function entryPoints(graph: Graph, limit?: number): EntryPointsResult {
  const max = Math.min(positiveInt(limit, 'limit', 20), ENTRY_POINTS_MAX_LIMIT)
  const ranked = rankEntryCandidates(graph)
  return {
    defaultEntry: selectDefaultEntryPoint(graph),
    total: ranked.length,
    limit: max,
    truncated: ranked.length > max,
    entries: ranked.slice(0, max).map((entry, index) => ({ rank: index + 1, ...entry }))
  }
}

export const PATH_BETWEEN_MAX_HOPS = 20
export const PATH_BETWEEN_MAX_PATHS = 10

export interface PathBetweenOptions {
  maxHops?: number
  maxPaths?: number
}

export interface ImportPath {
  hops: number
  files: string[]
}

export interface PathBetweenResult {
  from: string
  to: string
  fromFiles: string[]
  toFiles: string[]
  maxHops: number
  maxPaths: number
  reachable: boolean
  shortestHops?: number
  truncated: boolean
  paths: ImportPath[]
}

/** File ids for a file path / node id, or for the files defining symbols with that exact name. */
function resolveEndpointFiles(graph: Graph, nodesById: Map<string, GraphNode>, ref: string, name: string): string[] {
  if (typeof ref !== 'string' || ref.length === 0) throw new McpToolError(name + ' is required')
  let resolvedId: string | undefined
  try {
    resolvedId = resolveNodeRef(graph, ref, nodesById)
  } catch {
    resolvedId = undefined
  }
  const resolvedNode = resolvedId ? nodesById.get(resolvedId) : undefined
  if (resolvedNode?.kind === 'file') return [resolvedNode.id]
  if (resolvedNode?.kind === 'symbol') return [resolvedNode.file]
  const files = new Set<string>()
  for (const node of graph.nodes) {
    if (node.kind === 'symbol' && node.label === ref && nodesById.get(node.file)?.kind === 'file') files.add(node.file)
  }
  if (files.size === 0) throw new McpToolError(name + ': no file or symbol named "' + ref + '"')
  return [...files]
}

/**
 * Shortest directed import paths (imports/reexports between files) from one file or symbol to another.
 * BFS; paths are returned in lexicographic order of their file path sequences.
 */
export function pathBetween(graph: Graph, from: string, to: string, options: PathBetweenOptions = {}): PathBetweenResult {
  const maxHops = Math.min(positiveInt(options.maxHops, 'maxHops', 8), PATH_BETWEEN_MAX_HOPS)
  const maxPaths = Math.min(positiveInt(options.maxPaths, 'maxPaths', 3), PATH_BETWEEN_MAX_PATHS)
  const nodesById = indexNodes(graph)
  const pathOf = (id: string): string => {
    const node = nodesById.get(id)
    return node?.kind === 'file' ? node.path : id
  }
  const byPath = (a: string, b: string) => compareStrings(pathOf(a), pathOf(b))
  const sources = resolveEndpointFiles(graph, nodesById, from, 'from').sort(byPath)
  const targets = resolveEndpointFiles(graph, nodesById, to, 'to').sort(byPath)
  const targetSet = new Set(targets)
  const outgoing = new Map<string, string[]>()
  const incoming = new Map<string, string[]>()
  for (const edge of graph.edges) {
    if (!IMPORT_TYPES.has(edge.type) || edge.source === edge.target) continue
    if (nodesById.get(edge.source)?.kind !== 'file' || nodesById.get(edge.target)?.kind !== 'file') continue
    const out = outgoing.get(edge.source) ?? []
    if (!out.includes(edge.target)) out.push(edge.target)
    outgoing.set(edge.source, out)
    const inc = incoming.get(edge.target) ?? []
    if (!inc.includes(edge.source)) inc.push(edge.source)
    incoming.set(edge.target, inc)
  }
  for (const list of outgoing.values()) list.sort(byPath)
  const base = {
    from,
    to,
    fromFiles: sources.map(pathOf),
    toFiles: targets.map(pathOf),
    maxHops,
    maxPaths
  }
  // Distance from each node to the nearest target (reverse BFS), bounded by maxHops.
  const toTarget = new Map<string, number>(targets.map(id => [id, 0]))
  let frontier = [...targets]
  for (let hop = 1; hop <= maxHops && frontier.length > 0; hop += 1) {
    const next: string[] = []
    for (const id of frontier) {
      for (const prev of incoming.get(id) ?? []) {
        if (toTarget.has(prev)) continue
        toTarget.set(prev, hop)
        next.push(prev)
      }
    }
    frontier = next
  }
  let shortest = Infinity
  for (const id of sources) shortest = Math.min(shortest, toTarget.get(id) ?? Infinity)
  if (!Number.isFinite(shortest)) return { ...base, reachable: false, truncated: false, paths: [] }
  const paths: ImportPath[] = []
  let truncated = false
  const walk = (id: string, trail: string[]): void => {
    if (truncated) return
    const remaining = toTarget.get(id)
    if (remaining === 0 && targetSet.has(id)) {
      if (paths.length >= maxPaths) {
        truncated = true
        return
      }
      paths.push({ hops: trail.length - 1, files: trail.map(pathOf) })
      return
    }
    for (const next of outgoing.get(id) ?? []) {
      if (toTarget.get(next) === (remaining ?? 0) - 1) walk(next, [...trail, next])
    }
  }
  for (const id of sources) {
    if (toTarget.get(id) === shortest) walk(id, [id])
  }
  return { ...base, reachable: true, shortestHops: shortest, truncated, paths }
}

export function architectureFindings(graph: Graph): ArchitectureFinding[] {
  return graph.architecture?.findings ? [...graph.architecture.findings] : []
}

export function impactLite(
  graph: Graph,
  fileRef: string,
  depthLimit?: number,
  limit?: number
): ImpactLiteResult {
  const { id, path } = resolveFileRef(graph, fileRef)
  const depthMax = positiveInt(depthLimit, 'depth', 3)
  const resultLimit = positiveInt(limit, 'limit', 50)
  const nodesById = indexNodes(graph)
  const walk = walkFileImpact(graph, id, 'downstream', { depthLimit: depthMax, resultLimit })
  const dependents: ImpactFile[] = []
  for (const entry of walk.paths) {
    const leafId = entry.nodes.at(-1)
    if (!leafId) continue
    const node = nodesById.get(leafId)
    if (node?.kind !== 'file') continue
    dependents.push({
      path: node.path,
      fileId: leafId,
      depth: entry.depth,
      distance: entry.depth,
      isTest: isTestPath(node.path)
    })
  }
  dependents.sort((left, right) =>
    left.depth - right.depth || compareStrings(left.path, right.path)
  )
  return {
    file: path,
    fileId: id,
    depthLimit: depthMax,
    limit: resultLimit,
    truncated: walk.truncated,
    dependents
  }
}

export interface ChangeScopeCheckInput {
  /** Intended files, directories or globs (repo-relative, anchored at the repo root). */
  plan: readonly string[]
  /** Unified diff text (git diff output). */
  diff?: string
  /** Changed paths when no diff is at hand; each counts as modified. */
  files?: readonly string[]
  depth?: number
  top?: number
  /** graph.json of the tree before the change; used for deleted files and the old path of renames. */
  baseGraphPath?: string
}

function readBaseGraph(path: string): Graph {
  let text: string
  try {
    text = readFileSync(resolve(path), 'utf8')
  } catch {
    throw new McpToolError('cannot read baseGraphPath: ' + path)
  }
  try {
    return readGraph(text).graph
  } catch (error) {
    throw new McpToolError('baseGraphPath is not a readable graph.json: ' + (error instanceof Error ? error.message : String(error)))
  }
}

export function changeScopeCheck(graph: Graph, input: ChangeScopeCheckInput): ChangeScopeResult {
  if (!Array.isArray(input.plan)) throw new McpToolError('plan must be a list of paths or globs')
  const hasDiff = typeof input.diff === 'string' && input.diff.trim().length > 0
  const hasFiles = Array.isArray(input.files) && input.files.length > 0
  if (!hasDiff && !hasFiles) throw new McpToolError('give a diff or a non-empty files list')
  const changes = [
    ...(hasDiff ? parseUnifiedDiff(input.diff as string) : []),
    ...(hasFiles ? changesFromPaths(input.files as readonly string[]) : [])
  ]
  try {
    const baseGraph = typeof input.baseGraphPath === 'string' && input.baseGraphPath.length > 0 ? readBaseGraph(input.baseGraphPath) : undefined
    return checkChangeScope(graph, input.plan, changes, { depth: input.depth, top: input.top, baseGraph })
  } catch (error) {
    if (error instanceof ChangeScopeUsageError) throw new McpToolError(error.message)
    throw error
  }
}

export function toolErrorFromUnknown(error: unknown): McpToolError {
  if (error instanceof McpToolError) return error
  if (error instanceof GraphNodeNotFoundError) return new McpToolError(error.message)
  if (error instanceof Error) return new McpToolError(error.message)
  return new McpToolError(String(error))
}

/** Resolve a repo-relative path to a file id when present (for tests and tooling). */
export function fileIdForPath(graph: Graph, repoPath: string): string | undefined {
  const id = fileId(repoPath)
  return indexNodes(graph).has(id) ? id : undefined
}

export const PROJECT_HEALTH_DEFAULT_LIMIT = 5
export const PROJECT_HEALTH_MAX_LIMIT = 20
const HIGH_DRIFT_RULES = new Set(['deny-list'])

export interface ProjectHealthHub {
  id: string
  path: string
  importerCount: number
  outDegree: number
}

export interface ProjectHealthFindingCounts {
  critical: number
  high: number
  medium: number
  low: number
  info: number
  total: number
  architectureDrift: number
}

export interface ProjectHealthResult {
  limit: number
  fileCount: number
  symbolCount: number
  edgeCount: number
  moduleCount: number
  cycleCount: number
  findingCounts: ProjectHealthFindingCounts
  topHubs: ProjectHealthHub[]
  topCycles: string[][]
  topDrift: ArchitectureFinding[]
}

function driftKey(finding: ArchitectureFinding): string {
  return [finding.file, String(finding.line).padStart(10, '0'), finding.from, finding.to, String(finding.rule), finding.edgeKind].join('\u0000')
}

/** Compact, deterministic health summary derived only from the loaded graph (no source, no network). */
export function projectHealth(graph: Graph, limit?: number): ProjectHealthResult {
  const effective = Math.min(positiveInt(limit, 'limit', PROJECT_HEALTH_DEFAULT_LIMIT), PROJECT_HEALTH_MAX_LIMIT)
  const files = new Map<string, string>()
  let symbolCount = 0
  for (const node of graph.nodes) {
    if (node.kind === 'file') files.set(node.id, node.path)
    else if (node.kind === 'symbol') symbolCount++
  }
  const importers = new Map<string, Set<string>>()
  const targets = new Map<string, Set<string>>()
  for (const edge of graph.edges) {
    if (!IMPORT_TYPES.has(edge.type) || !files.has(edge.source) || !files.has(edge.target)) continue
    if (edge.source === edge.target) continue
    const into = importers.get(edge.target) ?? new Set<string>()
    into.add(edge.source)
    importers.set(edge.target, into)
    const out = targets.get(edge.source) ?? new Set<string>()
    out.add(edge.target)
    targets.set(edge.source, out)
  }
  const topHubs = [...files]
    .map(([id, path]) => ({ id, path, importerCount: importers.get(id)?.size ?? 0, outDegree: targets.get(id)?.size ?? 0 }))
    .filter(hub => hub.importerCount > 0)
    .sort((a, b) => b.importerCount - a.importerCount || compareStrings(a.path, b.path))
    .slice(0, effective)
  const cycles = collectFileCycles(graph)
  const drift = architectureFindings(graph).sort((a, b) => compareStrings(driftKey(a), driftKey(b)))
  const high = drift.filter(finding => HIGH_DRIFT_RULES.has(String(finding.rule))).length
  return {
    limit: effective,
    fileCount: files.size,
    symbolCount,
    edgeCount: graph.edges.length,
    moduleCount: graph.architecture?.modules.length ?? 0,
    cycleCount: cycles.length,
    findingCounts: {
      critical: 0,
      high,
      medium: drift.length - high,
      low: 0,
      info: 0,
      total: drift.length,
      architectureDrift: drift.length
    },
    topHubs,
    topCycles: cycles.slice(0, effective).map(cycle => [...cycle.paths]),
    topDrift: drift.slice(0, effective)
  }
}
