import {
  compareStrings,
  type FileNode,
  type Graph,
  type SymbolKind,
  type SymbolNode
} from '@atlasmith/engine'
import type * as vscode from 'vscode'
import { fileIdForPath } from './impact-alert.js'
import { copy } from './messages.js'
import { clampLine, resolveOpenableFile } from './workspace-paths.js'

export const DUPLICATE_WARNINGS_MUTED_KEY = 'atlasmith.duplicateWarningsMuted'
export const DUPLICATE_WARNINGS_CONFIG_SECTION = 'atlasmith'
export const DUPLICATE_WARNINGS_CONFIG_KEY = 'duplicateWarnings.enabled'

const DEFAULT_MAX_MATCHES = 5
const DEFAULT_MIN_TOKEN_SIMILARITY = 0.75
const MIN_NORMALIZED_LENGTH = 4

export interface DuplicateSymbolSummary {
  label: string
  symbolKind: SymbolKind
  line: number
  exported: boolean
  paramCount?: number
}

export type DuplicateMatchKind = 'exact-normalized' | 'similar-tokens'

export interface DuplicateMatch {
  sourceSymbol: DuplicateSymbolSummary
  existingPath: string
  existingFileId: string
  existingSymbol: DuplicateSymbolSummary
  matchKind: DuplicateMatchKind
  score: number
}

export interface DuplicateWarning {
  targetPath: string
  targetFileId: string
  matches: DuplicateMatch[]
  totalMatches: number
}

export interface DuplicateWarningOptions {
  maxMatches?: number
  minTokenSimilarity?: number
}

export interface DuplicateWarningMuteStore {
  isMuted(workspaceKey: string): boolean
  setMuted(workspaceKey: string, muted: boolean): Thenable<void> | void
}

export function workspaceDuplicateMuteStore(context: vscode.ExtensionContext): DuplicateWarningMuteStore {
  return {
    isMuted(workspaceKey: string): boolean {
      const all = context.workspaceState.get<Record<string, boolean>>(DUPLICATE_WARNINGS_MUTED_KEY, {})
      return all[workspaceKey] === true
    },
    setMuted(workspaceKey: string, muted: boolean): Thenable<void> {
      const all = { ...context.workspaceState.get<Record<string, boolean>>(DUPLICATE_WARNINGS_MUTED_KEY, {}) }
      if (muted) all[workspaceKey] = true
      else delete all[workspaceKey]
      return context.workspaceState.update(DUPLICATE_WARNINGS_MUTED_KEY, all)
    }
  }
}

const IGNORED_PATH_SEGMENTS = new Set([
  'test',
  'tests',
  '__tests__',
  '__mocks__',
  'spec',
  'specs',
  'fixture',
  'fixtures',
  'test-fixtures',
  'test-support',
  'example',
  'examples',
  'sample',
  'samples',
  'e2e',
  'cypress',
  'playwright',
  'bench',
  'benches',
  'benchmarks',
  'testdata',
  'mock',
  'mocks',
  'stories'
])

const TEST_FILENAME_PATTERNS: readonly RegExp[] = [
  /\.(test|spec|mock|stories|story|bench|e2e)\.[^.]+$/i,
  /_(test|spec|mock|bench)\.[^.]+$/i,
  /^test_[^/]+\.[^.]+$/i,
  /[A-Za-z0-9](Test|Tests|Spec|Specs)\.(java|kt|scala|cs)$/
]

/** True when a repo-relative path belongs to tests, fixtures, specs, mocks, or examples. */
export function isTestOrExamplePath(relativePath: string): boolean {
  const normalized = relativePath.replace(/\\/g, '/').replace(/^\.?\/+/, '')
  if (!normalized) return false
  const segments = normalized.split('/')
  for (let i = 0; i < segments.length - 1; i++) {
    if (IGNORED_PATH_SEGMENTS.has(segments[i]!.toLowerCase())) return true
  }
  const base = segments.at(-1) ?? ''
  return TEST_FILENAME_PATTERNS.some((pattern) => pattern.test(base))
}

