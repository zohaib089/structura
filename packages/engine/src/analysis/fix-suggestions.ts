/**
 * Deterministic, rule-based fix suggestions for scan findings (roadmap R15).
 * Pure and browser-safe: reads a graph document, never touches files, never calls the network.
 */
import { CONFIG_FILE } from '../brand.js'
import { isTestPath as isSharedTestPath } from '../graph/test-path.js'
import { collectFileCycles } from '../graph/quality.js'
import type { ArchitectureFinding, FileNode, Graph, SymbolNode } from '../graph/types.js'

export type FindingFixSuggestionKind = 'architecture-drift' | 'import-cycle' | 'unused-export' | 'unused-file'

export interface FindingFixSuggestion {
  id: string
  kind: FindingFixSuggestionKind
  title: string
  rationale: string
  steps: string[]
  affectedFiles: string[]
  yamlSnippet?: string
}

export interface UnusedExportInput {
  file: string
  name: string
}

export interface FindingFixSuggestionOptions {
  /** Precomputed drift findings; defaults to graph.architecture.findings. */
  findings?: readonly ArchitectureFinding[]
  /** Precomputed unused exports; derived from symbol-level reference edges when omitted. */
  unusedExports?: readonly UnusedExportInput[]
  /** Precomputed unused file paths; derived from incoming import edges when omitted. */
  unusedFiles?: readonly string[]
  /** Precomputed cycles (file path lists); defaults to collectFileCycles(graph). */
  cycles?: readonly (readonly string[])[]
}

