import type { ArchitectureFinding } from '../architecture/types.js'
import { compareStrings } from './ids.js'
import { collectFileCycles } from './quality.js'
import type { Graph, GraphNode } from './types.js'

/** Bumped when the shape of {@link GraphDiff} changes. Independent of the graph.json schema version. */
export const GRAPH_DIFF_FORMAT = 1

const DEPENDENCY_EDGE_TYPES = new Set(['imports', 'reexports'])
const UNASSIGNED_MODULE = '(unassigned)'
const ROOT_MODULE = '.'

export interface GraphDiffSide {
  schemaVersion: string
  files: number
  /** Import and reexport edges that end at a file or an external package. */
  dependencies: number
  /** True when the graph carries an architecture config (so violations are meaningful). */
  architecture: boolean
}

export interface GraphDiffEdge {
  /** Repo-relative path of the importing file. */
  from: string
  /** Repo-relative path of the target file, or `<ecosystem>:<name>` for an external package. */
  to: string
  type: 'imports' | 'reexports'
  target: 'file' | 'external'
}

export interface GraphDiffEdges {
  added: GraphDiffEdge[]
  removed: GraphDiffEdge[]
}

export interface GraphDiffCycles {
  /** Cycles (sorted member paths) that exist in head but not in base. A cycle that grows or shrinks counts as one of each. */
  introduced: string[][]
  resolved: string[][]
}

export interface GraphDiffFinding {
  from: string
  to: string
  edgeKind: string
  file: string
  rule: string
  /** Line in the graph the finding was read from (head for introduced, base for fixed). */
  line: number
}

export interface GraphDiffViolations {
  introduced: GraphDiffFinding[]
  fixed: GraphDiffFinding[]
}

export interface GraphDiffModule {
  module: string
  /** Distinct other modules that depend on this one. `null` when the module does not exist on that side. */
  fanIn: { base: number | null; head: number | null; delta: number }
  /** Distinct other modules this one depends on. */
  fanOut: { base: number | null; head: number | null; delta: number }
  /** fanOut / (fanIn + fanOut), 0 when isolated, rounded to 4 decimals. */
  instability: { base: number | null; head: number | null; delta: number }
}

export interface GraphDiff {
  format: typeof GRAPH_DIFF_FORMAT
  base: GraphDiffSide
  head: GraphDiffSide
  /** `declared` when modules come from the architecture config, otherwise `directory` (top-level folder). */
  moduleSource: 'declared' | 'directory'
  edges: GraphDiffEdges
  cycles: GraphDiffCycles
  violations: GraphDiffViolations
  /** Only modules whose fan-in, fan-out or instability changed (or that were added or removed), sorted by name. */
  modules: GraphDiffModule[]
  summary: {
    edgesAdded: number
    edgesRemoved: number
    cyclesIntroduced: number
    cyclesResolved: number
    violationsIntroduced: number
    violationsFixed: number
    modulesChanged: number
  }
}

export interface GraphDiffOptions {
  /** Cap on the number of added/removed edges listed (counts in `summary` stay exact). Default: no cap. */
  maxEdges?: number
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000
}

function edgeKey(edge: GraphDiffEdge): string {
  return `${edge.from}\0${edge.type}\0${edge.to}`
}

function compareEdgeRows(left: GraphDiffEdge, right: GraphDiffEdge): number {
  return compareStrings(left.from, right.from) || compareStrings(left.to, right.to) || compareStrings(left.type, right.type)
}

function dependencyEdges(graph: Graph): Map<string, GraphDiffEdge> {
  const nodes = new Map<string, GraphNode>(graph.nodes.map(node => [node.id, node]))
  const out = new Map<string, GraphDiffEdge>()
  for (const edge of graph.edges) {
    if (!DEPENDENCY_EDGE_TYPES.has(edge.type)) continue
    const source = nodes.get(edge.source)
    const target = nodes.get(edge.target)
    if (source?.kind !== 'file') continue
    let row: GraphDiffEdge | null = null
    if (target?.kind === 'file') row = { from: source.path, to: target.path, type: edge.type as GraphDiffEdge['type'], target: 'file' }
    else if (target?.kind === 'external') row = { from: source.path, to: `${target.ecosystem}:${target.label}`, type: edge.type as GraphDiffEdge['type'], target: 'external' }
    if (row) out.set(edgeKey(row), row)
  }
  return out
}

function moduleOf(path: string, declared: string | undefined, useDeclared: boolean): string {
  if (useDeclared) return declared ?? UNASSIGNED_MODULE
  const slash = path.indexOf('/')
  return slash === -1 ? ROOT_MODULE : path.slice(0, slash)
}

interface Coupling {
  fanIn: number
  fanOut: number
  instability: number
}

function couplingOf(graph: Graph, useDeclared: boolean): Map<string, Coupling> {
  const moduleByFileId = new Map<string, string>()
  for (const node of graph.nodes) {
    if (node.kind === 'file') moduleByFileId.set(node.id, moduleOf(node.path, node.module, useDeclared))
  }
  const dependsOn = new Map<string, Set<string>>()
  const dependedBy = new Map<string, Set<string>>()
  for (const module of moduleByFileId.values()) {
    if (!dependsOn.has(module)) dependsOn.set(module, new Set())
    if (!dependedBy.has(module)) dependedBy.set(module, new Set())
  }
  for (const edge of graph.edges) {
    if (!DEPENDENCY_EDGE_TYPES.has(edge.type)) continue
    const from = moduleByFileId.get(edge.source)
    const to = moduleByFileId.get(edge.target)
    if (from === undefined || to === undefined || from === to) continue
    dependsOn.get(from)?.add(to)
    dependedBy.get(to)?.add(from)
  }
  const result = new Map<string, Coupling>()
  for (const module of dependsOn.keys()) {
    const fanOut = dependsOn.get(module)?.size ?? 0
    const fanIn = dependedBy.get(module)?.size ?? 0
    result.set(module, { fanIn, fanOut, instability: fanIn + fanOut === 0 ? 0 : round4(fanOut / (fanIn + fanOut)) })
  }
  return result
}

