import type { Graph } from '@atlasmith/engine'

/**
 * Local project health, worked out on this computer from the latest scan.
 *
 * Score (0–100, whole numbers): start at 100, subtract 5 for every architecture rule break and
 * 3 for every circular dependency, never below 0. The engine's project quality score is kept
 * alongside when the scan produced one, but the pill uses this transparent formula.
 */
export const RULE_BREAK_PENALTY = 5
export const CYCLE_PENALTY = 3

export interface RuleBreakItem {
  file: string
  line: number | null
  rule: string
  from: string | null
  to: string | null
}

export interface LocalHealthSummary {
  root: string
  scannedAt: string
  files: number
  edges: number
  ruleBreaks: number
  cycles: number
  score: number
  qualityScore: number | null
  ruleBreakItems: RuleBreakItem[]
  cycleItems: string[][]
}

type Rec = Record<string, unknown>

function rec(value: unknown): Rec | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Rec) : undefined
}

function arr(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

export function healthScore(ruleBreaks: number, cycles: number): number {
  const raw = 100 - RULE_BREAK_PENALTY * Math.max(0, ruleBreaks) - CYCLE_PENALTY * Math.max(0, cycles)
  return Math.max(0, Math.min(100, Math.round(raw)))
}

/** Tarjan strongly connected components over file → file import / re-export edges. */
function cyclicGroups(nodes: string[], outgoing: Map<string, string[]>): string[][] {
  let counter = 0
  const index = new Map<string, number>()
  const low = new Map<string, number>()
  const onStack = new Set<string>()
  const stack: string[] = []
  const groups: string[][] = []

  const visit = (start: string) => {
    // Iterative DFS so very large projects cannot overflow the call stack.
    const work: Array<{ node: string; next: number }> = [{ node: start, next: 0 }]
    index.set(start, counter)
    low.set(start, counter)
    counter += 1
    stack.push(start)
    onStack.add(start)
    while (work.length) {
      const frame = work[work.length - 1]!
      const peers = outgoing.get(frame.node) ?? []
      if (frame.next < peers.length) {
        const peer = peers[frame.next]!
        frame.next += 1
        if (!index.has(peer)) {
          index.set(peer, counter)
          low.set(peer, counter)
          counter += 1
          stack.push(peer)
          onStack.add(peer)
          work.push({ node: peer, next: 0 })
        } else if (onStack.has(peer)) {
          low.set(frame.node, Math.min(low.get(frame.node)!, index.get(peer)!))
        }
        continue
      }
      work.pop()
      const parent = work[work.length - 1]
      if (parent) low.set(parent.node, Math.min(low.get(parent.node)!, low.get(frame.node)!))
      if (low.get(frame.node) === index.get(frame.node)) {
        const group: string[] = []
        for (;;) {
          const item = stack.pop()!
          onStack.delete(item)
          group.push(item)
          if (item === frame.node) break
        }
        const selfLoop = group.length === 1 && (outgoing.get(group[0]!) ?? []).includes(group[0]!)
        if (group.length > 1 || selfLoop) groups.push(group.sort(compare))
      }
    }
  }

  for (const node of nodes) if (!index.has(node)) visit(node)
  return groups.sort((a, b) => compare(a[0]!, b[0]!))
}

export function summarizeHealth(graph: Graph | unknown, root: string, scannedAt = new Date()): LocalHealthSummary {
  const g = rec(graph)
  const files = new Map<string, string>()
  for (const value of arr(g?.nodes)) {
    const node = rec(value)
    if (node?.kind === 'file' && typeof node.id === 'string' && typeof node.path === 'string') files.set(node.id, node.path)
  }

  const outgoingSets = new Map<string, Set<string>>()
  let importEdges = 0
  for (const value of arr(g?.edges)) {
    const edge = rec(value)
    if (!edge || (edge.type !== 'imports' && edge.type !== 'reexports')) continue
    if (typeof edge.source !== 'string' || typeof edge.target !== 'string') continue
    const source = files.get(edge.source)
    if (source === undefined) continue
    importEdges += 1
    const target = files.get(edge.target)
    if (target === undefined) continue
    let peers = outgoingSets.get(source)
    if (!peers) {
      peers = new Set()
      outgoingSets.set(source, peers)
    }
    peers.add(target)
  }
  const outgoing = new Map<string, string[]>()
  for (const [file, peers] of outgoingSets) outgoing.set(file, [...peers].sort(compare))
  const cycleItems = cyclicGroups([...files.values()].sort(compare), outgoing)

  const ruleBreakItems: RuleBreakItem[] = []
  const seen = new Set<string>()
  for (const value of arr(rec(g?.architecture)?.findings)) {
    const finding = rec(value)
    const file = str(finding?.file)
    const rule = str(finding?.rule)
    if (!finding || !file || !rule) continue
    const line = typeof finding.line === 'number' && Number.isFinite(finding.line) ? Math.max(1, Math.floor(finding.line)) : null
    const key = JSON.stringify([file, line, rule, str(finding.to)])
    if (seen.has(key)) continue
    seen.add(key)
    ruleBreakItems.push({ file, line, rule, from: str(finding.from), to: str(finding.to) })
  }
  ruleBreakItems.sort((a, b) => compare(a.file, b.file) || (a.line ?? 0) - (b.line ?? 0) || compare(a.rule, b.rule))

  const summary = rec(g?.summary)
  const fileCount = typeof summary?.files === 'number' ? summary.files : files.size
  const edgeCount = typeof summary?.edges === 'number' ? summary.edges : importEdges
  const quality = rec(rec(g?.quality)?.project)?.score
  const ruleBreaks = ruleBreakItems.length
  const cycles = cycleItems.length

  return {
    root,
    scannedAt: scannedAt.toISOString(),
    files: fileCount,
    edges: edgeCount,
    ruleBreaks,
    cycles,
    score: healthScore(ruleBreaks, cycles),
    qualityScore: typeof quality === 'number' && Number.isFinite(quality) ? Math.round(quality) : null,
    ruleBreakItems,
    cycleItems
  }
}

export function plural(count: number, one: string, many = one + 's'): string {
  return `${count} ${count === 1 ? one : many}`
}
