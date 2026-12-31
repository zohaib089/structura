/**
 * Local-first Git-history insights (pure, browser-safe analysis).
 *
 * Input is the text of ONE `git log --no-merges --numstat` call (see HISTORY_LOG_FORMAT) plus an
 * optional graph.json for import edges and hotspot scores. This module never runs git, never reads
 * files and never uses the network; the Node-side git runner lives in @atlasmith/scan-analysis.
 *
 * Formulas (all deterministic):
 *   churn        commits touching the file in the window, lines added/deleted, last touched date.
 *   co-change    support = commits touching both files; confidence = support / min(commits(a), commits(b)).
 *                Commits touching more than `maxFilesPerCommit` files are skipped (bulk commits are noise).
 *                A pair is kept when support >= minSupport and confidence >= minConfidence, and is
 *                flagged `noImportEdge` when the graph has no imports/reexports edge between the two.
 *   bus factor   files with commits >= busFactorMinCommits where the top author's commit share
 *                >= busFactorShare. Project bus factor = minimum authors whose commits cover > 50%.
 *   fix hotspots fixCommits = commits touching the file whose subject matches FIX_COMMIT_PATTERN;
 *                fixShare = fixCommits / commits. Listed when fixCommits >= fixMinCommits.
 *   risky files  churnNorm = commits / max(commits) over analysed files;
 *                risk = round(100 * (0.5 * churnNorm + 0.5 * hotspotScore / 100)) when the file has a
 *                graph hotspot score, else round(100 * churnNorm). `graphHotspot` = score >= 80
 *                (the quality score's high-hotspot threshold).
 */
import { compareStrings } from '../graph/ids.js'
import type { FileNode, Graph, GraphNode } from '../graph/types.js'
import { DEFAULT_IGNORE_PATTERNS, IgnoreStack } from '../walker/ignore-rules.js'
import { isSensitiveFileName } from '../walker/sensitive.js'

export const HISTORY_INSIGHTS_SCHEMA_VERSION = '1.0.0'

/** Record separator header: \x01 hash \x1f authorEmail \x1f authorName \x1f authorDate(ISO) \x1f subject */
export const HISTORY_LOG_FORMAT = '%x01%H%x1f%aE%x1f%aN%x1f%aI%x1f%s'

export const FIX_COMMIT_PATTERN = /\b(?:fix(?:es|ed)?|bug(?:s|fix(?:es)?)?|hotfix(?:es)?|patch(?:es|ed)?|regressions?|reverts?|reverted)\b/i

export const HISTORY_DEFAULTS = Object.freeze({
  windowDays: 180,
  maxCommits: 2000,
  limit: 10,
  coChangeMinSupport: 3,
  coChangeMinConfidence: 0.5,
  maxFilesPerCommit: 30,
  busFactorShare: 0.8,
  busFactorMinCommits: 3,
  fixMinCommits: 2,
  graphHotspotThreshold: 80
})

export type HistoryWarningCode = 'not-a-git-repo' | 'git-unavailable' | 'shallow-clone' | 'history-truncated' | 'graph-unavailable' | 'git-failed'

export interface HistoryWarning {
  code: HistoryWarningCode
  message: string
}

export interface HistoryCommitFile {
  path: string
  added: number
  deleted: number
  /** Previous path when this change is a rename (path is the new name). */
  renamedFrom?: string
}

export interface HistoryCommit {
  hash: string
  authorEmail: string
  authorName: string
  date: string
  subject: string
  files: HistoryCommitFile[]
}

export interface HistoryChurnRow {
  path: string
  commits: number
  added: number
  deleted: number
  linesChanged: number
  lastTouched: string
}

export interface HistoryCoChangeRow {
  a: string
  b: string
  support: number
  confidence: number
  /** null when no graph was loaded. */
  noImportEdge: boolean | null
}

