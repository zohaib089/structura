type Rec = Record<string, unknown>
const rec = (v: unknown): Rec | null => v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Rec : null
const arr = (v: unknown): unknown[] => Array.isArray(v) ? v : []
const str = (v: unknown): string => typeof v === 'string' ? v : ''
const cmp = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0

export interface DriftRuleBreak { key: string; rule: string; source: string; target: string; message: string }
export interface DriftCycle { key: string; nodes: string[] }
export type DriftTrend = 'improved' | 'regressed' | 'unchanged'

function ruleBreaks(graph: Rec | null, report: Rec | null): Map<string, DriftRuleBreak> {
  const out = new Map<string, DriftRuleBreak>()
  const add = (rule: string, source: string, target: string, message: string) => {
    const key = JSON.stringify([rule, source, target])
    const previous = out.get(key)
    if (!previous || cmp(message, previous.message) < 0) out.set(key, { key, rule, source, target, message })
  }
  const architecture = rec(graph?.architecture)
  if (Array.isArray(architecture?.findings)) {
    for (const raw of architecture.findings) {
      const f = rec(raw)
      if (!f) continue
      const rule = str(f.rule)
      const source = str(f.from) || str(f.file)
      const target = str(f.to)
      add(rule, source, target, str(f.message) || `${source} -> ${target} (${rule})`)
    }
  } else {
    for (const raw of arr(report?.findings)) {
      const f = rec(raw)
      if (!f) continue
      const rule = str(f.rule)
      if (/^(architecture|drift)([/:.-]|$)/i.test(rule)) {
        add(rule, str(f.source) || str(f.from) || str(f.file), str(f.target) || str(f.to), str(f.message))
      }
    }
  }
  return out
}

/** Iterative Kosaraju: cyclic strongly connected components of file imports. */
function graphCycles(graph: Rec | null): string[][] {
  const files = new Map<string, string>()
  for (const raw of arr(graph?.nodes)) {
    const n = rec(raw)
    if (n?.kind === 'file' && typeof n.id === 'string' && typeof n.path === 'string') files.set(n.id, n.path)
  }
  const forward = new Map<string, string[]>()
  const reverse = new Map<string, string[]>()
  for (const id of files.keys()) { forward.set(id, []); reverse.set(id, []) }
  const self = new Set<string>()
  for (const raw of arr(graph?.edges)) {
    const e = rec(raw)
    if (!e || (e.type !== 'imports' && e.type !== 'reexports')) continue
    if (typeof e.source !== 'string' || typeof e.target !== 'string' || !files.has(e.source) || !files.has(e.target)) continue
    forward.get(e.source)!.push(e.target)
    reverse.get(e.target)!.push(e.source)
    if (e.source === e.target) self.add(e.source)
  }
  const seen = new Set<string>()
  const order: string[] = []
  for (const root of files.keys()) {
    if (seen.has(root)) continue
    seen.add(root)
    const stack: Array<{ id: string; i: number }> = [{ id: root, i: 0 }]
    while (stack.length) {
      const top = stack[stack.length - 1]!
      const next = forward.get(top.id)!
      if (top.i < next.length) {
        const id = next[top.i++]!
        if (!seen.has(id)) { seen.add(id); stack.push({ id, i: 0 }) }
      } else {
        order.push(top.id)
        stack.pop()
      }
    }
  }
  seen.clear()
  const cycles: string[][] = []
  for (let k = order.length - 1; k >= 0; k--) {
    const root = order[k]!
    if (seen.has(root)) continue
    seen.add(root)
    const component: string[] = []
    const stack = [root]
    while (stack.length) {
      const id = stack.pop()!
      component.push(id)
      for (const prev of reverse.get(id)!) {
        if (!seen.has(prev)) { seen.add(prev); stack.push(prev) }
      }
    }
    if (component.length > 1 || self.has(root)) cycles.push(component.map(id => files.get(id)!))
  }
  return cycles
}