const TRIVIAL_NORMALIZED_NAMES = new Set([
  'init',
  'initialize',
  'main',
  'run',
  'start',
  'stop',
  'close',
  'open',
  'read',
  'write',
  'get',
  'set',
  'put',
  'post',
  'delete',
  'remove',
  'create',
  'update',
  'save',
  'load',
  'fetch',
  'send',
  'list',
  'find',
  'search',
  'index',
  'default',
  'handler',
  'handle',
  'render',
  'setup',
  'teardown',
  'cleanup',
  'reset',
  'clear',
  'tostring',
  'valueof',
  'equals',
  'hashcode',
  'clone',
  'copy',
  'constructor',
  'new',
  'from',
  'parse',
  'format',
  'validate',
  'check',
  'test',
  'mock',
  'stub',
  'fake',
  'types',
  'type',
  'config',
  'options',
  'opts',
  'props',
  'state',
  'context',
  'store',
  'utils',
  'util',
  'helper',
  'helpers',
  'common',
  'shared',
  'constants',
  'const',
  'data',
  'item',
  'items',
  'value',
  'values',
  'result',
  'results',
  'error',
  'errors',
  'response',
  'request',
  'client',
  'server',
  'service',
  'router',
  'routes',
  'route',
  'schema',
  'model',
  'view',
  'component',
  'plugin',
  'module',
  'export',
  'exports',
  'import',
  'imports',
  'dispose',
  'destroy',
  'activate',
  'deactivate',
  'execute',
  'apply',
  'call',
  'bind',
  'build',
  'make',
  'next',
  'prev',
  'noop',
  'empty',
  'none',
  'version',
  'name',
  'info',
  'debug',
  'warn',
  'logger',
  'factory',
  'provider',
  'adapter',
  'wrapper',
  'middleware',
  'controller',
  'manager',
  'worker',
  'runner',
  'loader',
  'parser',
  'builder',
  'registry',
  'cache',
  'queue',
  'stack',
  'pool'
])

/**
 * Split an identifier across camelCase, PascalCase, acronym boundaries, snake_case, and kebab-case
 * into lowercase alphanumeric tokens.
 */
export function tokenizeSymbolName(name: string): string[] {
  const spaced = name
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
  const raw = spaced.toLowerCase().match(/[a-z0-9]+/g)
  return raw ?? []
}

/** Case- and separator-normalized identifier (e.g. `parse_json_file` -> `parsejsonfile`). */
export function normalizeSymbolName(name: string): string {
  return tokenizeSymbolName(name).join('')
}

/** True when a symbol name is too short or too generic to be a useful duplicate signal. */
export function isTrivialSymbolName(name: string): boolean {
  const normalized = normalizeSymbolName(name)
  if (normalized.length < MIN_NORMALIZED_LENGTH) return true
  return TRIVIAL_NORMALIZED_NAMES.has(normalized)
}

function areKindsCompatible(a: SymbolNode, b: SymbolNode): boolean {
  if (a.symbolKind === 'unknown' || b.symbolKind === 'unknown') return false
  if (a.symbolKind === b.symbolKind) return true
  if (a.symbolKind === 'default' && b.symbolKind === 'function' && a.paramCount !== undefined) return true
  if (b.symbolKind === 'default' && a.symbolKind === 'function' && b.paramCount !== undefined) return true
  return false
}

function isCandidateSymbol(symbol: SymbolNode): boolean {
  if (!symbol.exported && symbol.parent !== undefined) return false
  if (symbol.symbolKind === 'unknown') return false
  return !isTrivialSymbolName(symbol.label)
}

interface IndexedSymbol {
  node: SymbolNode
  filePath: string
  normalized: string
  tokens: readonly string[]
  tokenSet: ReadonlySet<string>
}

function toSummary(node: SymbolNode): DuplicateSymbolSummary {
  const summary: DuplicateSymbolSummary = {
    label: node.label,
    symbolKind: node.symbolKind,
    line: node.span.start.line,
    exported: node.exported
  }
  if (node.paramCount !== undefined) summary.paramCount = node.paramCount
  return summary
}

function roundScore(value: number): number {
  return Math.round(Math.min(1, Math.max(0, value)) * 1000) / 1000
}

