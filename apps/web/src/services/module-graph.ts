/**
 * Pure adapter: the API module rollup (`GET .../graph?level=module`) -> a GraphDocument the viewer renders.
 * Each module becomes a file-like node (label = module name, path = module path, counts in docSummary);
 * inter-module links become weighted edges.
 */
import type { FileNode, GenericEdge, GraphDocument } from '../viewer/graph-types'

export interface ModuleRollupNode {
  id: string
  name: string
  path: string
  fileCount: number
  symbolCount: number
  findingCount: number
  highestSeverity: 'info' | 'warning' | 'error' | null
}
export interface ModuleRollupEdge { source: string; target: string; weight: number; edgeCount: number }
export interface ModuleRollup {
  level: 'module'
  depth: number
  totalNodes: number
  totalEdges: number
  moduleCount: number
  interModuleEdgeCount: number
  modules: ModuleRollupNode[]
  edges: ModuleRollupEdge[]
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v)
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0)
const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** Validate the raw API payload; returns null when it is not a module rollup. */
export function parseModuleRollup(raw: unknown): ModuleRollup | null {
  if (!isObj(raw) || raw.level !== 'module') return null
  const modules: ModuleRollupNode[] = (Array.isArray(raw.modules) ? raw.modules : []).filter(isObj).flatMap(m => {
    const id = str(m.id)
    if (!id) return []
    const sev = m.highestSeverity
    return [{
      id,
      name: str(m.name) || id,
      path: str(m.path) || id,
      fileCount: num(m.fileCount),
      symbolCount: num(m.symbolCount),
      findingCount: num(m.findingCount),
      highestSeverity: sev === 'info' || sev === 'warning' || sev === 'error' ? sev : null
    }]
  })
  const ids = new Set(modules.map(m => m.id))
  const edges: ModuleRollupEdge[] = (Array.isArray(raw.edges) ? raw.edges : []).filter(isObj).flatMap(e => {
    const source = str(e.source)
    const target = str(e.target)
    if (!ids.has(source) || !ids.has(target) || source === target) return []
    return [{ source, target, weight: num(e.weight), edgeCount: num(e.edgeCount) }]
  })
  return {
    level: 'module',
    depth: num(raw.depth),
    totalNodes: num(raw.totalNodes),
    totalEdges: num(raw.totalEdges),
    moduleCount: modules.length,
    interModuleEdgeCount: edges.length,
    modules,
    edges
  }
}

export const moduleNodeId = (id: string) => 'module:' + id

export function moduleCountsSummary(m: ModuleRollupNode): string {
  return `${m.fileCount} files · ${m.symbolCount} symbols · ${m.findingCount} findings`
}

export function moduleRollupToGraph(rollup: ModuleRollup): GraphDocument {
  const span = { start: { line: 1, col: 1 }, end: { line: 1, col: 1 } }
  const nodes: FileNode[] = rollup.modules.map(m => ({
    id: moduleNodeId(m.id),
    kind: 'file',
    path: m.path,
    label: m.name,
    language: null,
    lineCount: null,
    parse: { status: 'parsed' },
    module: m.name,
    docSummary: moduleCountsSummary(m)
  }))
  const edges: GenericEdge[] = rollup.edges.map(e => ({
    source: moduleNodeId(e.source),
    type: 'imports',
    target: moduleNodeId(e.target),
    provenance: 'EXTRACTED',
    span,
    confidence: undefined,
    reason: `${e.weight} links`
  }))
  for (const e of edges) delete e.confidence
  return {
    schemaVersion: '1.0.0',
    summary: { nodes: nodes.length, edges: edges.length, files: nodes.length },
    coverage: {
      files: { discovered: nodes.length, parsed: nodes.length, partial: 0, failed: 0, skipped: 0, ignored: 0 },
      byLanguage: [],
      skipped: [],
      ignored: [],
      unresolved: [],
      accounting: { discovered: nodes.length, accounted: nodes.length }
    },
    nodes,
    edges
  }
}

/** Summary returned with ?level=subgraph&module=<path>. */
export interface ModuleSubgraphSummary {
  module: string
  internalNodeCount: number
  boundaryNodeCount: number
  edgeCount: number
}

const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0)

export function parseModuleSubgraphSummary(raw: unknown, fallbackModule = ''): ModuleSubgraphSummary | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  const module = typeof r.module === 'string' && r.module ? r.module : fallbackModule
  if (!module) return null
  return {
    module,
    internalNodeCount: count(r.internalNodeCount),
    boundaryNodeCount: count(r.boundaryNodeCount),
    edgeCount: count(r.edgeCount)
  }
}

/** Module path behind a Module overview node id ('module:<path>'), else null. */
export function modulePathFromNodeId(id: string | null | undefined): string | null {
  if (!id || !id.startsWith('module:')) return null
  const path = id.slice('module:'.length)
  return path || null
}
