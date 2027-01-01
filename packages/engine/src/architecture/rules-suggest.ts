/**
 * Deterministic architecture rule suggestion ("rules suggest").
 *
 * Pure: derives modules from the folder structure of a scanned graph, records the
 * cross-module dependencies that exist today, orders modules into layers where
 * dependencies go one way only, and flags minority reverse edges and cycle-closing
 * edges as "likely should be forbidden". No model and no network.
 */
import { CLI_BIN } from '../brand.js'
import { isRuleCheckedProvenance } from './drift.js'
import type { Graph } from '../graph/types.js'

const CONTAINER_DIRS = new Set(['apps', 'packages', 'libs', 'services', 'modules', 'plugins', 'tools'])
/** A reverse direction is a minority when it carries at most this share of the edges between the pair. */
export const MINORITY_MAX_SHARE = 1 / 3
const ROOT_MODULE = 'root'

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

export interface SuggestedModule {
  name: string
  /** Folder the module covers (repo-relative), or null for repo-root files. */
  dir: string | null
  paths: string[]
  files: number
  /** Modules this one may depend on: itself plus observed targets that are not flagged. */
  allow: string[]
  /** Flagged targets, written as an explicit deny list. */
  deny: string[]
}

export interface SuggestedDependency {
  from: string
  to: string
  /** Number of import/reexport edges between files of the two modules. */
  edges: number
}

export interface FlaggedDependency extends SuggestedDependency {
  reason: 'minority-reverse' | 'cycle'
  explanation: string
  /** Edges in the opposite direction, for minority-reverse. */
  reverseEdges?: number
}

export interface RulesSuggestion {
  modules: SuggestedModule[]
  /** Observed cross-module dependencies, sorted by from then to. */
  observed: SuggestedDependency[]
  /** Observed dependencies kept as allowed. */
  allowed: SuggestedDependency[]
  flagged: FlaggedDependency[]
  /** Layers from lowest (depends on nothing) to highest. */
  layers: string[][]
  yaml: string
}

/** Module folder for a repo path, or null for repo-root files. */
export function suggestModuleDir(path: string): string | null {
  const segments = path.split('/').filter(Boolean)
  const dirs = segments.slice(0, -1)
  if (dirs.length === 0) return null
  const first = dirs[0] as string
  if (CONTAINER_DIRS.has(first) && dirs.length >= 2) return `${first}/${dirs[1] as string}`
  return first
}

function slug(dir: string): string {
  const base = dir.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  return /^[a-z]/.test(base) ? base : `m-${base || 'module'}`
}

function nameModules(dirs: readonly (string | null)[]): Map<string | null, string> {
  const shortOf = (dir: string | null) => (dir === null ? ROOT_MODULE : slug(dir.split('/').pop() as string))
  const counts = new Map<string, number>()
  for (const dir of dirs) counts.set(shortOf(dir), (counts.get(shortOf(dir)) ?? 0) + 1)
  const used = new Set<string>()
  const out = new Map<string | null, string>()
  for (const dir of dirs) {
    const short = shortOf(dir)
    let name = counts.get(short) === 1 ? short : slug(dir ?? ROOT_MODULE)
    for (let i = 2; used.has(name); i += 1) name = `${slug(dir ?? ROOT_MODULE)}-${i}`
    used.add(name)
    out.set(dir, name)
  }
  return out
}

const key = (from: string, to: string) => `${from}\u0000${to}`

function stronglyConnected(nodes: readonly string[], edges: ReadonlyMap<string, Set<string>>): string[][] {
  // Iterative Tarjan.
  let index = 0
  const idx = new Map<string, number>()
  const low = new Map<string, number>()
  const onStack = new Set<string>()
  const stack: string[] = []
  const out: string[][] = []
  for (const root of nodes) {
    if (idx.has(root)) continue
    const work: Array<{ node: string; next: string[] }> = [{ node: root, next: [...(edges.get(root) ?? [])].sort(cmp) }]
    idx.set(root, index)
    low.set(root, index)
    index += 1
    stack.push(root)
    onStack.add(root)
    while (work.length > 0) {
      const top = work[work.length - 1] as { node: string; next: string[] }
      const child = top.next.shift()
      if (child !== undefined) {
        if (!idx.has(child)) {
          idx.set(child, index)
          low.set(child, index)
          index += 1
          stack.push(child)
          onStack.add(child)
          work.push({ node: child, next: [...(edges.get(child) ?? [])].sort(cmp) })
        } else if (onStack.has(child)) {
          low.set(top.node, Math.min(low.get(top.node) as number, idx.get(child) as number))
        }
        continue
      }
      work.pop()
      const parent = work[work.length - 1]
      if (parent) low.set(parent.node, Math.min(low.get(parent.node) as number, low.get(top.node) as number))
      if (low.get(top.node) === idx.get(top.node)) {
        const component: string[] = []
        for (;;) {
          const node = stack.pop() as string
          onStack.delete(node)
          component.push(node)
          if (node === top.node) break
        }
        if (component.length > 1) out.push(component.sort(cmp))
      }
    }
  }
  return out.sort((a, b) => cmp(a[0] as string, b[0] as string))
}

