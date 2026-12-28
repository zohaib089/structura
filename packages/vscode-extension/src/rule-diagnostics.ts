import { lstatSync, realpathSync } from 'node:fs'
import { join, posix, win32 } from 'node:path'
import type * as vscode from 'vscode'

type Rec = Record<string, unknown>

export interface DiagnosticScanData {
  graph?: unknown
  report?: unknown
}

export interface FileDiagnostics {
  uri: vscode.Uri
  diagnostics: vscode.Diagnostic[]
}

interface Dependency {
  target: string
  targetPath: string | undefined
  specifier: string | undefined
  type: string
  line: unknown
  span: Rec
}

const ARCHITECTURE_RULES = new Set(['deny-list', 'allow-list', 'deny-undeclared'])
const CYCLE_RULES = new Set([
  'cycle',
  'cycles',
  'import-cycle',
  'graph/import-cycle',
  'circular-dependency',
  'circular-dependencies'
])

function rec(value: unknown): Rec | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Rec : undefined
}

function arr(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function clean(value: string): string {
  return value
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\bstructura\b/gi, 'Atlasmith')
    .trim()
}

function isInside(platform: typeof posix | typeof win32, root: string, target: string): boolean {
  const relative = platform.relative(root, target)
  return relative === '' || (
    relative !== '..' &&
    !relative.startsWith('../') &&
    !(platform === win32 && relative.startsWith('..\\')) &&
    !platform.isAbsolute(relative)
  )
}

/**
 * Resolve a finding's path to a normalized path relative to the workspace root.
 * Reject traversal segments, control characters, URIs, and paths outside the root.
 */
export function resolveDiagnosticPath(root: string, input: unknown): string | undefined {
  if (typeof input !== 'string' || !input.trim() || !root) return undefined
  if (/[\u0000-\u001f\u007f]/.test(input)) return undefined

  const windows = /^[a-zA-Z]:[\\/]/.test(root) || root.startsWith('\\\\')
  const platform = windows ? win32 : posix
  if (!platform.isAbsolute(root)) return undefined

  const normalized = input.replace(/\\/g, '/')
  if (normalized.split('/').includes('..')) return undefined

  const absoluteRoot = platform.resolve(root)
  let candidate: string
  if (windows && (/^[a-zA-Z]:\//.test(normalized) || normalized.startsWith('//'))) {
    candidate = platform.resolve(normalized)
  } else if (normalized.startsWith('/')) {
    if (windows || input.startsWith('\\')) return undefined
    candidate = platform.resolve(normalized)
  } else {
    if (/^[a-zA-Z]:/.test(normalized) || /^[a-zA-Z][a-zA-Z\d+.-]*:\/\//.test(normalized) || /^file:/i.test(normalized)) {
      return undefined
    }
    candidate = platform.resolve(absoluteRoot, normalized)
  }

  if (!isInside(platform, absoluteRoot, candidate)) return undefined
  const relative = platform.relative(absoluteRoot, candidate)
  if (!relative) return undefined
  return windows ? relative.replace(/\\/g, '/') : relative
}

/** Convert an optional 1-based line to a non-negative 0-based document line. */
export function diagnosticLine(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 1) return 0
  return Math.min(Math.floor(value) - 1, 2_147_483_646)
}

function findingLine(finding: Rec): unknown {
  return finding.line ?? finding.startLine ?? rec(rec(finding.span)?.start)?.line
}

/** Reject existing symlinks that lead outside the local workspace, including dangling links. */
function symlinkGuard(folder: vscode.WorkspaceFolder): (relative: string) => boolean {
  if (folder.uri.scheme !== 'file') return () => true
  const root = folder.uri.fsPath
  let realRoot: string
  try {
    realRoot = realpathSync(root)
  } catch {
    return () => true
  }
  const platform = /^[a-zA-Z]:[\\/]/.test(root) || root.startsWith('\\\\') ? win32 : posix
  const cache = new Map<string, boolean>()
  return (relative) => {
    let current = root
    for (const part of relative.split('/')) {
      current = join(current, part)
      let safe = cache.get(current)
      if (safe === undefined) {
        safe = true
        try {
          if (lstatSync(current).isSymbolicLink()) {
            try {
              safe = isInside(platform, realRoot, realpathSync(current))
            } catch {
              safe = false
            }
          }
        } catch {
          // A missing file cannot be created by a diagnostic; the lexical check still applies.
        }
        cache.set(current, safe)
      }
      if (!safe) return false
    }
    return true
  }
}

