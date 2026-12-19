/**
 * Module-level rollup of a stored Atlasmith graph.json document (`?level=module` on the scan graph route).
 *
 * Reads the engine's graph shape defensively (the stored JSON is untyped at this layer):
 * - `file` nodes carry `path`, and optionally `entryCandidate` / `entryCandidates`;
 * - `symbol` nodes carry `file` (the id of their file node) and optionally `parent`;
 * - `directory` nodes carry `path`; `external` / `unresolved` nodes have no path and map to `(root)`;
 * - edges are `{ source, type, target }`; `contains` edges are structural and are not counted as dependencies;
 * - architecture findings live in `architecture.findings[]` with a repo-relative `file`.
 */
export const ROOT_MODULE = '(root)'
export const MODULE_DEPTH_MIN = 1
export const MODULE_DEPTH_MAX = 3
export const MODULE_DEPTH_DEFAULT = 2
const MAX_SAMPLE_PATHS = 5

const SEVERITY_RANK = { info: 1, warning: 2, error: 3 } as const
export type ModuleSeverity = keyof typeof SEVERITY_RANK

export interface ModuleGraphNode {
  id: string
  kind: 'module'
  name: string
  path: string
  fileCount: number
  symbolCount: number
  nodeCount: number
  internalEdges: number
  findingCount: number
  highestSeverity: ModuleSeverity | null
  entryPaths: string[]
  samplePaths: string[]
}

export interface ModuleGraphEdge {
  source: string
  target: string
  weight: number
  edgeCount: number
  kinds: Record<string, number>
}

export interface ModuleGraph {
  level: 'module'
  depth: number
  totalNodes: number
  totalEdges: number
  moduleCount: number
  interModuleEdgeCount: number
  modules: ModuleGraphNode[]
  edges: ModuleGraphEdge[]
}

type Obj = Record<string, unknown>
const isObj = (value: unknown): value is Obj => value !== null && typeof value === 'object' && !Array.isArray(value)
const str = (value: unknown): string | null => (typeof value === 'string' && value.length > 0 ? value : null)
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

export function normalizePath(path: string): string {
  let out = path.replace(/\\/g, '/')
  while (out.startsWith('./')) out = out.slice(2)
  out = out.replace(/^\/+/, '').replace(/\/{2,}/g, '/')
  return out
}

/** Module key of a file path: `(root)` for top-level files, else the first `min(dirs, depth)` directories. */
export function moduleKeyForFile(path: string, depth: number): string {
  const segments = normalizePath(path).split('/').filter(Boolean)
  const dirs = segments.slice(0, -1)
  if (dirs.length === 0) return ROOT_MODULE
  return dirs.slice(0, Math.min(dirs.length, depth)).join('/')
}

/** Module key of a directory path (all segments are directories). */
function moduleKeyForDirectory(path: string, depth: number): string {
  const dirs = normalizePath(path).split('/').filter(Boolean)
  if (dirs.length === 0) return ROOT_MODULE
  return dirs.slice(0, Math.min(dirs.length, depth)).join('/')
}

function severityOf(finding: Obj): ModuleSeverity {
  const raw = str(finding.severity)
  if (raw === 'info' || raw === 'warning' || raw === 'error') return raw
  // Architecture findings are policy violations; treat them as errors unless a severity is given.
  return 'error'
}

interface Bucket {
  fileCount: number
  symbolCount: number
  nodeCount: number
  internalEdges: number
  findingCount: number
  severity: number
  entryPaths: Set<string>
  filePaths: Set<string>
}

const takeSorted = (values: Set<string>) => [...values].sort(compare).slice(0, MAX_SAMPLE_PATHS)