export function suggestRules(graph: Graph): RulesSuggestion {
  const fileDir = new Map<string, string | null>()
  const fileCounts = new Map<string | null, number>()
  for (const node of graph.nodes) {
    if (node.kind !== 'file') continue
    const dir = suggestModuleDir(node.path)
    fileDir.set(node.id, dir)
    fileCounts.set(dir, (fileCounts.get(dir) ?? 0) + 1)
  }
  const dirs = [...fileCounts.keys()].sort((a, b) => (a === null ? -1 : b === null ? 1 : cmp(a, b)))
  const names = nameModules(dirs)
  const moduleOfNode = new Map<string, string>()
  for (const [id, dir] of fileDir) moduleOfNode.set(id, names.get(dir) as string)
  for (const node of graph.nodes) {
    if (node.kind !== 'symbol') continue
    const mod = moduleOfNode.get(node.file)
    if (mod) moduleOfNode.set(node.id, mod)
  }

  const pairEdges = new Map<string, SuggestedDependency>()
  for (const edge of graph.edges) {
    if (edge.type !== 'imports' && edge.type !== 'reexports') continue
    if (!isRuleCheckedProvenance(edge.provenance, 'reason' in edge ? edge.reason : undefined)) continue
    const from = moduleOfNode.get(edge.source)
    const to = moduleOfNode.get(edge.target)
    if (!from || !to || from === to) continue
    const k = key(from, to)
    const prior = pairEdges.get(k)
    if (prior) prior.edges += 1
    else pairEdges.set(k, { from, to, edges: 1 })
  }
  const observed = [...pairEdges.values()].sort((a, b) => cmp(a.from, b.from) || cmp(a.to, b.to))

  const flagged = new Map<string, FlaggedDependency>()
  for (const dep of observed) {
    const reverse = pairEdges.get(key(dep.to, dep.from))
    if (!reverse || dep.from > dep.to) continue
    if (dep.edges === reverse.edges) continue
    const [minor, major] = dep.edges < reverse.edges ? [dep, reverse] : [reverse, dep]
    const share = minor.edges / (minor.edges + major.edges)
    if (share > MINORITY_MAX_SHARE) continue
    flagged.set(key(minor.from, minor.to), {
      ...minor,
      reason: 'minority-reverse',
      reverseEdges: major.edges,
      explanation: `${minor.from} depends on ${minor.to} in only ${minor.edges} of ${minor.edges + major.edges} edges between them; the dominant direction is ${major.from} -> ${major.to} (${major.edges}). Likely should be forbidden.`
    })
  }

  // Cycle-closing edges among the dependencies that remain.
  const moduleNames = dirs.map(dir => names.get(dir) as string).sort(cmp)
  for (;;) {
    const adjacency = new Map<string, Set<string>>(moduleNames.map(name => [name, new Set<string>()]))
    for (const dep of observed) {
      if (!flagged.has(key(dep.from, dep.to))) adjacency.get(dep.from)?.add(dep.to)
    }
    const components = stronglyConnected(moduleNames, adjacency)
    if (components.length === 0) break
    for (const component of components) {
      const members = new Set(component)
      const candidates = observed.filter(dep =>
        members.has(dep.from) && members.has(dep.to) && !flagged.has(key(dep.from, dep.to)))
      candidates.sort((a, b) => a.edges - b.edges || cmp(a.from, b.from) || cmp(a.to, b.to))
      const pick = candidates[0]
      if (!pick) continue
      flagged.set(key(pick.from, pick.to), {
        ...pick,
        reason: 'cycle',
        explanation: `${pick.from} -> ${pick.to} (${pick.edges} edge${pick.edges === 1 ? '' : 's'}) closes a circular dependency between modules ${component.join(', ')}; it is the weakest link in that cycle. Likely should be forbidden.`
      })
    }
  }

  const allowed = observed.filter(dep => !flagged.has(key(dep.from, dep.to)))
  const allowedAdj = new Map<string, Set<string>>(moduleNames.map(name => [name, new Set<string>()]))
  for (const dep of allowed) allowedAdj.get(dep.from)?.add(dep.to)

  // Layer = longest dependency chain below the module, so dependencies always point to a lower layer.
  const layerOf = new Map<string, number>()
  const layer = (name: string): number => {
    const known = layerOf.get(name)
    if (known !== undefined) return known
    let value = 0
    for (const next of allowedAdj.get(name) ?? []) value = Math.max(value, layer(next) + 1)
    layerOf.set(name, value)
    return value
  }
  for (const name of moduleNames) layer(name)
  const layers: string[][] = []
  for (const name of moduleNames) {
    const l = layerOf.get(name) as number
    ;(layers[l] ??= []).push(name)
  }

  const modules: SuggestedModule[] = dirs.map(dir => {
    const name = names.get(dir) as string
    const allow = new Set<string>([name])
    for (const dep of allowed) if (dep.from === name) allow.add(dep.to)
    const deny = [...flagged.values()].filter(dep => dep.from === name).map(dep => dep.to).sort(cmp)
    return {
      name,
      dir,
      paths: dir === null ? ['*'] : [`${dir}/**`],
      files: fileCounts.get(dir) ?? 0,
      allow: [...allow].sort(cmp),
      deny
    }
  })
  // Repo-root files use the glob "*", which would also match everything else, so list it last.
  modules.sort((a, b) => (a.dir === null ? 1 : b.dir === null ? -1 : cmp(a.name, b.name)))

  const flaggedList = [...flagged.values()].sort((a, b) => cmp(a.from, b.from) || cmp(a.to, b.to))
  const suggestion: RulesSuggestion = {
    modules: [...modules].sort((a, b) => cmp(a.name, b.name)),
    observed,
    allowed,
    flagged: flaggedList,
    layers: layers.map(l => [...l].sort(cmp)),
    yaml: ''
  }
  suggestion.yaml = renderRulesSuggestionYaml(suggestion, modules)
  return suggestion
}

