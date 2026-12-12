import { readFile, stat } from 'node:fs/promises'
import { join, posix } from 'node:path'
import {
  PythonResolver,
  TsJsResolver,
  assignModule,
  compareStrings,
  isRuleCheckedProvenance,
  violationRule,
  type ArchitectureDriftRule,
  type Graph,
  type ModuleResolver,
  type ResolveOutcome,
  type ResolvedArchitecture
} from '@atlasmith/engine'
import { McpToolError } from './tools.js'

/** Hard caps keep the output bounded and the call cheap. */
export const PLAN_IMPORTS_MAX_ENTRIES = 200
const MAX_CONFIG_BYTES = 1024 * 1024
const EXTERNAL_MODULE = 'external'

const TS_JS_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.vue'])
const TS_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts'])
const TS_JS_LANGUAGES = new Set(['typescript', 'javascript', 'vue'])

export type PlannedImportStatus = 'resolved' | 'external' | 'unresolved'
export type PlannedImportReason = 'not-found' | 'unsupported-resolution' | string

export interface PlannedImportEntry {
  specifier: string
  status: PlannedImportStatus
  /** Repo-relative target file (resolved only). */
  target?: string
  /** Declared module of the target, or "unassigned" (resolved only; "external" for externals). */
  module?: string
  /** How the target was found: "path" (exact graph path) or "resolver" (language resolver). */
  via?: 'path' | 'resolver'
  provenance?: 'EXTRACTED' | 'INFERRED'
  /** Resolver reason for INFERRED matches and for unresolved entries. */
  reason?: PlannedImportReason
  /** True when the file already has an import edge to this target, so no new edge would be created. */
  alreadyImported?: boolean
  /** External package name (external only). */
  external?: string
}

export interface PlannedViolation {
  specifier: string
  target: string
  from: string
  to: string
  rule: ArchitectureDriftRule | string
}

export interface PlannedCycle {
  specifier: string
  target: string
  /** file -> target -> ... -> file, repo-relative paths. A self import is [file, file]. */
  path: string[]
}

export interface PlannedLayerBreak {
  specifier: string
  target: string
  from: string
  to: string
  /** Declared dependency chain ("allow" lists) that already runs the other way, to -> ... -> from. */
  declaredPath: string[]
}

export interface PlanImportsResult {
  file: string
  fileExists: boolean
  language: string | null
  module: string | null
  /** True when the graph carries a declared architecture; without it only cycles can be reported. */
  architecture: boolean
  /** "repo-root" when package.json / tsconfig files could be read for resolution, otherwise "graph-only". */
  resolutionConfig: 'repo-root' | 'graph-only'
  imports: PlannedImportEntry[]
  violations: PlannedViolation[]
  cycles: PlannedCycle[]
  layerBreaks: PlannedLayerBreak[]
  summary: {
    planned: number
    resolved: number
    external: number
    unresolved: number
    violations: number
    cycles: number
    layerBreaks: number
    ok: boolean
  }
}

export interface PlanImportsOptions {
  /** Repository root; used only to read package.json / tsconfig files that are already nodes in the graph. */
  root?: string
}

type ResolverKind = 'ts-js' | 'python' | 'none'

function languageOfFile(path: string, graphLanguage: string | null | undefined): { language: string | null; kind: ResolverKind } {
  const ext = posix.extname(path).toLowerCase()
  if (graphLanguage && TS_JS_LANGUAGES.has(graphLanguage)) return { language: graphLanguage, kind: 'ts-js' }
  if (graphLanguage === 'python') return { language: graphLanguage, kind: 'python' }
  if (graphLanguage) return { language: graphLanguage, kind: 'none' }
  if (TS_JS_EXTENSIONS.has(ext)) return { language: ext === '.vue' ? 'vue' : TS_EXTENSIONS.has(ext) ? 'typescript' : 'javascript', kind: 'ts-js' }
  if (ext === '.py' || ext === '.pyi') return { language: 'python', kind: 'python' }
  return { language: null, kind: 'none' }
}