export function buildModuleGraph(graph: unknown, depth = MODULE_DEPTH_DEFAULT): ModuleGraph {
  if (!Number.isInteger(depth) || depth < MODULE_DEPTH_MIN || depth > MODULE_DEPTH_MAX) {
    throw new RangeError(`depth must be an integer from ${MODULE_DEPTH_MIN} to ${MODULE_DEPTH_MAX}`)
  }
  const doc = isObj(graph) ? graph : {}
  const nodes = Array.isArray(doc.nodes) ? doc.nodes.filter(isObj) : []
  const edges = Array.isArray(doc.edges) ? doc.edges.filter(isObj) : []

  const buckets = new Map<string, Bucket>()
  const bucket = (key: string): Bucket => {
    let found = buckets.get(key)
    if (!found) {
      found = {
        fileCount: 0, symbolCount: 0, nodeCount: 0, internalEdges: 0, findingCount: 0, severity: 0,
        entryPaths: new Set(), filePaths: new Set()
      }
      buckets.set(key, found)
    }
    return found
  }

  // Pass 1: file and directory nodes have their own paths.
  const moduleOf = new Map<string, string>()
  const fileModuleByPath = new Map<string, string>()
  for (const node of nodes) {
    const id = str(node.id)
    if (!id) continue
    const path = str(node.path) ?? str(node.filePath)
    if (node.kind === 'file' && path) {
      const key = moduleKeyForFile(path, depth)
      moduleOf.set(id, key)
      fileModuleByPath.set(normalizePath(path), key)
    } else if (node.kind === 'directory' && path) {
      moduleOf.set(id, moduleKeyForDirectory(path, depth))
    }
  }

  // Containment edges (parent -> child) let nodes without a path inherit their owner's module.
  const containerOf = new Map<string, string>()
  for (const edge of edges) {
    const source = str(edge.source)
    const target = str(edge.target)
    if (edge.type === 'contains' && source && target && !containerOf.has(target)) containerOf.set(target, source)
  }

  // Pass 2: everything else maps to its owning file's module, else (root).
  for (const node of nodes) {
    const id = str(node.id)
    if (!id || moduleOf.has(id)) continue
    let key: string | undefined
    const ownerFile = str(node.file)
    if (ownerFile) key = moduleOf.get(ownerFile) ?? fileModuleByPath.get(normalizePath(ownerFile))
    if (!key) {
      const path = str(node.filePath) ?? str(node.path)
      if (path) key = moduleKeyForFile(path, depth)
    }
    // Follow parent/containment links (bounded, cycle-safe).
    let cursor: string | undefined = str(node.parent) ?? containerOf.get(id)
    for (let hops = 0; !key && cursor && hops < 64; hops += 1) {
      key = moduleOf.get(cursor)
      cursor = containerOf.get(cursor)
    }
    moduleOf.set(id, key ?? ROOT_MODULE)
  }

  for (const node of nodes) {
    const id = str(node.id)
    if (!id) continue
    const target = bucket(moduleOf.get(id) ?? ROOT_MODULE)
    target.nodeCount += 1
    if (node.kind === 'file') {
      target.fileCount += 1
      const path = str(node.path)
      if (path) {
        target.filePaths.add(normalizePath(path))
        const hasEntry = isObj(node.entryCandidate) || (Array.isArray(node.entryCandidates) && node.entryCandidates.length > 0)
        if (hasEntry) target.entryPaths.add(normalizePath(path))
      }
    } else if (node.kind === 'symbol') {
      target.symbolCount += 1
    }
  }

  // Findings: architecture.findings[] (by file path) plus any per-node `findings`/`diagnostics` arrays.
  const architecture = isObj(doc.architecture) ? doc.architecture : {}
  const findings = Array.isArray(architecture.findings) ? architecture.findings.filter(isObj) : []
  const addFinding = (key: string, finding: Obj) => {
    const target = bucket(key)
    target.findingCount += 1
    target.severity = Math.max(target.severity, SEVERITY_RANK[severityOf(finding)])
  }
  for (const finding of findings) {
    const file = str(finding.file)
    addFinding(file ? fileModuleByPath.get(normalizePath(file)) ?? moduleKeyForFile(file, depth) : ROOT_MODULE, finding)
  }
  for (const node of nodes) {
    const id = str(node.id)
    if (!id) continue
    for (const field of ['findings', 'diagnostics'] as const) {
      const list = node[field]
      if (Array.isArray(list)) for (const finding of list) if (isObj(finding)) addFinding(moduleOf.get(id) ?? ROOT_MODULE, finding)
    }
  }

  // Inter-module dependency edges; containment edges are structure, not dependencies.
  const rolled = new Map<string, { source: string; target: string; count: number; kinds: Map<string, number> }>()
  let dependencyEdges = 0
  for (const edge of edges) {
    if (edge.type === 'contains') continue
    const source = str(edge.source)
    const target = str(edge.target)
    if (!source || !target) continue
    dependencyEdges += 1
    const from = moduleOf.get(source) ?? ROOT_MODULE
    const to = moduleOf.get(target) ?? ROOT_MODULE
    if (from === to) {
      bucket(from).internalEdges += 1
      continue
    }
    const key = `${from}\u0000${to}`
    let entry = rolled.get(key)
    if (!entry) {
      entry = { source: `module:${from}`, target: `module:${to}`, count: 0, kinds: new Map() }
      rolled.set(key, entry)
    }
    entry.count += 1
    const kind = str(edge.type) ?? 'unknown'
    entry.kinds.set(kind, (entry.kinds.get(kind) ?? 0) + 1)
  }

  const modules: ModuleGraphNode[] = [...buckets.entries()]
    .map(([key, b]) => ({
      id: `module:${key}`,
      kind: 'module' as const,
      name: key,
      path: key,
      fileCount: b.fileCount,
      symbolCount: b.symbolCount,
      nodeCount: b.nodeCount,
      internalEdges: b.internalEdges,
      findingCount: b.findingCount,
      highestSeverity: (Object.keys(SEVERITY_RANK) as ModuleSeverity[]).find(s => SEVERITY_RANK[s] === b.severity) ?? null,
      entryPaths: takeSorted(b.entryPaths),
      samplePaths: takeSorted(b.filePaths)
    }))
    .sort((a, b) => compare(a.id, b.id))

  const moduleEdges: ModuleGraphEdge[] = [...rolled.values()]
    .map(entry => ({
      source: entry.source,
      target: entry.target,
      weight: entry.count,
      edgeCount: entry.count,
      kinds: Object.fromEntries([...entry.kinds.entries()].sort(([a], [b]) => compare(a, b)))
    }))
    .sort((a, b) => compare(a.source, b.source) || compare(a.target, b.target))

  return {
    level: 'module',
    depth,
    totalNodes: nodes.length,
    totalEdges: dependencyEdges,
    moduleCount: modules.length,
    interModuleEdgeCount: moduleEdges.length,
    modules,
    edges: moduleEdges
  }
}