export interface HistoryBusFactorRow {
  path: string
  commits: number
  authors: number
  topAuthor: {
    name: string
    /** Short hash of the normalised author email, identical to git-insight owner ids. Present when a hash function is supplied (CLI and MCP always supply it). */
    id?: string
    /** Raw email. Included only when the CLI explicitly requests --show-emails. */
    email?: string
    commits: number
    share: number
  }
}

export interface HistoryFixRow {
  path: string
  commits: number
  fixCommits: number
  fixShare: number
}

export interface HistoryRiskyRow {
  path: string
  risk: number
  commits: number
  churnNorm: number
  hotspotScore: number | null
  graphHotspot: boolean
}

export interface HistoryInsights {
  schemaVersion: string
  available: boolean
  root: string
  window: { sinceDays: number | null; since: string | null; maxCommits: number }
  shallow: boolean
  truncated: boolean
  commitsAnalysed: number
  filesAnalysed: number
  excludedPaths: number
  graphLoaded: boolean
  /** True only when raw author emails were explicitly requested. */
  showEmails: boolean
  projectBusFactor: number | null
  thresholds: {
    coChangeMinSupport: number
    coChangeMinConfidence: number
    maxFilesPerCommit: number
    busFactorShare: number
    busFactorMinCommits: number
    fixMinCommits: number
    graphHotspotThreshold: number
  }
  warnings: HistoryWarning[]
  churn: HistoryChurnRow[]
  coChange: HistoryCoChangeRow[]
  busFactor: HistoryBusFactorRow[]
  fixHotspots: HistoryFixRow[]
  riskyFiles: HistoryRiskyRow[]
}

export interface HistoryInsightsOptions {
  root?: string
  sinceDays?: number | null
  since?: string | null
  maxCommits?: number
  limit?: number
  coChangeMinSupport?: number
  coChangeMinConfidence?: number
  maxFilesPerCommit?: number
  busFactorShare?: number
  busFactorMinCommits?: number
  fixMinCommits?: number
  /** Currently tracked files (git ls-files). History paths not in this set are dropped (deleted files). */
  trackedFiles?: ReadonlySet<string> | null
  graph?: Graph | null
  shallow?: boolean
  warnings?: readonly HistoryWarning[]
  available?: boolean
  /** Injected author-email hash (keeps this module browser-safe). */
  hashAuthorEmail?: (email: string) => string
  /** Include raw author emails. Default false. */
  showEmails?: boolean
}

const defaultIgnore = IgnoreStack.create(DEFAULT_IGNORE_PATTERNS)

/** True when a history path is a secret-shaped file or sits in an ignored/library folder (engine defaults). */
export function isExcludedHistoryPath(path: string): boolean {
  if (!path || path.startsWith('/') || path.split('/').includes('..')) return true
  const parts = path.split('/')
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i] ?? ''
    if (part === '.git' || isSensitiveFileName(part)) return true
    const prefix = parts.slice(0, i + 1).join('/')
    if (i < parts.length - 1 && defaultIgnore.test(prefix, true).ignored) return true
  }
  return defaultIgnore.test(path, false).ignored
}

/** Resolve git numstat rename syntax (\`old => new\`, \`pre/{old => new}/post\`) to old and new paths. */
export function splitNumstatRename(raw: string): { path: string; renamedFrom?: string } {
  if (!raw.includes(' => ')) return { path: raw }
  const braced = /^(.*)\{(.*) => (.*)\}(.*)$/.exec(raw)
  if (braced) {
    const prefix = braced[1] ?? ''
    const suffix = braced[4] ?? ''
    const join = (middle: string) => (prefix + middle + suffix).replace(/\/\//g, '/')
    return { path: join(braced[3] ?? ''), renamedFrom: join(braced[2] ?? '') }
  }
  const index = raw.indexOf(' => ')
  return { path: raw.slice(index + 4), renamedFrom: raw.slice(0, index) }
}

/** Resolve git numstat rename syntax to the new path. */
export function resolveNumstatPath(raw: string): string {
  return splitNumstatRename(raw).path
}

function unquoteGitPath(raw: string): string {
  if (!(raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2)) return raw
  const body = raw.slice(1, -1)
  const bytes: number[] = []
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i] ?? ''
    if (ch !== '\\') {
      bytes.push(...new TextEncoder().encode(ch))
      continue
    }
    const next = body[i + 1] ?? ''
    if (/[0-7]/.test(next)) {
      const oct = body.slice(i + 1, i + 4)
      bytes.push(Number.parseInt(oct, 8))
      i += oct.length
      continue
    }
    const map: Record<string, number> = { n: 10, t: 9, r: 13, '"': 34, '\\': 92 }
    bytes.push(map[next] ?? next.charCodeAt(0))
    i += 1
  }
  return new TextDecoder().decode(new Uint8Array(bytes))
}