const KIND_ORDER: Record<FindingFixSuggestionKind, number> = {
  'architecture-drift': 0,
  'import-cycle': 1,
  'unused-export': 2,
  'unused-file': 3
}
const REF_TYPES = new Set(['imports', 'reexports', 'calls'])
const TEST_RE = /(^|\/)(fixtures?)\//

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}
function uniqSorted(values: Iterable<string>): string[] {
  return [...new Set(values)].sort(cmp)
}
function yamlQuote(value: string): string {
  return /^[A-Za-z0-9_./*-]+$/.test(value) && !/^[-*]/.test(value) ? value : JSON.stringify(value)
}
export function isTestPath(path: string): boolean {
  return isSharedTestPath(path) || TEST_RE.test(path)
}

function driftSuggestions(graph: Graph, findings: readonly ArchitectureFinding[]): FindingFixSuggestion[] {
  const declared = new Set((graph.architecture?.modules ?? []).map(m => m.name))
  const edges = new Map<string, { from: string; to: string; rules: Set<string>; files: Set<string> }>()
  const undeclared = new Map<string, Set<string>>()
  for (const f of findings) {
    for (const name of [f.from, f.to]) {
      if (declared.size > 0 && !declared.has(name)) {
        const set = undeclared.get(name) ?? new Set<string>()
        if (name === f.from) set.add(f.file)
        undeclared.set(name, set)
      }
    }
    const key = JSON.stringify([f.from, f.to])
    const entry = edges.get(key) ?? { from: f.from, to: f.to, rules: new Set<string>(), files: new Set<string>() }
    entry.rules.add(String(f.rule))
    entry.files.add(f.file)
    edges.set(key, entry)
  }
  for (const path of graph.architecture?.unassigned ?? []) {
    const top = path.includes('/') ? path.slice(0, path.indexOf('/')) : path
    const set = undeclared.get(top) ?? new Set<string>()
    set.add(path)
    undeclared.set(top, set)
  }
  const out: FindingFixSuggestion[] = []
  for (const e of edges.values()) {
    const rules = uniqSorted(e.rules)
    const denied = rules.includes('deny-list')
    out.push({
      id: 'architecture-drift:edge:' + e.from + '->' + e.to,
      kind: 'architecture-drift',
      title: 'Module "' + e.from + '" depends on "' + e.to + '" against the declared rules',
      rationale: 'Rule' + (rules.length > 1 ? 's ' : ' ') + rules.join(', ') + ' in ' + CONFIG_FILE + ' do not permit ' + e.from + ' -> ' + e.to + '. Layer boundaries erode when such links accumulate.',
      steps: [
        'Review each listed file and confirm whether the dependency on "' + e.to + '" is really needed.',
        'Decouple: extract a shared interface or type into a module both "' + e.from + '" and "' + e.to + '" may depend on, and depend on that instead.',
        'Or move the dependent code into a layer that is allowed to use "' + e.to + '".',
        denied
          ? 'If the dependency is intentional, remove "' + e.to + '" from the deny list of "' + e.from + '" and add it to its allow list in ' + CONFIG_FILE + '.'
          : 'If the dependency is intentional, explicitly allow it in ' + CONFIG_FILE + ' (see snippet).',
        'Rescan to confirm the finding is resolved.'
      ],
      affectedFiles: uniqSorted(e.files),
      yamlSnippet: ['architecture:', '  modules:', '    - name: ' + yamlQuote(e.from), '      allow:', '        - ' + yamlQuote(e.to)].join('\n') + '\n'
    })
  }
  for (const [name, files] of undeclared) {
    const prefix = name === '' || name === '.' ? '**' : name + '/**'
    out.push({
      id: 'architecture-drift:module:' + name,
      kind: 'architecture-drift',
      title: 'Files under "' + name + '" are not covered by a declared module',
      rationale: 'No module block in ' + CONFIG_FILE + ' matches these files, so their dependencies cannot be checked against the declared architecture.',
      steps: [
        'Decide which layer "' + name + '" belongs to, or whether it is a new module.',
        'Add a module block for it to ' + CONFIG_FILE + ' (see snippet) with the modules it may depend on.',
        'Rescan to confirm the files are now assigned.'
      ],
      affectedFiles: uniqSorted(files),
      yamlSnippet: ['architecture:', '  modules:', '    - name: ' + yamlQuote(name), '      paths:', '        - ' + yamlQuote(prefix), '      allow: []'].join('\n') + '\n'
    })
  }
  return out
}

function cycleSuggestions(cycles: readonly (readonly string[])[], fanIn: Map<string, number>): FindingFixSuggestion[] {
  const out: FindingFixSuggestion[] = []
  for (const raw of cycles) {
    const paths = uniqSorted(raw)
    if (paths.length < 2) continue
    const breakAt = [...paths].sort((a, b) => (fanIn.get(a) ?? 0) - (fanIn.get(b) ?? 0) || cmp(a, b))[0]!
    out.push({
      id: 'import-cycle:' + paths.join('|'),
      kind: 'import-cycle',
      title: 'Import cycle across ' + paths.length + ' files',
      rationale: 'These files import each other in a loop, which makes load order fragile and changes ripple around the loop. "' + breakAt + '" has the fewest importers (' + (fanIn.get(breakAt) ?? 0) + '), so it is the weakest link to break.',
      steps: [
        'Find the import(s) from inside the cycle into "' + breakAt + '".',
        'Extract the shared types or helpers those imports need into a new leaf module that imports nothing from the cycle.',
        'Point both sides at the leaf module instead of at each other.',
        'Rescan to confirm the cycle is gone.'
      ],
      affectedFiles: paths
    })
  }
  return out
}

/** Build deterministic fix suggestions for drift, cycles, unused exports and unused files. */
export function buildFindingFixSuggestions(graph: Graph, options: FindingFixSuggestionOptions = {}): FindingFixSuggestion[] {
  const files = new Map<string, FileNode>()
  const symbols = new Map<string, SymbolNode>()
  for (const n of graph.nodes) {
    if (n.kind === 'file') files.set(n.id, n)
    else if (n.kind === 'symbol') symbols.set(n.id, n)
  }
  const fanIn = new Map<string, number>()
  const fileRefs = new Map<string, number>()
  const symRefs = new Set<string>()
  let symbolLevel = false
  for (const e of graph.edges) {
    if (!REF_TYPES.has(e.type)) continue
    if (symbols.has(e.target)) {
      symbolLevel = true
      const sourceFile = files.has(e.source) ? e.source : symbols.get(e.source)?.file
      if (sourceFile !== symbols.get(e.target)!.file) symRefs.add(e.target)
    }
    const targetFile = files.has(e.target) ? e.target : symbols.get(e.target)?.file
    const sourceFile = files.has(e.source) ? e.source : symbols.get(e.source)?.file
    if (targetFile === undefined || sourceFile === undefined || targetFile === sourceFile) continue
    const path = files.get(targetFile)!.path
    fileRefs.set(targetFile, (fileRefs.get(targetFile) ?? 0) + 1)
    if (e.type !== 'calls') fanIn.set(path, (fanIn.get(path) ?? 0) + 1)
  }
  const isEntry = (f: FileNode): boolean => f.entryCandidate !== undefined || (f.entryCandidates?.length ?? 0) > 0

  const unusedFiles = options.unusedFiles
    ? uniqSorted(options.unusedFiles)
    : uniqSorted([...files.values()].filter(f => !fileRefs.has(f.id) && !isEntry(f) && !isTestPath(f.path) && f.parse.status !== 'skipped').map(f => f.path))
  const unusedSet = new Set(unusedFiles)

  let unusedExports: UnusedExportInput[]
  if (options.unusedExports) unusedExports = [...options.unusedExports]
  else if (!symbolLevel) unusedExports = []
  else {
    unusedExports = []
    for (const s of symbols.values()) {
      const file = files.get(s.file)
      if (!s.exported || s.parent !== undefined || symRefs.has(s.id) || !file) continue
      if (isEntry(file) || isTestPath(file.path) || unusedSet.has(file.path)) continue
      unusedExports.push({ file: file.path, name: s.label })
    }
  }

  const out: FindingFixSuggestion[] = [
    ...driftSuggestions(graph, options.findings ?? graph.architecture?.findings ?? []),
    ...cycleSuggestions(options.cycles ?? collectFileCycles(graph).map(c => c.paths), fanIn)
  ]
  const seenExports = new Set<string>()
  for (const u of unusedExports) {
    const id = 'unused-export:' + u.file + '#' + u.name
    if (seenExports.has(id)) continue
    seenExports.add(id)
    out.push({
      id,
      kind: 'unused-export',
      title: 'Export "' + u.name + '" in ' + u.file + ' is never referenced',
      rationale: 'No other scanned file references this export, so it may be dead code that still has to be maintained.',
      steps: [
        'Search for dynamic imports, string-based lookups, tests and external (public API) consumers of "' + u.name + '".',
        'If none exist, remove the export (or the whole declaration if it is unused locally too).',
        'Rescan and run the tests to confirm nothing broke.'
      ],
      affectedFiles: [u.file]
    })
  }
  for (const path of unusedFiles) {
    out.push({
      id: 'unused-file:' + path,
      kind: 'unused-file',
      title: path + ' is not imported by any scanned file',
      rationale: 'Nothing in the scanned graph imports this file and it is not a detected entry point or test.',
      steps: [
        'Check for dynamic imports, framework conventions, build or config references and tests that load this file.',
        'If it should be used, wire it in from the right module; otherwise delete it.',
        'Rescan to confirm.'
      ],
      affectedFiles: [path]
    })
  }
  return out.sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || cmp(a.id, b.id))
}