function scorePair(
  source: IndexedSymbol,
  other: IndexedSymbol,
  minTokenSimilarity: number
): { matchKind: DuplicateMatchKind; score: number } | null {
  if (!areKindsCompatible(source.node, other.node)) return null

  const exactKindBonus = source.node.symbolKind === other.node.symbolKind ? 0.05 : 0
  const hasParams = source.node.paramCount !== undefined && other.node.paramCount !== undefined
  const paramDiff = hasParams ? Math.abs(source.node.paramCount! - other.node.paramCount!) : undefined

  if (source.normalized === other.normalized) {
    let score = 0.9 + exactKindBonus
    if (paramDiff === 0) score += 0.05
    else if (paramDiff === 1) score += 0.02
    else if (paramDiff !== undefined && paramDiff > 2) score -= 0.05
    return { matchKind: 'exact-normalized', score: roundScore(score) }
  }

  if (source.tokens.length < 2 || other.tokens.length < 2) return null
  if (paramDiff !== undefined && paramDiff > 2) return null

  let shared = 0
  for (const token of source.tokenSet) {
    if (other.tokenSet.has(token)) shared++
  }
  if (shared < 2) return null

  const union = source.tokenSet.size + other.tokenSet.size - shared
  if (union <= 0) return null
  const jaccard = shared / union
  if (jaccard < minTokenSimilarity) return null

  let score = jaccard * 0.85 + exactKindBonus
  if (paramDiff === 0) score += 0.05
  else if (paramDiff === 1) score += 0.02
  return { matchKind: 'similar-tokens', score: roundScore(score) }
}

function compareMatches(left: DuplicateMatch, right: DuplicateMatch): number {
  if (left.matchKind !== right.matchKind) {
    return left.matchKind === 'exact-normalized' ? -1 : 1
  }
  if (left.score !== right.score) return right.score - left.score
  if (left.existingSymbol.exported !== right.existingSymbol.exported) {
    return left.existingSymbol.exported ? -1 : 1
  }
  if (left.sourceSymbol.exported !== right.sourceSymbol.exported) {
    return left.sourceSymbol.exported ? -1 : 1
  }
  return (
    compareStrings(left.existingPath, right.existingPath) ||
    compareStrings(left.existingSymbol.label, right.existingSymbol.label) ||
    compareStrings(left.sourceSymbol.label, right.sourceSymbol.label) ||
    left.existingSymbol.line - right.existingSymbol.line ||
    left.sourceSymbol.line - right.sourceSymbol.line
  )
}

/**
 * Inspect the saved file's top-level / exported symbols against other non-test files in the graph
 * and return ranked likely duplicate-functionality matches, or null when none are found.
 * 100% offline, deterministic, zero source-code logging.
 */
export function buildDuplicateWarning(
  graph: Graph,
  relativePath: string,
  options?: DuplicateWarningOptions
): DuplicateWarning | null {
  const normalizedTarget = relativePath.replace(/\\/g, '/').replace(/^\/+/, '')
  if (!normalizedTarget || isTestOrExamplePath(normalizedTarget)) return null

  const targetFileId = fileIdForPath(graph, normalizedTarget)
  if (!targetFileId) return null

  const maxMatches = options?.maxMatches ?? DEFAULT_MAX_MATCHES
  const minTokenSimilarity = options?.minTokenSimilarity ?? DEFAULT_MIN_TOKEN_SIMILARITY

  const filesById = new Map<string, FileNode>()
  for (const node of graph.nodes) {
    if (node.kind === 'file') filesById.set(node.id, node)
  }

  const targetNode = filesById.get(targetFileId)
  if (!targetNode || isTestOrExamplePath(targetNode.path)) return null

  const sourceSymbols: IndexedSymbol[] = []
  const otherSymbols: IndexedSymbol[] = []

  for (const node of graph.nodes) {
    if (node.kind !== 'symbol') continue
    if (!isCandidateSymbol(node)) continue
    const owner = filesById.get(node.file)
    if (!owner) continue
    if (node.file === targetFileId) {
      const tokens = tokenizeSymbolName(node.label)
      sourceSymbols.push({
        node,
        filePath: owner.path,
        normalized: tokens.join(''),
        tokens,
        tokenSet: new Set(tokens)
      })
      continue
    }
    if (isTestOrExamplePath(owner.path)) continue
    const tokens = tokenizeSymbolName(node.label)
    otherSymbols.push({
      node,
      filePath: owner.path,
      normalized: tokens.join(''),
      tokens,
      tokenSet: new Set(tokens)
    })
  }

  if (sourceSymbols.length === 0 || otherSymbols.length === 0) return null

  const seen = new Set<string>()
  const matches: DuplicateMatch[] = []

  for (const source of sourceSymbols) {
    for (const other of otherSymbols) {
      const scored = scorePair(source, other, minTokenSimilarity)
      if (!scored) continue
      const dedupeKey = `${source.node.label}\0${other.filePath}\0${other.node.label}`
      if (seen.has(dedupeKey)) continue
      seen.add(dedupeKey)
      matches.push({
        sourceSymbol: toSummary(source.node),
        existingPath: other.filePath,
        existingFileId: other.node.file,
        existingSymbol: toSummary(other.node),
        matchKind: scored.matchKind,
        score: scored.score
      })
    }
  }

  if (matches.length === 0) return null
  matches.sort(compareMatches)

  return {
    targetPath: targetNode.path,
    targetFileId,
    matches: matches.slice(0, Math.max(1, maxMatches)),
    totalMatches: matches.length
  }
}