/** Parse the output of `git log --no-merges --numstat -M --format=HISTORY_LOG_FORMAT`. */
export function parseHistoryLog(text: string): HistoryCommit[] {
  const commits: HistoryCommit[] = []
  let current: HistoryCommit | null = null
  for (const line of text.split('\n')) {
    if (line.startsWith('\x01')) {
      const [hash = '', authorEmail = '', authorName = '', date = '', ...subject] = line.slice(1).split('\x1f')
      current = { hash, authorEmail: authorEmail.trim(), authorName: authorName.trim() || 'Unknown', date, subject: subject.join('\x1f'), files: [] }
      commits.push(current)
      continue
    }
    if (!current || !line.includes('\t')) continue
    const [add = '', del = '', ...rest] = line.split('\t')
    const rawPath = rest.join('\t')
    if (!rawPath) continue
    const { path, renamedFrom } = splitNumstatRename(unquoteGitPath(rawPath))
    const added = add === '-' ? 0 : Number.parseInt(add, 10) || 0
    const deleted = del === '-' ? 0 : Number.parseInt(del, 10) || 0
    current.files.push(renamedFrom !== undefined ? { path, added, deleted, renamedFrom } : { path, added, deleted })
  }
  return commits
}

interface FileAcc {
  commits: number
  added: number
  deleted: number
  lastTouched: string
  fixCommits: number
  authors: Map<string, { name: string; email: string; commits: number }>
}

const round3 = (v: number): number => Math.round(v * 1000) / 1000

function byNumberThenPath<T extends { path: string }>(key: (row: T) => number) {
  return (a: T, b: T) => key(b) - key(a) || compareStrings(a.path, b.path)
}

function graphIndex(graph: Graph | null | undefined): { scores: Map<string, number>; edges: Set<string> } | null {
  if (!graph) return null
  const scores = new Map<string, number>()
  const pathById = new Map<string, string>()
  for (const node of graph.nodes as GraphNode[]) {
    if (node.kind !== 'file') continue
    const file = node as FileNode
    pathById.set(file.id, file.path)
    scores.set(file.path, file.hotspot?.score ?? 0)
  }
  const edges = new Set<string>()
  for (const edge of graph.edges) {
    if (edge.type !== 'imports' && edge.type !== 'reexports') continue
    const from = pathById.get(edge.source)
    const to = pathById.get(edge.target)
    if (from === undefined || to === undefined || from === to) continue
    edges.add(from < to ? from + '\u0000' + to : to + '\u0000' + from)
  }
  return { scores, edges }
}