/** Iterative Tarjan search keeps large dependency chains off the JavaScript call stack. */
function componentsOf(nodes: string[], outgoing: Map<string, Map<string, Dependency>>): string[][] {
  const index = new Map<string, number>()
  const low = new Map<string, number>()
  const active = new Set<string>()
  const stack: string[] = []
  const result: string[][] = []
  let counter = 0

  for (const start of nodes) {
    if (index.has(start)) continue
    const frames: { id: string; peers: string[]; next: number }[] = []
    const enter = (id: string) => {
      index.set(id, counter)
      low.set(id, counter)
      counter += 1
      active.add(id)
      stack.push(id)
      frames.push({ id, peers: [...(outgoing.get(id)?.keys() ?? [])], next: 0 })
    }
    enter(start)
    while (frames.length > 0) {
      const frame = frames[frames.length - 1]!
      if (frame.next < frame.peers.length) {
        const peer = frame.peers[frame.next++]!
        if (!index.has(peer)) {
          enter(peer)
        } else if (active.has(peer)) {
          low.set(frame.id, Math.min(low.get(frame.id)!, index.get(peer)!))
        }
        continue
      }
      frames.pop()
      if (low.get(frame.id) === index.get(frame.id)) {
        const component: string[] = []
        let current: string
        do {
          current = stack.pop()!
          active.delete(current)
          component.push(current)
        } while (current !== frame.id)
        result.push(component)
      }
      const parent = frames[frames.length - 1]
      if (parent) low.set(parent.id, Math.min(low.get(parent.id)!, low.get(frame.id)!))
    }
  }
  return result
}

/** Find a shortest actual cycle through the component's first file. */
function representativeCycle(
  start: string,
  component: ReadonlySet<string>,
  outgoing: Map<string, Map<string, Dependency>>
): string[] {
  const previous = new Map<string, string>()
  const queue = [start]
  let head = 0
  while (head < queue.length) {
    const current = queue[head++]!
    for (const peer of outgoing.get(current)?.keys() ?? []) {
      if (!component.has(peer)) continue
      if (peer === start) {
        const path = [current]
        let cursor = current
        while (cursor !== start) {
          cursor = previous.get(cursor)!
          path.push(cursor)
        }
        path.reverse()
        path.push(start)
        return path
      }
      if (!previous.has(peer)) {
        previous.set(peer, current)
        queue.push(peer)
      }
    }
  }
  return []
}

function canonicalCycle(paths: string[]): string[] {
  const core = paths.length > 1 && paths[0] === paths[paths.length - 1] ? paths.slice(0, -1) : [...paths]
  if (core.length <= 1) return core
  let best = 0
  for (let i = 1; i < core.length; i += 1) {
    for (let offset = 0; offset < core.length; offset += 1) {
      const order = compare(core[(i + offset) % core.length]!, core[(best + offset) % core.length]!)
      if (order < 0) {
        best = i
        break
      }
      if (order > 0) break
    }
  }
  return [...core.slice(best), ...core.slice(0, best)]
}

function severityOf(vs: typeof vscode, severity: unknown, rule: string): vscode.DiagnosticSeverity {
  const levels = vs.DiagnosticSeverity
  switch (typeof severity === 'string' ? severity.toLowerCase() : '') {
    case 'error':
    case 'critical':
    case 'high':
      return levels.Error
    case 'warning':
    case 'warn':
    case 'medium':
    case 'low':
      return levels.Warning
    case 'info':
    case 'information':
      return levels.Information
    default:
      // Explicit boundary rules are errors; merely undeclared dependencies are warnings.
      return rule === 'deny-undeclared' ? levels.Warning : levels.Error
  }
}

