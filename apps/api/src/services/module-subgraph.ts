import { normalizePath, ROOT_MODULE } from './module-graph.js'

export interface SubgraphSummary {
  module: string
  internalNodeCount: number
  boundaryNodeCount: number
  edgeCount: number
}

export interface ModuleSubgraphResult {
  graph: Record<string, unknown>
  summary: SubgraphSummary
}

type Obj = Record<string, unknown>
const isObj = (value: unknown): value is Obj => value !== null && typeof value === 'object' && !Array.isArray(value)
const str = (value: unknown): string | null => (typeof value === 'string' && value.length > 0 ? value : null)
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/**
 * Validates and normalizes a `?module=` query value.
 * Allows `(root)` or a clean POSIX relative directory path (e.g. `apps/web`).
 * Rejects empty strings, `..` traversal, `.` segments, backslashes, or control characters.
 */
export function normalizeModuleQuery(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  if (/[\u0000-\u001f\u007f\\]/.test(raw)) return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (trimmed === ROOT_MODULE) return ROOT_MODULE
  let out = trimmed
  while (out.startsWith('./')) out = out.slice(2)
  out = out.replace(/^\/+|\/+$/g, '')
  if (!out) return null
  const segments = out.split('/')
  if (segments.some(seg => seg.length === 0 || seg === '.' || seg === '..')) return null
  return segments.join('/')
}

function isFileInModule(filePath: string, targetModule: string): boolean {
  const segments = normalizePath(filePath).split('/').filter(Boolean)
  const dirs = segments.slice(0, -1)
  if (targetModule === ROOT_MODULE) return dirs.length === 0
  if (dirs.length === 0) return false
  const dirPath = dirs.join('/')
  return dirPath === targetModule || dirPath.startsWith(`${targetModule}/`)
}

function isDirectoryInModule(dirPath: string, targetModule: string): boolean {
  const norm = normalizePath(dirPath).replace(/\/+$/, '')
  if (targetModule === ROOT_MODULE) return norm.length === 0
  if (!norm) return false
  return norm === targetModule || norm.startsWith(`${targetModule}/`)
}

/**
 * Extracts a self-consistent `GraphDocument` subgraph for `modulePath` (internal nodes + direct
 * incoming/outgoing edges + direct boundary nodes, with top-level metadata filtered to match).
 * Returns `null` when no internal nodes match `modulePath`.
 */