export function computeHistoryInsights(commits: readonly HistoryCommit[], options: HistoryInsightsOptions = {}): HistoryInsights {
  const limit = options.limit ?? HISTORY_DEFAULTS.limit
  const minSupport = options.coChangeMinSupport ?? HISTORY_DEFAULTS.coChangeMinSupport
  const minConfidence = options.coChangeMinConfidence ?? HISTORY_DEFAULTS.coChangeMinConfidence
  const maxFiles = options.maxFilesPerCommit ?? HISTORY_DEFAULTS.maxFilesPerCommit
  const busShare = options.busFactorShare ?? HISTORY_DEFAULTS.busFactorShare
  const busMin = options.busFactorMinCommits ?? HISTORY_DEFAULTS.busFactorMinCommits
  const fixMin = options.fixMinCommits ?? HISTORY_DEFAULTS.fixMinCommits
  const tracked = options.trackedFiles ?? null
  const graph = graphIndex(options.graph)
  const excluded = new Set<string>()

  const files = new Map<string, FileAcc>()
  const pairSupport = new Map<string, number>()
  const projectAuthors = new Map<string, number>()
  let projectCommits = 0

  // git log lists newest first. Follow renames backwards so a file's earlier history (under its old
  // name) is attributed to its current path.
  const renameMap = new Map<string, string>()
  const currentPath = (path: string): string => {
    let resolved = path
    for (let hops = 0; hops < 50; hops += 1) {
      const next = renameMap.get(resolved)
      if (next === undefined || next === resolved) break
      resolved = next
    }
    return resolved
  }
  for (const commit of commits) {
    const isFix = FIX_COMMIT_PATTERN.test(commit.subject)
    const authorKey = (commit.authorEmail || commit.authorName).toLowerCase()
    const touched = new Map<string, { added: number; deleted: number }>()
    for (const change of commit.files) {
      const path = currentPath(change.path)
      if (change.renamedFrom !== undefined) renameMap.set(change.renamedFrom, path)
      if (isExcludedHistoryPath(path) || (tracked && !tracked.has(path))) {
        if (isExcludedHistoryPath(path)) excluded.add(path)
        continue
      }
      const prev = touched.get(path)
      if (prev) {
        prev.added += change.added
        prev.deleted += change.deleted
      } else touched.set(path, { added: change.added, deleted: change.deleted })
    }
    if (touched.size === 0) continue
    projectCommits += 1
    projectAuthors.set(authorKey, (projectAuthors.get(authorKey) ?? 0) + 1)
    for (const [path, lines] of touched) {
      let acc = files.get(path)
      if (!acc) {
        acc = { commits: 0, added: 0, deleted: 0, lastTouched: '', fixCommits: 0, authors: new Map() }
        files.set(path, acc)
      }
      acc.commits += 1
      acc.added += lines.added
      acc.deleted += lines.deleted
      if (commit.date > acc.lastTouched) acc.lastTouched = commit.date
      if (isFix) acc.fixCommits += 1
      const author = acc.authors.get(authorKey)
      if (author) author.commits += 1
      else acc.authors.set(authorKey, { name: commit.authorName, email: commit.authorEmail, commits: 1 })
    }
    if (touched.size >= 2 && touched.size <= maxFiles) {
      const paths = [...touched.keys()].sort(compareStrings)
      for (let i = 0; i < paths.length; i += 1) {
        for (let j = i + 1; j < paths.length; j += 1) {
          const key = paths[i] + '\u0000' + paths[j]
          pairSupport.set(key, (pairSupport.get(key) ?? 0) + 1)
        }
      }
    }
  }

  const churn: HistoryChurnRow[] = [...files.entries()]
    .map(([path, a]) => ({ path, commits: a.commits, added: a.added, deleted: a.deleted, linesChanged: a.added + a.deleted, lastTouched: a.lastTouched }))
    .sort((a, b) => b.commits - a.commits || b.linesChanged - a.linesChanged || compareStrings(a.path, b.path))

  const coChange: HistoryCoChangeRow[] = []
  for (const [key, support] of pairSupport) {
    if (support < minSupport) continue
    const [a = '', b = ''] = key.split('\u0000')
    const confidence = support / Math.min(files.get(a)?.commits ?? support, files.get(b)?.commits ?? support)
    if (confidence < minConfidence) continue
    coChange.push({ a, b, support, confidence: round3(confidence), noImportEdge: graph ? !graph.edges.has(key) : null })
  }
  coChange.sort((x, y) => y.support - x.support || y.confidence - x.confidence || compareStrings(x.a, y.a) || compareStrings(x.b, y.b))

  const busFactor: HistoryBusFactorRow[] = []
  for (const [path, a] of files) {
    if (a.commits < busMin) continue
    const top = [...a.authors.entries()].sort(
      (x, y) => y[1].commits - x[1].commits || compareStrings(x[0], y[0])
    )[0]
    if (!top) continue
    const share = top[1].commits / a.commits
    if (share < busShare) continue
    busFactor.push({
      path,
      commits: a.commits,
      authors: a.authors.size,
      topAuthor: {
        name: top[1].name,
        ...(options.hashAuthorEmail ? { id: options.hashAuthorEmail(top[1].email) } : {}),
        ...(options.showEmails === true ? { email: top[1].email } : {}),
        commits: top[1].commits,
        share: round3(share)
      }
    })
  }
  busFactor.sort((a, b) => b.commits - a.commits || b.topAuthor.share - a.topAuthor.share || compareStrings(a.path, b.path))

  const fixHotspots: HistoryFixRow[] = [...files.entries()]
    .filter(([, a]) => a.fixCommits >= fixMin)
    .map(([path, a]) => ({ path, commits: a.commits, fixCommits: a.fixCommits, fixShare: round3(a.fixCommits / a.commits) }))
    .sort((a, b) => b.fixCommits - a.fixCommits || b.fixShare - a.fixShare || compareStrings(a.path, b.path))

  const maxCommits = churn.reduce((m, row) => Math.max(m, row.commits), 0)
  const riskyFiles: HistoryRiskyRow[] = churn
    .map(row => {
      const churnNorm = maxCommits > 0 ? row.commits / maxCommits : 0
      const score = graph ? (graph.scores.get(row.path) ?? null) : null
      const risk = score === null ? Math.round(100 * churnNorm) : Math.round(100 * (0.5 * churnNorm + 0.5 * (score / 100)))
      return {
        path: row.path,
        risk,
        commits: row.commits,
        churnNorm: round3(churnNorm),
        hotspotScore: score,
        graphHotspot: score !== null && score >= HISTORY_DEFAULTS.graphHotspotThreshold
      }
    })
    .sort((a, b) => b.risk - a.risk || b.commits - a.commits || compareStrings(a.path, b.path))

  let projectBusFactor: number | null = null
  if (projectCommits > 0) {
    const counts = [...projectAuthors.values()].sort((a, b) => b - a)
    let covered = 0
    let n = 0
    for (const c of counts) {
      covered += c
      n += 1
      if (covered * 2 > projectCommits) break
    }
    projectBusFactor = n
  }

  const warnings = [...(options.warnings ?? [])]
  if (!graph && (options.available ?? true)) {
    warnings.push({ code: 'graph-unavailable', message: 'No graph.json loaded: co-change import links and hotspot scores are unknown. Run scan first or pass --graph.' })
  }

  return {
    schemaVersion: HISTORY_INSIGHTS_SCHEMA_VERSION,
    available: options.available ?? true,
    root: options.root ?? '.',
    window: {
      sinceDays: options.sinceDays ?? null,
      since: options.since ?? null,
      maxCommits: options.maxCommits ?? HISTORY_DEFAULTS.maxCommits
    },
    shallow: options.shallow ?? false,
    truncated: commits.length >= (options.maxCommits ?? HISTORY_DEFAULTS.maxCommits),
    commitsAnalysed: commits.length,
    filesAnalysed: files.size,
    excludedPaths: excluded.size,
    graphLoaded: graph !== null,
    showEmails: options.showEmails === true,
    projectBusFactor,
    thresholds: {
      coChangeMinSupport: minSupport,
      coChangeMinConfidence: minConfidence,
      maxFilesPerCommit: maxFiles,
      busFactorShare: busShare,
      busFactorMinCommits: busMin,
      fixMinCommits: fixMin,
      graphHotspotThreshold: HISTORY_DEFAULTS.graphHotspotThreshold
    },
    warnings,
    churn: churn.slice(0, limit),
    coChange: coChange.slice(0, limit),
    busFactor: busFactor.slice(0, limit),
    fixHotspots: fixHotspots.slice(0, limit),
    riskyFiles: riskyFiles.slice(0, limit)
  }
}
