import type { GraphDocument } from '../viewer/graph-types'

/** File name the engine reads declared architecture from. */
export const STARTER_CONFIG_FILE = 'atlasmith.yml'

/** Top-level folders whose children are the real modules in a monorepo (apps/web, packages/engine). */
const CONTAINER_DIRS = new Set(['apps', 'packages', 'libs', 'services', 'modules', 'plugins', 'tools'])
const DEPENDENCY_EDGES = new Set(['imports', 'reexports', 'calls'])

export interface StarterModule { name: string; dir: string; files: number; allow: string[] }

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** Module folder for a repo path, or null for repo-root files. */
export function starterModuleDir(path: string): string | null {
  const segments = path.replace(/^\.?\/+/, '').split('/').filter(Boolean)
  const dirs = segments.slice(0, -1)
  if (!dirs.length) return null
  const first = dirs[0] as string
  if (CONTAINER_DIRS.has(first) && dirs.length >= 2) return dirs[0] + '/' + dirs[1]
  return first
}

function slug(dir: string): string {
  const base = dir.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  return /^[a-z]/.test(base) ? base : 'm-' + (base || 'module')
}

/** Clean module names (schema: ^[a-z][a-z0-9-]*$): last segment when unique, else the full folder slug. */
function nameModules(dirs: string[]): Map<string, string> {
  const shortCount = new Map<string, number>()
  for (const dir of dirs) {
    const short = slug(dir.split('/').pop() as string)
    shortCount.set(short, (shortCount.get(short) ?? 0) + 1)
  }
  const out = new Map<string, string>()
  const used = new Set<string>()
  for (const dir of dirs) {
    const short = slug(dir.split('/').pop() as string)
    let name = shortCount.get(short) === 1 ? short : slug(dir)
    for (let i = 2; used.has(name); i++) name = slug(dir) + '-' + i
    used.add(name)
    out.set(dir, name)
  }
  return out
}

/** Modules and observed cross-module dependencies from file nodes; externals and root files are ignored. */
export function inferStarterModules(graph: GraphDocument | null | undefined): StarterModule[] {
  if (!graph) return []
  const fileDir = new Map<string, string>()
  const nodeDir = new Map<string, string>()
  const counts = new Map<string, number>()
  for (const node of graph.nodes) {
    if (node.kind !== 'file') continue
    const path = (node as { path?: unknown }).path
    if (typeof path !== 'string') continue
    const dir = starterModuleDir(path)
    if (!dir) continue
    fileDir.set(path.replace(/^\.?\/+/, ''), dir)
    nodeDir.set(node.id, dir)
    counts.set(dir, (counts.get(dir) ?? 0) + 1)
  }
  for (const node of graph.nodes) {
    if (node.kind !== 'symbol') continue
    const dir = fileDir.get(String((node as { file?: unknown }).file ?? '').replace(/^\.?\/+/, ''))
    if (dir) nodeDir.set(node.id, dir)
  }
  const dirs = [...counts.keys()].sort(cmp)
  const names = nameModules(dirs)
  const allow = new Map<string, Set<string>>(dirs.map(dir => [dir, new Set<string>()]))
  for (const edge of graph.edges) {
    if (!DEPENDENCY_EDGES.has(edge.type)) continue
    const from = nodeDir.get(edge.source)
    const to = nodeDir.get(edge.target)
    if (from && to && from !== to) allow.get(from)?.add(names.get(to) as string)
  }
  return dirs
    .map(dir => ({ name: names.get(dir) as string, dir, files: counts.get(dir) ?? 0, allow: [...(allow.get(dir) ?? [])].sort(cmp) }))
    .sort((a, b) => cmp(a.name, b.name))
}

const quote = (value: string) => JSON.stringify(value)

/**
 * Deterministic starter config that locks today's architecture: one module per top-level folder,
 * allowing exactly the cross-module imports seen in the scan. Null when no module can be inferred.
 */
export function generateStarterArchitectureYaml(graph: GraphDocument | null | undefined): string | null {
  const modules = inferStarterModules(graph)
  if (!modules.length) return null
  const lines = [
    '# Starter Atlasmith architecture config, generated from your latest scan.',
    '# Each module is a top-level folder. "allow" lists the modules it already imports.',
    '# New imports between modules that are not listed here will be reported as drift.',
    '# Edit names, paths and allow lists, then commit this file at the repo root.',
    'architecture:',
    '  defaultPolicy: deny-undeclared',
    '  modules:'
  ]
  for (const mod of modules) {
    lines.push(`    # ${mod.files} ${mod.files === 1 ? 'file' : 'files'}`)
    lines.push(`    - name: ${mod.name}`, '      paths:', `        - ${quote(mod.dir + '/**')}`)
    if (mod.allow.length) lines.push('      allow:', ...mod.allow.map(name => `        - ${name}`))
    else lines.push('      allow: []')
  }
  return lines.join('\n') + '\n'
}