function cycles(graph: Rec | null, report: Rec | null): Map<string, DriftCycle> {
  const out = new Map<string, DriftCycle>()
  const add = (nodes: string[]) => {
    const normalized = [...new Set(nodes.filter(Boolean))].sort(cmp)
    if (normalized.length === 0) return
    const key = JSON.stringify(normalized)
    out.set(key, { key, nodes: normalized })
  }
  if (Array.isArray(report?.findings)) {
    for (const raw of report.findings) {
      const f = rec(raw)
      if (!f || !/cycle/i.test(`${str(f.rule)} ${str(f.section)}`)) continue
      const message = str(f.message)
      if (Array.isArray(f.cycle)) add(f.cycle.filter((x): x is string => typeof x === 'string'))
      else if (message.startsWith('Import cycle: ')) add(message.slice('Import cycle: '.length).split(' → ').map(x => x.trim()))
      else if (Array.isArray(f.files) && f.files.length > 0) add(f.files.filter((x): x is string => typeof x === 'string'))
      else add([str(f.file) || message || str(f.rule)])
    }
  } else {
    for (const cycle of graphCycles(graph)) add(cycle)
  }
  return out
}

function difference<T extends { key: string }>(a: Map<string, T>, b: Map<string, T>): T[] {
  return [...a.values()].filter(item => !b.has(item.key)).sort((x, y) => cmp(x.key, y.key))
}

export interface DriftScan {
  scanId: string
  createdAt: unknown
  ruleBreaks: number
  circularLinks: number
  hotspots: number
  qualityScore: number | null
  nodeCount: number
  edgeCount: number
}

export function driftScan(scanId: string, row: Rec, metrics: Rec | undefined): DriftScan {
  const graph = rec(row.graph_json)
  return {
    scanId,
    createdAt: row.created_at ?? null,
    ruleBreaks: Number(metrics?.rule_breaks ?? 0),
    circularLinks: Number(metrics?.circular_links ?? 0),
    hotspots: Number(metrics?.hotspots ?? 0),
    qualityScore: metrics?.quality_score == null ? null : Number(metrics.quality_score),
    nodeCount: arr(graph?.nodes).length,
    edgeCount: arr(graph?.edges).length
  }
}

/**
 * Trend priority: a change in rule breaks decides the trend. Otherwise any increase in cycles or hotspots,
 * or a decrease in quality, is a regression; any remaining improvement is improved; else unchanged.
 */
export function driftTrend(delta: { ruleBreaks: number; circularLinks: number; hotspots: number; qualityScore: number | null }): DriftTrend {
  if (delta.ruleBreaks > 0) return 'regressed'
  if (delta.ruleBreaks < 0) return 'improved'
  if (delta.circularLinks > 0 || delta.hotspots > 0 || (delta.qualityScore !== null && delta.qualityScore < 0)) return 'regressed'
  if (delta.circularLinks < 0 || delta.hotspots < 0 || (delta.qualityScore !== null && delta.qualityScore > 0)) return 'improved'
  return 'unchanged'
}

export function compareScanDrift(
  base: DriftScan, head: DriftScan,
  baseRow: Rec, headRow: Rec
) {
  const delta = {
    ruleBreaks: head.ruleBreaks - base.ruleBreaks,
    circularLinks: head.circularLinks - base.circularLinks,
    hotspots: head.hotspots - base.hotspots,
    qualityScore: base.qualityScore === null || head.qualityScore === null
      ? null
      : Math.round((head.qualityScore - base.qualityScore) * 10) / 10,
    nodeCount: head.nodeCount - base.nodeCount,
    edgeCount: head.edgeCount - base.edgeCount
  }
  const trend = driftTrend(delta)

  const bg = rec(baseRow.graph_json), hg = rec(headRow.graph_json)
  const br = rec(baseRow.report_json), hr = rec(headRow.report_json)
  const baseRules = ruleBreaks(bg, br), headRules = ruleBreaks(hg, hr)
  const baseCycles = cycles(bg, br), headCycles = cycles(hg, hr)
  return {
    delta,
    trend,
    newRuleBreaks: difference(headRules, baseRules),
    resolvedRuleBreaks: difference(baseRules, headRules),
    newCycles: difference(headCycles, baseCycles),
    resolvedCycles: difference(baseCycles, headCycles)
  }
}