/** Convert architecture violations and file-level cycles into deduplicated diagnostics. */
export function buildRuleDiagnostics(
  vs: typeof vscode,
  folder: vscode.WorkspaceFolder,
  data: DiagnosticScanData
): FileDiagnostics[] {
  const root = folder.uri.fsPath
  const graph = rec(data.graph)
  const report = rec(data.report)
  const safeLink = symlinkGuard(folder)
  const resolved = new Map<string, string | undefined>()

  const resolvePath = (input: unknown): string | undefined => {
    if (typeof input !== 'string') return undefined
    if (resolved.has(input)) return resolved.get(input)
    const relative = resolveDiagnosticPath(root, input)
    const safe = relative !== undefined && safeLink(relative) ? relative : undefined
    resolved.set(input, safe)
    return safe
  }
  const uriFor = (relative: string): vscode.Uri => vs.Uri.joinPath(folder.uri, ...relative.split('/'))

  const files = new Map<string, string>()
  for (const value of arr(graph?.nodes)) {
    const node = rec(value)
    if (node?.kind !== 'file' || typeof node.id !== 'string') continue
    // Defer filesystem checks until a file actually needs a diagnostic.
    const relative = resolveDiagnosticPath(root, node.path)
    if (relative !== undefined) files.set(node.id, relative)
  }

  const outgoing = new Map<string, Map<string, Dependency>>()
  const lines = new Map<string, Dependency[]>()
  const lineKey = (file: string, line: number) => JSON.stringify([file, line])

  for (const value of arr(graph?.edges)) {
    const edge = rec(value)
    if (!edge || (edge.type !== 'imports' && edge.type !== 'reexports')) continue
    if (typeof edge.source !== 'string' || typeof edge.target !== 'string') continue
    const source = files.get(edge.source)
    if (source === undefined) continue
    const targetPath = files.get(edge.target)
    const span = rec(edge.span) ?? {}
    const dependency: Dependency = {
      target: edge.target,
      targetPath,
      specifier: str(edge.specifier),
      type: edge.type,
      line: rec(span.start)?.line,
      span
    }
    const key = lineKey(source, diagnosticLine(dependency.line))
    const atLine = lines.get(key)
    if (atLine) atLine.push(dependency)
    else lines.set(key, [dependency])

    if (targetPath !== undefined) {
      let peers = outgoing.get(source)
      if (!peers) {
        peers = new Map()
        outgoing.set(source, peers)
      }
      if (!peers.has(targetPath)) peers.set(targetPath, dependency)
    }
  }

  for (const [file, peers] of outgoing) {
    outgoing.set(file, new Map([...peers].sort(([a], [b]) => compare(a, b))))
  }

  const grouped = new Map<string, FileDiagnostics>()
  const unique = new Map<string, vscode.Diagnostic>()

  const rangeFor = (file: string, line: number, dependency?: Dependency): vscode.Range => {
    let start = 0
    let end = 0
    if (dependency && diagnosticLine(dependency.line) === line && typeof dependency.line === 'number') {
      const first = rec(dependency.span.start)
      const last = rec(dependency.span.end)
      if (first && last && typeof first.col === 'number' && typeof last.col === 'number' &&
          Number.isFinite(first.col) && Number.isFinite(last.col) && first.line === last.line) {
        start = diagnosticLine(first.col)
        end = diagnosticLine(last.col)
      }
    }
    if (end <= start) {
      start = 0
      const uri = uriFor(file).toString()
      const document = vs.workspace.textDocuments?.find((doc) => doc.uri.toString() === uri)
      if (document && line < document.lineCount) {
        end = document.lineAt(line).text.length
      }
    }
    return new vs.Range(new vs.Position(line, start), new vs.Position(line, end))
  }

  const add = (
    file: string,
    line: number,
    code: string,
    message: string,
    severity: vscode.DiagnosticSeverity,
    dependency?: Dependency
  ) => {
    const text = clean(message)
    const key = JSON.stringify([file, line, code, text])
    const existing = unique.get(key)
    if (existing) {
      if (severity < existing.severity) existing.severity = severity
      return
    }
    const diagnostic = new vs.Diagnostic(rangeFor(file, line, dependency), text, severity)
    diagnostic.source = 'Atlasmith'
    diagnostic.code = code
    unique.set(key, diagnostic)
    let group = grouped.get(file)
    if (!group) {
      group = { uri: uriFor(file), diagnostics: [] }
      grouped.set(file, group)
    }
    group.diagnostics.push(diagnostic)
  }

  const graphRules = new Set<string>()

  const addRule = (finding: Rec, fromReport: boolean) => {
    const file = resolvePath(finding.file ?? finding.path)
    const rule = str(finding.rule) ?? str(finding.ruleId)
    if (!file || !rule) return
    const line = diagnosticLine(findingLine(finding))
    const ruleKey = JSON.stringify([file, line, rule])
    if (fromReport && graphRules.has(ruleKey)) return

    const from = str(finding.from)
    const to = str(finding.to)
    const candidates = line === diagnosticLine(findingLine(finding)) && findingLine(finding) != null
      ? (lines.get(lineKey(file, line)) ?? []).filter(
          (edge) => typeof finding.edgeKind !== 'string' || edge.type === finding.edgeKind
        )
      : []
    const targets = [...new Set(candidates.flatMap((edge) => {
      if (edge.targetPath !== undefined) return [edge.targetPath]
      return edge.specifier ? [edge.specifier] : []
    }))]
    const shownTargets = targets.slice(0, 3).join(', ') + (targets.length > 3 ? ', …' : '')
    const targetModule = to ?? 'another module'
    const target = shownTargets ? `'${targetModule}' (${shownTargets})` : `'${targetModule}'`

    let message: string
    if (from || to) {
      const action = finding.edgeKind === 'calls'
        ? 'Remove or redirect this call through an allowed module.'
        : 'Remove or redirect this dependency through an allowed module.'
      message = `Architecture rule '${rule}': module '${from ?? 'this module'}' must not depend on ${target}. ${action}`
    } else {
      const detail = str(finding.message)
      message = detail
        ? `Architecture rule '${rule}': ${detail} Remove or redirect the dependency to follow the architecture rules.`
        : `Architecture rule '${rule}' was violated. Remove or redirect the dependency to follow the architecture rules.`
    }
    add(file, line, rule, message, severityOf(vs, finding.severity, rule), candidates[0])
    if (!fromReport) graphRules.add(ruleKey)
  }

  for (const value of arr(rec(graph?.architecture)?.findings)) {
    const finding = rec(value)
    if (finding) addRule(finding, false)
  }

  const seenCycles = new Set<string>()
  const cyclicComponents = new Map<string, Set<string>>()

  const addCycle = (paths: string[], explicitLine?: unknown, anchor?: string) => {
    if (paths.length === 0) return
    const safePaths: string[] = []
    for (const item of paths) {
      const safe = resolvePath(item)
      if (!safe) return
      safePaths.push(safe)
    }
    const core = canonicalCycle(safePaths)
    if (core.length === 0) return
    const key = JSON.stringify(core)
    if (seenCycles.has(key)) return

    const file = anchor ?? core[0]!
    const start = core.indexOf(file)
    const ordered = start >= 0 ? [...core.slice(start), ...core.slice(0, start)] : core
    const next = ordered[1] ?? ordered[0]!
    const dependency = outgoing.get(file)?.get(next)
    const line = diagnosticLine(explicitLine ?? dependency?.line)
    const shown = ordered.length > 12
      ? [...ordered.slice(0, 12), `… (${ordered.length - 12} more files)`, file]
      : [...ordered, ordered[0]!]
    seenCycles.add(key)
    add(
      file,
      line,
      'cycle',
      `Circular dependency: ${shown.join(' → ')}. Remove one of these dependencies or extract shared code into a separate module.`,
      vs.DiagnosticSeverity.Warning,
      dependency
    )
  }

  const coveredByComponent = (paths: string[]): boolean => {
    const component = paths.length > 0 ? cyclicComponents.get(paths[0]!) : undefined
    return component !== undefined && paths.every((item) => component.has(item))
  }

  for (const component of componentsOf([...outgoing.keys()].sort(compare), outgoing)) {
    const set = new Set(component)
    const sorted = [...component].sort(compare)
    if (sorted.length < 2 && !(sorted[0] !== undefined && outgoing.get(sorted[0])?.has(sorted[0]))) continue
    const cycle = representativeCycle(sorted[0]!, set, outgoing)
    if (cycle.length === 0) continue
    addCycle(cycle)
    // Only suppress duplicates if every member is safe; unsafe cycles were rejected above.
    if (cycle.every((item) => resolvePath(item) !== undefined)) {
      for (const item of component) cyclicComponents.set(item, set)
    }
  }

  const addStoredCycle = (value: unknown) => {
    const object = rec(value)
    const values = Array.isArray(value) ? value : arr(object?.paths ?? object?.files ?? object?.cycle)
    if (values.length === 0 || !values.every((item): item is string => typeof item === 'string')) return
    const paths: string[] = []
    for (const item of values) {
      const safe = resolvePath(files.get(item) ?? item)
      if (!safe) return
      paths.push(safe)
    }
    if (coveredByComponent(paths)) return
    addCycle(paths, object ? findingLine(object) : undefined)
  }

  for (const value of arr(graph?.cycles)) addStoredCycle(value)

  for (const value of arr(report?.findings)) {
    const finding = rec(value)
    if (!finding) continue
    const rule = str(finding.rule) ?? str(finding.ruleId) ?? ''
    if (CYCLE_RULES.has(rule)) {
      const file = resolvePath(finding.file ?? finding.path)
      if (!file) continue
      const supplied = arr(finding.paths ?? finding.cycle)
      let paths: unknown[] = supplied
      if (paths.length === 0) {
        const message = str(finding.message) ?? ''
        const match = /^(?:Import cycle|Circular dependency):\s*(.+)$/i.exec(message)
        if (match?.[1]) paths = match[1].split(/\s*(?:→|->)\s*/)
      }
      if (paths.length === 0) {
        // Without a cycle path, retain a single safe finding at the reported file.
        if (!cyclicComponents.has(file)) {
          const line = diagnosticLine(findingLine(finding))
          add(file, line, 'cycle',
            'Circular dependency: this file participates in an import cycle. Remove one of the circular dependencies or extract shared code.',
            vs.DiagnosticSeverity.Warning)
        }
        continue
      }
      const safePaths: string[] = []
      let safe = true
      for (const item of paths) {
        const resolvedItem = resolvePath(typeof item === 'string' ? files.get(item) ?? item : item)
        if (!resolvedItem) {
          safe = false
          break
        }
        safePaths.push(resolvedItem)
      }
      if (!safe || coveredByComponent(safePaths)) continue
      if (!safePaths.includes(file)) continue
      addCycle(safePaths, findingLine(finding), typeof findingLine(finding) === 'number' ? file : undefined)
      continue
    }

    // Reports also contain lint, security, history, and cleanup findings; keep those out of this view.
    if (finding.tool === 'eslint' || finding.tool === 'ruff') continue
    if (
      ARCHITECTURE_RULES.has(rule) ||
      finding.section === 'architecture' ||
      rule.startsWith('architecture/')
    ) {
      addRule(finding, true)
    }
  }

  for (const value of arr(report?.cycles)) addStoredCycle(value)
  for (const value of arr(report?.violations)) {
    const finding = rec(value)
    if (finding && (finding.section === 'architecture' || ARCHITECTURE_RULES.has(str(finding.rule) ?? ''))) {
      addRule(finding, true)
    }
  }

  return [...grouped.values()]
}

/** Owns the native Problems Panel collection for the current workspace scan. */
export class RuleDiagnostics implements vscode.Disposable {
  readonly collection: vscode.DiagnosticCollection
  private disposed = false

  constructor(private readonly vs: typeof vscode) {
    this.collection = vs.languages.createDiagnosticCollection('atlasmith')
  }

  update(folder: vscode.WorkspaceFolder, data: DiagnosticScanData): void {
    if (this.disposed) return
    const entries = buildRuleDiagnostics(this.vs, folder, data)
    this.collection.clear()
    for (const entry of entries) this.collection.set(entry.uri, entry.diagnostics)
  }

  clear(): void {
    if (!this.disposed) this.collection.clear()
  }

  dispose(): void {
    if (this.disposed) return
    this.collection.clear()
    this.disposed = true
    this.collection.dispose()
  }
}
