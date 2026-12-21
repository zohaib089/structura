/**
 * Pure, deterministic scan-to-scan comparison for Atlasmith: graph.json file/edge changes plus report.json v1
 * finding changes. Large arrays are capped with exact totals so responses stay bounded.
 */
export const COMPARE_MAX_ITEMS = 200
export const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'] as const
export type Severity = typeof SEVERITIES[number]

export interface CappedList<T> { items: T[]; total: number; truncated: boolean }
export interface CompareEdge { from: string; to: string; kind: string }
export interface CompareFinding { key: string; section: string; severity: string; rule: string | null; files: string[]; message: string }
export interface Count { base: number; head: number; delta: number }

export interface ScanCompareResult {
  graph: {
    nodes: Count
    edges: Count
    files: Count
    internalEdges: Count
    addedFiles: CappedList<string>
    removedFiles: CappedList<string>
    addedEdges: CappedList<CompareEdge>
    removedEdges: CappedList<CompareEdge>
  }
  report: {
    base: boolean
    head: boolean
    /** Present only when both scans have report_json. */
    newFindings: CappedList<CompareFinding> | null
    resolvedFindings: CappedList<CompareFinding> | null
    findings: Count | null
    bySeverity: Record<Severity, Count> | null
    cycles: Count | null
  }
}

const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : []
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
const count = (base: number, head: number): Count => ({ base, head, delta: head - base })

export function cap<T>(items: T[], max = COMPARE_MAX_ITEMS): CappedList<T> {
  return { items: items.slice(0, max), total: items.length, truncated: items.length > max }
}

interface GraphIndex { nodes: number; edges: number; files: Set<string>; internalEdges: Map<string, CompareEdge> }

function indexGraph(graph: unknown): GraphIndex {
  const g = record(graph)
  const nodes = list(g?.nodes)
  const edges = list(g?.edges)
  const filePathById = new Map<string, string>()
  for (const raw of nodes) {
    const node = record(raw)
    if (node?.kind === 'file' && typeof node.id === 'string' && typeof node.path === 'string') filePathById.set(node.id, node.path)
  }
  const internalEdges = new Map<string, CompareEdge>()
  for (const raw of edges) {
    const edge = record(raw)
    if (!edge || typeof edge.source !== 'string' || typeof edge.target !== 'string') continue
    const from = filePathById.get(edge.source)
    const to = filePathById.get(edge.target)
    if (from === undefined || to === undefined) continue
    const kind = typeof edge.type === 'string' ? edge.type : 'unknown'
    internalEdges.set(`${from}\u0000${to}\u0000${kind}`, { from, to, kind })
  }
  return { nodes: nodes.length, edges: edges.length, files: new Set(filePathById.values()), internalEdges }
}

function findingKey(finding: Record<string, unknown>): CompareFinding {
  const section = typeof finding.section === 'string' ? finding.section : 'unknown'
  const rule = typeof finding.rule === 'string' ? finding.rule : null
  const files = [...new Set(
    [finding.file, ...list(finding.files)].filter((f): f is string => typeof f === 'string' && f.length > 0)
  )].sort(compare)
  const message = typeof finding.message === 'string' ? finding.message : ''
  // Line numbers and ids shift between scans; rule/section + files + message identify the same issue.
  const key = [section, rule ?? '', files.join('|'), rule ? '' : message].join('\u0000')
  return { key, section, severity: typeof finding.severity === 'string' ? finding.severity : 'info', rule, files, message }
}

function findingsOf(report: unknown): CompareFinding[] {
  return list(record(report)?.findings).map(record).filter((f): f is Record<string, unknown> => f !== null).map(findingKey)
}

const isCycle = (f: CompareFinding) => /cycle/i.test(`${f.rule ?? ''} ${f.section}`)

function multiset(findings: CompareFinding[]): Map<string, CompareFinding[]> {
  const map = new Map<string, CompareFinding[]>()
  for (const f of findings) map.set(f.key, [...(map.get(f.key) ?? []), f])
  return map
}

/** Items in `a` not matched (by key, counting duplicates) in `b`, sorted deterministically. */
function unmatched(a: CompareFinding[], b: CompareFinding[]): CompareFinding[] {
  const remaining = multiset(b)
  const out: CompareFinding[] = []
  for (const f of a) {
    const bucket = remaining.get(f.key)
    if (bucket && bucket.length > 0) bucket.pop()
    else out.push(f)
  }
  return out.sort((x, y) => compare(x.key, y.key) || compare(x.severity, y.severity))
}

export function compareScans(
  base: { graph: unknown; report: unknown },
  head: { graph: unknown; report: unknown },
  max = COMPARE_MAX_ITEMS
): ScanCompareResult {
  const b = indexGraph(base.graph)
  const h = indexGraph(head.graph)
  const edgeSort = (x: CompareEdge, y: CompareEdge) => compare(x.from, y.from) || compare(x.to, y.to) || compare(x.kind, y.kind)
  const graph = {
    nodes: count(b.nodes, h.nodes),
    edges: count(b.edges, h.edges),
    files: count(b.files.size, h.files.size),
    internalEdges: count(b.internalEdges.size, h.internalEdges.size),
    addedFiles: cap([...h.files].filter(f => !b.files.has(f)).sort(compare), max),
    removedFiles: cap([...b.files].filter(f => !h.files.has(f)).sort(compare), max),
    addedEdges: cap([...h.internalEdges].filter(([k]) => !b.internalEdges.has(k)).map(([, e]) => e).sort(edgeSort), max),
    removedEdges: cap([...b.internalEdges].filter(([k]) => !h.internalEdges.has(k)).map(([, e]) => e).sort(edgeSort), max)
  }

  const hasBase = record(base.report) !== null
  const hasHead = record(head.report) !== null
  if (!hasBase || !hasHead) {
    return { graph, report: { base: hasBase, head: hasHead, newFindings: null, resolvedFindings: null, findings: null, bySeverity: null, cycles: null } }
  }
  const bf = findingsOf(base.report)
  const hf = findingsOf(head.report)
  const bySeverity = Object.fromEntries(SEVERITIES.map(s => [s, count(
    bf.filter(f => f.severity === s).length, hf.filter(f => f.severity === s).length
  )])) as Record<Severity, Count>
  return {
    graph,
    report: {
      base: true,
      head: true,
      newFindings: cap(unmatched(hf, bf), max),
      resolvedFindings: cap(unmatched(bf, hf), max),
      findings: count(bf.length, hf.length),
      bySeverity,
      cycles: count(bf.filter(isCycle).length, hf.filter(isCycle).length)
    }
  }
}
