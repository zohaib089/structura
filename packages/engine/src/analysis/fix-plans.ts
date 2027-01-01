/**
 * Deterministic fix plans for rule breaks, import cycles and hotspots.
 * Complements buildFindingFixSuggestions (R15); plan ids link to those suggestions via suggestionId. Pure: reads a graph, never files or the network.
 */
import { CONFIG_FILE } from '../brand.js'
import { violationRule } from '../architecture/drift.js'
import { collectFileCycles } from '../graph/quality.js'
import type { FileNode, Graph, GraphEdge, SymbolNode } from '../graph/types.js'

export const HOTSPOT_FIX_THRESHOLD = 80

export interface FixLocation {
  file: string
  line: number
}

export interface ReexportCandidate {
  /** Barrel file that re-exports the target and sits in an allowed module. */
  barrel: string
  module: string
}

export interface FixPlan {
  id: string
  kind: 'rule-break' | 'cycle' | 'hotspot'
  title: string
  /** Existing R15 suggestion this plan extends, when there is one. */
  suggestionId?: string
  locations: FixLocation[]
  steps: string[]
  /** Rule breaks: modules the source module may depend on instead. */
  allowedTargets?: string[]
  reexportCandidates?: ReexportCandidate[]
  /** Cycles: the weakest edge to break. */
  weakestEdge?: { from: string; to: string; line: number; imports: number }
  /** Hotspots: symbols to extract, largest first. */
  symbols?: Array<{ name: string; line: number; lines: number }>
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
const DEP = new Set(['imports', 'reexports'])

function fileOf(id: string, symbols: Map<string, SymbolNode>): string | undefined {
  if (id.startsWith('file:')) return id
  return symbols.get(id)?.file
}

export function buildFixPlans(graph: Graph): FixPlan[] {
  const files = new Map<string, FileNode>()
  const symbols = new Map<string, SymbolNode>()
  for (const n of graph.nodes) {
    if (n.kind === 'file') files.set(n.id, n)
    else if (n.kind === 'symbol') symbols.set(n.id, n)
  }
  const pathOf = (id: string | undefined) => (id === undefined ? undefined : files.get(id)?.path)
  const moduleOf = new Map<string, string | undefined>()
  for (const f of files.values()) moduleOf.set(f.path, f.module)
  const arch = graph.architecture
  const config = arch ? { configPath: arch.config, defaultPolicy: arch.defaultPolicy, modules: arch.modules } : undefined
  const plans: FixPlan[] = []

  // Rule breaks, grouped by module pair like the R15 suggestions.
  const groups = new Map<string, { from: string; to: string; locations: FixLocation[]; targets: Set<string> }>()
  for (const f of arch?.findings ?? []) {
    const key = `${f.from}\u0000${f.to}`
    const g = groups.get(key) ?? { from: f.from, to: f.to, locations: [], targets: new Set<string>() }
    g.locations.push({ file: f.file, line: f.line })
    groups.set(key, g)
  }
  for (const g of [...groups.values()].sort((a, b) => cmp(a.from, b.from) || cmp(a.to, b.to))) {
    g.locations.sort((a, b) => cmp(a.file, b.file) || a.line - b.line)
    const allowed: string[] = []
    if (config) {
      const source = config.modules.find(m => m.name === g.from)
      for (const m of config.modules) {
        if (m.name === g.to) continue
        if (violationRule(source, g.from, m.name, config) === undefined) allowed.push(m.name)
      }
    }
    const allowedTargets = [...new Set(allowed)].sort(cmp)
    // Barrels in an allowed module that re-export a file of the forbidden target module.
    const targetFiles = new Set([...files.values()].filter(f => f.module === g.to).map(f => f.id))
    const candidates = new Map<string, ReexportCandidate>()
    for (const e of graph.edges) {
      if (e.type !== 'reexports') continue
      const barrel = pathOf(fileOf(e.source, symbols))
      if (!barrel || !targetFiles.has(fileOf(e.target, symbols) ?? '')) continue
      const mod = moduleOf.get(barrel)
      if (mod !== undefined && allowedTargets.includes(mod)) candidates.set(barrel, { barrel, module: mod })
    }
    const reexportCandidates = [...candidates.values()].sort((a, b) => cmp(a.barrel, b.barrel))
    const via = allowedTargets.filter(m => m !== g.from)
    const steps = [
      `Move the import behind an allowed layer, interface, or re-export: ${via.length > 0 ? `${g.from} may depend on ${via.join(', ')}` : `${g.from} may depend only on itself`}.`,
      reexportCandidates.length > 0
        ? `Import through ${reexportCandidates.map(c => `${c.barrel} (${c.module})`).join(' or ')}, which re-exports files of ${g.to}.`
        : `Or add a re-export of the needed symbols to a file in ${via.length > 0 ? via.join(' or ') : 'an allowed module'}, and import that instead.`,
      `If the dependency is intended, update ${CONFIG_FILE} instead.`
    ]
    plans.push({
      id: `rule-break:${g.from}->${g.to}`,
      kind: 'rule-break',
      title: `Module "${g.from}" depends on "${g.to}" against the declared rules`,
      suggestionId: `architecture-drift:edge:${g.from}->${g.to}`,
      locations: g.locations,
      steps,
      allowedTargets,
      reexportCandidates
    })
  }

  // Cycles: weakest edge = the cycle edge whose source file has the fewest imports to its target.
  const pairCount = new Map<string, number>()
  const depEdges: Array<{ from: string; to: string; line: number }> = []
  for (const e of graph.edges as GraphEdge[]) {
    if (!DEP.has(e.type)) continue
    const from = pathOf(fileOf(e.source, symbols))
    const to = pathOf(fileOf(e.target, symbols))
    if (!from || !to || from === to) continue
    pairCount.set(`${from}\u0000${to}`, (pairCount.get(`${from}\u0000${to}`) ?? 0) + 1)
    depEdges.push({ from, to, line: 'span' in e ? e.span.start.line : 0 })
  }
  for (const cycle of collectFileCycles(graph)) {
    const members = new Set(cycle.paths)
    const edges = depEdges.filter(e => members.has(e.from) && members.has(e.to))
    if (edges.length === 0) continue
    edges.sort((a, b) =>
      (pairCount.get(`${a.from}\u0000${a.to}`) ?? 0) - (pairCount.get(`${b.from}\u0000${b.to}`) ?? 0) ||
      cmp(a.from, b.from) || a.line - b.line || cmp(a.to, b.to))
    const w = edges[0]!
    const count = pairCount.get(`${w.from}\u0000${w.to}`) ?? 0
    const paths = [...cycle.paths].sort(cmp)
    plans.push({
      id: `cycle:${paths.join('|')}`,
      kind: 'cycle',
      title: `Import cycle across ${paths.length} files`,
      suggestionId: `import-cycle:${paths.join('|')}`,
      locations: [{ file: w.from, line: w.line }],
      weakestEdge: { from: w.from, to: w.to, line: w.line, imports: count },
      steps: [
        `Break the weakest edge: ${w.from} line ${w.line} imports ${w.to} (${count} import${count === 1 ? '' : 's'} between them).`,
        `Move the symbols ${w.from} needs from ${w.to} into a new leaf file that neither imports, or invert the dependency.`,
        'Rescan to confirm the cycle is gone.'
      ]
    })
  }

  // Hotspots: largest top-level symbols in files scoring >= threshold.
  for (const f of [...files.values()].sort((a, b) => cmp(a.path, b.path))) {
    const score = f.hotspot?.score ?? 0
    if (score < HOTSPOT_FIX_THRESHOLD) continue
    const own = [...symbols.values()]
      .filter(s => s.file === f.id && s.parent === undefined)
      .map(s => ({ name: s.label, line: s.span.start.line, lines: Math.max(1, s.span.end.line - s.span.start.line + 1) }))
      .sort((a, b) => b.lines - a.lines || a.line - b.line || cmp(a.name, b.name))
      .slice(0, 3)
    plans.push({
      id: `hotspot:${f.path}`,
      kind: 'hotspot',
      title: `${f.path} is a hotspot (score ${score})`,
      locations: [{ file: f.path, line: own[0]?.line ?? 1 }],
      symbols: own,
      steps: [
        own.length > 0
          ? `Extract ${own.map(s => `${s.name} (line ${s.line}, ${s.lines} lines)`).join(', ')} into smaller files with a single responsibility.`
          : 'Split this file into smaller files with a single responsibility.',
        'Keep the public entry point re-exporting moved symbols if callers depend on the old path.',
        'Rescan to confirm the hotspot score dropped.'
      ]
    })
  }
  return plans
}

export function formatFixPlans(plans: readonly FixPlan[]): string {
  if (plans.length === 0) return 'fix plans: none\n'
  const lines = [`fix plans: ${plans.length}`]
  plans.forEach((p, i) => {
    lines.push('', `${i + 1}. [${p.kind}] ${p.title}`)
    for (const loc of p.locations) lines.push(`   at ${loc.file}:${loc.line}`)
    for (const step of p.steps) lines.push(`   - ${step}`)
  })
  return `${lines.join('\n')}\n`
}