export function extractModuleSubgraph(graph: unknown, rawModulePath: string): ModuleSubgraphResult | null {
  const targetModule = normalizeModuleQuery(rawModulePath)
  if (!targetModule) return null

  const doc = isObj(graph) ? graph : {}
  const nodes = Array.isArray(doc.nodes) ? doc.nodes.filter(isObj) : []
  const edges = Array.isArray(doc.edges) ? doc.edges.filter(isObj) : []

  const nodeById = new Map<string, Obj>()
  const nodeInModule = new Map<string, boolean>()
  const filePathInModule = new Map<string, boolean>()

  // Pass 1: file and directory nodes have their own paths.
  for (const node of nodes) {
    const id = str(node.id)
    if (!id) continue
    nodeById.set(id, node)
    const path = str(node.path) ?? str(node.filePath)
    if (node.kind === 'file' && path) {
      const inside = isFileInModule(path, targetModule)
      nodeInModule.set(id, inside)
      filePathInModule.set(normalizePath(path), inside)
    } else if (node.kind === 'directory' && path) {
      nodeInModule.set(id, isDirectoryInModule(path, targetModule))
    }
  }

  // Containment edges (parent -> child) let non-file nodes inherit their owner's module.
  const containerOf = new Map<string, string>()
  for (const edge of edges) {
    const source = str(edge.source)
    const target = str(edge.target)
    if (edge.type === 'contains' && source && target && !containerOf.has(target)) containerOf.set(target, source)
  }

  // Pass 2: symbols and other nodes inherit from their owning file/parent, else (root).
  for (const node of nodes) {
    const id = str(node.id)
    if (!id || nodeInModule.has(id)) continue
    let inside: boolean | undefined
    const ownerFile = str(node.file)
    if (ownerFile) {
      inside = nodeInModule.get(ownerFile) ?? filePathInModule.get(normalizePath(ownerFile))
    }
    if (inside === undefined) {
      const path = str(node.filePath) ?? str(node.path)
      if (path) inside = isFileInModule(path, targetModule)
    }
    let cursor: string | undefined = str(node.parent) ?? containerOf.get(id)
    for (let hops = 0; inside === undefined && cursor && hops < 64; hops += 1) {
      inside = nodeInModule.get(cursor)
      cursor = containerOf.get(cursor)
    }
    nodeInModule.set(id, inside ?? (targetModule === ROOT_MODULE))
  }

  const internalIds = new Set<string>()
  for (const [id, inside] of nodeInModule) {
    if (inside) internalIds.add(id)
  }
  if (internalIds.size === 0) return null

  const selectedEdges: Obj[] = []
  const selectedIds = new Set<string>(internalIds)
  for (const edge of edges) {
    const source = str(edge.source)
    const target = str(edge.target)
    if (!source || !target) continue
    if (!internalIds.has(source) && !internalIds.has(target)) continue
    selectedEdges.push(edge)
    if (nodeById.has(source)) selectedIds.add(source)
    if (nodeById.has(target)) selectedIds.add(target)
  }

  const selectedNodes = [...selectedIds]
    .sort(compare)
    .map(id => nodeById.get(id)!)
    .filter(Boolean)

  selectedEdges.sort((a, b) =>
    compare(String(a.source ?? ''), String(b.source ?? '')) ||
    compare(String(a.type ?? ''), String(b.type ?? '')) ||
    compare(String(a.target ?? ''), String(b.target ?? ''))
  )

  const selectedFilePaths = new Set<string>()
  let entryFiles = 0
  let entryCandidatesCount = 0
  for (const node of selectedNodes) {
    if (node.kind === 'file') {
      const path = str(node.path)
      if (path) selectedFilePaths.add(normalizePath(path))
      const list = Array.isArray(node.entryCandidates) ? node.entryCandidates : null
      if (list && list.length > 0) {
        entryFiles += 1
        entryCandidatesCount += list.length
      } else if (isObj(node.entryCandidate)) {
        entryFiles += 1
        entryCandidatesCount += 1
      }
    }
  }

  const out: Obj = { ...doc, nodes: selectedNodes, edges: selectedEdges }

  if (isObj(doc.summary)) {
    const summary: Obj = {
      ...doc.summary,
      nodes: selectedNodes.length,
      edges: selectedEdges.length,
      files: selectedFilePaths.size
    }
    if ('entryCandidates' in doc.summary) {
      summary.entryCandidates = { files: entryFiles, candidates: entryCandidatesCount }
    }
    out.summary = summary
  }

  if (isObj(doc.architecture)) {
    const arch: Obj = { ...doc.architecture }
    const filteredFindings = Array.isArray(doc.architecture.findings)
      ? doc.architecture.findings.filter(f => {
          if (!isObj(f)) return false
          const file = str(f.file)
          return file ? selectedFilePaths.has(normalizePath(file)) : targetModule === ROOT_MODULE
        })
      : undefined
    if (filteredFindings) arch.findings = filteredFindings
    const filteredUnassigned = Array.isArray(doc.architecture.unassigned)
      ? doc.architecture.unassigned.filter(p => typeof p === 'string' && selectedFilePaths.has(normalizePath(p)))
      : undefined
    if (filteredUnassigned) arch.unassigned = filteredUnassigned
    if (isObj(doc.architecture.summary)) {
      arch.summary = {
        ...doc.architecture.summary,
        ...(filteredFindings ? { violations: filteredFindings.length } : {}),
        ...(filteredUnassigned ? { unassignedFiles: filteredUnassigned.length } : {})
      }
    }
    out.architecture = arch
  }

  if (Array.isArray(doc.hotspots)) {
    out.hotspots = doc.hotspots.filter(h => isObj(h) && typeof h.path === 'string' && selectedFilePaths.has(normalizePath(h.path)))
  }

  if (isObj(doc.duplicates) && Array.isArray(doc.duplicates.groups)) {
    const groups = doc.duplicates.groups
      .filter(isObj)
      .map(group => {
        if (Array.isArray(group.occurrences)) {
          const occurrences = group.occurrences.filter(occ => isObj(occ) && typeof occ.path === 'string' && selectedFilePaths.has(normalizePath(occ.path)))
          return occurrences.length >= 2 ? { ...group, occurrences } : null
        }
        return null
      })
      .filter(Boolean)
    out.duplicates = { ...doc.duplicates, groups }
  }

  if (isObj(doc.quality) && Array.isArray(doc.quality.folders)) {
    out.quality = {
      ...doc.quality,
      folders: doc.quality.folders.filter(f => isObj(f) && typeof f.path === 'string' && isDirectoryInModule(f.path, targetModule))
    }
  }

  for (const field of ['entryPoints', 'entryCandidates'] as const) {
    if (Array.isArray(doc[field])) {
      out[field] = (doc[field] as unknown[]).filter(item => {
        if (typeof item === 'string') return selectedIds.has(item) || selectedFilePaths.has(normalizePath(item))
        if (!isObj(item)) return false
        const id = str(item.id)
        if (id && selectedIds.has(id)) return true
        const path = str(item.path) ?? str(item.file)
        return path ? selectedFilePaths.has(normalizePath(path)) : false
      })
    }
  }

  return {
    graph: out,
    summary: {
      module: targetModule,
      internalNodeCount: internalIds.size,
      boundaryNodeCount: selectedIds.size - internalIds.size,
      edgeCount: selectedEdges.length
    }
  }
}