export function formatDuplicateWarningMessage(warning: DuplicateWarning): string {
  const top = warning.matches[0]
  if (!top) return ''
  const extra = warning.totalMatches - 1
  if (extra > 0) {
    return copy('duplicateWarningMultiple', {
      target: warning.targetPath,
      sourceSymbol: top.sourceSymbol.label,
      existingSymbol: top.existingSymbol.label,
      existingPath: top.existingPath,
      extra: String(extra)
    })
  }
  return copy('duplicateWarningSingle', {
    target: warning.targetPath,
    sourceSymbol: top.sourceSymbol.label,
    existingSymbol: top.existingSymbol.label,
    existingPath: top.existingPath
  })
}

/**
 * Open the matching existing file in the editor via the hardened `resolveOpenableFile` helper
 * and place the cursor on the existing symbol's start line.
 */
export async function openDuplicateMatch(
  vs: typeof vscode,
  folder: vscode.WorkspaceFolder,
  match: DuplicateMatch
): Promise<boolean> {
  const uri = await resolveOpenableFile(vs, folder, match.existingPath)
  if (!uri) return false
  let document: vscode.TextDocument
  try {
    document = await vs.workspace.openTextDocument(uri)
  } catch {
    return false
  }
  const line = clampLine(match.existingSymbol.line, document.lineCount)
  const position = new vs.Position(line, 0)
  await vs.window.showTextDocument(document, {
    preview: true,
    preserveFocus: false,
    selection: new vs.Range(position, position)
  })
  return true
}

function warningFingerprint(warning: DuplicateWarning): string {
  return warning.matches
    .map((m) => `${m.sourceSymbol.label}->${m.existingPath}:${m.existingSymbol.label}`)
    .join('|')
}

export interface DuplicateNotifierDeps {
  vscode: typeof vscode
  muteStore: DuplicateWarningMuteStore
}

export type DuplicateNotifyOutcome = 'shown' | 'opened' | 'muted' | 'skipped'

/**
 * Non-intrusive, deduped duplicate-functionality notifier.
 * Respects workspace mute state and the `atlasmith.duplicateWarnings.enabled` setting.
 */
export class DuplicateWarningNotifier {
  private readonly lastShownByFile = new Map<string, string>()

  constructor(private readonly deps: DuplicateNotifierDeps) {}

  isEnabled(workspaceKey: string): boolean {
    const configEnabled =
      this.deps.vscode.workspace
        .getConfiguration?.(DUPLICATE_WARNINGS_CONFIG_SECTION)
        ?.get<boolean>(DUPLICATE_WARNINGS_CONFIG_KEY, true) ?? true
    if (!configEnabled) return false
    return !this.deps.muteStore.isMuted(workspaceKey)
  }

  reset(): void {
    this.lastShownByFile.clear()
  }

  async notifyForFile(
    graph: Graph,
    relativePath: string,
    folder: vscode.WorkspaceFolder
  ): Promise<DuplicateNotifyOutcome> {
    const workspaceKey = folder.uri.toString()
    if (!this.isEnabled(workspaceKey)) return 'skipped'

    const warning = buildDuplicateWarning(graph, relativePath)
    if (!warning) {
      this.lastShownByFile.delete(relativePath)
      return 'skipped'
    }

    const fingerprint = warningFingerprint(warning)
    if (this.lastShownByFile.get(warning.targetPath) === fingerprint) {
      return 'skipped'
    }
    this.lastShownByFile.set(warning.targetPath, fingerprint)

    const openLabel = copy('duplicateOpenExisting')
    const muteLabel = copy('duplicateMuteAction')
    const choice = await this.deps.vscode.window.showWarningMessage?.(
      formatDuplicateWarningMessage(warning),
      openLabel,
      muteLabel
    )

    if (choice === openLabel && warning.matches[0]) {
      await openDuplicateMatch(this.deps.vscode, folder, warning.matches[0])
      return 'opened'
    }
    if (choice === muteLabel) {
      await this.deps.muteStore.setMuted(workspaceKey, true)
      return 'muted'
    }
    return 'shown'
  }
}