function renderRulesSuggestionYaml(s: RulesSuggestion, ordered: readonly SuggestedModule[]): string {
  const lines: string[] = [
    `# Suggested architecture rules, generated locally and deterministically by "${CLI_BIN} rules suggest."`,
    '# Modules come from the folder structure. Each module may depend on itself and on the modules',
    '# it already depends on today, except dependencies flagged below as likely violations.',
    '# Review and edit before committing. Nothing here was sent anywhere.',
    'architecture:',
    '  # Modules may only depend on themselves and the modules in their allow list.',
    '  defaultPolicy: deny-undeclared',
    '  modules:'
  ]
  if (ordered.length === 0) {
    lines.push('    []')
  }
  for (const mod of ordered) {
    lines.push(`    # ${mod.files} file${mod.files === 1 ? '' : 's'} in ${mod.dir === null ? 'the repository root' : `${mod.dir}/`}.`)
    lines.push(`    - name: ${mod.name}`, '      paths:', ...mod.paths.map(p => `        - ${JSON.stringify(p)}`))
    const others = mod.allow.filter(name => name !== mod.name)
    lines.push(others.length > 0
      ? `      # Allowed: itself and the ${others.length} module${others.length === 1 ? '' : 's'} it imports today.`
      : '      # Allowed: only itself; it imports no other module today.')
    lines.push('      allow:', ...mod.allow.map(name => `        - ${name}`))
    if (mod.deny.length > 0) {
      lines.push('      # Likely should be forbidden (see the flagged dependencies below).')
      lines.push('      deny:', ...mod.deny.map(name => `        - ${name}`))
    }
  }
  lines.push('')
  lines.push('# Layers: dependencies point from a higher layer to a lower one. Layer 0 depends on nothing.')
  if (s.layers.length === 0) lines.push('# (no modules)')
  s.layers.forEach((names, i) => lines.push(`#   layer ${i}: ${names.join(', ')}`))
  lines.push('#')
  lines.push('# Flagged dependencies (likely should be forbidden; they are in the deny lists above):')
  if (s.flagged.length === 0) lines.push('#   none')
  for (const dep of s.flagged) lines.push(`#   - ${dep.from} -> ${dep.to} [${dep.reason}]: ${dep.explanation}`)
  return `${lines.join('\n')}\n`
}

/** Structured rationale for agents: modules, layers, and flagged edges with reasons. */
export function rulesSuggestionRationale(s: RulesSuggestion) {
  return {
    modules: s.modules.map(m => ({ name: m.name, paths: m.paths, files: m.files, allow: m.allow, deny: m.deny })),
    layers: s.layers.map((modules, level) => ({ level, modules })),
    allowedDependencies: s.allowed,
    flagged: s.flagged
  }
}