function metric(base: number | undefined, head: number | undefined): { base: number | null; head: number | null; delta: number } {
  return { base: base ?? null, head: head ?? null, delta: round4((head ?? 0) - (base ?? 0)) }
}

function findingKey(finding: ArchitectureFinding): string {
  return [finding.from, finding.to, finding.edgeKind, finding.file, finding.rule].join('\0')
}

function toFinding(finding: ArchitectureFinding): GraphDiffFinding {
  return { from: finding.from, to: finding.to, edgeKind: finding.edgeKind, file: finding.file, rule: String(finding.rule), line: finding.line }
}

function compareFindings(left: GraphDiffFinding, right: GraphDiffFinding): number {
  return compareStrings(left.file, right.file)
    || compareStrings(left.from, right.from)
    || compareStrings(left.to, right.to)
    || compareStrings(left.rule, right.rule)
    || compareStrings(left.edgeKind, right.edgeKind)
}

function findingMap(graph: Graph): Map<string, ArchitectureFinding> {
  const out = new Map<string, ArchitectureFinding>()
  for (const finding of graph.architecture?.findings ?? []) {
    const key = findingKey(finding)
    const existing = out.get(key)
    if (!existing || finding.line < existing.line) out.set(key, finding)
  }
  return out
}

function cycleKeys(graph: Graph): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const cycle of collectFileCycles(graph)) out.set(cycle.paths.join('\0'), cycle.paths)
  return out
}

function sideOf(graph: Graph, edges: Map<string, GraphDiffEdge>): GraphDiffSide {
  let files = 0
  for (const node of graph.nodes) if (node.kind === 'file') files += 1
  return { schemaVersion: graph.schemaVersion, files, dependencies: edges.size, architecture: graph.architecture !== undefined }
}

/**
 * Compare two graphs. Pure and deterministic: identical inputs always give byte-identical JSON, and every list is
 * sorted by code-unit order. Edges are keyed by (importing path, type, target path or external package), so line
 * moves and node-id changes are not differences. Violations are keyed by (from, to, edge kind, file, rule) for the
 * same reason. Cycles are keyed by their full member set.
 */
export function diffGraphs(base: Graph, head: Graph, options: GraphDiffOptions = {}): GraphDiff {
  const baseEdges = dependencyEdges(base)
  const headEdges = dependencyEdges(head)
  const added: GraphDiffEdge[] = []
  const removed: GraphDiffEdge[] = []
  for (const [key, edge] of headEdges) if (!baseEdges.has(key)) added.push(edge)
  for (const [key, edge] of baseEdges) if (!headEdges.has(key)) removed.push(edge)
  added.sort(compareEdgeRows)
  removed.sort(compareEdgeRows)
  const cap = options.maxEdges
  const capped = (rows: GraphDiffEdge[]): GraphDiffEdge[] => (cap === undefined ? rows : rows.slice(0, cap))

  const baseCycles = cycleKeys(base)
  const headCycles = cycleKeys(head)
  const introduced = [...headCycles].filter(([key]) => !baseCycles.has(key)).map(([, paths]) => paths)
  const resolved = [...baseCycles].filter(([key]) => !headCycles.has(key)).map(([, paths]) => paths)
  const compareCycles = (left: string[], right: string[]): number => compareStrings(left.join('\0'), right.join('\0'))
  introduced.sort(compareCycles)
  resolved.sort(compareCycles)

  const baseFindings = findingMap(base)
  const headFindings = findingMap(head)
  const newFindings = [...headFindings].filter(([key]) => !baseFindings.has(key)).map(([, finding]) => toFinding(finding))
  const fixedFindings = [...baseFindings].filter(([key]) => !headFindings.has(key)).map(([, finding]) => toFinding(finding))
  newFindings.sort(compareFindings)
  fixedFindings.sort(compareFindings)

  const useDeclared = [...base.nodes, ...head.nodes].some(node => node.kind === 'file' && node.module !== undefined)
  const baseCoupling = couplingOf(base, useDeclared)
  const headCoupling = couplingOf(head, useDeclared)
  const modules: GraphDiffModule[] = []
  for (const name of [...new Set([...baseCoupling.keys(), ...headCoupling.keys()])].sort(compareStrings)) {
    const before = baseCoupling.get(name)
    const after = headCoupling.get(name)
    const row: GraphDiffModule = {
      module: name,
      fanIn: metric(before?.fanIn, after?.fanIn),
      fanOut: metric(before?.fanOut, after?.fanOut),
      instability: metric(before?.instability, after?.instability)
    }
    const same = before !== undefined && after !== undefined
      && before.fanIn === after.fanIn && before.fanOut === after.fanOut && before.instability === after.instability
    if (!same) modules.push(row)
  }

  return {
    format: GRAPH_DIFF_FORMAT,
    base: sideOf(base, baseEdges),
    head: sideOf(head, headEdges),
    moduleSource: useDeclared ? 'declared' : 'directory',
    edges: { added: capped(added), removed: capped(removed) },
    cycles: { introduced, resolved },
    violations: { introduced: newFindings, fixed: fixedFindings },
    modules,
    summary: {
      edgesAdded: added.length,
      edgesRemoved: removed.length,
      cyclesIntroduced: introduced.length,
      cyclesResolved: resolved.length,
      violationsIntroduced: newFindings.length,
      violationsFixed: fixedFindings.length,
      modulesChanged: modules.length
    }
  }
}