function normalizePath(raw: string): string | undefined {
  const cleaned = raw.trim().replace(/\\/g, '/').replace(/^file:/, '').replace(/^\.\//, '')
  if (cleaned === '' || cleaned.startsWith('/')) return undefined
  const normal = posix.normalize(cleaned)
  if (normal === '..' || normal.startsWith('../') || normal === '.') return undefined
  return normal
}

async function readConfigText(root: string | undefined, files: ReadonlySet<string>, path: string): Promise<string | undefined> {
  if (!root || !files.has(path)) return undefined
  try {
    const absolute = join(root, ...path.split('/'))
    const info = await stat(absolute)
    if (!info.isFile() || info.size > MAX_CONFIG_BYTES) return undefined
    return await readFile(absolute, 'utf8')
  } catch {
    return undefined
  }
}

function moduleOf(path: string, modules: ResolvedArchitecture['modules']): string {
  return assignModule(path, modules) ?? 'unassigned'
}

function shortestPath(start: string, goal: string, outgoing: ReadonlyMap<string, readonly string[]>): string[] | undefined {
  if (start === goal) return [start]
  const previous = new Map<string, string>([[start, '']])
  let frontier = [start]
  while (frontier.length > 0) {
    const next: string[] = []
    for (const node of frontier) {
      for (const peer of outgoing.get(node) ?? []) {
        if (previous.has(peer)) continue
        previous.set(peer, node)
        if (peer === goal) {
          const path = [goal]
          let cursor = goal
          while (cursor !== start) {
            cursor = previous.get(cursor) as string
            path.push(cursor)
          }
          return path.reverse()
        }
        next.push(peer)
      }
    }
    frontier = next
  }
  return undefined
}

function sortedAdjacency(pairs: Iterable<[string, string]>): Map<string, string[]> {
  const sets = new Map<string, Set<string>>()
  for (const [from, to] of pairs) {
    const set = sets.get(from) ?? new Set<string>()
    set.add(to)
    sets.set(from, set)
  }
  const out = new Map<string, string[]>()
  for (const [from, set] of sets) out.set(from, [...set].sort(compareStrings))
  return out
}

/**
 * Checks planned imports for `file` against a scanned graph before any code exists.
 * Pure and deterministic: no model, no network, and the same inputs always give the same ordered output.
 */
export async function planImports(
  graph: Graph,
  fileRef: string,
  specifiers: readonly string[],
  options: PlanImportsOptions = {}
): Promise<PlanImportsResult> {
  const file = normalizePath(typeof fileRef === 'string' ? fileRef : '')
  if (!file) throw new McpToolError('file must be a repo-relative path')
  if (!Array.isArray(specifiers)) throw new McpToolError('imports must be a list')
  if (specifiers.length > PLAN_IMPORTS_MAX_ENTRIES) {
    throw new McpToolError(`imports accepts at most ${PLAN_IMPORTS_MAX_ENTRIES} entries`)
  }
  const unique = [...new Set(specifiers.map(item => (typeof item === 'string' ? item.trim() : '')))].filter(item => item !== '')
  if (unique.length === 0) throw new McpToolError('imports must list at least one non-empty entry')
  unique.sort(compareStrings)

  const files = new Set<string>()
  const languageByPath = new Map<string, string | null>()
  for (const node of graph.nodes) {
    if (node.kind !== 'file') continue
    files.add(node.path)
    languageByPath.set(node.path, node.language)
  }
  const fileExists = files.has(file)
  const { language, kind } = languageOfFile(file, languageByPath.get(file))

  const architecture = graph.architecture
  const modules = architecture?.modules ?? []
  const config: ResolvedArchitecture | undefined = architecture
    ? {
        configPath: architecture.config,
        ...(architecture.defaultPolicy ? { defaultPolicy: architecture.defaultPolicy } : {}),
        modules
      }
    : undefined
  const fileModule = config ? assignModule(file, modules) : undefined

  // Existing file -> file import edges, used for already-imported detection and cycle search.
  const fileEdges: Array<[string, string]> = []
  for (const edge of graph.edges) {
    if (edge.type !== 'imports' && edge.type !== 'reexports') continue
    if (!edge.source.startsWith('file:') || !edge.target.startsWith('file:')) continue
    fileEdges.push([edge.source.slice(5), edge.target.slice(5)])
  }
  const outgoing = sortedAdjacency(fileEdges)
  const existingTargets = new Set(outgoing.get(file) ?? [])

  let resolver: ModuleResolver | undefined
  if (kind === 'ts-js') {
    resolver = await TsJsResolver.create({
      files,
      ignoredPaths: [],
      readText: path => readConfigText(options.root, files, path)
    })
  } else if (kind === 'python') {
    resolver = PythonResolver.create({ files, ignoredPaths: [] })
  }

  const imports: PlannedImportEntry[] = []
  for (const specifier of unique) {
    const asPath = normalizePath(specifier)
    let outcome: ResolveOutcome | undefined
    let via: 'path' | 'resolver' = 'resolver'
    if (asPath && files.has(asPath)) {
      outcome = { kind: 'file', path: asPath, provenance: 'EXTRACTED' }
      via = 'path'
    } else if (resolver) {
      outcome = resolver.resolve(specifier, file)
    }
    if (!outcome) {
      imports.push({ specifier, status: 'unresolved', reason: 'unsupported-resolution' })
      continue
    }
    if (outcome.kind === 'unresolved') {
      imports.push({ specifier, status: 'unresolved', reason: outcome.reason })
    } else if (outcome.kind === 'external') {
      imports.push({ specifier, status: 'external', external: outcome.name, module: EXTERNAL_MODULE })
    } else {
      imports.push({
        specifier,
        status: 'resolved',
        target: outcome.path,
        ...(config ? { module: moduleOf(outcome.path, modules) } : {}),
        via,
        provenance: outcome.provenance,
        ...(outcome.provenance === 'INFERRED' ? { reason: outcome.reason } : {}),
        alreadyImported: existingTargets.has(outcome.path)
      })
    }
  }

  const violations: PlannedViolation[] = []
  const cycles: PlannedCycle[] = []
  const layerBreaks: PlannedLayerBreak[] = []

  // Declared dependency direction between modules, from "allow" lists.
  const moduleOutgoing = sortedAdjacency(
    modules.flatMap(mod => (mod.allow ?? []).filter(name => name !== mod.name).map((name): [string, string] => [mod.name, name]))
  )

  for (const entry of imports) {
    if (entry.status !== 'resolved' || entry.target === undefined || entry.alreadyImported) continue
    const target = entry.target

    // Cycle: a path from the target back to this file already exists, so the new edge closes a loop.
    const back = shortestPath(target, file, outgoing)
    if (back) cycles.push({ specifier: entry.specifier, target, path: [file, ...back] })

    if (!config || fileModule === undefined || target === file) continue
    const targetModule = moduleOf(target, modules)
    const decl = modules.find(mod => mod.name === fileModule)
    if (isRuleCheckedProvenance(entry.provenance ?? 'EXTRACTED', entry.reason)) {
      const rule = violationRule(decl, fileModule, targetModule, config)
      if (rule) violations.push({ specifier: entry.specifier, target, from: fileModule, to: targetModule, rule })
    }
    if (targetModule !== fileModule && targetModule !== 'unassigned') {
      const declaredBack = shortestPath(targetModule, fileModule, moduleOutgoing)
      const declaredForward = shortestPath(fileModule, targetModule, moduleOutgoing)
      if (declaredBack && !declaredForward) {
        layerBreaks.push({ specifier: entry.specifier, target, from: fileModule, to: targetModule, declaredPath: declaredBack })
      }
    }
  }

  const order = (left: { specifier: string; target: string }, right: { specifier: string; target: string }) =>
    compareStrings(left.specifier, right.specifier) || compareStrings(left.target, right.target)
  violations.sort(order)
  cycles.sort(order)
  layerBreaks.sort(order)

  const count = (status: PlannedImportStatus) => imports.filter(entry => entry.status === status).length
  const unresolved = count('unresolved')
  return {
    file,
    fileExists,
    language,
    module: config ? (fileModule ?? 'unassigned') : null,
    architecture: config !== undefined,
    resolutionConfig: options.root ? 'repo-root' : 'graph-only',
    imports,
    violations,
    cycles,
    layerBreaks,
    summary: {
      planned: imports.length,
      resolved: count('resolved'),
      external: count('external'),
      unresolved,
      violations: violations.length,
      cycles: cycles.length,
      layerBreaks: layerBreaks.length,
      ok: violations.length === 0 && cycles.length === 0 && layerBreaks.length === 0 && unresolved === 0
    }
  }
}
